import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Layers,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  Users,
  Volume2,
  VolumeX
} from 'lucide-react';
import { FacultyLayout, StudentLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  AISurface,
  Button,
  Card,
  CardHeader,
  EmptyState,
  InputField,
  KPICard,
  ProgressBar,
  SelectField,
  StatusIndicator,
  Tabs,
  TextareaField
} from '../components/ui/index.jsx';
import { VoiceAnswerPanel } from '../components/viva/VoiceAnswerPanel.jsx';
import { FacultyLiveVideoSection, StudentLiveVideoSection } from '../components/viva/LiveVideoVivaPanel.jsx';
import { api, getErrorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';

const QUESTION_TYPE_OPTIONS = [
  { id: 'CONCEPTUAL', label: 'Conceptual' },
  { id: 'TECHNICAL', label: 'Technical' },
  { id: 'PROGRAMMING', label: 'Programming' },
  { id: 'SCENARIO', label: 'Scenario' },
  { id: 'APPLICATION', label: 'Application' },
  { id: 'PROBLEM_SOLVING', label: 'Problem Solving' }
];

const BLOOM_LEVEL_OPTIONS = [
  { id: 'REMEMBER', label: 'Remember' },
  { id: 'UNDERSTAND', label: 'Understand' },
  { id: 'APPLY', label: 'Apply' },
  { id: 'ANALYZE', label: 'Analyze' },
  { id: 'EVALUATE', label: 'Evaluate' },
  { id: 'CREATE', label: 'Create' }
];

const SEVEN_CRITERIA_META = [
  { key: 'technicalCorrectness', label: 'Technical Correctness' },
  { key: 'conceptualUnderstanding', label: 'Conceptual Understanding' },
  { key: 'completeness', label: 'Completeness' },
  { key: 'relevance', label: 'Relevance' },
  { key: 'problemSolving', label: 'Problem Solving' },
  { key: 'clarity', label: 'Clarity' },
  { key: 'technicalTerminology', label: 'Technical Terminology' }
];

const PERFORMANCE_META = {
  EXCELLENT: { label: 'Excellent', tone: 'teal' },
  GOOD: { label: 'Good', tone: 'sky' },
  SATISFACTORY: { label: 'Satisfactory', tone: 'amber' },
  NEEDS_IMPROVEMENT: { label: 'Needs Improvement', tone: 'danger' }
};

const ADAPTIVE_ACTION_LABELS = {
  INCREASE_DIFFICULTY: 'Stepping Up Difficulty',
  CLARIFY: 'Probing for Clarity',
  SIMPLIFY: 'Reinforcing Fundamentals',
  ELABORATE: 'Deepening Explanation',
  MAINTAIN: 'Steady Progression'
};

function formatSlug(text) {
  return (
    String(text || 'viva-report')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'viva-report'
  );
}

function formatCountdown(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getDifficultyTone(level) {
  if (level === 'HARD') return 'violet';
  if (level === 'EASY') return 'teal';
  return 'sky';
}

function PerformanceBadge({ level }) {
  const meta = PERFORMANCE_META[level];
  if (!meta) return null;
  return <StatusIndicator label={meta.label} tone={meta.tone} />;
}

function EvaluationCriteriaBars({ evaluationBreakdown, rubricBreakdown, title = '' }) {
  const sevenRows = evaluationBreakdown
    ? SEVEN_CRITERIA_META.map((c) => ({
        label: c.label,
        val: evaluationBreakdown[c.key]
      })).filter((r) => typeof r.val === 'number')
    : [];

  const legacyRows =
    sevenRows.length === 0 && rubricBreakdown
      ? [
          { label: 'Conceptual Accuracy', val: rubricBreakdown.conceptualAccuracy },
          { label: 'Depth of Understanding', val: rubricBreakdown.depthOfUnderstanding },
          { label: 'Clarity & Terminology', val: rubricBreakdown.clarityAndTerminology },
          { label: 'Completeness', val: rubricBreakdown.completeness }
        ].filter((r) => typeof r.val === 'number')
      : [];

  const rows = sevenRows.length > 0 ? sevenRows : legacyRows;
  if (rows.length === 0) return null;

  return (
    <div className="space-y-2 pt-1">
      {title && <p className="text-xs font-semibold text-[var(--nexus-text)]">{title}</p>}
      <div className="grid sm:grid-cols-2 gap-2.5">
        {rows.map((r) => (
          <ProgressBar
            key={r.label}
            label={r.label}
            value={Math.round(r.val)}
            max={100}
            tone={r.val >= 75 ? 'success' : r.val >= 50 ? 'primary' : 'warning'}
          />
        ))}
      </div>
    </div>
  );
}

function FeedbackPills({ title, items, tone = 'neutral' }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  const styles = {
    success: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    warning: 'bg-amber-50 border-amber-200 text-amber-900',
    danger: 'bg-rose-50 border-rose-200 text-rose-900',
    info: 'bg-indigo-50 border-indigo-200 text-indigo-900',
    neutral: 'bg-[var(--nexus-surface-subtle)] border-[var(--nexus-border)] text-[var(--nexus-text)]'
  };
  return (
    <div className={`p-2.5 rounded-xl border text-xs space-y-1 ${styles[tone] || styles.neutral}`}>
      <p className="font-semibold">{title}</p>
      <ul className="list-disc pl-4 space-y-0.5">
        {items.map((item, idx) => (
          <li key={`${title}-${idx}`}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

async function downloadVivaReport(vivaId, title, format, showToast) {
  try {
    const res = await api.get(`/ai/viva/${vivaId}/report?format=${format}`, {
      responseType: 'blob'
    });
    const mime = format === 'pdf' ? 'application/pdf' : 'text/csv;charset=utf-8';
    const blob = new Blob([res.data], { type: mime });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${formatSlug(title)}-report.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
    showToast(`Downloaded ${format.toUpperCase()} viva report.`, 'success');
  } catch (err) {
    showToast(getErrorMessage(err), 'error');
  }
}

export function FacultyVivaPage() {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState('sessions');
  const [subjects, setSubjects] = useState([]);
  const [allStudents, setAllStudents] = useState([]);
  const [enrolledStudents, setEnrolledStudents] = useState([]);
  const [vivas, setVivas] = useState([]);
  const [liveVivas, setLiveVivas] = useState([]);
  const [selected, setSelected] = useState(null);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [subjectFilter, setSubjectFilter] = useState('');

  // Analytics state
  const [analytics, setAnalytics] = useState(null);
  const [analyticsSubjectId, setAnalyticsSubjectId] = useState('');
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  // Faculty grading / review state
  const [finalScore, setFinalScore] = useState('');
  const [remarks, setRemarks] = useState('');
  const [publishResult, setPublishResult] = useState(true);
  const [turnOverrides, setTurnOverrides] = useState({});
  const [submittingReview, setSubmittingReview] = useState(false);

  // AI Viva Question Studio & Pending Evaluation state
  const [editableQuestions, setEditableQuestions] = useState([]);
  const [generatingQuestions, setGeneratingQuestions] = useState(false);
  const [savingQuestions, setSavingQuestions] = useState(false);
  const [publishingViva, setPublishingViva] = useState(false);
  const [evaluatingPending, setEvaluatingPending] = useState(false);
  const [questionStudioError, setQuestionStudioError] = useState('');

  // Schedule adaptive viva form state
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    subjectId: '',
    studentIds: [],
    title: '',
    courseName: '',
    topicsText: '',
    questionTypes: ['CONCEPTUAL', 'TECHNICAL', 'APPLICATION'],
    bloomLevels: ['UNDERSTAND', 'APPLY', 'ANALYZE'],
    difficulty: 'MEDIUM',
    maxQuestions: 4,
    maxTotalScore: '',
    durationMinutes: 20,
    voiceLanguage: 'en-IN',
    evaluationCriteria: '',
    syllabusNotes: '',
    instructions: '',
    allowTranscriptEdit: true,
    singleActiveSession: true,
    generateQuestionsNow: true,
    saveAsDraft: true
  });

  const loadAll = useCallback(async () => {
    try {
      const [sRes, uRes, vRes] = await Promise.all([
        api.get('/academics/subjects'),
        api.get('/users'),
        api.get('/ai/viva')
      ]);
      setSubjects(sRes.data.subjects || []);
      setAllStudents((uRes.data.users || []).filter((u) => u.role === 'STUDENT'));
      const allVivas = vRes.data.vivas || [];
      const list = allVivas.filter((v) => v.deliveryFormat !== 'LIVE_VIDEO');
      const liveList = allVivas.filter((v) => v.deliveryFormat === 'LIVE_VIDEO');
      setVivas(list);
      setLiveVivas(liveList);
      setSelected((prev) => (prev ? list.find((item) => item._id === prev._id) || prev : null));
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  }, [showToast]);

  const loadAnalytics = useCallback(
    async (subjId = analyticsSubjectId) => {
      setAnalyticsLoading(true);
      try {
        const qs = subjId ? `?subjectId=${encodeURIComponent(subjId)}` : '';
        const res = await api.get(`/ai/viva/analytics${qs}`);
        setAnalytics(res.data.analytics || null);
      } catch (err) {
        showToast(getErrorMessage(err), 'error');
      } finally {
        setAnalyticsLoading(false);
      }
    },
    [analyticsSubjectId, showToast]
  );

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (activeTab === 'analytics') {
      loadAnalytics(analyticsSubjectId);
    }
  }, [activeTab, analyticsSubjectId, loadAnalytics]);

  // Load enrolled students when subject changes in scheduler
  useEffect(() => {
    if (!form.subjectId) {
      setEnrolledStudents([]);
      return;
    }
    let cancelled = false;
    api
      .get(`/ai/viva/subjects/${form.subjectId}/students`)
      .then((res) => {
        if (!cancelled) {
          setEnrolledStudents(res.data.students || []);
        }
      })
      .catch(() => {
        if (!cancelled) setEnrolledStudents([]);
      });
    return () => {
      cancelled = true;
    };
  }, [form.subjectId]);

  const selectedSubjectObj = useMemo(
    () => subjects.find((s) => String(s._id) === String(form.subjectId)) || null,
    [subjects, form.subjectId]
  );

  const availableStudents = enrolledStudents.length > 0 ? enrolledStudents : allStudents;

  const filteredVivas = useMemo(() => {
    return vivas.filter((v) => {
      if (statusFilter !== 'ALL' && v.status !== statusFilter) return false;
      if (subjectFilter && String(v.subjectId?._id || v.subjectId) !== String(subjectFilter)) return false;
      return true;
    });
  }, [vivas, statusFilter, subjectFilter]);

  const toggleArrayItem = (field, value) => {
    setForm((prev) => {
      const current = prev[field] || [];
      const exists = current.includes(value);
      const next = exists ? current.filter((item) => item !== value) : [...current, value];
      return { ...prev, [field]: next };
    });
  };

  const addTopicChip = (topicName) => {
    const clean = String(topicName || '').trim();
    if (!clean) return;
    const existing = form.topicsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (existing.some((t) => t.toLowerCase() === clean.toLowerCase())) return;
    setForm((prev) => ({
      ...prev,
      topicsText: [...existing, clean].join(', ')
    }));
  };

  const handleSelectViva = (v) => {
    setSelected(v);
    setQuestionStudioError('');
    setEditableQuestions(
      Array.isArray(v?.questions)
        ? v.questions.map((q) => ({
            questionId: q.questionId || '',
            questionText: q.questionText || '',
            topic: q.topic || '',
            questionType: q.questionType || 'CONCEPTUAL',
            difficulty: q.difficulty || v.difficulty || 'MEDIUM',
            bloomLevel: q.bloomLevel || 'UNDERSTAND',
            maximumMarks: q.maximumMarks ?? 10,
            expectedAnswer: q.expectedAnswer || '',
            evaluationCriteria: q.evaluationCriteria || '',
            expectedKeyPoints: Array.isArray(q.expectedKeyPoints) ? q.expectedKeyPoints : []
          }))
        : []
    );
    setFinalScore(v.facultyFinalScore ?? v.aiSuggestedTotalScore ?? 0);
    setRemarks(v.facultyRemarks || '');
    setPublishResult(v.published !== false);
    const overridesMap = {};
    for (const t of v.turns || []) {
      overridesMap[t.questionNumber] = {
        facultyTurnScoreOverride:
          t.facultyTurnScoreOverride !== null && t.facultyTurnScoreOverride !== undefined
            ? String(t.facultyTurnScoreOverride)
            : '',
        facultyTurnComment: t.facultyTurnComment || ''
      };
    }
    setTurnOverrides(overridesMap);
  };

  const handleGenerateQuestions = async () => {
    if (!selected) return;
    setGeneratingQuestions(true);
    setQuestionStudioError('');
    try {
      const res = await api.post(`/ai/viva/${selected._id}/generate-questions`, {
        count: selected.maxQuestions || 4
      });
      const updated = res.data?.viva;
      if (updated) {
        handleSelectViva(updated);
      }
      showToast(
        `Generated ${res.data?.questions?.length || 0} AI viva question(s)${res.data?.model ? ` via ${res.data.model}` : ''}.`,
        'success'
      );
      await loadAll();
    } catch (err) {
      const msg = getErrorMessage(err);
      setQuestionStudioError(msg);
      showToast(msg, 'error');
    } finally {
      setGeneratingQuestions(false);
    }
  };

  const handleUpdateQuestionField = (index, field, value) => {
    setEditableQuestions((prev) =>
      prev.map((q, idx) => (idx === index ? { ...q, [field]: value } : q))
    );
  };

  const handleAddQuestion = () => {
    if (!selected) return;
    setEditableQuestions((prev) => [
      ...prev,
      {
        questionId: '',
        questionText: '',
        topic: selected.topics?.[0] || selected.subjectId?.name || '',
        questionType: selected.questionTypes?.[0] || 'CONCEPTUAL',
        difficulty: selected.difficulty || 'MEDIUM',
        bloomLevel: selected.bloomLevels?.[0] || 'UNDERSTAND',
        maximumMarks: 10,
        expectedAnswer: '',
        evaluationCriteria: selected.evaluationCriteria || '',
        expectedKeyPoints: []
      }
    ]);
  };

  const handleRemoveQuestion = (index) => {
    setEditableQuestions((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSaveQuestions = async () => {
    if (!selected) return;
    if (editableQuestions.length === 0) {
      setQuestionStudioError('Add or generate at least one question before saving.');
      return;
    }
    setSavingQuestions(true);
    setQuestionStudioError('');
    try {
      const payload = editableQuestions.map((q) => ({
        ...q,
        maximumMarks: Number(q.maximumMarks) || 10
      }));
      const res = await api.patch(`/ai/viva/${selected._id}/questions`, { questions: payload });
      if (res.data?.viva) {
        handleSelectViva(res.data.viva);
      }
      showToast('Viva questions saved successfully.', 'success');
      await loadAll();
    } catch (err) {
      const msg = getErrorMessage(err);
      setQuestionStudioError(msg);
      showToast(msg, 'error');
    } finally {
      setSavingQuestions(false);
    }
  };

  const handlePublishViva = async () => {
    if (!selected) return;
    setPublishingViva(true);
    setQuestionStudioError('');
    try {
      const res = await api.post(`/ai/viva/${selected._id}/publish`, {
        allowAdaptiveWithoutPreset: editableQuestions.length === 0 && (selected.questions || []).length === 0
      });
      if (res.data?.viva) {
        handleSelectViva(res.data.viva);
      }
      showToast('Viva published to student and notification sent.', 'success');
      await loadAll();
    } catch (err) {
      const msg = getErrorMessage(err);
      setQuestionStudioError(msg);
      showToast(msg, 'error');
    } finally {
      setPublishingViva(false);
    }
  };

  const handleEvaluatePending = async () => {
    if (!selected) return;
    setEvaluatingPending(true);
    try {
      const res = await api.post(`/ai/viva/${selected._id}/evaluate-pending`);
      if (res.data?.viva) {
        handleSelectViva(res.data.viva);
      }
      const evalCount = res.data?.evaluatedCount || 0;
      const rem = res.data?.remainingPending || 0;
      showToast(
        rem === 0
          ? `AI evaluated ${evalCount} pending answer(s) successfully.`
          : `Evaluated ${evalCount} answer(s); ${rem} still pending AI evaluation.`,
        rem === 0 ? 'success' : 'warning'
      );
      await loadAll();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setEvaluatingPending(false);
    }
  };

  const handleTurnOverrideChange = (questionNumber, field, value) => {
    setTurnOverrides((prev) => {
      const next = {
        ...prev,
        [questionNumber]: {
          ...(prev[questionNumber] || { facultyTurnScoreOverride: '', facultyTurnComment: '' }),
          [field]: value
        }
      };
      if (field === 'facultyTurnScoreOverride' && selected) {
        const computedTotal = (selected.turns || []).reduce((sum, t) => {
          const overrideVal = next[t.questionNumber]?.facultyTurnScoreOverride;
          if (overrideVal !== '' && overrideVal !== undefined && !Number.isNaN(Number(overrideVal))) {
            return sum + Number(overrideVal);
          }
          return sum + Number(t.aiSuggestedScore || 0);
        }, 0);
        setFinalScore(Number(computedTotal.toFixed(2)));
      }
      return next;
    });
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.subjectId) {
      showToast('Select a subject first.', 'warning');
      return;
    }
    if (form.studentIds.length === 0) {
      showToast('Select at least one student to assign this viva.', 'warning');
      return;
    }
    if (form.questionTypes.length === 0) {
      showToast('Select at least one question type.', 'warning');
      return;
    }
    if (form.bloomLevels.length === 0) {
      showToast('Select at least one Bloom taxonomy level.', 'warning');
      return;
    }

    setCreating(true);
    try {
      const payload = {
        subjectId: form.subjectId,
        studentIds: form.studentIds,
        title: form.title.trim(),
        courseName: form.courseName.trim(),
        topics: form.topicsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        questionTypes: form.questionTypes,
        bloomLevels: form.bloomLevels,
        difficulty: form.difficulty,
        maxQuestions: Number(form.maxQuestions) || 4,
        ...(form.maxTotalScore ? { maxTotalScore: Number(form.maxTotalScore) } : {}),
        durationMinutes: Number(form.durationMinutes) || 20,
        voiceLanguage: form.voiceLanguage || 'en-IN',
        evaluationCriteria: form.evaluationCriteria.trim(),
        syllabusNotes: form.syllabusNotes.trim(),
        instructions: form.instructions.trim(),
        allowTranscriptEdit: form.allowTranscriptEdit,
        singleActiveSession: form.singleActiveSession,
        generateQuestionsNow: form.generateQuestionsNow,
        saveAsDraft: form.saveAsDraft,
        deliveryFormat: 'ASYNC_ORAL'
      };
      const res = await api.post('/ai/viva', payload);
      const count = res.data?.count || 1;
      const createdViva = res.data?.viva;
      if (res.data?.questionGenerationError) {
        showToast(
          `Viva created, but AI question generation reported: ${res.data.questionGenerationError}`,
          'warning'
        );
      } else {
        showToast(
          form.saveAsDraft
            ? `Draft AI Viva created (${count} session${count > 1 ? 's' : ''}). Preview, edit, and publish questions below.`
            : count > 1
              ? `Adaptive AI Viva assigned to ${count} students.`
              : 'Adaptive AI Viva session scheduled.',
          'success'
        );
      }
      setForm((prev) => ({
        ...prev,
        studentIds: [],
        title: '',
        topicsText: '',
        evaluationCriteria: '',
        syllabusNotes: '',
        instructions: ''
      }));
      await loadAll();
      if (createdViva) {
        handleSelectViva(createdViva);
        if (res.data?.questionGenerationError) {
          setQuestionStudioError(res.data.questionGenerationError);
        }
      }
      setActiveTab('sessions');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleReview = async (e) => {
    e.preventDefault();
    if (!selected) return;
    setSubmittingReview(true);
    try {
      const overridesPayload = Object.entries(turnOverrides)
        .map(([qNum, data]) => ({
          questionNumber: Number(qNum),
          ...(data.facultyTurnScoreOverride !== ''
            ? { facultyTurnScoreOverride: Number(data.facultyTurnScoreOverride) }
            : {}),
          ...(data.facultyTurnComment ? { facultyTurnComment: data.facultyTurnComment } : {})
        }))
        .filter((o) => o.facultyTurnScoreOverride !== undefined || o.facultyTurnComment);

      await api.post(`/ai/viva/${selected._id}/review`, {
        facultyFinalScore: Number(finalScore),
        facultyRemarks: remarks,
        turnOverrides: overridesPayload,
        publish: publishResult
      });
      showToast(
        publishResult
          ? 'Faculty Viva score confirmed and published to student.'
          : 'Faculty Viva review saved as draft.',
        'success'
      );
      await loadAll();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSubmittingReview(false);
    }
  };

  return (
    <FacultyLayout
      title="Live Video & Adaptive AI Viva Examiner"
      subtitle="Conduct two-way live video vivas, configure voice-enabled adaptive oral exams, audit 7-criterion rubrics, and publish official marks to Results"
    >
      <div className="space-y-5">
        <FacultyLiveVideoSection
          subjects={subjects}
          allStudents={allStudents}
          liveVivas={liveVivas}
          onCreated={loadAll}
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs
            activeId={activeTab}
            onChange={setActiveTab}
            tabs={[
              { id: 'sessions', label: `Voice & AI Viva Sessions (${vivas.length})` },
              { id: 'schedule', label: 'Schedule Adaptive Voice Viva' },
              { id: 'analytics', label: 'Viva Analytics' }
            ]}
          />
          {activeTab !== 'schedule' && (
            <Button variant="aiViva" size="sm" onClick={() => setActiveTab('schedule')}>
              <Plus className="w-4 h-4" />
              New Adaptive Viva
            </Button>
          )}
        </div>

        {/* ===================== TAB 1: SESSIONS & AUDIT ===================== */}
        {activeTab === 'sessions' && (
          <div className="grid lg:grid-cols-12 gap-6 items-start">
            <Card className="lg:col-span-4 space-y-4">
              <CardHeader
                title={`Oral Viva Sessions (${filteredVivas.length})`}
                subtitle="Filter by subject or status to inspect transcripts & finalize marks"
              />
              <div className="space-y-2.5">
                <SelectField
                  id="filter-viva-subject"
                  label="Subject Filter"
                  value={subjectFilter}
                  onChange={(e) => setSubjectFilter(e.target.value)}
                >
                  <option value="">All Assigned Subjects</option>
                  {subjects.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </SelectField>
                <div className="flex flex-wrap gap-1.5">
                  {['ALL', 'DRAFT', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'REVIEWED'].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                        statusFilter === st
                          ? 'bg-[var(--nexus-primary)] text-white border-transparent'
                          : 'bg-white text-[var(--nexus-text-secondary)] border-[var(--nexus-border)] hover:border-[var(--nexus-border-strong)]'
                      }`}
                    >
                      {st.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>

              {filteredVivas.length === 0 ? (
                <EmptyState
                  icon={MessageSquare}
                  title="No matching viva sessions"
                  description="Schedule an adaptive oral viva or adjust your filters."
                />
              ) : (
                <div className="space-y-2.5 max-h-[680px] overflow-y-auto pr-1">
                  {filteredVivas.map((v) => {
                    const effectiveScore = v.facultyFinalScore ?? v.aiSuggestedTotalScore ?? 0;
                    const pct = v.percentage ?? Math.round((effectiveScore / Math.max(1, v.maxTotalScore || 40)) * 100);
                    return (
                      <div
                        key={v._id}
                        onClick={() => handleSelectViva(v)}
                        className={`p-3.5 border rounded-xl space-y-2 transition-colors cursor-pointer ${
                          selected?._id === v._id
                            ? 'bg-[var(--nexus-sky-soft)] border-[var(--nexus-sky-border)]'
                            : 'bg-white border-[var(--nexus-border)] hover:border-[var(--nexus-sky-border)]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-sm text-[var(--nexus-text)] truncate">{v.title}</p>
                            <p className="text-xs text-[var(--nexus-text-secondary)] truncate">
                              {v.studentId?.name || 'Student'}
                              {v.studentId?.rollNumber ? ` (${v.studentId.rollNumber})` : ''} · {v.subjectId?.code}
                            </p>
                          </div>
                          <StatusIndicator
                            label={v.published ? 'PUBLISHED' : v.status}
                            tone={
                              v.status === 'REVIEWED'
                                ? 'teal'
                                : v.status === 'COMPLETED'
                                  ? 'indigo'
                                  : v.status === 'DRAFT'
                                    ? 'amber'
                                    : 'sky'
                            }
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--nexus-text-secondary)] tabular-nums">
                          <span>
                            Score: <strong className="text-[var(--nexus-text)]">{effectiveScore}/{v.maxTotalScore}</strong> ({pct}%)
                          </span>
                          <div className="flex items-center gap-1.5">
                            <StatusIndicator label={v.currentDifficulty || v.difficulty} tone={getDifficultyTone(v.currentDifficulty || v.difficulty)} />
                            {v.performanceLevel && <PerformanceBadge level={v.performanceLevel} />}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            <div className="lg:col-span-8">
              {!selected ? (
                <Card>
                  <EmptyState
                    icon={GraduationCap}
                    title="Select a Viva Session to Audit"
                    description="Choose any student viva session on the left to inspect adaptive question progression, 7-criterion evaluation scores, override per-turn marks, or export PDF/CSV reports."
                  />
                </Card>
              ) : (
                <AISurface
                  accent="viva"
                  title={`${selected.title} — ${selected.studentId?.name || 'Student'}`}
                  subtitle={`${selected.subjectId?.code || ''} ${selected.subjectId?.name || ''} · ${selected.maxQuestions} Questions · ${selected.durationMinutes || 20} mins · AI marks are advisory until confirmed by Faculty`}
                  reviewStatus={selected.published ? 'Approved & Published' : 'Faculty Finalization Required'}
                >
                  <div className="space-y-4">
                    {/* Top Action Bar & Summary Metrics */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--nexus-border)]">
                      <div className="flex flex-wrap items-center gap-2">
                        {selected.ragGrounded && <StatusIndicator label="RAG Grounded" tone="sky" />}
                        <StatusIndicator
                          label={`Difficulty: ${selected.difficulty}${
                            selected.currentDifficulty && selected.currentDifficulty !== selected.difficulty
                              ? ` → ${selected.currentDifficulty}`
                              : ''
                          }`}
                          tone={getDifficultyTone(selected.currentDifficulty || selected.difficulty)}
                        />
                        {selected.performanceLevel && <PerformanceBadge level={selected.performanceLevel} />}
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => downloadVivaReport(selected._id, selected.title, 'pdf', showToast)}
                        >
                          <FileText className="w-3.5 h-3.5 text-rose-600" />
                          Export PDF
                        </Button>
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => downloadVivaReport(selected._id, selected.title, 'csv', showToast)}
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                          Export CSV
                        </Button>
                      </div>
                    </div>

                    {/* Session Overview KPI Strip */}
                    <div className="grid sm:grid-cols-4 gap-3">
                      <div className="p-3 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)]">
                        <p className="text-[11px] font-medium text-[var(--nexus-text-secondary)]">AI Advisory Score</p>
                        <p className="text-lg font-bold text-[var(--nexus-text)] tabular-nums">
                          {selected.aiSuggestedTotalScore ?? 0}/{selected.maxTotalScore}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)]">
                        <p className="text-[11px] font-medium text-[var(--nexus-text-secondary)]">Official Faculty Score</p>
                        <p className="text-lg font-bold text-[var(--nexus-primary)] tabular-nums">
                          {selected.facultyFinalScore !== null && selected.facultyFinalScore !== undefined
                            ? `${selected.facultyFinalScore}/${selected.maxTotalScore}`
                            : 'Pending'}
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)]">
                        <p className="text-[11px] font-medium text-[var(--nexus-text-secondary)]">Percentage</p>
                        <p className="text-lg font-bold text-[var(--nexus-text)] tabular-nums">
                          {selected.percentage ??
                            Math.round(
                              ((selected.facultyFinalScore ?? selected.aiSuggestedTotalScore ?? 0) /
                                Math.max(1, selected.maxTotalScore || 40)) *
                                100
                            )}
                          %
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)]">
                        <p className="text-[11px] font-medium text-[var(--nexus-text-secondary)]">Questions Answered</p>
                        <p className="text-lg font-bold text-[var(--nexus-text)] tabular-nums">
                          {(selected.turns || []).filter((t) => t.answeredAt).length}/{selected.maxQuestions}
                        </p>
                      </div>
                    </div>

                    {/* Adaptive Difficulty Trail & Covered Topics */}
                    {Array.isArray(selected.difficultyHistory) && selected.difficultyHistory.length > 0 && (
                      <div className="p-3 rounded-xl bg-white border border-[var(--nexus-border)] flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-[var(--nexus-text)] flex items-center gap-1.5">
                          <TrendingUp className="w-3.5 h-3.5 text-[var(--nexus-primary)]" />
                          Adaptive Progression:
                        </span>
                        {selected.difficultyHistory.map((step, idx) => (
                          <span key={`hist-${idx}`} className="inline-flex items-center gap-1">
                            {idx > 0 && <span className="text-slate-400">→</span>}
                            <StatusIndicator
                              label={`Q${step.questionNumber || idx + 1}: ${step.difficulty}`}
                              tone={getDifficultyTone(step.difficulty)}
                            />
                          </span>
                        ))}
                      </div>
                    )}

                    {/* 7-Criterion Averages */}
                    {(selected.evaluationAverages || selected.rubricAverages) && (
                      <div className="p-3.5 bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] rounded-xl">
                        <EvaluationCriteriaBars
                          title="Session 7-Criterion Evaluation Averages"
                          evaluationBreakdown={selected.evaluationAverages}
                          rubricBreakdown={selected.rubricAverages}
                        />
                      </div>
                    )}

                    {/* Aggregate Insights */}
                    {(selected.overallStrengths?.length > 0 ||
                      selected.overallWeaknesses?.length > 0 ||
                      selected.recommendedTopics?.length > 0) && (
                      <div className="grid md:grid-cols-3 gap-3">
                        <FeedbackPills title="Key Strengths" items={selected.overallStrengths} tone="success" />
                        <FeedbackPills title="Areas for Improvement" items={selected.overallWeaknesses} tone="warning" />
                        <FeedbackPills title="Recommended Revision" items={selected.recommendedTopics} tone="info" />
                      </div>
                    )}

                    {selected.aiSummary && (
                      <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200 text-xs text-indigo-950">
                        <strong className="font-semibold">AI Examiner Summary:</strong> {selected.aiSummary}
                      </div>
                    )}

                    {/* Pending AI Evaluation Recovery Banner */}
                    {(selected.turns || []).some(
                      (t) => t.answeredAt && ['PENDING', 'PENDING_AI_EVALUATION'].includes(t.evaluationStatus)
                    ) && (
                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                          <span>
                            <strong>Pending AI Evaluation:</strong> One or more saved student answers are awaiting AI grading.
                          </span>
                        </div>
                        <Button
                          type="button"
                          variant="aiViva"
                          size="xs"
                          loading={evaluatingPending}
                          onClick={handleEvaluatePending}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          Evaluate Pending Answers with AI
                        </Button>
                      </div>
                    )}

                    {/* Faculty AI Viva Question Studio (DRAFT / SCHEDULED before student answers) */}
                    {['DRAFT', 'SCHEDULED'].includes(selected.status) &&
                      !(selected.turns || []).some((t) => Boolean(t.answeredAt)) && (
                        <div className="p-4 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] space-y-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-bold text-[var(--nexus-text)] flex items-center gap-1.5">
                                <Sparkles className="w-4 h-4 text-[var(--nexus-ai-violet)]" />
                                AI Viva Question Studio ({editableQuestions.length} question{editableQuestions.length === 1 ? '' : 's'})
                              </h3>
                              <p className="text-xs text-[var(--nexus-text-secondary)]">
                                Generate real Gemini viva questions from the syllabus, preview and refine prompts or rubrics, save, and publish to the student.
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                variant="aiViva"
                                size="xs"
                                loading={generatingQuestions}
                                onClick={handleGenerateQuestions}
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                {editableQuestions.length > 0 ? 'Regenerate with AI' : 'Generate AI Questions'}
                              </Button>
                              <Button type="button" variant="outline" size="xs" onClick={handleAddQuestion}>
                                <Plus className="w-3.5 h-3.5" />
                                Add Question
                              </Button>
                            </div>
                          </div>

                          {questionStudioError && (
                            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-2">
                              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                              <span>{questionStudioError}</span>
                            </div>
                          )}

                          {editableQuestions.length === 0 ? (
                            <div className="p-4 rounded-xl bg-white border border-dashed border-[var(--nexus-border-strong)] text-xs text-[var(--nexus-text-secondary)] text-center space-y-1">
                              <p className="font-semibold text-[var(--nexus-text)]">No viva questions generated yet.</p>
                              <p>
                                Click <strong>Generate AI Questions</strong> above to create syllabus-grounded questions with reference answers and marking rubrics.
                              </p>
                            </div>
                          ) : (
                            <div className="space-y-3">
                              {editableQuestions.map((q, idx) => (
                                <div
                                  key={q.questionId || `eq-${idx}`}
                                  className="p-3.5 rounded-xl bg-white border border-[var(--nexus-border)] space-y-2.5 text-xs"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-bold text-[var(--nexus-primary)]">Question {idx + 1}</span>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="xs"
                                      onClick={() => handleRemoveQuestion(idx)}
                                    >
                                      <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                                      Remove
                                    </Button>
                                  </div>

                                  <textarea
                                    rows={2}
                                    value={q.questionText}
                                    onChange={(e) => handleUpdateQuestionField(idx, 'questionText', e.target.value)}
                                    placeholder="Enter viva question prompt..."
                                    className="w-full p-2.5 text-xs bg-white border border-[var(--nexus-border)] rounded-lg"
                                  />

                                  <div className="grid sm:grid-cols-5 gap-2">
                                    <input
                                      type="text"
                                      value={q.topic}
                                      onChange={(e) => handleUpdateQuestionField(idx, 'topic', e.target.value)}
                                      placeholder="Topic"
                                      className="px-2.5 py-1.5 text-xs bg-white border border-[var(--nexus-border)] rounded-lg"
                                    />
                                    <select
                                      value={q.questionType}
                                      onChange={(e) => handleUpdateQuestionField(idx, 'questionType', e.target.value)}
                                      className="px-2 py-1.5 text-xs bg-white border border-[var(--nexus-border)] rounded-lg"
                                    >
                                      {QUESTION_TYPE_OPTIONS.map((opt) => (
                                        <option key={opt.id} value={opt.id}>
                                          {opt.label}
                                        </option>
                                      ))}
                                    </select>
                                    <select
                                      value={q.difficulty}
                                      onChange={(e) => handleUpdateQuestionField(idx, 'difficulty', e.target.value)}
                                      className="px-2 py-1.5 text-xs bg-white border border-[var(--nexus-border)] rounded-lg"
                                    >
                                      <option value="EASY">EASY</option>
                                      <option value="MEDIUM">MEDIUM</option>
                                      <option value="HARD">HARD</option>
                                    </select>
                                    <select
                                      value={q.bloomLevel}
                                      onChange={(e) => handleUpdateQuestionField(idx, 'bloomLevel', e.target.value)}
                                      className="px-2 py-1.5 text-xs bg-white border border-[var(--nexus-border)] rounded-lg"
                                    >
                                      {BLOOM_LEVEL_OPTIONS.map((opt) => (
                                        <option key={opt.id} value={opt.id}>
                                          {opt.label}
                                        </option>
                                      ))}
                                    </select>
                                    <input
                                      type="number"
                                      min={1}
                                      max={100}
                                      value={q.maximumMarks}
                                      onChange={(e) => handleUpdateQuestionField(idx, 'maximumMarks', e.target.value)}
                                      placeholder="Marks"
                                      className="px-2.5 py-1.5 text-xs font-mono bg-white border border-[var(--nexus-border)] rounded-lg"
                                    />
                                  </div>

                                  <div className="grid sm:grid-cols-2 gap-2">
                                    <textarea
                                      rows={2}
                                      value={q.expectedAnswer}
                                      onChange={(e) => handleUpdateQuestionField(idx, 'expectedAnswer', e.target.value)}
                                      placeholder="Expected reference answer (hidden from students until completion)"
                                      className="w-full p-2 text-xs bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] rounded-lg"
                                    />
                                    <textarea
                                      rows={2}
                                      value={q.evaluationCriteria}
                                      onChange={(e) =>
                                        handleUpdateQuestionField(idx, 'evaluationCriteria', e.target.value)
                                      }
                                      placeholder="Evaluation criteria / rubric"
                                      className="w-full p-2 text-xs bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] rounded-lg"
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--nexus-border)]">
                            <span className="text-[11px] text-[var(--nexus-text-secondary)]">
                              Total Marks:{' '}
                              <strong className="text-[var(--nexus-text)]">
                                {editableQuestions.reduce((s, q) => s + (Number(q.maximumMarks) || 0), 0)}
                              </strong>{' '}
                              · Status:{' '}
                              <strong className="text-[var(--nexus-text)]">
                                {selected.status === 'DRAFT' ? 'DRAFT (Hidden from student)' : 'PUBLISHED (Ready for student)'}
                              </strong>
                            </span>
                            <div className="flex items-center gap-2">
                              {editableQuestions.length > 0 && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  loading={savingQuestions}
                                  onClick={handleSaveQuestions}
                                >
                                  <Save className="w-3.5 h-3.5" />
                                  Save Questions
                                </Button>
                              )}
                              {selected.status === 'DRAFT' && (
                                <Button
                                  type="button"
                                  variant="aiViva"
                                  size="xs"
                                  loading={publishingViva}
                                  disabled={editableQuestions.length === 0}
                                  onClick={handlePublishViva}
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  Publish Viva to Student
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      )}

                    {/* Per-Turn Transcript & Override Audit */}
                    <div className="space-y-3">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                        Turn-by-Turn Transcript &amp; Evaluation Audit
                      </h3>
                      {(selected.turns || []).length === 0 ? (
                        <p className="text-xs text-[var(--nexus-text-secondary)] p-3 bg-white border border-[var(--nexus-border)] rounded-xl">
                          Student has not started the oral examination yet.
                        </p>
                      ) : (
                        (selected.turns || []).map((t) => (
                          <div
                            key={t.questionNumber}
                            className="p-4 bg-white border border-[var(--nexus-border)] rounded-xl text-xs space-y-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-bold text-[var(--nexus-primary)]">Q{t.questionNumber}</span>
                                  {t.topic && <StatusIndicator label={t.topic} tone="neutral" />}
                                  {t.questionType && <StatusIndicator label={t.questionType} tone="indigo" />}
                                  {t.bloomLevel && <StatusIndicator label={t.bloomLevel} tone="violet" />}
                                  {t.difficulty && <StatusIndicator label={t.difficulty} tone={getDifficultyTone(t.difficulty)} />}
                                  {t.responseMode === 'VOICE' && <StatusIndicator label="Voice Transcribed" tone="cyan" />}
                                  {['PENDING', 'PENDING_AI_EVALUATION'].includes(t.evaluationStatus) && (
                                    <StatusIndicator label="PENDING AI EVALUATION" tone="amber" />
                                  )}
                                  {t.evaluationResult?.correctness && t.evaluationResult.correctness !== 'PENDING' && (
                                    <StatusIndicator
                                      label={t.evaluationResult.correctness.replace('_', ' ')}
                                      tone={
                                        t.evaluationResult.correctness === 'CORRECT'
                                          ? 'teal'
                                          : t.evaluationResult.correctness === 'PARTIALLY_CORRECT'
                                            ? 'amber'
                                            : 'danger'
                                      }
                                    />
                                  )}
                                </div>
                                <p className="font-semibold text-sm text-[var(--nexus-text)] pt-1">{t.question}</p>
                              </div>
                              <div className="text-right shrink-0">
                                <span className="font-mono font-bold text-sm text-[var(--nexus-text)]">
                                  {t.facultyTurnScoreOverride ?? t.aiSuggestedScore ?? 0}/{t.maxScore}
                                </span>
                                {t.adaptiveAction && (
                                  <p className="text-[11px] text-[var(--nexus-text-secondary)]">
                                    {ADAPTIVE_ACTION_LABELS[t.adaptiveAction] || t.adaptiveAction}
                                  </p>
                                )}
                              </div>
                            </div>

                            <div className="p-3 rounded-lg bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] text-[var(--nexus-text)]">
                              <span className="font-semibold">Student Answer: </span>
                              {t.studentAnswer || '(Not answered yet)'}
                            </div>

                            {t.modelAnswer && (
                              <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200 text-emerald-950">
                                <span className="font-semibold">Reference Model Answer: </span>
                                {t.modelAnswer}
                              </div>
                            )}

                            {Array.isArray(t.expectedKeyPoints) && t.expectedKeyPoints.length > 0 && (
                              <p className="text-[11px] text-[var(--nexus-text-secondary)]">
                                <strong>Expected Key Points:</strong> {t.expectedKeyPoints.join(' · ')}
                              </p>
                            )}

                            {t.aiFeedback && (
                              <p className="text-[#4F46E5] font-medium">
                                AI Advisory ({t.aiSuggestedScore}/{t.maxScore}): {t.aiFeedback}
                              </p>
                            )}

                            <EvaluationCriteriaBars
                              evaluationBreakdown={t.evaluationBreakdown}
                              rubricBreakdown={t.rubricBreakdown}
                            />

                            <div className="grid sm:grid-cols-2 gap-2">
                              <FeedbackPills title="Strengths" items={t.strengths} tone="success" />
                              <FeedbackPills title="Weaknesses" items={t.weaknesses} tone="warning" />
                              <FeedbackPills title="Missing Concepts" items={t.missingConcepts} tone="danger" />
                              <FeedbackPills title="Incorrect Explanations" items={t.incorrectExplanations} tone="danger" />
                            </div>

                            {Array.isArray(t.suggestions) && t.suggestions.length > 0 && (
                              <FeedbackPills title="Improvement Suggestions" items={t.suggestions} tone="info" />
                            )}

                            {Array.isArray(t.citations) && t.citations.length > 0 && (
                              <p className="text-[11px] text-[var(--nexus-text-secondary)]">
                                Sources:{' '}
                                {t.citations.map((c) => `${c.resourceTitle} (p.${c.pageNumber || 1})`).join(', ')}
                              </p>
                            )}

                            {/* Per-turn Faculty override controls */}
                            {t.answeredAt && (
                              <div className="grid sm:grid-cols-3 gap-2 pt-2 border-t border-[var(--nexus-border)]">
                                <input
                                  type="number"
                                  min={0}
                                  max={t.maxScore}
                                  step="0.5"
                                  placeholder={`Override (0-${t.maxScore})`}
                                  value={turnOverrides[t.questionNumber]?.facultyTurnScoreOverride ?? ''}
                                  onChange={(e) =>
                                    handleTurnOverrideChange(
                                      t.questionNumber,
                                      'facultyTurnScoreOverride',
                                      e.target.value
                                    )
                                  }
                                  className="px-2.5 py-1.5 text-xs font-mono bg-white border border-[var(--nexus-border)] rounded-lg"
                                />
                                <input
                                  type="text"
                                  placeholder="Optional per-turn faculty note..."
                                  value={turnOverrides[t.questionNumber]?.facultyTurnComment ?? ''}
                                  onChange={(e) =>
                                    handleTurnOverrideChange(t.questionNumber, 'facultyTurnComment', e.target.value)
                                  }
                                  className="sm:col-span-2 px-2.5 py-1.5 text-xs bg-white border border-[var(--nexus-border)] rounded-lg"
                                />
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>

                    {/* Official Faculty Finalization Form */}
                    <form onSubmit={handleReview} className="space-y-3 pt-4 border-t border-[var(--nexus-border)]">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--nexus-text)]">
                        Confirm Official Faculty Evaluation
                      </h4>
                      <div className="grid sm:grid-cols-3 gap-3">
                        <input
                          type="number"
                          min={0}
                          max={selected.maxTotalScore}
                          step="0.5"
                          required
                          value={finalScore}
                          onChange={(e) => setFinalScore(e.target.value)}
                          placeholder={`Final Score (0-${selected.maxTotalScore})`}
                          className="px-3 py-2 text-sm font-mono bg-white border border-[var(--nexus-border)] rounded-xl"
                        />
                        <input
                          placeholder="Overall Faculty Remarks & Feedback"
                          value={remarks}
                          onChange={(e) => setRemarks(e.target.value)}
                          className="px-3 py-2 text-sm bg-white border border-[var(--nexus-border)] rounded-xl"
                        />
                        <Button type="submit" size="md" loading={submittingReview}>
                          <CheckCircle2 className="w-4 h-4" />
                          Confirm &amp; Save
                        </Button>
                      </div>
                      <label className="flex items-center gap-2 text-xs text-[var(--nexus-text-secondary)]">
                        <input
                          type="checkbox"
                          checked={publishResult}
                          onChange={(e) => setPublishResult(e.target.checked)}
                        />
                        Publish finalized score and notify student immediately
                      </label>
                    </form>
                  </div>
                </AISurface>
              )}
            </div>
          </div>
        )}

        {/* ===================== TAB 2: SCHEDULE ADAPTIVE VIVA ===================== */}
        {activeTab === 'schedule' && (
          <Card>
            <CardHeader
              title="Configure Adaptive AI Oral Viva"
              subtitle="Select subject, syllabus topics, question types, Bloom taxonomy levels, evaluation criteria, and assign to one or more students"
              className="mb-5"
            />
            <form onSubmit={handleCreate} className="space-y-5">
              <div className="grid md:grid-cols-3 gap-4">
                <SelectField
                  id="viva-sub"
                  label="Subject"
                  required
                  value={form.subjectId}
                  onChange={(e) => setForm({ ...form, subjectId: e.target.value, studentIds: [] })}
                >
                  <option value="">Select Subject</option>
                  {subjects.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </SelectField>
                <InputField
                  id="viva-title"
                  label="Viva Examination Title"
                  required
                  placeholder="CS301 Algorithms Adaptive Oral Viva"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                />
                <InputField
                  id="viva-course"
                  label="Course / Program Name (Optional)"
                  placeholder="B.Tech Computer Science — Sem V"
                  value={form.courseName}
                  onChange={(e) => setForm({ ...form, courseName: e.target.value })}
                />
              </div>

              {/* Topics & Syllabus Units */}
              <div className="space-y-2">
                <InputField
                  id="viva-topics"
                  label="Syllabus Topics (comma-separated)"
                  placeholder="Graph Traversal, Shortest Paths, Dynamic Programming, NP-Completeness"
                  value={form.topicsText}
                  onChange={(e) => setForm({ ...form, topicsText: e.target.value })}
                />
                {selectedSubjectObj?.units?.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-[var(--nexus-text-secondary)] font-medium">Quick-add syllabus units:</span>
                    {selectedSubjectObj.units.map((u, idx) => (
                      <button
                        key={`unit-${idx}`}
                        type="button"
                        onClick={() => addTopicChip(u.title || u)}
                        className="px-2.5 py-1 rounded-lg bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] hover:border-[var(--nexus-primary)] text-[var(--nexus-text)] text-[11px] font-medium cursor-pointer"
                      >
                        + {u.title || u}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Question Types & Bloom Levels */}
              <div className="grid md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] space-y-2.5">
                  <p className="text-xs font-semibold text-[var(--nexus-text)] flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[var(--nexus-primary)]" />
                    Question Types ({form.questionTypes.length} selected)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {QUESTION_TYPE_OPTIONS.map((opt) => {
                      const active = form.questionTypes.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => toggleArrayItem('questionTypes', opt.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                            active
                              ? 'bg-[var(--nexus-primary)] text-white border-transparent'
                              : 'bg-white text-[var(--nexus-text)] border-[var(--nexus-border)] hover:border-[var(--nexus-primary)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] space-y-2.5">
                  <p className="text-xs font-semibold text-[var(--nexus-text)] flex items-center gap-1.5">
                    <Target className="w-3.5 h-3.5 text-[var(--nexus-ai-violet)]" />
                    Bloom&apos;s Taxonomy Levels ({form.bloomLevels.length} selected)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {BLOOM_LEVEL_OPTIONS.map((opt) => {
                      const active = form.bloomLevels.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => toggleArrayItem('bloomLevels', opt.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                            active
                              ? 'bg-[var(--nexus-ai-violet)] text-white border-transparent'
                              : 'bg-white text-[var(--nexus-text)] border-[var(--nexus-border)] hover:border-[var(--nexus-ai-violet)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Difficulty, Questions, Marks, Duration */}
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <SelectField
                  id="viva-diff"
                  label="Starting Difficulty"
                  value={form.difficulty}
                  onChange={(e) => setForm({ ...form, difficulty: e.target.value })}
                >
                  <option value="EASY">EASY (Adaptive)</option>
                  <option value="MEDIUM">MEDIUM (Adaptive)</option>
                  <option value="HARD">HARD (Adaptive)</option>
                </SelectField>
                <InputField
                  id="viva-max"
                  label="Number of Questions (1–15)"
                  type="number"
                  min={1}
                  max={15}
                  value={form.maxQuestions}
                  onChange={(e) => setForm({ ...form, maxQuestions: e.target.value })}
                />
                <InputField
                  id="viva-marks"
                  label="Total Max Marks"
                  type="number"
                  min={1}
                  max={200}
                  placeholder={`Default: ${(Number(form.maxQuestions) || 4) * 10}`}
                  value={form.maxTotalScore}
                  onChange={(e) => setForm({ ...form, maxTotalScore: e.target.value })}
                />
                <InputField
                  id="viva-duration"
                  label="Duration (Minutes)"
                  type="number"
                  min={5}
                  max={180}
                  value={form.durationMinutes}
                  onChange={(e) => setForm({ ...form, durationMinutes: e.target.value })}
                />
              </div>

              {/* Multi-student Assignment Selector */}
              <div className="p-4 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[var(--nexus-text)] flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[var(--nexus-sky)]" />
                    Assign Students ({form.studentIds.length} selected
                    {enrolledStudents.length > 0 ? ` · ${enrolledStudents.length} enrolled in subject` : ''})
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          studentIds: availableStudents.map((s) => s._id)
                        }))
                      }
                    >
                      Select All ({availableStudents.length})
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => setForm((prev) => ({ ...prev, studentIds: [] }))}
                    >
                      Clear
                    </Button>
                  </div>
                </div>
                {availableStudents.length === 0 ? (
                  <p className="text-xs text-[var(--nexus-text-secondary)]">
                    Select a subject to view enrolled students.
                  </p>
                ) : (
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
                    {availableStudents.map((st) => {
                      const checked = form.studentIds.includes(st._id);
                      return (
                        <label
                          key={st._id}
                          className={`flex items-center gap-2 p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                            checked
                              ? 'bg-[var(--nexus-sky-soft)] border-[var(--nexus-sky-border)] text-[var(--nexus-text)]'
                              : 'bg-white border-[var(--nexus-border)] text-[var(--nexus-text-secondary)]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleArrayItem('studentIds', st._id)}
                          />
                          <span className="truncate font-medium">
                            {st.name} {st.rollNumber ? `(${st.rollNumber})` : ''}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Evaluation Criteria, Syllabus Notes, Instructions */}
              <div className="grid md:grid-cols-3 gap-4">
                <TextareaField
                  id="viva-criteria"
                  label="Custom Evaluation Criteria (Optional)"
                  rows={3}
                  placeholder="Emphasize time/space complexity justification and edge-case analysis..."
                  value={form.evaluationCriteria}
                  onChange={(e) => setForm({ ...form, evaluationCriteria: e.target.value })}
                />
                <TextareaField
                  id="viva-syllabus-notes"
                  label="Additional Syllabus Notes (Optional)"
                  rows={3}
                  placeholder="Focus on Unit 3 & Unit 4 practical implementations and real-world trade-offs..."
                  value={form.syllabusNotes}
                  onChange={(e) => setForm({ ...form, syllabusNotes: e.target.value })}
                />
                <TextareaField
                  id="viva-instructions"
                  label="Student Instructions (Optional)"
                  rows={3}
                  placeholder="Speak clearly or type concise technical explanations with examples..."
                  value={form.instructions}
                  onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3 p-4 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] text-xs text-[var(--nexus-text)]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.generateQuestionsNow}
                    onChange={(e) => setForm({ ...form, generateQuestionsNow: e.target.checked })}
                  />
                  <span>
                    <strong>Generate AI Viva Questions immediately</strong> from syllabus &amp; topics
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.saveAsDraft}
                    onChange={(e) => setForm({ ...form, saveAsDraft: e.target.checked })}
                  />
                  <span>
                    <strong>Save as Draft</strong> to preview &amp; edit questions before publishing to students
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-[var(--nexus-text-secondary)]">
                  <input
                    type="checkbox"
                    checked={form.allowTranscriptEdit}
                    onChange={(e) => setForm({ ...form, allowTranscriptEdit: e.target.checked })}
                  />
                  Allow students to review and edit voice transcript before submitting
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-[var(--nexus-text-secondary)]">
                  <input
                    type="checkbox"
                    checked={form.singleActiveSession}
                    onChange={(e) => setForm({ ...form, singleActiveSession: e.target.checked })}
                  />
                  Enforce single active oral viva session per student
                </label>
                <div className="sm:col-span-2 pt-2 border-t border-[var(--nexus-border)] max-w-xs">
                  <SelectField
                    id="viva-voice-language"
                    label="Default Speech Recognition Language"
                    value={form.voiceLanguage}
                    onChange={(e) => setForm({ ...form, voiceLanguage: e.target.value })}
                  >
                    <option value="en-IN">English — India (en-IN)</option>
                    <option value="en-US">English — US (en-US)</option>
                    <option value="en-GB">English — UK (en-GB)</option>
                  </SelectField>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-[var(--nexus-border)]">
                <Button type="button" variant="outline" onClick={() => setActiveTab('sessions')}>
                  Cancel
                </Button>
                <Button type="submit" variant="aiViva" loading={creating}>
                  <Sparkles className="w-4 h-4" />
                  Assign Adaptive AI Viva ({form.studentIds.length || 0})
                </Button>
              </div>
            </form>
          </Card>
        )}

        {/* ===================== TAB 3: VIVA ANALYTICS ===================== */}
        {activeTab === 'analytics' && (
          <div className="space-y-5">
            <Card padding="sm" className="flex flex-wrap items-end justify-between gap-3">
              <div className="w-full sm:w-72">
                <SelectField
                  id="analytics-subject"
                  label="Filter Analytics by Subject"
                  value={analyticsSubjectId}
                  onChange={(e) => setAnalyticsSubjectId(e.target.value)}
                >
                  <option value="">All Assigned Subjects</option>
                  {subjects.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </SelectField>
              </div>
              <Button
                variant="outline"
                size="sm"
                loading={analyticsLoading}
                onClick={() => loadAnalytics(analyticsSubjectId)}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh Analytics
              </Button>
            </Card>

            {!analytics ? (
              <Card>
                <EmptyState
                  icon={BarChart3}
                  title={analyticsLoading ? 'Loading viva analytics...' : 'No analytics available yet'}
                  description="Completed adaptive AI viva sessions will populate performance metrics and knowledge gap insights here."
                />
              </Card>
            ) : (
              <>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <KPICard
                    label="Total Viva Sessions"
                    value={analytics.overview?.totalVivas ?? 0}
                    subtitle={`${analytics.overview?.inProgressCount ?? 0} currently in progress`}
                    icon={MessageSquare}
                    tone="primary"
                  />
                  <KPICard
                    label="Completion Rate"
                    value={`${analytics.overview?.completionRatePct ?? 0}%`}
                    subtitle={`${analytics.overview?.completedCount ?? 0} completed`}
                    icon={CheckCircle2}
                    tone="teal"
                  />
                  <KPICard
                    label="Average Viva Score"
                    value={`${analytics.overview?.averageVivaScorePct ?? 0}%`}
                    subtitle="Across completed assessments"
                    icon={Award}
                    tone="violet"
                  />
                  <KPICard
                    label="Faculty Reviewed"
                    value={analytics.overview?.reviewedCount ?? 0}
                    subtitle="Finalized & confirmed"
                    icon={GraduationCap}
                    tone="sky"
                  />
                </div>

                <div className="grid lg:grid-cols-3 gap-5">
                  {/* Performance Distribution */}
                  <Card className="space-y-3">
                    <CardHeader title="Performance Distribution" subtitle="Cohort mastery tiers" />
                    <div className="space-y-2.5">
                      {Object.entries(PERFORMANCE_META).map(([key, meta]) => {
                        const count = analytics.performanceDistribution?.[key] || 0;
                        const total = Math.max(1, analytics.overview?.completedCount || 1);
                        return (
                          <ProgressBar
                            key={key}
                            label={`${meta.label} (${count})`}
                            value={Math.round((count / total) * 100)}
                            max={100}
                            tone={
                              key === 'EXCELLENT'
                                ? 'success'
                                : key === 'GOOD'
                                  ? 'primary'
                                  : key === 'SATISFACTORY'
                                    ? 'warning'
                                    : 'danger'
                            }
                          />
                        );
                      })}
                    </div>
                  </Card>

                  {/* Difficulty-Wise Breakdown */}
                  <Card className="space-y-3">
                    <CardHeader title="Difficulty-Wise Mastery" subtitle="Average turn score by adaptive tier" />
                    <div className="space-y-2.5">
                      {(analytics.difficultyWise || []).map((d) => (
                        <ProgressBar
                          key={d.difficulty}
                          label={`${d.difficulty} (${d.questionCount} Qs)`}
                          value={Math.round(d.averageScorePct)}
                          max={100}
                          tone={d.averageScorePct >= 75 ? 'success' : d.averageScorePct >= 50 ? 'primary' : 'warning'}
                        />
                      ))}
                    </div>
                  </Card>

                  {/* Subject-Wise Breakdown */}
                  <Card className="space-y-3">
                    <CardHeader title="Subject-Wise Averages" subtitle="Performance across subjects" />
                    {(analytics.subjectWise || []).length === 0 ? (
                      <p className="text-xs text-[var(--nexus-text-secondary)]">No completed subject data yet.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {analytics.subjectWise.map((s) => (
                          <ProgressBar
                            key={s.subjectId}
                            label={`${s.subjectName} (${s.vivaCount})`}
                            value={Math.round(s.averageScorePct)}
                            max={100}
                            tone={s.averageScorePct >= 75 ? 'success' : s.averageScorePct >= 50 ? 'primary' : 'warning'}
                          />
                        ))}
                      </div>
                    )}
                  </Card>
                </div>

                <div className="grid lg:grid-cols-12 gap-5">
                  {/* Topic Struggle Table */}
                  <Card className="lg:col-span-7 space-y-3">
                    <CardHeader
                      title="Topic Mastery & Struggle Rates"
                      subtitle="Lowest-scoring syllabus topics surfaced first for targeted remediation"
                    />
                    {(analytics.topicWise || []).length === 0 ? (
                      <p className="text-xs text-[var(--nexus-text-secondary)]">No topic turn data yet.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead>
                            <tr className="border-b border-[var(--nexus-border)] text-[var(--nexus-text-secondary)]">
                              <th className="py-2 pr-3 font-semibold">Topic</th>
                              <th className="py-2 px-3 font-semibold">Questions</th>
                              <th className="py-2 px-3 font-semibold">Avg Score</th>
                              <th className="py-2 pl-3 font-semibold">Struggle Rate</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--nexus-border)]">
                            {analytics.topicWise.map((t) => (
                              <tr key={t.topic}>
                                <td className="py-2.5 pr-3 font-medium text-[var(--nexus-text)]">{t.topic}</td>
                                <td className="py-2.5 px-3 tabular-nums">{t.questionCount}</td>
                                <td className="py-2.5 px-3 tabular-nums font-semibold">{t.averageScorePct}%</td>
                                <td className="py-2.5 pl-3">
                                  <StatusIndicator
                                    label={`${t.struggleRatePct}%`}
                                    tone={t.struggleRatePct >= 50 ? 'danger' : t.struggleRatePct >= 25 ? 'amber' : 'teal'}
                                  />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Card>

                  {/* Common Knowledge Gaps */}
                  <Card className="lg:col-span-5 space-y-3">
                    <CardHeader
                      title="Common Knowledge Gaps"
                      subtitle="Recurring missing concepts & misconceptions"
                    />
                    {(analytics.commonKnowledgeGaps || []).length === 0 ? (
                      <p className="text-xs text-[var(--nexus-text-secondary)]">No recurring gaps detected yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {analytics.commonKnowledgeGaps.map((g, idx) => (
                          <div
                            key={`gap-${idx}`}
                            className="p-2.5 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-medium text-[var(--nexus-text)] truncate">{g.concept}</p>
                              <p className="text-[11px] text-[var(--nexus-text-secondary)]">{g.topic}</p>
                            </div>
                            <StatusIndicator label={`${g.count}×`} tone="amber" />
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                </div>

                {/* Student Performance Comparison */}
                <Card className="space-y-3">
                  <CardHeader
                    title="Student Performance Comparison"
                    subtitle="Ranked summary across completed oral viva assessments"
                  />
                  {(analytics.studentComparison || []).length === 0 ? (
                    <p className="text-xs text-[var(--nexus-text-secondary)]">No completed student records yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead>
                          <tr className="border-b border-[var(--nexus-border)] text-[var(--nexus-text-secondary)]">
                            <th className="py-2 pr-3 font-semibold">Student</th>
                            <th className="py-2 px-3 font-semibold">Roll Number</th>
                            <th className="py-2 px-3 font-semibold">Vivas</th>
                            <th className="py-2 px-3 font-semibold">Avg %</th>
                            <th className="py-2 px-3 font-semibold">Highest %</th>
                            <th className="py-2 px-3 font-semibold">Lowest %</th>
                            <th className="py-2 pl-3 font-semibold">Level</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--nexus-border)]">
                          {analytics.studentComparison.map((s) => (
                            <tr key={s.studentId}>
                              <td className="py-2.5 pr-3 font-semibold text-[var(--nexus-text)]">{s.studentName}</td>
                              <td className="py-2.5 px-3 font-mono text-[var(--nexus-text-secondary)]">
                                {s.rollNumber || '—'}
                              </td>
                              <td className="py-2.5 px-3 tabular-nums">{s.vivaCount}</td>
                              <td className="py-2.5 px-3 tabular-nums font-bold">{s.averageScorePct}%</td>
                              <td className="py-2.5 px-3 tabular-nums text-emerald-700">{s.highestPct}%</td>
                              <td className="py-2.5 px-3 tabular-nums text-amber-700">{s.lowestPct}%</td>
                              <td className="py-2.5 pl-3">
                                <PerformanceBadge level={s.performanceLevel} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              </>
            )}
          </div>
        )}
      </div>
    </FacultyLayout>
  );
}

export function StudentVivaPage() {
  const { showToast } = useToast();
  const [vivas, setVivas] = useState([]);
  const [liveVivas, setLiveVivas] = useState([]);
  const [activeViva, setActiveViva] = useState(null);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [confirmFinalSubmit, setConfirmFinalSubmit] = useState(false);
  const [draftStatus, setDraftStatus] = useState('');
  const [vivaError, setVivaError] = useState('');
  const lastRestoredKeyRef = useRef('');

  // Countdown timer
  const [remainingMs, setRemainingMs] = useState(null);
  const autoCompleteFiredRef = useRef(false);

  // Examiner TTS audio playback
  const [speakingTurn, setSpeakingTurn] = useState(null);
  const audioPlayerRef = useRef(null);

  const loadVivas = useCallback(async () => {
    try {
      const res = await api.get('/ai/viva');
      const allVivas = res.data.vivas || [];
      const list = allVivas.filter((v) => v.deliveryFormat !== 'LIVE_VIDEO');
      const liveList = allVivas.filter((v) => v.deliveryFormat === 'LIVE_VIDEO');
      setVivas(list);
      setLiveVivas(liveList);
      setActiveViva((prev) => (prev ? list.find((item) => item._id === prev._id) || prev : null));
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  }, [showToast]);

  const stopExaminerAudio = useCallback(() => {
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current = null;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    setSpeakingTurn(null);
  }, []);

  useEffect(() => {
    loadVivas();
    return () => {
      stopExaminerAudio();
    };
  }, [loadVivas, stopExaminerAudio]);

  const completeViva = useCallback(
    async (vivaId, reason = 'Completed by student.') => {
      if (!vivaId || completing) return;
      setCompleting(true);
      setConfirmEndOpen(false);
      stopExaminerAudio();
      try {
        const res = await api.post(`/ai/viva/${vivaId}/complete`, { reason });
        setActiveViva(res.data.viva);
        setAnswer('');
        showToast('Viva session completed. View your structured performance report below.', 'success');
        loadVivas();
      } catch (err) {
        const msg = getErrorMessage(err);
        setVivaError(msg);
        showToast(msg, 'error');
      } finally {
        setCompleting(false);
      }
    },
    [completing, loadVivas, showToast, stopExaminerAudio]
  );

  // Live countdown timer from expiresAt
  useEffect(() => {
    if (!activeViva || activeViva.status !== 'IN_PROGRESS' || !activeViva.expiresAt) {
      setRemainingMs(null);
      autoCompleteFiredRef.current = false;
      return;
    }
    autoCompleteFiredRef.current = false;
    const expiryTs = new Date(activeViva.expiresAt).getTime();

    const tick = () => {
      const diff = Math.max(0, expiryTs - Date.now());
      setRemainingMs(diff);
      if (diff <= 0 && !autoCompleteFiredRef.current) {
        autoCompleteFiredRef.current = true;
        completeViva(activeViva._id, 'Time limit expired automatically.');
      }
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [activeViva, completeViva]);

  const startViva = async (vivaId) => {
    setBusy(true);
    setVivaError('');
    try {
      const res = await api.post(`/ai/viva/${vivaId}/start`);
      setActiveViva(res.data.viva);
      setAnswer('');
      loadVivas();
    } catch (err) {
      const msg = getErrorMessage(err);
      setVivaError(msg);
      showToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const speakExaminerQuestion = async (turnNumber, text) => {
    if (!activeViva || !text) return;
    if (speakingTurn === turnNumber) {
      stopExaminerAudio();
      return;
    }
    stopExaminerAudio();
    setSpeakingTurn(turnNumber);

    try {
      const res = await api.post(`/ai/viva/${activeViva._id}/tts`, {
        text,
        voiceName: 'Kore'
      });
      if (res.data?.audioBase64 && typeof window !== 'undefined' && window.Audio) {
        const mime = res.data.mimeType || 'audio/wav';
        const audio = new window.Audio(`data:${mime};base64,${res.data.audioBase64}`);
        audioPlayerRef.current = audio;
        audio.onended = () => setSpeakingTurn(null);
        audio.onerror = () => setSpeakingTurn(null);
        await audio.play();
        return;
      }
      throw new Error('No audio returned');
    } catch {
      // Graceful browser Web Speech API fallback when Gemini TTS isn't available
      if (typeof window !== 'undefined' && window.speechSynthesis && window.SpeechSynthesisUtterance) {
        try {
          const utterance = new window.SpeechSynthesisUtterance(text);
          utterance.rate = 0.98;
          utterance.onend = () => setSpeakingTurn(null);
          utterance.onerror = () => setSpeakingTurn(null);
          window.speechSynthesis.speak(utterance);
          return;
        } catch {
          // ignore
        }
      }
      setSpeakingTurn(null);
      showToast('Examiner audio playback is currently unavailable. Please read the question text.', 'warning');
    }
  };

  const currentOpenTurn = useMemo(() => {
    if (!activeViva || activeViva.status !== 'IN_PROGRESS') return null;
    const turns = activeViva.turns || [];
    return turns.find((t) => !t.answeredAt) || turns[turns.length - 1] || null;
  }, [activeViva]);

  const answeredTurns = useMemo(() => {
    if (!activeViva) return [];
    return (activeViva.turns || []).filter((t) => Boolean(t.answeredAt));
  }, [activeViva]);

  const isFinalQuestion = Boolean(
    activeViva &&
      currentOpenTurn &&
      Number(currentOpenTurn.questionNumber) >= Number(activeViva.maxQuestions || 1)
  );

  // Restore saved MongoDB draft answer when opening or refreshing an active question
  useEffect(() => {
    if (!activeViva || activeViva.status !== 'IN_PROGRESS' || !currentOpenTurn || currentOpenTurn.answeredAt) {
      return;
    }
    const key = `${activeViva._id}:${currentOpenTurn.questionNumber}`;
    if (lastRestoredKeyRef.current !== key) {
      lastRestoredKeyRef.current = key;
      setAnswer(currentOpenTurn.draftAnswer || '');
      setConfirmFinalSubmit(false);
      setDraftStatus(currentOpenTurn.draftAnswer ? 'saved' : '');
    }
  }, [activeViva, currentOpenTurn]);

  // Debounced MongoDB draft autosave so answers survive page reload
  useEffect(() => {
    if (
      !activeViva ||
      activeViva.status !== 'IN_PROGRESS' ||
      !currentOpenTurn ||
      currentOpenTurn.answeredAt ||
      busy ||
      completing
    ) {
      return undefined;
    }
    const trimmed = answer.trim();
    const savedDraft = String(currentOpenTurn.draftAnswer || '').trim();
    if (!trimmed || trimmed === savedDraft) {
      return undefined;
    }
    setDraftStatus('saving');
    const timer = setTimeout(async () => {
      try {
        await api.patch(`/ai/viva/${activeViva._id}/draft`, {
          answer,
          questionId: currentOpenTurn.questionId || '',
          questionNumber: currentOpenTurn.questionNumber
        });
        setDraftStatus('saved');
      } catch {
        setDraftStatus('error');
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [answer, activeViva, currentOpenTurn, busy, completing]);

  const handleVoiceSubmissionSuccess = (data) => {
    if (data?.viva) {
      setActiveViva(data.viva);
    }
    setAnswer('');
    setDraftStatus('');
    setConfirmFinalSubmit(false);
    setVivaError('');
    if (data?.evaluationPending) {
      showToast('Voice answer saved securely. AI evaluation is queued.', 'warning');
    } else if (data?.viva?.status === 'COMPLETED') {
      showToast('Viva examination completed! Your evaluation summary is ready below.', 'success');
    } else {
      showToast('Voice answer submitted and evaluated successfully.', 'success');
    }
    loadVivas();
  };

  const executeSubmitAnswer = async () => {
    if (!activeViva || !answer.trim() || busy || completing) return;
    setBusy(true);
    setConfirmFinalSubmit(false);
    setVivaError('');
    stopExaminerAudio();
    try {
      const res = await api.post(`/ai/viva/${activeViva._id}/answer`, {
        answer: answer.trim(),
        responseMode: 'TEXT',
        transcript: '',
        audioDurationSeconds: 0,
        questionId: currentOpenTurn?.questionId || '',
        questionNumber: currentOpenTurn?.questionNumber ?? null
      });
      setActiveViva(res.data.viva);
      setAnswer('');
      setDraftStatus('');
      if (res.data?.evaluationPending) {
        showToast(
          'Your answer was saved securely. AI evaluation is queued and will be completed shortly.',
          'warning'
        );
      } else if (res.data?.viva?.status === 'COMPLETED') {
        showToast('Viva examination completed! Your evaluation summary is ready below.', 'success');
      }
      loadVivas();
    } catch (err) {
      const msg = getErrorMessage(err);
      setVivaError(msg);
      showToast(msg, 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitAnswer = async (e) => {
    e.preventDefault();
    if (!activeViva || !answer.trim() || busy || completing) return;
    if (isFinalQuestion && !confirmFinalSubmit) {
      setConfirmFinalSubmit(true);
      return;
    }
    await executeSubmitAnswer();
  };

  const isCompletedView = activeViva && ['COMPLETED', 'REVIEWED'].includes(activeViva.status);

  return (
    <StudentLayout
      title="Live Video & Voice AI Viva Sessions"
      subtitle="Join real-time two-way video vivas with your teacher or complete voice-enabled adaptive AI oral assessments"
    >
      <div className="space-y-6">
        <StudentLiveVideoSection liveVivas={liveVivas} />

        <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Left Sidebar: Assigned Vivas */}
        <Card className="lg:col-span-4 space-y-3">
          <CardHeader title={`Assigned Vivas (${vivas.length})`} subtitle="Select a session to begin or review" />
          {vivas.length === 0 ? (
            <EmptyState
              icon={MessageSquare}
              title="No viva sessions assigned"
              description="Oral assessments scheduled by your Faculty will appear here."
            />
          ) : (
            <div className="space-y-2.5">
              {vivas.map((v) => {
                const isSelected = activeViva?._id === v._id;
                return (
                  <div
                    key={v._id}
                    className={`p-3.5 border rounded-xl space-y-2.5 transition-colors ${
                      isSelected
                        ? 'bg-[var(--nexus-sky-soft)] border-[var(--nexus-sky-border)]'
                        : 'bg-white border-[var(--nexus-border)] hover:border-[var(--nexus-sky-border)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold text-sm text-[var(--nexus-text)]">{v.title}</p>
                      <StatusIndicator
                        label={
                          v.published && v.facultyFinalScore !== null
                            ? `${v.facultyFinalScore}/${v.maxTotalScore}`
                            : v.status
                        }
                        tone={v.published ? 'teal' : v.status === 'IN_PROGRESS' ? 'amber' : 'sky'}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--nexus-text-secondary)]">
                      <span className="font-mono font-semibold">{v.subjectId?.code}</span>
                      <span>· {v.maxQuestions} Qs</span>
                      <span>· {v.durationMinutes || 20} min</span>
                      <StatusIndicator
                        label={v.currentDifficulty || v.difficulty}
                        tone={getDifficultyTone(v.currentDifficulty || v.difficulty)}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      {v.status === 'SCHEDULED' ? (
                        <Button
                          variant="aiViva"
                          size="xs"
                          onClick={() => {
                            stopExaminerAudio();
                            setActiveViva(v);
                            setVivaError('');
                          }}
                        >
                          View Briefing
                        </Button>
                      ) : v.status === 'IN_PROGRESS' ? (
                        <Button
                          variant="aiViva"
                          size="xs"
                          loading={busy && isSelected}
                          onClick={() => startViva(v._id)}
                        >
                          Resume Viva
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => {
                            stopExaminerAudio();
                            setActiveViva(v);
                            setVivaError('');
                          }}
                        >
                          View Report
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Right Main Area */}
        <div className="lg:col-span-8">
          <AISurface
            accent="viva"
            title={activeViva ? activeViva.title : 'Adaptive AI Oral Examiner'}
            subtitle={
              activeViva
                ? `${activeViva.subjectId?.code || ''} ${activeViva.subjectId?.name || ''}${
                    activeViva.courseName ? ` · ${activeViva.courseName}` : ''
                  }`
                : 'Select an assigned oral viva on the left to start or review your structured evaluation'
            }
            processing={busy || completing}
            processingLabel={
              completing
                ? 'Finalizing your viva evaluation report...'
                : 'Evaluating your response on 7 criteria and adapting the next question...'
            }
            reviewStatus={
              activeViva?.published
                ? 'Faculty Approved & Published'
                : activeViva?.status === 'COMPLETED'
                  ? 'Awaiting Faculty Confirmation'
                  : 'Faculty Final Grading'
            }
            error={vivaError}
          >
            {!activeViva ? (
              <EmptyState
                icon={MessageSquare}
                title="Select or start an assigned Viva"
                description="Choose a session on the left to begin your adaptive syllabus-grounded oral examination."
              />
            ) : activeViva.status === 'SCHEDULED' ? (
              /* ===================== PRE-START BRIEFING ===================== */
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusIndicator label={`${activeViva.maxQuestions} Questions`} tone="indigo" />
                    <StatusIndicator label={`${activeViva.durationMinutes || 20} Minutes`} tone="sky" />
                    <StatusIndicator label={`Max Marks: ${activeViva.maxTotalScore}`} tone="teal" />
                    <StatusIndicator
                      label={`Starts at ${activeViva.difficulty}`}
                      tone={getDifficultyTone(activeViva.difficulty)}
                    />
                  </div>

                  {activeViva.topics?.length > 0 && (
                    <div className="text-xs space-y-1">
                      <p className="font-semibold text-[var(--nexus-text)] flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5 text-[var(--nexus-primary)]" />
                        Examination Topics
                      </p>
                      <p className="text-[var(--nexus-text-secondary)]">{activeViva.topics.join(' · ')}</p>
                    </div>
                  )}

                  {activeViva.questionTypes?.length > 0 && (
                    <div className="text-xs space-y-1">
                      <p className="font-semibold text-[var(--nexus-text)]">Question Formats &amp; Cognitive Depth</p>
                      <p className="text-[var(--nexus-text-secondary)]">
                        Types: {activeViva.questionTypes.join(', ')}
                        {activeViva.bloomLevels?.length > 0 ? ` · Bloom Levels: ${activeViva.bloomLevels.join(', ')}` : ''}
                      </p>
                    </div>
                  )}

                  {activeViva.instructions && (
                    <div className="p-3 rounded-lg bg-white border border-[var(--nexus-border)] text-xs text-[var(--nexus-text)]">
                      <strong>Faculty Instructions:</strong> {activeViva.instructions}
                    </div>
                  )}

                  <ul className="text-xs text-[var(--nexus-text-secondary)] list-disc pl-4 space-y-1">
                    <li>Questions adapt dynamically in difficulty based on the accuracy and depth of each answer.</li>
                    <li>You may speak using your microphone (auto-transcribed) or type your response.</li>
                    <li>Your countdown timer begins when you start; your session auto-saves after every turn.</li>
                  </ul>
                </div>

                <Button variant="aiViva" size="lg" loading={busy} onClick={() => startViva(activeViva._id)}>
                  <Sparkles className="w-4 h-4" />
                  Begin Adaptive AI Viva
                </Button>
              </div>
            ) : activeViva.status === 'IN_PROGRESS' ? (
              /* ===================== LIVE ADAPTIVE ORAL EXAM ===================== */
              <div className="space-y-4">
                {/* Live Exam HUD */}
                <div className="p-3.5 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusIndicator
                        label={`Question ${currentOpenTurn?.questionNumber || answeredTurns.length + 1} of ${activeViva.maxQuestions}`}
                        tone="indigo"
                      />
                      <StatusIndicator
                        label={`Current Difficulty: ${activeViva.currentDifficulty || activeViva.difficulty}`}
                        tone={getDifficultyTone(activeViva.currentDifficulty || activeViva.difficulty)}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      {remainingMs !== null && (
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-mono text-xs font-bold border ${
                            remainingMs < 60_000
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : remainingMs < 180_000
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-white text-[var(--nexus-text)] border-[var(--nexus-border)]'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5" />
                          {formatCountdown(remainingMs)}
                        </span>
                      )}
                      {!confirmEndOpen ? (
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={busy || completing}
                          onClick={() => setConfirmEndOpen(true)}
                        >
                          Finish Early
                        </Button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="danger"
                            size="xs"
                            loading={completing}
                            onClick={() => completeViva(activeViva._id, 'Ended early by student.')}
                          >
                            Confirm Finish
                          </Button>
                          <Button variant="ghost" size="xs" onClick={() => setConfirmEndOpen(false)}>
                            Cancel
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                  <ProgressBar
                    label="Viva Progress"
                    value={answeredTurns.length}
                    max={Math.max(1, activeViva.maxQuestions || 1)}
                    tone="primary"
                  />
                </div>

                {/* Examiner Greeting */}
                {activeViva.examinerGreeting && answeredTurns.length === 0 && (
                  <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200 text-xs text-indigo-950 flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-indigo-900 mb-0.5">Examiner Greeting</p>
                      <p>{activeViva.examinerGreeting}</p>
                    </div>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => speakExaminerQuestion(0, activeViva.examinerGreeting)}
                    >
                      {speakingTurn === 0 ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                      {speakingTurn === 0 ? 'Stop' : 'Listen'}
                    </Button>
                  </div>
                )}

                {/* Active Question Spotlight */}
                {currentOpenTurn && (
                  <div className="p-4 rounded-xl bg-white border-2 border-[var(--nexus-sky-border)] space-y-3 shadow-[var(--nexus-shadow-xs)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-[var(--nexus-sky)] uppercase tracking-wide">
                          Examiner Question {currentOpenTurn.questionNumber}
                        </span>
                        {currentOpenTurn.topic && <StatusIndicator label={currentOpenTurn.topic} tone="neutral" />}
                        {currentOpenTurn.questionType && (
                          <StatusIndicator label={currentOpenTurn.questionType} tone="indigo" />
                        )}
                        {currentOpenTurn.bloomLevel && (
                          <StatusIndicator label={currentOpenTurn.bloomLevel} tone="violet" />
                        )}
                        {currentOpenTurn.difficulty && (
                          <StatusIndicator
                            label={currentOpenTurn.difficulty}
                            tone={getDifficultyTone(currentOpenTurn.difficulty)}
                          />
                        )}
                      </div>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() =>
                          speakExaminerQuestion(currentOpenTurn.questionNumber, currentOpenTurn.question)
                        }
                      >
                        {speakingTurn === currentOpenTurn.questionNumber ? (
                          <VolumeX className="w-3.5 h-3.5 text-rose-600" />
                        ) : (
                          <Volume2 className="w-3.5 h-3.5 text-[var(--nexus-primary)]" />
                        )}
                        {speakingTurn === currentOpenTurn.questionNumber ? 'Stop Audio' : 'Read Aloud'}
                      </Button>
                    </div>
                    <p className="text-[15px] font-semibold leading-relaxed text-[var(--nexus-text)]">
                      {currentOpenTurn.question}
                    </p>

                    {/* Real Multi-Mode Voice & Text Answer Panel */}
                    <VoiceAnswerPanel
                      vivaId={activeViva._id}
                      questionId={currentOpenTurn.questionId || ''}
                      questionNumber={currentOpenTurn.questionNumber}
                      allowTranscriptEdit={activeViva.allowTranscriptEdit !== false}
                      defaultLanguage={activeViva.voiceLanguage || 'en-IN'}
                      textValue={answer}
                      onTextChange={(val) => {
                        setAnswer(val);
                        setConfirmFinalSubmit(false);
                      }}
                      onBeforeVoiceStart={stopExaminerAudio}
                      onAnswerSubmitted={handleVoiceSubmissionSuccess}
                      onTextSubmit={submitAnswer}
                      isFinalQuestion={isFinalQuestion}
                      disabled={completing}
                      busy={busy}
                      draftStatus={draftStatus}
                      confirmFinalSubmit={confirmFinalSubmit}
                      onCancelFinalSubmit={() => setConfirmFinalSubmit(false)}
                      onConfirmFinalSubmit={executeSubmitAnswer}
                    />
                  </div>
                )}

                {/* Previous Answered Turns with Immediate 7-Criterion Feedback */}
                {answeredTurns.length > 0 && (
                  <div className="space-y-3 pt-1">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                      Completed Questions &amp; Live Feedback ({answeredTurns.length})
                    </h4>
                    {[...answeredTurns].reverse().map((t) => (
                      <div
                        key={t.questionNumber}
                        className="p-4 bg-white border border-[var(--nexus-border)] rounded-xl space-y-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-[var(--nexus-primary)]">Q{t.questionNumber}</span>
                            {t.topic && <StatusIndicator label={t.topic} tone="neutral" />}
                            {t.difficulty && <StatusIndicator label={t.difficulty} tone={getDifficultyTone(t.difficulty)} />}
                            {t.responseMode === 'VOICE' && <StatusIndicator label="Voice" tone="cyan" />}
                            {['PENDING', 'PENDING_AI_EVALUATION'].includes(t.evaluationStatus) && (
                              <StatusIndicator label="Evaluation Pending" tone="amber" />
                            )}
                            {t.evaluationResult?.correctness && t.evaluationResult.correctness !== 'PENDING' && (
                              <StatusIndicator
                                label={t.evaluationResult.correctness.replace('_', ' ')}
                                tone={
                                  t.evaluationResult.correctness === 'CORRECT'
                                    ? 'teal'
                                    : t.evaluationResult.correctness === 'PARTIALLY_CORRECT'
                                      ? 'amber'
                                      : 'danger'
                                }
                              />
                            )}
                          </div>
                          <span className="font-mono font-bold text-[var(--nexus-text)]">
                            {['PENDING', 'PENDING_AI_EVALUATION'].includes(t.evaluationStatus)
                              ? `Saved · Pending/${t.maxScore}`
                              : `Advisory: ${t.aiSuggestedScore ?? 0}/${t.maxScore}`}
                          </span>
                        </div>
                        <p className="font-semibold text-[var(--nexus-text)]">{t.question}</p>
                        <p className="text-[var(--nexus-text-secondary)] bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] p-2.5 rounded-lg">
                          <strong>Your Answer:</strong> {t.studentAnswer}
                        </p>
                        {['PENDING', 'PENDING_AI_EVALUATION'].includes(t.evaluationStatus) && (
                          <p className="text-amber-800 bg-amber-50 border border-amber-200 p-2 rounded-lg">
                            Your answer has been saved securely. AI evaluation is queued and will update automatically once processed.
                          </p>
                        )}
                        {t.aiFeedback && <p className="text-[#4F46E5] font-medium">{t.aiFeedback}</p>}
                        <EvaluationCriteriaBars
                          evaluationBreakdown={t.evaluationBreakdown}
                          rubricBreakdown={t.rubricBreakdown}
                        />
                        <div className="grid sm:grid-cols-2 gap-2">
                          <FeedbackPills title="Strengths" items={t.strengths} tone="success" />
                          <FeedbackPills title="Missing Concepts" items={t.missingConcepts} tone="warning" />
                        </div>
                        <FeedbackPills title="Suggestions" items={t.suggestions} tone="info" />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : isCompletedView ? (
              /* ===================== COMPLETED / REVIEWED REPORT VIEW ===================== */
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-gradient-to-r from-indigo-50 via-sky-50 to-teal-50 border border-indigo-200 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        {activeViva.performanceLevel && <PerformanceBadge level={activeViva.performanceLevel} />}
                        <StatusIndicator
                          label={activeViva.published ? 'Official Score Published' : 'AI Advisory Pending Faculty Review'}
                          tone={activeViva.published ? 'teal' : 'indigo'}
                        />
                      </div>
                      <p className="text-xl font-bold text-[var(--nexus-text)] tabular-nums">
                        {activeViva.published && activeViva.facultyFinalScore !== null
                          ? `Official Score: ${activeViva.facultyFinalScore} / ${activeViva.maxTotalScore}`
                          : `Advisory Score: ${activeViva.aiSuggestedTotalScore ?? 0} / ${activeViva.maxTotalScore}`}
                        {typeof activeViva.percentage === 'number' ? ` (${activeViva.percentage}%)` : ''}
                      </p>
                      {activeViva.facultyRemarks && activeViva.published && (
                        <p className="text-xs text-emerald-900 mt-1">
                          <strong>Faculty Remarks:</strong> {activeViva.facultyRemarks}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => downloadVivaReport(activeViva._id, activeViva.title, 'pdf', showToast)}
                      >
                        <Download className="w-3.5 h-3.5 text-rose-600" />
                        PDF Report
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => downloadVivaReport(activeViva._id, activeViva.title, 'csv', showToast)}
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                        CSV Report
                      </Button>
                    </div>
                  </div>

                  {activeViva.examinerClosing && (
                    <p className="text-xs text-indigo-950 bg-white/80 p-3 rounded-lg border border-indigo-100">
                      <strong>Examiner Closing:</strong> {activeViva.examinerClosing}
                    </p>
                  )}
                  {activeViva.aiSummary && (
                    <p className="text-xs text-[var(--nexus-text)]">
                      <strong>Overall Evaluation Summary:</strong> {activeViva.aiSummary}
                    </p>
                  )}
                </div>

                {/* 7-Criterion Averages */}
                {(activeViva.evaluationAverages || activeViva.rubricAverages) && (
                  <div className="p-4 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)]">
                    <EvaluationCriteriaBars
                      title="Your 7-Criterion Performance Profile"
                      evaluationBreakdown={activeViva.evaluationAverages}
                      rubricBreakdown={activeViva.rubricAverages}
                    />
                  </div>
                )}

                {/* Strengths / Weaknesses / Revision Topics */}
                <div className="grid md:grid-cols-3 gap-3">
                  <FeedbackPills title="Strengths" items={activeViva.overallStrengths} tone="success" />
                  <FeedbackPills title="Areas to Improve" items={activeViva.overallWeaknesses} tone="warning" />
                  <FeedbackPills title="Recommended Revision Topics" items={activeViva.recommendedTopics} tone="info" />
                </div>

                {/* Full Per-Turn Breakdown with Model Answers Revealed */}
                <div className="space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                    Detailed Question-by-Question Review
                  </h4>
                  {(activeViva.turns || []).map((t) => (
                    <div
                      key={t.questionNumber}
                      className="p-4 bg-white border border-[var(--nexus-border)] rounded-xl space-y-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-[var(--nexus-primary)]">Q{t.questionNumber}</span>
                          {t.topic && <StatusIndicator label={t.topic} tone="neutral" />}
                          {t.questionType && <StatusIndicator label={t.questionType} tone="indigo" />}
                          {t.bloomLevel && <StatusIndicator label={t.bloomLevel} tone="violet" />}
                          {t.difficulty && <StatusIndicator label={t.difficulty} tone={getDifficultyTone(t.difficulty)} />}
                        </div>
                        <span className="font-mono font-bold text-[var(--nexus-text)]">
                          {t.facultyTurnScoreOverride ?? t.aiSuggestedScore ?? 0}/{t.maxScore}
                        </span>
                      </div>
                      <p className="font-semibold text-sm text-[var(--nexus-text)]">{t.question}</p>
                      <p className="bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] p-2.5 rounded-lg text-[var(--nexus-text)]">
                        <strong>Your Answer:</strong> {t.studentAnswer || '(Unanswered)'}
                      </p>
                      {t.modelAnswer && (
                        <p className="bg-emerald-50/70 border border-emerald-200 p-2.5 rounded-lg text-emerald-950">
                          <strong>Model Answer / Reference Explanation:</strong> {t.modelAnswer}
                        </p>
                      )}
                      {t.aiFeedback && <p className="text-[#4F46E5] font-medium">{t.aiFeedback}</p>}
                      <EvaluationCriteriaBars
                        evaluationBreakdown={t.evaluationBreakdown}
                        rubricBreakdown={t.rubricBreakdown}
                      />
                      <div className="grid sm:grid-cols-2 gap-2">
                        <FeedbackPills title="Strengths" items={t.strengths} tone="success" />
                        <FeedbackPills title="Weaknesses" items={t.weaknesses} tone="warning" />
                        <FeedbackPills title="Missing Concepts" items={t.missingConcepts} tone="danger" />
                        <FeedbackPills title="Improvement Suggestions" items={t.suggestions} tone="info" />
                      </div>
                      {Array.isArray(t.citations) && t.citations.length > 0 && (
                        <p className="text-[11px] text-[var(--nexus-text-secondary)]">
                          Sources: {t.citations.map((c) => `${c.resourceTitle} (p.${c.pageNumber || 1})`).join(', ')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                This viva session is currently in state: {activeViva.status}.
              </div>
            )}
          </AISurface>
        </div>
        </div>
      </div>
    </StudentLayout>
  );
}
