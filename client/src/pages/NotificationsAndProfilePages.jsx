import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CheckCheck,
  Send,
  UserCircle,
  KeyRound,
  Plus,
  Trash2,
  ShieldCheck,
  Briefcase
} from 'lucide-react';
import { AdminLayout, FacultyLayout, StudentLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  InputField,
  NotificationItem,
  StatusIndicator,
  TextareaField
} from '../components/ui/index.jsx';
import { api, getErrorMessage, setAccessToken } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

function getRoleLayout(role) {
  if (role === 'ADMIN') return AdminLayout;
  if (role === 'FACULTY') return FacultyLayout;
  return StudentLayout;
}

export function NotificationsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [notifications, setNotifications] = useState([]);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  const WorkspaceLayout = getRoleLayout(user?.role);

  const load = useCallback(async () => {
    try {
      const res = await api.get('/notifications');
      setNotifications(res.data.notifications || []);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  }, [showToast]);

  useEffect(() => {
    load();
  }, [load]);

  const markAll = async () => {
    await api.post('/notifications/read-all');
    load();
  };

  const sendAnnouncement = async (e) => {
    e.preventDefault();
    setSending(true);
    try {
      const res = await api.post('/notifications/announce', { title, message });
      showToast(`Announcement sent to ${res.data.sentCount} recipient(s).`, 'success');
      setTitle('');
      setMessage('');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <WorkspaceLayout
      title="Notifications"
      subtitle="Examination alerts, published results, and institutional announcements"
      actions={
        <Button variant="outline" size="sm" icon={CheckCheck} onClick={markAll}>
          Mark All Read
        </Button>
      }
    >
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <Card className={user?.role !== 'STUDENT' ? 'lg:col-span-8' : 'lg:col-span-12'}>
          <CardHeader
            title={`Inbox (${notifications.length})`}
            subtitle="Chronological stream of system alerts and academic updates"
            className="mb-4"
          />
          {notifications.length === 0 ? (
            <EmptyState
              icon={Bell}
              title="You have no notifications"
              description="Exam schedules, grading updates, and institutional announcements will appear here."
            />
          ) : (
            <div className="space-y-2.5">
              {notifications.map((n) => (
                <NotificationItem
                  key={n._id}
                  title={n.title}
                  message={n.message}
                  type={n.type}
                  unread={!n.isRead}
                  timestamp={new Date(n.createdAt).toLocaleString()}
                />
              ))}
            </div>
          )}
        </Card>

        {user?.role !== 'STUDENT' && (
          <Card className="lg:col-span-4">
            <CardHeader
              title="Broadcast Announcement"
              subtitle="Deliver an institutional notice to active users"
              className="mb-4"
            />
            <form onSubmit={sendAnnouncement} className="space-y-3.5">
              <InputField
                id="ann-title"
                label="Title"
                required
                placeholder="Mid-semester schedule update"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <TextareaField
                id="ann-msg"
                label="Message"
                required
                rows={4}
                placeholder="Write announcement details..."
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
              <Button type="submit" icon={Send} loading={sending} className="w-full">
                Send Announcement
              </Button>
            </form>
          </Card>
        )}
      </div>
    </WorkspaceLayout>
  );
}

export function ProfilePage() {
  const { user, refreshProfile } = useAuth();
  const { showToast } = useToast();

  const WorkspaceLayout = getRoleLayout(user?.role);

  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [skillsInput, setSkillsInput] = useState((user?.skills || []).join(', '));
  const [resumeUrl, setResumeUrl] = useState(user?.resumeUrl || '');
  const [githubUrl, setGithubUrl] = useState(user?.githubUrl || '');
  const [linkedinUrl, setLinkedinUrl] = useState(user?.linkedinUrl || '');
  const [projects, setProjects] = useState(user?.projects || []);
  const [certifications, setCertifications] = useState(user?.certifications || []);
  const [notifPrefs, setNotifPrefs] = useState(
    user?.notificationPreferences || {
      examAlerts: true,
      evaluationAlerts: true,
      proctoringAlerts: true,
      codingAlerts: true,
      systemAlerts: true
    }
  );

  const [newProject, setNewProject] = useState({ title: '', description: '', link: '' });
  const [newCert, setNewCert] = useState({ name: '', issuer: '', year: '' });
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [updatingPassword, setUpdatingPassword] = useState(false);

  useEffect(() => {
    if (!user) return;
    setName(user.name || '');
    setPhone(user.phone || '');
    setBio(user.bio || '');
    setSkillsInput((user.skills || []).join(', '));
    setResumeUrl(user.resumeUrl || '');
    setGithubUrl(user.githubUrl || '');
    setLinkedinUrl(user.linkedinUrl || '');
    setProjects(user.projects || []);
    setCertifications(user.certifications || []);
    if (user.notificationPreferences) {
      setNotifPrefs(user.notificationPreferences);
    }
  }, [user]);

  const updateProfile = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const skills = skillsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await api.patch('/auth/profile', {
        name,
        phone,
        bio,
        skills,
        projects,
        certifications,
        resumeUrl,
        githubUrl,
        linkedinUrl,
        notificationPreferences: notifPrefs
      });
      await refreshProfile();
      showToast('Profile and preferences saved.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const addProject = () => {
    if (!newProject.title.trim()) return;
    setProjects((prev) => [...prev, { ...newProject }]);
    setNewProject({ title: '', description: '', link: '' });
  };

  const addCert = () => {
    if (!newCert.name.trim()) return;
    setCertifications((prev) => [...prev, { ...newCert }]);
    setNewCert({ name: '', issuer: '', year: '' });
  };

  const changePassword = async (e) => {
    e.preventDefault();
    setUpdatingPassword(true);
    try {
      const res = await api.post('/auth/change-password', { currentPassword, newPassword });
      if (res.data.accessToken) setAccessToken(res.data.accessToken);
      setCurrentPassword('');
      setNewPassword('');
      showToast('Password updated and previous sessions revoked.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setUpdatingPassword(false);
    }
  };

  return (
    <WorkspaceLayout
      title="Account Profile & Academic Portfolio"
      subtitle="Manage personal details, portfolio links, notification preferences, and account security"
    >
      <div className="grid lg:grid-cols-12 gap-6 max-w-6xl items-start">
        {/* Left: Editable Profile & Portfolio */}
        <form onSubmit={updateProfile} className="lg:col-span-8 space-y-6">
          <Card className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#EEF0F6]">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-xl bg-[#EEF2FF] text-[#4F46E5] flex items-center justify-center">
                  <UserCircle className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="nexus-card-heading">Personal Information</h2>
                  <p className="text-xs text-[#64748B]">Visible across institutional records and portfolios</p>
                </div>
              </div>
              <StatusIndicator label={user?.role || 'USER'} tone="primary" />
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <InputField
                id="prof-name"
                label="Full Name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <InputField
                id="prof-phone"
                label="Phone / Contact"
                placeholder="+1 / +91 ..."
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>

            <TextareaField
              id="prof-bio"
              label="Bio / Academic Summary"
              rows={2}
              placeholder="Brief academic background and focus areas..."
              value={bio}
              onChange={(e) => setBio(e.target.value)}
            />

            <InputField
              id="prof-skills"
              label="Technical Skills (comma-separated)"
              placeholder="C++, Python, Data Structures, DBMS, React"
              value={skillsInput}
              onChange={(e) => setSkillsInput(e.target.value)}
            />

            <div className="grid sm:grid-cols-3 gap-3">
              <InputField
                id="prof-resume"
                label="Resume URL (https://)"
                type="url"
                placeholder="https://..."
                value={resumeUrl}
                onChange={(e) => setResumeUrl(e.target.value)}
              />
              <InputField
                id="prof-github"
                label="GitHub URL"
                type="url"
                placeholder="https://github.com/..."
                value={githubUrl}
                onChange={(e) => setGithubUrl(e.target.value)}
              />
              <InputField
                id="prof-linkedin"
                label="LinkedIn URL"
                type="url"
                placeholder="https://linkedin.com/in/..."
                value={linkedinUrl}
                onChange={(e) => setLinkedinUrl(e.target.value)}
              />
            </div>
          </Card>

          {/* Projects & Certifications */}
          <Card className="space-y-5">
            <div className="flex items-center gap-2.5 pb-3 border-b border-[#EEF0F6]">
              <span className="w-8 h-8 rounded-xl bg-[#EEF2FF] text-[#4F46E5] flex items-center justify-center">
                <Briefcase className="w-4 h-4" />
              </span>
              <h2 className="nexus-card-heading">Projects &amp; Certifications</h2>
            </div>

            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                Projects ({projects.length})
              </p>
              {projects.map((p, idx) => (
                <div
                  key={`${p.title}-${idx}`}
                  className="p-3.5 border border-[#E5E7EF] bg-[#F6F7FB]/70 rounded-xl flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#0F172A]">{p.title}</p>
                    {p.description && <p className="text-xs text-[#475569] mt-0.5">{p.description}</p>}
                    {p.link && <p className="text-[11px] font-mono text-[#4F46E5] truncate mt-0.5">{p.link}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() => setProjects((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1.5 text-[#94A3B8] hover:text-[#DC2626] hover:bg-red-50 rounded-lg cursor-pointer transition-colors"
                    aria-label={`Remove project ${p.title}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <div className="grid sm:grid-cols-3 gap-2">
                <input
                  placeholder="Project title"
                  value={newProject.title}
                  onChange={(e) => setNewProject({ ...newProject, title: e.target.value })}
                  className="px-3 py-2 text-xs border border-[#E5E7EF] rounded-xl bg-white focus:outline-none focus:border-[#4F46E5]"
                />
                <input
                  placeholder="Short summary"
                  value={newProject.description}
                  onChange={(e) => setNewProject({ ...newProject, description: e.target.value })}
                  className="px-3 py-2 text-xs border border-[#E5E7EF] rounded-xl bg-white focus:outline-none focus:border-[#4F46E5]"
                />
                <div className="flex gap-1.5">
                  <input
                    placeholder="https://..."
                    value={newProject.link}
                    onChange={(e) => setNewProject({ ...newProject, link: e.target.value })}
                    className="flex-1 min-w-0 px-3 py-2 text-xs border border-[#E5E7EF] rounded-xl bg-white focus:outline-none focus:border-[#4F46E5]"
                  />
                  <Button type="button" variant="secondary" size="xs" icon={Plus} onClick={addProject}>
                    Add
                  </Button>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-[#EEF0F6] space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                Certifications ({certifications.length})
              </p>
              {certifications.map((c, idx) => (
                <div
                  key={`${c.name}-${idx}`}
                  className="p-3.5 border border-[#E5E7EF] bg-[#F6F7FB]/70 rounded-xl flex items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-sm font-semibold text-[#0F172A]">{c.name}</p>
                    <p className="text-xs text-[#64748B]">{[c.issuer, c.year].filter(Boolean).join(' · ')}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCertifications((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1.5 text-[#94A3B8] hover:text-[#DC2626] hover:bg-red-50 rounded-lg cursor-pointer transition-colors"
                    aria-label={`Remove certification ${c.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <div className="grid sm:grid-cols-3 gap-2">
                <input
                  placeholder="Certification name"
                  value={newCert.name}
                  onChange={(e) => setNewCert({ ...newCert, name: e.target.value })}
                  className="px-3 py-2 text-xs border border-[#E5E7EF] rounded-xl bg-white focus:outline-none focus:border-[#4F46E5]"
                />
                <input
                  placeholder="Issuing body"
                  value={newCert.issuer}
                  onChange={(e) => setNewCert({ ...newCert, issuer: e.target.value })}
                  className="px-3 py-2 text-xs border border-[#E5E7EF] rounded-xl bg-white focus:outline-none focus:border-[#4F46E5]"
                />
                <div className="flex gap-1.5">
                  <input
                    placeholder="Year"
                    value={newCert.year}
                    onChange={(e) => setNewCert({ ...newCert, year: e.target.value })}
                    className="flex-1 min-w-0 px-3 py-2 text-xs border border-[#E5E7EF] rounded-xl bg-white focus:outline-none focus:border-[#4F46E5]"
                  />
                  <Button type="button" variant="secondary" size="xs" icon={Plus} onClick={addCert}>
                    Add
                  </Button>
                </div>
              </div>
            </div>

            {/* Notification Preferences */}
            <div className="pt-4 border-t border-[#EEF0F6] space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                Notification Preferences
              </p>
              <div className="grid sm:grid-cols-2 gap-2.5 text-xs text-[#334155]">
                {[
                  ['examAlerts', 'Examination reminders & schedule updates'],
                  ['evaluationAlerts', 'Published results & evaluation feedback'],
                  ['proctoringAlerts', 'Proctoring & integrity status notifications'],
                  ['codingAlerts', 'Coding arena & contest updates'],
                  ['systemAlerts', 'Institutional announcements']
                ].map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(notifPrefs[key])}
                      onChange={(e) => setNotifPrefs({ ...notifPrefs, [key]: e.target.checked })}
                      className="rounded border-[#CBD5E1] text-[#4F46E5] focus:ring-[#4F46E5]"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="pt-2">
              <Button type="submit" loading={saving}>
                Save Profile &amp; Preferences
              </Button>
            </div>
          </Card>
        </form>

        {/* Right: Institutional Identity (Read-Only) + Password Security */}
        <div className="lg:col-span-4 space-y-6">
          <Card className="space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-xl bg-[#EEF2FF] text-[#4F46E5] flex items-center justify-center">
                <ShieldCheck className="w-4 h-4" />
              </span>
              <h2 className="nexus-card-heading">Institutional Identity</h2>
            </div>
            <p className="text-xs text-[#64748B] leading-relaxed">
              Academic identity records are verified and managed by Institutional Administration.
            </p>
            <div className="divide-y divide-[#EEF0F6] text-xs">
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-[#64748B]">Email</span>
                <span className="font-semibold text-[#0F172A] truncate">{user?.email}</span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-[#64748B]">Role</span>
                <span className="font-mono font-semibold text-[#4F46E5]">{user?.role}</span>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <span className="text-[#64748B]">{user?.role === 'STUDENT' ? 'Roll Number' : 'Employee ID'}</span>
                <span className="font-mono text-[#0F172A]">{user?.rollNumber || user?.employeeId || '—'}</span>
              </div>
              {user?.academicYear && (
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-[#64748B]">Academic Year</span>
                  <span className="font-mono text-[#0F172A]">{user.academicYear}</span>
                </div>
              )}
              {(user?.batch || user?.section) && (
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-[#64748B]">Batch / Section</span>
                  <span className="font-mono text-[#0F172A]">
                    {[user.batch, user.section ? `Sec ${user.section}` : ''].filter(Boolean).join(' · ')}
                  </span>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <div className="flex items-center gap-2.5 mb-4">
              <span className="w-8 h-8 rounded-xl bg-[#F6F7FB] border border-[#E5E7EF] text-[#0F172A] flex items-center justify-center">
                <KeyRound className="w-4 h-4" />
              </span>
              <h2 className="nexus-card-heading">Change Password</h2>
            </div>
            <form onSubmit={changePassword} className="space-y-3.5">
              <InputField
                id="sec-cur-pass"
                label="Current Password"
                type="password"
                required
                placeholder="Enter current password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
              <InputField
                id="sec-new-pass"
                label="New Password"
                type="password"
                required
                minLength={8}
                placeholder="8+ characters"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
              <Button type="submit" variant="secondary" loading={updatingPassword} className="w-full">
                Update Password
              </Button>
            </form>
          </Card>
        </div>
      </div>
    </WorkspaceLayout>
  );
}
