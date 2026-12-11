import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { getEnvAIConfig } from '../config/aiConfig.js';

export const ALLOWED_DOCUMENT_EXTENSIONS = new Set(['.pdf', '.docx', '.pptx', '.txt', '.md']);

export const ALLOWED_DOCUMENT_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'application/octet-stream'
]);

export const MAX_DOCUMENT_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB

export function getStorageRoot() {
  const cfg = getEnvAIConfig();
  return path.resolve(process.cwd(), cfg.storageDir);
}

export function computeFileHash(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function validateAcademicFileMeta(originalFilename = '', mimeType = '') {
  const cleanName = path.basename(String(originalFilename || '').trim());
  const ext = path.extname(cleanName).toLowerCase();
  const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();

  if (!ALLOWED_DOCUMENT_EXTENSIONS.has(ext)) {
    const err = new Error('Only PDF, DOCX, PPTX, TXT, and Markdown (.md) academic documents are permitted.');
    err.statusCode = 400;
    err.code = 'UNSUPPORTED_FILE_TYPE';
    throw err;
  }

  if (mime && !ALLOWED_DOCUMENT_MIMES.has(mime)) {
    const err = new Error(`Unsupported MIME type "${mime}" for academic document upload.`);
    err.statusCode = 400;
    err.code = 'UNSUPPORTED_FILE_TYPE';
    throw err;
  }

  return { cleanName, ext, mime: mime || 'application/octet-stream' };
}

export async function saveDocumentToDisk({ buffer, originalFilename, subjectId }) {
  const { ext } = validateAcademicFileMeta(originalFilename);
  const root = getStorageRoot();
  const safeSubjectSegment = String(subjectId || 'general').replace(/[^a-zA-Z0-9_-]/g, '');
  const targetDir = path.join(root, safeSubjectSegment);
  await fs.mkdir(targetDir, { recursive: true });

  const uniqueFilename = `${Date.now()}-${crypto.randomUUID()}${ext}`;
  const absolutePath = path.join(targetDir, uniqueFilename);

  // Guard against path traversal
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(absolutePath);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new Error('Invalid document storage path.');
  }

  await fs.writeFile(resolvedTarget, buffer);
  return {
    relativePath: path.relative(resolvedRoot, resolvedTarget),
    absolutePath: resolvedTarget,
    fileHash: computeFileHash(buffer)
  };
}

export async function readDocumentFromDisk(relativePath) {
  if (!relativePath) return null;
  const resolvedRoot = path.resolve(getStorageRoot());
  const resolvedTarget = path.resolve(resolvedRoot, relativePath);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new Error('Invalid document storage path.');
  }
  return fs.readFile(resolvedTarget);
}

export async function deleteDocumentFromDisk(relativePath) {
  if (!relativePath) return;
  try {
    const resolvedRoot = path.resolve(getStorageRoot());
    const resolvedTarget = path.resolve(resolvedRoot, relativePath);
    if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) return;
    await fs.unlink(resolvedTarget);
  } catch {
    // File may already be deleted or stored in ephemeral test environment
  }
}
