import { Router } from 'express';
import Notification from '../models/Notification.js';
import User from '../models/User.js';
import { authenticateUser } from '../middleware/authMiddleware.js';
import { authorizeRoles } from '../middleware/rbacMiddleware.js';
import { notifyUsers } from '../utils/notificationHelper.js';

const router = Router();
router.use(authenticateUser);

router.get('/', async (req, res, next) => {
  try {
    const notifications = await Notification.find({ recipientId: req.user._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    const unreadCount = notifications.filter((n) => !n.isRead).length;
    return res.json({ notifications, unreadCount });
  } catch (err) {
    return next(err);
  }
});

router.patch('/:id/read', async (req, res, next) => {
  try {
    const updated = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipientId: req.user._id },
      { $set: { isRead: true, readAt: new Date() } },
      { returnDocument: 'after' }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'NOT_FOUND' });
    return res.json({ notification: updated });
  } catch (err) {
    return next(err);
  }
});

router.post('/read-all', async (req, res, next) => {
  try {
    await Notification.updateMany(
      { recipientId: req.user._id, isRead: false },
      { $set: { isRead: true, readAt: new Date() } }
    );
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/announce', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const { title, message, targetRole = 'STUDENT' } = req.body || {};
    if (!title || !message) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Title and message are required.' });
    }
    const roleFilter = req.user.role === 'FACULTY' ? { role: 'STUDENT' } : targetRole === 'ALL' ? {} : { role: targetRole };
    const users = await User.find({ ...roleFilter, status: 'ACTIVE' }).select('_id').lean();
    await notifyUsers({
      recipientIds: users.map((u) => u._id),
      senderId: req.user._id,
      type: 'ANNOUNCEMENT',
      title: String(title).trim(),
      message: String(message).trim()
    });
    return res.status(201).json({ sentCount: users.length });
  } catch (err) {
    return next(err);
  }
});

export default router;
