import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Code2,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Copy,
  Eye,
  Rocket,
  Save,
  ShieldCheck,
  Layers,
  X,
  CheckCircle2,
  Lock,
  Sparkles
} from 'lucide-react';
import { FacultyLayout } from '../components/layouts/RoleLayouts.jsx';
import { ExamAIQuestionPaperGenerator } from '../components/ExamAIQuestionPaperGenerator.jsx';
import { api, getErrorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';

const NEXT_STATES = {
  DRAFT: ['SCHEDULED', 'PUBLISHED', 'CANCELLED'],
  SCHEDULED: ['PUBLISHED', 'IN_PROGRESS', 'CANCELLED'],
  PUBLISHED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'EVALUATION_PENDING', 'CANCELLED'],
  COMPLETED: ['EVALUATION_PENDING', 'EVALUATED'],
  EVALUATION_PENDING: ['EVALUATED'],
  EVALUATED: ['RESULTS_PUBLISHED'],
  RESULTS_PUBLISHED: [],
  CANCELLED: []
};

const DEFAULT_SECTIONS = [
  { sectionId: 'sec-quiz', title: 'Section A · Conceptual & Objective', description: 'Quiz engine items', order: 1 },
  { sectionId: 'sec-coding', title: 'Section B · Programming Assessment', description: 'Sandboxed coding tasks', order: 2 }
];

function toLocalDateTimeInput(dateValue) {
  const d = new Date(dateValue);
  const offsetMs = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offsetMs).toISOString().slice(0, 16);
}

function buildInitialForm(subjectId = '') {
  const defaultStart = toLocalDateTimeInput(Date.now() - 5 * 60 * 1000);
  const defaultEnd = toLocalDateTimeInput(Date.now() + 4 * 60 * 60 * 1000);
  return {
    title: '',
    description: '',
    subjectId,
    assessmentType: 'HYBRID',
    academicYear: '2026-27',
    semester: 'Semester 5',
    batch: '2026',
    section: 'A',
    startTime: defaultStart,
    endTime: defaultEnd,
    durationMinutes: 60,
    passingMarks: 4,
    instructions: 'Read all instructions carefully before beginning the examination.',
    proctoringConfig: {
      enabled: true,
      requireCamera: true,
      requireFullscreen: true,
      requireSafeExamBrowser: false,
      sebConfigKeyHash: '',
      allowCopyPaste: false,
      allowRightClick: false,
      allowPrint: false,
      maxTabSwitches: 5,
      riskThreshold: 50,
      policyVersion: 'v3.0',
      materialPreset: 'STRICT_CLOSED_BOOK',
      permittedObjects: [],
      detectors: {
        faceDetection: true,
        multiplePerson: true,
        headPose: true,
        eyeGaze: true,
        mouthTracking: true,
        blinkDetection: true,
        motionAnalysis: true,
        objectDetection: true,
        poseAndHand: true,
        audioMonitoring: true
      },
      temporalConfig: {
        minPersistenceSec: 5,
        persistenceWindowSec: 30,
        cooldownMs: 12000,
        motionThreshold: 0.16
      },
      privacyConfig: {
        retainVideo: false,
        captureEvidenceSnapshots: false,
        retentionDays: 30
      },
      riskThresholds: { medium: 25, high: 50, critical: 75 }
    },
    settings: {
      shuffleQuestions: false,
      shuffleOptions: false,
      negativeMarkingEnabled: false,
      maxAttempts: 1,
      lateSubmissionPolicy: 'DISALLOW',
      allowReviewBeforeSubmit: true,
      autoSubmitOnExpiry: true
    }
  };
}

export function ExamBuilderPage() {
  const { showToast } = useToast();
  const [subjects, setSubjects] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [codingProblems, setCodingProblems] = useState([]);
  const [availableRuntimes, setAvailableRuntimes] = useState(['javascript', 'python', 'c', 'cpp']);
  const [executionProvider, setExecutionProvider] = useState('ISOLATED_WORKER');
  const [exams, setExams] = useState([]);

  const [editingExamId, setEditingExamId] = useState(null);
  const [builderMode, setBuilderMode] = useState('DESIGNER'); // DESIGNER | AI_PAPER
  const [activeEngine, setActiveEngine] = useState('QUIZ'); // QUIZ | CODE
  const [activeConfigTab, setActiveConfigTab] = useState('GENERAL'); // GENERAL | SECURITY | SETTINGS
  const [form, setForm] = useState(() => buildInitialForm(''));
  const [sections, setSections] = useState(DEFAULT_SECTIONS);
  const [newSectionTitle, setNewSectionTitle] = useState('');
  const [taskStack, setTaskStack] = useState([]); // unified ordered list of { uid, kind: 'QUIZ'|'CODING', refId, title, type, marks, sectionId, submissionLimit, allowedLanguages }
  const [dragIndex, setDragIndex] = useState(null);

  const [saving, setSaving] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const [deployTarget, setDeployTarget] = useState(null);

  const loadAll = useCallback(async () => {
    try {
      const [sRes, eRes, rRes] = await Promise.all([
        api.get('/academics/subjects'),
        api.get('/exams'),
        api.get('/coding/runtimes').catch(() => ({ data: {} }))
      ]);
      const subs = sRes.data.subjects || [];
      setSubjects(subs);
      setExams(eRes.data.exams || []);
      if (Array.isArray(rRes.data?.availableLanguages) && rRes.data.availableLanguages.length > 0) {
        setAvailableRuntimes(rRes.data.availableLanguages);
      }
      if (rRes.data?.provider) {
        setExecutionProvider(rRes.data.provider);
      }
      setForm((prev) => (prev.subjectId ? prev : { ...prev, subjectId: subs[0]?._id || '' }));
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  }, [showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!form.subjectId) return;
    Promise.all([
      api.get('/questions', { params: { subjectId: form.subjectId } }).catch(() => ({ data: { questions: [] } })),
      api.get('/coding/problems', { params: { subjectId: form.subjectId } }).catch(() => ({ data: { problems: [] } }))
    ]).then(([qRes, cRes]) => {
      setQuestions(qRes.data.questions || []);
      setCodingProblems(cRes.data.problems || []);
    });
  }, [form.subjectId]);

  const totalMarks = useMemo(
    () => Number(taskStack.reduce((sum, t) => sum + (Number(t.marks) || 0), 0).toFixed(2)),
    [taskStack]
  );

  const quizCount = useMemo(() => taskStack.filter((t) => t.kind === 'QUIZ').length, [taskStack]);
  const codingCount = useMemo(() => taskStack.filter((t) => t.kind === 'CODING').length, [taskStack]);

  const resetDesigner = () => {
    setEditingExamId(null);
    setForm(buildInitialForm(subjects[0]?._id || ''));
    setSections(DEFAULT_SECTIONS);
    setTaskStack([]);
  };

  const addQuizTask = (q) => {
    if (taskStack.some((t) => t.kind === 'QUIZ' && t.refId === q._id)) {
      showToast('This question is already in the task stack.', 'info');
      return;
    }
    setTaskStack((prev) => [
      ...prev,
      {
        uid: `quiz-${q._id}-${Date.now()}`,
        kind: 'QUIZ',
        refId: q._id,
        title: q.prompt,
        type: q.type,
        marks: q.marks || 2,
        sectionId: sections[0]?.sectionId || 'sec-quiz',
        required: true
      }
    ]);
  };

  const addCodingTask = (p) => {
    if (taskStack.some((t) => t.kind === 'CODING' && t.refId === p._id)) {
      showToast('This coding problem is already in the task stack.', 'info');
      return;
    }
    const codingSec = sections.find((s) => s.sectionId.includes('coding')) || sections[sections.length - 1] || sections[0];
    setTaskStack((prev) => [
      ...prev,
      {
        uid: `code-${p._id}-${Date.now()}`,
        kind: 'CODING',
        refId: p._id,
        title: p.title,
        type: p.difficulty || 'CODING',
        marks: p.points || 20,
        sectionId: codingSec?.sectionId || 'sec-coding',
        submissionLimit: 5,
        allowedLanguages: [...availableRuntimes],
        required: true
      }
    ]);
  };

  const moveTask = (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= taskStack.length) return;
    setTaskStack((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const handleDropTask = (dropIndex) => {
    if (dragIndex === null || dragIndex === dropIndex) {
      setDragIndex(null);
      return;
    }
    setTaskStack((prev) => {
      const next = [...prev];
      const [moved] = next.splice(dragIndex, 1);
      next.splice(dropIndex, 0, moved);
      return next;
    });
    setDragIndex(null);
  };

  const updateTask = (uid, patch) => {
    setTaskStack((prev) => prev.map((t) => (t.uid === uid ? { ...t, ...patch } : t)));
  };

  const duplicateTask = (task) => {
    setTaskStack((prev) => [...prev, { ...task, uid: `${task.kind}-${task.refId}-${Date.now()}` }]);
  };

  const removeTask = (uid) => {
    setTaskStack((prev) => prev.filter((t) => t.uid !== uid));
  };

  const addSection = () => {
    const title = newSectionTitle.trim();
    if (!title) return;
    setSections((prev) => [
      ...prev,
      { sectionId: `sec-${Date.now().toString(36)}`, title, description: '', order: prev.length + 1 }
    ]);
    setNewSectionTitle('');
  };

  const buildPayload = () => {
    const questionsPayload = [];
    const codingPayload = [];
    taskStack.forEach((task, idx) => {
      if (task.kind === 'QUIZ') {
        questionsPayload.push({
          questionId: task.refId,
          sectionId: task.sectionId || 'sec-quiz',
          order: idx + 1,
          marksOverride: Number(task.marks) || 1,
          required: task.required !== false
        });
      } else {
        codingPayload.push({
          problemId: task.refId,
          sectionId: task.sectionId || 'sec-coding',
          order: idx + 1,
          marksOverride: Number(task.marks) || 20,
          submissionLimit: Number(task.submissionLimit) || 5,
          allowedLanguages:
            Array.isArray(task.allowedLanguages) && task.allowedLanguages.length > 0
              ? task.allowedLanguages
              : availableRuntimes,
          required: task.required !== false
        });
      }
    });

    return {
      title: form.title,
      description: form.description,
      subjectId: form.subjectId,
      assessmentType: form.assessmentType,
      academicYear: form.academicYear,
      semester: form.semester,
      batch: form.batch,
      section: form.section,
      startTime: new Date(form.startTime).toISOString(),
      endTime: new Date(form.endTime).toISOString(),
      durationMinutes: Number(form.durationMinutes),
      passingMarks: Number(form.passingMarks),
      instructions: form.instructions,
      sections: sections.map((s, i) => ({ ...s, order: i + 1 })),
      questions: questionsPayload,
      codingTasks: codingPayload,
      proctoringConfig: {
        ...form.proctoringConfig,
        riskThreshold: Number(form.proctoringConfig.riskThreshold),
        maxTabSwitches: Number(form.proctoringConfig.maxTabSwitches),
        temporalConfig: {
          minPersistenceSec: Number(form.proctoringConfig.temporalConfig?.minPersistenceSec || 5),
          persistenceWindowSec: Number(form.proctoringConfig.temporalConfig?.persistenceWindowSec || 30),
          cooldownMs: Number(form.proctoringConfig.temporalConfig?.cooldownMs || 12000),
          motionThreshold: Number(form.proctoringConfig.temporalConfig?.motionThreshold || 0.16)
        },
        privacyConfig: {
          retainVideo: false,
          captureEvidenceSnapshots: false,
          retentionDays: Number(form.proctoringConfig.privacyConfig?.retentionDays || 30)
        },
        riskThresholds: {
          medium: Number(form.proctoringConfig.riskThresholds?.medium || 25),
          high: Number(form.proctoringConfig.riskThresholds?.high || 50),
          critical: Number(form.proctoringConfig.riskThresholds?.critical || 75)
        }
      },
      settings: {
        ...form.settings,
        maxAttempts: Number(form.settings.maxAttempts || 1)
      }
    };
  };

  const handleSaveDraft = async (e) => {
    if (e) e.preventDefault();
    if (!form.title.trim() || !form.subjectId) {
      showToast('Enter an assessment title and select a subject.', 'error');
      return null;
    }
    setSaving(true);
    try {
      const payload = buildPayload();
      let savedExam;
      if (editingExamId) {
        const res = await api.patch(`/exams/${editingExamId}`, payload);
        savedExam = res.data.exam;
        showToast('Assessment draft updated.', 'success');
      } else {
        const res = await api.post('/exams', payload);
        savedExam = res.data.exam;
        setEditingExamId(savedExam._id);
        showToast('Assessment saved in DRAFT state.', 'success');
      }
      await loadAll();
      return savedExam;
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleLoadDraftForEdit = async (examId) => {
    try {
      const res = await api.get(`/exams/${examId}`);
      const ex = res.data.exam;
      setEditingExamId(ex._id);
      setForm({
        title: ex.title || '',
        description: ex.description || '',
        subjectId: ex.subjectId?._id || ex.subjectId || '',
        assessmentType: ex.assessmentType || 'HYBRID',
        academicYear: ex.academicYear || '',
        semester: ex.semester || '',
        batch: ex.batch || '',
        section: ex.section || '',
        startTime: ex.startTime ? toLocalDateTimeInput(ex.startTime) : buildInitialForm().startTime,
        endTime: ex.endTime ? toLocalDateTimeInput(ex.endTime) : buildInitialForm().endTime,
        durationMinutes: ex.durationMinutes || 45,
        passingMarks: ex.passingMarks || 0,
        instructions: ex.instructions || '',
        proctoringConfig: {
          ...buildInitialForm().proctoringConfig,
          ...(ex.proctoringConfig || {}),
          detectors: {
            ...buildInitialForm().proctoringConfig.detectors,
            ...(ex.proctoringConfig?.detectors || {})
          },
          temporalConfig: {
            ...buildInitialForm().proctoringConfig.temporalConfig,
            ...(ex.proctoringConfig?.temporalConfig || {})
          },
          privacyConfig: {
            ...buildInitialForm().proctoringConfig.privacyConfig,
            ...(ex.proctoringConfig?.privacyConfig || {})
          },
          riskThresholds: {
            medium: ex.proctoringConfig?.riskThresholds?.medium ?? 25,
            high: ex.proctoringConfig?.riskThresholds?.high ?? 50,
            critical: ex.proctoringConfig?.riskThresholds?.critical ?? 75
          }
        },
        settings: {
          ...buildInitialForm().settings,
          ...(ex.settings || {})
        }
      });
      setSections(ex.sections?.length ? ex.sections : DEFAULT_SECTIONS);

      const merged = [
        ...(ex.questions || []).map((qRef, idx) => ({
          uid: `quiz-${qRef.questionId?._id || qRef.questionId}-${idx}`,
          kind: 'QUIZ',
          refId: qRef.questionId?._id || qRef.questionId,
          title: qRef.questionId?.prompt || 'Question',
          type: qRef.questionId?.type || 'MCQ',
          marks: qRef.marksOverride ?? qRef.questionId?.marks ?? 2,
          sectionId: qRef.sectionId || 'sec-quiz',
          order: qRef.order || idx + 1,
          required: qRef.required !== false
        })),
        ...(ex.codingTasks || []).map((cRef, idx) => ({
          uid: `code-${cRef.problemId?._id || cRef.problemId}-${idx}`,
          kind: 'CODING',
          refId: cRef.problemId?._id || cRef.problemId,
          title: cRef.problemId?.title || 'Coding Task',
          type: cRef.problemId?.difficulty || 'CODING',
          marks: cRef.marksOverride ?? cRef.problemId?.points ?? 20,
          sectionId: cRef.sectionId || 'sec-coding',
          order: cRef.order || 100 + idx,
          submissionLimit: cRef.submissionLimit || 5,
          allowedLanguages: cRef.allowedLanguages?.length ? cRef.allowedLanguages : availableRuntimes,
          required: cRef.required !== false
        }))
      ].sort((a, b) => (a.order || 0) - (b.order || 0));

      setTaskStack(merged);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      showToast(`Loaded "${ex.title}" into Assessment Designer.`, 'info');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handlePreview = async (examId = editingExamId) => {
    try {
      let targetId = examId;
      if (!targetId) {
        const saved = await handleSaveDraft();
        if (!saved) return;
        targetId = saved._id;
      }
      const res = await api.post(`/exams/${targetId}/preview`);
      setPreviewData(res.data);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleDeploy = async (examId) => {
    try {
      const res = await api.post(`/exams/${examId}/deploy`, { assignAllEnrolled: true });
      showToast(
        `Assessment deployed and assigned to ${res.data.assignedCount} enrolled student(s).`,
        'success'
      );
      setDeployTarget(null);
      if (editingExamId === examId) resetDesigner();
      loadAll();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleDeleteDraft = async (examId) => {
    try {
      await api.delete(`/exams/${examId}`);
      showToast('Draft assessment deleted.', 'success');
      if (editingExamId === examId) resetDesigner();
      loadAll();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleTransition = async (examId, nextStatus) => {
    try {
      await api.post(`/exams/${examId}/transition`, { nextStatus });
      showToast(`Examination moved to ${nextStatus}.`, 'success');
      loadAll();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleAssignAll = async (examId) => {
    try {
      const res = await api.post(`/exams/${examId}/assign`, { assignAllEnrolled: true });
      showToast(`Assigned ${res.data.assignedCount} enrolled student(s).`, 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  return (
    <FacultyLayout
      title="Unified Assessment Designer"
      subtitle="Combine Quiz Engine questions and Sandboxed Coding Tasks into governed, policy-enforced examinations"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#EEF0F6] rounded-xl text-xs mr-1">
            <button
              type="button"
              onClick={() => setBuilderMode('DESIGNER')}
              className={`px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                builderMode === 'DESIGNER'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Exam Designer
            </button>
            <button
              type="button"
              onClick={() => setBuilderMode('AI_PAPER')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                builderMode === 'AI_PAPER'
                  ? 'bg-[#4F46E5] text-white shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              AI 4-Paper Generator
            </button>
          </div>
          {editingExamId && (
            <button
              type="button"
              onClick={resetDesigner}
              className="px-3 py-2 text-xs font-semibold rounded-xl border border-[#E5E7EF] bg-white hover:bg-[#F6F7FB] text-[#334155] cursor-pointer whitespace-nowrap transition-colors"
            >
              New Draft
            </button>
          )}
          <button
            type="button"
            onClick={() => handlePreview()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-[#E5E7EF] bg-white hover:bg-[#F6F7FB] text-[#0F172A] cursor-pointer whitespace-nowrap transition-colors"
          >
            <Eye className="w-3.5 h-3.5" />
            Preview
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveDraft}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#0F1523] hover:bg-[#1E293B] text-white disabled:opacity-50 cursor-pointer whitespace-nowrap transition-colors"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : editingExamId ? 'Update Draft' : 'Save Draft'}
          </button>
          {editingExamId && (
            <button
              type="button"
              onClick={() => setDeployTarget({ _id: editingExamId, title: form.title || 'Assessment' })}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#4F46E5] hover:bg-[#4338CA] text-white cursor-pointer whitespace-nowrap transition-colors"
            >
              <Rocket className="w-3.5 h-3.5" />
              Deploy Assessment
            </button>
          )}
        </div>
      }
    >
      {builderMode === 'AI_PAPER' && (
        <ExamAIQuestionPaperGenerator
          subjects={subjects}
          defaultSubjectId={form.subjectId}
          onAttachExamDraft={async (newExamId) => {
            await loadAll();
            setBuilderMode('DESIGNER');
            await handleLoadDraftForEdit(newExamId);
          }}
        />
      )}

      {/* Designer Command Header */}
      <div className="bg-[#0F1523] text-slate-100 rounded-2xl p-5 sm:p-6 mb-6 border border-[#233047]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-indigo-300">
              {editingExamId ? 'Editing Assessment Draft' : 'New Unified Assessment'} · Execution Engine:{' '}
              {executionProvider === 'JUDGE0' ? 'Judge0 CE Sandbox' : 'Isolated Out-of-Process Worker'}
            </p>
            <h2 className="text-lg font-bold text-white mt-0.5 tracking-tight">
              {form.title.trim() || 'Untitled Examination Assessment'}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs text-slate-300 tabular-nums">
            <div>
              <span className="text-slate-400 block">Quiz Tasks</span>
              <strong className="text-base text-white font-mono">{quizCount}</strong>
            </div>
            <div>
              <span className="text-slate-400 block">Coding Tasks</span>
              <strong className="text-base text-white font-mono">{codingCount}</strong>
            </div>
            <div>
              <span className="text-slate-400 block">Sections</span>
              <strong className="text-base text-white font-mono">{sections.length}</strong>
            </div>
            <div>
              <span className="text-slate-400 block">Total Marks</span>
              <strong className="text-base text-indigo-300 font-mono">{totalMarks}</strong>
            </div>
          </div>
        </div>

        {/* Engine Selection Cards */}
        <div className="grid sm:grid-cols-2 gap-3 mt-5 pt-4 border-t border-white/10">
          <button
            type="button"
            onClick={() => setActiveEngine('QUIZ')}
            className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
              activeEngine === 'QUIZ'
                ? 'bg-[#1D2842] border-[#4F46E5] text-white'
                : 'bg-white/[0.03] border-white/10 text-slate-300 hover:border-white/20'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 font-semibold text-sm">
                <BookOpen className="w-4 h-4 text-indigo-400" />
                Quiz Engine
              </span>
              <span className="text-xs font-mono text-slate-400 tabular-nums">{questions.length} bank items</span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Single MCQ · Multi-Select · True/False · Short Answer · Descriptive with auto-grading &amp; rubrics
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveEngine('CODE')}
            className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
              activeEngine === 'CODE'
                ? 'bg-[#1D2842] border-[#4F46E5] text-white'
                : 'bg-white/[0.03] border-white/10 text-slate-300 hover:border-white/20'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 font-semibold text-sm">
                <Code2 className="w-4 h-4 text-[#06B6D4]" />
                Code Engine
              </span>
              <span className="text-xs font-mono text-slate-400 tabular-nums">{codingProblems.length} problems</span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Monaco Editor · Public &amp; Hidden Test Cases · Weighted server-side scoring · {availableRuntimes.join(', ')}
            </p>
          </button>
        </div>
      </div>

      {/* Main 12-Col Unified Designer Workspace */}
      <div className="grid lg:grid-cols-12 gap-6 mb-8">
        {/* Left: Configuration + Task Picker */}
        <div className="lg:col-span-6 space-y-6">
          <form onSubmit={handleSaveDraft} className="bg-white border border-[#E5E7EF] rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-slate-900">Assessment Configuration</h3>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                {[
                  { id: 'GENERAL', label: 'Details' },
                  { id: 'SECURITY', label: 'Security & Proctoring' },
                  { id: 'SETTINGS', label: 'Rules' }
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveConfigTab(tab.id)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      activeConfigTab === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {activeConfigTab === 'GENERAL' && (
              <div className="space-y-3">
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Subject</label>
                    <select
                      required
                      value={form.subjectId}
                      onChange={(e) => setForm({ ...form, subjectId: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Select Subject</option>
                      {subjects.map((s) => (
                        <option key={s._id} value={s._id}>
                          {s.code} — {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Assessment Type</label>
                    <select
                      value={form.assessmentType}
                      onChange={(e) => setForm({ ...form, assessmentType: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="HYBRID">Hybrid (Quiz + Coding)</option>
                      <option value="QUIZ">Quiz / Theory Only</option>
                      <option value="CODING">Programming / Coding Exam</option>
                      <option value="LAB">Practical Lab Assessment</option>
                      <option value="MIDTERM">Mid-Semester Exam</option>
                      <option value="FINAL">End-Semester Final</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Assessment Title</label>
                  <input
                    required
                    placeholder="e.g., CS301 Mid-Semester Theory & Coding Assessment"
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <input
                    placeholder="Year (2026-27)"
                    value={form.academicYear}
                    onChange={(e) => setForm({ ...form, academicYear: e.target.value })}
                    className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <input
                    placeholder="Semester"
                    value={form.semester}
                    onChange={(e) => setForm({ ...form, semester: e.target.value })}
                    className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <input
                    placeholder="Batch"
                    value={form.batch}
                    onChange={(e) => setForm({ ...form, batch: e.target.value })}
                    className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <input
                    placeholder="Section"
                    value={form.section}
                    onChange={(e) => setForm({ ...form, section: e.target.value })}
                    className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>

                <textarea
                  rows={2}
                  placeholder="Student instructions & exam policy overview"
                  value={form.instructions}
                  onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Start Schedule</label>
                    <input
                      type="datetime-local"
                      required
                      value={form.startTime}
                      onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">End Schedule</label>
                    <input
                      type="datetime-local"
                      required
                      value={form.endTime}
                      onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Duration (min)</label>
                    <input
                      type="number"
                      min={5}
                      max={360}
                      value={form.durationMinutes}
                      onChange={(e) => setForm({ ...form, durationMinutes: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Passing Marks</label>
                    <input
                      type="number"
                      min={0}
                      value={form.passingMarks}
                      onChange={(e) => setForm({ ...form, passingMarks: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Computed Total</label>
                    <input
                      readOnly
                      value={`${totalMarks} marks`}
                      className="w-full px-2.5 py-1.5 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
                    />
                  </div>
                </div>
              </div>
            )}

            {activeConfigTab === 'SECURITY' && (
              <div className="space-y-3 text-sm">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
                  <strong className="text-slate-800">Security Boundary Notice:</strong> Browser monitoring detects
                  fullscreen exit, focus loss, and tab switching. OS-level application-switching lockdown requires Safe
                  Exam Browser (SEB) or an institutional kiosk.
                </div>

                <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
                  {[
                    { key: 'enabled', label: 'Enable Proctoring Telemetry' },
                    { key: 'requireCamera', label: 'Require Pre-Exam Camera & Face Checks' },
                    { key: 'requireFullscreen', label: 'Fullscreen Exit Monitoring' },
                    { key: 'requireSafeExamBrowser', label: 'Require Safe Exam Browser (SEB / Kiosk)' },
                    { key: 'allowCopyPaste', label: 'Allow Copy / Paste' },
                    { key: 'allowRightClick', label: 'Allow Context Menu (Right-Click)' },
                    { key: 'allowPrint', label: 'Allow Browser Printing' }
                  ].map((item) => (
                    <label
                      key={item.key}
                      className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(form.proctoringConfig[item.key])}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            proctoringConfig: { ...form.proctoringConfig, [item.key]: e.target.checked }
                          })
                        }
                        className="accent-[#4F46E5]"
                      />
                      <span className="font-medium text-slate-800">{item.label}</span>
                    </label>
                  ))}
                </div>

                {form.proctoringConfig.requireSafeExamBrowser && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      SEB Config Key Hash (Optional)
                    </label>
                    <input
                      placeholder="SHA-256 Safe Exam Browser ConfigKeyHash"
                      value={form.proctoringConfig.sebConfigKeyHash}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          proctoringConfig: { ...form.proctoringConfig, sebConfigKeyHash: e.target.value }
                        })
                      }
                      className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                )}

                <div className="grid grid-cols-4 gap-2 pt-2 border-t border-slate-100">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500">Review Flag</label>
                    <input
                      type="number"
                      min={10}
                      max={100}
                      value={form.proctoringConfig.riskThreshold}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          proctoringConfig: { ...form.proctoringConfig, riskThreshold: e.target.value }
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500">Medium ≥</label>
                    <input
                      type="number"
                      min={5}
                      max={90}
                      value={form.proctoringConfig.riskThresholds?.medium ?? 25}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          proctoringConfig: {
                            ...form.proctoringConfig,
                            riskThresholds: { ...form.proctoringConfig.riskThresholds, medium: Number(e.target.value) }
                          }
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500">High ≥</label>
                    <input
                      type="number"
                      min={10}
                      max={95}
                      value={form.proctoringConfig.riskThresholds?.high ?? 50}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          proctoringConfig: {
                            ...form.proctoringConfig,
                            riskThresholds: { ...form.proctoringConfig.riskThresholds, high: Number(e.target.value) }
                          }
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500">Critical ≥</label>
                    <input
                      type="number"
                      min={20}
                      max={100}
                      value={form.proctoringConfig.riskThresholds?.critical ?? 75}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          proctoringConfig: {
                            ...form.proctoringConfig,
                            riskThresholds: { ...form.proctoringConfig.riskThresholds, critical: Number(e.target.value) }
                          }
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                </div>

                {/* Permitted Materials & Object Detection Policy */}
                <div className="pt-3 border-t border-slate-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">Permitted Materials Policy</span>
                    <select
                      value={form.proctoringConfig.materialPreset || 'STRICT_CLOSED_BOOK'}
                      onChange={(e) => {
                        const preset = e.target.value;
                        const presetMap = {
                          STRICT_CLOSED_BOOK: [],
                          CALCULATOR_ALLOWED: ['calculator', 'paper'],
                          OPEN_BOOK: ['book', 'notebook', 'paper', 'calculator'],
                          PROGRAMMING_LAB: ['book', 'notebook', 'paper', 'headphones']
                        };
                        setForm({
                          ...form,
                          proctoringConfig: {
                            ...form.proctoringConfig,
                            materialPreset: preset,
                            permittedObjects:
                              preset === 'CUSTOM'
                                ? form.proctoringConfig.permittedObjects || []
                                : presetMap[preset] || []
                          }
                        });
                      }}
                      className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="STRICT_CLOSED_BOOK">Strict Closed Book</option>
                      <option value="CALCULATOR_ALLOWED">Calculator &amp; Paper Allowed</option>
                      <option value="OPEN_BOOK">Open Book / Open Notes</option>
                      <option value="PROGRAMMING_LAB">Programming Lab</option>
                      <option value="CUSTOM">Custom Materials</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 text-xs">
                    {['calculator', 'book', 'notebook', 'paper', 'headphones', 'laptop', 'tablet'].map((obj) => {
                      const activeList = form.proctoringConfig.permittedObjects || [];
                      const checked = activeList.includes(obj);
                      return (
                        <label
                          key={obj}
                          className="flex items-center gap-1.5 px-2 py-1.5 rounded-md border border-slate-200 cursor-pointer hover:bg-slate-50"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? Array.from(new Set([...activeList, obj]))
                                : activeList.filter((item) => item !== obj);
                              setForm({
                                ...form,
                                proctoringConfig: {
                                  ...form.proctoringConfig,
                                  materialPreset: 'CUSTOM',
                                  permittedObjects: next
                                }
                              });
                            }}
                            className="accent-[#4F46E5]"
                          />
                          <span className="capitalize text-slate-700">{obj}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Modular Multi-Signal Vision & Opt-In Audio Detectors */}
                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <span className="block text-xs font-bold text-slate-900">
                    Multi-Signal AI Analysis Modules
                  </span>
                  <div className="grid sm:grid-cols-2 gap-1.5 text-xs">
                    {[
                      { key: 'faceDetection', label: 'Face Detection (Dlib / Landmarker)' },
                      { key: 'multiplePerson', label: 'Multiple-Person Detection' },
                      { key: 'headPose', label: '3D Head-Pose Estimation (Y/P/R)' },
                      { key: 'eyeGaze', label: 'Eye-Gaze & Iris Tracking' },
                      { key: 'mouthTracking', label: 'Mouth Tracking (MAR & Speaking)' },
                      { key: 'blinkDetection', label: 'Blink & Eye-Closure Detection (EAR)' },
                      { key: 'motionAnalysis', label: 'Frame Motion & Optical Flow' },
                      { key: 'objectDetection', label: 'Object Detection (YOLO / EfficientDet)' },
                      { key: 'poseAndHand', label: 'Posture & Hand Context Indicators' },
                      { key: 'audioMonitoring', label: 'Calibrated Local Audio Detection' }
                    ].map((det) => (
                      <label
                        key={det.key}
                        className="flex items-center gap-2 px-2.5 py-1.5 rounded-md border border-slate-200 cursor-pointer hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(form.proctoringConfig.detectors?.[det.key])}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              proctoringConfig: {
                                ...form.proctoringConfig,
                                detectors: {
                                  ...(form.proctoringConfig.detectors || {}),
                                  [det.key]: e.target.checked
                                }
                              }
                            })
                          }
                          className="accent-[#4F46E5]"
                        />
                        <span className="text-slate-700">{det.label}</span>
                      </label>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500">
                        Min Persistence (sec)
                      </label>
                      <input
                        type="number"
                        min={2}
                        max={30}
                        value={form.proctoringConfig.temporalConfig?.minPersistenceSec ?? 5}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            proctoringConfig: {
                              ...form.proctoringConfig,
                              temporalConfig: {
                                ...(form.proctoringConfig.temporalConfig || {}),
                                minPersistenceSec: Number(e.target.value)
                              }
                            }
                          })
                        }
                        className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-500">
                        Metadata Retention (days)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={form.proctoringConfig.privacyConfig?.retentionDays ?? 30}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            proctoringConfig: {
                              ...form.proctoringConfig,
                              privacyConfig: {
                                ...(form.proctoringConfig.privacyConfig || {}),
                                retainVideo: false,
                                retentionDays: Number(e.target.value)
                              }
                            }
                          })
                        }
                        className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeConfigTab === 'SETTINGS' && (
              <div className="space-y-3 text-xs">
                <div className="grid sm:grid-cols-2 gap-2.5">
                  {[
                    { key: 'shuffleQuestions', label: 'Randomize Question Order' },
                    { key: 'shuffleOptions', label: 'Randomize MCQ Options' },
                    { key: 'negativeMarkingEnabled', label: 'Enable Negative Marking' },
                    { key: 'allowReviewBeforeSubmit', label: 'Allow Mark-for-Review Palette' },
                    { key: 'autoSubmitOnExpiry', label: 'Auto-Submit on Server Timer Expiry' }
                  ].map((s) => (
                    <label
                      key={s.key}
                      className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(form.settings[s.key])}
                        onChange={(e) =>
                          setForm({ ...form, settings: { ...form.settings, [s.key]: e.target.checked } })
                        }
                        className="accent-[#4F46E5]"
                      />
                      <span className="font-medium text-slate-800">{s.label}</span>
                    </label>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Attempts Allowed</label>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      value={form.settings.maxAttempts}
                      onChange={(e) =>
                        setForm({ ...form, settings: { ...form.settings, maxAttempts: Number(e.target.value) } })
                      }
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Late Submission Policy</label>
                    <select
                      value={form.settings.lateSubmissionPolicy}
                      onChange={(e) =>
                        setForm({ ...form, settings: { ...form.settings, lateSubmissionPolicy: e.target.value } })
                      }
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="DISALLOW">Disallow Late Submissions</option>
                      <option value="ALLOW_WITH_PENALTY">Allow with Faculty Penalty</option>
                      <option value="ALLOW">Allow within Grace Window</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="w-full py-2.5 bg-[#4F46E5] hover:bg-[#4338CA] text-white text-sm font-semibold rounded-lg cursor-pointer disabled:opacity-50"
            >
              {editingExamId ? 'Save Changes to Draft' : 'Create Examination Draft'}
            </button>
          </form>

          {/* Engine Item Picker */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {activeEngine === 'QUIZ' ? 'Quiz Engine Question Bank' : 'Code Engine Problem Bank'}
              </h3>
              <span className="text-xs text-slate-500">Click Add to insert into Task Stack</span>
            </div>

            {activeEngine === 'QUIZ' ? (
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                {questions.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">
                    No approved questions found for this subject yet. Author questions in the Question Bank.
                  </p>
                ) : (
                  questions.map((q) => {
                    const added = taskStack.some((t) => t.kind === 'QUIZ' && t.refId === q._id);
                    return (
                      <div key={q._id} className="py-2.5 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs text-slate-500">
                            <span className="font-mono font-semibold text-[#4F46E5]">{q.type}</span> · {q.marks} marks ·{' '}
                            {q.difficulty}
                          </p>
                          <p className="text-xs text-slate-900 mt-0.5 line-clamp-2">{q.prompt}</p>
                        </div>
                        <button
                          type="button"
                          disabled={added}
                          onClick={() => addQuizTask(q)}
                          className="shrink-0 px-2.5 py-1 text-xs font-semibold rounded-md border border-indigo-200 text-[#4F46E5] hover:bg-indigo-50 disabled:opacity-45 cursor-pointer"
                        >
                          {added ? 'Added' : '+ Add'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                {codingProblems.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">
                    No coding problems found for this subject. Author problems in the Coding Arena.
                  </p>
                ) : (
                  codingProblems.map((p) => {
                    const added = taskStack.some((t) => t.kind === 'CODING' && t.refId === p._id);
                    return (
                      <div key={p._id} className="py-2.5 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs text-slate-500">
                            <span className="font-mono font-semibold text-[#06B6D4]">CODING</span> · {p.difficulty} ·{' '}
                            {p.points} pts · {p.totalTestCases || (p.testCases || []).length} test cases
                          </p>
                          <p className="text-xs font-semibold text-slate-900 mt-0.5">{p.title}</p>
                        </div>
                        <button
                          type="button"
                          disabled={added}
                          onClick={() => addCodingTask(p)}
                          className="shrink-0 px-2.5 py-1 text-xs font-semibold rounded-md border border-cyan-300 text-cyan-800 hover:bg-cyan-50 disabled:opacity-45 cursor-pointer"
                        >
                          {added ? 'Added' : '+ Add'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Unified Task Stack & Sections */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-[#4F46E5]" />
                  Unified Task Stack ({taskStack.length} tasks · {totalMarks} marks)
                </h3>
                <p className="text-xs text-slate-500">
                  Drag and drop or use controls to reorder Quiz and Coding tasks across sections
                </p>
              </div>
            </div>

            {/* Section Manager */}
            <div className="flex flex-wrap items-center gap-2">
              {sections.map((sec) => (
                <span key={sec.sectionId} className="text-xs text-slate-700 font-medium">
                  {sec.title}
                </span>
              ))}
              <div className="flex items-center gap-1.5 ml-auto">
                <input
                  placeholder="Add section title..."
                  value={newSectionTitle}
                  onChange={(e) => setNewSectionTitle(e.target.value)}
                  className="px-2.5 py-1 text-xs border border-slate-300 rounded-md w-40"
                />
                <button
                  type="button"
                  onClick={addSection}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md border border-slate-300 hover:bg-slate-50 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Section
                </button>
              </div>
            </div>

            {/* Ordered Task List */}
            {taskStack.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-slate-300 rounded-lg text-xs text-slate-500">
                Your unified task stack is empty. Add Quiz questions or Coding problems from the left panel.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
                {taskStack.map((task, idx) => (
                  <div
                    key={task.uid}
                    draggable
                    onDragStart={() => setDragIndex(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleDropTask(idx)}
                    className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 hover:border-slate-300 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs text-slate-500 font-mono">
                          #{idx + 1} · {task.kind === 'CODING' ? 'CODE ENGINE' : `QUIZ · ${task.type}`}
                        </p>
                        <p className="text-sm font-semibold text-slate-900 line-clamp-2 mt-0.5">{task.title}</p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveTask(idx, -1)}
                          disabled={idx === 0}
                          aria-label="Move up"
                          className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveTask(idx, 1)}
                          disabled={idx === taskStack.length - 1}
                          aria-label="Move down"
                          className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateTask(task)}
                          aria-label="Duplicate task"
                          className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeTask(task.uid)}
                          aria-label="Remove task"
                          className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-3 gap-2 pt-1">
                      <select
                        value={task.sectionId}
                        onChange={(e) => updateTask(task.uid, { sectionId: e.target.value })}
                        className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                      >
                        {sections.map((s) => (
                          <option key={s.sectionId} value={s.sectionId}>
                            {s.title}
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="text-slate-500">Marks:</span>
                        <input
                          type="number"
                          min={1}
                          max={200}
                          value={task.marks}
                          onChange={(e) => updateTask(task.uid, { marks: Number(e.target.value) })}
                          className="w-20 px-2 py-1 text-xs border border-slate-300 rounded bg-white tabular-nums"
                        />
                      </div>
                      {task.kind === 'CODING' && (
                        <div className="flex items-center gap-1.5 text-xs">
                          <span className="text-slate-500">Sub limit:</span>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={task.submissionLimit || 5}
                            onChange={(e) => updateTask(task.uid, { submissionLimit: Number(e.target.value) })}
                            className="w-16 px-2 py-1 text-xs border border-slate-300 rounded bg-white tabular-nums"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Existing Examinations Governance Directory */}
      <div className="bg-white border border-[#E5E7EF] rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="nexus-card-heading">Examinations Directory ({exams.length})</h2>
          <span className="text-xs text-[#64748B]">Controlled lifecycle transitions &amp; deployment audit</span>
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          {exams.map((exam) => {
            const isEditable = ['DRAFT', 'SCHEDULED'].includes(exam.status);
            return (
              <div key={exam._id} className="p-4 border border-[#E5E7EF] rounded-xl bg-[#FDFDFE] space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-semibold text-[#4F46E5]">
                      {exam.subjectId?.code} · {exam.assessmentType || 'EXAM'} · {exam.status}
                    </p>
                    <h3 className="font-bold text-slate-900 truncate">{exam.title}</h3>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {exam.durationMinutes} min · {exam.totalMarks} marks · {exam.questions?.length || 0} quiz ·{' '}
                      {exam.codingTasks?.length || 0} coding
                      {exam.proctoringConfig?.requireSafeExamBrowser ? ' · SEB Required' : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isEditable && (
                      <button
                        type="button"
                        onClick={() => handleLoadDraftForEdit(exam._id)}
                        className="px-2.5 py-1 text-xs font-semibold border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                      >
                        Edit
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handlePreview(exam._id)}
                      className="px-2.5 py-1 text-xs font-semibold border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                    >
                      Preview
                    </button>
                    {isEditable && (
                      <button
                        type="button"
                        onClick={() => setDeployTarget(exam)}
                        className="px-2.5 py-1 text-xs font-semibold bg-[#4F46E5] text-white rounded-md hover:bg-[#4338CA] cursor-pointer"
                      >
                        Deploy
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleAssignAll(exam._id)}
                      className="px-2.5 py-1 text-xs font-semibold border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                    >
                      Assign All Enrolled
                    </button>
                    {exam.status === 'DRAFT' && (
                      <button
                        type="button"
                        onClick={() => handleDeleteDraft(exam._id)}
                        className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                        aria-label={`Delete ${exam.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
                  {(NEXT_STATES[exam.status] || []).map((nextState) => (
                    <button
                      key={nextState}
                      type="button"
                      onClick={() => handleTransition(exam._id, nextState)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded border cursor-pointer ${
                        nextState === 'CANCELLED'
                          ? 'border-red-200 text-red-700 hover:bg-red-50'
                          : 'border-indigo-200 text-[#4F46E5] hover:bg-indigo-50'
                      }`}
                    >
                      Move → {nextState}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Student-Safe Assessment Preview Modal */}
      {previewData && (
        <div className="fixed inset-0 z-50 bg-[#0A0F1C]/60 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E5E7EF] shadow-[var(--nexus-shadow-lg)] max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-[#EEF0F6] flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-[#4F46E5]">Student-Safe Assessment Preview</p>
                <h3 className="text-base font-bold text-[#0F172A]">{previewData.preview?.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewData(null)}
                className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F6F7FB] cursor-pointer"
                aria-label="Close preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-sm">
              <div className="grid sm:grid-cols-3 gap-3 p-3.5 bg-[#F6F7FB] rounded-xl border border-[#E5E7EF] text-xs">
                <div>
                  <span className="text-[#64748B]">Total Marks</span>
                  <p className="font-mono font-bold text-[#0F172A] tabular-nums">{previewData.summary?.totalMarks}</p>
                </div>
                <div>
                  <span className="text-[#64748B]">Tasks</span>
                  <p className="font-mono font-bold text-[#0F172A] tabular-nums">
                    {previewData.summary?.questionCount} Quiz · {previewData.summary?.codingTaskCount} Coding
                  </p>
                </div>
                <div>
                  <span className="text-[#64748B]">Hidden Test Protection</span>
                  <p className="font-semibold text-emerald-700 flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5" /> Verified Stripped
                  </p>
                </div>
              </div>

              {(previewData.preview?.questions || []).map((qRef, idx) => (
                <div key={idx} className="p-3.5 border border-[#E5E7EF] rounded-xl space-y-1.5">
                  <p className="text-xs font-mono text-[#64748B]">
                    Quiz #{idx + 1} · {qRef.questionId?.type} · {qRef.marksOverride ?? qRef.questionId?.marks} marks
                  </p>
                  <p className="font-medium text-[#0F172A]">{qRef.questionId?.prompt}</p>
                  {(qRef.questionId?.options || []).length > 0 && (
                    <ul className="text-xs text-[#475569] space-y-1 pl-3">
                      {qRef.questionId.options.map((opt) => (
                        <li key={opt.label}>
                          <strong>{opt.label}.</strong> {opt.text}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}

              {(previewData.preview?.codingTasks || []).map((cRef, idx) => (
                <div key={idx} className="p-3.5 border border-[#E5E7EF] rounded-xl space-y-1.5">
                  <p className="text-xs font-mono text-[#0891B2]">
                    Coding Task #{idx + 1} · {cRef.marksOverride ?? cRef.problemId?.points} marks · Limit{' '}
                    {cRef.submissionLimit} submissions
                  </p>
                  <p className="font-semibold text-[#0F172A]">{cRef.problemId?.title}</p>
                  <p className="text-xs text-[#475569]">{cRef.problemId?.description}</p>
                  <p className="text-xs text-[#64748B]">
                    Public examples: {cRef.problemId?.publicTestCaseCount ?? 0} · Hidden evaluation tests:{' '}
                    {cRef.problemId?.hiddenTestCaseCount ?? 0} (protected server-side)
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Deploy Confirmation Modal */}
      {deployTarget && (
        <div className="fixed inset-0 z-50 bg-[#0A0F1C]/60 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E5E7EF] shadow-[var(--nexus-shadow-lg)] max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <span className="w-9 h-9 rounded-xl bg-[#EEF2FF] text-[#4F46E5] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </span>
              <div>
                <h3 className="text-base font-bold text-[#0F172A]">Deploy Assessment</h3>
                <p className="text-xs text-[#475569] mt-1 leading-relaxed">
                  Deploying <strong>{deployTarget.title}</strong> validates all tasks, locks structural edits during the
                  active window, publishes to enrolled students, and records an audit event.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeployTarget(null)}
                className="px-3.5 py-2 text-xs font-semibold rounded-xl border border-[#E5E7EF] text-[#334155] hover:bg-[#F6F7FB] cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDeploy(deployTarget._id)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-[#4F46E5] hover:bg-[#4338CA] text-white cursor-pointer transition-colors"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Confirm &amp; Deploy
              </button>
            </div>
          </div>
        </div>
      )}
    </FacultyLayout>
  );
}
