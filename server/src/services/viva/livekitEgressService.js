import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import VivaRecording from '../../models/VivaRecording.js';
import { buildVivaRoomName, isLiveKitConfigured } from '../../utils/mediaTokenService.js';

function resolveLiveKitHttpBaseUrl() {
  const raw = String(process.env.LIVEKIT_URL || env.LIVEKIT_URL || '').trim();
  if (!raw) return '';
  return raw
    .replace(/^wss:\/\//i, 'https://')
    .replace(/^ws:\/\//i, 'http://')
    .replace(/\/+$/, '');
}

export function isLiveKitEgressConfigured() {
  return isLiveKitConfigured() && Boolean(resolveLiveKitHttpBaseUrl());
}

function signLiveKitAdminEgressJwt(roomName) {
  const nowSec = Math.floor(Date.now() / 1000);
  return jwt.sign(
    {
      iss: process.env.LIVEKIT_API_KEY || env.LIVEKIT_API_KEY,
      sub: 'nsafee-egress-controller',
      nbf: nowSec - 5,
      exp: nowSec + 300,
      video: {
        roomRecord: true,
        roomAdmin: true,
        room: roomName
      }
    },
    process.env.LIVEKIT_API_SECRET || env.LIVEKIT_API_SECRET,
    { algorithm: 'HS256' }
  );
}

/**
 * Starts a server-side LiveKit RoomCompositeEgress recording when LiveKit is configured.
 * Falls back cleanly with a descriptive status when LiveKit Egress is not active.
 */
export async function startLiveKitVivaRecording({
  vivaId,
  recordedBy,
  retentionDays = 30
}) {
  if (!isLiveKitEgressConfigured()) {
    const err = new Error(
      'LiveKit Egress is not configured on this server. Use browser MediaRecorder consented recording instead.'
    );
    err.statusCode = 503;
    err.code = 'LIVEKIT_EGRESS_NOT_CONFIGURED';
    throw err;
  }

  const roomName = buildVivaRoomName(vivaId);
  const baseUrl = resolveLiveKitHttpBaseUrl();
  const token = signLiveKitAdminEgressJwt(roomName);
  const recordingId = `EGR-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const filepath = `viva-recordings/${String(vivaId)}/${recordingId}.mp4`;

  const fileOutput = {
    file_type: 'MP4',
    filepath
  };

  if (env.LIVEKIT_EGRESS_S3_BUCKET && env.LIVEKIT_EGRESS_S3_ACCESS_KEY && env.LIVEKIT_EGRESS_S3_SECRET) {
    fileOutput.s3 = {
      access_key: env.LIVEKIT_EGRESS_S3_ACCESS_KEY,
      secret: env.LIVEKIT_EGRESS_S3_SECRET,
      region: env.LIVEKIT_EGRESS_S3_REGION || 'us-east-1',
      bucket: env.LIVEKIT_EGRESS_S3_BUCKET
    };
  }

  const response = await fetch(`${baseUrl}/twirp/livekit.Egress/StartRoomCompositeEgress`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      room_name: roomName,
      layout: 'grid',
      file_outputs: [fileOutput]
    }),
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    const err = new Error(`LiveKit Egress failed to start (HTTP ${response.status}): ${text.slice(0, 200)}`);
    err.statusCode = 502;
    err.code = 'LIVEKIT_EGRESS_START_FAILED';
    throw err;
  }

  const data = await response.json();
  const egressId = String(data?.egress_id || data?.egressId || '');
  const expiresAt = new Date(Date.now() + Math.max(1, Number(retentionDays || 30)) * 24 * 60 * 60 * 1000);

  const recordingDoc = await VivaRecording.create({
    sessionId: vivaId,
    recordingId,
    source: 'LIVEKIT_EGRESS',
    egressId,
    fileName: `${recordingId}.mp4`,
    storedPath: filepath,
    mimeType: 'video/mp4',
    recordedBy,
    consentedByFaculty: true,
    consentedByStudent: true,
    status: 'RECORDING',
    retentionDays: Math.max(1, Number(retentionDays || 30)),
    expiresAt
  });

  return { recording: recordingDoc, egressId };
}

export async function stopLiveKitVivaRecording({ vivaId, egressId }) {
  if (!isLiveKitEgressConfigured()) {
    const err = new Error('LiveKit Egress is not configured on this server.');
    err.statusCode = 503;
    err.code = 'LIVEKIT_EGRESS_NOT_CONFIGURED';
    throw err;
  }

  const roomName = buildVivaRoomName(vivaId);
  const baseUrl = resolveLiveKitHttpBaseUrl();
  const token = signLiveKitAdminEgressJwt(roomName);

  const response = await fetch(`${baseUrl}/twirp/livekit.Egress/StopEgress`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ egress_id: String(egressId || '') }),
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    const err = new Error(`LiveKit Egress failed to stop (HTTP ${response.status}): ${text.slice(0, 200)}`);
    err.statusCode = 502;
    err.code = 'LIVEKIT_EGRESS_STOP_FAILED';
    throw err;
  }

  const updated = await VivaRecording.findOneAndUpdate(
    { sessionId: vivaId, egressId: String(egressId || '') },
    { $set: { status: 'SAVED' } },
    { returnDocument: 'after' }
  ).lean();

  return { recording: updated };
}
