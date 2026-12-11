import crypto from 'node:crypto';
import { env } from '../../../config/env.js';

const MAX_TIMESTAMP_DRIFT_MS = 5 * 60 * 1000;

export function getN8nWebhookConfig() {
  const url = (process.env.N8N_WEBHOOK_URL || env.N8N_WEBHOOK_URL || '').trim();
  const secret = (process.env.N8N_WEBHOOK_SECRET || env.N8N_WEBHOOK_SECRET || '').trim();
  return {
    configured: Boolean(url),
    secretConfigured: Boolean(secret),
    url,
    secret
  };
}

export function signWebhookPayload(rawPayload, timestamp, secret) {
  const signingInput = `${timestamp}.${rawPayload}`;
  return crypto.createHmac('sha256', secret).update(signingInput).digest('hex');
}

export function verifyWebhookSignature({ rawPayload, timestamp, signature, secret }) {
  if (!secret || !signature || !timestamp) {
    return { valid: false, reason: 'MISSING_SIGNATURE_OR_TIMESTAMP' };
  }

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > MAX_TIMESTAMP_DRIFT_MS) {
    return { valid: false, reason: 'TIMESTAMP_OUT_OF_RANGE' };
  }

  const expected = signWebhookPayload(rawPayload, String(timestamp), secret);
  const sigClean = String(signature).replace(/^sha256=/i, '').trim();

  if (expected.length !== sigClean.length) {
    return { valid: false, reason: 'SIGNATURE_MISMATCH' };
  }

  const valid = crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(sigClean, 'utf8'));
  return { valid, reason: valid ? 'OK' : 'SIGNATURE_MISMATCH' };
}

/**
 * Non-blocking outbound signed webhook dispatcher for n8n workflow automation.
 * Never throws or disrupts core academic operations when n8n is offline or unconfigured.
 */
export async function dispatchN8nEvent({ eventType, payload = {} }) {
  const cfg = getN8nWebhookConfig();
  if (!cfg.configured) {
    return { dispatched: false, reason: 'N8N_WEBHOOK_URL_NOT_CONFIGURED' };
  }

  const timestamp = String(Date.now());
  const body = JSON.stringify({
    eventType,
    timestamp: new Date(Number(timestamp)).toISOString(),
    source: 'nsafee-backend',
    payload
  });

  const headers = {
    'Content-Type': 'application/json',
    'X-NSAFEE-Event': eventType,
    'X-NSAFEE-Timestamp': timestamp
  };

  if (cfg.secret) {
    headers['X-NSAFEE-Signature'] = `sha256=${signWebhookPayload(body, timestamp, cfg.secret)}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal
    });
    clearTimeout(timer);
    return { dispatched: res.ok, status: res.status };
  } catch (err) {
    clearTimeout(timer);
    return { dispatched: false, reason: err?.message || 'DISPATCH_FAILED' };
  }
}
