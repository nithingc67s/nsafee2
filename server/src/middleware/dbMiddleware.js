import { isDatabaseConnected } from '../config/db.js';

export function requireDatabase(_req, res, next) {
  if (!isDatabaseConnected()) {
    return res.status(503).json({
      error: 'DB_UNAVAILABLE',
      message: 'Database connection is unavailable. Configure MONGODB_URI and ensure MongoDB is reachable.'
    });
  }
  return next();
}
