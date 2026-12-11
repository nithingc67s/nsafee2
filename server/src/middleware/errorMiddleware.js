import { AIServiceUnavailableError } from '../ai/aiProvider.js';

export function errorMiddleware(err, _req, res, _next) {
  if (err instanceof AIServiceUnavailableError || err?.code === 'AI_SERVICE_UNAVAILABLE') {
    return res.status(503).json({
      error: 'AI_SERVICE_UNAVAILABLE',
      message: err.message
    });
  }

  if (
    err?.code === 'AI_RATE_LIMITED' ||
    err?.code === 'AI_VALIDATION_ERROR' ||
    err?.code === 'INSUFFICIENT_ACADEMIC_CONTEXT'
  ) {
    return res.status(err.statusCode || 400).json({
      error: err.code,
      message: err.message
    });
  }

  if (err?.code === 'AI_UPSTREAM_ERROR' || err?.name === 'AIUpstreamError') {
    return res.status(err.statusCode || 502).json({
      error: err.code || 'AI_UPSTREAM_ERROR',
      message: err.message || 'AI model request failed. Please try again.'
    });
  }

  if (err?.message === 'CORS_ORIGIN_NOT_ALLOWED') {
    return res.status(403).json({ error: 'CORS_FORBIDDEN', message: 'Origin is not permitted.' });
  }

  if (err?.name === 'CastError') {
    return res.status(400).json({ error: 'INVALID_ID', message: 'Invalid resource identifier.' });
  }

  if (err?.code === 11000) {
    return res.status(409).json({
      error: 'DUPLICATE_RECORD',
      message: 'A record with these unique details already exists.'
    });
  }

  if (err?.name === 'ValidationError') {
    return res.status(400).json({
      error: 'VALIDATION_ERROR',
      message: Object.values(err.errors || {})[0]?.message || 'Validation failed.'
    });
  }

  if (err?.name === 'MulterError') {
    return res.status(400).json({
      error: 'UPLOAD_ERROR',
      message: err.message || 'Invalid file upload.'
    });
  }

  const status = err?.statusCode || err?.status || 500;
  if (status >= 500 && process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
    console.error('[API Error 500]', err?.message || err);
  }
  return res.status(status).json({
    error: err?.code || 'INTERNAL_SERVER_ERROR',
    message: status >= 500 ? 'An unexpected server error occurred.' : err.message
  });
}
