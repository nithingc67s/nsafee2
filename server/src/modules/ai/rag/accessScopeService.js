import mongoose from 'mongoose';
import Subject from '../../../models/Subject.js';
import { getFacultySubjectIds, getStudentSubjectIds } from '../../../middleware/rbacMiddleware.js';

function toObjectId(id) {
  if (!id) return null;
  if (id instanceof mongoose.Types.ObjectId) return id;
  return mongoose.Types.ObjectId.isValid(String(id)) ? new mongoose.Types.ObjectId(String(id)) : null;
}

/**
 * Strictly computes permitted MongoDB vector-search pre-filters from authenticated
 * database records (Enrollment / FacultyAssignment / Subject). Never trusts client-supplied
 * role, department, or accessScope escalation fields.
 */
export async function resolveAuthorizedKnowledgeScope({
  user,
  subjectId = null,
  courseId = null,
  departmentId = null,
  semester = null,
  unitTitle = '',
  documentTypes = []
}) {
  if (!user) {
    const err = new Error('Authentication required for knowledge retrieval.');
    err.statusCode = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  let subject = null;
  if (subjectId) {
    const validSid = toObjectId(subjectId);
    if (!validSid) {
      const err = new Error('Invalid subjectId.');
      err.statusCode = 400;
      err.code = 'VALIDATION_ERROR';
      throw err;
    }
    subject = await Subject.findById(validSid).lean();
    if (!subject) {
      const err = new Error('Subject not found.');
      err.statusCode = 404;
      err.code = 'NOT_FOUND';
      throw err;
    }
  }

  const preFilter = {};
  let allowedSubjectIds = null;

  if (user.role === 'STUDENT') {
    const enrolledIds = await getStudentSubjectIds(user._id);
    allowedSubjectIds = enrolledIds;

    if (subjectId) {
      if (!enrolledIds.includes(String(subjectId))) {
        const err = new Error('You are not enrolled in this subject.');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
      }
      preFilter.subjectId = toObjectId(subjectId);
    } else {
      preFilter.subjectId = { $in: enrolledIds.map(toObjectId).filter(Boolean) };
    }

    // Students can never retrieve FACULTY_ONLY documents
    preFilter.accessScope = { $in: ['INSTITUTION', 'DEPARTMENT', 'COURSE', 'SUBJECT'] };
  } else if (user.role === 'FACULTY') {
    const assignedIds = await getFacultySubjectIds(user._id);
    allowedSubjectIds = assignedIds;

    if (subjectId) {
      if (!assignedIds.includes(String(subjectId))) {
        const err = new Error('You are not assigned to this subject.');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
      }
      preFilter.subjectId = toObjectId(subjectId);
    } else {
      preFilter.subjectId = { $in: assignedIds.map(toObjectId).filter(Boolean) };
    }
  } else if (user.role === 'ADMIN') {
    if (subjectId) {
      preFilter.subjectId = toObjectId(subjectId);
    }
    if (courseId && toObjectId(courseId)) {
      preFilter.courseId = toObjectId(courseId);
    }
    if (departmentId && toObjectId(departmentId)) {
      preFilter.departmentId = toObjectId(departmentId);
    }
  } else {
    const err = new Error('Role is not authorized to query academic knowledge.');
    err.statusCode = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }

  if (semester !== null && semester !== undefined && semester !== '') {
    const semNum = Number(semester);
    if (Number.isInteger(semNum) && semNum >= 1 && semNum <= 16) {
      preFilter.semester = semNum;
    }
  }

  if (unitTitle && String(unitTitle).trim()) {
    preFilter.unitTitle = String(unitTitle).trim();
  }

  if (Array.isArray(documentTypes) && documentTypes.length > 0) {
    preFilter.documentType = { $in: documentTypes };
  }

  return {
    preFilter,
    allowedSubjectIds,
    subject
  };
}
