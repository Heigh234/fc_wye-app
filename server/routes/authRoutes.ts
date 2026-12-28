import crypto from 'node:crypto';
import type {NextFunction, Request, Response} from 'express';
import {Router} from 'express';
import type {AuthUser, AuthorizedEmailRecord} from '../../shared/types.ts';
import {getDb, withImmediateTransaction} from '../db.ts';
import {
  checkRateLimit,
  clearRateLimit,
  clearSessionCookie,
  createSessionForUser,
  deleteSessionByToken,
  generateTempResetCode,
  getRawTokenFromRequest,
  hashPassword,
  hashResetCode,
  hashSecretToken,
  isValidEmail,
  normalizeEmail,
  recordFailedAttempt,
  revokeAllSessions,
  setSessionCookie,
  verifyCsrfOrigin,
  verifyPassword,
} from '../security.ts';

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
      rawSessionToken?: string;
    }
  }
}

export function ensureEnvOwnerIfConfigured(): void {
  const envEmail = process.env.OWNER_EMAIL ? normalizeEmail(process.env.OWNER_EMAIL) : '';
  const envPassword = process.env.OWNER_PASSWORD ?? '';
  if (!envEmail || !envPassword || !isValidEmail(envEmail)) return;

  withImmediateTransaction((db) => {
    const nowIso = new Date().toISOString();
    const existingAuth = db
      .prepare('SELECT email FROM authorized_emails WHERE email = ?')
      .get(envEmail) as {email: string} | undefined;
    if (!existingAuth) {
      db.prepare(
        'INSERT INTO authorized_emails (email, is_owner, authorized_by, authorized_at) VALUES (?, 1, ?, ?)'
      ).run(envEmail, envEmail, nowIso);
    } else {
      db.prepare('UPDATE authorized_emails SET is_owner = 1 WHERE email = ?').run(envEmail);
    }

    const existingUser = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(envEmail) as {id: string} | undefined;
    const pwHash = hashPassword(envPassword);
    if (!existingUser) {
      db.prepare(
        'INSERT INTO users (id, email, display_name, password_hash, is_owner, created_at) VALUES (?, ?, ?, ?, 1, ?)'
      ).run(crypto.randomUUID(), envEmail, 'Propietario', pwHash, nowIso);
    } else {
      db.prepare('UPDATE users SET password_hash = ?, is_owner = 1 WHERE id = ?').run(pwHash, existingUser.id);
    }
  });
}

function getOwnerExists(): boolean {
  const db = getDb();
  const row = db
    .prepare('SELECT COUNT(*) as c FROM users WHERE is_owner = 1')
    .get() as {c: number};
  return row.c > 0;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!verifyCsrfOrigin(req)) {
    res.status(403).json({error: 'Solicitud de origen no permitido.'});
    return;
  }

  const rawToken = getRawTokenFromRequest(req);
  if (!rawToken) {
    res.status(401).json({error: 'Inicia sesión para continuar.', code: 'UNAUTHENTICATED'});
    return;
  }

  const db = getDb();
  const tokenHash = hashSecretToken(rawToken);
  const row = db
    .prepare(`
      SELECT s.id as session_id, s.expires_at,
             u.id as user_id, u.email, u.display_name, u.is_owner,
             a.email as auth_email, a.is_owner as auth_is_owner
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN authorized_emails a ON a.email = u.email
      WHERE s.token_hash = ?
    `)
    .get(tokenHash) as
    | {
        session_id: string;
        expires_at: string;
        user_id: string;
        email: string;
        display_name: string;
        is_owner: number;
        auth_email: string | null;
        auth_is_owner: number | null;
      }
    | undefined;

  if (!row) {
    clearSessionCookie(req, res);
    res.status(401).json({error: 'Tu sesión expiró. Inicia sesión nuevamente.', code: 'UNAUTHENTICATED'});
    return;
  }

  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    clearSessionCookie(req, res);
    res.status(401).json({error: 'Tu sesión expiró. Inicia sesión nuevamente.', code: 'UNAUTHENTICATED'});
    return;
  }

  // §2.1 & §2.3 Retirar autorización bloquea inmediatamente aunque exista sesión activa
  if (!row.auth_email) {
    res.status(403).json({error: 'Acceso no autorizado', code: 'UNAUTHORIZED_EMAIL'});
    return;
  }

  req.authUser = {
    id: row.user_id,
    email: row.email,
    displayName: row.display_name,
    isOwner: row.is_owner === 1 && row.auth_is_owner === 1,
  };
  req.rawSessionToken = rawToken;
  next();
}

export function requireOwner(req: Request, res: Response, next: NextFunction): void {
  if (!req.authUser?.isOwner) {
    res.status(403).json({error: 'Solo el propietario puede administrar los accesos.'});
    return;
  }
  next();
}

function getClientRateKey(req: Request, email: string): string {
  const ip = String(req.headers['x-forwarded-for'] || req.ip || 'local').split(',')[0].trim();
  return `${ip}:${normalizeEmail(email)}`;
}

export function createAuthRouter(): Router {
  const router = Router();

  router.get('/api/auth/session', (req: Request, res: Response) => {
    const needsOwnerSetup = !getOwnerExists();
    const rawToken = getRawTokenFromRequest(req);
    if (!rawToken) {
      res.json({authenticated: false, needsOwnerSetup, unauthorized: false, user: null});
      return;
    }

    const db = getDb();
    const tokenHash = hashSecretToken(rawToken);
    const row = db
      .prepare(`
        SELECT s.id as session_id, s.expires_at,
               u.id as user_id, u.email, u.display_name, u.is_owner,
               a.email as auth_email, a.is_owner as auth_is_owner
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        LEFT JOIN authorized_emails a ON a.email = u.email
        WHERE s.token_hash = ?
      `)
      .get(tokenHash) as
      | {
          session_id: string;
          expires_at: string;
          user_id: string;
          email: string;
          display_name: string;
          is_owner: number;
          auth_email: string | null;
          auth_is_owner: number | null;
        }
      | undefined;

    if (!row || new Date(row.expires_at).getTime() <= Date.now()) {
      if (row) db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
      clearSessionCookie(req, res);
      res.json({authenticated: false, needsOwnerSetup, unauthorized: false, user: null});
      return;
    }

    if (!row.auth_email) {
      res.json({
        authenticated: false,
        needsOwnerSetup,
        unauthorized: true,
        email: row.email,
        user: null,
      });
      return;
    }

    res.json({
      authenticated: true,
      needsOwnerSetup: false,
      unauthorized: false,
      user: {
        id: row.user_id,
        email: row.email,
        displayName: row.display_name,
        isOwner: row.is_owner === 1 && row.auth_is_owner === 1,
      },
    });
  });

  // Configuración inicial única del propietario (sin contraseña hardcodeada)
  router.post('/api/auth/setup-owner', (req: Request, res: Response) => {
    if (!verifyCsrfOrigin(req)) {
      res.status(403).json({error: 'Solicitud de origen no permitido.'});
      return;
    }

    const email = normalizeEmail(String(req.body?.email || ''));
    const password = String(req.body?.password || '');
    const displayName = String(req.body?.displayName || 'Propietario').trim().slice(0, 60) || 'Propietario';

    if (!isValidEmail(email)) {
      res.status(400).json({error: 'Ingresa un correo electrónico válido.'});
      return;
    }
    if (password.length < 8) {
      res.status(400).json({error: 'La contraseña debe tener al menos 8 caracteres.'});
      return;
    }

    try {
      const user = withImmediateTransaction((db) => {
        const count = (db.prepare('SELECT COUNT(*) as c FROM users WHERE is_owner = 1').get() as {c: number}).c;
        if (count > 0) {
          throw new Error('ALREADY_CLAIMED');
        }
        const nowIso = new Date().toISOString();
        const userId = crypto.randomUUID();
        const pwHash = hashPassword(password);

        db.prepare(
          'INSERT OR REPLACE INTO authorized_emails (email, is_owner, authorized_by, authorized_at) VALUES (?, 1, ?, ?)'
        ).run(email, email, nowIso);

        db.prepare(
          'INSERT INTO users (id, email, display_name, password_hash, is_owner, created_at) VALUES (?, ?, ?, ?, 1, ?)'
        ).run(userId, email, displayName, pwHash, nowIso);

        return {id: userId, email, displayName, isOwner: true};
      });

      const {rawToken} = createSessionForUser(user.id);
      setSessionCookie(req, res, rawToken);
      res.status(201).json({user});
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_CLAIMED') {
        res.status(409).json({error: 'El propietario inicial ya fue configurado.'});
        return;
      }
      res.status(500).json({error: 'No se pudo completar la configuración inicial.'});
    }
  });

  // Inicio de sesión con correo y contraseña
  router.post('/api/auth/login', (req: Request, res: Response) => {
    if (!verifyCsrfOrigin(req)) {
      res.status(403).json({error: 'Solicitud de origen no permitido.'});
      return;
    }

    const email = normalizeEmail(String(req.body?.email || ''));
    const password = String(req.body?.password || '');

    if (!isValidEmail(email) || !password) {
      res.status(400).json({error: 'Ingresa tu correo y contraseña.'});
      return;
    }

    const rateKey = getClientRateKey(req, email);
    const limit = checkRateLimit(rateKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Demasiados intentos fallidos. Espera ${Math.ceil(limit.retryAfterSec / 60)} min e intenta de nuevo.`,
      });
      return;
    }

    const db = getDb();
    const userRow = db
      .prepare('SELECT id, email, display_name, password_hash, is_owner FROM users WHERE email = ?')
      .get(email) as
      | {id: string; email: string; display_name: string; password_hash: string; is_owner: number}
      | undefined;

    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      recordFailedAttempt(rateKey);
      res.status(401).json({error: 'Correo o contraseña incorrectos.'});
      return;
    }

    const authRow = db
      .prepare('SELECT email, is_owner FROM authorized_emails WHERE email = ?')
      .get(email) as {email: string; is_owner: number} | undefined;
    if (!authRow) {
      res.status(403).json({error: 'Acceso no autorizado', code: 'UNAUTHORIZED_EMAIL'});
      return;
    }

    clearRateLimit(rateKey);
    const {rawToken} = createSessionForUser(userRow.id);
    setSessionCookie(req, res, rawToken);
    res.json({
      user: {
        id: userRow.id,
        email: userRow.email,
        displayName: userRow.display_name,
        isOwner: userRow.is_owner === 1 && authRow.is_owner === 1,
      },
    });
  });

  // Activar contraseña para un correo previamente autorizado por el propietario
  router.post('/api/auth/activate', (req: Request, res: Response) => {
    if (!verifyCsrfOrigin(req)) {
      res.status(403).json({error: 'Solicitud de origen no permitido.'});
      return;
    }

    const email = normalizeEmail(String(req.body?.email || ''));
    const password = String(req.body?.password || '');
    const displayName = String(req.body?.displayName || '').trim().slice(0, 60) || email.split('@')[0];

    if (!isValidEmail(email)) {
      res.status(400).json({error: 'Ingresa un correo electrónico válido.'});
      return;
    }
    if (password.length < 8) {
      res.status(400).json({error: 'La contraseña debe tener al menos 8 caracteres.'});
      return;
    }

    const rateKey = getClientRateKey(req, `activate:${email}`);
    const limit = checkRateLimit(rateKey);
    if (!limit.allowed) {
      res.status(429).json({error: 'Demasiados intentos. Intenta más tarde.'});
      return;
    }

    try {
      const created = withImmediateTransaction((trx) => {
        const authRow = trx
          .prepare('SELECT email, is_owner FROM authorized_emails WHERE email = ?')
          .get(email) as {email: string; is_owner: number} | undefined;
        if (!authRow) {
          throw new Error('UNAUTHORIZED');
        }
        const existing = trx.prepare('SELECT id FROM users WHERE email = ?').get(email) as {id: string} | undefined;
        if (existing) {
          throw new Error('ALREADY_ACTIVATED');
        }
        const userId = crypto.randomUUID();
        const pwHash = hashPassword(password);
        trx
          .prepare(
            'INSERT INTO users (id, email, display_name, password_hash, is_owner, created_at) VALUES (?, ?, ?, ?, ?, ?)'
          )
          .run(userId, email, displayName, pwHash, authRow.is_owner, new Date().toISOString());
        return {id: userId, email, displayName, isOwner: authRow.is_owner === 1};
      });

      clearRateLimit(rateKey);
      const {rawToken} = createSessionForUser(created.id);
      setSessionCookie(req, res, rawToken);
      res.status(201).json({user: created});
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'UNAUTHORIZED') {
        recordFailedAttempt(rateKey);
        res.status(403).json({error: 'Este correo no está autorizado por el propietario.'});
        return;
      }
      if (msg === 'ALREADY_ACTIVATED') {
        res.status(409).json({
          error: 'Esta cuenta ya tiene contraseña registrada. Inicia sesión o usa un código temporal.',
        });
        return;
      }
      res.status(500).json({error: 'No se pudo activar la cuenta.'});
    }
  });

  // Recuperación offline con código temporal de un solo uso generado por el propietario
  router.post('/api/auth/reset-with-code', (req: Request, res: Response) => {
    if (!verifyCsrfOrigin(req)) {
      res.status(403).json({error: 'Solicitud de origen no permitido.'});
      return;
    }

    const email = normalizeEmail(String(req.body?.email || ''));
    const code = String(req.body?.code || '').trim();
    const newPassword = String(req.body?.newPassword || '');

    if (!isValidEmail(email) || !code) {
      res.status(400).json({error: 'Ingresa tu correo y el código temporal.'});
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({error: 'La nueva contraseña debe tener al menos 8 caracteres.'});
      return;
    }

    const rateKey = getClientRateKey(req, `reset:${email}`);
    const limit = checkRateLimit(rateKey);
    if (!limit.allowed) {
      res.status(429).json({error: 'Demasiados intentos. Intenta más tarde.'});
      return;
    }

    const expectedHash = hashResetCode(email, code);
    const nowIso = new Date().toISOString();

    try {
      const user = withImmediateTransaction((db) => {
        const authRow = db
          .prepare('SELECT email, is_owner FROM authorized_emails WHERE email = ?')
          .get(email) as {email: string; is_owner: number} | undefined;
        if (!authRow) {
          throw new Error('UNAUTHORIZED');
        }

        const codeRow = db
          .prepare(
            'SELECT id, code_hash, expires_at, used_at FROM reset_codes WHERE email = ? AND used_at IS NULL ORDER BY created_at DESC LIMIT 5'
          )
          .all(email) as Array<{id: string; code_hash: string; expires_at: string; used_at: string | null}>;

        const match = codeRow.find((r) => {
          if (new Date(r.expires_at).getTime() <= Date.now()) return false;
          const a = Buffer.from(r.code_hash, 'hex');
          const b = Buffer.from(expectedHash, 'hex');
          return a.length === b.length && crypto.timingSafeEqual(a, b);
        });

        if (!match) {
          throw new Error('INVALID_CODE');
        }

        db.prepare('UPDATE reset_codes SET used_at = ? WHERE id = ?').run(nowIso, match.id);
        // Invalidar otros códigos previos de ese correo
        db.prepare('UPDATE reset_codes SET used_at = ? WHERE email = ? AND used_at IS NULL').run(nowIso, email);

        const pwHash = hashPassword(newPassword);
        let existingUser = db
          .prepare('SELECT id, display_name, is_owner FROM users WHERE email = ?')
          .get(email) as {id: string; display_name: string; is_owner: number} | undefined;
        if (existingUser) {
          db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(pwHash, existingUser.id);
          // Revocar sesiones anteriores por seguridad
          db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existingUser.id);
        } else {
          const newId = crypto.randomUUID();
          const name = email.split('@')[0];
          db.prepare(
            'INSERT INTO users (id, email, display_name, password_hash, is_owner, created_at) VALUES (?, ?, ?, ?, ?, ?)'
          ).run(newId, email, name, pwHash, authRow.is_owner, nowIso);
          existingUser = {id: newId, display_name: name, is_owner: authRow.is_owner};
        }

        return {
          id: existingUser.id,
          email,
          displayName: existingUser.display_name,
          isOwner: existingUser.is_owner === 1 && authRow.is_owner === 1,
        };
      });

      clearRateLimit(rateKey);
      const {rawToken} = createSessionForUser(user.id);
      setSessionCookie(req, res, rawToken);
      res.json({user, message: 'Contraseña actualizada correctamente.'});
    } catch (err) {
      recordFailedAttempt(rateKey);
      if (err instanceof Error && err.message === 'UNAUTHORIZED') {
        res.status(403).json({error: 'Acceso no autorizado'});
        return;
      }
      res.status(400).json({error: 'El código temporal es inválido o ya expiró.'});
    }
  });

  router.post('/api/auth/logout', (req: Request, res: Response) => {
    const rawToken = getRawTokenFromRequest(req);
    if (rawToken) {
      deleteSessionByToken(rawToken);
    }
    clearSessionCookie(req, res);
    res.json({ok: true});
  });

  // === Administración de accesos (SOLO PROPIETARIO) ===
  router.get('/api/admin/access', requireAuth, requireOwner, (_req: Request, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(`
        SELECT a.email, a.is_owner, a.authorized_by, a.authorized_at,
               CASE WHEN u.id IS NOT NULL THEN 1 ELSE 0 END as has_password
        FROM authorized_emails a
        LEFT JOIN users u ON u.email = a.email
        ORDER BY a.is_owner DESC, a.authorized_at ASC
      `)
      .all() as Array<{
      email: string;
      is_owner: number;
      authorized_by: string;
      authorized_at: string;
      has_password: number;
    }>;

    const list: AuthorizedEmailRecord[] = rows.map((r) => ({
      email: r.email,
      isOwner: r.is_owner === 1,
      authorizedBy: r.authorized_by,
      authorizedAt: r.authorized_at,
      hasPassword: r.has_password === 1,
    }));

    const sessionCount = (db.prepare('SELECT COUNT(*) as c FROM sessions').get() as {c: number}).c;
    res.json({emails: list, activeSessionCount: sessionCount});
  });

  router.post('/api/admin/access', requireAuth, requireOwner, (req: Request, res: Response) => {
    const email = normalizeEmail(String(req.body?.email || ''));
    if (!isValidEmail(email)) {
      res.status(400).json({error: 'Ingresa un correo Gmail válido.'});
      return;
    }
    try {
      withImmediateTransaction((trx) => {
        const existing = trx.prepare('SELECT email FROM authorized_emails WHERE email = ?').get(email);
        if (existing) {
          throw new Error('ALREADY_AUTHORIZED');
        }
        trx
          .prepare(
            'INSERT INTO authorized_emails (email, is_owner, authorized_by, authorized_at) VALUES (?, 0, ?, ?)'
          )
          .run(email, req.authUser!.email, new Date().toISOString());
      });
      res.status(201).json({email, message: 'Correo autorizado correctamente.'});
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_AUTHORIZED') {
        res.status(409).json({error: 'Ese correo ya está autorizado.'});
        return;
      }
      res.status(500).json({error: 'No se pudo autorizar el correo.'});
    }
  });

  router.delete('/api/admin/access/:email', requireAuth, requireOwner, (req: Request, res: Response) => {
    const email = normalizeEmail(decodeURIComponent(String(req.params.email || '')));
    if (email === req.authUser!.email) {
      res.status(400).json({error: 'No puedes retirar el acceso de tu propia cuenta propietaria.'});
      return;
    }

    try {
      withImmediateTransaction((trx) => {
        const target = trx
          .prepare('SELECT email, is_owner FROM authorized_emails WHERE email = ?')
          .get(email) as {email: string; is_owner: number} | undefined;
        if (!target) {
          throw new Error('NOT_FOUND');
        }
        if (target.is_owner === 1) {
          throw new Error('IS_OWNER');
        }
        trx.prepare('DELETE FROM authorized_emails WHERE email = ?').run(email);
        const user = trx.prepare('SELECT id FROM users WHERE email = ?').get(email) as {id: string} | undefined;
        if (user) {
          trx.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
        }
      });
      res.json({ok: true, message: 'Acceso retirado. Sus sesiones fueron bloqueadas.'});
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'NOT_FOUND') {
        res.status(404).json({error: 'Correo no encontrado en la lista.'});
        return;
      }
      if (msg === 'IS_OWNER') {
        res.status(400).json({error: 'No puedes retirar a otra cuenta propietaria.'});
        return;
      }
      res.status(500).json({error: 'No se pudo retirar el acceso.'});
    }
  });

  router.post('/api/admin/reset-code', requireAuth, requireOwner, (req: Request, res: Response) => {
    const email = normalizeEmail(String(req.body?.email || ''));
    if (!isValidEmail(email)) {
      res.status(400).json({error: 'Correo inválido.'});
      return;
    }
    try {
      const result = withImmediateTransaction((trx) => {
        const authRow = trx.prepare('SELECT email FROM authorized_emails WHERE email = ?').get(email);
        if (!authRow) {
          throw new Error('NOT_FOUND');
        }
        const code = generateTempResetCode();
        const codeHash = hashResetCode(email, code);
        const now = new Date();
        const expiresAt = new Date(now.getTime() + 30 * 60 * 1000).toISOString();
        trx
          .prepare('UPDATE reset_codes SET used_at = ? WHERE email = ? AND used_at IS NULL')
          .run(now.toISOString(), email);
        trx
          .prepare(
            'INSERT INTO reset_codes (id, email, code_hash, expires_at, created_by_email, created_at) VALUES (?, ?, ?, ?, ?, ?)'
          )
          .run(crypto.randomUUID(), email, codeHash, expiresAt, req.authUser!.email, now.toISOString());
        return {email, code, expiresAt};
      });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({error: 'Ese correo no está autorizado.'});
        return;
      }
      res.status(500).json({error: 'No se pudo generar el código temporal.'});
    }
  });

  router.post('/api/admin/revoke-sessions', requireAuth, requireOwner, (req: Request, res: Response) => {
    revokeAllSessions();
    // Mantener solo la sesión del propietario actual si desea seguir dentro
    const {rawToken} = createSessionForUser(req.authUser!.id);
    setSessionCookie(req, res, rawToken);
    res.json({ok: true, message: 'Se revocaron todas las demás sesiones activas.'});
  });

  return router;
}
