import React, { useCallback, useEffect, useState } from 'react';
import { Sparkles, CheckCircle2, Send, ClipboardCheck } from 'lucide-react';
import { FacultyLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  InputField,
  StatusIndicator,
  TextareaField
} from '../components/ui/index.jsx';
import { api, getErrorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';

export function EvaluationPage() {
  const { showToast } = useToast();
  const [evaluations, setEvaluations] = useState([]);
  const [detail, setDetail] = useState(null);
  const [attempt, setAttempt] = useState(null);
  const [marksMap, setMarksMap] = useState({});
  const [feedbackMap, setFeedbackMap] = useState({});
  const [overallFeedback, setOverallFeedback] = useState('');
  const [saving, setSaving] = useState(false);

  const loadQueue = useCallback(async () => {
    try {
      const res = await api.get('/evaluations');
      setEvaluations(res.data.evaluations || []);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  }, [showToast]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const openEvaluation = async (evalId) => {
    try {
      const res = await api.get(`/evaluations/${evalId}`);
      setDetail(res.data.evaluation);
      setAttempt(res.data.attempt);
      setOverallFeedback(res.data.evaluation.overallFeedback || '');
      const m = {};
      const f = {};
      (res.data.evaluation.items || []).forEach((it) => {
        const qid = it.questionId?._id || it.questionId;
        m[qid] = it.facultyMarks ?? it.autoMarks ?? 0;
        f[qid] = it.facultyFeedback || '';
      });
      setMarksMap(m);
      setFeedbackMap(f);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const requestAIAssist = async (questionId) => {
    try {
      const res = await api.post(`/evaluations/${detail._id}/ai-assist`, { questionId });
      showToast(`Advisory AI suggestion: ${res.data.suggestedMarks} marks. Review and confirm manually.`, 'info');
      openEvaluation(detail._id);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const saveEvaluation = async (finalize = false) => {
    setSaving(true);
    try {
      const items = (detail.items || []).map((it) => {
        const qid = it.questionId?._id || it.questionId;
        return {
          questionId: qid,
          facultyMarks: Number(marksMap[qid] ?? 0),
          facultyFeedback: feedbackMap[qid] || ''
        };
      });
      await api.patch(`/evaluations/${detail._id}`, { items, overallFeedback, finalize });
      showToast(finalize ? 'Evaluation finalized.' : 'Draft marks saved.', 'success');
      loadQueue();
      openEvaluation(detail._id);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const publishExamResults = async (examId) => {
    try {
      const res = await api.post(`/evaluations/exams/${examId}/publish-results`);
      showToast(`Published ${res.data.publishedCount} finalized result(s) to students.`, 'success');
      loadQueue();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  return (
    <FacultyLayout
      title="Evaluations & Result Publishing"
      subtitle="Verify auto-graded objective items, score descriptive responses with optional advisory AI rubrics, and publish results"
    >
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-5">
          <CardHeader
            title={`Submission Queue (${evaluations.length})`}
            subtitle="Select an attempt to inspect answers and finalize marks"
            className="mb-4"
          />
          {evaluations.length === 0 ? (
            <EmptyState
              icon={ClipboardCheck}
              title="No submitted exam attempts yet"
              description="Student examination submissions awaiting verification or manual grading will appear here."
            />
          ) : (
            <div className="space-y-2.5">
              {evaluations.map((ev) => {
                const isActive = detail?._id === ev._id;
                return (
                  <div
                    key={ev._id}
                    className={`p-3.5 border rounded-xl space-y-2.5 transition-colors ${
                      isActive
                        ? 'bg-[#EEF2FF]/60 border-[#4F46E5]/40'
                        : 'bg-[#FDFDFE] border-[#E5E7EF] hover:border-[#C7CBE0]'
                    }`}
                  >
                    <div className="flex justify-between items-start gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-sm text-[#0F172A] truncate">
                          {ev.studentId?.name}
                        </p>
                        <p className="text-xs text-[#64748B] truncate">{ev.examId?.title}</p>
                      </div>
                      <StatusIndicator
                        label={ev.status}
                        tone={
                          ev.status === 'PUBLISHED' || ev.status === 'FINALIZED'
                            ? 'success'
                            : 'primary'
                        }
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs pt-1">
                      <span className="font-mono font-semibold text-[#334155] tabular-nums">
                        Score: {ev.totalMarksAwarded}/{ev.maxTotalMarks}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button size="xs" onClick={() => openEvaluation(ev._id)}>
                          Grade
                        </Button>
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => publishExamResults(ev.examId?._id || ev.examId)}
                        >
                          Publish Exam
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-7">
          {!detail ? (
            <EmptyState
              icon={ClipboardCheck}
              title="No submission selected"
              description="Select a student submission from the queue to review responses, request advisory rubric assistance, and confirm final marks."
            />
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF0F6] pb-4">
                <div className="min-w-0">
                  <h2 className="nexus-card-heading truncate">
                    {detail.studentId?.name} — {detail.examId?.title}
                  </h2>
                  <p className="text-xs text-[#64748B] mt-0.5 font-mono tabular-nums">
                    Status: {detail.status} · Current Total: {detail.totalMarksAwarded}/{detail.maxTotalMarks}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    variant="outline"
                    size="xs"
                    loading={saving}
                    onClick={() => saveEvaluation(false)}
                  >
                    Save Draft
                  </Button>
                  <Button
                    variant="primary"
                    size="xs"
                    icon={CheckCircle2}
                    loading={saving}
                    onClick={() => saveEvaluation(true)}
                  >
                    Finalize Marks
                  </Button>
                </div>
              </div>

              {(detail.items || []).map((item, idx) => {
                const q = item.questionId;
                const qid = q?._id || q;
                const ans = (attempt?.answers || []).find((a) => String(a.questionId) === String(qid));
                return (
                  <div
                    key={qid}
                    className="p-4 border border-[#E5E7EF] rounded-xl bg-[#FDFDFE] space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-[#64748B] tabular-nums">
                        <strong className="text-[#0F172A]">Q{idx + 1}</strong> · {item.questionType} · Max{' '}
                        {item.maxMarks}m
                      </span>
                      {item.requiresManualReview && (
                        <Button
                          variant="ai"
                          size="xs"
                          icon={Sparkles}
                          onClick={() => requestAIAssist(qid)}
                        >
                          Advisory AI Assist
                        </Button>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-[#0F172A] leading-relaxed">{q?.prompt}</p>
                    <div className="p-3 bg-[#F6F7FB] border border-[#EEF0F6] rounded-xl text-xs text-[#334155] leading-relaxed">
                      <strong className="text-[#0F172A]">Student Response:</strong>{' '}
                      {ans?.selectedOptions?.length
                        ? ans.selectedOptions.join(', ')
                        : ans?.textAnswer || ans?.codeAnswer || '(No response)'}
                    </div>
                    {item.aiRationale && (
                      <div className="p-3 nexus-ai-border rounded-xl text-xs text-[#1E1B4B]">
                        <strong>
                          Advisory AI Suggestion ({item.aiSuggestedMarks}/{item.maxMarks}):
                        </strong>{' '}
                        {item.aiRationale}
                      </div>
                    )}
                    <div className="grid sm:grid-cols-3 gap-2.5 pt-1">
                      <InputField
                        id={`marks-${qid}`}
                        label="Awarded Marks"
                        type="number"
                        step="0.5"
                        min={0}
                        max={item.maxMarks}
                        value={marksMap[qid] ?? 0}
                        onChange={(e) => setMarksMap({ ...marksMap, [qid]: e.target.value })}
                        className="font-mono"
                      />
                      <div className="sm:col-span-2">
                        <InputField
                          id={`fb-${qid}`}
                          label="Faculty Feedback"
                          placeholder="Specific rubric comment for student..."
                          value={feedbackMap[qid] ?? ''}
                          onChange={(e) => setFeedbackMap({ ...feedbackMap, [qid]: e.target.value })}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}

              <TextareaField
                id="eval-overall-fb"
                label="Overall Evaluation Remarks"
                rows={2}
                placeholder="Summary remarks visible on published grade report..."
                value={overallFeedback}
                onChange={(e) => setOverallFeedback(e.target.value)}
              />

              <div className="flex justify-end pt-1">
                <Button
                  icon={Send}
                  onClick={() => publishExamResults(detail.examId?._id || detail.examId)}
                >
                  Publish Results for This Examination
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </FacultyLayout>
  );
}
