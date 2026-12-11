# NSAFEE Design System — NEXUS Academic Intelligence Platform

**Product:** NSAFEE  
**Tagline:** *Proctor. Assess. Manage.*  
**Design Identity:** NEXUS — Unified Enterprise SaaS, Modern EdTech & Developer Platform

---

## 1. Frontend Audit Summary (Pre-Redesign Baseline)

Before introducing the unified NEXUS design system, the canonical pure-JavaScript React frontend (`client/src/`) was audited:

- **Canonical Frontend Root:** `client/src/` (Vite 6 + React 19 + Tailwind CSS v4 + React Router v7). Zero TypeScript files exist.
- **Existing Layouts:** Single monolithic `client/src/components/AppLayout.jsx` without collapsible desktop sidebar, breadcrumbs, global search, notification popover, profile dropdown, dedicated `ExamLayout`, or `CodingArenaLayout`.
- **Existing Components:** `AppLayout.jsx`, `ConfirmModal.jsx`, `ProtectedRoute.jsx` (inline ad-hoc utility classes repeated across pages; missing shared `Button`, `Card`, `DataTable`, `InputField`, `Drawer`, `Skeleton`, `EmptyState`, `ErrorState`, `AISurface`, and `Tooltip` primitives).
- **Existing Pages (17 files):** `LoginPage`, `UnauthorizedPage`, `AdminDashboardPage`, `UsersPage`, `AcademicsPage`, `AdminOpsPages`, `FacultyDashboardPage`, `QuestionBankPage`, `AIQuestionGeneratorPage`, `ExamBuilderPage`, `ProctoringPages`, `EvaluationPage`, `StudentPages`, `ExamTakePage`, `VivaPages`, `RAGAssistantPage`, `NotificationsAndProfilePages`.
- **Missing Module Identified:** Integrated **Coding Arena** (problem catalog, Monaco Editor workspace, live sandboxed execution, verdicts/time/memory, submission history, Faculty coding assessment authoring, and AI Coding Coach).
- **Routing & RBAC:** Preserved intact across `/admin/*`, `/faculty/*`, `/student/*`, `/study/rag`, `/notifications`, `/profile`, plus new `/coding` and `/coding/:id` role-aware routes backed by server-enforced JWT + RBAC middleware.

---

## 2. Color Tokens (`:root` CSS Variables)

All surfaces, text hierarchy, borders, and semantic states are governed by CSS custom properties defined in `client/src/index.css`:

| Token | Value | Usage |
| :--- | :--- | :--- |
| `--nexus-primary` | `#4F46E5` | Primary actions, active tabs, key interactive affordances |
| `--nexus-primary-hover` | `#4338CA` | Primary button hover & active emphasis |
| `--nexus-sidebar` | `#111827` | Persistent dark slate navigation rail |
| `--nexus-sidebar-active` | `#263449` | Active sidebar navigation row |
| `--nexus-bg` | `#F8FAFC` | Main workspace canvas (60% neutral field) |
| `--nexus-card` | `#FFFFFF` | Single-elevation flat containers (`1px solid #E2E8F0`) |
| `--nexus-text` | `#0F172A` | Primary headings, labels, and body copy |
| `--nexus-text-secondary` | `#64748B` | Supporting prose, captions, metadata |
| `--nexus-border` | `#E2E8F0` | Hairline container borders and table dividers |
| `--nexus-accent-cyan` | `#06B6D4` | Secondary highlight and subtle AI accent pairing |
| `--nexus-success` | `#10B981` | Accepted verdicts, published states, pass indicators |
| `--nexus-warning` | `#F59E0B` | Pending reviews, medium advisory risk, approaching deadlines |
| `--nexus-danger` | `#EF4444` | Destructive actions, errors, high/critical alerts |

### AI Component Accent Discipline
AI modules (Question Paper Generator, Evaluation Assist, Viva Examiner, Academic RAG, Proctoring Risk Analysis, AI Coding Coach) exclusively use a subtle indigo-to-cyan border/tint (`#4F46E5` → `#06B6D4`) paired with explicit indicators for **AI-generated status**, **processing state**, **citations/limitations**, **human-review mandate**, and **error states**.

---

## 3. Typography Scale

- **UI Sans:** `Inter`, system-ui, sans-serif
- **Code & Telemetry Monospace:** `JetBrains Mono`, ui-monospace, monospace (`font-variant-numeric: tabular-nums` enforced across all KPIs, tables, timers, scores, and execution metrics)

| Level | Size | Weight | Line Height | Usage |
| :--- | :--- | :--- | :--- | :--- |
| Page Title (`h1`) | `26px–30px` (`1.625rem–1.875rem`) | `700` | `1.2` | Top page header |
| Section Heading (`h2`) | `18px–22px` (`1.125rem–1.375rem`) | `600–700` | `1.3` | Primary section titles |
| Card Heading (`h3`) | `15px–17px` (`0.9375rem–1.0625rem`) | `600` | `1.35` | Card headers & table titles |
| Body | `14px–15px` (`0.875rem–0.9375rem`) | `400–500` | `1.55` | Forms, prompts, descriptions |
| Secondary Text | `13px` (`0.8125rem`) | `400` | `1.45` | Helper text, subtitles, table sublines |
| Labels & Captions | `12px` (`0.75rem`) | `500–600` | `1.35` | Input labels, column headers, breadcrumbs |

---

## 4. Spacing & Layout Geometry

- **Desktop Sidebar:** `256px` expanded (`72px` collapsed), fixed dark `#111827` surface, `#263449` active item.
- **Top Navigation Bar:** `68px` height (`#FFFFFF`, `1px solid #E2E8F0` bottom border) housing breadcrumbs, global workspace search, live unread notifications link, and accessible profile menu.
- **Main Content Padding:** `24px` (`p-6`) on tablet/laptop, `32px` (`lg:p-8`) on desktop, max container `1440px`.
- **Single-Elevation Cards:** `#FFFFFF`, `12px` (`rounded-xl`) radius, `1px solid #E2E8F0`, minimal shadow (`0 1px 2px rgba(15, 23, 42, 0.04)`), zero nested card-in-card clutter.

---

## 5. Layout System (`client/src/components/layouts/`)

1. **`MainLayout`** — Core authenticated shell (collapsible sidebar, responsive mobile drawer, 68px topbar with breadcrumbs, quick search, live notifications badge, and profile dropdown).
2. **`AdminLayout`** — Enterprise institutional command center wrapper built on `MainLayout` with Admin-scoped navigation.
3. **`FacultyLayout`** — Dedicated teaching & assessment workspace wrapper built on `MainLayout` with Faculty-scoped navigation.
4. **`StudentLayout`** — Personalized learning platform wrapper built on `MainLayout` with Student-scoped navigation.
5. **`ExamLayout`** — Distraction-free proctored examination shell (no dashboard sidebar/topbar; persistent server timer, exam status, autosave state, proctoring status, camera status, live network status, and submission trigger).
6. **`CodingArenaLayout`** — High-focus developer split-pane layout housing problem switcher, language selector, Run/Submit controls, Monaco dark editor, and test-case execution output console.

---

## 6. Reusable Component Library (`client/src/components/ui/`)

- **Containers:** `Card`, `CardHeader`, `CardBody`, `KPICard`, `AISurface`
- **Controls:** `Button` (`primary`, `secondary`, `outline`, `ghost`, `danger`), `DropdownMenu`, `Tooltip`
- **Data Display:** `DataTable` (searchable, filterable, paginated, row-hover, responsive), `StatusIndicator` (text + semantic color + optional icon, never color-only or decorative pulsing dots)
- **Forms:** `InputField`, `SelectField`, `TextareaField` (label, helper text, error validation, accessible ARIA attributes)
- **Feedback & Overlays:** `ConfirmModal`, `Drawer`, `ToastProvider`, `Skeleton`, `SkeletonTable`, `EmptyState`, `ErrorState`

---

## 7. Responsive & Accessibility Standards

- **Breakpoints:** Desktop (`>=1280px` full sidebar + multi-column workspace), Laptop (`1024px–1279px` collapsible sidebar), Tablet (`768px–1023px` drawer nav + stacked split panes), Mobile (`<768px` drawer nav, single-column grids, touch targets `>=44px`, scrollable responsive tables).
- **Accessibility:** Semantic landmarks (`<aside>`, `<header>`, `<nav>`, `<main>`), keyboard-navigable menus/modals (`Escape` to close), high-contrast WCAG AA text ratios, visible `focus-visible` indigo focus rings, `aria-label` on icon buttons, and `aria-invalid` + `role="alert"` on form errors.
