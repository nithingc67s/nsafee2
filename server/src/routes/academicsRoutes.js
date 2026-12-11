import { Router } from 'express';
import Department from '../models/Department.js';
import Course from '../models/Course.js';
import Subject from '../models/Subject.js';
import FacultyAssignment from '../models/FacultyAssignment.js';
import Enrollment from '../models/Enrollment.js';
import Examination from '../models/Examination.js';
import ExamAttempt from '../models/ExamAttempt.js';
import Result from '../models/Result.js';
import CodingSubmission from '../models/CodingSubmission.js';
import { authenticateUser } from '../middleware/authMiddleware.js';
import { authorizeRoles, getFacultySubjectIds, getStudentSubjectIds } from '../middleware/rbacMiddleware.js';
import { validateBody } from '../middleware/validateMiddleware.js';
import { courseSchema, departmentSchema, subjectSchema } from '../validators/schemas.js';
import { recordAudit } from '../utils/auditLogger.js';

const router = Router();
router.use(authenticateUser);

// Departments
router.get('/departments', async (_req, res, next) => {
  try {
    const departments = await Department.find().sort({ code: 1 }).lean();
    return res.json({ departments });
  } catch (err) {
    return next(err);
  }
});

router.post('/departments', authorizeRoles('ADMIN'), validateBody(departmentSchema), async (req, res, next) => {
  try {
    const dept = await Department.create(req.body);
    await recordAudit({ req, action: 'DEPARTMENT_CREATED', entityType: 'Department', entityId: dept._id });
    return res.status(201).json({ department: dept });
  } catch (err) {
    return next(err);
  }
});

router.delete('/departments/:id', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    await Department.findByIdAndDelete(req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// Courses
router.get('/courses', async (_req, res, next) => {
  try {
    const courses = await Course.find().populate('departmentId', 'code name').sort({ code: 1 }).lean();
    return res.json({ courses });
  } catch (err) {
    return next(err);
  }
});

router.post('/courses', authorizeRoles('ADMIN'), validateBody(courseSchema), async (req, res, next) => {
  try {
    const course = await Course.create(req.body);
    const populated = await Course.findById(course._id).populate('departmentId', 'code name').lean();
    await recordAudit({ req, action: 'COURSE_CREATED', entityType: 'Course', entityId: course._id });
    return res.status(201).json({ course: populated });
  } catch (err) {
    return next(err);
  }
});

router.delete('/courses/:id', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    await Course.findByIdAndDelete(req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// Subjects (role-scoped read)
router.get('/subjects', async (req, res, next) => {
  try {
    let filter = {};
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      filter._id = { $in: ids };
    } else if (req.user.role === 'STUDENT') {
      const ids = await getStudentSubjectIds(req.user._id);
      filter._id = { $in: ids };
    }
    const subjects = await Subject.find(filter)
      .populate('courseId', 'code name')
      .populate('departmentId', 'code name')
      .sort({ code: 1 })
      .lean();
    return res.json({ subjects });
  } catch (err) {
    return next(err);
  }
});

router.post('/subjects', authorizeRoles('ADMIN'), validateBody(subjectSchema), async (req, res, next) => {
  try {
    const subject = await Subject.create(req.body);
    const populated = await Subject.findById(subject._id)
      .populate('courseId', 'code name')
      .populate('departmentId', 'code name')
      .lean();
    await recordAudit({ req, action: 'SUBJECT_CREATED', entityType: 'Subject', entityId: subject._id });
    return res.status(201).json({ subject: populated });
  } catch (err) {
    return next(err);
  }
});

router.patch('/subjects/:id', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(req.params.id))) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this subject.' });
      }
    }
    const allowed = {};
    if (typeof req.body.syllabusSummary === 'string') allowed.syllabusSummary = req.body.syllabusSummary;
    if (Array.isArray(req.body.units)) allowed.units = req.body.units;
    if (req.user.role === 'ADMIN' && req.body.name) allowed.name = req.body.name;

    const updated = await Subject.findByIdAndUpdate(
      req.params.id,
      { $set: allowed },
      { returnDocument: 'after' }
    )
      .populate('courseId', 'code name')
      .populate('departmentId', 'code name')
      .lean();
    return res.json({ subject: updated });
  } catch (err) {
    return next(err);
  }
});

router.delete('/subjects/:id', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    await Subject.findByIdAndDelete(req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// Faculty Assignments
router.get('/faculty-assignments', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const filter = req.user.role === 'FACULTY' ? { facultyId: req.user._id, isActive: true } : {};
    const assignments = await FacultyAssignment.find(filter)
      .populate('facultyId', 'name email employeeId')
      .populate('subjectId', 'code name semester')
      .sort({ createdAt: -1 })
      .lean();
    return res.json({ assignments });
  } catch (err) {
    return next(err);
  }
});

router.post('/faculty-assignments', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    const { facultyId, subjectId, academicYear = '2026-27', section = 'A' } = req.body;
    if (!facultyId || !subjectId) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'facultyId and subjectId are required.' });
    }
    const assignment = await FacultyAssignment.findOneAndUpdate(
      { facultyId, subjectId },
      { $set: { academicYear, section, assignedBy: req.user._id, isActive: true } },
      { upsert: true, returnDocument: 'after' }
    )
      .populate('facultyId', 'name email employeeId')
      .populate('subjectId', 'code name semester')
      .lean();
    await recordAudit({ req, action: 'FACULTY_ASSIGNED', entityType: 'FacultyAssignment', entityId: assignment._id });
    return res.status(201).json({ assignment });
  } catch (err) {
    return next(err);
  }
});

router.delete('/faculty-assignments/:id', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    await FacultyAssignment.findByIdAndDelete(req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// Student Enrollments
router.get('/enrollments', authorizeRoles('ADMIN', 'FACULTY', 'STUDENT'), async (req, res, next) => {
  try {
    let filter = {};
    if (req.user.role === 'STUDENT') {
      filter.studentId = req.user._id;
    } else if (req.user.role === 'FACULTY') {
      const subjectIds = await getFacultySubjectIds(req.user._id);
      filter.subjectId = { $in: subjectIds };
    }
    const enrollments = await Enrollment.find(filter)
      .populate('studentId', 'name email rollNumber')
      .populate('subjectId', 'code name semester')
      .populate('courseId', 'code name')
      .sort({ createdAt: -1 })
      .lean();
    return res.json({ enrollments });
  } catch (err) {
    return next(err);
  }
});

router.post('/enrollments', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    const { studentId, subjectId, academicYear = '2026-27' } = req.body;
    if (!studentId || !subjectId) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'studentId and subjectId are required.' });
    }
    const subject = await Subject.findById(subjectId).lean();
    if (!subject) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Subject not found.' });
    }
    const enrollment = await Enrollment.findOneAndUpdate(
      { studentId, subjectId },
      { $set: { courseId: subject.courseId, academicYear, status: 'ACTIVE' } },
      { upsert: true, returnDocument: 'after' }
    )
      .populate('studentId', 'name email rollNumber')
      .populate('subjectId', 'code name semester')
      .lean();
    await recordAudit({ req, action: 'STUDENT_ENROLLED', entityType: 'Enrollment', entityId: enrollment._id });
    return res.status(201).json({ enrollment });
  } catch (err) {
    return next(err);
  }
});

router.post('/enrollments/bulk', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    const { subjectId, studentIds = [], academicYear = '2026-27' } = req.body || {};
    if (!subjectId || !Array.isArray(studentIds) || studentIds.length === 0) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'subjectId and non-empty studentIds array are required.' });
    }
    const subject = await Subject.findById(subjectId).lean();
    if (!subject) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Subject not found.' });
    }

    const uniqueStudentIds = [...new Set(studentIds.map((id) => String(id)))].slice(0, 500);
    const existing = await Enrollment.find({
      subjectId,
      studentId: { $in: uniqueStudentIds },
      status: 'ACTIVE'
    })
      .select('studentId')
      .lean();
    const existingSet = new Set(existing.map((e) => String(e.studentId)));

    let createdCount = 0;
    let skippedCount = 0;

    for (const sid of uniqueStudentIds) {
      if (existingSet.has(sid)) {
        skippedCount += 1;
        continue;
      }
      await Enrollment.findOneAndUpdate(
        { studentId: sid, subjectId },
        { $set: { courseId: subject.courseId, academicYear, status: 'ACTIVE' } },
        { upsert: true, returnDocument: 'after' }
      );
      createdCount += 1;
    }

    await recordAudit({
      req,
      action: 'BULK_ENROLLMENT_COMPLETED',
      entityType: 'Enrollment',
      entityId: subject._id,
      metadata: { subjectCode: subject.code, createdCount, skippedCount }
    });

    return res.status(201).json({ createdCount, skippedCount });
  } catch (err) {
    return next(err);
  }
});

router.delete('/enrollments/:id', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    await Enrollment.findByIdAndDelete(req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// Scoped Student Directory for Faculty (assigned subjects only) & Admin (all enrolled students)
router.get('/my-students', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const enrollFilter = { status: 'ACTIVE' };
    let scopedSubjectIds = null;
    if (req.user.role === 'FACULTY') {
      scopedSubjectIds = await getFacultySubjectIds(req.user._id);
      enrollFilter.subjectId = { $in: scopedSubjectIds };
    }
    if (req.query.subjectId) {
      if (scopedSubjectIds && !scopedSubjectIds.includes(String(req.query.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this subject.' });
      }
      enrollFilter.subjectId = req.query.subjectId;
    }

    const enrollments = await Enrollment.find(enrollFilter)
      .populate('studentId', 'name email rollNumber academicYear batch section status lastLoginAt')
      .populate('subjectId', 'code name semester')
      .lean();

    const studentMap = new Map();
    for (const en of enrollments) {
      const stu = en.studentId;
      if (!stu?._id) continue;
      const sid = String(stu._id);
      if (!studentMap.has(sid)) {
        studentMap.set(sid, {
          _id: sid,
          name: stu.name,
          email: stu.email,
          rollNumber: stu.rollNumber || '',
          academicYear: stu.academicYear || '',
          batch: stu.batch || '',
          section: stu.section || '',
          status: stu.status || 'ACTIVE',
          lastLoginAt: stu.lastLoginAt || null,
          subjects: []
        });
      }
      if (en.subjectId) {
        studentMap.get(sid).subjects.push({
          _id: String(en.subjectId._id),
          code: en.subjectId.code,
          name: en.subjectId.name,
          semester: en.subjectId.semester
        });
      }
    }

    const studentIds = [...studentMap.keys()];
    const examFilter = scopedSubjectIds ? { subjectId: { $in: scopedSubjectIds } } : {};
    const scopedExams = await Examination.find(examFilter).select('_id').lean();
    const scopedExamIds = scopedExams.map((e) => e._id);

    const [attempts, results, codingAccepted] = studentIds.length
      ? await Promise.all([
          ExamAttempt.find({ studentId: { $in: studentIds }, examId: { $in: scopedExamIds } })
            .select('studentId status')
            .lean(),
          Result.find({ studentId: { $in: studentIds }, examId: { $in: scopedExamIds } })
            .select('studentId percentage passed')
            .lean(),
          CodingSubmission.find({ studentId: { $in: studentIds }, verdict: 'ACCEPTED' })
            .select('studentId problemId')
            .lean()
        ])
      : [[], [], []];

    const search = String(req.query.search || '').trim().toLowerCase();
    let students = [...studentMap.values()].map((stu) => {
      const stuAttempts = attempts.filter((a) => String(a.studentId) === stu._id);
      const stuResults = results.filter((r) => String(r.studentId) === stu._id);
      const solvedSet = new Set(
        codingAccepted.filter((c) => String(c.studentId) === stu._id).map((c) => String(c.problemId))
      );
      const avgScore =
        stuResults.length > 0
          ? Number((stuResults.reduce((s, r) => s + (r.percentage || 0), 0) / stuResults.length).toFixed(1))
          : 0;
      return {
        ...stu,
        attemptsCount: stuAttempts.length,
        evaluatedCount: stuResults.length,
        averageScore: avgScore,
        codingSolved: solvedSet.size
      };
    });

    if (search) {
      students = students.filter(
        (s) =>
          s.name.toLowerCase().includes(search) ||
          s.email.toLowerCase().includes(search) ||
          s.rollNumber.toLowerCase().includes(search)
      );
    }

    return res.json({ students });
  } catch (err) {
    return next(err);
  }
});

export default router;
