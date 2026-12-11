import AcademicResource, { ACCESS_SCOPES, DOCUMENT_TYPES } from '../../../models/AcademicResource.js';
import Subject from '../../../models/Subject.js';
import { logAIInteraction } from '../services/aiTelemetryService.js';
import { invalidateAICache } from '../../../services/ai/aiGateway.js';
import { generateDocumentEmbeddings } from '../rag/embeddingService.js';
import { deleteResourceChunks, replaceResourceChunks } from '../rag/vectorStoreService.js';
import {
  computeFileHash,
  deleteDocumentFromDisk,
  readDocumentFromDisk,
  saveDocumentToDisk,
  validateAcademicFileMeta
} from './fileStorageService.js';
import { parseAcademicDocument } from './documentParserService.js';
import { chunkAcademicPages } from './chunkingService.js';

function sanitizeTags(rawTags) {
  if (!rawTags) return [];
  const arr = Array.isArray(rawTags) ? rawTags : String(rawTags).split(',');
  return Array.from(
    new Set(
      arr
        .map((t) => String(t || '').trim().toLowerCase())
        .filter((t) => t.length >= 2 && t.length <= 40)
    )
  ).slice(0, 15);
}

/**
 * Complete, idempotent academic document ingestion pipeline:
 * validate -> hash & dedupe -> store file on disk -> parse pages/slides ->
 * LangChain RecursiveCharacterTextSplitter -> Gemini embeddings -> MongoDB vector chunks.
 */
export async function ingestAcademicDocument({
  user,
  subjectId,
  file,
  title = '',
  unitTitle = '',
  topic = '',
  academicYear = '',
  documentType = 'LECTURE_NOTES',
  accessScope = 'SUBJECT',
  tags = [],
  replaceExisting = false
}) {
  const started = Date.now();
  if (!subjectId || !file?.buffer) {
    const err = new Error('subjectId and file (PDF/DOCX/PPTX/TXT/MD) are required.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  const subject = await Subject.findById(subjectId).lean();
  if (!subject) {
    const err = new Error('Subject not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const { cleanName, mime } = validateAcademicFileMeta(file.originalname, file.mimetype);
  const safeDocType = DOCUMENT_TYPES.includes(String(documentType || '').toUpperCase())
    ? String(documentType).toUpperCase()
    : 'LECTURE_NOTES';
  const safeScope = ACCESS_SCOPES.includes(String(accessScope || '').toUpperCase())
    ? String(accessScope).toUpperCase()
    : 'SUBJECT';

  const fileHash = computeFileHash(file.buffer);
  const existingDuplicate = await AcademicResource.findOne({ subjectId: subject._id, fileHash });

  if (existingDuplicate && !replaceExisting) {
    const err = new Error(
      `This document ("${existingDuplicate.title}") is already indexed for this subject. Enable replaceExisting or re-index the existing record.`
    );
    err.statusCode = 409;
    err.code = 'DUPLICATE_DOCUMENT';
    err.existingResourceId = String(existingDuplicate._id);
    throw err;
  }

  // Parse document BEFORE committing DB records to fail fast on empty/corrupted files
  const parsed = await parseAcademicDocument({
    buffer: file.buffer,
    mimeType: mime,
    originalFilename: cleanName
  });

  if (!parsed.fullText || parsed.fullText.length < 20) {
    const err = new Error('Could not extract sufficient text from uploaded document.');
    err.statusCode = 400;
    err.code = 'EMPTY_DOCUMENT';
    throw err;
  }

  const stored = await saveDocumentToDisk({
    buffer: file.buffer,
    originalFilename: cleanName,
    subjectId: subject._id
  });

  let resource = null;
  if (existingDuplicate && replaceExisting) {
    if (existingDuplicate.storagePath) {
      await deleteDocumentFromDisk(existingDuplicate.storagePath);
    }
    existingDuplicate.title = String(title || cleanName).trim();
    existingDuplicate.originalFilename = cleanName;
    existingDuplicate.mimeType = mime;
    existingDuplicate.sizeBytes = file.size || file.buffer.length;
    existingDuplicate.storagePath = stored.relativePath;
    existingDuplicate.documentType = safeDocType;
    existingDuplicate.accessScope = safeScope;
    existingDuplicate.unitTitle = String(unitTitle || '').trim();
    existingDuplicate.topic = String(topic || '').trim();
    existingDuplicate.academicYear = String(academicYear || '').trim();
    existingDuplicate.tags = sanitizeTags(tags);
    existingDuplicate.version = (existingDuplicate.version || 1) + 1;
    existingDuplicate.status = 'PROCESSING';
    existingDuplicate.indexingStatus = 'PROCESSING';
    existingDuplicate.indexingError = '';
    resource = await existingDuplicate.save();
  } else {
    resource = await AcademicResource.create({
      institutionId: 'default-institution',
      departmentId: subject.departmentId,
      courseId: subject.courseId,
      subjectId: subject._id,
      semester: Number(subject.semester || 1),
      academicYear: String(academicYear || '').trim(),
      uploadedBy: user._id,
      title: String(title || cleanName).trim(),
      originalFilename: cleanName,
      mimeType: mime,
      sizeBytes: file.size || file.buffer.length,
      storagePath: stored.relativePath,
      fileHash,
      documentType: safeDocType,
      accessScope: safeScope,
      unitTitle: String(unitTitle || '').trim(),
      topic: String(topic || '').trim(),
      tags: sanitizeTags(tags),
      pageCount: parsed.pageCount,
      extractedCharCount: parsed.fullText.length,
      ocrApplied: parsed.ocrApplied,
      version: 1,
      status: 'PROCESSING',
      indexingStatus: 'PROCESSING'
    });
  }

  try {
    const langchainDocs = await chunkAcademicPages({
      pages: parsed.pages,
      baseMetadata: {
        resourceId: String(resource._id),
        institutionId: resource.institutionId,
        departmentId: subject.departmentId ? String(subject.departmentId) : null,
        courseId: subject.courseId ? String(subject.courseId) : null,
        subjectId: String(subject._id),
        semester: Number(subject.semester || 1),
        documentTitle: resource.title,
        originalFilename: resource.originalFilename,
        documentType: resource.documentType,
        accessScope: resource.accessScope,
        unitTitle: resource.unitTitle,
        topic: resource.topic,
        version: resource.version
      }
    });

    const chunkTexts = langchainDocs.map((d) => d.pageContent);
    const { vectors, model, dimensions } = await generateDocumentEmbeddings({
      user,
      texts: chunkTexts,
      strict: false,
      metadata: { resourceId: String(resource._id), subjectId: String(subject._id) }
    });

    await replaceResourceChunks({ resource, langchainDocs, vectors });

    resource.pageCount = parsed.pageCount;
    resource.extractedCharCount = parsed.fullText.length;
    resource.chunkCount = langchainDocs.length;
    resource.ocrApplied = parsed.ocrApplied;
    resource.embeddingModel = vectors ? model : '';
    resource.embeddingDimensions = dimensions;
    resource.status = 'READY';
    resource.indexingStatus = vectors ? 'INDEXED' : 'READY';
    resource.indexingError = vectors
      ? ''
      : 'Indexed with lexical search fallback (Gemini embeddings unavailable until GEMINI_API_KEY is configured).';
    resource.lastIndexedAt = new Date();
    await resource.save();

    await logAIInteraction({
      user,
      feature: 'DOCUMENT_INGESTION',
      model: model || 'text-splitter',
      provider: vectors ? 'gemini' : 'local-lexical',
      latencyMs: Date.now() - started,
      retrievedChunkCount: langchainDocs.length,
      status: 'SUCCESS',
      metadata: {
        resourceId: String(resource._id),
        subjectId: String(subject._id),
        chunkCount: langchainDocs.length,
        embeddingDimensions: dimensions,
        ocrApplied: parsed.ocrApplied
      }
    });

    // Immediately invalidate cached RAG responses for this subject so updated syllabus/notes take effect
    await invalidateAICache({ subjectId: String(subject._id) }).catch(() => {});

    return AcademicResource.findById(resource._id)
      .populate('subjectId', 'code name semester')
      .populate('departmentId', 'code name')
      .populate('courseId', 'code name')
      .populate('uploadedBy', 'name role')
      .lean();
  } catch (err) {
    resource.status = 'FAILED';
    resource.indexingStatus = 'FAILED';
    resource.indexingError = String(err?.message || 'Document indexing failed.');
    await resource.save();

    await logAIInteraction({
      user,
      feature: 'DOCUMENT_INGESTION',
      model: 'ingestion-pipeline',
      latencyMs: Date.now() - started,
      status: 'ERROR',
      errorCode: err.code || 'INGESTION_ERROR',
      metadata: { resourceId: String(resource._id) }
    });
    throw err;
  }
}

export async function reindexAcademicDocument({ user, resourceId }) {
  const resource = await AcademicResource.findById(resourceId);
  if (!resource) {
    const err = new Error('Academic document not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  let buffer = null;
  if (resource.storagePath) {
    try {
      buffer = await readDocumentFromDisk(resource.storagePath);
    } catch {
      buffer = null;
    }
  }

  if (!buffer) {
    const err = new Error('Stored source file not found on disk. Please re-upload the document.');
    err.statusCode = 404;
    err.code = 'SOURCE_FILE_MISSING';
    throw err;
  }

  return ingestAcademicDocument({
    user,
    subjectId: resource.subjectId,
    file: {
      buffer,
      originalname: resource.originalFilename,
      mimetype: resource.mimeType,
      size: buffer.length
    },
    title: resource.title,
    unitTitle: resource.unitTitle,
    topic: resource.topic,
    academicYear: resource.academicYear,
    documentType: resource.documentType,
    accessScope: resource.accessScope,
    tags: resource.tags,
    replaceExisting: true
  });
}

export async function deleteAcademicDocument(resourceId) {
  const resource = await AcademicResource.findById(resourceId);
  if (!resource) {
    const err = new Error('Academic document not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  await deleteResourceChunks(resource._id);
  if (resource.storagePath) {
    await deleteDocumentFromDisk(resource.storagePath);
  }
  await AcademicResource.findByIdAndDelete(resource._id);
  await invalidateAICache({ subjectId: String(resource.subjectId) }).catch(() => {});
  return resource;
}
