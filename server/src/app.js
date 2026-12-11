import express from 'express';
import cookieParser from 'cookie-parser';
import { buildCorsMiddleware, buildHelmetMiddleware, sanitizeRequestMiddleware } from './middleware/securityMiddleware.js';
import { apiRateLimiter } from './middleware/rateLimitMiddleware.js';
import { csrfProtection } from './middleware/authMiddleware.js';
import { errorMiddleware } from './middleware/errorMiddleware.js';
import apiRouter from './routes/index.js';

export function createApp({ beforeApiMiddleware = null } = {}) {
  const app = express();
  app.set('trust proxy', 1);

  app.use(buildHelmetMiddleware());
  app.use(buildCorsMiddleware());
  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(sanitizeRequestMiddleware);
  if (beforeApiMiddleware) {
    app.use('/api', beforeApiMiddleware);
  }
  app.use('/api', apiRateLimiter, csrfProtection, apiRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: 'API endpoint not found.' });
  });

  app.use(errorMiddleware);
  return app;
}
