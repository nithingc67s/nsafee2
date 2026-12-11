import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  Building2,
  Cpu,
  FileSearch,
  Settings,
  BookOpen,
  Database,
  Sparkles,
  ClipboardList,
  Video,
  ShieldCheck,
  CheckSquare,
  MessageSquare,
  FileText,
  Bell,
  UserCircle,
  LogOut,
  Menu,
  X,
  Award,
  Code2,
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  Workflow,
  BarChart3
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { api } from '../../services/api.js';
import { Breadcrumb, PageHeader } from '../ui/index.jsx';

export const NAV_GROUPS_BY_ROLE = {
  ADMIN: [
    {
      section: 'Command Center',
      items: [
        { to: '/admin/dashboard', label: 'Overview', icon: LayoutDashboard },
        { to: '/admin/users', label: 'Users & Roles', icon: Users },
        { to: '/admin/academics', label: 'Academics', icon: Building2 }
      ]
    },
    {
      section: 'Assessments & Integrity',
      items: [
        { to: '/faculty/questions', label: 'Question Bank', icon: Database },
        { to: '/faculty/exams', label: 'Examinations', icon: ClipboardList },
        { to: '/coding', label: 'Coding Arena', icon: Code2 },
        { to: '/faculty/monitoring', label: 'Live Proctoring', icon: Video, aiAccent: 'proctor' },
        { to: '/faculty/reviews', label: 'Integrity Reviews', icon: ShieldCheck, aiAccent: 'proctor' }
      ]
    },
    {
      section: 'Intelligence & Governance',
      items: [
        { to: '/admin/automations', label: 'Automations', icon: Workflow },
        { to: '/admin/reports', label: 'Reports & Exports', icon: BarChart3 },
        { to: '/admin/ai-config', label: 'AI Configuration', icon: Cpu, aiAccent: 'violet' },
        { to: '/admin/audit-logs', label: 'Audit Logs', icon: FileSearch },
        { to: '/admin/settings', label: 'System Settings', icon: Settings }
      ]
    }
  ],
  FACULTY: [
    {
      section: 'Teaching Workspace',
      items: [
        { to: '/faculty/dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { to: '/faculty/subjects', label: 'My Subjects', icon: BookOpen },
        { to: '/faculty/students', label: 'My Students', icon: Users },
        { to: '/faculty/questions', label: 'Question Bank', icon: Database },
        { to: '/faculty/exams', label: 'Examinations', icon: ClipboardList },
        { to: '/coding', label: 'Coding Arena', icon: Code2 }
      ]
    },
    {
      section: 'Monitoring & Grading',
      items: [
        { to: '/faculty/monitoring', label: 'Live Proctoring', icon: Video, aiAccent: 'proctor' },
        { to: '/faculty/reviews', label: 'Integrity Reviews', icon: ShieldCheck, aiAccent: 'proctor' },
        { to: '/faculty/evaluations', label: 'Evaluations', icon: CheckSquare },
        { to: '/faculty/reports', label: 'Reports & Exports', icon: BarChart3 }
      ]
    },
    {
      section: 'AI Academic Tools',
      items: [
        { to: '/faculty/ai-generator', label: 'AI Question Paper', icon: Sparkles, aiAccent: 'violet' },
        { to: '/faculty/viva', label: 'AI Viva Examiner', icon: MessageSquare, aiAccent: 'sky' },
        { to: '/study/rag', label: 'Academic RAG', icon: FileText, aiAccent: 'violet' }
      ]
    }
  ],
  STUDENT: [
    {
      section: 'Learning Platform',
      items: [
        { to: '/student/dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { to: '/student/subjects', label: 'Enrolled Subjects', icon: BookOpen },
        { to: '/student/exams', label: 'Examinations', icon: ClipboardList },
        { to: '/coding', label: 'Coding Arena', icon: Code2 },
        { to: '/student/results', label: 'Published Results', icon: Award }
      ]
    },
    {
      section: 'AI Study & Viva',
      items: [
        { to: '/student/viva', label: 'AI Viva Sessions', icon: MessageSquare, aiAccent: 'sky' },
        { to: '/study/rag', label: 'RAG Study Assistant', icon: FileText, aiAccent: 'violet' }
      ]
    }
  ]
};

function buildBreadcrumbs(pathname, role, title) {
  const rootLabel =
    role === 'ADMIN' ? 'Admin' : role === 'FACULTY' ? 'Faculty' : 'Student';
  const rootPath =
    role === 'ADMIN'
      ? '/admin/dashboard'
      : role === 'FACULTY'
        ? '/faculty/dashboard'
        : '/student/dashboard';

  if (pathname === rootPath) {
    return [{ label: 'NSAFEE', to: rootPath }, { label: title || rootLabel }];
  }
  return [
    { label: rootLabel, to: rootPath },
    { label: title || pathname.split('/').filter(Boolean).pop() || 'Workspace' }
  ];
}

/* Clean Colourful Light Shells — Soft Grey-Blue Sidebar (#F1F5F9) + Crisp White Topbar (#FFFFFF) */
const SHELL_THEMES = {
  'dark-rail': {
    canvas: 'bg-[var(--nexus-bg)] text-[var(--nexus-text)]',
    sidebar: 'bg-[var(--nexus-sidebar-bg)] text-[var(--nexus-text-secondary)] border-r border-[var(--nexus-border)]',
    sidebarHeaderBorder: 'border-[var(--nexus-border)]',
    brandLogo: 'bg-gradient-to-br from-[#4F46E5] to-[#3B82F6]',
    brandTitle: 'text-[var(--nexus-text)]',
    brandSub: 'text-[var(--nexus-primary)]',
    sectionLabel: 'text-[var(--nexus-text-secondary)]/85',
    navActive: 'bg-white text-[var(--nexus-primary)] font-semibold border border-[var(--nexus-primary-border)] shadow-[var(--nexus-shadow-xs)]',
    navIdle: 'text-[var(--nexus-text-secondary)] hover:bg-white/75 hover:text-[var(--nexus-text)] border border-transparent',
    navIconActive: 'text-[var(--nexus-primary)]',
    navIconIdle: 'text-slate-500',
    collapseBtn: 'text-slate-500 hover:text-[var(--nexus-text)] hover:bg-white/80',
    footerText: 'text-[var(--nexus-text)]',
    footerSub: 'text-[var(--nexus-text-secondary)]',
    signOutBtn: 'text-[var(--nexus-text-strong)] bg-white border border-[var(--nexus-border)] hover:bg-[var(--nexus-coral-soft)] hover:text-[var(--nexus-coral-strong)] hover:border-[var(--nexus-coral-border)]',
    topbar: 'bg-white/95 border-b border-[var(--nexus-border)]',
    avatarBg: 'bg-gradient-to-br from-[#4F46E5] to-[#3B82F6]'
  },
  'light-rail': {
    canvas: 'bg-[var(--nexus-bg)] text-[var(--nexus-text)]',
    sidebar: 'bg-[var(--nexus-sidebar-bg)] text-[var(--nexus-text-secondary)] border-r border-[var(--nexus-border)]',
    sidebarHeaderBorder: 'border-[var(--nexus-border)]',
    brandLogo: 'bg-gradient-to-br from-[#3B82F6] to-[#4F46E5]',
    brandTitle: 'text-[var(--nexus-text)]',
    brandSub: 'text-[var(--nexus-blue-text)]',
    sectionLabel: 'text-[var(--nexus-text-secondary)]/85',
    navActive: 'bg-white text-[var(--nexus-blue-text)] font-semibold border border-[var(--nexus-blue-border)] shadow-[var(--nexus-shadow-xs)]',
    navIdle: 'text-[var(--nexus-text-secondary)] hover:bg-white/75 hover:text-[var(--nexus-text)] border border-transparent',
    navIconActive: 'text-[var(--nexus-blue)]',
    navIconIdle: 'text-slate-500',
    collapseBtn: 'text-slate-500 hover:text-[var(--nexus-text)] hover:bg-white/80',
    footerText: 'text-[var(--nexus-text)]',
    footerSub: 'text-[var(--nexus-text-secondary)]',
    signOutBtn: 'text-[var(--nexus-text-strong)] bg-white border border-[var(--nexus-border)] hover:bg-[var(--nexus-coral-soft)] hover:text-[var(--nexus-coral-strong)] hover:border-[var(--nexus-coral-border)]',
    topbar: 'bg-white/95 border-b border-[var(--nexus-border)]',
    avatarBg: 'bg-gradient-to-br from-[#3B82F6] to-[#4F46E5]'
  },
  'student-rail': {
    canvas: 'bg-[var(--nexus-bg)] text-[var(--nexus-text)]',
    sidebar: 'bg-[var(--nexus-sidebar-bg)] text-[var(--nexus-text-secondary)] border-r border-[var(--nexus-border)]',
    sidebarHeaderBorder: 'border-[var(--nexus-border)]',
    brandLogo: 'bg-gradient-to-br from-[#4F46E5] to-[#0D9488]',
    brandTitle: 'text-[var(--nexus-text)]',
    brandSub: 'text-[var(--nexus-teal)]',
    sectionLabel: 'text-[var(--nexus-text-secondary)]/85',
    navActive: 'bg-white text-[var(--nexus-primary)] font-semibold border border-[var(--nexus-primary-border)] shadow-[var(--nexus-shadow-xs)]',
    navIdle: 'text-[var(--nexus-text-secondary)] hover:bg-white/75 hover:text-[var(--nexus-text)] border border-transparent',
    navIconActive: 'text-[var(--nexus-primary)]',
    navIconIdle: 'text-slate-500',
    collapseBtn: 'text-slate-500 hover:text-[var(--nexus-text)] hover:bg-white/80',
    footerText: 'text-[var(--nexus-text)]',
    footerSub: 'text-[var(--nexus-text-secondary)]',
    signOutBtn: 'text-[var(--nexus-text-strong)] bg-white border border-[var(--nexus-border)] hover:bg-[var(--nexus-coral-soft)] hover:text-[var(--nexus-coral-strong)] hover:border-[var(--nexus-coral-border)]',
    topbar: 'bg-white/95 border-b border-[var(--nexus-border)]',
    avatarBg: 'bg-gradient-to-br from-[#4F46E5] to-[#0D9488]'
  },
  'proctor-dark': {
    canvas: 'bg-[var(--nexus-bg)] text-[var(--nexus-text)]',
    sidebar: 'bg-[var(--nexus-sidebar-bg)] text-[var(--nexus-text-secondary)] border-r border-[var(--nexus-border)]',
    sidebarHeaderBorder: 'border-[var(--nexus-border)]',
    brandLogo: 'bg-gradient-to-br from-[#4F46E5] to-[#F97373]',
    brandTitle: 'text-[var(--nexus-text)]',
    brandSub: 'text-[var(--nexus-coral-strong)]',
    sectionLabel: 'text-[var(--nexus-text-secondary)]/85',
    navActive: 'bg-white text-[var(--nexus-primary)] font-semibold border border-[var(--nexus-primary-border)] shadow-[var(--nexus-shadow-xs)]',
    navIdle: 'text-[var(--nexus-text-secondary)] hover:bg-white/75 hover:text-[var(--nexus-text)] border border-transparent',
    navIconActive: 'text-[var(--nexus-coral-strong)]',
    navIconIdle: 'text-slate-500',
    collapseBtn: 'text-slate-500 hover:text-[var(--nexus-text)] hover:bg-white/80',
    footerText: 'text-[var(--nexus-text)]',
    footerSub: 'text-[var(--nexus-text-secondary)]',
    signOutBtn: 'text-[var(--nexus-text-strong)] bg-white border border-[var(--nexus-border)] hover:bg-[var(--nexus-coral-soft)] hover:text-[var(--nexus-coral-strong)] hover:border-[var(--nexus-coral-border)]',
    topbar: 'bg-white/95 border-b border-[var(--nexus-border)]',
    avatarBg: 'bg-gradient-to-br from-[#4F46E5] to-[#3B82F6]'
  }
};

function getNavIconColor(item, isActive, shell) {
  if (item.aiAccent === 'violet') {
    return isActive ? 'text-[var(--nexus-ai-violet)]' : 'text-[var(--nexus-ai-violet)]/80';
  }
  if (item.aiAccent === 'sky') {
    return isActive ? 'text-[var(--nexus-sky)]' : 'text-[var(--nexus-sky)]/80';
  }
  if (item.aiAccent === 'proctor') {
    return isActive ? 'text-[var(--nexus-coral-strong)]' : 'text-slate-500';
  }
  return isActive ? shell.navIconActive : shell.navIconIdle;
}

export function MainLayout({
  title,
  subtitle,
  actions,
  breadcrumbs: customBreadcrumbs,
  theme = null,
  workspaceBadge = null,
  maxWidthClass = 'max-w-[1440px]',
  children
}) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const profileRef = useRef(null);
  const searchRef = useRef(null);

  const resolvedThemeKey =
    theme ||
    (user?.role === 'ADMIN'
      ? 'dark-rail'
      : user?.role === 'FACULTY'
        ? 'light-rail'
        : 'student-rail');
  const shell = SHELL_THEMES[resolvedThemeKey] || SHELL_THEMES['dark-rail'];

  const navGroups = useMemo(() => NAV_GROUPS_BY_ROLE[user?.role] || [], [user?.role]);
  const allNavItems = useMemo(() => {
    const flat = navGroups.flatMap((g) => g.items);
    return [
      ...flat,
      { to: '/notifications', label: 'Notifications', icon: Bell },
      { to: '/profile', label: 'Profile & Account', icon: UserCircle }
    ];
  }, [navGroups]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allNavItems.slice(0, 6);
    return allNavItems.filter((item) => item.label.toLowerCase().includes(q));
  }, [allNavItems, searchQuery]);

  const breadcrumbs =
    customBreadcrumbs || buildBreadcrumbs(location.pathname, user?.role, title);

  useEffect(() => {
    let active = true;
    if (!user) return undefined;
    api
      .get('/notifications')
      .then((res) => {
        if (!active) return;
        const unread = (res.data?.notifications || []).filter((n) => !n.isRead).length;
        setUnreadCount(unread);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user, location.pathname]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (profileRef.current && !profileRef.current.contains(e.target)) setProfileOpen(false);
      if (searchRef.current && !searchRef.current.contains(e.target)) setSearchFocused(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setProfileOpen(false);
        setSearchFocused(false);
        setMobileOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const handleSignOut = async () => {
    setProfileOpen(false);
    setMobileOpen(false);
    await logout();
    navigate('/login', { replace: true });
  };

  const initials = (user?.name || 'U')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();

  const workspaceLabel =
    workspaceBadge ||
    (user?.role === 'ADMIN'
      ? 'ADMIN GOVERNANCE'
      : user?.role === 'FACULTY'
        ? 'FACULTY STUDIO'
        : 'STUDENT PORTAL');

  return (
    <div className={`min-h-screen flex ${shell.canvas}`}>
      {/* Desktop Collapsible Soft Grey-Blue Sidebar */}
      <aside
        className={`hidden lg:flex lg:flex-col shrink-0 transition-[width] duration-200 ${shell.sidebar} ${
          collapsed ? 'lg:w-[72px]' : 'lg:w-[256px]'
        }`}
      >
        {/* Brand Header */}
        <div
          className={`h-16 px-4 border-b ${shell.sidebarHeaderBorder} flex items-center justify-between gap-2`}
        >
          <Link
            to="/"
            className="flex items-center gap-2.5 min-w-0 focus:outline-none"
            title="NSAFEE — Proctor. Assess. Manage."
          >
            <div
              className={`w-8 h-8 rounded-xl ${shell.brandLogo} flex items-center justify-center font-display font-bold text-white text-xs tracking-tight shrink-0 shadow-[var(--nexus-shadow-xs)]`}
            >
              NS
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <p
                  className={`font-display font-bold text-[15px] leading-none tracking-tight ${shell.brandTitle}`}
                >
                  NSAFEE
                </p>
                <p
                  className={`text-[10px] font-semibold tracking-wider mt-1 truncate ${shell.brandSub}`}
                >
                  {workspaceLabel}
                </p>
              </div>
            )}
          </Link>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`p-1.5 rounded-lg shrink-0 transition-colors cursor-pointer ${shell.collapseBtn}`}
          >
            {collapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Role Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Main navigation">
          {navGroups.map((group) => (
            <div key={group.section}>
              {!collapsed && (
                <p
                  className={`px-2.5 mb-2 text-[10.5px] font-semibold uppercase tracking-wider ${shell.sectionLabel}`}
                >
                  {group.section}
                </p>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      title={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        `flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13.5px] font-medium transition-all duration-150 ${
                          isActive ? shell.navActive : shell.navIdle
                        } ${collapsed ? 'justify-center' : ''}`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <Icon className={`w-4 h-4 shrink-0 ${getNavIconColor(item, isActive, shell)}`} />
                          {!collapsed && <span className="truncate">{item.label}</span>}
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Sidebar Footer */}
        <div className={`p-3 border-t ${shell.sidebarHeaderBorder} space-y-2`}>
          {!collapsed && (
            <div className="px-2 py-1">
              <p className={`text-xs font-semibold truncate ${shell.footerText}`}>{user?.name}</p>
              <p className={`text-[11px] truncate ${shell.footerSub}`}>
                {user?.role} · {user?.email}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            title="Sign Out"
            className={`w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-xl transition-colors cursor-pointer ${shell.signOutBtn}`}
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!collapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className={`relative w-64 max-w-[85vw] flex flex-col z-10 ${shell.sidebar}`}>
            <div
              className={`h-16 px-4 border-b ${shell.sidebarHeaderBorder} flex items-center justify-between`}
            >
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-8 h-8 rounded-xl ${shell.brandLogo} flex items-center justify-center font-display font-bold text-white text-xs`}
                >
                  NS
                </div>
                <div>
                  <p className={`font-display font-bold text-sm leading-none ${shell.brandTitle}`}>
                    NSAFEE
                  </p>
                  <p className={`text-[10px] font-semibold tracking-wider mt-0.5 ${shell.brandSub}`}>
                    {workspaceLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation"
                className={`p-1.5 rounded-lg ${shell.collapseBtn}`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
              {navGroups.map((group) => (
                <div key={group.section}>
                  <p
                    className={`px-2.5 mb-2 text-[10.5px] font-semibold uppercase tracking-wider ${shell.sectionLabel}`}
                  >
                    {group.section}
                  </p>
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          onClick={() => setMobileOpen(false)}
                          className={({ isActive }) =>
                            `flex items-center gap-3 px-2.5 py-2.5 rounded-xl text-sm font-medium ${
                              isActive ? shell.navActive : shell.navIdle
                            }`
                          }
                        >
                          {({ isActive }) => (
                            <>
                              <Icon
                                className={`w-4 h-4 shrink-0 ${getNavIconColor(item, isActive, shell)}`}
                              />
                              <span>{item.label}</span>
                            </>
                          )}
                        </NavLink>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
            <div className={`p-4 border-t ${shell.sidebarHeaderBorder}`}>
              <button
                type="button"
                onClick={handleSignOut}
                className={`w-full flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold rounded-xl cursor-pointer ${shell.signOutBtn}`}
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Crisp White Global Topbar (64px) */}
        <header
          className={`h-16 sticky top-0 z-30 backdrop-blur-xs px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 ${shell.topbar}`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-[var(--nexus-border)] text-slate-600 hover:bg-[var(--nexus-surface-subtle)] transition-colors cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>

            <Breadcrumb items={breadcrumbs} className="hidden sm:flex" />
          </div>

          {/* Right Controls: Quick Jump, Notifications, Profile Menu */}
          <div className="flex items-center gap-2.5 shrink-0">
            {/* Global Quick Jump Search */}
            <div ref={searchRef} className="relative hidden md:block w-60 lg:w-64">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-[var(--nexus-text-muted)]" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setSearchFocused(true)}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Jump to module..."
                aria-label="Search modules"
                className="w-full h-9 pl-9 pr-3 text-[13px] rounded-xl border transition-colors focus:outline-none bg-[var(--nexus-bg)] border-[var(--nexus-border)] text-[var(--nexus-text)] placeholder:text-[var(--nexus-text-muted)] focus:bg-white focus:border-[var(--nexus-primary)] focus:ring-2 focus:ring-[var(--nexus-primary)]/15"
              />
              {searchFocused && (
                <div className="absolute right-0 mt-1.5 w-full rounded-xl border shadow-[var(--nexus-shadow-md)] py-1.5 z-40 bg-[var(--nexus-card)] border-[var(--nexus-border)]">
                  {searchResults.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-[var(--nexus-text-secondary)]">
                      No matching module
                    </p>
                  ) : (
                    searchResults.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.to}
                          type="button"
                          onClick={() => {
                            setSearchFocused(false);
                            setSearchQuery('');
                            navigate(item.to);
                          }}
                          className="w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2.5 cursor-pointer text-[var(--nexus-text)] hover:bg-[var(--nexus-bg)]"
                        >
                          <Icon className="w-3.5 h-3.5 text-[var(--nexus-text-muted)]" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Notification Bell */}
            <Link
              to="/notifications"
              aria-label="Notifications"
              className="relative p-2 rounded-xl transition-colors text-[var(--nexus-text-secondary)] hover:text-[var(--nexus-primary)] hover:bg-[var(--nexus-primary-soft)]/50"
            >
              <Bell className="w-[18px] h-[18px]" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--nexus-coral)] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-xs">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </Link>

            {/* Profile Menu */}
            <div ref={profileRef} className="relative">
              <button
                type="button"
                onClick={() => setProfileOpen((o) => !o)}
                className="flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-card)] hover:bg-[var(--nexus-bg)] transition-colors cursor-pointer"
                aria-label="Account menu"
              >
                <span
                  className={`w-7 h-7 rounded-lg ${shell.avatarBg} text-white text-xs font-display font-bold flex items-center justify-center`}
                >
                  {initials}
                </span>
                <span className="hidden sm:block text-left max-w-[124px]">
                  <span className="block text-xs font-semibold truncate leading-tight text-[var(--nexus-text)]">
                    {user?.name}
                  </span>
                  <span className="block text-[10px] leading-tight text-[var(--nexus-text-secondary)]">
                    {user?.role}
                  </span>
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[var(--nexus-text-secondary)]" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-56 rounded-2xl border shadow-[var(--nexus-shadow-md)] py-1.5 z-40 bg-[var(--nexus-card)] border-[var(--nexus-border)]">
                  <div className="px-3.5 py-2.5 border-b border-[var(--nexus-divider)]">
                    <p className="text-xs font-semibold truncate text-[var(--nexus-text)]">
                      {user?.name}
                    </p>
                    <p className="text-[11px] truncate text-[var(--nexus-text-secondary)]">
                      {user?.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      navigate('/profile');
                    }}
                    className="w-full px-3.5 py-2 text-left text-sm flex items-center gap-2.5 cursor-pointer text-[var(--nexus-text)] hover:bg-[var(--nexus-bg)]"
                  >
                    <UserCircle className="w-4 h-4 text-slate-400" />
                    <span>Profile &amp; Security</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      navigate('/notifications');
                    }}
                    className="w-full px-3.5 py-2 text-left text-sm flex items-center gap-2.5 cursor-pointer text-[var(--nexus-text)] hover:bg-[var(--nexus-bg)]"
                  >
                    <Bell className="w-4 h-4 text-slate-400" />
                    <span>Notifications</span>
                  </button>
                  <div className="my-1 border-t border-[var(--nexus-divider)]" />
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="w-full px-3.5 py-2 text-left text-sm flex items-center gap-2.5 cursor-pointer text-[var(--nexus-coral-strong)] hover:bg-[var(--nexus-coral-soft)]"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Header + Content */}
        <main className={`flex-1 px-4 sm:px-6 lg:px-8 py-6 lg:py-7 ${maxWidthClass} w-full mx-auto`}>
          {(title || actions) && (
            <PageHeader title={title} subtitle={subtitle} actions={actions} className="mb-6" />
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
