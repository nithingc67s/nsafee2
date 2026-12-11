import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { getHomePathForRole, useAuth } from './context/AuthContext.jsx';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { UnauthorizedPage } from './pages/UnauthorizedPage.jsx';
import { AdminDashboardPage } from './pages/AdminDashboardPage.jsx';
import { UsersPage } from './pages/UsersPage.jsx';
import { AcademicsPage } from './pages/AcademicsPage.jsx';
import { AIConfigPage, AuditLogsPage, SystemSettingsPage } from './pages/AdminOpsPages.jsx';
import { FacultyDashboardPage, FacultySubjectsPage } from './pages/FacultyDashboardPage.jsx';
import { QuestionBankPage } from './pages/QuestionBankPage.jsx';
import { AIQuestionGeneratorPage } from './pages/AIQuestionGeneratorPage.jsx';
import { ExamBuilderPage } from './pages/ExamBuilderPage.jsx';
import { LiveMonitoringPage, ProctoringReviewsPage } from './pages/ProctoringPages.jsx';
import { EvaluationPage } from './pages/EvaluationPage.jsx';
import { StudentDashboardPage, StudentExamsPage, StudentResultsPage, StudentSubjectsPage } from './pages/StudentPages.jsx';
import { ExamTakePage } from './pages/ExamTakePage.jsx';
import { FacultyVivaPage, StudentVivaPage } from './pages/VivaPages.jsx';
import { LiveVivaRoomPage } from './pages/LiveVivaRoomPage.jsx';
import { RAGAssistantPage } from './pages/RAGAssistantPage.jsx';
import { NotificationsPage, ProfilePage } from './pages/NotificationsAndProfilePages.jsx';
import { CodingCatalogPage, CodingProblemArenaPage } from './pages/CodingArenaPage.jsx';
import { AutomationsPage } from './pages/AutomationsPage.jsx';
import { ReportsPage } from './pages/ReportsPage.jsx';
import { FacultyStudentsPage } from './pages/FacultyStudentsPage.jsx';

function RoleHomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-[#64748B] text-sm">
        Loading NSAFEE...
      </div>
    );
  }
  return <Navigate to={user ? getHomePathForRole(user.role) : '/login'} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<RoleHomeRedirect />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/unauthorized" element={<UnauthorizedPage />} />

      {/* Admin Routes */}
      <Route path="/admin/dashboard" element={<ProtectedRoute allowedRoles={['ADMIN']}><AdminDashboardPage /></ProtectedRoute>} />
      <Route path="/admin/users" element={<ProtectedRoute allowedRoles={['ADMIN']}><UsersPage /></ProtectedRoute>} />
      <Route path="/admin/academics" element={<ProtectedRoute allowedRoles={['ADMIN']}><AcademicsPage /></ProtectedRoute>} />
      <Route path="/admin/ai-config" element={<ProtectedRoute allowedRoles={['ADMIN']}><AIConfigPage /></ProtectedRoute>} />
      <Route path="/admin/automations" element={<ProtectedRoute allowedRoles={['ADMIN']}><AutomationsPage /></ProtectedRoute>} />
      <Route path="/admin/reports" element={<ProtectedRoute allowedRoles={['ADMIN']}><ReportsPage /></ProtectedRoute>} />
      <Route path="/admin/audit-logs" element={<ProtectedRoute allowedRoles={['ADMIN']}><AuditLogsPage /></ProtectedRoute>} />
      <Route path="/admin/settings" element={<ProtectedRoute allowedRoles={['ADMIN']}><SystemSettingsPage /></ProtectedRoute>} />

      {/* Faculty & Admin Shared Academic Operations */}
      <Route path="/faculty/dashboard" element={<ProtectedRoute allowedRoles={['FACULTY']}><FacultyDashboardPage /></ProtectedRoute>} />
      <Route path="/faculty/subjects" element={<ProtectedRoute allowedRoles={['FACULTY']}><FacultySubjectsPage /></ProtectedRoute>} />
      <Route path="/faculty/students" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY']}><FacultyStudentsPage /></ProtectedRoute>} />
      <Route path="/faculty/reports" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY']}><ReportsPage /></ProtectedRoute>} />
      <Route path="/faculty/questions" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY']}><QuestionBankPage /></ProtectedRoute>} />
      <Route path="/faculty/ai-generator" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY']}><AIQuestionGeneratorPage /></ProtectedRoute>} />
      <Route path="/faculty/exams" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY']}><ExamBuilderPage /></ProtectedRoute>} />
      <Route path="/faculty/monitoring" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY']}><LiveMonitoringPage /></ProtectedRoute>} />
      <Route path="/faculty/monitoring/:examId" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY']}><LiveMonitoringPage /></ProtectedRoute>} />
      <Route path="/faculty/reviews" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY']}><ProctoringReviewsPage /></ProtectedRoute>} />
      <Route path="/faculty/evaluations" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY']}><EvaluationPage /></ProtectedRoute>} />
      <Route path="/faculty/viva" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY']}><FacultyVivaPage /></ProtectedRoute>} />
      <Route path="/faculty/viva/room/:id" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY']}><LiveVivaRoomPage /></ProtectedRoute>} />

      {/* Student Routes */}
      <Route path="/student/dashboard" element={<ProtectedRoute allowedRoles={['STUDENT']}><StudentDashboardPage /></ProtectedRoute>} />
      <Route path="/student/subjects" element={<ProtectedRoute allowedRoles={['STUDENT']}><StudentSubjectsPage /></ProtectedRoute>} />
      <Route path="/student/exams" element={<ProtectedRoute allowedRoles={['STUDENT']}><StudentExamsPage /></ProtectedRoute>} />
      <Route path="/student/exams/:id/take" element={<ProtectedRoute allowedRoles={['STUDENT']}><ExamTakePage /></ProtectedRoute>} />
      <Route path="/student/results" element={<ProtectedRoute allowedRoles={['STUDENT']}><StudentResultsPage /></ProtectedRoute>} />
      <Route path="/student/viva" element={<ProtectedRoute allowedRoles={['STUDENT']}><StudentVivaPage /></ProtectedRoute>} />
      <Route path="/student/viva/room/:id" element={<ProtectedRoute allowedRoles={['STUDENT']}><LiveVivaRoomPage /></ProtectedRoute>} />

      {/* Integrated Coding Arena & Shared Authenticated Routes */}
      <Route path="/coding" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY', 'STUDENT']}><CodingCatalogPage /></ProtectedRoute>} />
      <Route path="/coding/:id" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY', 'STUDENT']}><CodingProblemArenaPage /></ProtectedRoute>} />
      <Route path="/study/rag" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY', 'STUDENT']}><RAGAssistantPage /></ProtectedRoute>} />
      <Route path="/notifications" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY', 'STUDENT']}><NotificationsPage /></ProtectedRoute>} />
      <Route path="/profile" element={<ProtectedRoute allowedRoles={['ADMIN', 'FACULTY', 'STUDENT']}><ProfilePage /></ProtectedRoute>} />

      <Route path="*" element={<RoleHomeRedirect />} />
    </Routes>
  );
}
