import { Router } from 'express';
import bcrypt from 'bcryptjs';
import User, { normalizeRole } from '../models/User.js';
import { authenticateUser } from '../middleware/authMiddleware.js';
import { authorizeRoles } from '../middleware/rbacMiddleware.js';
import { validateBody } from '../middleware/validateMiddleware.js';
import { createUserSchema, updateUserSchema } from '../validators/schemas.js';
import { recordAudit } from '../utils/auditLogger.js';

const router = Router();
router.use(authenticateUser);

router.get('/', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const filter = {};
    if (req.user.role === 'FACULTY') {
      filter.role = 'STUDENT';
    } else if (req.query.role && ['ADMIN', 'FACULTY', 'STUDENT'].includes(req.query.role)) {
      filter.role = req.query.role;
    }
    if (req.query.status && ['ACTIVE', 'SUSPENDED', 'PENDING'].includes(req.query.status)) {
      filter.status = req.query.status;
    }
    if (req.query.search) {
      const rx = new RegExp(String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: rx }, { email: rx }, { rollNumber: rx }, { employeeId: rx }];
    }

    const users = await User.find(filter)
      .select('-passwordHash')
      .populate('departmentId', 'code name')
      .sort({ createdAt: -1 })
      .lean();

    return res.json({ users });
  } catch (err) {
    return next(err);
  }
});

router.post('/', authorizeRoles('ADMIN'), validateBody(createUserSchema), async (req, res, next) => {
  try {
    const email = req.body.email.toLowerCase().trim();
    const exists = await User.exists({ email });
    if (exists) {
      return res.status(409).json({ error: 'EMAIL_EXISTS', message: 'User email already registered.' });
    }
    const passwordHash = await bcrypt.hash(req.body.password, 12);
    const created = await User.create({
      name: req.body.name,
      email,
      passwordHash,
      role: normalizeRole(req.body.role),
      status: req.body.status || 'ACTIVE',
      departmentId: req.body.departmentId || null,
      rollNumber: req.body.rollNumber || '',
      employeeId: req.body.employeeId || ''
    });

    await recordAudit({
      req,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: created._id,
      metadata: { role: created.role, email: created.email }
    });

    const safe = await User.findById(created._id).select('-passwordHash').populate('departmentId', 'code name').lean();
    return res.status(201).json({ user: safe });
  } catch (err) {
    return next(err);
  }
});

router.patch('/:id', authorizeRoles('ADMIN'), validateBody(updateUserSchema), async (req, res, next) => {
  try {
    const updates = { ...req.body };
    if (updates.role) updates.role = normalizeRole(updates.role);

    const existing = await User.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'User not found.' });
    }

    if (updates.status === 'SUSPENDED' || (updates.role && updates.role !== existing.role)) {
      updates.tokenVersion = (existing.tokenVersion || 0) + 1;
    }

    const updated = await User.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { returnDocument: 'after' }
    )
      .select('-passwordHash')
      .populate('departmentId', 'code name')
      .lean();

    await recordAudit({
      req,
      action: 'USER_UPDATED',
      entityType: 'User',
      entityId: updated._id,
      metadata: updates
    });

    return res.json({ user: updated });
  } catch (err) {
    return next(err);
  }
});

function escapeCsvCell(value) {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

router.get('/export-csv', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.role && ['ADMIN', 'FACULTY', 'STUDENT'].includes(req.query.role)) {
      filter.role = req.query.role;
    }
    const users = await User.find(filter)
      .select('name email role status rollNumber employeeId academicYear batch section createdAt')
      .sort({ createdAt: -1 })
      .lean();

    const header = ['name', 'email', 'role', 'status', 'rollNumber', 'employeeId', 'academicYear', 'batch', 'section'].join(',');
    const rows = users.map((u) =>
      [u.name, u.email, u.role, u.status, u.rollNumber, u.employeeId, u.academicYear, u.batch, u.section]
        .map(escapeCsvCell)
        .join(',')
    );
    const csv = [header, ...rows].join('\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="nsafee-users.csv"');
    return res.send(csv);
  } catch (err) {
    return next(err);
  }
});

router.post('/import-csv', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    const csvText = String(req.body?.csv || '').trim();
    if (!csvText) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'CSV text payload is required.' });
    }
    const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'CSV must contain a header row and at least one data row.' });
    }
    if (lines.length > 501) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Maximum 500 user records per CSV import.' });
    }

    const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
    const idx = (name) => headers.indexOf(name.toLowerCase());
    const nameIdx = idx('name');
    const emailIdx = idx('email');
    if (nameIdx < 0 || emailIdx < 0) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'CSV header must include "name" and "email" columns.' });
    }

    const roleIdx = idx('role');
    const rollIdx = idx('rollnumber');
    const empIdx = idx('employeeid');
    const yearIdx = idx('academicyear');
    const batchIdx = idx('batch');
    const sectionIdx = idx('section');
    const passIdx = idx('password');

    let createdCount = 0;
    let skippedCount = 0;
    const errors = [];

    for (let i = 1; i < lines.length; i += 1) {
      const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      const name = cols[nameIdx] || '';
      const email = (cols[emailIdx] || '').toLowerCase();
      if (name.length < 2 || !email.includes('@')) {
        errors.push({ row: i + 1, reason: 'Invalid name or email address.' });
        continue;
      }

      const exists = await User.exists({ email });
      if (exists) {
        skippedCount += 1;
        continue;
      }

      const rawPassword = passIdx >= 0 && cols[passIdx]?.length >= 8 ? cols[passIdx] : 'Welcome@123';
      const passwordHash = await bcrypt.hash(rawPassword, 12);
      const role = normalizeRole(roleIdx >= 0 ? cols[roleIdx] : 'STUDENT');

      await User.create({
        name,
        email,
        passwordHash,
        role,
        status: 'ACTIVE',
        rollNumber: rollIdx >= 0 ? cols[rollIdx] || '' : '',
        employeeId: empIdx >= 0 ? cols[empIdx] || '' : '',
        academicYear: yearIdx >= 0 ? cols[yearIdx] || '' : '',
        batch: batchIdx >= 0 ? cols[batchIdx] || '' : '',
        section: sectionIdx >= 0 ? cols[sectionIdx] || '' : ''
      });
      createdCount += 1;
    }

    await recordAudit({
      req,
      action: 'USERS_CSV_IMPORTED',
      entityType: 'User',
      entityId: req.user._id,
      metadata: { createdCount, skippedCount, errorCount: errors.length }
    });

    return res.status(201).json({ createdCount, skippedCount, errors });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/reset-password', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'New password must be between 8 and 128 characters.'
      });
    }
    const target = await User.findById(req.params.id).select('+passwordHash');
    if (!target) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'User not found.' });
    }
    target.passwordHash = await bcrypt.hash(newPassword, 12);
    target.failedLoginAttempts = 0;
    target.lockUntil = null;
    target.tokenVersion = (target.tokenVersion || 0) + 1;
    await target.save();

    await recordAudit({
      req,
      action: 'ADMIN_PASSWORD_RESET',
      entityType: 'User',
      entityId: target._id,
      metadata: { targetEmail: target.email, targetRole: target.role }
    });

    return res.json({
      ok: true,
      message: `Password reset for ${target.email}. All existing sessions have been revoked.`
    });
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    if (String(req.params.id) === String(req.user._id)) {
      return res.status(400).json({ error: 'SELF_DELETE_BLOCKED', message: 'You cannot delete your own administrator account.' });
    }
    const deleted = await User.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'User not found.' });
    }
    await recordAudit({
      req,
      action: 'USER_DELETED',
      entityType: 'User',
      entityId: req.params.id,
      metadata: { email: deleted.email }
    });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

export default router;
