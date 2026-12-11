import Notification from '../models/Notification.js';
import { sendToUser } from './wsHub.js';

export async function notifyUsers({ recipientIds, senderId = null, type = 'SYSTEM', title, message, link = '' }) {
  if (!Array.isArray(recipientIds) || recipientIds.length === 0) return [];
  const uniqueIds = [...new Set(recipientIds.map((id) => String(id)))];
  const docs = uniqueIds.map((recipientId) => ({
    recipientId,
    senderId,
    type,
    title,
    message,
    link
  }));
  const created = await Notification.insertMany(docs);
  for (const item of created) {
    sendToUser(item.recipientId, {
      type: 'NOTIFICATION',
      notification: {
        _id: String(item._id),
        type: item.type,
        title: item.title,
        message: item.message,
        link: item.link,
        isRead: false,
        createdAt: item.createdAt
      }
    });
  }
  return created;
}
