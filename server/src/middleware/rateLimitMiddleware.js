import jwt from 'jsonwebtoken';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { env } from '../config/env.js';
import { extractBearerOrCookieToken } from './authMiddleware.js';

function resolveApiRateLimitKey(req) {
  if (req.user?._id) {
    return `user:${String(req.user._id)}`;
  }
  const token = extractBearerOrCookieToken(req);
  if (token) {
    try {
      const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET);
      if (decoded?.sub) {
        return `user:${String(decoded.sub)}`;
      }
    } catch {
      // Invalid or expired tokens always fall back to the IP bucket.
    }
  }
  return ipKeyGenerator(req.ip || '127.0.0.1');
}

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.isTest ? 500 : 40,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'RATE_LIMITED', message: 'Too many authentication attempts. Please try again shortly.' }
});

export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: (req) => {
    if (env.isTest) return 2000;
    return resolveApiRateLimitKey(req).startsWith('user:') ? 600 : 300;
  },
  keyGenerator: resolveApiRateLimitKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'RATE_LIMITED', message: 'Rate limit exceeded. Slow down requests.' }
});

export const codeExecRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: env.isTest ? 300 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?._id ? `user:${req.user._id}` : ipKeyGenerator(req.ip || '127.0.0.1')),
  message: { error: 'CODE_EXEC_RATE_LIMITED', message: 'Too many code execution requests. Wait a moment before running again.' }
});

export const passwordResetRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.isTest ? 200 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'RATE_LIMITED', message: 'Too many password reset requests. Please try again later.' }
});

export const aiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: env.isTest ? 500 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?._id ? `ai:${req.user._id}` : ipKeyGenerator(req.ip || '127.0.0.1')),
  message: { error: 'AI_RATE_LIMITED', message: 'Too many AI requests. Please wait a moment before trying again.' }
});
