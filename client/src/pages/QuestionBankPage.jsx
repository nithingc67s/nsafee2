import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Database, CheckCircle2, Sparkles } from 'lucide-react';
import { FacultyLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  FilterBar,
  InputField,
  SearchField,
  SelectField,
  StatusIndicator,
  TextareaField
} from '../components/ui/index.jsx';
import { QuestionBankAIGenerator } from '../components/QuestionBankAIGenerator.jsx';
import { api, getErrorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';

export function QuestionBankPage() {
  const { showToast } = useToast();
  const [subjects, setSubjects] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [activeMode, setActiveMode] = useState('BANK'); // BANK | AI_MCQ
  const [subjectFilter, setSubjectFilter] = useState('');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    subjectId: '',
    unitTitle: '',
    topic: '',
    type: 'MCQ',
    prompt: '',
    optA: '',
    optB: '',
    optC: '',
    optD: '',
    correctAnswers: 'A',
    modelAnswer: '',
    rubric: '',
    marks: 2,
    difficulty: 'MEDIUM',
    bloomLevel: 'APPLY'
  });

  const loadData = useCallback(async () => {
    try {
      const [sRes, qRes, pRes] = await Promise.all([
        api.get('/academics/subjects'),
        api.get('/questions', { params: { subjectId: subjectFilter || undefined, search: search || undefined, approvalStatus: 'APPROVED' } }),
        api.get('/questions', { params: { subjectId: subjectFilter || undefined, approvalStatus: 'PENDING' } }).catch(() => ({ data: { questions: [] } }))
      ]);
      const subs = sRes.data.subjects || [];
      setSubjects(subs);
      setQuestions(qRes.data.questions || []);
      setPendingCount((pRes.data.questions || []).length);
      setForm((prev) => (prev.subjectId ? prev : { ...prev, subjectId: subs[0]?._id || '' }));
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  }, [subjectFilter, search, showToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreate = async (e) => {
    e.preventDefault();
    const isObjective = ['MCQ', 'MULTI_SELECT', 'TRUE_FALSE'].includes(form.type);
    const options =
      form.type === 'TRUE_FALSE'
        ? [
            { label: 'A', text: 'True' },
            { label: 'B', text: 'False' }
          ]
        : isObjective
          ? [
              { label: 'A', text: form.optA },
              { label: 'B', text: form.optB },
              { label: 'C', text: form.optC },
              { label: 'D', text: form.optD }
            ].filter((o) => o.text.trim())
          : [];

    const correctAnswers = isObjective
      ? form.correctAnswers
          .split(',')
          .map((v) => v.trim().toUpperCase())
          .filter(Boolean)
      : [];

    setSaving(true);
    try {
      await api.post('/questions', {
        subjectId: form.subjectId,
        unitTitle: form.unitTitle,
        topic: form.topic,
        type: form.type,
        prompt: form.prompt,
        options,
        correctAnswers,
        modelAnswer: form.modelAnswer,
        rubric: form.rubric,
        marks: Number(form.marks),
        difficulty: form.difficulty,
        bloomLevel: form.bloomLevel
      });
      showToast('Question added to bank.', 'success');
      setForm((prev) => ({
        ...prev,
        prompt: '',
        optA: '',
        optB: '',
        optC: '',
        optD: '',
        modelAnswer: '',
        rubric: ''
      }));
      loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <FacultyLayout
      title="Question Bank"
      subtitle="Author questions manually or generate syllabus-grounded MCQs with Gemini AI and faculty draft approval"
      actions={
        <div className="flex items-center gap-1 p-1 bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] rounded-xl text-xs">
          <button
            type="button"
            onClick={() => setActiveMode('BANK')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
              activeMode === 'BANK'
                ? 'bg-white text-[var(--nexus-text)] shadow-[var(--nexus-shadow-xs)]'
                : 'text-[var(--nexus-text-secondary)] hover:text-[var(--nexus-text)]'
            }`}
          >
            Question Bank ({questions.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveMode('AI_MCQ')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
              activeMode === 'AI_MCQ'
                ? 'bg-[var(--nexus-ai-violet)] text-white shadow-[var(--nexus-shadow-xs)]'
                : 'text-[var(--nexus-ai-violet-text)] hover:bg-[var(--nexus-ai-violet-soft)]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            AI MCQ Generator
            {pendingCount > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] ${
                  activeMode === 'AI_MCQ'
                    ? 'bg-white/20 text-white'
                    : 'bg-[var(--nexus-amber-soft)] text-[var(--nexus-amber-strong)]'
                }`}
              >
                {pendingCount} draft{pendingCount === 1 ? '' : 's'}
              </span>
            )}
          </button>
        </div>
      }
    >
      {activeMode === 'AI_MCQ' ? (
        <QuestionBankAIGenerator
          subjects={subjects}
          defaultSubjectId={subjectFilter || form.subjectId}
          onBankUpdated={loadData}
        />
      ) : (
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-5">
          <CardHeader
            title="Author Question"
            subtitle="Create reusable, Bloom-tagged examination items"
            className="mb-4"
          />
          <form onSubmit={handleCreate} className="space-y-3.5">
            <SelectField
              id="qb-subject"
              label="Subject"
              required
              value={form.subjectId}
              onChange={(e) => setForm({ ...form, subjectId: e.target.value })}
            >
              <option value="">Select Subject</option>
              {subjects.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </SelectField>

            <div className="grid grid-cols-2 gap-3">
              <SelectField
                id="qb-type"
                label="Question Type"
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value })}
              >
                <option value="MCQ">MCQ</option>
                <option value="MULTI_SELECT">MULTI_SELECT</option>
                <option value="TRUE_FALSE">TRUE_FALSE</option>
                <option value="SHORT_ANSWER">SHORT_ANSWER</option>
                <option value="DESCRIPTIVE">DESCRIPTIVE</option>
                <option value="CODING">CODING</option>
              </SelectField>
              <InputField
                id="qb-marks"
                label="Marks"
                type="number"
                min={0.5}
                step={0.5}
                value={form.marks}
                onChange={(e) => setForm({ ...form, marks: e.target.value })}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <SelectField
                id="qb-difficulty"
                label="Difficulty"
                value={form.difficulty}
                onChange={(e) => setForm({ ...form, difficulty: e.target.value })}
              >
                <option value="EASY">EASY</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HARD">HARD</option>
              </SelectField>
              <SelectField
                id="qb-bloom"
                label="Bloom Level"
                value={form.bloomLevel}
                onChange={(e) => setForm({ ...form, bloomLevel: e.target.value })}
              >
                {['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE'].map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </SelectField>
            </div>

            <InputField
              id="qb-topic"
              label="Topic / Unit"
              placeholder="e.g. Graph Traversal & Shortest Paths"
              value={form.topic}
              onChange={(e) => setForm({ ...form, topic: e.target.value })}
            />

            <TextareaField
              id="qb-prompt"
              label="Question Prompt"
              required
              rows={3}
              placeholder="Write the full question stem..."
              value={form.prompt}
              onChange={(e) => setForm({ ...form, prompt: e.target.value })}
            />

            {['MCQ', 'MULTI_SELECT'].includes(form.type) && (
              <div className="space-y-2 p-3 rounded-xl bg-[#F6F7FB] border border-[#E5E7EF]">
                <p className="text-xs font-semibold text-[#334155]">Answer Options</p>
                <InputField
                  id="qb-opt-a"
                  required
                  placeholder="Option A"
                  value={form.optA}
                  onChange={(e) => setForm({ ...form, optA: e.target.value })}
                />
                <InputField
                  id="qb-opt-b"
                  required
                  placeholder="Option B"
                  value={form.optB}
                  onChange={(e) => setForm({ ...form, optB: e.target.value })}
                />
                <InputField
                  id="qb-opt-c"
                  placeholder="Option C (optional)"
                  value={form.optC}
                  onChange={(e) => setForm({ ...form, optC: e.target.value })}
                />
                <InputField
                  id="qb-opt-d"
                  placeholder="Option D (optional)"
                  value={form.optD}
                  onChange={(e) => setForm({ ...form, optD: e.target.value })}
                />
              </div>
            )}

            {['MCQ', 'MULTI_SELECT', 'TRUE_FALSE'].includes(form.type) ? (
              <InputField
                id="qb-correct"
                label="Correct Option Label(s)"
                required
                placeholder="e.g. B or A,B"
                value={form.correctAnswers}
                onChange={(e) => setForm({ ...form, correctAnswers: e.target.value })}
                className="font-mono"
              />
            ) : (
              <>
                <TextareaField
                  id="qb-model"
                  label="Model Answer"
                  rows={2}
                  placeholder="Reference model answer..."
                  value={form.modelAnswer}
                  onChange={(e) => setForm({ ...form, modelAnswer: e.target.value })}
                />
                <TextareaField
                  id="qb-rubric"
                  label="Grading Rubric"
                  rows={2}
                  placeholder="Criteria for partial & full marks..."
                  value={form.rubric}
                  onChange={(e) => setForm({ ...form, rubric: e.target.value })}
                />
              </>
            )}

            <Button type="submit" icon={Plus} loading={saving} className="w-full">
              Save to Question Bank
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-7">
          <CardHeader
            title={`Active Bank Items (${questions.length})`}
            subtitle="Search by stem or filter by assigned subject"
            className="mb-4"
          />

          <FilterBar className="mb-4">
            <SearchField
              placeholder="Search prompt or topic..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onClear={() => setSearch('')}
              className="flex-1 min-w-[200px]"
            />
            <select
              aria-label="Filter questions by subject"
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="px-3.5 py-2 text-sm border border-[#E5E7EF] rounded-xl bg-white text-[#0F172A] focus:outline-none focus:border-[#4F46E5]"
            >
              <option value="">All Assigned Subjects</option>
              {subjects.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </select>
          </FilterBar>

          {questions.length === 0 ? (
            <EmptyState
              icon={Database}
              title="No questions match your filter"
              description="Author a new question on the left or broaden your search filter."
            />
          ) : (
            <div className="space-y-3">
              {questions.map((q) => (
                <div
                  key={q._id}
                  className="p-4 border border-[#E5E7EF] rounded-xl bg-[#FDFDFE] hover:border-[#C7CBE0] transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="font-mono font-semibold text-[#4F46E5]">
                        {q.subjectId?.code || 'SUB'}
                      </span>
                      <span className="text-[#CBD5E1]">·</span>
                      <StatusIndicator label={q.type} tone="primary" />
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
                    <button
                      type="button"
                      onClick={async () => {
                        await api.delete(`/questions/${q._id}`);
                        showToast('Question archived.', 'info');
                        loadData();
                      }}
                      className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#DC2626] hover:bg-red-50 transition-colors cursor-pointer"
                      aria-label="Delete question"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <p className="text-sm font-medium text-[#0F172A] mt-2 leading-relaxed">{q.prompt}</p>
                  {q.options?.length > 0 && (
                    <div className="mt-2.5 grid sm:grid-cols-2 gap-1.5 text-xs">
                      {q.options.map((opt) => {
                        const isCorrect = q.correctAnswers?.includes(opt.label);
                        return (
                          <div
                            key={opt.label}
                            className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 ${
                              isCorrect
                                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800 font-semibold'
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
                  )}
                  {(q.explanation || q.syllabusReference) && (
                    <div className="mt-2 pt-2 border-t border-[#EEF0F6] text-[11px] text-[#64748B] space-y-0.5">
                      {q.explanation && (
                        <p>
                          <strong className="text-[#334155]">Explanation:</strong> {q.explanation}
                        </p>
                      )}
                      {q.syllabusReference && (
                        <p>
                          <strong className="text-[#334155]">Syllabus Ref:</strong> {q.syllabusReference}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
      )}
    </FacultyLayout>
  );
}
