import { WebSocketServer } from 'ws';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import User from '../models/User.js';
import FacultyAssignment from '../models/FacultyAssignment.js';

let wss = null;
const connectedClients = new Set();

function parseCookieHeader(cookieHeader = '') {
  const out = {};
  cookieHeader.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx > 0) {
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  });
  return out;
}

export function initWebSocketHub(httpServer) {
  wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== '/ws') return;
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      // ignore malformed upgrade paths
    }
  });

  wss.on('connection', async (socket, req) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const queryToken = url.searchParams.get('token');
      const cookies = parseCookieHeader(req.headers.cookie || '');
      const token = queryToken || cookies.nsafee_access;

      if (!token) {
        socket.close(4001, 'Authentication required');
        return;
      }

      const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET);
      const user = await User.findById(decoded.sub).select('-passwordHash').lean();
      if (!user || user.status !== 'ACTIVE' || (decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
        socket.close(4003, 'Session invalid or revoked');
        return;
      }

      let subjectIds = [];
      if (user.role === 'FACULTY') {
        const assignments = await FacultyAssignment.find({ facultyId: user._id, isActive: true }).select('subjectId').lean();
        subjectIds = assignments.map((a) => String(a.subjectId));
      }

      const clientMeta = {
        socket,
        userId: String(user._id),
        role: user.role,
        subjectIds: new Set(subjectIds)
      };

      connectedClients.add(clientMeta);
      socket.send(JSON.stringify({ type: 'WS_CONNECTED', role: user.role, timestamp: new Date().toISOString() }));

      socket.on('close', () => {
        connectedClients.delete(clientMeta);
      });
      socket.on('error', () => {
        connectedClients.delete(clientMeta);
      });
    } catch {
      socket.close(4001, 'Invalid token');
    }
  });

  return wss;
}

export function broadcastToMonitors({ subjectId, payload }) {
  const message = JSON.stringify(payload);
  for (const client of connectedClients) {
    if (client.socket.readyState !== 1) continue;
    if (client.role === 'ADMIN') {
      client.socket.send(message);
    } else if (client.role === 'FACULTY' && subjectId && client.subjectIds.has(String(subjectId))) {
      client.socket.send(message);
    }
  }
}

export function sendToUser(userId, payload) {
  const message = JSON.stringify(payload);
  for (const client of connectedClients) {
    if (client.socket.readyState !== 1) continue;
    if (client.userId === String(userId)) {
      client.socket.send(message);
    }
  }
}

export function sendToStudent(studentId, payload) {
  sendToUser(studentId, payload);
}
