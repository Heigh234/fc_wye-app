import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {createServer as createViteServer} from 'vite';
import {seedInitialCatalogsIfEmpty} from './server/catalogService.ts';
import {getDb} from './server/db.ts';
import {apiNoStoreMiddleware, gzipMiddleware, securityHeadersMiddleware} from './server/httpPerf.ts';
import {kickPdfWorker, recoverStalePdfJobs} from './server/pdfWorker.ts';
import {createAuthRouter, ensureEnvOwnerIfConfigured} from './server/routes/authRoutes.ts';
import {createBodegaRouter} from './server/routes/bodegaRoutes.ts';

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  // Inicializar SQLite WAL, propietario opcional de env y recuperación de trabajos PDF
  getDb();
  ensureEnvOwnerIfConfigured();
  recoverStalePdfJobs();
  await seedInitialCatalogsIfEmpty();
  kickPdfWorker();

  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware(isProd));
  app.use(gzipMiddleware);
  app.use(express.json({limit: '2mb'}));
  app.use('/api', apiNoStoreMiddleware);

  // Healthcheck simple (sin secretos ni estado de negocio)
  app.get('/api/health', (_req, res) => {
    res.json({ok: true});
  });

  app.use(createAuthRouter());
  app.use(createBodegaRouter());

  // Rutas /api desconocidas devuelven JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({error: 'Ruta no encontrada.'});
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      plugins: [
        {
          name: 'disable-vite-hmr-ws-client',
          enforce: 'post',
          transform(code, id) {
            if (id.includes('/vite/dist/client/client.mjs') || id.endsWith('@vite/client')) {
              return {
                code: code
                  .replace(
                    'if (!isConnected) {\n\t\t\t\tif (connectingPromise) await connectingPromise;\n\t\t\t\telse throw new SendBeforeConnectError("send was called before connect");\n\t\t\t}',
                    'return;'
                  )
                  .replace(
                    'wsTransport.send(data);',
                    '/* HMR WebSocket disabled in preview proxy */'
                  )
                  .replace(
                    'transport.connect(createHMRHandler(handleMessage));',
                    '/* HMR WebSocket disabled in preview proxy */'
                  ),
                map: null,
              };
            }
            return null;
          },
        },
      ],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const assetsDir = path.join(distDir, 'assets');
    app.use(
      '/assets',
      express.static(assetsDir, {
        index: false,
        maxAge: '365d',
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get(/.*/, (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build no encontrado.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Bodega FC + W&E] Servidor escuchando en http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[Bodega FC + W&E] Error fatal al iniciar:', err);
  process.exit(1);
});
