import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Sparkles,
  Plus,
  Trash2,
  RefreshCw,
  CheckCircle2,
  FileDown,
  FileText,
  Edit3,
  Save,
  Rocket,
  AlertTriangle,
  BookOpen,
  Layers,
  X,
  ArrowUp,
  ArrowDown,
  Database,
  KeyRound,
  Columns,
  ShieldCheck,
  Settings2
} from 'lucide-react';
import { api, getErrorMessage } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { StatusIndicator } from './ui/index.jsx';
import { InstitutionalTemplateManager } from './InstitutionalTemplateManager.jsx';

const QUESTION_TYPE_OPTIONS = [
  { value: 'MCQ', label: 'Multiple Choice (MCQ)' },
  { value: 'SHORT_ANSWER', label: 'Short Answer' },
  { value: 'SHORT_ESSAY', label: 'Short Essay' },
  { value: 'LONG_ANSWER', label: 'Long Answer' },
  { value: 'DESCRIPTIVE', label: 'Descriptive' },
  { value: 'NUMERICAL', label: 'Numerical / Problem Solving' },
  { value: 'CASE_STUDY', label: 'Case Study' },
  { value: 'CODING', label: 'Programming Questions' },
  { value: 'MULTI_SELECT', label: 'Multi-Select' },
  { value: 'TRUE_FALSE', label: 'True / False' },
  { value: 'CUSTOM', label: 'Custom Template Type' }
];

const EXAM_TYPE_OPTIONS = [
  { value: 'INTERNAL_ASSESSMENT', label: 'Internal Assessment (IA / CIE)' },
  { value: 'SEE', label: 'Semester End Examination (SEE)' },
  { value: 'MODEL_EXAM', label: 'Model Examination' },
  { value: 'MIDTERM', label: 'Midterm Examination' },
  { value: 'FINAL', label: 'Final University Examination' },
  { value: 'QUIZ', label: 'Quiz / Objective Test' },
  { value: 'ASSIGNMENT', label: 'Graded Assignment' },
  { value: 'PRACTICE', label: 'Practice Paper' }
];

const BLOOM_OPTIONS = ['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE', 'MIXED'];
const DIFFICULTY_OPTIONS = ['EASY', 'MEDIUM', 'HARD', 'MIXED'];

const DEFAULT_SECTIONS = [
  {
    name: 'Section A — Multiple Choice Questions',
    questionType: 'MCQ',
    customTypeLabel: '',
    count: 5,
    marksPerQuestion: 1,
    difficulty: 'EASY',
    bloomLevel: 'REMEMBER',
    internalChoices: 0,
    subquestionsCount: 0,
    modules: [],
    sectionInstructions: 'Answer all multiple-choice questions. Each carries 1 mark.'
  },
  {
    name: 'Section B — Short Answer Questions',
    questionType: 'SHORT_ANSWER',
    customTypeLabel: '',
    count: 5,
    marksPerQuestion: 2,
    difficulty: 'MEDIUM',
    bloomLevel: 'UNDERSTAND',
    internalChoices: 0,
    subquestionsCount: 0,
    modules: [],
    sectionInstructions: 'Answer concisely with clear definitions and examples.'
  },
  {
    name: 'Section C — Short Essay / Problem Solving',
    questionType: 'SHORT_ESSAY',
    customTypeLabel: '',
    count: 3,
    marksPerQuestion: 5,
    difficulty: 'MEDIUM',
    bloomLevel: 'APPLY',
    internalChoices: 1,
    subquestionsCount: 0,
    modules: [],
    sectionInstructions: 'Where OR is specified, answer any ONE alternative.'
  },
  {
    name: 'Section D — Long Analytical Questions',
    questionType: 'LONG_ANSWER',
    customTypeLabel: '',
    count: 2,
    marksPerQuestion: 10,
    difficulty: 'HARD',
    bloomLevel: 'ANALYZE',
    internalChoices: 1,
    subquestionsCount: 2,
    modules: [],
    sectionInstructions: 'Attempt all questions. Subquestions (a) and (b) carry marks as indicated.'
  }
];

const SET_LABELS = {
  A: 'Set A — Balanced',
  B: 'Set B — Conceptual',
  C: 'Set C — Application',
  D: 'Set D — Analytical'
};

function isSafeLogoUrl(url = '') {
  const clean = String(url || '').trim();
  return /^https:\/\//i.test(clean) || /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(clean);
}

export function ExamAIQuestionPaperGenerator({ subjects = [], defaultSubjectId = '', onAttachExamDraft }) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isAdmin = user?.role === 'ADMIN';

  // Templates
  const [templates, setTemplates] = useState([]);
  const [templateId, setTemplateId] = useState('');
  const [showAdminTemplateModal, setShowAdminTemplateModal] = useState(false);

  // Subject & Syllabus
  const [subjectId, setSubjectId] = useState(defaultSubjectId || subjects[0]?._id || '');
  const [syllabus, setSyllabus] = useState(null);

  // Exam Details
  const [subjectCode, setSubjectCode] = useState('');
  const [semester, setSemester] = useState(5);
  const [academicYear, setAcademicYear] = useState('2025-2026');
  const [examDate, setExamDate] = useState('');
  const [title, setTitle] = useState('');
  const [examType, setExamType] = useState('SEE');
  const [durationMinutes, setDurationMinutes] = useState(180);
  const [enteredMaxMarks, setEnteredMaxMarks] = useState(50);
  const [paperSetCount, setPaperSetCount] = useState(2);
  const [useQuestionBank, setUseQuestionBank] = useState(true);
  const [allowOutsideSyllabus, setAllowOutsideSyllabus] = useState(false);
  const [customInstructions, setCustomInstructions] = useState('');

  // Syllabus Selection
  const [selectedModules, setSelectedModules] = useState([]);
  const [selectedTopics, setSelectedTopics] = useState([]);

  // Dynamic Question Structure
  const [sections, setSections] = useState(DEFAULT_SECTIONS);
  const [validationErrors, setValidationErrors] = useState([]);

  // Generated Output & Preview State
  const [generating, setGenerating] = useState(false);
  const [paperSetId, setPaperSetId] = useState('');
  const [variantPapers, setVariantPapers] = useState([]);
  const [activeVariantCode, setActiveVariantCode] = useState('A');
  const [previewTab, setPreviewTab] = useState('PAPER'); // 'PAPER' | 'ANSWER_KEY' | 'COMPARE'
  const [recentSets, setRecentSets] = useState([]);
  const [busyAction, setBusyAction] = useState('');
  const [includeAnswerKey, setIncludeAnswerKey] = useState(false);

  // Per-question editing, custom add, & Question Bank replacement
  const [editingIdx, setEditingIdx] = useState(null);
  const [editDraft, setEditDraft] = useState(null);
  const [showAddQuestionForm, setShowAddQuestionForm] = useState(false);
  const [newQuestionDraft, setNewQuestionDraft] = useState({
    sectionName: '',
    type: 'SHORT_ANSWER',
    prompt: '',
    marks: 5,
    difficulty: 'MEDIUM',
    bloomLevel: 'APPLY',
    module: '',
    topic: '',
    modelAnswer: '',
    rubric: ''
  });
  const [bankPickerTarget, setBankPickerTarget] = useState(null); // { paper, question }
  const [bankQuestions, setBankQuestions] = useState([]);
  const [bankLoading, setBankLoading] = useState(false);

  useEffect(() => {
    if (!subjectId && subjects.length > 0) {
      setSubjectId(defaultSubjectId || subjects[0]._id);
    }
  }, [subjects, defaultSubjectId, subjectId]);

  const loadTemplates = useCallback(async () => {
    try {
      const res = await api.get('/ai/question-papers/templates');
      const list = res.data.templates || [];
      setTemplates(list);
      setTemplateId((prev) => {
        if (prev && list.some((t) => t._id === prev)) return prev;
        const def = list.find((t) => t.isDefault) || list[0];
        return def?._id || '';
      });
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  }, [showToast]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  const activeTemplate = useMemo(
    () => templates.find((t) => t._id === templateId) || null,
    [templates, templateId]
  );

  useEffect(() => {
    if (activeTemplate) {
      if (activeTemplate.defaultAcademicYear) setAcademicYear(activeTemplate.defaultAcademicYear);
      if (activeTemplate.defaultInstructions && !customInstructions) {
        setCustomInstructions(activeTemplate.defaultInstructions);
      }
    }
  }, [activeTemplate, customInstructions]);

  const supportedTypeOptions = useMemo(() => {
    if (!activeTemplate?.supportedQuestionTypes?.length) return QUESTION_TYPE_OPTIONS;
    const allowed = new Set(activeTemplate.supportedQuestionTypes);
    return QUESTION_TYPE_OPTIONS.filter((opt) => allowed.has(opt.value));
  }, [activeTemplate]);

  const computedStructureMarks = useMemo(
    () =>
      Number(
        sections
          .reduce(
            (sum, s) => sum + Math.max(1, Number(s.count || 1)) * Math.max(0.5, Number(s.marksPerQuestion || 1)),
            0
          )
          .toFixed(2)
      ),
    [sections]
  );

  const totalAttemptableQuestions = useMemo(
    () => sections.reduce((sum, s) => sum + Math.max(1, Number(s.count || 1)), 0),
    [sections]
  );

  const totalPrintedQuestions = useMemo(
    () =>
      sections.reduce(
        (sum, s) =>
          sum +
          Math.max(1, Number(s.count || 1)) +
          Math.min(Math.max(1, Number(s.count || 1)), Math.max(0, Number(s.internalChoices || 0))),
        0
      ),
    [sections]
  );

  const marksMismatch = Math.abs(computedStructureMarks - Number(enteredMaxMarks || 0)) > 0.01;

  const loadSubjectAndSets = useCallback(
    async (sid) => {
      if (!sid) return;
      try {
        const [sylRes, papersRes] = await Promise.all([
          api.get(`/ai/questions/syllabus/${sid}`),
          api.get('/ai/question-papers', { params: { subjectId: sid } })
        ]);
        const syl = sylRes.data;
        setSyllabus(syl);
        setSubjectCode(syl.subject?.code || '');
        setSemester(Number(syl.subject?.semester || 1));
        setTitle((prev) => prev || `${syl.subject?.code || 'EXAM'} ${syl.subject?.name || 'Examination'}`);
        setSelectedModules((syl.modules || []).map((m) => m.title));
        setSelectedTopics([]);

        const allPapers = papersRes.data.papers || [];
        const setMap = new Map();
        for (const p of allPapers) {
          const key = p.paperSetId || `SINGLE-${p._id}`;
          if (!setMap.has(key)) setMap.set(key, []);
          setMap.get(key).push(p);
        }
        const grouped = Array.from(setMap.entries()).map(([setId, items]) => ({
          paperSetId: setId,
          title: items[0]?.title?.replace(/\s+—\s+(Paper|Set)\s+[A-D].*$/, '') || setId,
          createdAt: items[0]?.createdAt,
          papers: items.sort((a, b) => String(a.variantCode || 'A').localeCompare(String(b.variantCode || 'A')))
        }));
        setRecentSets(grouped.slice(0, 8));
      } catch (err) {
        showToast(getErrorMessage(err), 'error');
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (subjectId) loadSubjectAndSets(subjectId);
  }, [subjectId, loadSubjectAndSets]);

  const activePaper = useMemo(
    () =>
      variantPapers.find((p) => (p.variantCode || 'A') === activeVariantCode) ||
      variantPapers[0] ||
      null,
    [variantPapers, activeVariantCode]
  );

  const visibleTopics = useMemo(() => {
    if (!syllabus?.modules) return [];
    const mods =
      selectedModules.length > 0
        ? syllabus.modules.filter((m) => selectedModules.includes(m.title))
        : syllabus.modules;
    return Array.from(new Set(mods.flatMap((m) => m.topics || [])));
  }, [syllabus, selectedModules]);

  const updateSection = (idx, patch) => {
    setSections((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const addSection = () => {
    const letter = String.fromCharCode(65 + sections.length);
    setSections((prev) => [
      ...prev,
      {
        name: `Section ${letter} — Custom Question Group`,
        questionType: supportedTypeOptions[0]?.value || 'SHORT_ANSWER',
        customTypeLabel: '',
        count: 2,
        marksPerQuestion: 5,
        difficulty: 'MEDIUM',
        bloomLevel: 'APPLY',
        internalChoices: 0,
        subquestionsCount: 0,
        modules: [],
        sectionInstructions: ''
      }
    ]);
  };

  const removeSection = (idx) => {
    if (sections.length <= 1) return;
    setSections((prev) => prev.filter((_, i) => i !== idx));
  };

  const buildRequestPayload = () => ({
    subjectId,
    templateId: templateId || undefined,
    requireTemplate: true,
    subjectCode,
    semester: Number(semester),
    academicYear: academicYear.trim() || '2025-2026',
    examDate: examDate.trim(),
    title: title.trim() || `${subjectCode || 'SUB'} ${examType} Examination`,
    patternName: activeTemplate?.name || 'Institutional Fixed Template',
    examType,
    durationMinutes: Number(durationMinutes),
    totalMarks: Number(enteredMaxMarks),
    paperSetCount: Number(paperSetCount),
    selectedModules,
    topics: selectedTopics,
    allowOutsideSyllabus,
    useQuestionBank,
    instructions: customInstructions.trim() || activeTemplate?.defaultInstructions || undefined,
    sections: sections.map((s) => ({
      name: s.name.trim() || 'Section',
      questionType: s.questionType,
      customTypeLabel: s.questionType === 'CUSTOM' ? s.customTypeLabel.trim() : '',
      count: Number(s.count),
      marksPerQuestion: Number(s.marksPerQuestion),
      difficulty: s.difficulty || 'MIXED',
      bloomLevel: s.bloomLevel || 'APPLY',
      modules: Array.isArray(s.modules) ? s.modules : [],
      internalChoices: Number(s.internalChoices || 0),
      subquestionsCount: Number(s.subquestionsCount || 0),
      sectionInstructions: s.sectionInstructions?.trim() || ''
    }))
  });

  const handleGeneratePapers = async (e) => {
    e.preventDefault();
    setValidationErrors([]);

    if (!activeTemplate) {
      const msg =
        'No institutional fixed template is selected. Ask an Administrator to upload or configure a template first.';
      setValidationErrors([msg]);
      showToast(msg, 'error');
      return;
    }
    if (!subjectId) {
      setValidationErrors(['Select a subject before generating a question paper.']);
      return;
    }
    if (marksMismatch) {
      const msg = `Total marks mismatch: your configured sections total ${computedStructureMarks} attemptable marks (counting internal OR choices once), but Maximum Marks is set to ${enteredMaxMarks}. Correct either Maximum Marks or section counts before generating.`;
      setValidationErrors([msg]);
      showToast('Correct the marks mismatch before generating.', 'error');
      return;
    }

    const payload = buildRequestPayload();
    setGenerating(true);
    try {
      const res = await api.post('/ai/question-papers/generate-set', payload);
      setPaperSetId(res.data.paperSetId);
      setVariantPapers(res.data.papers || []);
      setActiveVariantCode(res.data.papers?.[0]?.variantCode || 'A');
      setPreviewTab('PAPER');
      setEditingIdx(null);
      showToast(
        `Generated ${res.data.papers?.length || paperSetCount} question paper set(s) strictly following "${activeTemplate.name}".`,
        'success'
      );
      loadSubjectAndSets(subjectId);
    } catch (err) {
      const details = err?.response?.data?.details;
      if (details?.errors?.length) {
        setValidationErrors(details.errors);
      } else {
        setValidationErrors([getErrorMessage(err)]);
      }
      showToast(getErrorMessage(err), 'error');
    } finally {
      setGenerating(false);
    }
  };

  const updatePaperInState = (updated) => {
    setVariantPapers((prev) => prev.map((p) => (p._id === updated._id ? updated : p)));
  };

  const handleRegenerateVariant = async (paper) => {
    setBusyAction(`regen-${paper._id}`);
    try {
      const res = await api.post(`/ai/question-papers/${paper._id}/regenerate`, {});
      updatePaperInState(res.data.paper);
      showToast(`Regenerated ${SET_LABELS[res.data.paper.variantCode] || res.data.paper.title}.`, 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyAction('');
    }
  };

  const handleRegenerateSingleQuestion = async (paper, question) => {
    setBusyAction(`regen-q-${question._id}`);
    try {
      const res = await api.post(`/ai/question-papers/${paper._id}/questions/${question._id}/regenerate`, {});
      updatePaperInState(res.data.paper);
      showToast(`Regenerated ${question.questionNumber || 'question'} with AI.`, 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyAction('');
    }
  };

  const openBankPicker = async (paper, question) => {
    setBankPickerTarget({ paper, question });
    setBankLoading(true);
    try {
      const res = await api.get('/questions', {
        params: { subjectId: paper.subjectId?._id || paper.subjectId, approvalStatus: 'APPROVED' }
      });
      setBankQuestions(res.data.questions || []);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
      setBankQuestions([]);
    } finally {
      setBankLoading(false);
    }
  };

  const handleReplaceFromBank = async (bankQ) => {
    if (!bankPickerTarget) return;
    const { paper, question } = bankPickerTarget;
    setBusyAction(`bank-${question._id}`);
    try {
      const res = await api.post(`/ai/question-papers/${paper._id}/questions/${question._id}/replace-from-bank`, {
        bankQuestionId: bankQ._id
      });
      updatePaperInState(res.data.paper);
      setBankPickerTarget(null);
      showToast(`Replaced ${question.questionNumber} with approved Question Bank item.`, 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyAction('');
    }
  };

  const persistQuestionsUpdate = async (paper, nextQuestions, successMsg) => {
    setBusyAction(`save-${paper._id}`);
    try {
      const res = await api.patch(`/ai/question-papers/${paper._id}`, { questions: nextQuestions });
      updatePaperInState(res.data.paper);
      setEditingIdx(null);
      setEditDraft(null);
      if (successMsg) showToast(successMsg, 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyAction('');
    }
  };

  const handleSaveQuestionEdit = async (paper) => {
    if (editingIdx === null || !editDraft) return;
    const nextQuestions = (paper.questions || []).map((q, idx) =>
      idx === editingIdx
        ? {
            ...q,
            prompt: editDraft.prompt,
            marks: Number(editDraft.marks) || q.marks,
            difficulty: editDraft.difficulty,
            bloomLevel: editDraft.bloomLevel,
            topic: editDraft.topic,
            module: editDraft.module,
            explanation: editDraft.explanation,
            modelAnswer: editDraft.modelAnswer,
            finalAnswer: editDraft.finalAnswer,
            rubric: editDraft.rubric,
            sourceType: 'FACULTY_EDITED'
          }
        : q
    );
    await persistQuestionsUpdate(paper, nextQuestions, 'Question updated and re-validated.');
  };

  const handleMoveQuestion = async (paper, idx, direction) => {
    const target = idx + direction;
    const list = [...(paper.questions || [])];
    if (target < 0 || target >= list.length) return;
    // Keep questions grouped inside same section when reordering
    if (list[idx].sectionName !== list[target].sectionName) {
      showToast('Reordering is restricted within the same template section.', 'error');
      return;
    }
    const [moved] = list.splice(idx, 1);
    list.splice(target, 0, moved);
    await persistQuestionsUpdate(paper, list, 'Question order updated.');
  };

  const handleRemoveQuestion = async (paper, idx) => {
    if ((paper.questions || []).length <= 1) {
      showToast('A question paper must retain at least one question.', 'error');
      return;
    }
    const list = (paper.questions || []).filter((_, i) => i !== idx);
    await persistQuestionsUpdate(paper, list, 'Question removed and marks recalculated.');
  };

  const handleAddCustomQuestion = async (paper) => {
    if (!newQuestionDraft.prompt.trim()) {
      showToast('Enter a question prompt first.', 'error');
      return;
    }
    const sectionName =
      newQuestionDraft.sectionName || paper.questions?.[0]?.sectionName || sections[0]?.name || 'Section A';
    const nextQuestions = [
      ...(paper.questions || []),
      {
        sectionName,
        type: newQuestionDraft.type,
        prompt: newQuestionDraft.prompt.trim(),
        marks: Number(newQuestionDraft.marks) || 5,
        difficulty: newQuestionDraft.difficulty,
        bloomLevel: newQuestionDraft.bloomLevel,
        module: newQuestionDraft.module || selectedModules[0] || '',
        topic: newQuestionDraft.topic || '',
        modelAnswer: newQuestionDraft.modelAnswer.trim(),
        explanation: newQuestionDraft.modelAnswer.trim(),
        rubric: newQuestionDraft.rubric.trim(),
        sourceType: 'FACULTY_EDITED'
      }
    ];
    await persistQuestionsUpdate(paper, nextQuestions, 'Custom question added to paper.');
    setShowAddQuestionForm(false);
    setNewQuestionDraft((p) => ({ ...p, prompt: '', modelAnswer: '', rubric: '' }));
  };

  const handleSaveDraftMetadata = async (paper) => {
    setBusyAction(`draft-${paper._id}`);
    try {
      const res = await api.patch(`/ai/question-papers/${paper._id}`, {
        status: 'DRAFT',
        title: paper.title,
        instructions: paper.instructions
      });
      updatePaperInState(res.data.paper);
      showToast('Paper saved as draft.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyAction('');
    }
  };

  const handleApprovePaper = async (paper) => {
    setBusyAction(`approve-${paper._id}`);
    try {
      const res = await api.post(`/ai/question-papers/${paper._id}/approve`, {
        saveToQuestionBank: true,
        createExamDraft: false,
        reviewNotes: 'Approved by faculty after institutional template & answer key review.'
      });
      updatePaperInState(res.data.paper);
      showToast(`${paper.title} approved and ready for exam publishing or export.`, 'success');
      loadSubjectAndSets(subjectId);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyAction('');
    }
  };

  const handleAttachToExam = async (paper) => {
    if (paper.status !== 'APPROVED') {
      showToast('Approve this question paper first before attaching it to an examination.', 'error');
      return;
    }
    setBusyAction(`attach-${paper._id}`);
    try {
      const res = await api.post(`/ai/question-papers/${paper._id}/attach-exam`, {});
      const { paper: updated, exam } = res.data;
      updatePaperInState(updated);
      showToast(`Approved paper attached to Examination Draft "${exam?.title || updated.title}".`, 'success');
      if (onAttachExamDraft) onAttachExamDraft({ paper: updated, exam });
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyAction('');
    }
  };

  const handleExport = async (paper, format, { answerKeyOnly = false } = {}) => {
    setBusyAction(`export-${format}-${answerKeyOnly ? 'ak' : 'qp'}-${paper._id}`);
    try {
      const res = await api.get(`/ai/question-papers/${paper._id}/export/${format}`, {
        params: {
          includeAnswerKey: answerKeyOnly ? 'true' : includeAnswerKey ? 'true' : 'false',
          answerKeyOnly: answerKeyOnly ? 'true' : 'false'
        },
        responseType: 'blob'
      });
      const blob = new Blob([res.data], {
        type:
          format === 'pdf'
            ? 'application/pdf'
            : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const slug = (paper.title || 'question-paper').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48);
      a.download = `${slug}${answerKeyOnly ? '-answer-key' : includeAnswerKey ? '-with-key' : ''}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      showToast(`Exported ${format.toUpperCase()} cleanly.`, 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyAction('');
    }
  };

  const groupedActiveSections = useMemo(() => {
    if (!activePaper?.questions) return [];
    const order = [];
    const map = new Map();
    activePaper.questions.forEach((q, idx) => {
      const sec = q.sectionName || 'Section A';
      if (!map.has(sec)) {
        map.set(sec, []);
        order.push(sec);
      }
      map.get(sec).push({ q, idx });
    });
    return order.map((secName) => ({
      sectionName: secName,
      sectionInstructions: map.get(secName).find((e) => e.q.sectionInstructions)?.q.sectionInstructions || '',
      items: map.get(secName)
    }));
  }, [activePaper]);

  const activeTemplateDisplay = activePaper?.templateSnapshot || activeTemplate;

  return (
    <div className="space-y-6">
      {/* Admin Inline Template Manager Modal */}
      {showAdminTemplateModal && isAdmin && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[88vh] overflow-y-auto bg-[var(--nexus-surface)] rounded-2xl border border-[var(--nexus-border)] p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[var(--nexus-text)]">Manage Institutional Fixed Templates</h3>
              <button
                type="button"
                onClick={() => setShowAdminTemplateModal(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--nexus-surface-2)] text-[var(--nexus-text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <InstitutionalTemplateManager
              onTemplatesChanged={(list) => {
                setTemplates(list);
                if (list.length > 0 && !templateId) {
                  setTemplateId((list.find((t) => t.isDefault) || list[0])._id);
                }
              }}
            />
          </div>
        </div>
      )}

      {/* Question Bank Picker Modal */}
      {bankPickerTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[82vh] flex flex-col bg-[var(--nexus-surface)] rounded-2xl border border-[var(--nexus-border)] p-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--nexus-border)]">
              <div>
                <h3 className="text-sm font-bold text-[var(--nexus-text)]">
                  Replace {bankPickerTarget.question.questionNumber} from Approved Question Bank
                </h3>
                <p className="text-xs text-[var(--nexus-text-secondary)]">
                  Only faculty-approved questions belonging to this subject are eligible.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBankPickerTarget(null)}
                className="p-1.5 rounded-lg hover:bg-[var(--nexus-surface-2)] text-[var(--nexus-text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto py-3 space-y-2.5 flex-1">
              {bankLoading ? (
                <p className="text-xs text-[var(--nexus-text-secondary)]">Loading approved Question Bank items...</p>
              ) : bankQuestions.length === 0 ? (
                <p className="text-xs text-[var(--nexus-text-secondary)]">
                  No approved questions found in the Question Bank for this subject.
                </p>
              ) : (
                bankQuestions.map((bq) => (
                  <div
                    key={bq._id}
                    className="p-3 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface-2)] flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[var(--nexus-text-secondary)] mb-1">
                        <span className="px-1.5 py-0.5 rounded bg-[var(--nexus-primary-soft)] text-[var(--nexus-primary)]">
                          {bq.type}
                        </span>
                        <span>{bq.difficulty}</span>
                        <span>·</span>
                        <span>{bq.bloomLevel}</span>
                        {bq.unitTitle && (
                          <>
                            <span>·</span>
                            <span>{bq.unitTitle}</span>
                          </>
                        )}
                      </div>
                      <p className="text-xs font-medium text-[var(--nexus-text)]">{bq.prompt}</p>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => handleReplaceFromBank(bq)}
                      className="shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--nexus-primary)] text-white hover:opacity-90"
                    >
                      Use Question
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Configuration Panel */}
      <form
        onSubmit={handleGeneratePapers}
        className="bg-[var(--nexus-card)] border border-[var(--nexus-primary-border)] rounded-2xl overflow-hidden shadow-[var(--nexus-shadow-xs)]"
      >
        <div className="h-1 w-full nexus-ai-bar-paper" />
        <div className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--nexus-border)] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#3B82F6] to-[#8B5CF6] text-white flex items-center justify-center shadow-[var(--nexus-shadow-xs)]">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-[var(--nexus-text)]">
                Dynamic Institutional AI Question Paper Generator
              </h2>
              <p className="text-xs text-[var(--nexus-text-secondary)]">
                Select a fixed institutional template, configure dynamic question types, marks, syllabus &amp; sets (1–4), and generate validated papers with separate Answer Keys.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowAdminTemplateModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[var(--nexus-border)] text-xs font-semibold text-[var(--nexus-text)] hover:bg-[var(--nexus-surface-2)]"
              >
                <Settings2 className="w-3.5 h-3.5" /> Manage Templates
              </button>
            )}
            <div
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold font-mono ${
                marksMismatch
                  ? 'bg-rose-50 border-rose-300 text-rose-700 dark:bg-rose-950/30 dark:border-rose-800 dark:text-rose-300'
                  : 'bg-[var(--nexus-primary-soft)] border-[var(--nexus-primary)]/20 text-[var(--nexus-primary)]'
              }`}
            >
              Structure: {computedStructureMarks} / Max: {enteredMaxMarks} Marks · {totalAttemptableQuestions} Attemptable
              {totalPrintedQuestions > totalAttemptableQuestions ? ` (${totalPrintedQuestions} Printed w/ OR)` : ''}
            </div>
          </div>
        </div>

        {/* Fixed Institutional Template Selection */}
        <div className="p-4 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface-2)]/60 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-bold text-[var(--nexus-text)] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[var(--nexus-primary)]" />
              Fixed Institutional Question Paper Template *
            </label>
            {activeTemplate && (
              <span className="text-[11px] font-mono text-[var(--nexus-text-secondary)]">
                Code: {activeTemplate.code} · Numbering: {activeTemplate.numberingStyle} · Choice:{' '}
                {activeTemplate.internalChoiceLabel}
              </span>
            )}
          </div>

          {templates.length === 0 ? (
            <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  No fixed institutional template has been configured or uploaded yet. An Administrator must upload or
                  configure an official template before papers can be generated (NSAFEE will not invent an unauthorized
                  template).
                </span>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setShowAdminTemplateModal(true)}
                  className="px-3 py-1.5 rounded-lg bg-amber-700 text-white font-semibold hover:bg-amber-800"
                >
                  Configure / Upload Template
                </button>
              )}
            </div>
          ) : (
            <div className="grid md:grid-cols-12 gap-3 items-center">
              <div className="md:col-span-5">
                <select
                  value={templateId}
                  onChange={(e) => setTemplateId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
                >
                  {templates.map((t) => (
                    <option key={t._id} value={t._id}>
                      {t.name} ({t.code}){t.isDefault ? ' — Default' : ''}
                    </option>
                  ))}
                </select>
              </div>
              {activeTemplate && (
                <div className="md:col-span-7 text-xs text-[var(--nexus-text-secondary)]">
                  <strong className="text-[var(--nexus-text)]">{activeTemplate.institutionName}</strong>
                  {activeTemplate.departmentName ? ` · ${activeTemplate.departmentName}` : ''}
                  <div className="text-[11px] text-[var(--nexus-text-muted)] mt-0.5">
                    Footer: {activeTemplate.footerText}
                    {activeTemplate.showPageNumbers ? ' · Auto Page Numbers' : ''}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Basic Examination Details */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
          <div>
            <label className="block text-xs font-semibold text-[var(--nexus-text-secondary)] mb-1">Subject *</label>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
            >
              {subjects.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--nexus-text-secondary)] mb-1">Subject Code</label>
            <input
              value={subjectCode}
              onChange={(e) => setSubjectCode(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--nexus-text-secondary)] mb-1">
              Semester &amp; Academic Year
            </label>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={1}
                max={16}
                placeholder="Sem"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
                className="w-full px-2.5 py-2 text-sm rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
              />
              <input
                placeholder="2025-2026"
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                className="w-full px-2.5 py-2 text-sm rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--nexus-text-secondary)] mb-1">Exam Type</label>
            <select
              value={examType}
              onChange={(e) => setExamType(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
            >
              {EXAM_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
          <div className="md:col-span-4">
            <label className="block text-xs font-semibold text-[var(--nexus-text-secondary)] mb-1">
              Examination Title
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Semester End Examination — Algorithms"
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-[var(--nexus-text-secondary)] mb-1">Exam Date</label>
            <input
              type="date"
              value={examDate}
              onChange={(e) => setExamDate(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-[var(--nexus-text-secondary)] mb-1">
              Duration (mins)
            </label>
            <input
              type="number"
              min={15}
              max={360}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-[var(--nexus-text-secondary)] mb-1">
              Maximum Marks *
            </label>
            <div className="flex gap-1">
              <input
                type="number"
                min={1}
                max={1000}
                step="0.5"
                value={enteredMaxMarks}
                onChange={(e) => setEnteredMaxMarks(Number(e.target.value))}
                className={`w-full px-3 py-2 text-sm rounded-xl border bg-[var(--nexus-surface)] text-[var(--nexus-text)] ${
                  marksMismatch ? 'border-rose-400 ring-1 ring-rose-300' : 'border-[var(--nexus-border)]'
                }`}
              />
              {marksMismatch && (
                <button
                  type="button"
                  title={`Sync Maximum Marks to ${computedStructureMarks}`}
                  onClick={() => setEnteredMaxMarks(computedStructureMarks)}
                  className="px-2 rounded-xl text-[11px] font-bold bg-rose-100 text-rose-700 hover:bg-rose-200 whitespace-nowrap"
                >
                  ={computedStructureMarks}
                </button>
              )}
            </div>
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-[var(--nexus-text-secondary)] mb-1">Paper Sets</label>
            <select
              value={paperSetCount}
              onChange={(e) => setPaperSetCount(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
            >
              <option value={1}>1 Set (Set A)</option>
              <option value={2}>2 Sets (A, B)</option>
              <option value={3}>3 Sets (A, B, C)</option>
              <option value={4}>4 Sets (A, B, C, D)</option>
            </select>
          </div>
        </div>

        {/* Syllabus Modules & Topics */}
        <div className="p-4 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface-2)]/60 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[var(--nexus-text)]">
              <BookOpen className="w-4 h-4 text-[var(--nexus-primary)]" />
              Syllabus Modules &amp; Topics ({syllabus?.modules?.length || 0} modules loaded from MongoDB)
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="flex items-center gap-1.5 cursor-pointer text-[var(--nexus-text)]">
                <input
                  type="checkbox"
                  checked={useQuestionBank}
                  onChange={(e) => setUseQuestionBank(e.target.checked)}
                />
                Mix Approved Question Bank Items
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer text-[var(--nexus-text-secondary)]">
                <input
                  type="checkbox"
                  checked={allowOutsideSyllabus}
                  onChange={(e) => setAllowOutsideSyllabus(e.target.checked)}
                />
                Allow Outside Syllabus
              </label>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {(syllabus?.modules || []).map((mod) => {
              const active = selectedModules.includes(mod.title);
              return (
                <button
                  key={mod.title}
                  type="button"
                  onClick={() =>
                    setSelectedModules((prev) =>
                      prev.includes(mod.title) ? prev.filter((m) => m !== mod.title) : [...prev, mod.title]
                    )
                  }
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                    active
                      ? 'bg-[var(--nexus-primary)] text-white border-[var(--nexus-primary)]'
                      : 'bg-[var(--nexus-surface)] text-[var(--nexus-text-secondary)] border-[var(--nexus-border)]'
                  }`}
                >
                  M{mod.unitNumber}: {mod.title}
                </button>
              );
            })}
          </div>

          {visibleTopics.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {visibleTopics.map((topic) => {
                const active = selectedTopics.includes(topic);
                return (
                  <button
                    key={topic}
                    type="button"
                    onClick={() =>
                      setSelectedTopics((prev) =>
                        prev.includes(topic) ? prev.filter((t) => t !== topic) : [...prev, topic]
                      )
                    }
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium border ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-[var(--nexus-surface)] text-[var(--nexus-text-secondary)] border-[var(--nexus-border)]'
                    }`}
                  >
                    {topic}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Dynamic Question Structure Builder */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                Dynamic Question Structure Configuration
              </h3>
              <p className="text-[11px] text-[var(--nexus-text-muted)]">
                Add any combination of question types, counts, marks, difficulty, Bloom levels, internal OR choices, and subquestions 1(a)/1(b).
              </p>
            </div>
            <button
              type="button"
              onClick={addSection}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[var(--nexus-primary)]/40 text-[var(--nexus-primary)] hover:bg-[var(--nexus-primary-soft)]"
            >
              <Plus className="w-3.5 h-3.5" /> Add Question Type Row
            </button>
          </div>

          <div className="space-y-3">
            {sections.map((sec, idx) => {
              const secMarks = Number(
                (Math.max(1, Number(sec.count || 1)) * Math.max(0.5, Number(sec.marksPerQuestion || 1))).toFixed(2)
              );
              return (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface-2)]/40 space-y-2.5"
                >
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                    <div className="md:col-span-3">
                      <label className="block text-[11px] font-semibold text-[var(--nexus-text-secondary)] mb-1">
                        Section Title
                      </label>
                      <input
                        value={sec.name}
                        onChange={(e) => updateSection(idx, { name: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-semibold text-[var(--nexus-text-secondary)] mb-1">
                        Question Type
                      </label>
                      <select
                        value={sec.questionType}
                        onChange={(e) => updateSection(idx, { questionType: e.target.value })}
                        className="w-full px-2 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
                      >
                        {supportedTypeOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-1">
                      <label className="block text-[11px] font-semibold text-[var(--nexus-text-secondary)] mb-1">
                        Count
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        value={sec.count}
                        onChange={(e) => updateSection(idx, { count: Number(e.target.value) })}
                        className="w-full px-2 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
                      />
                    </div>

                    <div className="md:col-span-1">
                      <label className="block text-[11px] font-semibold text-[var(--nexus-text-secondary)] mb-1">
                        Marks Ea.
                      </label>
                      <input
                        type="number"
                        min={0.5}
                        max={200}
                        step="0.5"
                        value={sec.marksPerQuestion}
                        onChange={(e) => updateSection(idx, { marksPerQuestion: Number(e.target.value) })}
                        className="w-full px-2 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
                      />
                    </div>

                    <div className="md:col-span-1">
                      <label className="block text-[11px] font-semibold text-[var(--nexus-text-secondary)] mb-1">
                        OR Pairs
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={sec.count}
                        value={sec.internalChoices}
                        onChange={(e) => updateSection(idx, { internalChoices: Number(e.target.value) })}
                        className="w-full px-2 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
                      />
                    </div>

                    <div className="md:col-span-1">
                      <label className="block text-[11px] font-semibold text-[var(--nexus-text-secondary)] mb-1">
                        Sub-Qs
                      </label>
                      <select
                        value={sec.subquestionsCount || 0}
                        onChange={(e) => updateSection(idx, { subquestionsCount: Number(e.target.value) })}
                        className="w-full px-1.5 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
                      >
                        <option value={0}>None</option>
                        <option value={2}>2 (a,b)</option>
                        <option value={3}>3 (a,b,c)</option>
                      </select>
                    </div>

                    <div className="md:col-span-1">
                      <label className="block text-[11px] font-semibold text-[var(--nexus-text-secondary)] mb-1">
                        Difficulty
                      </label>
                      <select
                        value={sec.difficulty || 'MIXED'}
                        onChange={(e) => updateSection(idx, { difficulty: e.target.value })}
                        className="w-full px-1.5 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
                      >
                        {DIFFICULTY_OPTIONS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-1">
                      <label className="block text-[11px] font-semibold text-[var(--nexus-text-secondary)] mb-1">
                        Bloom
                      </label>
                      <select
                        value={sec.bloomLevel || 'APPLY'}
                        onChange={(e) => updateSection(idx, { bloomLevel: e.target.value })}
                        className="w-full px-1.5 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
                      >
                        {BLOOM_OPTIONS.map((b) => (
                          <option key={b} value={b}>
                            {b}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-1 flex items-center justify-between gap-1">
                      <span className="text-xs font-mono font-bold text-[var(--nexus-primary)]">{secMarks}M</span>
                      <button
                        type="button"
                        onClick={() => removeSection(idx)}
                        disabled={sections.length <= 1}
                        className="p-1.5 rounded-lg text-[var(--nexus-text-muted)] hover:text-rose-600 disabled:opacity-30"
                        title="Remove row"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                    {sec.questionType === 'CUSTOM' && (
                      <div className="md:col-span-4">
                        <input
                          placeholder="Custom question type name (e.g. Algorithm Trace)"
                          value={sec.customTypeLabel || ''}
                          onChange={(e) => updateSection(idx, { customTypeLabel: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[var(--nexus-primary)]/40 bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
                        />
                      </div>
                    )}
                    <div className={sec.questionType === 'CUSTOM' ? 'md:col-span-8' : 'md:col-span-12'}>
                      <input
                        placeholder="Optional section-wise instructions (e.g. Answer any ONE from OR pairs; show all steps)"
                        value={sec.sectionInstructions || ''}
                        onChange={(e) => updateSection(idx, { sectionInstructions: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Validation Banner */}
        {(marksMismatch || validationErrors.length > 0) && (
          <div className="p-3.5 rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/30 dark:border-rose-800 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" /> Configuration Validation Required Before Generation
              </span>
              {marksMismatch && (
                <button
                  type="button"
                  onClick={() => setEnteredMaxMarks(computedStructureMarks)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-600 text-white hover:bg-rose-700"
                >
                  Set Maximum Marks to {computedStructureMarks}
                </button>
              )}
            </div>
            {marksMismatch && (
              <p className="text-xs text-rose-700 dark:text-rose-300">
                Configured question structure adds up to <strong>{computedStructureMarks} attemptable marks</strong>{' '}
                (counting OR choices once), but Maximum Marks is <strong>{enteredMaxMarks}</strong>.
              </p>
            )}
            {validationErrors.map((errMsg, i) => (
              <p key={i} className="text-xs text-rose-700 dark:text-rose-300">
                • {errMsg}
              </p>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--nexus-border)]">
          <p className="text-xs text-[var(--nexus-text-secondary)]">
            Deterministic backend engine enforces exact question counts, marks, numbering, internal choices, and fixed template layout. Generated papers remain drafts until approved.
          </p>
          <button
            type="submit"
            disabled={generating || templates.length === 0 || marksMismatch}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-gradient-to-r from-[#3B82F6] to-[#8B5CF6] text-white hover:opacity-95 disabled:opacity-50 shadow-[var(--nexus-shadow-xs)] cursor-pointer"
          >
            <Sparkles className={`w-4 h-4 ${generating ? 'animate-spin' : ''}`} />
            {generating
              ? `Generating ${paperSetCount} Paper Set(s)...`
              : `Generate ${paperSetCount} Question Paper Set${paperSetCount > 1 ? 's' : ''}`}
          </button>
        </div>
        </div>
      </form>

      {/* Recent Generated Paper Sets */}
      {recentSets.length > 0 && (
        <div className="bg-[var(--nexus-surface)] border border-[var(--nexus-border)] rounded-2xl p-4 shadow-xs">
          <div className="flex items-center gap-2 text-xs font-bold text-[var(--nexus-text-secondary)] uppercase tracking-wider mb-2.5">
            <Layers className="w-3.5 h-3.5" /> Recent Paper Sets ({recentSets.length})
          </div>
          <div className="flex flex-wrap gap-2">
            {recentSets.map((setObj) => (
              <button
                key={setObj.paperSetId}
                type="button"
                onClick={() => {
                  setPaperSetId(setObj.paperSetId);
                  setVariantPapers(setObj.papers);
                  setActiveVariantCode(setObj.papers[0]?.variantCode || 'A');
                  setPreviewTab('PAPER');
                  setEditingIdx(null);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                  paperSetId === setObj.paperSetId
                    ? 'bg-[var(--nexus-primary)] text-white border-[var(--nexus-primary)]'
                    : 'bg-[var(--nexus-surface-2)] text-[var(--nexus-text)] border-[var(--nexus-border)] hover:border-[var(--nexus-primary)]/50'
                }`}
              >
                {setObj.title} ({setObj.papers.length} set{setObj.papers.length > 1 ? 's' : ''})
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Preview, Comparison, Answer Key & Approval Workspace */}
      {variantPapers.length > 0 && activePaper && (
        <div className="bg-[var(--nexus-surface)] border border-[var(--nexus-border)] rounded-2xl p-6 shadow-xs space-y-5">
          {/* Set Tabs + View Mode Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--nexus-border)] pb-3">
            <div className="flex flex-wrap gap-2">
              {variantPapers.map((vp) => {
                const code = vp.variantCode || 'A';
                const active = code === activeVariantCode && previewTab !== 'COMPARE';
                return (
                  <button
                    key={vp._id}
                    type="button"
                    onClick={() => {
                      setActiveVariantCode(code);
                      if (previewTab === 'COMPARE') setPreviewTab('PAPER');
                      setEditingIdx(null);
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition flex items-center gap-2 ${
                      active
                        ? 'bg-[var(--nexus-primary)] text-white border-[var(--nexus-primary)]'
                        : 'bg-[var(--nexus-surface-2)] text-[var(--nexus-text)] border-[var(--nexus-border)] hover:border-[var(--nexus-primary)]/40'
                    }`}
                  >
                    <span>{SET_LABELS[code] || `Set ${code}`}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] ${
                        vp.status === 'APPROVED'
                          ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {vp.status}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[var(--nexus-surface-2)] border border-[var(--nexus-border)]">
              <button
                type="button"
                onClick={() => setPreviewTab('PAPER')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
                  previewTab === 'PAPER'
                    ? 'bg-[var(--nexus-surface)] text-[var(--nexus-text)] shadow-xs'
                    : 'text-[var(--nexus-text-secondary)]'
                }`}
              >
                <FileText className="w-3.5 h-3.5" /> Paper Preview
              </button>
              <button
                type="button"
                onClick={() => setPreviewTab('ANSWER_KEY')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
                  previewTab === 'ANSWER_KEY'
                    ? 'bg-[var(--nexus-surface)] text-[var(--nexus-text)] shadow-xs'
                    : 'text-[var(--nexus-text-secondary)]'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" /> Answer Key
              </button>
              {variantPapers.length > 1 && (
                <button
                  type="button"
                  onClick={() => setPreviewTab('COMPARE')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
                    previewTab === 'COMPARE'
                      ? 'bg-[var(--nexus-surface)] text-[var(--nexus-text)] shadow-xs'
                      : 'text-[var(--nexus-text-secondary)]'
                  }`}
                >
                  <Columns className="w-3.5 h-3.5" /> Compare Sets
                </button>
              )}
            </div>
          </div>

          {/* Side-by-Side Set Comparison View */}
          {previewTab === 'COMPARE' && (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full text-xs border border-[var(--nexus-border)] rounded-xl overflow-hidden">
                  <thead className="bg-[var(--nexus-surface-2)] text-[var(--nexus-text-secondary)]">
                    <tr>
                      <th className="p-2.5 text-left">Paper Set</th>
                      <th className="p-2.5 text-right">Attemptable Marks</th>
                      <th className="p-2.5 text-right">Printed Qs</th>
                      <th className="p-2.5 text-right">Bank / AI</th>
                      <th className="p-2.5 text-right">Syllabus Coverage</th>
                      <th className="p-2.5 text-right">Cross-Set Overlap</th>
                      <th className="p-2.5 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--nexus-border)]">
                    {variantPapers.map((vp) => (
                      <tr key={vp._id} className="hover:bg-[var(--nexus-surface-2)]/40">
                        <td className="p-2.5 font-bold text-[var(--nexus-text)]">
                          {SET_LABELS[vp.variantCode] || vp.title}
                        </td>
                        <td className="p-2.5 text-right font-mono font-semibold">{vp.totalMarks}</td>
                        <td className="p-2.5 text-right font-mono">{vp.questions?.length || 0}</td>
                        <td className="p-2.5 text-right font-mono">
                          {vp.validationReport?.bankReusedCount ?? 0} / {vp.validationReport?.aiGeneratedCount ?? (vp.questions?.length || 0)}
                        </td>
                        <td className="p-2.5 text-right font-mono">
                          {vp.validationReport?.syllabusCoveragePercent ?? 100}%
                        </td>
                        <td className="p-2.5 text-right font-mono">
                          {vp.validationReport?.crossVariantDuplicateCount ?? 0}
                        </td>
                        <td className="p-2.5 text-center">
                          <StatusIndicator
                            label={vp.status}
                            tone={vp.status === 'APPROVED' ? 'success' : 'warning'}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                {variantPapers.map((vp) => (
                  <div
                    key={vp._id}
                    className="p-4 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-surface-2)]/40 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[var(--nexus-text)]">
                        {SET_LABELS[vp.variantCode] || vp.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveVariantCode(vp.variantCode || 'A');
                          setPreviewTab('PAPER');
                        }}
                        className="text-[11px] font-semibold text-[var(--nexus-primary)] hover:underline"
                      >
                        Open Full Preview
                      </button>
                    </div>
                    <ol className="space-y-1.5 text-xs text-[var(--nexus-text-secondary)]">
                      {(vp.questions || []).slice(0, 6).map((q, qIdx) => (
                        <li key={q._id || qIdx} className="truncate">
                          <strong className="text-[var(--nexus-text)]">{q.questionNumber}.</strong> {q.prompt}{' '}
                          <span className="font-mono text-[10px]">[{q.marks}M]</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action Bar for Active Paper */}
          {previewTab !== 'COMPARE' && (
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-[var(--nexus-surface-2)] border border-[var(--nexus-border)]">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <StatusIndicator
                  label={activePaper.status}
                  tone={activePaper.status === 'APPROVED' ? 'success' : 'warning'}
                />
                <span className="font-mono text-[var(--nexus-text-secondary)]">
                  Marks: <strong>{activePaper.validationReport?.computedTotalMarks ?? activePaper.totalMarks}</strong> /{' '}
                  {activePaper.validationReport?.targetTotalMarks ?? activePaper.totalMarks}
                </span>
                <span className="text-[var(--nexus-text-secondary)]">
                  · Coverage: <strong>{activePaper.validationReport?.syllabusCoveragePercent ?? 100}%</strong>
                </span>
                <span className="text-[var(--nexus-text-secondary)]">
                  · Bank/AI:{' '}
                  <strong>
                    {activePaper.validationReport?.bankReusedCount ?? 0}/
                    {activePaper.validationReport?.aiGeneratedCount ?? (activePaper.questions?.length || 0)}
                  </strong>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs text-[var(--nexus-text-secondary)] mr-1">
                  <input
                    type="checkbox"
                    checked={includeAnswerKey}
                    onChange={(e) => setIncludeAnswerKey(e.target.checked)}
                  />
                  Include Key
                </label>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => handleSaveDraftMetadata(activePaper)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)] hover:bg-[var(--nexus-surface-2)]"
                >
                  <Save className="w-3.5 h-3.5" /> Save Draft
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => handleRegenerateVariant(activePaper)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)] hover:bg-[var(--nexus-surface-2)]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyAction === `regen-${activePaper._id}` ? 'animate-spin' : ''}`} />
                  Regen Set
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => handleExport(activePaper, 'pdf')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)] hover:bg-[var(--nexus-surface-2)]"
                >
                  <FileDown className="w-3.5 h-3.5" /> PDF
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => handleExport(activePaper, 'docx')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)] hover:bg-[var(--nexus-surface-2)]"
                >
                  <FileText className="w-3.5 h-3.5" /> DOCX
                </button>
                {activePaper.status !== 'APPROVED' ? (
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleApprovePaper(activePaper)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Approve Paper
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleAttachToExam(activePaper)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--nexus-primary)] text-white hover:opacity-95"
                  >
                    <Rocket className="w-3.5 h-3.5" /> Attach Approved Paper to Exam
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Validation Warnings */}
          {previewTab !== 'COMPARE' && (activePaper.validationReport?.warnings || []).length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-1">
              <div className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" /> Backend Validation Notes
              </div>
              {activePaper.validationReport.warnings.map((w, i) => (
                <p key={i} className="text-xs text-amber-700 dark:text-amber-300">
                  • {w}
                </p>
              ))}
            </div>
          )}

          {/* Institutional Fixed Template Paper Preview */}
          {previewTab === 'PAPER' && (
            <div className="border-2 border-slate-300 dark:border-slate-700 rounded-xl p-6 bg-white dark:bg-slate-950 space-y-5">
              {/* Institutional Header */}
              <div className="text-center border-b-2 border-slate-800 dark:border-slate-300 pb-4 space-y-1">
                {isSafeLogoUrl(activeTemplateDisplay?.institutionLogoUrl) && (
                  <img
                    src={activeTemplateDisplay.institutionLogoUrl}
                    alt="Institution Logo"
                    className="h-12 mx-auto mb-1.5 object-contain"
                  />
                )}
                <div className="text-base font-extrabold tracking-wide uppercase text-slate-900 dark:text-white">
                  {activeTemplateDisplay?.institutionName || 'NSAFEE UNIVERSITY EXAMINATION BOARD'}
                </div>
                {activeTemplateDisplay?.departmentName && (
                  <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {activeTemplateDisplay.departmentName}
                  </div>
                )}
                <div className="text-sm font-bold text-slate-800 dark:text-slate-100">{activePaper.title}</div>
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  Course Code: <strong>{activePaper.subjectCode || activePaper.subjectId?.code}</strong> · Subject:{' '}
                  <strong>{activePaper.subjectId?.name}</strong> · Semester: <strong>{activePaper.semester}</strong> ·
                  AY: <strong>{activePaper.academicYear || '2025-2026'}</strong>
                </div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Exam Type: {activePaper.examType}
                  {activePaper.examDate ? ` · Date: ${activePaper.examDate}` : ''} · Duration:{' '}
                  {activePaper.durationMinutes} Minutes · Maximum Marks: {activePaper.totalMarks}
                </div>
              </div>

              {/* Instructions */}
              <div className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800 whitespace-pre-line">
                <strong>INSTRUCTIONS TO CANDIDATES:</strong>
                {'\n'}
                {activePaper.instructions}
              </div>

              {/* Sections & Questions */}
              <div className="space-y-5">
                {groupedActiveSections.map((sec) => (
                  <div key={sec.sectionName} className="space-y-3">
                    <div className="px-3.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold uppercase tracking-wide text-slate-900 dark:text-white">
                          {sec.sectionName}
                        </span>
                        <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300">
                          {sec.items.length} item(s)
                        </span>
                      </div>
                      {sec.sectionInstructions && (
                        <p className="text-[11px] italic text-slate-600 dark:text-slate-400 mt-0.5">
                          {sec.sectionInstructions}
                        </p>
                      )}
                    </div>

                    {sec.items.map(({ q, idx }) => {
                      const nextItem = activePaper.questions[idx + 1];
                      const showOrDivider =
                        q.internalChoiceGroup &&
                        nextItem &&
                        nextItem.internalChoiceGroup === q.internalChoiceGroup &&
                        q.choiceOptionLabel === 'A';
                      const isEditing = editingIdx === idx;

                      return (
                        <React.Fragment key={q._id || idx}>
                          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                            {isEditing && editDraft ? (
                              <div className="space-y-2.5">
                                <textarea
                                  rows={3}
                                  value={editDraft.prompt}
                                  onChange={(e) => setEditDraft((p) => ({ ...p, prompt: e.target.value }))}
                                  className="w-full px-3 py-2 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)] text-[var(--nexus-text)]"
                                />
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                  <input
                                    type="number"
                                    step="0.5"
                                    min={0.5}
                                    value={editDraft.marks}
                                    onChange={(e) => setEditDraft((p) => ({ ...p, marks: e.target.value }))}
                                    placeholder="Marks"
                                    className="px-2 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)]"
                                  />
                                  <select
                                    value={editDraft.difficulty}
                                    onChange={(e) => setEditDraft((p) => ({ ...p, difficulty: e.target.value }))}
                                    className="px-2 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)]"
                                  >
                                    <option value="EASY">EASY</option>
                                    <option value="MEDIUM">MEDIUM</option>
                                    <option value="HARD">HARD</option>
                                  </select>
                                  <select
                                    value={editDraft.bloomLevel}
                                    onChange={(e) => setEditDraft((p) => ({ ...p, bloomLevel: e.target.value }))}
                                    className="px-2 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)]"
                                  >
                                    {['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE'].map((b) => (
                                      <option key={b} value={b}>
                                        {b}
                                      </option>
                                    ))}
                                  </select>
                                  <input
                                    placeholder="Topic"
                                    value={editDraft.topic}
                                    onChange={(e) => setEditDraft((p) => ({ ...p, topic: e.target.value }))}
                                    className="px-2 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)]"
                                  />
                                </div>
                                <textarea
                                  rows={2}
                                  placeholder="Suggested Answer / Explanation"
                                  value={editDraft.modelAnswer}
                                  onChange={(e) =>
                                    setEditDraft((p) => ({
                                      ...p,
                                      modelAnswer: e.target.value,
                                      explanation: e.target.value
                                    }))
                                  }
                                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-surface)]"
                                />
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleSaveQuestionEdit(activePaper)}
                                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-[var(--nexus-primary)] text-white"
                                  >
                                    <Save className="w-3 h-3" /> Save Question
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingIdx(null);
                                      setEditDraft(null);
                                    }}
                                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold border border-[var(--nexus-border)]"
                                  >
                                    <X className="w-3 h-3" /> Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <div className="flex items-start justify-between gap-3">
                                  <div className="text-sm font-semibold text-slate-900 dark:text-white leading-snug">
                                    <span className="font-mono text-[var(--nexus-primary)] mr-1.5">
                                      {q.questionNumber || `Q${idx + 1}`}.
                                    </span>
                                    {q.prompt}
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 mr-1">
                                      [{q.marks}M]
                                    </span>
                                    <button
                                      type="button"
                                      title="Move up"
                                      onClick={() => handleMoveQuestion(activePaper, idx, -1)}
                                      className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                                    >
                                      <ArrowUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      title="Move down"
                                      onClick={() => handleMoveQuestion(activePaper, idx, 1)}
                                      className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                                    >
                                      <ArrowDown className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      title="Edit question"
                                      onClick={() => {
                                        setEditingIdx(idx);
                                        setEditDraft({
                                          prompt: q.prompt,
                                          marks: q.marks,
                                          difficulty: q.difficulty,
                                          bloomLevel: q.bloomLevel,
                                          topic: q.topic || '',
                                          module: q.module || '',
                                          explanation: q.explanation || '',
                                          modelAnswer: q.modelAnswer || q.explanation || '',
                                          finalAnswer: q.finalAnswer || '',
                                          rubric: q.rubric || ''
                                        });
                                      }}
                                      className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      title="Regenerate this question with AI"
                                      disabled={Boolean(busyAction)}
                                      onClick={() => handleRegenerateSingleQuestion(activePaper, q)}
                                      className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-indigo-600"
                                    >
                                      <RefreshCw
                                        className={`w-3.5 h-3.5 ${
                                          busyAction === `regen-q-${q._id}` ? 'animate-spin' : ''
                                        }`}
                                      />
                                    </button>
                                    <button
                                      type="button"
                                      title="Replace with Approved Question Bank item"
                                      onClick={() => openBankPicker(activePaper, q)}
                                      className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-emerald-600"
                                    >
                                      <Database className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      title="Remove question"
                                      onClick={() => handleRemoveQuestion(activePaper, idx)}
                                      className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-rose-500"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                                  <span className="font-semibold">
                                    {q.type === 'CUSTOM' && q.customTypeLabel ? q.customTypeLabel : q.type}
                                  </span>
                                  <span>·</span>
                                  <span>{q.difficulty}</span>
                                  {activeTemplateDisplay?.showBloomTags !== false && (
                                    <>
                                      <span>·</span>
                                      <span>Bloom: {q.bloomLevel}</span>
                                    </>
                                  )}
                                  {activeTemplateDisplay?.showModuleTags !== false && q.module && (
                                    <>
                                      <span>·</span>
                                      <span>Module: {q.module}</span>
                                    </>
                                  )}
                                  {q.topic && (
                                    <>
                                      <span>·</span>
                                      <span>Topic: {q.topic}</span>
                                    </>
                                  )}
                                  {q.sourceType === 'QUESTION_BANK' && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 font-semibold">
                                      Question Bank
                                    </span>
                                  )}
                                </div>

                                {Array.isArray(q.options) && q.options.length > 0 && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-4 pt-1">
                                    {q.options.map((opt) => (
                                      <div key={opt.label} className="text-xs text-slate-700 dark:text-slate-300">
                                        <strong>({opt.label})</strong> {opt.text}
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {Array.isArray(q.subquestions) && q.subquestions.length > 0 && (
                                  <div className="pl-5 pt-1 space-y-1.5 border-l-2 border-slate-200 dark:border-slate-700 ml-2">
                                    {q.subquestions.map((sub, sIdx) => (
                                      <div
                                        key={sIdx}
                                        className="flex items-start justify-between gap-2 text-xs text-slate-800 dark:text-slate-200"
                                      >
                                        <span>
                                          <strong>({sub.label})</strong> {sub.prompt}
                                        </span>
                                        <span className="font-mono text-[11px] font-semibold shrink-0">
                                          [{sub.marks}M]
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </>
                            )}
                          </div>

                          {showOrDivider && (
                            <div className="flex items-center gap-3 py-1">
                              <div className="h-px flex-1 bg-indigo-200 dark:bg-indigo-800" />
                              <span className="text-[11px] font-extrabold tracking-widest text-indigo-600 dark:text-indigo-400">
                                {activeTemplateDisplay?.internalChoiceLabel || 'OR'}
                              </span>
                              <div className="h-px flex-1 bg-indigo-200 dark:bg-indigo-800" />
                            </div>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </div>
                ))}
              </div>

              {/* Add Custom Question Inline */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                {!showAddQuestionForm ? (
                  <button
                    type="button"
                    onClick={() => setShowAddQuestionForm(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-dashed border-slate-400 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Question Manually
                  </button>
                ) : (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="grid sm:grid-cols-4 gap-2">
                      <select
                        value={newQuestionDraft.sectionName || groupedActiveSections[0]?.sectionName || ''}
                        onChange={(e) => setNewQuestionDraft((p) => ({ ...p, sectionName: e.target.value }))}
                        className="px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        {groupedActiveSections.map((s) => (
                          <option key={s.sectionName} value={s.sectionName}>
                            {s.sectionName}
                          </option>
                        ))}
                      </select>
                      <select
                        value={newQuestionDraft.type}
                        onChange={(e) => setNewQuestionDraft((p) => ({ ...p, type: e.target.value }))}
                        className="px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        {supportedTypeOptions.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        step="0.5"
                        min={0.5}
                        value={newQuestionDraft.marks}
                        onChange={(e) => setNewQuestionDraft((p) => ({ ...p, marks: e.target.value }))}
                        placeholder="Marks"
                        className="px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <select
                        value={newQuestionDraft.difficulty}
                        onChange={(e) => setNewQuestionDraft((p) => ({ ...p, difficulty: e.target.value }))}
                        className="px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="EASY">EASY</option>
                        <option value="MEDIUM">MEDIUM</option>
                        <option value="HARD">HARD</option>
                      </select>
                    </div>
                    <textarea
                      rows={2}
                      placeholder="Enter question statement..."
                      value={newQuestionDraft.prompt}
                      onChange={(e) => setNewQuestionDraft((p) => ({ ...p, prompt: e.target.value }))}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <input
                      placeholder="Model answer / key evaluation points (optional)"
                      value={newQuestionDraft.modelAnswer}
                      onChange={(e) => setNewQuestionDraft((p) => ({ ...p, modelAnswer: e.target.value }))}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleAddCustomQuestion(activePaper)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--nexus-primary)] text-white"
                      >
                        Add to Paper
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAddQuestionForm(false)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Institutional Footer */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
                <span>{activeTemplateDisplay?.footerText || 'Confidential — Institutional Examination Cell'}</span>
                <span>
                  Template: {activeTemplateDisplay?.code || activePaper.templateVersion}
                  {activeTemplateDisplay?.showPageNumbers !== false ? ' · Page 1 of 1' : ''}
                </span>
              </div>
            </div>
          )}

          {/* Separate Confidential Answer Key Tab */}
          {previewTab === 'ANSWER_KEY' && (
            <div className="border-2 border-emerald-300 dark:border-emerald-800 rounded-xl p-6 bg-white dark:bg-slate-950 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <div className="text-xs font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                    CONFIDENTIAL — FACULTY &amp; ADMIN ANSWER KEY ONLY
                  </div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">{activePaper.title}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleExport(activePaper, 'pdf', { answerKeyOnly: true })}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    <FileDown className="w-3.5 h-3.5" /> Export Answer Key PDF
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleExport(activePaper, 'docx', { answerKeyOnly: true })}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-emerald-600 text-emerald-700 dark:text-emerald-300"
                  >
                    <FileText className="w-3.5 h-3.5" /> Export Answer Key DOCX
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {(activePaper.questions || []).map((q, idx) => (
                  <div
                    key={q._id || idx}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {q.questionNumber || `Q${idx + 1}`} · {q.type === 'CUSTOM' && q.customTypeLabel ? q.customTypeLabel : q.type}
                      </span>
                      <span className="font-mono font-semibold text-slate-600 dark:text-slate-300">
                        {q.marks} Marks · {q.bloomLevel}
                      </span>
                    </div>

                    {q.correctAnswers?.length > 0 && (
                      <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                        Correct Option(s): {q.correctAnswers.join(', ')}
                      </div>
                    )}

                    {q.explanation && (
                      <p className="text-slate-700 dark:text-slate-300">
                        <strong>Explanation:</strong> {q.explanation}
                      </p>
                    )}

                    {q.modelAnswer && q.modelAnswer !== q.explanation && (
                      <p className="text-slate-700 dark:text-slate-300">
                        <strong>Suggested Answer:</strong> {q.modelAnswer}
                      </p>
                    )}

                    {Array.isArray(q.keyEvaluationPoints) && q.keyEvaluationPoints.length > 0 && (
                      <div>
                        <strong className="text-slate-800 dark:text-slate-200">Key Evaluation Points:</strong>
                        <ul className="list-disc pl-5 text-slate-700 dark:text-slate-300 mt-0.5">
                          {q.keyEvaluationPoints.map((pt, pIdx) => (
                            <li key={pIdx}>{pt}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {Array.isArray(q.solutionSteps) && q.solutionSteps.length > 0 && (
                      <div>
                        <strong className="text-slate-800 dark:text-slate-200">Numerical Solution Steps:</strong>
                        <ol className="list-decimal pl-5 text-slate-700 dark:text-slate-300 mt-0.5">
                          {q.solutionSteps.map((st, sIdx) => (
                            <li key={sIdx}>{st}</li>
                          ))}
                        </ol>
                      </div>
                    )}

                    {q.finalAnswer && (
                      <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                        Final Answer: {q.finalAnswer}
                      </div>
                    )}

                    {q.expectedLogic && (
                      <p className="text-slate-700 dark:text-slate-300">
                        <strong>Expected Programming Logic:</strong> {q.expectedLogic}
                      </p>
                    )}

                    {Array.isArray(q.testCases) && q.testCases.length > 0 && (
                      <div className="font-mono text-[11px] bg-slate-900 text-slate-100 p-2 rounded-lg space-y-1">
                        {q.testCases.map((tc, tIdx) => (
                          <div key={tIdx}>
                            Case {tIdx + 1}: Input: {tc.input} → Output: {tc.output}
                          </div>
                        ))}
                      </div>
                    )}

                    {q.rubric && (
                      <p className="text-slate-600 dark:text-slate-400">
                        <strong>Marking Rubric:</strong> {q.rubric}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
