// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ConfirmModal } from '../../client/src/components/ConfirmModal.jsx';
import { UnauthorizedPage } from '../../client/src/pages/UnauthorizedPage.jsx';
import { LoginPage } from '../../client/src/pages/LoginPage.jsx';
import { AuthProvider } from '../../client/src/context/AuthContext.jsx';
import { ToastProvider } from '../../client/src/context/ToastContext.jsx';
import { KPICard, StatusIndicator, EmptyState, DataTable } from '../../client/src/components/ui/index.jsx';
import { ViolationModal } from '../../client/src/components/exam/ViolationModal.jsx';
import { FloatingProctorPanel } from '../../client/src/components/exam/FloatingProctorPanel.jsx';
import { api } from '../../client/src/services/api.js';

vi.mock('../../client/src/services/api.js', () => ({
  api: {
    post: vi.fn().mockRejectedValue(new Error('No session')),
    get: vi.fn().mockResolvedValue({ data: { needsBootstrap: false } })
  },
  setAccessToken: vi.fn(),
  getAccessToken: vi.fn().mockReturnValue(null),
  getErrorMessage: (err) => err?.message || 'Error'
}));

describe('NSAFEE Frontend Component Unit Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.post.mockRejectedValue(new Error('No session'));
    api.get.mockResolvedValue({ data: { needsBootstrap: false } });
  });

  it('renders ConfirmModal and triggers confirm/cancel callbacks cleanly', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmModal
        open
        title="Confirm Submission"
        message="Submit your attempt now?"
        confirmLabel="Submit Now"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    expect(screen.getByText('Confirm Submission')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Submit Now'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('renders UnauthorizedPage with clear access-restricted message and safe return link', async () => {
    render(
      <MemoryRouter>
        <AuthProvider>
          <UnauthorizedPage />
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/auth/refresh');
    });
    expect(screen.getByText('Access Restricted')).toBeInTheDocument();
    expect(screen.getByText(/Return to Authorized Workspace/i)).toBeInTheDocument();
  });

  it('renders NEXUS UI primitives (KPICard, StatusIndicator, EmptyState) accurately', () => {
    render(
      <div>
        <KPICard label="Active Exams" value={14} helper="Across 3 departments" tone="primary" />
        <StatusIndicator label="Proctoring Verified" tone="success" showIcon />
        <EmptyState title="No Assessments Scheduled" description="Create an exam to publish it here." />
      </div>
    );

    expect(screen.getByText('Active Exams')).toBeInTheDocument();
    expect(screen.getByText('14')).toBeInTheDocument();
    expect(screen.getByText('Across 3 departments')).toBeInTheDocument();
    expect(screen.getByText('Proctoring Verified')).toBeInTheDocument();
    expect(screen.getByText('No Assessments Scheduled')).toBeInTheDocument();
  });

  it('filters DataTable rows client-side via search input', () => {
    const columns = [
      { key: 'code', header: 'Code' },
      { key: 'title', header: 'Subject' }
    ];
    const rows = [
      { id: '1', code: 'CS301', title: 'Data Structures & Algorithms' },
      { id: '2', code: 'CS402', title: 'Database Management Systems' }
    ];

    render(<DataTable columns={columns} rows={rows} searchable searchPlaceholder="Filter subjects..." />);
    expect(screen.getByText('CS301')).toBeInTheDocument();
    expect(screen.getByText('CS402')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Filter subjects...'), { target: { value: 'Database' } });
    expect(screen.queryByText('CS301')).not.toBeInTheDocument();
    expect(screen.getByText('CS402')).toBeInTheDocument();
  });

  it('supports LoginPage mode switching between Sign In, Student Sign Up, and Forgot Password', async () => {
    render(
      <MemoryRouter>
        <ToastProvider>
          <AuthProvider>
            <LoginPage />
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith('/auth/bootstrap-status');
    });

    expect(screen.getByRole('heading', { name: 'Sign In to NSAFEE' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Student Sign Up' }));
    expect(screen.getByRole('heading', { name: 'Student Registration' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(screen.getByRole('heading', { name: 'Reset Password' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Request Reset Token' })).toBeInTheDocument();
  });

  it('renders ViolationModal dynamically for technical warnings vs security violations and dismisses on I UNDERSTAND', () => {
    const onDismiss = vi.fn();
    const { rerender } = render(
      <ViolationModal
        alert={{
          eventType: 'LOW_LIGHT',
          category: 'TECHNICAL_WARNING',
          headerTitle: 'CAMERA ENVIRONMENT WARNING',
          categoryLabel: 'LOW LIGHT',
          explanation: 'Lighting conditions are insufficient for reliable AI monitoring.',
          statusMessage: 'This technical warning has been recorded. It does not automatically count as a cheating violation.',
          confidence: 0.88,
          occurredAt: new Date().toISOString()
        }}
        onDismiss={onDismiss}
      />
    );

    expect(screen.getByText('CAMERA ENVIRONMENT WARNING')).toBeInTheDocument();
    expect(screen.getByText('LOW LIGHT')).toBeInTheDocument();
    expect(screen.getByText(/does not automatically count as a cheating violation/i)).toBeInTheDocument();

    rerender(
      <ViolationModal
        alert={{
          eventId: 'ev-123',
          eventType: 'TAB_SWITCH',
          category: 'SECURITY_VIOLATION',
          severity: 'HIGH',
          headerTitle: 'VIOLATION DETECTED',
          categoryLabel: 'TAB SWITCH DETECTED',
          explanation: 'An unauthorized attempt to leave the examination environment was detected.',
          statusMessage: 'Your examination session has been flagged.',
          confidence: 0.99,
          occurredAt: new Date().toISOString()
        }}
        onDismiss={onDismiss}
      />
    );

    expect(screen.getByText('VIOLATION DETECTED')).toBeInTheDocument();
    expect(screen.getByText('TAB SWITCH DETECTED')).toBeInTheDocument();
    expect(screen.getByText('TYPE: TAB_SWITCH')).toBeInTheDocument();
    expect(screen.getByText('Severity: HIGH')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'I UNDERSTAND' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders FloatingProctorPanel live camera status, multiple-face telemetry, last analysis timestamp, and active warning notice', () => {
    const videoRef = { current: null };
    const lastAnalyzedAt = '2026-12-02T10:15:30.000Z';
    const { rerender } = render(
      <FloatingProctorPanel
        videoRef={videoRef}
        proctoringEnabled
        cameraRequired
        cameraConnected
        monitoringStatus="MONITORING ACTIVE"
        activeWarning=""
        lastAnalyzedAt={lastAnalyzedAt}
        liveIndicators={{
          facePresence: 'PRESENT',
          faceCount: 1,
          multiplePersonActive: false,
          cameraQualityStatus: 'GOOD'
        }}
      />
    );

    expect(screen.getByText('LIVE AI MONITORING')).toBeInTheDocument();
    expect(screen.getByText('PROCTOR STATUS')).toBeInTheDocument();
    expect(screen.getByText('CAMERA CONNECTED')).toBeInTheDocument();
    expect(screen.getByText('MONITORING ACTIVE')).toBeInTheDocument();
    expect(screen.getByText('MULTI-FACE')).toBeInTheDocument();
    expect(screen.getByText('SINGLE / CLEAR')).toBeInTheDocument();
    expect(screen.getByText('LAST ANALYSIS')).toBeInTheDocument();

    rerender(
      <FloatingProctorPanel
        videoRef={videoRef}
        proctoringEnabled
        cameraRequired
        cameraConnected
        monitoringStatus="MULTIPLE FACES"
        activeWarning="MULTIPLE FACES DETECTED"
        liveIndicators={{
          facePresence: 'MULTIPLE',
          faceCount: 2,
          multiplePersonActive: true,
          cameraQualityStatus: 'GOOD'
        }}
      />
    );
    expect(screen.getByText('MULTIPLE (2)')).toBeInTheDocument();
    expect(screen.getByText('MULTIPLE FACES DETECTED')).toBeInTheDocument();
  });
});
