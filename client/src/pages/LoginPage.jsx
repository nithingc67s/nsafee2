import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, Lock, Mail, User, KeyRound, ArrowRight, Code2, Sparkles } from 'lucide-react';
import { api, getErrorMessage } from '../services/api.js';
import { getHomePathForRole, useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

export function LoginPage() {
  const { user, login, register, bootstrapAdmin } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [mode, setMode] = useState('login'); // login | register | bootstrap | forgot
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [rollNumber, setRollNumber] = useState('');
  const [institutionName, setInstitutionName] = useState('NSAFEE University Examination Board');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetMessage, setResetMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (user) {
      navigate(getHomePathForRole(user.role), { replace: true });
    }
  }, [user, navigate]);

  useEffect(() => {
    api
      .get('/auth/bootstrap-status')
      .then((res) => {
        if (res.data?.needsBootstrap) {
          setNeedsBootstrap(true);
          setMode('bootstrap');
        }
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setResetMessage('');
    setSubmitting(true);
    try {
      if (mode === 'forgot') {
        if (!resetToken) {
          const res = await api.post('/auth/forgot-password', { email });
          setResetMessage(res.data.message);
          if (res.data.devResetToken) {
            setResetToken(res.data.devResetToken);
          }
        } else {
          const res = await api.post('/auth/reset-password', { token: resetToken, newPassword });
          showToast(res.data.message || 'Password reset complete.', 'success');
          setResetToken('');
          setNewPassword('');
          setMode('login');
        }
        return;
      }

      let signedInUser = null;
      if (mode === 'bootstrap') {
        signedInUser = await bootstrapAdmin({ name, email, password, institutionName });
        showToast('Administrator account created.', 'success');
      } else if (mode === 'register') {
        signedInUser = await register({ name, email, password, rollNumber });
        showToast('Student account registered.', 'success');
      } else {
        signedInUser = await login(email, password);
        showToast(`Welcome back, ${signedInUser.name}.`, 'success');
      }
      navigate(getHomePathForRole(signedInUser.role), { replace: true });
    } catch (err) {
      setError(getErrorMessage(err, 'Authentication failed.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-[var(--nexus-bg)] text-[var(--nexus-text)]">
      {/* Clean Colourful Light Architectural Brand Panel */}
      <div className="lg:col-span-5 bg-gradient-to-br from-[#EEF2FF] via-[#EFF6FF] to-[#F5F3FF] p-8 sm:p-10 lg:p-14 flex flex-col justify-between border-r border-[var(--nexus-border)] relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-[#4F46E5]/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-24 w-72 h-72 rounded-full bg-[#8B5CF6]/10 blur-3xl"
        />

        <div className="relative z-10">
          <div className="flex items-center gap-3 mb-10">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#4F46E5] to-[#3B82F6] flex items-center justify-center font-display font-bold text-base tracking-tight text-white shadow-[var(--nexus-shadow-sm)]">
              NS
            </div>
            <div>
              <p className="font-display text-lg font-bold tracking-tight leading-none text-[var(--nexus-text)]">
                NSAFEE
              </p>
              <p className="text-[11px] font-semibold text-[var(--nexus-primary)] tracking-widest mt-1">
                PROCTOR. ASSESS. MANAGE.
              </p>
            </div>
          </div>

          <p className="text-xs font-semibold uppercase tracking-widest text-[var(--nexus-blue-text)] mb-3">
            NEXUS · Academic Intelligence Platform
          </p>
          <h1 className="font-display text-3xl lg:text-[34px] font-bold leading-tight tracking-tight mb-4 text-[var(--nexus-text)]">
            Secure Academic Examinations &amp; Assessment Governance
          </h1>
          <p className="text-[var(--nexus-text-secondary)] text-sm leading-relaxed mb-8">
            Unified institutional operations for examination authoring, distraction-free proctoring
            with human review, coding assessments, rubric-assisted grading, and grounded study tools.
          </p>

          <div className="space-y-3 border-t border-[var(--nexus-primary-border)]/70 pt-6 text-[13px] text-[var(--nexus-text-strong)]">
            <div className="flex items-center gap-3">
              <span className="w-8 h-8 rounded-xl bg-white border border-[var(--nexus-primary-border)] flex items-center justify-center shrink-0 shadow-[var(--nexus-shadow-xs)]">
                <ShieldCheck className="w-4 h-4 text-[var(--nexus-primary)]" />
              </span>
              <span>Role-governed Admin, Faculty &amp; Student workspaces</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="w-8 h-8 rounded-xl bg-white border border-[var(--nexus-teal-border)] flex items-center justify-center shrink-0 shadow-[var(--nexus-shadow-xs)]">
                <Code2 className="w-4 h-4 text-[var(--nexus-teal)]" />
              </span>
              <span>Integrated Coding Arena with live sandboxed test execution</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="w-8 h-8 rounded-xl bg-white border border-[var(--nexus-ai-violet-border)] flex items-center justify-center shrink-0 shadow-[var(--nexus-shadow-xs)]">
                <Sparkles className="w-4 h-4 text-[var(--nexus-ai-violet)]" />
              </span>
              <span>AI Question Generation, Viva Examiner, Coding Coach &amp; RAG</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="w-8 h-8 rounded-xl bg-white border border-[var(--nexus-blue-border)] flex items-center justify-center shrink-0 shadow-[var(--nexus-shadow-xs)]">
                <Lock className="w-4 h-4 text-[var(--nexus-blue)]" />
              </span>
              <span>HttpOnly cookie session rotation &amp; immutable audit trails</span>
            </div>
          </div>
        </div>

        <div className="relative z-10 mt-10 pt-6 border-t border-[var(--nexus-primary-border)]/70 text-xs">
          <p className="font-semibold text-[var(--nexus-text)] mb-2.5">Seeded Institutional Accounts</p>
          <div className="grid grid-cols-1 gap-2 font-mono text-[11px]">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setEmail('admin@nsafee.edu');
                setPassword('Admin@1234');
              }}
              className="text-left px-3.5 py-2.5 rounded-xl border border-[var(--nexus-border)] bg-white/90 hover:bg-white hover:border-[var(--nexus-primary)] text-[var(--nexus-text)] shadow-[var(--nexus-shadow-xs)] transition-colors cursor-pointer flex items-center justify-between gap-2"
            >
              <span>Admin · admin@nsafee.edu / Admin@1234</span>
              <span className="text-[10px] font-sans font-semibold px-2 py-0.5 rounded-md bg-[var(--nexus-primary-soft)] text-[var(--nexus-primary)]">
                ADMIN
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setEmail('faculty@nsafee.edu');
                setPassword('Faculty@1234');
              }}
              className="text-left px-3.5 py-2.5 rounded-xl border border-[var(--nexus-border)] bg-white/90 hover:bg-white hover:border-[var(--nexus-blue)] text-[var(--nexus-text)] shadow-[var(--nexus-shadow-xs)] transition-colors cursor-pointer flex items-center justify-between gap-2"
            >
              <span>Faculty · faculty@nsafee.edu / Faculty@1234</span>
              <span className="text-[10px] font-sans font-semibold px-2 py-0.5 rounded-md bg-[var(--nexus-blue-soft)] text-[var(--nexus-blue-text)]">
                FACULTY
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setEmail('student@nsafee.edu');
                setPassword('Student@1234');
              }}
              className="text-left px-3.5 py-2.5 rounded-xl border border-[var(--nexus-border)] bg-white/90 hover:bg-white hover:border-[var(--nexus-teal)] text-[var(--nexus-text)] shadow-[var(--nexus-shadow-xs)] transition-colors cursor-pointer flex items-center justify-between gap-2"
            >
              <span>Student · student@nsafee.edu / Student@1234</span>
              <span className="text-[10px] font-sans font-semibold px-2 py-0.5 rounded-md bg-[var(--nexus-teal-soft)] text-[var(--nexus-teal-text)]">
                STUDENT
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Authentication Surface */}
      <div className="lg:col-span-7 flex items-center justify-center p-6 lg:p-14 bg-[var(--nexus-bg)]">
        <div className="w-full max-w-md bg-white border border-[var(--nexus-border)] rounded-2xl p-8 shadow-[var(--nexus-shadow-md)]">
          <div className="mb-6">
            <h2 className="font-display text-2xl font-bold text-[var(--nexus-text)] tracking-tight">
              {mode === 'bootstrap'
                ? 'Initial Administrator Setup'
                : mode === 'register'
                  ? 'Student Registration'
                  : mode === 'forgot'
                    ? 'Reset Password'
                    : 'Sign In to NSAFEE'}
            </h2>
            <p className="nexus-secondary mt-1">
              {mode === 'bootstrap'
                ? 'Create the first platform administrator account.'
                : mode === 'register'
                  ? 'Register with your institutional email to access courses and assessments.'
                  : mode === 'forgot'
                    ? 'Request a single-use reset token and set a new password.'
                    : 'Enter your institutional credentials to open your workspace.'}
            </p>
          </div>

          {!needsBootstrap && mode !== 'forgot' && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] rounded-xl mb-6 text-sm font-medium">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className={`py-2 rounded-lg transition-colors cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white text-[var(--nexus-text)] font-semibold shadow-[var(--nexus-shadow-xs)] border border-[var(--nexus-border)]/70'
                    : 'text-[var(--nexus-text-secondary)] hover:text-[var(--nexus-text)]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
                className={`py-2 rounded-lg transition-colors cursor-pointer ${
                  mode === 'register'
                    ? 'bg-white text-[var(--nexus-text)] font-semibold shadow-[var(--nexus-shadow-xs)] border border-[var(--nexus-border)]/70'
                    : 'text-[var(--nexus-text-secondary)] hover:text-[var(--nexus-text)]'
                }`}
              >
                Student Sign Up
              </button>
            </div>
          )}

          {error && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-[var(--nexus-coral-soft)] border border-[var(--nexus-coral-border)] text-[var(--nexus-coral-strong)] text-sm font-medium">
              {error}
            </div>
          )}

          {resetMessage && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-[var(--nexus-teal-soft)] border border-[var(--nexus-teal-border)] text-[var(--nexus-teal-text)] text-sm font-medium">
              {resetMessage}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {(mode === 'register' || mode === 'bootstrap') && (
              <div>
                <label className="block nexus-label mb-1.5" htmlFor="auth-name">
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Dr. Eleanor Vance"
                    className="w-full pl-9 pr-3 py-2.5 text-sm border border-[var(--nexus-border)] rounded-xl focus:outline-none focus:ring-2 focus:ring-[var(--nexus-primary)]/18 focus:border-[var(--nexus-primary)]"
                  />
                </div>
              </div>
            )}

            {mode === 'bootstrap' && (
              <div>
                <label className="block nexus-label mb-1.5" htmlFor="auth-inst">
                  Institution Name
                </label>
                <input
                  id="auth-inst"
                  type="text"
                  required
                  value={institutionName}
                  onChange={(e) => setInstitutionName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-[var(--nexus-border)] rounded-xl focus:outline-none focus:ring-2 focus:ring-[var(--nexus-primary)]/18 focus:border-[var(--nexus-primary)]"
                />
              </div>
            )}

            <div>
              <label className="block nexus-label mb-1.5" htmlFor="auth-email">
                Institutional Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@nsafee.edu"
                  className="w-full pl-9 pr-3 py-2.5 text-sm border border-[var(--nexus-border)] rounded-xl focus:outline-none focus:ring-2 focus:ring-[var(--nexus-primary)]/18 focus:border-[var(--nexus-primary)]"
                />
              </div>
            </div>

            {mode !== 'forgot' && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block nexus-label" htmlFor="auth-password">
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setError('');
                        setResetMessage('');
                        setResetToken('');
                      }}
                      className="text-xs font-semibold text-[var(--nexus-primary)] hover:underline cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-9 pr-3 py-2.5 text-sm border border-[var(--nexus-border)] rounded-xl focus:outline-none focus:ring-2 focus:ring-[var(--nexus-primary)]/18 focus:border-[var(--nexus-primary)]"
                  />
                </div>
              </div>
            )}

            {mode === 'forgot' && resetToken && (
              <>
                <div>
                  <label className="block nexus-label mb-1.5" htmlFor="auth-reset-token">
                    Reset Token
                  </label>
                  <input
                    id="auth-reset-token"
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-xs font-mono border border-[var(--nexus-border)] rounded-xl focus:outline-none focus:border-[var(--nexus-primary)]"
                  />
                </div>
                <div>
                  <label className="block nexus-label mb-1.5" htmlFor="auth-new-password">
                    New Password (8+ characters)
                  </label>
                  <input
                    id="auth-new-password"
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New strong password"
                    className="w-full px-3.5 py-2.5 text-sm border border-[var(--nexus-border)] rounded-xl focus:outline-none focus:border-[var(--nexus-primary)]"
                  />
                </div>
              </>
            )}

            {mode === 'register' && (
              <div>
                <label className="block nexus-label mb-1.5" htmlFor="auth-roll">
                  Student Roll / ID Number (Optional)
                </label>
                <input
                  id="auth-roll"
                  type="text"
                  value={rollNumber}
                  onChange={(e) => setRollNumber(e.target.value)}
                  placeholder="CSE-2026-108"
                  className="w-full px-3.5 py-2.5 text-sm border border-[var(--nexus-border)] rounded-xl focus:outline-none focus:ring-2 focus:ring-[var(--nexus-primary)]/18 focus:border-[var(--nexus-primary)]"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-[var(--nexus-primary)] hover:bg-[var(--nexus-primary-hover)] text-white text-sm font-semibold rounded-xl disabled:opacity-60 transition-colors cursor-pointer shadow-[var(--nexus-shadow-xs)]"
            >
              <span>
                {submitting
                  ? 'Processing...'
                  : mode === 'bootstrap'
                    ? 'Create Admin Account'
                    : mode === 'register'
                      ? 'Create Student Account'
                      : mode === 'forgot'
                        ? resetToken
                          ? 'Confirm New Password'
                          : 'Request Reset Token'
                        : 'Sign In'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>

            {mode === 'forgot' && (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  setResetMessage('');
                }}
                className="w-full text-xs font-semibold text-[var(--nexus-text-secondary)] hover:text-[var(--nexus-text)] py-1 cursor-pointer"
              >
                Back to Sign In
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
