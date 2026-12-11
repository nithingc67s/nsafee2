import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import Editor from '@monaco-editor/react';
import '../utils/monacoSetup.js';
import {
  Play,
  Send,
  Sparkles,
  CheckCircle2,
  XCircle,
  Clock,
  Cpu,
  Plus,
  RotateCcw,
  Bookmark,
  Trophy,
  BarChart3,
  Award,
  Copy,
  Edit3,
  Archive,
  ShieldCheck,
  Flame,
  Calendar,
  AlertTriangle,
  RefreshCw,
  Loader2
} from 'lucide-react';
import { api, getErrorMessage } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { CodingArenaLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Button,
  Card,
  EmptyState,
  KPICard,
  StatusIndicator
} from '../components/ui/index.jsx';

const VERDICT_TONES = {
  ACCEPTED: 'success',
  PARTIAL_ACCEPTED: 'info',
  WRONG_ANSWER: 'danger',
  RUNTIME_ERROR: 'danger',
  TIME_LIMIT_EXCEEDED: 'warning',
  MEMORY_LIMIT_EXCEEDED: 'warning',
  COMPILATION_ERROR: 'danger',
  UNSUPPORTED_RUNTIME: 'neutral'
};

function draftStorageKey(problemId, language) {
  return `nsafee:code:${problemId}:${language}`;
}

export function CodingArenaPage({ initialProblemId = null } = {}) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isAuthor = user?.role === 'ADMIN' || user?.role === 'FACULTY';

  const [arenaTab, setArenaTab] = useState('practice'); // practice | contests | leaderboard | analytics
  const [runtimeInfo, setRuntimeInfo] = useState({
    provider: 'JUDGE0',
    isolationMode: 'JUDGE0_CE_SANDBOX',
    healthy: null,
    status: 'LOADING',
    error: null,
    languages: {},
    availableLanguages: []
  });
  const [runtimesLoading, setRuntimesLoading] = useState(true);
  const [problems, setProblems] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState(initialProblemId);
  const [detail, setDetail] = useState(null);
  const [submissions, setSubmissions] = useState([]);
  const [difficultyFilter, setDifficultyFilter] = useState('');
  const [bookmarkFilter, setBookmarkFilter] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Editor & execution state
  const [language, setLanguage] = useState('javascript');
  const [code, setCode] = useState('');
  const [customInput, setCustomInput] = useState('');
  const [activeLeftTab, setActiveLeftTab] = useState('description'); // description | editorial | submissions | coach
  const [activeBottomTab, setActiveBottomTab] = useState('results'); // results | custom
  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [execResult, setExecResult] = useState(null);
  const [activeContestId, setActiveContestId] = useState(null);

  // AI Coach
  const [coachLoading, setCoachLoading] = useState(false);
  const [coachResponse, setCoachResponse] = useState(null);

  // Contests, Leaderboard, Analytics
  const [contests, setContests] = useState([]);
  const [contestLeaderboard, setContestLeaderboard] = useState(null);
  const [leaderboard, setLeaderboard] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [contestFormOpen, setContestFormOpen] = useState(false);
  const [contestForm, setContestForm] = useState({
    title: '',
    description: '',
    subjectId: '',
    problemIds: [],
    durationMinutes: 90
  });

  // Authoring Modal
  const [authorModalOpen, setAuthorModalOpen] = useState(false);
  const [editingProblemId, setEditingProblemId] = useState(null);
  const [newProblem, setNewProblem] = useState({
    title: '',
    subjectId: '',
    unitTitle: '',
    difficulty: 'MEDIUM',
    points: 30,
    tags: 'Algorithms',
    description: '',
    inputFormat: '',
    outputFormat: '',
    expectedComplexity: '',
    editorial: '',
    status: 'PUBLISHED',
    isDailyChallenge: false,
    sampleInput: '2 3',
    sampleOutput: '5',
    hiddenInput: '10 20',
    hiddenOutput: '30',
    hiddenWeight: 2
  });

  const codeRef = useRef(code);
  codeRef.current = code;

  const availableLanguages = useMemo(() => {
    return Object.entries(runtimeInfo.languages || {})
      .filter(([, meta]) => Boolean(meta?.available))
      .map(([key, meta]) => ({
        ...meta,
        id: meta.id || key,
        label: meta.label || meta.displayName || key,
        monacoLanguage: meta.monacoLanguage || key
      }));
  }, [runtimeInfo]);

  const judgeReady = runtimeInfo.healthy !== false && availableLanguages.length > 0;

  const loadRuntimes = useCallback(async (forceRefresh = false) => {
    setRuntimesLoading(true);
    try {
      const res = await api.get('/coding/runtimes', {
        params: forceRefresh ? { refresh: 'true' } : undefined
      });
      setRuntimeInfo(
        res.data || {
          provider: 'JUDGE0',
          isolationMode: 'JUDGE0_CE_SANDBOX',
          healthy: false,
          status: 'OFFLINE',
          error: 'Execution engine did not return runtime data.',
          languages: {},
          availableLanguages: []
        }
      );
    } catch (err) {
      setRuntimeInfo({
        provider: 'JUDGE0',
        isolationMode: 'JUDGE0_CE_SANDBOX',
        healthy: false,
        status: 'OFFLINE',
        error: getErrorMessage(err),
        languages: {},
        availableLanguages: []
      });
    } finally {
      setRuntimesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (availableLanguages.length > 0 && !availableLanguages.some((l) => l.id === language)) {
      const nextLang = availableLanguages[0].id;
      setLanguage(nextLang);
      if (detail) {
        const savedDraft = localStorage.getItem(draftStorageKey(detail._id, nextLang));
        setCode(savedDraft || detail.starterCode?.[nextLang] || '');
      }
    }
  }, [availableLanguages, language, detail]);

  const loadProblems = useCallback(async () => {
    setLoading(true);
    try {
      const [probRes, subjRes] = await Promise.all([
        api.get('/coding/problems', {
          params: {
            difficulty: difficultyFilter || undefined,
            bookmarked: bookmarkFilter ? 'true' : undefined,
            search: searchQuery || undefined
          }
        }),
        api.get('/academics/subjects')
      ]);
      const list = probRes.data.problems || [];
      setProblems(list);
      const subjs = subjRes.data.subjects || [];
      setSubjects(subjs);
      if (subjs[0]?._id) {
        setNewProblem((prev) => (prev.subjectId ? prev : { ...prev, subjectId: subjs[0]._id }));
        setContestForm((prev) => (prev.subjectId ? prev : { ...prev, subjectId: subjs[0]._id }));
      }
      setSelectedId((prev) => {
        if (prev && list.some((p) => p._id === prev)) return prev;
        return list[0]?._id || null;
      });
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [difficultyFilter, bookmarkFilter, searchQuery, showToast]);

  useEffect(() => {
    loadRuntimes();
  }, [loadRuntimes]);

  useEffect(() => {
    loadProblems();
  }, [loadProblems]);

  const loadProblemDetail = useCallback(
    async (id) => {
      if (!id) {
        setDetail(null);
        setSubmissions([]);
        return;
      }
      try {
        const res = await api.get(`/coding/problems/${id}`);
        const prob = res.data.problem;
        setDetail(prob);
        setSubmissions(res.data.submissions || []);
        setExecResult(null);
        setCoachResponse(null);
        const savedDraft = localStorage.getItem(draftStorageKey(id, language));
        setCode(savedDraft || prob?.starterCode?.[language] || '');
      } catch (err) {
        showToast(getErrorMessage(err), 'error');
      }
    },
    [language, showToast]
  );

  useEffect(() => {
    if (selectedId) loadProblemDetail(selectedId);
  }, [selectedId, loadProblemDetail]);

  const handleCodeChange = (val) => {
    const next = val ?? '';
    setCode(next);
    if (selectedId) {
      try {
        localStorage.setItem(draftStorageKey(selectedId, language), next);
      } catch {
        // Ignore storage quota errors
      }
    }
  };

  const handleLanguageChange = (nextLang) => {
    setLanguage(nextLang);
    if (detail) {
      const savedDraft = localStorage.getItem(draftStorageKey(detail._id, nextLang));
      setCode(savedDraft || detail.starterCode?.[nextLang] || '');
    }
  };

  const handleResetStarter = () => {
    if (!detail) return;
    localStorage.removeItem(draftStorageKey(detail._id, language));
    setCode(detail.starterCode?.[language] || '');
    showToast('Restored starter template.', 'info');
  };

  const handleRun = useCallback(
    async (useCustom = false) => {
      if (!selectedId || !judgeReady) return;
      setRunning(true);
      setActiveBottomTab('results');
      try {
        const res = await api.post(`/coding/problems/${selectedId}/run`, {
          language,
          code: codeRef.current,
          customInput: useCustom ? customInput : undefined
        });
        setExecResult(res.data);
      } catch (err) {
        showToast(getErrorMessage(err), 'error');
      } finally {
        setRunning(false);
      }
    },
    [selectedId, judgeReady, language, customInput, showToast]
  );

  const handleSubmit = useCallback(async () => {
    if (!selectedId || !judgeReady) return;
    setSubmitting(true);
    setActiveBottomTab('results');
    try {
      const res = await api.post(`/coding/problems/${selectedId}/submit`, {
        language,
        code: codeRef.current,
        contestId: activeContestId
      });
      const sub = res.data.submission;
      setExecResult(sub);
      setSubmissions((prev) => [sub, ...prev]);
      if (sub.verdict === 'ACCEPTED') {
        showToast(`Accepted (${sub.passedCount}/${sub.totalCount} test cases).`, 'success');
        loadProblems();
        loadProblemDetail(selectedId);
      } else if (sub.verdict === 'PARTIAL_ACCEPTED') {
        showToast(`Partial Accepted (${sub.score}/${sub.maxScore} weighted points).`, 'info');
      } else {
        showToast(`Verdict: ${sub.verdict.replace(/_/g, ' ')}`, 'warning');
      }
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSubmitting(false);
    }
  }, [selectedId, judgeReady, language, activeContestId, showToast, loadProblems, loadProblemDetail]);

  // Keyboard shortcuts: Ctrl/Cmd+Enter -> Run, Ctrl/Cmd+Shift+Enter -> Submit
  useEffect(() => {
    if (arenaTab !== 'practice') return undefined;
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        if (e.shiftKey) {
          if (!submitting) handleSubmit();
        } else if (!running) {
          handleRun(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [arenaTab, running, submitting, handleRun, handleSubmit]);

  const handleToggleBookmark = async (probId) => {
    try {
      const res = await api.post(`/coding/problems/${probId}/bookmark`);
      setProblems((prev) =>
        prev.map((p) => (p._id === probId ? { ...p, isBookmarked: res.data.bookmarked } : p))
      );
      if (detail?._id === probId) {
        setDetail((prev) => (prev ? { ...prev, isBookmarked: res.data.bookmarked } : prev));
      }
      showToast(res.data.bookmarked ? 'Problem bookmarked.' : 'Bookmark removed.', 'info');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleAskCoach = async (mode) => {
    if (!selectedId) return;
    setCoachLoading(true);
    setActiveLeftTab('coach');
    try {
      const res = await api.post(`/coding/problems/${selectedId}/ai-coach`, {
        language,
        code,
        mode,
        lastError: execResult?.errorOutput || ''
      });
      setCoachResponse(res.data);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setCoachLoading(false);
    }
  };

  const openCreateModal = () => {
    setEditingProblemId(null);
    setNewProblem({
      title: '',
      subjectId: subjects[0]?._id || '',
      unitTitle: '',
      difficulty: 'MEDIUM',
      points: 30,
      tags: 'Algorithms',
      description: '',
      inputFormat: '',
      outputFormat: '',
      expectedComplexity: '',
      editorial: '',
      status: 'PUBLISHED',
      isDailyChallenge: false,
      sampleInput: '2 3',
      sampleOutput: '5',
      hiddenInput: '10 20',
      hiddenOutput: '30',
      hiddenWeight: 2
    });
    setAuthorModalOpen(true);
  };

  const openEditModal = () => {
    if (!detail) return;
    const sampleTc = (detail.testCases || []).find((t) => !t.isHidden) || detail.testCases?.[0];
    const hiddenTc = (detail.testCases || []).find((t) => t.isHidden);
    setEditingProblemId(detail._id);
    setNewProblem({
      title: detail.title || '',
      subjectId: detail.subjectId?._id || detail.subjectId || subjects[0]?._id || '',
      unitTitle: detail.unitTitle || '',
      difficulty: detail.difficulty || 'MEDIUM',
      points: detail.points || 20,
      tags: (detail.tags || []).join(', '),
      description: detail.description || '',
      inputFormat: detail.inputFormat || '',
      outputFormat: detail.outputFormat || '',
      expectedComplexity: detail.expectedComplexity || '',
      editorial: detail.editorial || '',
      status: detail.status || 'PUBLISHED',
      isDailyChallenge: Boolean(detail.isDailyChallenge),
      sampleInput: sampleTc?.input || '',
      sampleOutput: sampleTc?.expectedOutput || '',
      hiddenInput: hiddenTc?.input || '',
      hiddenOutput: hiddenTc?.expectedOutput || '',
      hiddenWeight: hiddenTc?.weight || 2
    });
    setAuthorModalOpen(true);
  };

  const handleSaveProblem = async (e) => {
    e.preventDefault();
    try {
      const testCases = [
        { input: newProblem.sampleInput, expectedOutput: newProblem.sampleOutput, isHidden: false, weight: 1 }
      ];
      if (newProblem.hiddenInput.trim() && newProblem.hiddenOutput.trim()) {
        testCases.push({
          input: newProblem.hiddenInput,
          expectedOutput: newProblem.hiddenOutput,
          isHidden: true,
          weight: Number(newProblem.hiddenWeight) || 2
        });
      }

      const payload = {
        title: newProblem.title,
        subjectId: newProblem.subjectId,
        unitTitle: newProblem.unitTitle,
        difficulty: newProblem.difficulty,
        points: Number(newProblem.points),
        tags: newProblem.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        description: newProblem.description,
        inputFormat: newProblem.inputFormat,
        outputFormat: newProblem.outputFormat,
        expectedComplexity: newProblem.expectedComplexity,
        editorial: newProblem.editorial,
        status: newProblem.status,
        isDailyChallenge: newProblem.isDailyChallenge,
        testCases
      };

      if (editingProblemId) {
        await api.patch(`/coding/problems/${editingProblemId}`, payload);
        showToast('Coding problem updated.', 'success');
      } else {
        const res = await api.post('/coding/problems', payload);
        setSelectedId(res.data.problem._id);
        showToast('Coding problem created.', 'success');
      }
      setAuthorModalOpen(false);
      loadProblems();
      if (editingProblemId) loadProblemDetail(editingProblemId);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleDuplicateProblem = async () => {
    if (!detail) return;
    try {
      const res = await api.post(`/coding/problems/${detail._id}/duplicate`);
      showToast('Duplicated problem as Draft.', 'success');
      loadProblems();
      setSelectedId(res.data.problem._id);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleTogglePublish = async () => {
    if (!detail) return;
    const nextStatus = detail.status === 'PUBLISHED' ? 'DRAFT' : 'PUBLISHED';
    try {
      await api.patch(`/coding/problems/${detail._id}`, { status: nextStatus });
      showToast(`Problem marked as ${nextStatus}.`, 'success');
      loadProblems();
      loadProblemDetail(detail._id);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleArchiveProblem = async () => {
    if (!detail) return;
    try {
      await api.delete(`/coding/problems/${detail._id}`);
      showToast('Problem archived.', 'info');
      loadProblems();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  // Load Secondary Tabs on demand
  useEffect(() => {
    if (arenaTab === 'contests') {
      api.get('/coding/contests').then((r) => setContests(r.data.contests || [])).catch(() => {});
    } else if (arenaTab === 'leaderboard') {
      api.get('/coding/leaderboard').then((r) => setLeaderboard(r.data.leaderboard || [])).catch(() => {});
    } else if (arenaTab === 'analytics') {
      api.get('/coding/analytics/me').then((r) => setAnalytics(r.data)).catch(() => {});
    }
  }, [arenaTab]);

  const handleCreateContest = async (e) => {
    e.preventDefault();
    try {
      const now = new Date();
      const end = new Date(now.getTime() + Number(contestForm.durationMinutes || 90) * 60000);
      await api.post('/coding/contests', {
        ...contestForm,
        startTime: now.toISOString(),
        endTime: end.toISOString()
      });
      showToast('Coding contest created.', 'success');
      setContestFormOpen(false);
      const res = await api.get('/coding/contests');
      setContests(res.data.contests || []);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleRegisterContest = async (contestId) => {
    try {
      await api.post(`/coding/contests/${contestId}/register`);
      showToast('Registered for coding contest.', 'success');
      const res = await api.get('/coding/contests');
      setContests(res.data.contests || []);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleInspectContestLeaderboard = async (contestId) => {
    try {
      const res = await api.get(`/coding/contests/${contestId}/leaderboard`);
      setContestLeaderboard(res.data);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const currentLangMeta = availableLanguages.find((l) => l.id === language) || availableLanguages[0];
  const solvedCount = useMemo(() => problems.filter((p) => p.userStatus === 'SOLVED').length, [problems]);

  return (
    <CodingArenaLayout
      title="Coding Arena"
      subtitle="Secure Judge0 CE multi-language sandbox (JavaScript, Java, Python, C, C++), weighted test judging, contests, and AI Coaching"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <StatusIndicator
            label={
              runtimesLoading
                ? 'Checking Judge0…'
                : runtimeInfo.healthy === false || availableLanguages.length === 0
                  ? 'Judge0 CE Offline'
                  : runtimeInfo.provider === 'JUDGE0'
                    ? `Judge0 CE Online${runtimeInfo.version ? ` · v${runtimeInfo.version}` : ''}`
                    : 'Isolated OS Worker'
            }
            tone={
              runtimesLoading
                ? 'neutral'
                : runtimeInfo.healthy === false || availableLanguages.length === 0
                  ? 'danger'
                  : 'success'
            }
          />
          <StatusIndicator label={`${solvedCount}/${problems.length} Solved`} tone="primary" />
          {isAuthor && (
            <Button variant="primary" size="sm" icon={Plus} onClick={openCreateModal}>
              New Problem
            </Button>
          )}
        </div>
      }
    >
      {/* Top Arena Mode Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="inline-flex bg-white border border-[#E5E7EF] rounded-xl p-1 gap-1">
          {[
            { id: 'practice', label: 'Practice Workspace', icon: ShieldCheck },
            { id: 'contests', label: 'Contests', icon: Calendar },
            { id: 'leaderboard', label: 'Leaderboard', icon: Trophy },
            { id: 'analytics', label: 'My Analytics', icon: BarChart3 }
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setArenaTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  arenaTab === tab.id
                    ? 'bg-[#4F46E5] text-white'
                    : 'text-[#64748B] hover:text-[#0F172A] hover:bg-[#F6F7FB]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {activeContestId && arenaTab === 'practice' && (
          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-[#EEF2FF] border border-indigo-200 text-xs text-[#4F46E5] font-semibold">
            <Award className="w-3.5 h-3.5" />
            <span>Submitting inside active Contest</span>
            <button
              type="button"
              onClick={() => setActiveContestId(null)}
              className="underline ml-1 cursor-pointer"
            >
              Exit Contest Mode
            </button>
          </div>
        )}
      </div>

      {arenaTab === 'practice' && (
        <>
          {!runtimesLoading && !judgeReady && (
            <div className="mb-4 p-4 rounded-xl border border-amber-200 bg-amber-50/90 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Code Execution Engine (Judge0 CE) Unavailable</p>
                  <p className="text-amber-800 mt-0.5">
                    {runtimeInfo.error ||
                      'No supported languages were returned by Judge0 CE. Start the Judge0 container and retry to run or submit code.'}
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                icon={RefreshCw}
                loading={runtimesLoading}
                onClick={() => loadRuntimes(true)}
              >
                Retry Connection
              </Button>
            </div>
          )}

          {loading ? (
            <Card className="py-12 text-center text-sm text-[#64748B]">Loading Coding Arena...</Card>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left Problem List */}
              <div className="lg:col-span-3 space-y-3">
                <Card padding="p-4">
                  <div className="space-y-2 mb-3">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search problems or tags..."
                      className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-lg"
                    />
                    <div className="flex items-center gap-1.5">
                      <select
                        value={difficultyFilter}
                        onChange={(e) => setDifficultyFilter(e.target.value)}
                        className="flex-1 text-xs border border-[#E2E8F0] rounded-md px-2 py-1 bg-white text-[#0F172A]"
                      >
                        <option value="">All Difficulty</option>
                        <option value="EASY">Easy</option>
                        <option value="MEDIUM">Medium</option>
                        <option value="HARD">Hard</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => setBookmarkFilter((b) => !b)}
                        className={`px-2 py-1 text-xs rounded-md border flex items-center gap-1 cursor-pointer ${
                          bookmarkFilter
                            ? 'bg-indigo-50 border-[#4F46E5] text-[#4F46E5] font-semibold'
                            : 'border-[#E2E8F0] text-[#64748B]'
                        }`}
                      >
                        <Bookmark className="w-3 h-3" /> Saved
                      </button>
                    </div>
                  </div>

                  {problems.length === 0 ? (
                    <EmptyState title="No problems found" description="Try clearing your filters or create a problem." />
                  ) : (
                    <div className="space-y-1.5 max-h-[600px] overflow-y-auto pr-1">
                      {problems.map((p, idx) => {
                        const active = p._id === selectedId;
                        return (
                          <button
                            key={p._id || `prob-${idx}`}
                            type="button"
                            onClick={() => setSelectedId(p._id)}
                            className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                              active
                                ? 'bg-indigo-50/70 border-[#4F46E5]'
                                : 'bg-white border-[#E2E8F0] hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-[#0F172A] truncate">
                                {p.isDailyChallenge ? '★ ' : ''}
                                {p.title}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                {p.isBookmarked && <Bookmark className="w-3 h-3 text-[#4F46E5] fill-[#4F46E5]" />}
                                {p.userStatus === 'SOLVED' && (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" />
                                )}
                              </div>
                            </div>
                            <div className="flex items-center justify-between mt-1.5 text-[11px] text-[#64748B]">
                              <span
                                className={`font-semibold ${
                                  p.difficulty === 'EASY'
                                    ? 'text-[#10B981]'
                                    : p.difficulty === 'MEDIUM'
                                      ? 'text-[#F59E0B]'
                                      : 'text-[#EF4444]'
                                }`}
                              >
                                {p.difficulty}
                              </span>
                              <span>
                                {p.status !== 'PUBLISHED' ? `${p.status} · ` : ''}
                                {p.points} pts
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </Card>
              </div>

              {/* Main Split IDE */}
              <div className="lg:col-span-9 grid grid-cols-1 xl:grid-cols-12 gap-5">
                {/* Problem Statement / Editorial / Submissions / AI Coach */}
                <Card padding="p-0" className="xl:col-span-5 flex flex-col overflow-hidden max-h-[760px]">
                  <div className="flex border-b border-[#E2E8F0] px-2 pt-2 bg-[#F8FAFC] overflow-x-auto">
                    {[
                      { id: 'description', label: 'Problem' },
                      { id: 'editorial', label: 'Editorial' },
                      { id: 'submissions', label: `Submissions (${submissions.length})` },
                      { id: 'coach', label: 'AI Coach' }
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setActiveLeftTab(t.id)}
                        className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                          activeLeftTab === t.id
                            ? 'border-[#4F46E5] text-[#4F46E5]'
                            : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  <div className="p-5 overflow-y-auto flex-1 space-y-4 text-sm">
                    {!detail ? (
                      <EmptyState title="Select a problem" description="Choose a coding challenge from the left list." />
                    ) : activeLeftTab === 'description' ? (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h2 className="text-lg font-bold text-[#0F172A]">{detail.title}</h2>
                            <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs text-[#64748B]">
                              <StatusIndicator
                                label={detail.difficulty}
                                tone={
                                  detail.difficulty === 'EASY'
                                    ? 'success'
                                    : detail.difficulty === 'MEDIUM'
                                      ? 'warning'
                                      : 'danger'
                                }
                              />
                              <span>{detail.subjectId?.code}</span>
                              <span>· {detail.points} pts</span>
                              <span>· {detail.timeLimitMs}ms</span>
                              {detail.status && detail.status !== 'PUBLISHED' && (
                                <StatusIndicator label={detail.status} tone="neutral" />
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleToggleBookmark(detail._id)}
                            title="Bookmark Problem"
                            className="p-1.5 rounded-lg border border-[#E2E8F0] text-[#64748B] hover:text-[#4F46E5] cursor-pointer"
                          >
                            <Bookmark
                              className={`w-4 h-4 ${detail.isBookmarked ? 'text-[#4F46E5] fill-[#4F46E5]' : ''}`}
                            />
                          </button>
                        </div>

                        {isAuthor && (
                          <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#E2E8F0]">
                            <Button size="sm" variant="secondary" icon={Edit3} onClick={openEditModal}>
                              Edit
                            </Button>
                            <Button size="sm" variant="secondary" onClick={handleTogglePublish}>
                              {detail.status === 'PUBLISHED' ? 'Unpublish' : 'Publish'}
                            </Button>
                            <Button size="sm" variant="secondary" icon={Copy} onClick={handleDuplicateProblem}>
                              Duplicate
                            </Button>
                            <Button size="sm" variant="ghost" icon={Archive} onClick={handleArchiveProblem}>
                              Archive
                            </Button>
                          </div>
                        )}

                        <p className="text-[#0F172A] leading-relaxed whitespace-pre-line">{detail.description}</p>

                        {detail.inputFormat && (
                          <div>
                            <h4 className="nexus-label mb-1">Input Format</h4>
                            <p className="text-xs text-[#64748B] whitespace-pre-line">{detail.inputFormat}</p>
                          </div>
                        )}

                        {detail.outputFormat && (
                          <div>
                            <h4 className="nexus-label mb-1">Output Format</h4>
                            <p className="text-xs text-[#64748B] whitespace-pre-line">{detail.outputFormat}</p>
                          </div>
                        )}

                        {detail.expectedComplexity && (
                          <div className="px-3 py-2 rounded-lg bg-slate-50 border border-[#E2E8F0] text-xs text-[#0F172A]">
                            <span className="font-semibold">Target Complexity:</span> {detail.expectedComplexity}
                          </div>
                        )}

                        {(detail.constraints || []).length > 0 && (
                          <div>
                            <h4 className="nexus-label mb-1">Constraints</h4>
                            <ul className="list-disc pl-5 text-xs text-[#64748B] space-y-1 font-mono">
                              {detail.constraints.map((c, idx) => (
                                <li key={idx}>{c}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        <div>
                          <h4 className="nexus-label mb-2">
                            Sample Test Cases ({detail.totalTestCases} total incl. hidden)
                          </h4>
                          <div className="space-y-2.5">
                            {(detail.testCases || [])
                              .filter((tc) => !tc.isHidden)
                              .map((tc, idx) => (
                                <div
                                  key={idx}
                                  className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-mono space-y-1.5"
                                >
                                  <div className="flex justify-between text-[11px] font-sans text-[#64748B]">
                                    <span>Sample #{idx + 1}</span>
                                    <span>Weight: {tc.weight || 1}x</span>
                                  </div>
                                  <div>
                                    <span className="text-[#64748B] font-sans font-semibold">Input:</span>
                                    <pre className="mt-0.5 text-[#0F172A] whitespace-pre-wrap">{tc.input}</pre>
                                  </div>
                                  <div>
                                    <span className="text-[#64748B] font-sans font-semibold">Expected:</span>
                                    <pre className="mt-0.5 text-[#10B981] whitespace-pre-wrap">{tc.expectedOutput}</pre>
                                  </div>
                                  {tc.explanation && (
                                    <p className="font-sans text-[#64748B]">{tc.explanation}</p>
                                  )}
                                </div>
                              ))}
                          </div>
                        </div>
                      </>
                    ) : activeLeftTab === 'editorial' ? (
                      <div className="space-y-3">
                        <h3 className="text-sm font-bold text-[#0F172A]">Official Solution Editorial</h3>
                        {detail.editorialLocked ? (
                          <div className="p-4 rounded-lg bg-slate-50 border border-[#E2E8F0] text-xs text-[#64748B]">
                            Submit an Accepted solution to unlock the official editorial and complexity analysis.
                          </div>
                        ) : detail.editorial ? (
                          <div className="p-4 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-sm text-[#0F172A] leading-relaxed whitespace-pre-line">
                            {detail.editorial}
                          </div>
                        ) : (
                          <EmptyState title="No editorial attached" description="Faculty can add an editorial in problem settings." />
                        )}
                      </div>
                    ) : activeLeftTab === 'submissions' ? (
                      submissions.length === 0 ? (
                        <EmptyState title="No submissions yet" description="Submit your solution to record evaluated runs." />
                      ) : (
                        <div className="space-y-2">
                          {submissions.map((sub, idx) => (
                            <div
                              key={sub._id || `sub-${idx}`}
                              className="p-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] space-y-1"
                            >
                              <div className="flex items-center justify-between">
                                <StatusIndicator
                                  label={sub.verdict.replace(/_/g, ' ')}
                                  tone={VERDICT_TONES[sub.verdict] || 'neutral'}
                                />
                                <span className="text-[11px] font-mono text-[#64748B]">
                                  {sub.language} · {sub.executionTimeMs}ms
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-xs text-[#64748B]">
                                <span>
                                  {sub.passedCount}/{sub.totalCount} cases · Score {sub.score ?? sub.passedCount}/
                                  {sub.maxScore ?? sub.totalCount}
                                </span>
                                <span>{new Date(sub.createdAt).toLocaleTimeString()}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )
                    ) : (
                      <div className="space-y-4">
                        <div className="p-3.5 rounded-lg border border-indigo-200 bg-gradient-to-r from-indigo-50/70 to-cyan-50/50">
                          <div className="flex items-center gap-2 text-xs font-semibold text-[#4F46E5] mb-1">
                            <Sparkles className="w-3.5 h-3.5 text-[#06B6D4]" />
                            <span>AI Coding Coach (Advisory)</span>
                          </div>
                          <p className="text-xs text-[#64748B]">
                            Request Socratic hints, complexity feedback, or debugging guidance on your current code.
                          </p>
                          <div className="flex flex-wrap gap-2 mt-3">
                            <Button size="sm" variant="secondary" loading={coachLoading} onClick={() => handleAskCoach('hint')}>
                              Get Hint
                            </Button>
                            <Button size="sm" variant="secondary" loading={coachLoading} onClick={() => handleAskCoach('debug')}>
                              Explain Error
                            </Button>
                            <Button size="sm" variant="secondary" loading={coachLoading} onClick={() => handleAskCoach('review')}>
                              Review Complexity
                            </Button>
                          </div>
                        </div>

                        {coachResponse && (
                          <div className="space-y-3 p-4 rounded-lg border border-[#E2E8F0] bg-white">
                            <p className="text-sm text-[#0F172A] leading-relaxed">
                              {coachResponse.guidance || coachResponse.summary}
                            </p>
                            {(coachResponse.complexityAnalysis || coachResponse.complexityAssessment) && (
                              <div className="text-xs font-mono text-[#4F46E5] bg-indigo-50/60 px-3 py-2 rounded-md">
                                Complexity: {coachResponse.complexityAnalysis || coachResponse.complexityAssessment}
                              </div>
                            )}
                            {coachResponse.nextStepHint && (
                              <p className="text-xs text-[#0F172A]">
                                <strong>Next step:</strong> {coachResponse.nextStepHint}
                              </p>
                            )}
                            {((coachResponse.edgeCases || coachResponse.hints) || []).length > 0 && (
                              <div>
                                <p className="nexus-label mb-1">Edge Cases &amp; Guidance</p>
                                <ul className="list-disc pl-4 text-xs text-[#64748B] space-y-1">
                                  {(coachResponse.edgeCases || coachResponse.hints).map((h, i) => (
                                    <li key={i}>{h}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </Card>

                {/* Editor & Execution Console */}
                <div className="xl:col-span-7 flex flex-col gap-4">
                  <Card padding="p-0" className="overflow-hidden flex flex-col">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[#111827] text-white border-b border-slate-800">
                      <div className="flex items-center gap-2">
                        <select
                          aria-label="Programming Language"
                          value={availableLanguages.some((l) => l.id === language) ? language : ''}
                          disabled={availableLanguages.length === 0}
                          onChange={(e) => handleLanguageChange(e.target.value)}
                          className="text-xs font-mono bg-[#1E293B] text-white border border-slate-700 rounded-md px-2.5 py-1.5 disabled:opacity-50"
                        >
                          {availableLanguages.length === 0 ? (
                            <option value="">No Judge0 runtimes available</option>
                          ) : (
                            availableLanguages.map((lang, idx) => (
                              <option key={lang.id || `lang-${idx}`} value={lang.id}>
                                {lang.label}
                              </option>
                            ))
                          )}
                        </select>
                        <button
                          type="button"
                          onClick={handleResetStarter}
                          title="Reset to starter code"
                          className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                        <span className="hidden sm:inline text-[11px] text-slate-400 font-mono">
                          Autosaved · Ctrl+Enter Run
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={Play}
                          loading={running}
                          disabled={!judgeReady || submitting}
                          onClick={() => handleRun(false)}
                        >
                          Run Code
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          icon={Send}
                          loading={submitting}
                          disabled={!judgeReady || running}
                          onClick={handleSubmit}
                        >
                          Submit
                        </Button>
                      </div>
                    </div>

                    <div className="h-[380px] bg-[#0F172A]">
                      <Editor
                        height="380px"
                        language={currentLangMeta?.monacoLanguage || 'javascript'}
                        theme="vs-dark"
                        value={code}
                        onChange={handleCodeChange}
                        options={{
                          fontFamily: "'JetBrains Mono', monospace",
                          fontSize: 13,
                          minimap: { enabled: false },
                          scrollBeyondLastLine: false,
                          padding: { top: 14, bottom: 14 },
                          automaticLayout: true
                        }}
                      />
                    </div>
                  </Card>

                  {/* Console Output & Custom Input */}
                  <Card padding="p-0" className="overflow-hidden">
                    <div className="flex items-center justify-between px-4 pt-2 border-b border-[#E2E8F0] bg-[#F8FAFC]">
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setActiveBottomTab('results')}
                          className={`px-3 py-2 text-xs font-semibold border-b-2 cursor-pointer ${
                            activeBottomTab === 'results'
                              ? 'border-[#4F46E5] text-[#4F46E5]'
                              : 'border-transparent text-[#64748B]'
                          }`}
                        >
                          Execution Output
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveBottomTab('custom')}
                          className={`px-3 py-2 text-xs font-semibold border-b-2 cursor-pointer ${
                            activeBottomTab === 'custom'
                              ? 'border-[#4F46E5] text-[#4F46E5]'
                              : 'border-transparent text-[#64748B]'
                          }`}
                        >
                          Custom Input
                        </button>
                      </div>
                      {execResult && (
                        <div className="flex items-center gap-3 pb-1 text-xs font-mono text-[#64748B]">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" /> {execResult.executionTimeMs || 0}ms
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Cpu className="w-3.5 h-3.5" /> {execResult.memoryKb || 0}KB
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="p-4">
                      {activeBottomTab === 'custom' ? (
                        <div className="space-y-3">
                          <textarea
                            rows={3}
                            value={customInput}
                            onChange={(e) => setCustomInput(e.target.value)}
                            placeholder="Enter custom stdin test input..."
                            className="w-full p-2.5 text-xs font-mono border border-[#E2E8F0] rounded-lg"
                          />
                          <Button
                            size="sm"
                            variant="secondary"
                            icon={Play}
                            loading={running}
                            disabled={!judgeReady || submitting}
                            onClick={() => handleRun(true)}
                          >
                            Run With Custom Input
                          </Button>
                        </div>
                      ) : running || submitting ? (
                        <div className="flex items-center gap-2.5 py-4 text-xs text-[#4F46E5] font-medium">
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>
                            {submitting
                              ? 'Submitting code to Judge0 CE and evaluating all visible & hidden test cases...'
                              : 'Executing code in Judge0 CE sandbox and polling results...'}
                          </span>
                        </div>
                      ) : !execResult ? (
                        <p className="text-xs text-[#64748B]">
                          Click <strong>Run Code</strong> to verify against sample cases, or <strong>Submit</strong> to evaluate against all visible and hidden weighted test cases.
                        </p>
                      ) : (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <StatusIndicator
                                label={execResult.verdict?.replace(/_/g, ' ') || 'EVALUATED'}
                                tone={VERDICT_TONES[execResult.verdict] || 'neutral'}
                              />
                              {execResult.provider && (
                                <span className="text-[11px] font-mono text-[#64748B] px-2 py-0.5 rounded bg-[#F1F5F9]">
                                  {execResult.provider === 'JUDGE0' ? 'Judge0 CE' : execResult.provider}
                                </span>
                              )}
                            </div>
                            <span className="text-xs font-semibold text-[#0F172A]">
                              {execResult.passedCount}/{execResult.totalCount} cases passed
                              {execResult.maxScore ? ` · Weighted Score: ${execResult.score}/${execResult.maxScore}` : ''}
                            </span>
                          </div>

                          {execResult.errorOutput && (
                            <pre className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-mono text-red-700 whitespace-pre-wrap">
                              {execResult.errorOutput}
                            </pre>
                          )}

                          {(execResult.testResults || []).length > 0 && (
                            <div className="space-y-2 max-h-48 overflow-y-auto">
                              {execResult.testResults.map((tr, idx) => (
                                <div
                                  key={`tc-${tr.caseIndex ?? idx}-${idx}`}
                                  className="p-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-mono"
                                >
                                  <div className="flex items-center justify-between mb-1">
                                    <span className="font-sans font-semibold text-[#0F172A] flex items-center gap-1.5">
                                      {tr.passed ? (
                                        <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" />
                                      ) : (
                                        <XCircle className="w-3.5 h-3.5 text-[#EF4444]" />
                                      )}
                                      Case #{tr.caseIndex} {tr.isHidden ? '(Hidden)' : '(Sample)'} · {tr.weight || 1}x
                                      {tr.statusDescription ? ` · ${tr.statusDescription}` : ''}
                                    </span>
                                    <span className="text-[#64748B]">
                                      {tr.executionTimeMs}ms{tr.memoryKb ? ` · ${tr.memoryKb}KB` : ''}
                                    </span>
                                  </div>
                                  {!tr.isHidden && (
                                    <div className="grid sm:grid-cols-2 gap-2 text-[11px]">
                                      <div>
                                        <span className="text-[#64748B] font-sans">Expected: </span>
                                        <span className="text-[#0F172A]">{tr.expectedOutput || '(custom)'}</span>
                                      </div>
                                      <div>
                                        <span className="text-[#64748B] font-sans">Output: </span>
                                        <span className={tr.passed ? 'text-[#10B981]' : 'text-[#EF4444]'}>
                                          {tr.actualOutput || tr.error || '(empty)'}
                                        </span>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </Card>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* CONTESTS TAB */}
      {arenaTab === 'contests' && (
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-[#0F172A]">Coding Contests</h2>
              <p className="text-xs text-[#64748B]">Timed competitive programming assessments linked to your subjects</p>
            </div>
            {isAuthor && (
              <Button variant="primary" size="sm" icon={Plus} onClick={() => setContestFormOpen((v) => !v)}>
                {contestFormOpen ? 'Close Form' : 'Create Contest'}
              </Button>
            )}
          </div>

          {contestFormOpen && isAuthor && (
            <Card>
              <form onSubmit={handleCreateContest} className="grid sm:grid-cols-2 gap-3 text-sm">
                <input
                  required
                  placeholder="Contest Title"
                  value={contestForm.title}
                  onChange={(e) => setContestForm({ ...contestForm, title: e.target.value })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg"
                />
                <select
                  required
                  value={contestForm.subjectId}
                  onChange={(e) => setContestForm({ ...contestForm, subjectId: e.target.value })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg bg-white"
                >
                  {subjects.map((s, idx) => (
                    <option key={s._id || `csubj-${idx}`} value={s._id}>{s.code} — {s.name}</option>
                  ))}
                </select>
                <input
                  type="number"
                  min={15}
                  max={360}
                  value={contestForm.durationMinutes}
                  onChange={(e) => setContestForm({ ...contestForm, durationMinutes: Number(e.target.value) })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg"
                  placeholder="Duration (minutes)"
                />
                <input
                  placeholder="Description"
                  value={contestForm.description}
                  onChange={(e) => setContestForm({ ...contestForm, description: e.target.value })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg"
                />
                <div className="sm:col-span-2">
                  <p className="nexus-label mb-1.5">Select Problems</p>
                  <div className="flex flex-wrap gap-2">
                    {problems.map((p, idx) => {
                      const checked = contestForm.problemIds.includes(p._id);
                      return (
                        <button
                          key={p._id || `cprob-${idx}`}
                          type="button"
                          onClick={() =>
                            setContestForm((prev) => ({
                              ...prev,
                              problemIds: checked
                                ? prev.problemIds.filter((id) => id !== p._id)
                                : [...prev.problemIds, p._id]
                            }))
                          }
                          className={`px-2.5 py-1 rounded-md text-xs border cursor-pointer ${
                            checked
                              ? 'bg-[#4F46E5] text-white border-[#4F46E5]'
                              : 'bg-white text-[#0F172A] border-[#E2E8F0]'
                          }`}
                        >
                          {p.title}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="sm:col-span-2 flex justify-end">
                  <Button type="submit" variant="primary" size="sm">Launch Contest</Button>
                </div>
              </form>
            </Card>
          )}

          {contests.length === 0 ? (
            <Card>
              <EmptyState title="No coding contests scheduled" description="Faculty or Admins can launch timed contests from this panel." />
            </Card>
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {contests.map((c, idx) => (
                <Card key={c._id || `contest-${idx}`} className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-[#0F172A]">{c.title}</h3>
                      <p className="text-xs text-[#64748B] mt-0.5">{c.subjectId?.code} · {c.durationMinutes} min · {c.registeredCount} registered</p>
                    </div>
                    <StatusIndicator label={c.status} tone={c.status === 'ACTIVE' ? 'success' : 'info'} />
                  </div>
                  {c.description && <p className="text-xs text-[#64748B]">{c.description}</p>}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {user?.role === 'STUDENT' && !c.isRegistered && (
                      <Button size="sm" variant="primary" onClick={() => handleRegisterContest(c._id)}>
                        Register
                      </Button>
                    )}
                    {(c.problemIds || []).length > 0 && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setActiveContestId(c._id);
                          setSelectedId(c.problemIds[0]._id || c.problemIds[0]);
                          setArenaTab('practice');
                        }}
                      >
                        Enter Contest ({c.problemIds.length} Problems)
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => handleInspectContestLeaderboard(c._id)}>
                      Standings
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}

          {contestLeaderboard && (
            <Card>
              <h3 className="text-sm font-bold text-[#0F172A] mb-3">
                Contest Standings — {contestLeaderboard.contestTitle}
              </h3>
              {(contestLeaderboard.leaderboard || []).length === 0 ? (
                <p className="text-xs text-[#64748B]">No submissions recorded in this contest yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#64748B]">
                      <tr>
                        <th className="py-2 px-3">Rank</th>
                        <th className="py-2 px-3">Student</th>
                        <th className="py-2 px-3">Points</th>
                        <th className="py-2 px-3">Submissions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {contestLeaderboard.leaderboard.map((row, idx) => (
                        <tr key={row.studentId || `clb-${idx}`}>
                          <td className="py-2 px-3 font-bold">#{row.rank}</td>
                          <td className="py-2 px-3 font-medium text-[#0F172A]">{row.name}</td>
                          <td className="py-2 px-3 font-semibold text-[#4F46E5]">{row.totalPoints}</td>
                          <td className="py-2 px-3">{row.submissions}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {/* LEADERBOARD TAB */}
      {arenaTab === 'leaderboard' && (
        <Card>
          <h2 className="text-lg font-bold text-[#0F172A] mb-1">Coding Arena Leaderboard</h2>
          <p className="text-xs text-[#64748B] mb-4">Ranked by weighted score across your authorized subjects</p>
          {leaderboard.length === 0 ? (
            <EmptyState title="No evaluated submissions yet" description="Submit solutions in Practice Workspace to appear on the leaderboard." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs text-[#64748B]">
                  <tr>
                    <th className="py-2.5 px-3">Rank</th>
                    <th className="py-2.5 px-3">Student</th>
                    <th className="py-2.5 px-3">Points</th>
                    <th className="py-2.5 px-3">Solved</th>
                    <th className="py-2.5 px-3">Acceptance</th>
                    <th className="py-2.5 px-3">Avg Runtime</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {leaderboard.map((row, idx) => (
                    <tr key={row.studentId || `lb-${idx}`}>
                      <td className="py-2.5 px-3 font-bold text-[#0F172A]">#{row.rank}</td>
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-[#0F172A]">{row.name}</p>
                        {row.rollNumber && <p className="text-xs text-[#64748B]">{row.rollNumber}</p>}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-[#4F46E5]">{row.totalPoints}</td>
                      <td className="py-2.5 px-3">{row.solvedCount}</td>
                      <td className="py-2.5 px-3">{row.acceptanceRate}%</td>
                      <td className="py-2.5 px-3 font-mono text-xs">{row.avgTimeMs}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* ANALYTICS TAB */}
      {arenaTab === 'analytics' && (
        <div className="space-y-5">
          {!analytics ? (
            <Card className="py-12 text-center text-sm text-[#64748B]">Computing coding analytics...</Card>
          ) : (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                <KPICard label="Problems Solved" value={analytics.summary.solvedProblems} icon={CheckCircle2} tone="success" />
                <KPICard label="Total Points" value={analytics.summary.totalPoints} icon={Trophy} tone="primary" />
                <KPICard label="Acceptance Rate" value={`${analytics.summary.acceptanceRate}%`} icon={BarChart3} tone="info" />
                <KPICard label="Submissions" value={analytics.summary.totalSubmissions} icon={Send} tone="neutral" />
                <KPICard label="Active Streak" value={`${analytics.summary.streakDays}d`} icon={Flame} tone="warning" />
              </div>

              <div className="grid md:grid-cols-2 gap-5">
                <Card>
                  <h3 className="text-sm font-bold text-[#0F172A] mb-3">Solved by Difficulty</h3>
                  <div className="space-y-2.5 text-sm">
                    {['EASY', 'MEDIUM', 'HARD'].map((diff) => (
                      <div key={diff} className="flex items-center justify-between">
                        <span className="text-[#64748B] font-medium">{diff}</span>
                        <span className="font-bold text-[#0F172A]">{analytics.difficultySolved?.[diff] || 0}</span>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card>
                  <h3 className="text-sm font-bold text-[#0F172A] mb-3">Language &amp; Topic Mastery</h3>
                  <div className="space-y-2 text-xs">
                    {(analytics.languageDistribution || []).map((l, idx) => (
                      <div key={l.language || `ld-${idx}`} className="flex items-center justify-between py-1 border-b border-[#E2E8F0]">
                        <span className="font-mono uppercase text-[#0F172A]">{l.language}</span>
                        <span className="font-semibold text-[#4F46E5]">{l.count} runs</span>
                      </div>
                    ))}
                    {(analytics.topicMastery || []).length > 0 && (
                      <div className="pt-2 flex flex-wrap gap-1.5">
                        {analytics.topicMastery.map((t, idx) => (
                          <span key={t.tag || `tm-${idx}`} className="px-2 py-1 rounded bg-slate-100 text-[#0F172A] font-medium">
                            {t.tag}: {t.solved}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </Card>
              </div>
            </>
          )}
        </div>
      )}

      {/* Faculty / Admin Create or Edit Problem Modal */}
      {authorModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0A0F1C]/60 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E5E7EF] shadow-[var(--nexus-shadow-lg)] w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6">
            <h3 className="text-lg font-bold text-[#0F172A] mb-4">
              {editingProblemId ? 'Edit Coding Problem' : 'Author Coding Problem'}
            </h3>
            <form onSubmit={handleSaveProblem} className="space-y-3 text-sm">
              <div className="grid sm:grid-cols-2 gap-3">
                <input
                  required
                  placeholder="Problem Title"
                  value={newProblem.title}
                  onChange={(e) => setNewProblem({ ...newProblem, title: e.target.value })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg"
                />
                <select
                  required
                  value={newProblem.subjectId}
                  onChange={(e) => setNewProblem({ ...newProblem, subjectId: e.target.value })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg bg-white"
                >
                  {subjects.map((s, idx) => (
                    <option key={s._id || `asubj-${idx}`} value={s._id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid sm:grid-cols-4 gap-3">
                <select
                  value={newProblem.difficulty}
                  onChange={(e) => setNewProblem({ ...newProblem, difficulty: e.target.value })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg bg-white"
                >
                  <option value="EASY">Easy</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HARD">Hard</option>
                </select>
                <select
                  value={newProblem.status}
                  onChange={(e) => setNewProblem({ ...newProblem, status: e.target.value })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg bg-white"
                >
                  <option value="PUBLISHED">Published</option>
                  <option value="DRAFT">Draft</option>
                  <option value="ARCHIVED">Archived</option>
                </select>
                <input
                  type="number"
                  min={5}
                  max={200}
                  value={newProblem.points}
                  onChange={(e) => setNewProblem({ ...newProblem, points: Number(e.target.value) })}
                  placeholder="Points"
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg"
                />
                <input
                  placeholder="Tags (comma-separated)"
                  value={newProblem.tags}
                  onChange={(e) => setNewProblem({ ...newProblem, tags: e.target.value })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg"
                />
              </div>

              <textarea
                required
                rows={3}
                placeholder="Problem statement..."
                value={newProblem.description}
                onChange={(e) => setNewProblem({ ...newProblem, description: e.target.value })}
                className="w-full px-3 py-2 border border-[#E2E8F0] rounded-lg"
              />

              <div className="grid sm:grid-cols-2 gap-3">
                <input
                  placeholder="Expected Complexity (e.g., O(n) time, O(1) space)"
                  value={newProblem.expectedComplexity}
                  onChange={(e) => setNewProblem({ ...newProblem, expectedComplexity: e.target.value })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg"
                />
                <label className="flex items-center gap-2 text-xs font-medium text-[#0F172A] px-2">
                  <input
                    type="checkbox"
                    checked={newProblem.isDailyChallenge}
                    onChange={(e) => setNewProblem({ ...newProblem, isDailyChallenge: e.target.checked })}
                  />
                  Mark as Daily Challenge
                </label>
              </div>

              <textarea
                rows={2}
                placeholder="Official Editorial (unlocked after solve)..."
                value={newProblem.editorial}
                onChange={(e) => setNewProblem({ ...newProblem, editorial: e.target.value })}
                className="w-full px-3 py-2 border border-[#E2E8F0] rounded-lg"
              />

              <div className="grid sm:grid-cols-2 gap-3">
                <textarea
                  required
                  rows={2}
                  placeholder="Sample Input (Weight 1x)"
                  value={newProblem.sampleInput}
                  onChange={(e) => setNewProblem({ ...newProblem, sampleInput: e.target.value })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg font-mono text-xs"
                />
                <textarea
                  required
                  rows={2}
                  placeholder="Sample Expected Output"
                  value={newProblem.sampleOutput}
                  onChange={(e) => setNewProblem({ ...newProblem, sampleOutput: e.target.value })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg font-mono text-xs"
                />
              </div>

              <div className="grid sm:grid-cols-3 gap-3">
                <textarea
                  rows={2}
                  placeholder="Hidden Input"
                  value={newProblem.hiddenInput}
                  onChange={(e) => setNewProblem({ ...newProblem, hiddenInput: e.target.value })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg font-mono text-xs"
                />
                <textarea
                  rows={2}
                  placeholder="Hidden Expected Output"
                  value={newProblem.hiddenOutput}
                  onChange={(e) => setNewProblem({ ...newProblem, hiddenOutput: e.target.value })}
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg font-mono text-xs"
                />
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={newProblem.hiddenWeight}
                  onChange={(e) => setNewProblem({ ...newProblem, hiddenWeight: Number(e.target.value) })}
                  placeholder="Hidden Weight"
                  className="px-3 py-2 border border-[#E2E8F0] rounded-lg text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
                <Button type="button" variant="secondary" onClick={() => setAuthorModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary">
                  {editingProblemId ? 'Save Changes' : 'Create Problem'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </CodingArenaLayout>
  );
}

export function CodingCatalogPage() {
  return <CodingArenaPage />;
}

export function CodingProblemArenaPage() {
  const { id } = useParams();
  return <CodingArenaPage initialProblemId={id || null} />;
}
