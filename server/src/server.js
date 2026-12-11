import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { env, resolveServerPort } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { isAIConfigured } from './config/aiConfig.js';
import { seedDevelopmentData } from './utils/seedData.js';
import { initWebSocketHub } from './utils/wsHub.js';
import { initSocketHub } from './utils/socketHub.js';
import { createApp } from './app.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');

export async function startServer({
  portOverride = null,
  allowEmbeddedDb = !env.isProduction,
  seedDev = !env.isProduction,
  waitForDbBeforeListen = false
} = {}) {
  if (!isAIConfigured()) {
    console.warn('[Config] GEMINI_API_KEY is not set. AI endpoints will explicitly return 503 AI_SERVICE_UNAVAILABLE.');
  }

  let dbBootSettled = false;
  const dbBootPromise = (async () => {
    try {
      const status = await connectDatabase({ allowEmbedded: allowEmbeddedDb });
      if (status.connected && seedDev) {
        await seedDevelopmentData();
      }
      return status;
    } catch (err) {
      console.error('[MongoDB] Background initialization error:', err.message);
      return { connected: false, mode: 'disconnected' };
    } finally {
      dbBootSettled = true;
    }
  })();

  if (waitForDbBeforeListen) {
    await dbBootPromise;
  }

  const app = createApp({
    beforeApiMiddleware: async (req, _res, next) => {
      if (!dbBootSettled && req.path !== '/health') {
        await dbBootPromise;
      }
      next();
    }
  });

  const httpServer = http.createServer(app);
  const wss = initWebSocketHub(httpServer);
  const socketHub = initSocketHub(httpServer);

  const monacoVsDir = path.resolve(ROOT_DIR, 'node_modules/monaco-editor/min/vs');
  if (fs.existsSync(monacoVsDir)) {
    app.use('/monaco/vs', express.static(monacoVsDir, { maxAge: env.isProduction ? '7d' : 0 }));
  }

  const mediapipeWasmDir = path.resolve(ROOT_DIR, 'node_modules/@mediapipe/tasks-vision/wasm');
  if (fs.existsSync(mediapipeWasmDir)) {
    app.use('/mediapipe-wasm', express.static(mediapipeWasmDir, { maxAge: env.isProduction ? '7d' : 0 }));
  }

  const hasDistBuild = fs.existsSync(path.join(DIST_DIR, 'index.html'));
  const shouldUseViteDev = !env.isProduction && (!process.env.SERVE_DIST_STATIC || !hasDistBuild);
  let viteServer = null;

  if (shouldUseViteDev) {
    const { createServer: createViteServer } = await import('vite');
    viteServer = await createViteServer({
      configFile: path.resolve(ROOT_DIR, 'vite.config.js'),
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false
      },
      appType: 'spa'
    });
    app.use(viteServer.middlewares);
  } else if (hasDistBuild) {
    app.use(express.static(DIST_DIR));
    app.get(/^(?!\/api|\/ws|\/socket\.io).*/, (_req, res) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  const port = portOverride || resolveServerPort();

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, '0.0.0.0', () => {
      httpServer.removeListener('error', reject);
      console.log(`[NSAFEE] Unified server running on http://0.0.0.0:${port} (mode=${env.NODE_ENV})`);
      resolve();
    });
  });

  const gracefulShutdown = async (signal) => {
    console.log(`[NSAFEE] Received ${signal}, shutting down cleanly...`);
    const forceTimer = setTimeout(() => process.exit(0), 6000);
    forceTimer.unref();
    try {
      httpServer.closeAllConnections?.();
      if (wss) {
        wss.close();
      }
      if (socketHub) {
        await Promise.race([
          new Promise((resolve) => socketHub.close(resolve)),
          new Promise((resolve) => setTimeout(resolve, 1000))
        ]);
      }
      if (viteServer) await viteServer.close();
      await Promise.race([
        new Promise((resolve) => httpServer.close(resolve)),
        new Promise((resolve) => setTimeout(resolve, 1000))
      ]);
      await disconnectDatabase();
    } catch {
      // ignore shutdown cleanup errors
    }
    process.exit(0);
  };

  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));

  return { app, httpServer, socketHub, port, dbBootPromise };
}

const resolvedArg = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (resolvedArg === __filename && !env.isTest) {
  startServer().catch((err) => {
    console.error('[NSAFEE] Fatal startup error:', err);
    process.exit(1);
  });
}
