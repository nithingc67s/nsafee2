import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  Send,
  BookOpen,
  History,
  Plus,
  Trash2,
  CheckCircle2,
  XCircle,
  HelpCircle,
  FileText,
  Calendar,
  TrendingUp,
  Lock,
  Layers
} from 'lucide-react';
import { api, getErrorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';
import { Card, CardHeader, StatusIndicator } from './ui/index.jsx';

const MODE_PRESETS = [
  {
    id: 'ASK_SYLLABUS',
    label: 'Syllabus Q&A',
    icon: BookOpen,
    defaultPrompt: 'Explain the most important syllabus concepts I should master for this subject.'
  },
  {
    id: 'EXPLAIN_CONCEPT',
    label: 'Explain Concept',
    icon: HelpCircle,
    defaultPrompt: 'Explain the hardest core concept from this subject step-by-step with an example.'
  },
  {
    id: 'PRACTICE_MCQ',
    label: 'Practice MCQs',
    icon: Layers,
    defaultPrompt: 'Generate 3 syllabus-aligned practice MCQs with explanations to test my understanding.'
  },
  {
    id: 'SUMMARIZE',
    label: 'Summarize Notes',
    icon: FileText,
    defaultPrompt: 'Summarize the key definitions, principles, and takeaways from my uploaded course notes.'
  },
  {
    id: 'REVISION_PLAN',
    label: 'Revision Plan',
    icon: Calendar,
    defaultPrompt: 'Build a structured 7-day examination revision plan covering my syllabus modules.'
  },
  {
    id: 'RECOMMEND_TOPICS',
    label: 'Weak Topics',
    icon: TrendingUp,
    defaultPrompt: 'Based on my published assessment performance and syllabus, which topics should I prioritize?'
  }
];

function PracticeMcqCard({ mcq, index, onAskExplain }) {
  const [selected, setSelected] = useState('');
  const [showExp, setShowExp] = useState(false);

  const correctLetter = String(mcq.correctAnswer || '').trim().toUpperCase().slice(0, 1);
  const isAnswered = Boolean(selected);
  const isCorrect = selected === correctLetter;

  return (
    <div className="p-3.5 rounded-xl bg-white border border-[#E5E7EF] space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono font-bold text-[#4F46E5]">Practice Q{index + 1}</span>
        <div className="flex items-center gap-1.5 text-[10px] font-mono text-[#64748B]">
          {mcq.topic && <span>{mcq.topic}</span>}
          {mcq.difficulty && <StatusIndicator label={mcq.difficulty} tone="neutral" />}
        </div>
      </div>

      <p className="text-xs sm:text-sm font-semibold text-[#0F172A] leading-relaxed">{mcq.prompt}</p>

      <div className="grid sm:grid-cols-2 gap-1.5">
        {(mcq.options || []).map((opt) => {
          const letter = String(opt.label || '').trim().toUpperCase();
          const chosen = selected === letter;
          const rightOption = letter === correctLetter;
          let cls = 'bg-[#F6F7FB] border-[#E5E7EF] text-[#334155] hover:border-[#4F46E5]';
          if (isAnswered) {
            if (rightOption) {
              cls = 'bg-emerald-50 border-emerald-300 text-emerald-900 font-semibold';
            } else if (chosen && !rightOption) {
              cls = 'bg-red-50 border-red-300 text-red-900 font-semibold';
            } else {
              cls = 'bg-[#F8FAFC] border-[#EEF0F6] text-[#94A3B8]';
            }
          }
          return (
            <button
              key={letter}
              type="button"
              onClick={() => {
                setSelected(letter);
                setShowExp(true);
              }}
              className={`text-left px-2.5 py-2 rounded-lg border transition-colors flex items-center gap-1.5 cursor-pointer ${cls}`}
            >
              {isAnswered && rightOption && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
              {isAnswered && chosen && !rightOption && <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />}
              <span>
                <strong className="font-mono">{letter}.</strong> {opt.text}
              </span>
            </button>
          );
        })}
      </div>

      {isAnswered && (
        <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
          <span className={`font-semibold ${isCorrect ? 'text-emerald-700' : 'text-red-700'}`}>
            {isCorrect
              ? 'Correct answer!'
              : `Incorrect — correct option is ${correctLetter}.`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowExp((prev) => !prev)}
              className="text-[11px] font-semibold text-[#475569] hover:text-[#0F172A] cursor-pointer"
            >
              {showExp ? 'Hide Explanation' : 'Show Explanation'}
            </button>
            <button
              type="button"
              onClick={() =>
                onAskExplain({
                  prompt: mcq.prompt,
                  options: mcq.options,
                  correctAnswer: correctLetter,
                  selectedAnswer: selected
                })
              }
              className="text-[11px] font-semibold text-[#4F46E5] hover:underline cursor-pointer"
            >
              Explain in depth →
            </button>
          </div>
        </div>
      )}

      {showExp && mcq.explanation && (
        <div className="p-2.5 rounded-lg bg-[#F6F7FB] border border-[#EEF0F6] text-xs text-[#334155]">
          <strong className="text-[#0F172A]">Explanation:</strong> {mcq.explanation}
        </div>
      )}
    </div>
  );
}

export function StudentAIAssistant() {
  const { showToast } = useToast();
  const [contextLoading, setContextLoading] = useState(true);
  const [subjects, setSubjects] = useState([]);
  const [subjectId, setSubjectId] = useState('');
  const [activeExamRestricted, setActiveExamRestricted] = useState(false);
  const [activeExamTitle, setActiveExamTitle] = useState('');
  const [conversations, setConversations] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [showHistory, setShowHistory] = useState(false);

  const [mode, setMode] = useState('ASK_SYLLABUS');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const messagesEndRef = useRef(null);

  const loadContext = useCallback(async () => {
    setContextLoading(true);
    try {
      const res = await api.get('/rag/student-assistant/context');
      const data = res.data || {};
      const subs = data.subjects || [];
      setSubjects(subs);
      setSubjectId((prev) => prev || subs[0]?._id || '');
      setActiveExamRestricted(Boolean(data.activeExamRestricted));
      setActiveExamTitle(data.activeExamTitle || '');
      setConversations(data.conversations || []);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setContextLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  useEffect(() => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [messages, sending]);

  const loadConversation = async (convId) => {
    try {
      const res = await api.get(`/rag/conversations/${convId}`);
      const conv = res.data.conversation;
      setActiveConversationId(conv._id);
      if (conv.subjectId?._id || conv.subjectId) {
        setSubjectId(String(conv.subjectId?._id || conv.subjectId));
      }
      setMessages(conv.messages || []);
      setShowHistory(false);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleDeleteConversation = async (convId, e) => {
    e.stopPropagation();
    try {
      await api.delete(`/rag/conversations/${convId}`);
      setConversations((prev) => prev.filter((c) => c._id !== convId));
      if (activeConversationId === convId) {
        setActiveConversationId(null);
        setMessages([]);
      }
      showToast('Chat session deleted.', 'info');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const sendMessage = async ({ customQuery, customMode, mcqContext = null } = {}) => {
    const queryText = String(customQuery ?? input).trim();
    const effectiveMode = customMode || mode;
    if (!queryText || !subjectId || sending) return;

    const optimisticUserMsg = {
      _id: `local-${Date.now()}`,
      role: 'user',
      mode: effectiveMode,
      content: queryText
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);
    if (!customQuery) setInput('');
    setSending(true);

    try {
      const res = await api.post('/rag/student-assistant', {
        subjectId,
        mode: effectiveMode,
        query: queryText,
        conversationId: activeConversationId,
        mcqContext
      });
      const data = res.data;
      setActiveConversationId(data.conversationId);
      setMessages((prev) => [
        ...prev,
        {
          _id: data.messageId || `ast-${Date.now()}`,
          role: 'assistant',
          mode: data.mode,
          content: data.answer,
          practiceMcqs: data.practiceMcqs || [],
          citations: data.citations || [],
          followUpSuggestions: data.followUpSuggestions || [],
          searchMode: data.searchMode
        }
      ]);
      // Refresh sidebar conversation history silently
      api
        .get('/rag/student-assistant/context')
        .then((ctxRes) => setConversations(ctxRes.data?.conversations || []))
        .catch(() => {});
    } catch (err) {
      const msg = getErrorMessage(err);
      showToast(msg, 'error');
      setMessages((prev) => [
        ...prev,
        {
          _id: `err-${Date.now()}`,
          role: 'assistant',
          content: msg,
          citations: [],
          isError: true
        }
      ]);
    } finally {
      setSending(false);
    }
  };

  const selectedSubject = subjects.find((s) => String(s._id) === String(subjectId));

  return (
    <Card tone="violet" className="overflow-hidden">
      <div className="h-1 -mx-5 -mt-5 mb-4 nexus-ai-bar-violet" />
      <CardHeader
        title="AI Academic Assistant"
        subtitle="Grounded strictly in your enrolled NSAFEE syllabus, authorized faculty notes, and your own published performance"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select enrolled subject for AI assistant"
              value={subjectId}
              onChange={(e) => {
                setSubjectId(e.target.value);
                setActiveConversationId(null);
                setMessages([]);
              }}
              className="px-3 py-1.5 text-xs font-semibold border border-[var(--nexus-border)] rounded-xl bg-white text-[var(--nexus-text)] max-w-[230px]"
            >
              {subjects.length === 0 && <option value="">No Enrolled Subjects</option>}
              {subjects.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.code} — {s.name} ({s.authorizedResourceCount || 0} docs)
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setShowHistory((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-xl border border-[var(--nexus-border)] bg-white hover:bg-[var(--nexus-bg)] text-[var(--nexus-text-strong)] cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              History ({conversations.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveConversationId(null);
                setMessages([]);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-xl bg-[var(--nexus-ai-violet-soft)] hover:bg-violet-100 text-[var(--nexus-ai-violet-text)] border border-[var(--nexus-ai-violet-border)] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> New Chat
            </button>
          </div>
        }
        className="mb-4"
      />

      {activeExamRestricted ? (
        <div className="p-5 rounded-xl bg-[var(--nexus-amber-soft)] border border-[var(--nexus-amber-border)] flex items-start gap-3">
          <Lock className="w-5 h-5 text-[var(--nexus-amber-strong)] shrink-0 mt-0.5" />
          <div className="text-xs text-amber-900 space-y-1">
            <p className="font-bold text-sm">Academic Integrity Restriction Active</p>
            <p>
              The AI Academic Assistant is paused while you have an active examination attempt in progress
              {activeExamTitle ? ` (${activeExamTitle})` : ''}. Submit your examination to resume study assistance.
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Quick Mode Selector */}
          <div className="flex flex-wrap gap-1.5">
            {MODE_PRESETS.map((preset) => {
              const Icon = preset.icon;
              const active = mode === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setMode(preset.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--nexus-ai-violet)] border-[var(--nexus-ai-violet)] text-white shadow-xs'
                      : 'bg-[var(--nexus-bg)] border-[var(--nexus-border)] text-[var(--nexus-text-secondary)] hover:border-[var(--nexus-ai-violet-border)] hover:text-[var(--nexus-ai-violet-text)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="grid lg:grid-cols-12 gap-4">
            {/* Optional Persistent Chat History Panel */}
            {showHistory && (
              <div className="lg:col-span-4 border border-[var(--nexus-border)] rounded-xl bg-[var(--nexus-bg)] p-3 max-h-[420px] overflow-y-auto space-y-2">
                <p className="text-xs font-bold text-[var(--nexus-text)] px-1">Saved Study Conversations</p>
                {conversations.length === 0 ? (
                  <p className="text-xs text-[var(--nexus-text-secondary)] px-1 py-4">No past conversations yet.</p>
                ) : (
                  conversations.map((c) => (
                    <div
                      key={c._id}
                      onClick={() => loadConversation(c._id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => e.key === 'Enter' && loadConversation(c._id)}
                      className={`p-2.5 rounded-lg border text-xs cursor-pointer flex items-start justify-between gap-2 ${
                        activeConversationId === c._id
                          ? 'bg-white border-[var(--nexus-ai-violet)]'
                          : 'bg-white/80 border-[var(--nexus-border)] hover:border-[var(--nexus-ai-violet-border)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-[var(--nexus-text)] truncate">{c.title}</p>
                        <p className="text-[11px] text-[var(--nexus-text-secondary)] font-mono">
                          {c.subjectId?.code || 'SUB'} · {c.messageCount || 0} msgs
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteConversation(c._id, e)}
                        className="p-1 text-slate-400 hover:text-[var(--nexus-coral-strong)] cursor-pointer shrink-0"
                        aria-label="Delete conversation"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Main Chat Window */}
            <div className={showHistory ? 'lg:col-span-8' : 'lg:col-span-12'}>
              <div className="border border-[var(--nexus-border)] rounded-xl bg-[var(--nexus-bg)] flex flex-col h-[420px]">
                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  {contextLoading ? (
                    <p className="text-xs text-[var(--nexus-text-secondary)] text-center py-8">
                      Loading your academic context...
                    </p>
                  ) : messages.length === 0 ? (
                    <div className="py-6 text-center space-y-3 max-w-xl mx-auto">
                      <span className="w-10 h-10 rounded-xl bg-[var(--nexus-ai-violet-soft)] border border-[var(--nexus-ai-violet-border)] text-[var(--nexus-ai-violet)] inline-flex items-center justify-center">
                        <Sparkles className="w-5 h-5" />
                      </span>
                      <div>
                        <p className="text-sm font-bold text-[var(--nexus-text)]">
                          Ask anything about {selectedSubject ? `${selectedSubject.code} — ${selectedSubject.name}` : 'your enrolled subjects'}
                        </p>
                        <p className="text-xs text-[var(--nexus-text-secondary)] mt-1">
                          Retrieves strictly from authorized course materials &amp; syllabus. Confidential faculty notes,
                          unpublished exam papers, and answer keys are automatically excluded.
                        </p>
                      </div>
                      <div className="flex flex-wrap justify-center gap-2 pt-2">
                        {MODE_PRESETS.slice(0, 4).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            disabled={!subjectId || sending}
                            onClick={() => {
                              setMode(p.id);
                              sendMessage({ customQuery: p.defaultPrompt, customMode: p.id });
                            }}
                            className="px-3 py-1.5 text-xs font-medium rounded-xl bg-white border border-[var(--nexus-border)] hover:border-[var(--nexus-ai-violet)] hover:text-[var(--nexus-ai-violet-text)] text-[var(--nexus-text-strong)] cursor-pointer transition-colors"
                          >
                            {p.label}: &ldquo;{p.defaultPrompt.slice(0, 42)}...&rdquo;
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    messages.map((msg) => (
                      <div
                        key={msg._id}
                        className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[92%] rounded-2xl px-4 py-3 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                            msg.role === 'user'
                              ? 'bg-[var(--nexus-ai-violet)] text-white shadow-xs'
                              : msg.isError
                                ? 'bg-[var(--nexus-coral-soft)] border border-[var(--nexus-coral-border)] text-[var(--nexus-coral-strong)]'
                                : 'bg-white border border-[var(--nexus-border)] text-[var(--nexus-text)]'
                          }`}
                        >
                          {msg.role === 'assistant' && msg.mode && (
                            <span className="inline-block mb-1.5 text-[10px] font-mono font-semibold text-[var(--nexus-ai-violet-text)] bg-[var(--nexus-ai-violet-soft)] px-2 py-0.5 rounded-md">
                              {msg.mode.replace(/_/g, ' ')}
                            </span>
                          )}
                          <div>{msg.content}</div>

                          {/* Interactive Practice MCQ Cards */}
                          {Array.isArray(msg.practiceMcqs) && msg.practiceMcqs.length > 0 && (
                            <div className="mt-3 space-y-2.5">
                              {msg.practiceMcqs.map((mcq, idx) => (
                                <PracticeMcqCard
                                  key={idx}
                                  mcq={mcq}
                                  index={idx}
                                  onAskExplain={(ctx) =>
                                    sendMessage({
                                      customMode: 'EXPLAIN_MCQ',
                                      customQuery: `Explain why option ${ctx.correctAnswer} is correct for: "${ctx.prompt}"`,
                                      mcqContext: ctx
                                    })
                                  }
                                />
                              ))}
                            </div>
                          )}

                          {/* Verified Source Document References */}
                          {Array.isArray(msg.citations) && msg.citations.length > 0 && (
                            <div className="mt-3 pt-2.5 border-t border-[var(--nexus-divider)] space-y-1.5">
                              <p className="text-[10px] font-mono font-bold text-[var(--nexus-text-secondary)] uppercase">
                                Verified Source Document References ({msg.citations.length})
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {msg.citations.map((cit, cIdx) => (
                                  <span
                                    key={cIdx}
                                    title={cit.excerpt || ''}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--nexus-bg)] border border-[var(--nexus-border)] text-[11px] text-[var(--nexus-text-strong)]"
                                  >
                                    <FileText className="w-3 h-3 text-[var(--nexus-ai-violet)] shrink-0" />
                                    <span className="font-semibold">{cit.resourceTitle || cit.originalFilename}</span>
                                    {cit.pageNumber ? (
                                      <span className="font-mono text-[10px] text-[var(--nexus-text-secondary)]">
                                        p.{cit.pageNumber}
                                      </span>
                                    ) : null}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Follow-up Suggestions */}
                          {Array.isArray(msg.followUpSuggestions) && msg.followUpSuggestions.length > 0 && (
                            <div className="mt-2.5 flex flex-wrap gap-1.5">
                              {msg.followUpSuggestions.map((sug, sIdx) => (
                                <button
                                  key={sIdx}
                                  type="button"
                                  onClick={() => sendMessage({ customQuery: sug, customMode: 'ASK_SYLLABUS' })}
                                  className="px-2.5 py-1 text-[11px] rounded-lg bg-[var(--nexus-ai-violet-soft)] hover:bg-violet-100 text-[var(--nexus-ai-violet-text)] font-medium cursor-pointer"
                                >
                                  {sug}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    ))
                  )}

                  {sending && (
                    <div className="flex items-start">
                      <div className="px-4 py-2.5 rounded-2xl bg-white border border-[var(--nexus-ai-violet-border)] text-xs text-[var(--nexus-ai-violet-text)] flex items-center gap-2">
                        <Sparkles className="w-3.5 h-3.5 text-[var(--nexus-ai-violet)] animate-pulse" />
                        Retrieving authorized study materials &amp; drafting response...
                      </div>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Chat Input Bar */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendMessage();
                  }}
                  className="p-3 border-t border-[var(--nexus-border)] bg-white rounded-b-xl flex items-center gap-2"
                >
                  <input
                    type="text"
                    disabled={!subjectId || sending}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={
                      MODE_PRESETS.find((m) => m.id === mode)?.defaultPrompt ||
                      'Ask a syllabus question, request practice MCQs, or plan revision...'
                    }
                    className="flex-1 px-3.5 py-2 text-xs sm:text-sm border border-[var(--nexus-border)] rounded-xl focus:outline-none focus:ring-2 focus:ring-[var(--nexus-ai-violet)]/18 focus:border-[var(--nexus-ai-violet)]"
                  />
                  <button
                    type="submit"
                    disabled={!subjectId || sending || !input.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-[var(--nexus-ai-violet)] hover:bg-[var(--nexus-ai-violet-hover)] text-white disabled:opacity-50 cursor-pointer shrink-0 transition-colors"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Send
                  </button>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
