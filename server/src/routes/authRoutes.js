import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import User, { normalizeRole } from '../models/User.js';
import SystemSettings from '../models/SystemSettings.js';
import { env } from '../config/env.js';
import {
  authenticateUser,
  clearAuthCookies,
  csrfProtection,
  setAuthCookies,
  signAccessToken,
  signRefreshToken
} from '../middleware/authMiddleware.js';
import { validateBody } from '../middleware/validateMiddleware.js';
import { authRateLimiter, passwordResetRateLimiter } from '../middleware/rateLimitMiddleware.js';
import { bootstrapAdminSchema, loginSchema, registerSchema } from '../validators/schemas.js';
import { recordAudit } from '../utils/auditLogger.js';

const router = Router();
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const ACCOUNT_LOCK_DURATION_MS = 15 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

function sanitizeSafeHttpUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString().slice(0, 300);
    }
  } catch {
    return '';
  }
  return '';
}

function serializeUser(user) {
  return {
    id: String(user._id),
    _id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    departmentId: user.departmentId || null,
    rollNumber: user.rollNumber || '',
    employeeId: user.employeeId || '',
    academicYear: user.academicYear || '',
    batch: user.batch || '',
    section: user.section || '',
    phone: user.phone || '',
    bio: user.bio || '',
    skills: Array.isArray(user.skills) ? user.skills : [],
    projects: Array.isArray(user.projects) ? user.projects : [],
    certifications: Array.isArray(user.certifications) ? user.certifications : [],
    resumeUrl: user.resumeUrl || '',
    githubUrl: user.githubUrl || '',
    linkedinUrl: user.linkedinUrl || '',
    emailVerified: user.emailVerified !== false,
    notificationPreferences: user.notificationPreferences || {
      examAlerts: true,
      evaluationAlerts: true,
      proctoringAlerts: true,
      codingAlerts: true,
      systemAlerts: true
    },
    lastLoginAt: user.lastLoginAt || null
  };
}

router.get('/bootstrap-status', async (_req, res, next) => {
  try {
    const adminCount = await User.countDocuments({ role: 'ADMIN' });
    return res.json({ needsBootstrap: adminCount === 0 });
  } catch (err) {
    return next(err);
  }
});

router.post('/bootstrap-admin', authRateLimiter, validateBody(bootstrapAdminSchema), async (req, res, next) => {
  try {
    const adminCount = await User.countDocuments({ role: 'ADMIN' });
    if (adminCount > 0) {
      return res.status(403).json({
        error: 'BOOTSTRAP_LOCKED',
        message: 'An administrator account already exists.'
      });
    }

    const passwordHash = await bcrypt.hash(req.body.password, 12);
    const admin = await User.create({
      name: req.body.name,
      email: req.body.email.toLowerCase(),
      passwordHash,
      role: 'ADMIN',
      status: 'ACTIVE',
      employeeId: 'ADM-001'
    });

    if (req.body.institutionName) {
      await SystemSettings.findOneAndUpdate(
        { key: 'default' },
        { $set: { institutionName: req.body.institutionName, updatedBy: admin._id } },
        { upsert: true, returnDocument: 'after' }
      );
    }

    const accessToken = signAccessToken(admin);
    const refreshToken = signRefreshToken(admin);
    setAuthCookies(res, accessToken, refreshToken);
    await recordAudit({ req, actor: admin, action: 'ADMIN_BOOTSTRAPPED', entityType: 'User', entityId: admin._id });

    return res.status(201).json({ user: serializeUser(admin), accessToken });
  } catch (err) {
    return next(err);
  }
});

router.post('/register', authRateLimiter, validateBody(registerSchema), async (req, res, next) => {
  try {
    const email = req.body.email.toLowerCase().trim();
    const existing = await User.findOne({ email });
    if (existing) {
      return res.status(409).json({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists.' });
    }

    const passwordHash = await bcrypt.hash(req.body.password, 12);
    const user = await User.create({
      name: req.body.name,
      email,
      passwordHash,
      role: 'STUDENT',
      status: 'ACTIVE',
      rollNumber: req.body.rollNumber || ''
    });

    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user);
    setAuthCookies(res, accessToken, refreshToken);
    await recordAudit({ req, actor: user, action: 'STUDENT_REGISTERED', entityType: 'User', entityId: user._id });

    return res.status(201).json({ user: serializeUser(user), accessToken });
  } catch (err) {
    return next(err);
  }
});

router.post('/login', authRateLimiter, validateBody(loginSchema), async (req, res, next) => {
  try {
    const email = req.body.email.toLowerCase().trim();
    const user = await User.findOne({ email }).select('+passwordHash');
    if (!user) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
    }

    if (user.lockUntil && user.lockUntil.getTime() > Date.now()) {
      const remainingMinutes = Math.max(1, Math.ceil((user.lockUntil.getTime() - Date.now()) / 60000));
      return res.status(423).json({
        error: 'ACCOUNT_LOCKED',
        message: `Account temporarily locked due to repeated failed sign-in attempts. Try again in ${remainingMinutes} minute(s).`
      });
    }

    const valid = await bcrypt.compare(req.body.password, user.passwordHash);
    if (!valid) {
      const nextAttempts = (user.failedLoginAttempts || 0) + 1;
      user.failedLoginAttempts = nextAttempts;
      if (nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS) {
        user.lockUntil = new Date(Date.now() + ACCOUNT_LOCK_DURATION_MS);
        await user.save();
        await recordAudit({
          req,
          actor: user,
          action: 'ACCOUNT_LOCKED',
          entityType: 'User',
          entityId: user._id,
          metadata: { failedLoginAttempts: nextAttempts }
        });
        return res.status(423).json({
          error: 'ACCOUNT_LOCKED',
          message: 'Account temporarily locked for 15 minutes after 5 failed sign-in attempts.'
        });
      }
      await user.save();
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
    }

    if (user.status !== 'ACTIVE') {
      return res.status(403).json({ error: 'ACCOUNT_INACTIVE', message: 'Your account is suspended. Contact administration.' });
    }

    user.role = normalizeRole(user.role);
    user.failedLoginAttempts = 0;
    user.lockUntil = null;
    user.lastLoginAt = new Date();
    await user.save();

    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user);
    setAuthCookies(res, accessToken, refreshToken);
    await recordAudit({ req, actor: user, action: 'USER_LOGIN', entityType: 'User', entityId: user._id });

    return res.json({ user: serializeUser(user), accessToken });
  } catch (err) {
    return next(err);
  }
});

router.post('/forgot-password', passwordResetRateLimiter, async (req, res, next) => {
  try {
    const email = String(req.body?.email || '').toLowerCase().trim();
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Valid email address is required.' });
    }

    const user = await User.findOne({ email }).select('+passwordResetTokenHash +passwordResetExpiresAt');
    let devResetToken;
    if (user && user.status === 'ACTIVE') {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      user.passwordResetTokenHash = tokenHash;
      user.passwordResetExpiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
      await user.save();
      await recordAudit({
        req,
        actor: user,
        action: 'PASSWORD_RESET_REQUESTED',
        entityType: 'User',
        entityId: user._id
      });
      if (!env.isProduction) {
        devResetToken = rawToken;
      }
    }

    const payload = {
      ok: true,
      message: 'If an active account exists for this email, password reset instructions have been issued.'
    };
    if (devResetToken) {
      payload.devResetToken = devResetToken;
      payload.smtpConfigured = Boolean(process.env.SMTP_HOST);
    }
    return res.json(payload);
  } catch (err) {
    return next(err);
  }
});

router.post('/reset-password', passwordResetRateLimiter, async (req, res, next) => {
  try {
    const rawToken = String(req.body?.token || '').trim();
    const newPassword = String(req.body?.newPassword || '');
    if (!rawToken || newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'A valid reset token and new password (8–128 characters) are required.'
      });
    }

    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const user = await User.findOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: new Date() }
    }).select('+passwordHash +passwordResetTokenHash +passwordResetExpiresAt');

    if (!user) {
      return res.status(400).json({
        error: 'INVALID_RESET_TOKEN',
        message: 'Password reset token is invalid or has expired.'
      });
    }

    user.passwordHash = await bcrypt.hash(newPassword, 12);
    user.passwordResetTokenHash = null;
    user.passwordResetExpiresAt = null;
    user.failedLoginAttempts = 0;
    user.lockUntil = null;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();

    clearAuthCookies(res);
    await recordAudit({
      req,
      actor: user,
      action: 'PASSWORD_RESET_COMPLETED',
      entityType: 'User',
      entityId: user._id
    });

    return res.json({ ok: true, message: 'Password updated successfully. All prior sessions have been signed out.' });
  } catch (err) {
    return next(err);
  }
});

router.post('/refresh', csrfProtection, async (req, res) => {
  try {
    const refreshToken = req.cookies?.nsafee_refresh;
    if (!refreshToken) {
      return res.status(401).json({ error: 'NO_REFRESH_TOKEN', message: 'No active session cookie.' });
    }
    const decoded = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET);
    const user = await User.findById(decoded.sub);
    if (!user || user.status !== 'ACTIVE' || (decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
      clearAuthCookies(res);
      return res.status(401).json({ error: 'TOKEN_REVOKED', message: 'Session revoked.' });
    }

    const newAccessToken = signAccessToken(user);
    const newRefreshToken = signRefreshToken(user);
    setAuthCookies(res, newAccessToken, newRefreshToken);

    return res.json({ user: serializeUser(user), accessToken: newAccessToken });
  } catch {
    clearAuthCookies(res);
    return res.status(401).json({ error: 'INVALID_REFRESH_TOKEN', message: 'Session expired.' });
  }
});

router.post('/logout', authenticateUser, async (req, res, next) => {
  try {
    await User.findByIdAndUpdate(req.user._id, { $inc: { tokenVersion: 1 } });
    clearAuthCookies(res);
    await recordAudit({ req, action: 'USER_LOGOUT', entityType: 'User', entityId: req.user._id });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.get('/me', authenticateUser, async (req, res) => {
  return res.json({ user: serializeUser(req.user) });
});

router.patch('/profile', authenticateUser, async (req, res, next) => {
  try {
    const updates = {};
    if (typeof req.body.name === 'string' && req.body.name.trim().length >= 2) {
      updates.name = req.body.name.trim().slice(0, 120);
    }
    if (typeof req.body.phone === 'string') {
      updates.phone = req.body.phone.trim().slice(0, 30);
    }
    if (typeof req.body.bio === 'string') {
      updates.bio = req.body.bio.trim().slice(0, 600);
    }
    if (Array.isArray(req.body.skills)) {
      updates.skills = req.body.skills
        .map((s) => String(s || '').trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 30);
    }
    if (Array.isArray(req.body.projects)) {
      updates.projects = req.body.projects
        .filter((p) => p && String(p.title || '').trim())
        .slice(0, 10)
        .map((p) => ({
          title: String(p.title).trim().slice(0, 120),
          description: String(p.description || '').trim().slice(0, 400),
          link: sanitizeSafeHttpUrl(p.link)
        }));
    }
    if (Array.isArray(req.body.certifications)) {
      updates.certifications = req.body.certifications
        .filter((c) => c && String(c.name || '').trim())
        .slice(0, 15)
        .map((c) => ({
          name: String(c.name).trim().slice(0, 140),
          issuer: String(c.issuer || '').trim().slice(0, 120),
          year: String(c.year || '').trim().slice(0, 12)
        }));
    }
    if (typeof req.body.resumeUrl === 'string') {
      updates.resumeUrl = sanitizeSafeHttpUrl(req.body.resumeUrl);
    }
    if (typeof req.body.githubUrl === 'string') {
      updates.githubUrl = sanitizeSafeHttpUrl(req.body.githubUrl);
    }
    if (typeof req.body.linkedinUrl === 'string') {
      updates.linkedinUrl = sanitizeSafeHttpUrl(req.body.linkedinUrl);
    }
    // Institutional IDs (rollNumber, employeeId) cannot be self-modified by Students
    if (req.user.role === 'ADMIN') {
      if (typeof req.body.rollNumber === 'string') {
        updates.rollNumber = req.body.rollNumber.trim().slice(0, 40);
      }
      if (typeof req.body.employeeId === 'string') {
        updates.employeeId = req.body.employeeId.trim().slice(0, 40);
      }
    }
    if (req.body.notificationPreferences && typeof req.body.notificationPreferences === 'object') {
      const p = req.body.notificationPreferences;
      updates.notificationPreferences = {
        examAlerts: p.examAlerts !== false,
        evaluationAlerts: p.evaluationAlerts !== false,
        proctoringAlerts: p.proctoringAlerts !== false,
        codingAlerts: p.codingAlerts !== false,
        systemAlerts: p.systemAlerts !== false
      };
    }
    const updated = await User.findByIdAndUpdate(req.user._id, { $set: updates }, { returnDocument: 'after' });
    return res.json({ user: serializeUser(updated) });
  } catch (err) {
    return next(err);
  }
});

router.post('/change-password', authenticateUser, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Current password and new password (8+ chars) are required.' });
    }
    const user = await User.findById(req.user._id).select('+passwordHash');
    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) {
      return res.status(400).json({ error: 'INVALID_PASSWORD', message: 'Current password is incorrect.' });
    }
    user.passwordHash = await bcrypt.hash(newPassword, 12);
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();

    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user);
    setAuthCookies(res, accessToken, refreshToken);
    await recordAudit({ req, action: 'PASSWORD_CHANGED', entityType: 'User', entityId: user._id });

    return res.json({ ok: true, accessToken });
  } catch (err) {
    return next(err);
  }
});

export default router;
