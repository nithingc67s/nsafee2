import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import User from '../models/User.js';

export function signAccessToken(user) {
  return jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      tokenVersion: user.tokenVersion || 0
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: env.JWT_ACCESS_EXPIRES_IN }
  );
}

export function signRefreshToken(user) {
  return jwt.sign(
    {
      sub: String(user._id),
      type: 'refresh',
      tokenVersion: user.tokenVersion || 0
    },
    env.JWT_REFRESH_SECRET,
    { expiresIn: env.JWT_REFRESH_EXPIRES_IN }
  );
}

export function setAuthCookies(res, accessToken, refreshToken) {
  const cookieBase = {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProduction,
    path: '/'
  };
  res.cookie('nsafee_access', accessToken, { ...cookieBase, maxAge: 15 * 60 * 1000 });
  res.cookie('nsafee_refresh', refreshToken, { ...cookieBase, maxAge: 7 * 24 * 60 * 60 * 1000 });
}

export function clearAuthCookies(res) {
  const cookieBase = {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProduction,
    path: '/'
  };
  res.clearCookie('nsafee_access', cookieBase);
  res.clearCookie('nsafee_refresh', cookieBase);
}

export function extractBearerOrCookieToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  if (req.cookies?.nsafee_access) {
    return req.cookies.nsafee_access;
  }
  return null;
}

export async function authenticateUser(req, res, next) {
  try {
    const token = extractBearerOrCookieToken(req);
    if (!token) {
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required.' });
    }
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET);
    const user = await User.findById(decoded.sub).select('-passwordHash');
    if (!user) {
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'User account not found.' });
    }
    if (user.status !== 'ACTIVE') {
      return res.status(403).json({ error: 'ACCOUNT_INACTIVE', message: 'Account is suspended or inactive.' });
    }
    if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
      return res.status(401).json({ error: 'TOKEN_REVOKED', message: 'Session expired or revoked. Please sign in again.' });
    }
    req.user = user;
    return next();
  } catch {
    return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid or expired authentication token.' });
  }
}

export function isAllowedOrigin(originHeader, req) {
  if (!originHeader) return true;
  let parsedOrigin;
  try {
    parsedOrigin = new URL(originHeader).origin;
  } catch {
    return false;
  }

  const normalizedAllowed = new Set();
  for (const configured of env.CORS_ORIGINS || []) {
    try {
      normalizedAllowed.add(new URL(configured).origin);
    } catch {
      // Ignore malformed configured origin
    }
  }

  const forwardedHost = String(req?.headers?.['x-forwarded-host'] || '').split(',')[0].trim();
  const host = forwardedHost || String(req?.headers?.host || '').trim();
  if (host) {
    normalizedAllowed.add(`http://${host}`);
    normalizedAllowed.add(`https://${host}`);
  }

  return normalizedAllowed.has(parsedOrigin);
}

export function csrfProtection(req, res, next) {
  const method = req.method.toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return next();

  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) return next();

  const origin = req.headers.origin || req.headers.referer || '';
  if (!origin) return next();

  if (!isAllowedOrigin(origin, req)) {
    return res.status(403).json({ error: 'CSRF_REJECTED', message: 'Request origin is not permitted.' });
  }
  return next();
}
