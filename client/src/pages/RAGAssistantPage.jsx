import React, { useCallback, useEffect, useState } from 'react';
import {
  Upload,
  Send,
  Trash2,
  BookOpen,
  FileText,
  Sparkles,
  RefreshCw,
  ThumbsUp,
  ThumbsDown,
  MessageSquarePlus,
  Clock
} from 'lucide-react';
import { AdminLayout, FacultyLayout, StudentLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  AISurface,
  Button,
  Card,
  CardHeader,
  EmptyState,
  InputField,
  SelectField,
  StatusIndicator
} from '../components/ui/index.jsx';
import { api, getErrorMessage } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

const DOCUMENT_TYPES = [
  'SYLLABUS',
  'LECTURE_NOTES',
  'TEXTBOOK',
  'QUESTION_BANK',
  'LAB_MANUAL',
  'SLIDES',
  'REFERENCE'
];

const ACCESS_SCOPES = [
  { value: 'SUBJECT', label: 'Subject (Enrolled Students & Faculty)' },
  { value: 'COURSE', label: 'Course-Wide' },
  { value: 'DEPARTMENT', label: 'Department-Wide' },
  { value: 'INSTITUTION', label: 'Institution-Wide' },
  { value: 'FACULTY_ONLY', label: 'Faculty Only (Hidden from Students)' }
];

export function RAGAssistantPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [subjects, setSubjects] = useState([]);
  const [subjectId, setSubjectId] = useState('');
  const [resources, setResources] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [messages, setMessages] = useState([]);

  // Upload form state
  const [title, setTitle] = useState('');
  const [unitTitle, setUnitTitle] = useState('');
  const [topic, setTopic] = useState('');
  const [documentType, setDocumentType] = useState('LECTURE_NOTES');
  const [accessScope, setAccessScope] = useState('SUBJECT');
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [reindexingId, setReindexingId] = useState('');

  // Query state
  const [query, setQuery] = useState('');
  const [asking, setAsking] = useState(false);
  const [ragError, setRagError] = useState('');

  const canManageResources = user?.role === 'ADMIN' || user?.role === 'FACULTY';

  const loadSubjectData = useCallback(
    async (sid) => {
      if (!sid) return;
      try {
        const [docRes, convRes] = await Promise.all([
          api.get('/rag/documents', { params: { subjectId: sid } }),
          api.get('/rag/conversations', { params: { subjectId: sid } })
        ]);
        setResources(docRes.data.documents || []);
        setConversations(convRes.data.conversations || []);
      } catch (err) {
        showToast(getErrorMessage(err), 'error');
      }
    },
    [showToast]
  );

  useEffect(() => {
    api
      .get('/academics/subjects')
      .then((res) => {
        const list = res.data.subjects || [];
        setSubjects(list);
        if (list[0]) {
          setSubjectId(list[0]._id);
          loadSubjectData(list[0]._id);
        }
      })
      .catch((err) => showToast(getErrorMessage(err), 'error'));
  }, [loadSubjectData, showToast]);

  const openConversation = async (convId) => {
    try {
      const res = await api.get(`/rag/conversations/${convId}`);
      setActiveConversationId(convId);
      setMessages(res.data.conversation?.messages || []);
      setRagError('');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const startNewConversation = () => {
    setActiveConversationId(null);
    setMessages([]);
    setRagError('');
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!subjectId || !file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('subjectId', subjectId);
      formData.append('title', title || file.name);
      formData.append('unitTitle', unitTitle);
      formData.append('topic', topic);
      formData.append('documentType', documentType);
      formData.append('accessScope', accessScope);
      formData.append('replaceExisting', String(replaceExisting));
      formData.append('file', file);

      const res = await api.post('/rag/documents/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      const doc = res.data.document;
      showToast(
        `Indexed "${doc.title}" into ${doc.chunkCount} chunks (v${doc.version || 1}).`,
        'success'
      );
      setTitle('');
      setUnitTitle('');
      setTopic('');
      setFile(null);
      setReplaceExisting(false);
      loadSubjectData(subjectId);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleReindex = async (docId) => {
    setReindexingId(docId);
    try {
      const res = await api.post(`/rag/documents/${docId}/reindex`);
      showToast(
        `Re-indexed "${res.data.document.title}" (v${res.data.document.version}).`,
        'success'
      );
      loadSubjectData(subjectId);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setReindexingId('');
    }
  };

  const handleDeleteDoc = async (docId) => {
    try {
      await api.delete(`/rag/documents/${docId}`);
      showToast('Document and all associated vector chunks removed.', 'success');
      loadSubjectData(subjectId);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const sendQuery = async (textToAsk) => {
    const q = String(textToAsk || '').trim();
    if (!subjectId || q.length < 3) return;
    setAsking(true);
    setRagError('');
    try {
      const res = await api.post('/rag/query', {
        subjectId,
        query: q,
        conversationId: activeConversationId
      });
      const convId = res.data.conversationId;
      setActiveConversationId(convId);
      setMessages((prev) => [
        ...prev,
        { _id: `u-${Date.now()}`, role: 'user', content: q },
        {
          _id: res.data.messageId || `a-${Date.now()}`,
          role: 'assistant',
          content: res.data.answer,
          citations: res.data.citations || [],
          insufficientContext: Boolean(res.data.insufficientContext),
          followUpSuggestions: res.data.followUpSuggestions || [],
          model: res.data.model,
          searchMode: res.data.searchMode,
          groundingScore: res.data.groundingScore,
          feedback: { rating: null }
        }
      ]);
      setQuery('');
      loadSubjectData(subjectId);
    } catch (err) {
      const msg = getErrorMessage(err);
      setRagError(msg);
      showToast(msg, 'error');
    } finally {
      setAsking(false);
    }
  };

  const handleAsk = async (e) => {
    e.preventDefault();
    await sendQuery(query);
  };

  const submitFeedback = async (messageId, rating) => {
    if (!activeConversationId || !messageId) return;
    try {
      await api.post(`/rag/conversations/${activeConversationId}/messages/${messageId}/feedback`, {
        rating
      });
      setMessages((prev) =>
        prev.map((m) =>
          String(m._id) === String(messageId)
            ? { ...m, feedback: { ...(m.feedback || {}), rating } }
            : m
        )
      );
      showToast('Response feedback recorded.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const WorkspaceLayout =
    user?.role === 'ADMIN'
      ? AdminLayout
      : user?.role === 'FACULTY'
        ? FacultyLayout
        : StudentLayout;

  return (
    <WorkspaceLayout
      title="Academic RAG Study Assistant"
      subtitle="LangChain + Gemini + MongoDB Atlas Vector Search — citation-grounded explanations from verified course materials"
    >
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 space-y-4">
          <Card>
            <SelectField
              id="rag-subject"
              label="Subject Knowledge Scope"
              value={subjectId}
              onChange={(e) => {
                const sid = e.target.value;
                setSubjectId(sid);
                startNewConversation();
                loadSubjectData(sid);
              }}
            >
              {subjects.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </SelectField>
          </Card>

          {canManageResources && (
            <Card>
              <CardHeader
                title="Upload & Index Academic Document"
                subtitle="PDF, DOCX, PPTX, TXT, or Markdown (up to 20 MB)"
                className="mb-3"
              />
              <form onSubmit={handleUpload} className="space-y-3">
                <InputField
                  id="rag-title"
                  label="Document Title"
                  placeholder="Unit 2: Graph Algorithms Slides"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <SelectField
                    id="rag-doc-type"
                    label="Type"
                    value={documentType}
                    onChange={(e) => setDocumentType(e.target.value)}
                  >
                    {DOCUMENT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </SelectField>
                  <InputField
                    id="rag-unit"
                    label="Unit / Module"
                    placeholder="Unit 2"
                    value={unitTitle}
                    onChange={(e) => setUnitTitle(e.target.value)}
                  />
                </div>
                <SelectField
                  id="rag-scope"
                  label="Access Scope"
                  value={accessScope}
                  onChange={(e) => setAccessScope(e.target.value)}
                >
                  {ACCESS_SCOPES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </SelectField>
                <InputField
                  id="rag-topic"
                  label="Topic Tags"
                  placeholder="BFS, DFS, Shortest Path"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                />
                <input
                  type="file"
                  accept=".pdf,.docx,.pptx,.txt,.md"
                  required
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                  className="w-full text-xs text-[#64748B]"
                />
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={replaceExisting}
                    onChange={(e) => setReplaceExisting(e.target.checked)}
                  />
                  Replace &amp; bump version if identical file exists
                </label>
                <Button type="submit" loading={uploading} className="w-full">
                  <Upload className="w-4 h-4" />
                  {uploading ? 'Parsing, Splitting & Embedding...' : 'Upload & Index'}
                </Button>
              </form>
            </Card>
          )}

          <Card>
            <CardHeader
              title={`Indexed Knowledge Base (${resources.length})`}
              subtitle="Chunks searchable via Atlas Vector Search"
              className="mb-3"
            />
            {resources.length === 0 ? (
              <EmptyState
                icon={BookOpen}
                title="No documents indexed"
                description="Faculty can upload syllabus PDFs, slides, or lecture notes to ground AI answers."
              />
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {resources.map((r) => (
                  <div
                    key={r._id}
                    className="p-3 border border-[var(--nexus-border)] rounded-xl flex items-start justify-between gap-2 text-xs bg-[var(--nexus-bg)]"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="font-semibold text-[var(--nexus-text)] truncate flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-[var(--nexus-ai-violet)] shrink-0" />
                        {r.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--nexus-text-secondary)] font-mono tabular-nums">
                        <span>{r.chunkCount} chunks</span>
                        <span>·</span>
                        <span>{r.pageCount || 1}p</span>
                        <span>·</span>
                        <span>v{r.version || 1}</span>
                        <StatusIndicator
                          label={r.indexingStatus || r.status || 'READY'}
                          tone={r.status === 'FAILED' ? 'coral' : 'teal'}
                        />
                      </div>
                      {r.accessScope === 'FACULTY_ONLY' && (
                        <StatusIndicator label="FACULTY ONLY" tone="amber" />
                      )}
                    </div>
                    {canManageResources && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={reindexingId === r._id}
                          onClick={() => handleReindex(r._id)}
                          className="text-slate-400 hover:text-[var(--nexus-ai-violet)] p-1 cursor-pointer"
                          title="Re-index document"
                          aria-label="Re-index document"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${reindexingId === r._id ? 'animate-spin' : ''}`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteDoc(r._id)}
                          className="text-slate-400 hover:text-[var(--nexus-coral-strong)] p-1 cursor-pointer"
                          title="Delete document and vectors"
                          aria-label="Delete resource"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card>
            <CardHeader
              title={`Saved Conversations (${conversations.length})`}
              subtitle="Resume previous grounded study threads"
              action={
                <Button variant="outline" size="xs" onClick={startNewConversation}>
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                  New
                </Button>
              }
              className="mb-3"
            />
            {conversations.length === 0 ? (
              <p className="text-xs text-[var(--nexus-text-secondary)]">
                No saved conversations for this subject yet.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {conversations.map((c) => (
                  <button
                    key={c._id}
                    type="button"
                    onClick={() => openConversation(c._id)}
                    className={`w-full text-left p-2.5 rounded-xl border text-xs transition cursor-pointer ${
                      activeConversationId === c._id
                        ? 'bg-[var(--nexus-ai-violet-soft)] border-[var(--nexus-ai-violet-border)] text-[var(--nexus-text)]'
                        : 'bg-white border-[var(--nexus-border)] hover:bg-[var(--nexus-bg)] text-[var(--nexus-text-strong)]'
                    }`}
                  >
                    <p className="font-semibold truncate">{c.title}</p>
                    <p className="text-[11px] text-[var(--nexus-text-secondary)] flex items-center gap-1 mt-0.5">
                      <Clock className="w-3 h-3" />
                      {c.messageCount} messages
                    </p>
                  </button>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div className="lg:col-span-8">
          <AISurface
            accent="violet"
            title="Citation-Grounded Academic Study Assistant"
            subtitle="Strictly grounded in authorized subject documents with verified document & page citations"
            processing={asking}
            processingLabel="Retrieving relevant chunks via vector search and synthesizing grounded response..."
            reviewStatus="Verified Source Grounding"
            error={ragError}
            sources={resources.map((r) => r.title)}
            action={
              activeConversationId && (
                <Button variant="outline" size="xs" onClick={startNewConversation}>
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                  New Session
                </Button>
              )
            }
          >
            <div className="min-h-[440px] flex flex-col justify-between">
              <div className="space-y-4 overflow-y-auto mb-4 max-h-[560px] pr-1">
                {messages.length === 0 ? (
                  <EmptyState
                    icon={Sparkles}
                    title="Ask a curriculum question"
                    description="Responses cite exact source documents, page/slide numbers, and excerpts — or explicitly state when uploaded materials do not cover the topic."
                  />
                ) : (
                  messages.map((msg, idx) =>
                    msg.role === 'user' ? (
                      <div
                        key={msg._id || idx}
                        className="p-3.5 bg-[var(--nexus-ai-violet-soft)] border border-[var(--nexus-ai-violet-border)] rounded-xl text-sm font-medium text-[var(--nexus-text)]"
                      >
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nexus-ai-violet-text)] block mb-1">
                          Question
                        </span>
                        {msg.content}
                      </div>
                    ) : (
                      <div
                        key={msg._id || idx}
                        className="p-4 bg-white border border-[var(--nexus-border)] rounded-xl space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nexus-ai-violet-text)]">
                            Grounded Response
                          </span>
                          <div className="flex items-center gap-2">
                            {msg.insufficientContext && (
                              <StatusIndicator label="Insufficient Material" tone="amber" />
                            )}
                            {typeof msg.groundingScore === 'number' && msg.groundingScore > 0 && (
                              <span className="text-[11px] font-mono text-[var(--nexus-text-secondary)]">
                                Match {Math.round(msg.groundingScore * 100)}%
                              </span>
                            )}
                            {activeConversationId && msg._id && (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => submitFeedback(msg._id, 'HELPFUL')}
                                  className={`p-1 rounded cursor-pointer ${
                                    msg.feedback?.rating === 'HELPFUL'
                                      ? 'text-[var(--nexus-teal)] bg-[var(--nexus-teal-soft)]'
                                      : 'text-slate-400 hover:text-[var(--nexus-teal)]'
                                  }`}
                                  aria-label="Mark helpful"
                                >
                                  <ThumbsUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => submitFeedback(msg._id, 'NOT_HELPFUL')}
                                  className={`p-1 rounded cursor-pointer ${
                                    msg.feedback?.rating === 'NOT_HELPFUL'
                                      ? 'text-[var(--nexus-coral-strong)] bg-[var(--nexus-coral-soft)]'
                                      : 'text-slate-400 hover:text-[var(--nexus-coral-strong)]'
                                  }`}
                                  aria-label="Mark not helpful"
                                >
                                  <ThumbsDown className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        <p className="text-sm text-[var(--nexus-text-strong)] whitespace-pre-wrap leading-relaxed">
                          {msg.content}
                        </p>

                        {Array.isArray(msg.citations) && msg.citations.length > 0 && (
                          <div className="pt-2.5 border-t border-[var(--nexus-divider)] space-y-1.5">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                              Verified Source Citations
                            </p>
                            {msg.citations.map((c, cIdx) => (
                              <div
                                key={`${c.resourceTitle}-${c.chunkIndex}-${cIdx}`}
                                className="text-xs bg-[var(--nexus-bg)] border border-[var(--nexus-border)] rounded-lg p-2.5"
                              >
                                <strong className="text-[var(--nexus-ai-violet-text)]">
                                  [{c.sourceTag || `S${cIdx + 1}`}] {c.resourceTitle} · Page {c.pageNumber || 1}
                                  {c.sectionTitle ? ` (${c.sectionTitle})` : ''} · Chunk #{c.chunkIndex}:
                                </strong>{' '}
                                <span className="text-[var(--nexus-text-secondary)]">{c.excerpt}...</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {Array.isArray(msg.followUpSuggestions) && msg.followUpSuggestions.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {msg.followUpSuggestions.map((sug, sIdx) => (
                              <button
                                key={sIdx}
                                type="button"
                                disabled={asking}
                                onClick={() => sendQuery(sug)}
                                className="text-xs px-2.5 py-1 rounded-md border border-[var(--nexus-ai-violet-border)] bg-[var(--nexus-ai-violet-soft)] text-[var(--nexus-ai-violet-text)] hover:bg-violet-100 cursor-pointer transition-colors"
                              >
                                {sug}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  )
                )}
              </div>

              <form onSubmit={handleAsk} className="flex gap-2 pt-3 border-t border-[var(--nexus-divider)]">
                <input
                  required
                  placeholder="Ask a question grounded in uploaded subject documents..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="flex-1 px-3.5 py-2.5 text-sm bg-white border border-[var(--nexus-border)] rounded-xl focus:outline-none focus:ring-2 focus:ring-[var(--nexus-ai-violet)]/20 focus:border-[var(--nexus-ai-violet)]"
                />
                <Button type="submit" variant="ai" loading={asking}>
                  <Send className="w-4 h-4" />
                  {asking ? 'Searching...' : 'Ask'}
                </Button>
              </form>
            </div>
          </AISurface>
        </div>
      </div>
    </WorkspaceLayout>
  );
}
