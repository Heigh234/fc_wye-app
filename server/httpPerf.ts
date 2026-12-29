import zlib from 'node:zlib';
import type {NextFunction, Request, Response} from 'express';

const COMPRESSIBLE_CONTENT_TYPE = /^(?:application\/json|application\/javascript|application\/xml|text\/|image\/svg\+xml)/i;
const MIN_GZIP_BYTES = 1024;

export function acceptsGzip(req: Request): boolean {
  const header = req.headers['accept-encoding'];
  if (!header) return false;
  const val = Array.isArray(header) ? header.join(',') : header;
  // Respeta gzip;q=0 explícito
  const match = /\bgzip\b(?:\s*;\s*q=([0-9.]+))?/i.exec(val);
  if (!match) return false;
  if (match[1] !== undefined && Number(match[1]) === 0) return false;
  return true;
}

function appendVaryAcceptEncoding(res: Response): void {
  const existing = res.getHeader('Vary');
  if (!existing) {
    res.setHeader('Vary', 'Accept-Encoding');
    return;
  }
  const str = Array.isArray(existing) ? existing.join(', ') : String(existing);
  if (!/\baccept-encoding\b/i.test(str)) {
    res.setHeader('Vary', `${str}, Accept-Encoding`);
  }
}

function isCompressible(res: Response): boolean {
  if (res.getHeader('Content-Encoding')) return false;
  const ct = res.getHeader('Content-Type');
  if (!ct) return false;
  const ctStr = Array.isArray(ct) ? ct.join(';') : String(ct);
  return COMPRESSIBLE_CONTENT_TYPE.test(ctStr);
}

const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

/**
 * Emite cabeceras HTTP de seguridad estándar.
 * - `X-Content-Type-Options` y `Referrer-Policy` en todos los entornos.
 * - `Strict-Transport-Security` solo cuando la solicitud llega por HTTPS.
 * - `X-Frame-Options` y `Content-Security-Policy` solo en producción para no
 *   interferir con el iframe de vista previa ni HMR en desarrollo.
 */
export function securityHeadersMiddleware(isProd: boolean) {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
    if (req.secure || forwardedProto.includes('https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    if (isProd) {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Content-Security-Policy', PRODUCTION_CSP);
    }

    next();
  };
}

/**
 * Evita que proxies o navegadores compartidos almacenen datos autenticados de /api.
 */
export function apiNoStoreMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
}

/**
 * Compresión gzip ligera usando node:zlib nativo (sin dependencias externas).
 * - Comprime respuestas JSON/JS/CSS/HTML/SVG >= 1 KB cuando el cliente acepta gzip.
 * - Respeta respuestas que ya traen Content-Encoding (ej. caché pre-comprimida de catálogo).
 * - Omite PDFs, imágenes binarias, 204/304 y HEAD.
 */
export function gzipMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'HEAD' || !acceptsGzip(req)) {
    next();
    return;
  }

  let gzipStream: zlib.Gzip | null = null;
  let decided = false;
  let aborted = false;
  let waitingSocketDrain = false;
  let gzDrainListenerAttached = false;

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);

  const cleanup = () => {
    aborted = true;
    if (gzipStream) {
      gzipStream.destroy();
      gzipStream = null;
    }
  };
  res.on('close', () => {
    if (!res.writableEnded) cleanup();
  });
  res.on('drain', () => {
    if (waitingSocketDrain && gzipStream && !aborted) {
      waitingSocketDrain = false;
      gzipStream.resume();
    }
  });

  const startStream = (): boolean => {
    if (decided) return gzipStream !== null;
    decided = true;
    if (res.statusCode === 204 || res.statusCode === 304 || res.headersSent || !isCompressible(res)) {
      return false;
    }
    const lenHeader = res.getHeader('Content-Length');
    if (lenHeader !== undefined && Number(lenHeader) < MIN_GZIP_BYTES) {
      return false;
    }

    appendVaryAcceptEncoding(res);
    res.setHeader('Content-Encoding', 'gzip');
    res.removeHeader('Content-Length');

    const gz = zlib.createGzip({level: 6});
    gzipStream = gz;
    gz.on('data', (buf: Buffer) => {
      if (aborted) return;
      if (!origWrite(buf)) {
        waitingSocketDrain = true;
        gz.pause();
      }
    });
    gz.on('end', () => {
      gzipStream = null;
      if (!aborted) origEnd();
    });
    gz.on('error', () => {
      cleanup();
    });
    return true;
  };

  res.write = ((chunk: unknown, encoding?: unknown, cb?: unknown): boolean => {
    if (aborted) return false;
    if (!decided) {
      if (!startStream()) {
        return origWrite(
          chunk as Parameters<Response['write']>[0],
          encoding as BufferEncoding,
          cb as (error: Error | null | undefined) => void
        );
      }
    }
    if (gzipStream) {
      const writeCb =
        typeof encoding === 'function'
          ? (encoding as (error?: Error | null) => void)
          : (cb as ((error?: Error | null) => void) | undefined);
      const writeEnc = typeof encoding === 'string' ? (encoding as BufferEncoding) : undefined;
      const ok = writeEnc
        ? gzipStream.write(chunk as string | Buffer | Uint8Array, writeEnc, writeCb)
        : gzipStream.write(chunk as string | Buffer | Uint8Array, writeCb);

      if (!ok && !gzDrainListenerAttached) {
        gzDrainListenerAttached = true;
        gzipStream.once('drain', () => {
          gzDrainListenerAttached = false;
          if (!aborted && !waitingSocketDrain && !res.writableEnded) {
            res.emit('drain');
          }
        });
      }
      return ok;
    }
    return origWrite(
      chunk as Parameters<Response['write']>[0],
      encoding as BufferEncoding,
      cb as (error: Error | null | undefined) => void
    );
  }) as Response['write'];

  res.end = ((chunk?: unknown, encoding?: unknown, cb?: unknown): Response => {
    if (aborted) return res;
    if (gzipStream) {
      const endCb =
        typeof encoding === 'function'
          ? (encoding as () => void)
          : (cb as (() => void) | undefined);
      const endEnc = typeof encoding === 'string' ? (encoding as BufferEncoding) : undefined;
      if (chunk !== undefined && chunk !== null && chunk !== '') {
        if (endEnc) gzipStream.write(chunk as string | Buffer | Uint8Array, endEnc);
        else gzipStream.write(chunk as string | Buffer | Uint8Array);
      }
      if (endCb) gzipStream.once('end', endCb);
      gzipStream.end();
      return res;
    }

    if (!decided && chunk !== undefined && chunk !== null && !res.headersSent) {
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(
            String(chunk),
            typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8'
          );

      if (
        res.statusCode !== 204 &&
        res.statusCode !== 304 &&
        buf.length >= MIN_GZIP_BYTES &&
        isCompressible(res)
      ) {
        decided = true;
        appendVaryAcceptEncoding(res);
        zlib.gzip(buf, {level: 6}, (err, compressed) => {
          if (aborted || res.headersSent) return;
          if (err || compressed.length >= buf.length) {
            origEnd(buf, () => {
              if (typeof encoding === 'function') (encoding as () => void)();
              else if (typeof cb === 'function') (cb as () => void)();
            });
            return;
          }
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Content-Length', String(compressed.length));
          origEnd(compressed, () => {
            if (typeof encoding === 'function') (encoding as () => void)();
            else if (typeof cb === 'function') (cb as () => void)();
          });
        });
        return res;
      }
      decided = true;
    }

    return origEnd(
      chunk as Parameters<Response['end']>[0],
      encoding as BufferEncoding,
      cb as () => void
    );
  }) as Response['end'];

  next();
}
