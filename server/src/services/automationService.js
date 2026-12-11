import AutomationRule from '../models/AutomationRule.js';
import AutomationRun from '../models/AutomationRun.js';
import Examination from '../models/Examination.js';
import Enrollment from '../models/Enrollment.js';
import ProctoringSession from '../models/ProctoringSession.js';
import Result from '../models/Result.js';
import User from '../models/User.js';
import { notifyUsers } from '../utils/notificationHelper.js';

const DEFAULT_RULES = [
  {
    name: 'Upcoming Examination Reminder Dispatch',
    description: 'Notifies enrolled students about currently published or active examinations.',
    triggerType: 'EXAM_REMINDER',
    isActive: true,
    targetRole: 'STUDENT',
    config: {
      riskThreshold: 50,
      messageTemplate: 'Reminder: You have an active or scheduled NSAFEE examination awaiting completion.'
    }
  },
  {
    name: 'High-Risk Proctoring Escalation',
    description: 'Alerts faculty and administrators when proctoring sessions exceed the configured advisory risk threshold.',
    triggerType: 'HIGH_RISK_PROCTORING_ALERT',
    isActive: true,
    targetRole: 'FACULTY',
    config: {
      riskThreshold: 50,
      messageTemplate: 'Integrity review required for proctoring session(s) exceeding advisory risk threshold.'
    }
  },
  {
    name: 'Published Result Notification Sync',
    description: 'Sends official notification alerts to students with published examination results.',
    triggerType: 'RESULT_PUBLISHED_ALERT',
    isActive: true,
    targetRole: 'STUDENT',
    config: {
      riskThreshold: 50,
      messageTemplate: 'Your finalized NSAFEE examination result is published and ready to view.'
    }
  }
];

export async function ensureDefaultAutomationRules(actorId = null) {
  const count = await AutomationRule.countDocuments();
  if (count > 0) return;
  await AutomationRule.insertMany(
    DEFAULT_RULES.map((rule) => ({
      ...rule,
      createdBy: actorId
    }))
  );
}

export async function executeAutomationRule(rule, { actor = null, retryOfRunId = null } = {}) {
  const startedAt = Date.now();
  let affectedCount = 0;
  let summary = '';
  let status = retryOfRunId ? 'RETRIED' : 'SUCCESS';
  let errorMessage = '';

  try {
    if (rule.triggerType === 'EXAM_REMINDER') {
      const activeExams = await Examination.find({ status: { $in: ['PUBLISHED', 'IN_PROGRESS'] } })
        .select('_id title subjectId')
        .lean();
      if (activeExams.length === 0) {
        summary = 'No published or active examinations required reminders.';
      } else {
        const subjectIds = activeExams.map((e) => e.subjectId);
        const studentIds = await Enrollment.distinct('studentId', {
          subjectId: { $in: subjectIds },
          status: 'ACTIVE'
        });
        if (studentIds.length > 0) {
          await notifyUsers({
            recipientIds: studentIds,
            type: 'EXAM',
            title: `Exam Reminder: ${activeExams[0].title}${activeExams.length > 1 ? ` (+${activeExams.length - 1} more)` : ''}`,
            message:
              rule.config?.messageTemplate ||
              'You have an active or scheduled examination on NSAFEE. Please complete your readiness check on time.',
            link: '/student/exams'
          });
        }
        affectedCount = studentIds.length;
        summary = `Dispatched examination reminders to ${studentIds.length} enrolled student(s) across ${activeExams.length} exam(s).`;
      }
    } else if (rule.triggerType === 'HIGH_RISK_PROCTORING_ALERT') {
      const threshold = Number(rule.config?.riskThreshold ?? 50);
      const flaggedSessions = await ProctoringSession.find({
        $or: [{ riskScore: { $gte: threshold } }, { requiresHumanReview: true }]
      })
        .select('_id examId riskScore')
        .lean();

      if (flaggedSessions.length === 0) {
        summary = `No proctoring sessions exceeded advisory threshold (${threshold}).`;
      } else {
        const reviewers = await User.find({
          role: { $in: ['ADMIN', 'FACULTY'] },
          status: 'ACTIVE'
        })
          .select('_id')
          .lean();
        const reviewerIds = reviewers.map((u) => u._id);
        if (reviewerIds.length > 0) {
          await notifyUsers({
            recipientIds: reviewerIds,
            type: 'PROCTORING',
            title: `Proctoring Escalation: ${flaggedSessions.length} Flagged Session(s)`,
            message:
              rule.config?.messageTemplate ||
              `${flaggedSessions.length} proctoring session(s) met or exceeded advisory risk threshold ${threshold} and require human review.`,
            link: '/faculty/reviews'
          });
        }
        affectedCount = reviewerIds.length;
        summary = `Escalated ${flaggedSessions.length} flagged session(s) to ${reviewerIds.length} reviewer(s).`;
      }
    } else if (rule.triggerType === 'RESULT_PUBLISHED_ALERT') {
      const published = await Result.find({ isPublished: true }).select('studentId').lean();
      const studentIds = [...new Set(published.map((r) => String(r.studentId)))];
      if (studentIds.length > 0) {
        await notifyUsers({
          recipientIds: studentIds,
          type: 'EVALUATION',
          title: 'Published Examination Results Available',
          message:
            rule.config?.messageTemplate ||
            'Your official published examination results are available in the Student Results portal.',
          link: '/student/results'
        });
      }
      affectedCount = studentIds.length;
      summary = `Notified ${studentIds.length} student(s) regarding published results.`;
    } else if (rule.triggerType === 'SUBMISSION_CONFIRMATION') {
      const recentResults = await Result.find().sort({ createdAt: -1 }).limit(50).select('studentId').lean();
      const studentIds = [...new Set(recentResults.map((r) => String(r.studentId)))];
      if (studentIds.length > 0) {
        await notifyUsers({
          recipientIds: studentIds,
          type: 'EXAM',
          title: 'Examination Submission Recorded',
          message:
            rule.config?.messageTemplate ||
            'Your examination attempt has been securely recorded by NSAFEE.',
          link: '/student/exams'
        });
      }
      affectedCount = studentIds.length;
      summary = `Verified submission confirmations for ${studentIds.length} student(s).`;
    } else {
      // INSTITUTIONAL_DIGEST
      const roleFilter =
        rule.targetRole && rule.targetRole !== 'ALL'
          ? { role: rule.targetRole, status: 'ACTIVE' }
          : { status: 'ACTIVE' };
      const recipients = await User.find(roleFilter).select('_id').lean();
      const recipientIds = recipients.map((u) => u._id);
      if (recipientIds.length > 0) {
        await notifyUsers({
          recipientIds,
          type: 'SYSTEM',
          title: rule.name,
          message:
            rule.config?.messageTemplate ||
            'Institutional NSAFEE operational summary has been generated.',
          link: '/notifications'
        });
      }
      affectedCount = recipientIds.length;
      summary = `Delivered institutional digest to ${recipientIds.length} active user(s).`;
    }
  } catch (err) {
    status = 'FAILED';
    errorMessage = err?.message || 'Automation execution failed.';
    summary = errorMessage;
  }

  const durationMs = Math.max(1, Date.now() - startedAt);
  const run = await AutomationRun.create({
    ruleId: rule._id,
    ruleName: rule.name,
    triggerType: rule.triggerType,
    triggeredBy: actor?._id || null,
    status,
    affectedCount,
    summary,
    errorMessage,
    retryOfRunId,
    durationMs
  });

  await AutomationRule.findByIdAndUpdate(rule._id, {
    $set: {
      lastRunAt: new Date(),
      lastRunStatus: status === 'FAILED' ? 'FAILED' : 'SUCCESS'
    },
    $inc: { runCount: 1 }
  });

  return run;
}
