import AuditLog from '../models/AuditLog.js';

export async function recordAudit({ req, actor, action, entityType, entityId = '', metadata = {} }) {
  try {
    const user = actor || req?.user || null;
    await AuditLog.create({
      actorId: user?._id || user?.id || null,
      actorRole: user?.role || 'SYSTEM',
      action,
      entityType,
      entityId: String(entityId || ''),
      metadata,
      ipAddress: req?.ip || req?.socket?.remoteAddress || '',
      userAgent: req?.headers?.['user-agent'] || ''
    });
  } catch {
    // Non-blocking audit persistence
  }
}
