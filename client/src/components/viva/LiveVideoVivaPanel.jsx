import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CalendarClock,
  Copy,
  ExternalLink,
  Radio,
  ShieldCheck,
  Video
} from 'lucide-react';
import { api, getErrorMessage } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  InputField,
  SelectField,
  StatusIndicator
} from '../ui/index.jsx';

export function FacultyLiveVideoSection({
  subjects = [],
  allStudents = [],
  liveVivas = [],
  onCreated = () => {}
}) {
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [policy, setPolicy] = useState({
    liveVivaEnabled: true,
    aiLedVivaEnabled: false,
    vivaRecordingAuthorized: false,
    livekitConfigured: false
  });
  const [enrolledStudents, setEnrolledStudents] = useState([]);
  const [exams, setExams] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    subjectId: '',
    studentId: '',
    examId: '',
    title: '',
    topicsText: '',
    vivaMode: 'AI_ASSISTED',
    durationMinutes: 20,
    maxTotalScore: 40,
    instructions: '',
    waitingRoomEnabled: false,
    recordingRequested: false
  });

  useEffect(() => {
    Promise.all([
      api.get('/ai/viva/config/policy').catch(() => ({ data: { policy: {} } })),
      api.get('/exams').catch(() => ({ data: { exams: [] } }))
    ]).then(([pRes, eRes]) => {
      setPolicy((prev) => ({ ...prev, ...(pRes.data?.policy || {}) }));
      setExams(eRes.data?.exams || []);
    });
  }, []);

  useEffect(() => {
    if (!form.subjectId) {
      setEnrolledStudents([]);
      return;
    }
    let cancelled = false;
    api
      .get(`/ai/viva/subjects/${form.subjectId}/students`)
      .then((res) => {
        if (!cancelled) setEnrolledStudents(res.data?.students || []);
      })
      .catch(() => {
        if (!cancelled) setEnrolledStudents([]);
      });
    return () => {
      cancelled = true;
    };
  }, [form.subjectId]);

  const studentOptions = enrolledStudents.length > 0 ? enrolledStudents : allStudents;

  const subjectExams = useMemo(() => {
    if (!form.subjectId) return exams;
    return exams.filter((ex) => String(ex.subjectId?._id || ex.subjectId) === String(form.subjectId));
  }, [exams, form.subjectId]);

  const createLiveViva = async (startNow) => {
    if (!form.subjectId) {
      showToast('Select a subject for the Live Video Viva.', 'warning');
      return;
    }
    if (!form.studentId) {
      showToast('Select an enrolled student for the Live Video Viva.', 'warning');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        subjectId: form.subjectId,
        studentId: form.studentId,
        examId: form.examId || undefined,
        title: form.title.trim() || 'Live Video Viva Examination',
        topics: form.topicsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        vivaMode: form.vivaMode,
        durationMinutes: Number(form.durationMinutes) || 20,
        maxTotalScore: Number(form.maxTotalScore) || 40,
        instructions: form.instructions.trim(),
        waitingRoomEnabled: Boolean(form.waitingRoomEnabled),
        recordingRequested: Boolean(form.recordingRequested),
        startNow: Boolean(startNow)
      };
      const res = await api.post('/ai/viva/live-video', payload);
      const created = res.data?.viva;
      showToast(
        startNow
          ? 'Live Video Viva room started! Entering room...'
          : 'Live Video Viva scheduled and student notified.',
        'success'
      );
      setForm((prev) => ({ ...prev, title: '', topicsText: '', instructions: '' }));
      await onCreated();
      if (startNow && created?._id) {
        navigate(`/faculty/viva/room/${created._id}`);
      }
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const copyInviteLink = (vivaId) => {
    const link = `${window.location.origin}/student/viva/room/${vivaId}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(link).then(() => {
        showToast('Student Live Viva room link copied to clipboard.', 'success');
      }).catch(() => {
        showToast(`Room link: ${link}`, 'info');
      });
    } else {
      showToast(`Room link: ${link}`, 'info');
    }
  };

  if (policy.liveVivaEnabled === false) {
    return null;
  }

  return (
    <Card className="border-[var(--nexus-sky-border)] bg-gradient-to-br from-white via-white to-sky-50/40 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <Video className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[var(--nexus-text)] flex items-center gap-2">
              Live Video Viva with Teacher
              <StatusIndicator
                label={policy.livekitConfigured ? 'LiveKit WebRTC' : 'Real-Time WebRTC'}
                tone="sky"
              />
            </h2>
            <p className="text-xs text-[var(--nexus-text-secondary)]">
              Conduct genuine two-way audio &amp; video viva examinations with waiting room admission, live AI assistance, and audited faculty marking.
            </p>
          </div>
        </div>
      </div>

      <div className="grid lg:grid-cols-12 gap-5 items-start">
        {/* Scheduler Form */}
        <div className="lg:col-span-7 p-4 rounded-xl bg-white border border-[var(--nexus-border)] space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <SelectField
              id="live-viva-sub"
              label="Subject"
              value={form.subjectId}
              onChange={(e) => setForm({ ...form, subjectId: e.target.value, studentId: '', examId: '' })}
            >
              <option value="">Select Subject</option>
              {subjects.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </SelectField>

            <SelectField
              id="live-viva-student"
              label="Enrolled Student"
              value={form.studentId}
              onChange={(e) => setForm({ ...form, studentId: e.target.value })}
            >
              <option value="">Select Student</option>
              {studentOptions.map((st) => (
                <option key={st._id} value={st._id}>
                  {st.name} {st.rollNumber ? `(${st.rollNumber})` : `(${st.email})`}
                </option>
              ))}
            </SelectField>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <InputField
              id="live-viva-title"
              label="Viva Session Title"
              placeholder="e.g., CS301 Mid-Term Live Oral Defense"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
            <InputField
              id="live-viva-topics"
              label="Topics (comma-separated)"
              placeholder="e.g., AVL Trees, Graph Algorithms, Hashing"
              value={form.topicsText}
              onChange={(e) => setForm({ ...form, topicsText: e.target.value })}
            />
          </div>

          <div className="grid sm:grid-cols-4 gap-3">
            <SelectField
              id="live-viva-mode"
              label="Viva Mode"
              value={form.vivaMode}
              onChange={(e) => setForm({ ...form, vivaMode: e.target.value })}
            >
              <option value="AI_ASSISTED">AI-Assisted Faculty</option>
              <option value="FACULTY_LED">Faculty-Led Only</option>
              {policy.aiLedVivaEnabled && <option value="AI_LED">AI-Led Viva</option>}
            </SelectField>

            <InputField
              id="live-viva-duration"
              label="Duration (min)"
              type="number"
              min={5}
              max={120}
              value={form.durationMinutes}
              onChange={(e) => setForm({ ...form, durationMinutes: e.target.value })}
            />

            <InputField
              id="live-viva-max-score"
              label="Max Marks"
              type="number"
              min={5}
              max={200}
              value={form.maxTotalScore}
              onChange={(e) => setForm({ ...form, maxTotalScore: e.target.value })}
            />

            <SelectField
              id="live-viva-exam"
              label="Link to Exam (Optional)"
              value={form.examId}
              onChange={(e) => setForm({ ...form, examId: e.target.value })}
            >
              <option value="">Standalone Viva Result</option>
              {subjectExams.map((ex) => (
                <option key={ex._id} value={ex._id}>
                  {ex.title}
                </option>
              ))}
            </SelectField>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[var(--nexus-text)]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                id="live-viva-waiting-room"
                data-testid="live-viva-waiting-room-toggle"
                type="checkbox"
                checked={form.waitingRoomEnabled}
                onChange={(e) => setForm({ ...form, waitingRoomEnabled: e.target.checked })}
                className="accent-[var(--nexus-primary)]"
              />
              <span className="font-medium flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                Enable Waiting Room (Require Faculty Admission)
              </span>
            </label>

            {policy.vivaRecordingAuthorized && (
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  id="live-viva-recording"
                  type="checkbox"
                  checked={form.recordingRequested}
                  onChange={(e) => setForm({ ...form, recordingRequested: e.target.checked })}
                  className="accent-[var(--nexus-primary)]"
                />
                <span>Request Consented Recording</span>
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[var(--nexus-border)]">
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={submitting}
              data-testid="schedule-live-viva-btn"
              onClick={() => createLiveViva(false)}
            >
              <CalendarClock className="w-4 h-4" />
              Schedule Live Viva
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={submitting}
              data-testid="start-live-viva-btn"
              onClick={() => createLiveViva(true)}
            >
              <Radio className="w-4 h-4" />
              Start Live Video Viva Now
            </Button>
          </div>
        </div>

        {/* Live Video Sessions Queue */}
        <div className="lg:col-span-5 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
              Live Video Viva Rooms ({liveVivas.length})
            </h3>
          </div>

          {liveVivas.length === 0 ? (
            <div className="p-5 rounded-xl bg-white border border-dashed border-[var(--nexus-border-strong)] text-center text-xs text-[var(--nexus-text-secondary)]">
              No live video viva sessions yet. Schedule or start one on the left.
            </div>
          ) : (
            <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
              {liveVivas.map((v) => {
                const isEnded = ['COMPLETED', 'REVIEWED', 'CANCELLED', 'MISSED'].includes(v.status);
                return (
                  <div
                    key={v._id}
                    className="p-3 rounded-xl bg-white border border-[var(--nexus-border)] space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-xs text-[var(--nexus-text)] truncate">{v.title}</p>
                        <p className="text-[11px] text-[var(--nexus-text-secondary)] truncate">
                          {v.studentId?.name || 'Student'} · {v.subjectId?.code} ·{' '}
                          <span className="font-mono">{v.roomCode}</span>
                        </p>
                      </div>
                      <StatusIndicator
                        label={v.status}
                        tone={v.status === 'LIVE' ? 'danger' : v.status === 'REVIEWED' ? 'teal' : 'sky'}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        {v.meetingConfig?.waitingRoomEnabled && (
                          <StatusIndicator label="Waiting Room" tone="indigo" />
                        )}
                        {v.facultyFinalScore !== null && v.facultyFinalScore !== undefined && (
                          <span className="font-mono font-semibold text-emerald-700">
                            {v.facultyFinalScore}/{v.maxTotalScore}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {!isEnded && (
                          <button
                            type="button"
                            onClick={() => copyInviteLink(v._id)}
                            className="p-1.5 rounded-lg border border-[var(--nexus-border)] text-[var(--nexus-text-secondary)] hover:text-[var(--nexus-text)] cursor-pointer"
                            title="Copy student join link"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <Button
                          size="xs"
                          variant={v.status === 'LIVE' ? 'primary' : 'outline'}
                          onClick={() => navigate(`/faculty/viva/room/${v._id}`)}
                        >
                          <ExternalLink className="w-3 h-3" />
                          {isEnded ? 'View Summary' : 'Enter Room'}
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

export function StudentLiveVideoSection({ liveVivas = [] }) {
  const navigate = useNavigate();
  if (!Array.isArray(liveVivas) || liveVivas.length === 0) return null;

  return (
    <Card className="border-[var(--nexus-sky-border)] bg-gradient-to-br from-white via-white to-indigo-50/40 space-y-3">
      <CardHeader
        title={`Live Video Viva with Teacher (${liveVivas.length})`}
        subtitle="Join your scheduled real-time two-way audio & video examination room"
      />
      <div className="grid md:grid-cols-2 gap-3">
        {liveVivas.map((v) => {
          const isEnded = ['COMPLETED', 'REVIEWED', 'CANCELLED', 'MISSED'].includes(v.status);
          return (
            <div
              key={v._id}
              className="p-3.5 rounded-xl bg-white border border-[var(--nexus-border)] flex flex-wrap items-center justify-between gap-3"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[11px] font-semibold text-[var(--nexus-primary)]">
                    {v.subjectId?.code}
                  </span>
                  <StatusIndicator
                    label={v.status}
                    tone={v.status === 'LIVE' ? 'danger' : v.published ? 'teal' : 'sky'}
                  />
                  {v.meetingConfig?.waitingRoomEnabled && !isEnded && (
                    <StatusIndicator label="Waiting Room" tone="indigo" />
                  )}
                </div>
                <p className="font-semibold text-sm text-[var(--nexus-text)] truncate">{v.title}</p>
                <p className="text-[11px] text-[var(--nexus-text-secondary)]">
                  Examiner: {v.facultyId?.name || 'Faculty'} · {v.durationMinutes || 20} min · Room{' '}
                  <span className="font-mono">{v.roomCode}</span>
                </p>
                {v.published && v.facultyFinalScore !== null && v.facultyFinalScore !== undefined && (
                  <p className="text-xs font-semibold text-emerald-700 font-mono">
                    Official Score: {v.facultyFinalScore} / {v.maxTotalScore}
                  </p>
                )}
              </div>

              {!isEnded ? (
                <Button
                  size="sm"
                  variant="primary"
                  data-testid={`student-join-viva-${v._id}`}
                  onClick={() => navigate(`/student/viva/room/${v._id}`)}
                >
                  <Video className="w-4 h-4" />
                  Join Live Viva
                </Button>
              ) : (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => navigate(`/student/viva/room/${v._id}`)}
                >
                  View Result
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
