import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Sparkles,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Edit3,
  Save,
  AlertTriangle,
  BookOpen,
  CheckCheck,
  X
} from 'lucide-react';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  InputField,
  SelectField,
  StatusIndicator,
  TextareaField
} from './ui/index.jsx';
import { api, getErrorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';

const BLOOM_OPTIONS = ['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE'];

export function QuestionBankAIGenerator({ subjects = [], defaultSubjectId = '', onBankUpdated }) {
  const { showToast } = useToast();
  const [subjectId, setSubjectId] = useState(defaultSubjectId || subjects[0]?._id || '');
  const [syllabus, setSyllabus] = useState(null);
  const [loadingSyllabus, setLoadingSyllabus] = useState(false);

  const [selectedModules, setSelectedModules] = useState([]);
  const [selectedTopics, setSelectedTopics] = useState([]);
  const [count, setCount] = useState(5);
  const [easyCount, setEasyCount] = useState(2);
  const [mediumCount, setMediumCount] = useState(2);
  const [hardCount, setHardCount] = useState(1);
  const [bloomLevels, setBloomLevels] = useState(['UNDERSTAND', 'APPLY', 'ANALYZE']);
  const [marksPerQuestion, setMarksPerQuestion] = useState(1);

  const [generating, setGenerating] = useState(false);
  const [drafts, setDrafts] = useState([]);
  const [loadingDrafts, setLoadingDrafts] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [editingId, setEditingId] = useState('');
  const [editForm, setEditForm] = useState(null);

  useEffect(() => {
    if (!subjectId && subjects.length > 0) {
      setSubjectId(defaultSubjectId || subjects[0]._id);
    }
  }, [subjects, defaultSubjectId, subjectId]);

  const loadSubjectContext = useCallback(async (sid) => {
    if (!sid) return;
    setLoadingSyllabus(true);
    setLoadingDrafts(true);
    try {
      const [sylRes, draftRes] = await Promise.all([
        api.get(`/ai/questions/syllabus/${sid}`),
        api.get('/questions', { params: { subjectId: sid, approvalStatus: 'PENDING' } })
      ]);
      const sylData = sylRes.data;
      setSyllabus(sylData);
      setSelectedModules((sylData.modules || []).map((m) => m.title));
      setSelectedTopics([]);
      setDrafts(draftRes.data.questions || []);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setLoadingSyllabus(false);
      setLoadingDrafts(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (subjectId) {
      loadSubjectContext(subjectId);
    }
  }, [subjectId, loadSubjectContext]);

  const visibleTopics = useMemo(() => {
    if (!syllabus?.modules) return [];
    const activeMods =
      selectedModules.length > 0
        ? syllabus.modules.filter((m) => selectedModules.includes(m.title))
        : syllabus.modules;
    return Array.from(new Set(activeMods.flatMap((m) => m.topics || [])));
  }, [syllabus, selectedModules]);

  const toggleModule = (title) => {
    setSelectedModules((prev) =>
      prev.includes(title) ? prev.filter((item) => item !== title) : [...prev, title]
    );
  };

  const toggleTopic = (topic) => {
    setSelectedTopics((prev) =>
      prev.includes(topic) ? prev.filter((item) => item !== topic) : [...prev, topic]
    );
  };

  const toggleBloom = (level) => {
    setBloomLevels((prev) => {
      if (prev.includes(level)) {
        return prev.length > 1 ? prev.filter((item) => item !== level) : prev;
      }
      return [...prev, level];
    });
  };

  const handleCountChange = (val) => {
    const n = Math.min(25, Math.max(1, Number(val) || 1));
    setCount(n);
    const e = Math.round(n * 0.3);
    const h = Math.round(n * 0.25);
    setEasyCount(e);
    setHardCount(h);
    setMediumCount(Math.max(0, n - e - h));
  };

  const handleGenerate = async (e) => {
    e.preventDefault();
    if (!subjectId) {
      showToast('Select a subject first.', 'error');
      return;
    }
    setGenerating(true);
    try {
      const res = await api.post('/ai/questions/generate-mcqs', {
        subjectId,
        selectedModules,
        selectedTopics,
        count: Number(count),
        difficultyDistribution: {
          EASY: Number(easyCount),
          MEDIUM: Number(mediumCount),
          HARD: Number(hardCount)
        },
        bloomLevels,
        marksPerQuestion: Number(marksPerQuestion)
      });
      const newDrafts = res.data.drafts || [];
      setDrafts((prev) => [...newDrafts, ...prev]);
      showToast(
        `Generated ${newDrafts.length} syllabus-grounded MCQ draft(s). Review & approve to add to Question Bank.`,
        'success'
      );
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setGenerating(false);
    }
  };

  const startEdit = (q) => {
    setEditingId(q._id);
    setEditForm({
      prompt: q.prompt || '',
      optA: q.options?.[0]?.text || '',
      optB: q.options?.[1]?.text || '',
      optC: q.options?.[2]?.text || '',
      optD: q.options?.[3]?.text || '',
      correctAnswer: q.correctAnswers?.[0] || 'A',
      explanation: q.explanation || q.modelAnswer || '',
      difficulty: q.difficulty || 'MEDIUM',
      bloomLevel: q.bloomLevel || 'UNDERSTAND',
      unitTitle: q.unitTitle || '',
      topic: q.topic || '',
      marks: q.marks || 1,
      syllabusReference: q.syllabusReference || ''
    });
  };

  const saveEdit = async (draftId) => {
    setBusyId(draftId);
    try {
      const res = await api.patch(`/ai/questions/drafts/${draftId}`, {
        prompt: editForm.prompt,
        options: [
          { label: 'A', text: editForm.optA },
          { label: 'B', text: editForm.optB },
          { label: 'C', text: editForm.optC },
          { label: 'D', text: editForm.optD }
        ],
        correctAnswers: [editForm.correctAnswer],
        explanation: editForm.explanation,
        difficulty: editForm.difficulty,
        bloomLevel: editForm.bloomLevel,
        unitTitle: editForm.unitTitle,
        topic: editForm.topic,
        marks: Number(editForm.marks) || 1,
        syllabusReference: editForm.syllabusReference
      });
      setDrafts((prev) => prev.map((d) => (d._id === draftId ? res.data.question : d)));
      setEditingId('');
      setEditForm(null);
      showToast('Draft MCQ updated and re-validated.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleRegenerate = async (draftId) => {
    setBusyId(draftId);
    try {
      const res = await api.post(`/ai/questions/drafts/${draftId}/regenerate`, {});
      setDrafts((prev) => prev.map((d) => (d._id === draftId ? res.data.question : d)));
      showToast('Draft MCQ regenerated with Gemini AI.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleApprove = async (draftId) => {
    setBusyId(draftId);
    try {
      await api.post(`/ai/questions/drafts/${draftId}/approve`, {});
      setDrafts((prev) => prev.filter((d) => d._id !== draftId));
      showToast('MCQ approved and saved into the active Question Bank.', 'success');
      if (onBankUpdated) onBankUpdated();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleReject = async (draftId) => {
    setBusyId(draftId);
    try {
      await api.post(`/ai/questions/drafts/${draftId}/reject`, {});
      setDrafts((prev) => prev.filter((d) => d._id !== draftId));
      showToast('Draft MCQ rejected and removed.', 'info');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleBulkApprove = async () => {
    const validIds = drafts
      .filter((d) => !(d.validationIssues || []).some((iss) => !iss.startsWith('Potential duplicate')))
      .map((d) => d._id);
    if (validIds.length === 0) {
      showToast('No valid draft MCQs available to approve.', 'error');
      return;
    }
    setBusyId('BULK');
    try {
      const res = await api.post('/ai/questions/drafts/bulk-approve', {
        subjectId,
        draftIds: validIds
      });
      const approvedIds = new Set((res.data.approved || []).map((q) => q._id));
      setDrafts((prev) => prev.filter((d) => !approvedIds.has(d._id)));
      showToast(
        `Approved ${res.data.approvedCount} MCQ(s) into the Question Bank.`,
        'success'
      );
      if (onBankUpdated) onBankUpdated();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyId('');
    }
  };

  const distributionTotal = Number(easyCount) + Number(mediumCount) + Number(hardCount);

  return (
    <div className="grid lg:grid-cols-12 gap-6 items-start">
      {/* Left: Syllabus & AI Generation Config */}
      <Card tone="violet" className="lg:col-span-5">
        <div className="h-1 -mx-5 -mt-5 mb-4 rounded-t-2xl nexus-ai-bar-violet" />
        <CardHeader
          title="AI Syllabus MCQ Generator"
          subtitle="Extract modules & topics from MongoDB syllabus and generate validated MCQ drafts with Gemini AI"
          className="mb-4"
        />

        <form onSubmit={handleGenerate} className="space-y-4">
          <SelectField
            id="ai-mcq-subject"
            label="Subject"
            required
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
          >
            <option value="">Select Subject</option>
            {subjects.map((s) => (
              <option key={s._id} value={s._id}>
                {s.code} — {s.name}
              </option>
            ))}
          </SelectField>

          {/* Extracted Syllabus Summary & Modules */}
          <div className="p-3.5 rounded-xl bg-[var(--nexus-bg)] border border-[var(--nexus-border)] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--nexus-text)] flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-[var(--nexus-ai-violet)]" />
                MongoDB Syllabus Modules
              </span>
              {syllabus?.stats && (
                <span className="text-[11px] font-mono text-[var(--nexus-text-secondary)]">
                  {syllabus.stats.moduleCount} modules · {syllabus.stats.totalResourceCount} docs
                </span>
              )}
            </div>

            {loadingSyllabus ? (
              <p className="text-xs text-[var(--nexus-text-secondary)]">Loading syllabus structure...</p>
            ) : syllabus?.modules?.length ? (
              <div className="space-y-2">
                {syllabus.subject?.syllabusSummary && (
                  <p className="text-xs text-[var(--nexus-text-secondary)] leading-relaxed">
                    {syllabus.subject.syllabusSummary}
                  </p>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {syllabus.modules.map((mod) => {
                    const active = selectedModules.includes(mod.title);
                    return (
                      <button
                        key={mod.title}
                        type="button"
                        onClick={() => toggleModule(mod.title)}
                        className={`px-2.5 py-1 text-xs rounded-lg border transition-colors cursor-pointer text-left ${
                          active
                            ? 'bg-[var(--nexus-ai-violet-soft)] border-[var(--nexus-ai-violet)] text-[var(--nexus-ai-violet-text)] font-semibold'
                            : 'bg-white border-[var(--nexus-border)] text-[var(--nexus-text-secondary)] hover:border-[var(--nexus-ai-violet-border)]'
                        }`}
                      >
                        M{mod.unitNumber}: {mod.title}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-xs text-[var(--nexus-text-secondary)]">
                No structured syllabus units yet; Gemini will align with subject title &amp; uploaded study resources.
              </p>
            )}

            {visibleTopics.length > 0 && (
              <div className="pt-2 border-t border-[var(--nexus-divider)] space-y-1.5">
                <p className="text-[11px] font-semibold text-[var(--nexus-text-strong)]">
                  Select Specific Topics (leave empty to cover all selected modules)
                </p>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {visibleTopics.map((topic) => {
                    const active = selectedTopics.includes(topic);
                    return (
                      <button
                        key={topic}
                        type="button"
                        onClick={() => toggleTopic(topic)}
                        className={`px-2 py-0.5 text-[11px] rounded-md border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--nexus-ai-violet)] border-[var(--nexus-ai-violet)] text-white font-medium'
                            : 'bg-white border-[var(--nexus-border)] text-[var(--nexus-text-secondary)] hover:border-[var(--nexus-ai-violet-border)]'
                        }`}
                      >
                        {topic}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <InputField
              id="ai-mcq-count"
              label="Number of MCQs (1–25)"
              type="number"
              min={1}
              max={25}
              value={count}
              onChange={(e) => handleCountChange(e.target.value)}
            />
            <InputField
              id="ai-mcq-marks"
              label="Marks per MCQ"
              type="number"
              min={0.5}
              max={20}
              step={0.5}
              value={marksPerQuestion}
              onChange={(e) => setMarksPerQuestion(e.target.value)}
            />
          </div>

          {/* Difficulty Distribution */}
          <div className="p-3 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--nexus-text-strong)]">Difficulty Distribution</span>
              <span className="text-[11px] font-mono text-[var(--nexus-text-secondary)]">
                Sum: {distributionTotal} / {count}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <InputField
                id="ai-diff-easy"
                label="Easy"
                type="number"
                min={0}
                max={25}
                value={easyCount}
                onChange={(e) => setEasyCount(Number(e.target.value) || 0)}
              />
              <InputField
                id="ai-diff-medium"
                label="Medium"
                type="number"
                min={0}
                max={25}
                value={mediumCount}
                onChange={(e) => setMediumCount(Number(e.target.value) || 0)}
              />
              <InputField
                id="ai-diff-hard"
                label="Hard"
                type="number"
                min={0}
                max={25}
                value={hardCount}
                onChange={(e) => setHardCount(Number(e.target.value) || 0)}
              />
            </div>
          </div>

          {/* Bloom's Taxonomy Selector */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-[var(--nexus-text-strong)]">
              Bloom&apos;s Taxonomy Levels
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {BLOOM_OPTIONS.map((level) => {
                const active = bloomLevels.includes(level);
                return (
                  <button
                    key={level}
                    type="button"
                    onClick={() => toggleBloom(level)}
                    className={`px-2 py-1.5 text-[11px] font-mono rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--nexus-ai-violet-soft)] border-[var(--nexus-ai-violet)] text-[var(--nexus-ai-violet-text)] font-semibold'
                        : 'bg-white border-[var(--nexus-border)] text-[var(--nexus-text-secondary)] hover:border-[var(--nexus-ai-violet-border)]'
                    }`}
                  >
                    {level}
                  </button>
                );
              })}
            </div>
          </div>

          <Button type="submit" variant="ai" icon={Sparkles} loading={generating} className="w-full">
            {generating ? 'Generating MCQs with Gemini AI...' : `Generate ${count} Draft MCQ(s)`}
          </Button>
        </form>
      </Card>

      {/* Right: Pending AI Draft Review Queue */}
      <Card className="lg:col-span-7">
        <CardHeader
          title={`Pending AI MCQ Drafts (${drafts.length})`}
          subtitle="All AI-generated MCQs remain drafts until faculty verifies options, answers, and approves them"
          action={
            drafts.length > 0 ? (
              <Button
                variant="primary"
                size="sm"
                icon={CheckCheck}
                loading={busyId === 'BULK'}
                onClick={handleBulkApprove}
              >
                Approve All Valid
              </Button>
            ) : null
          }
          className="mb-4"
        />

        {loadingDrafts ? (
          <p className="text-sm text-[#64748B] py-6 text-center">Loading pending drafts...</p>
        ) : drafts.length === 0 ? (
          <EmptyState
            icon={Sparkles}
            title="No pending AI MCQ drafts"
            description="Select syllabus modules, difficulty distribution, and Bloom levels on the left, then click Generate to review MCQs here before saving them to the Question Bank."
          />
        ) : (
          <div className="space-y-4">
            {drafts.map((q, index) => {
              const isEditing = editingId === q._id;
              const isBusy = busyId === q._id;
              const hardIssues = (q.validationIssues || []).filter(
                (i) => !i.startsWith('Potential duplicate')
              );

              return (
                <div
                  key={q._id}
                  className="p-4 border border-[#E5E7EF] rounded-xl bg-[#FDFDFE] space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-mono font-bold text-[#4F46E5]">Draft #{index + 1}</span>
                      <StatusIndicator label="DRAFT · PENDING APPROVAL" tone="warning" />
                      <StatusIndicator
                        label={q.difficulty}
                        tone={
                          q.difficulty === 'HARD'
                            ? 'warning'
                            : q.difficulty === 'EASY'
                              ? 'success'
                              : 'neutral'
                        }
                      />
                      <span className="font-mono text-[11px] text-[#64748B]">
                        {q.bloomLevel} · {q.marks}m
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      {!isEditing && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => startEdit(q)}
                            className="px-2 py-1 text-xs font-medium rounded-lg border border-[#E5E7EF] text-[#334155] hover:bg-[#F6F7FB] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Edit
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRegenerate(q._id)}
                            className="px-2 py-1 text-xs font-medium rounded-lg border border-[#E5E7EF] text-[#334155] hover:bg-[#F6F7FB] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} /> Regenerate
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || hardIssues.length > 0}
                            onClick={() => handleApprove(q._id)}
                            className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleReject(q._id)}
                            className="px-2 py-1 text-xs font-medium rounded-lg border border-red-200 text-red-700 hover:bg-red-50 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Validation & Duplicate Alerts */}
                  {(q.duplicateWarning || hardIssues.length > 0) && (
                    <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        Validation / Duplicate Check
                      </div>
                      {(q.validationIssues || []).map((iss, i) => (
                        <p key={i} className="pl-5">• {iss}</p>
                      ))}
                    </div>
                  )}

                  {isEditing && editForm ? (
                    <div className="space-y-3 pt-1">
                      <TextareaField
                        id={`edit-prompt-${q._id}`}
                        label="Question Prompt"
                        rows={2}
                        value={editForm.prompt}
                        onChange={(e) => setEditForm({ ...editForm, prompt: e.target.value })}
                      />
                      <div className="grid sm:grid-cols-2 gap-2">
                        <InputField
                          id={`edit-a-${q._id}`}
                          label="Option A"
                          value={editForm.optA}
                          onChange={(e) => setEditForm({ ...editForm, optA: e.target.value })}
                        />
                        <InputField
                          id={`edit-b-${q._id}`}
                          label="Option B"
                          value={editForm.optB}
                          onChange={(e) => setEditForm({ ...editForm, optB: e.target.value })}
                        />
                        <InputField
                          id={`edit-c-${q._id}`}
                          label="Option C"
                          value={editForm.optC}
                          onChange={(e) => setEditForm({ ...editForm, optC: e.target.value })}
                        />
                        <InputField
                          id={`edit-d-${q._id}`}
                          label="Option D"
                          value={editForm.optD}
                          onChange={(e) => setEditForm({ ...editForm, optD: e.target.value })}
                        />
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <SelectField
                          id={`edit-ans-${q._id}`}
                          label="Correct"
                          value={editForm.correctAnswer}
                          onChange={(e) => setEditForm({ ...editForm, correctAnswer: e.target.value })}
                        >
                          {['A', 'B', 'C', 'D'].map((lbl) => (
                            <option key={lbl} value={lbl}>{lbl}</option>
                          ))}
                        </SelectField>
                        <SelectField
                          id={`edit-diff-${q._id}`}
                          label="Difficulty"
                          value={editForm.difficulty}
                          onChange={(e) => setEditForm({ ...editForm, difficulty: e.target.value })}
                        >
                          <option value="EASY">EASY</option>
                          <option value="MEDIUM">MEDIUM</option>
                          <option value="HARD">HARD</option>
                        </SelectField>
                        <SelectField
                          id={`edit-bloom-${q._id}`}
                          label="Bloom"
                          value={editForm.bloomLevel}
                          onChange={(e) => setEditForm({ ...editForm, bloomLevel: e.target.value })}
                        >
                          {BLOOM_OPTIONS.map((b) => (
                            <option key={b} value={b}>{b}</option>
                          ))}
                        </SelectField>
                        <InputField
                          id={`edit-marks-${q._id}`}
                          label="Marks"
                          type="number"
                          min={0.5}
                          step={0.5}
                          value={editForm.marks}
                          onChange={(e) => setEditForm({ ...editForm, marks: e.target.value })}
                        />
                      </div>
                      <div className="grid sm:grid-cols-2 gap-2">
                        <InputField
                          id={`edit-mod-${q._id}`}
                          label="Module / Unit"
                          value={editForm.unitTitle}
                          onChange={(e) => setEditForm({ ...editForm, unitTitle: e.target.value })}
                        />
                        <InputField
                          id={`edit-topic-${q._id}`}
                          label="Topic"
                          value={editForm.topic}
                          onChange={(e) => setEditForm({ ...editForm, topic: e.target.value })}
                        />
                      </div>
                      <InputField
                        id={`edit-syl-${q._id}`}
                        label="Syllabus Reference"
                        value={editForm.syllabusReference}
                        onChange={(e) => setEditForm({ ...editForm, syllabusReference: e.target.value })}
                      />
                      <TextareaField
                        id={`edit-exp-${q._id}`}
                        label="Answer Explanation"
                        rows={2}
                        value={editForm.explanation}
                        onChange={(e) => setEditForm({ ...editForm, explanation: e.target.value })}
                      />
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          icon={X}
                          onClick={() => {
                            setEditingId('');
                            setEditForm(null);
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          icon={Save}
                          loading={isBusy}
                          onClick={() => saveEdit(q._id)}
                        >
                          Save Draft Changes
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="text-sm font-semibold text-[#0F172A] leading-relaxed">{q.prompt}</p>
                      <div className="grid sm:grid-cols-2 gap-1.5 text-xs">
                        {(q.options || []).map((opt) => {
                          const isCorrect = (q.correctAnswers || []).includes(opt.label);
                          return (
                            <div
                              key={opt.label}
                              className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 ${
                                isCorrect
                                  ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900 font-semibold'
                                  : 'bg-[#F6F7FB] border-[#EEF0F6] text-[#475569]'
                              }`}
                            >
                              {isCorrect && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                              <span>
                                <strong className="font-mono">{opt.label}.</strong> {opt.text}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#EEF0F6] text-xs space-y-1 text-[#475569]">
                        <p>
                          <strong className="text-[#0F172A]">Explanation:</strong>{' '}
                          {q.explanation || q.modelAnswer || '—'}
                        </p>
                        <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[#64748B]">
                          <span>
                            <strong>Module:</strong> {q.unitTitle || 'General'}
                          </span>
                          <span>
                            <strong>Topic:</strong> {q.topic || 'General'}
                          </span>
                          <span>
                            <strong>Syllabus Ref:</strong> {q.syllabusReference || '—'}
                          </span>
                        </p>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
