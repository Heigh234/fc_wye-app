import crypto from 'node:crypto';
import type {Request, Response} from 'express';
import {getDb} from './db.ts';

// Clave de firma de cookies desde entorno con fallback aleatorio en memoria (nunca hardcodeada)
const SESSION_SECRET = process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
  ? process.env.SESSION_SECRET
  : crypto.randomBytes(32).toString('hex');

export const SESSION_COOKIE_NAME = 'bodega_sid';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 días persistente

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p) || !salt || !expectedHex) {
    return false;
  }
  const derived = crypto.scryptSync(password, salt, expectedHex.length / 2, {N, r, p});
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashSecretToken(token: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(token).digest('hex');
}

export function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function signSessionCookieValue(rawToken: string): string {
  const mac = crypto.createHmac('sha256', SESSION_SECRET).update(rawToken).digest('base64url');
  return `${rawToken}.${mac}`;
}

export function verifySessionCookieValue(cookieVal: string): string | null {
  const dot = cookieVal.indexOf('.');
  if (dot <= 0) return null;
  const rawToken = cookieVal.slice(0, dot);
  const mac = cookieVal.slice(dot + 1);
  if (!rawToken || !mac) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(rawToken).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return null;
  return crypto.timingSafeEqual(a, b) ? rawToken : null;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        result[k] = decodeURIComponent(v);
      } catch {
        result[k] = v;
      }
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return proto.includes('https');
}

export function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const signed = signSessionCookieValue(rawToken);
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  if (isHttpsRequest(req)) {
    res.append(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(signed)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=None; Partitioned`
    );
  } else {
    // Fallback solo para pruebas locales HTTP (localhost)
    res.append(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(signed)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax`
    );
  }
}

export function clearSessionCookie(req: Request, res: Response): void {
  if (isHttpsRequest(req)) {
    res.append(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
    );
  } else {
    res.append(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`
    );
  }
}

export function createSessionForUser(userId: string): {rawToken: string; expiresAt: string} {
  const db = getDb();
  const rawToken = generateSessionToken();
  const tokenHash = hashSecretToken(rawToken);
  const id = crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  db.prepare(
    'INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(id, userId, tokenHash, expiresAt, now.toISOString());
  return {rawToken, expiresAt};
}

export function deleteSessionByToken(rawToken: string): void {
  const db = getDb();
  const tokenHash = hashSecretToken(rawToken);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function revokeAllSessions(): void {
  const db = getDb();
  db.prepare('DELETE FROM sessions').run();
}

export function getRawTokenFromRequest(req: Request): string | null {
  const cookies = parseCookies(req.headers.cookie);
  const signed = cookies[SESSION_COOKIE_NAME];
  if (!signed) return null;
  return verifySessionCookieValue(signed);
}

/**
 * Verifica que las mutaciones con cookie provengan del mismo origen o incluyan X-Requested-With.
 */
export function verifyCsrfOrigin(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.headers['x-requested-with'] === 'bodega-pwa') return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
    const host = forwardedHost || String(req.headers.host || '');
    return originHost === host;
  } catch {
    return false;
  }
}

// Límite de intentos fallidos persistido en SQLite
const MAX_ATTEMPTS = 6;
const LOCK_DURATION_MS = 10 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;

export function checkRateLimit(key: string): {allowed: boolean; retryAfterSec: number} {
  const db = getDb();
  const now = Date.now();
  const row = db
    .prepare('SELECT count, locked_until, updated_at FROM login_attempts WHERE key = ?')
    .get(key) as {count: number; locked_until: number; updated_at: number} | undefined;
  if (!row) return {allowed: true, retryAfterSec: 0};
  if (row.locked_until > now) {
    return {allowed: false, retryAfterSec: Math.ceil((row.locked_until - now) / 1000)};
  }
  if (now - row.updated_at > WINDOW_MS) {
    db.prepare('DELETE FROM login_attempts WHERE key = ?').run(key);
    return {allowed: true, retryAfterSec: 0};
  }
  return {allowed: true, retryAfterSec: 0};
}

export function recordFailedAttempt(key: string): void {
  const db = getDb();
  const now = Date.now();
  const row = db
    .prepare('SELECT count, updated_at FROM login_attempts WHERE key = ?')
    .get(key) as {count: number; updated_at: number} | undefined;
  if (!row || now - row.updated_at > WINDOW_MS) {
    db.prepare(
      'INSERT OR REPLACE INTO login_attempts (key, count, locked_until, updated_at) VALUES (?, ?, ?, ?)'
    ).run(key, 1, 0, now);
    return;
  }
  const nextCount = row.count + 1;
  const lockedUntil = nextCount >= MAX_ATTEMPTS ? now + LOCK_DURATION_MS : 0;
  db.prepare(
    'UPDATE login_attempts SET count = ?, locked_until = ?, updated_at = ? WHERE key = ?'
  ).run(nextCount, lockedUntil, now, key);
}

export function clearRateLimit(key: string): void {
  const db = getDb();
  db.prepare('DELETE FROM login_attempts WHERE key = ?').run(key);
}

// Código temporal de recuperación offline (un solo uso, expira en 30 min)
export function generateTempResetCode(): string {
  const num = crypto.randomInt(10000000, 99999999);
  const str = String(num);
  return `${str.slice(0, 4)}-${str.slice(4)}`;
}

export function hashResetCode(email: string, code: string): string {
  const normalizedCode = code.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${normalizeEmail(email)}:${normalizedCode}`)
    .digest('hex');
}
