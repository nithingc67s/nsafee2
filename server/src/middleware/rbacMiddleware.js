import FacultyAssignment from '../models/FacultyAssignment.js';
import Enrollment from '../models/Enrollment.js';
import ExamAssignment from '../models/ExamAssignment.js';
import Examination from '../models/Examination.js';

export const ROLE_PERMISSIONS = {
  ADMIN: [
    'users:manage',
    'academics:read',
    'academics:write',
    'questions:read',
    'questions:write',
    'exams:read',
    'exams:manage',
    'evaluations:manage',
    'results:publish',
    'proctoring:monitor',
    'proctoring:review',
    'ai:use',
    'analytics:read',
    'audit:read',
    'settings:manage'
  ],
  FACULTY: [
    'academics:read',
    'questions:read',
    'questions:write',
    'exams:read',
    'exams:manage',
    'evaluations:manage',
    'results:publish',
    'proctoring:monitor',
    'proctoring:review',
    'ai:use',
    'analytics:read'
  ],
  STUDENT: [
    'academics:read',
    'exams:read',
    'exams:attempt',
    'results:read_own',
    'ai:study',
    'analytics:read'
  ]
};

export function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required.' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Insufficient role permissions.' });
    }
    return next();
  };
}

export function authorizePermissions(...requiredPermissions) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required.' });
    }
    const granted = ROLE_PERMISSIONS[req.user.role] || [];
    const missing = requiredPermissions.filter((perm) => !granted.includes(perm));
    if (missing.length > 0) {
      return res.status(403).json({ error: 'FORBIDDEN', message: `Missing permissions: ${missing.join(', ')}` });
    }
    return next();
  };
}

export async function getFacultySubjectIds(facultyId) {
  const assignments = await FacultyAssignment.find({ facultyId, isActive: true }).select('subjectId').lean();
  return assignments.map((a) => String(a.subjectId));
}

export async function getStudentSubjectIds(studentId) {
  const enrollments = await Enrollment.find({ studentId, status: 'ACTIVE' }).select('subjectId').lean();
  return enrollments.map((e) => String(e.subjectId));
}

export function authorizeFacultyAssignment(subjectIdResolver) {
  return async (req, res, next) => {
    try {
      if (!req.user) return res.status(401).json({ error: 'UNAUTHORIZED' });
      if (req.user.role === 'ADMIN') return next();
      if (req.user.role !== 'FACULTY') {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Faculty or Admin access required.' });
      }
      const subjectId = await subjectIdResolver(req);
      if (!subjectId) {
        return res.status(400).json({ error: 'BAD_REQUEST', message: 'Subject identifier is required.' });
      }
      const assigned = await FacultyAssignment.exists({
        facultyId: req.user._id,
        subjectId,
        isActive: true
      });
      if (!assigned) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'You are not assigned to this subject.' });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

export function authorizeStudentOwnership(ownerIdResolver) {
  return async (req, res, next) => {
    try {
      if (!req.user) return res.status(401).json({ error: 'UNAUTHORIZED' });
      if (req.user.role === 'ADMIN') return next();
      const ownerId = await ownerIdResolver(req);
      if (!ownerId || String(ownerId) !== String(req.user._id)) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'You can only access your own records.' });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

export function authorizeExamAccess(examIdParam = 'id') {
  return async (req, res, next) => {
    try {
      const examId = req.params[examIdParam] || req.body?.examId;
      const exam = await Examination.findById(examId);
      if (!exam) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Examination not found.' });
      }
      req.exam = exam;

      if (req.user.role === 'ADMIN') return next();

      if (req.user.role === 'FACULTY') {
        const assigned = await FacultyAssignment.exists({
          facultyId: req.user._id,
          subjectId: exam.subjectId,
          isActive: true
        });
        if (!assigned) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Faculty is not assigned to this examination subject.' });
        }
        return next();
      }

      if (req.user.role === 'STUDENT') {
        const visibleStates = ['PUBLISHED', 'IN_PROGRESS', 'COMPLETED', 'EVALUATION_PENDING', 'EVALUATED', 'RESULTS_PUBLISHED'];
        if (!visibleStates.includes(exam.status)) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Examination is not accessible to students yet.' });
        }
        const [directAssign, enrolled] = await Promise.all([
          ExamAssignment.exists({ examId: exam._id, studentId: req.user._id, status: 'ASSIGNED' }),
          Enrollment.exists({ studentId: req.user._id, subjectId: exam.subjectId, status: 'ACTIVE' })
        ]);
        if (!directAssign && !enrolled) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'You are not assigned to or enrolled in this examination.' });
        }
        return next();
      }

      return res.status(403).json({ error: 'FORBIDDEN' });
    } catch (err) {
      return next(err);
    }
  };
}
