import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import LoginPage from '../src/app/login/page';
import AssistantPage from '../src/app/(dashboard)/assistant/page';
import RoleAwareDashboardPage from '../src/app/(dashboard)/page';
import * as apiModule from '../src/lib/api';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

let mockAuthState = {
  login: vi.fn().mockResolvedValue(undefined),
  user: {
    id: 'u-1',
    role: 'EMPLOYEE',
    firstName: 'Alice',
    lastName: 'Smith',
    permissions: ['ai:query', 'attendance:punch', 'payslips:read_own'],
  },
  loading: false,
  can: (perm: string) => mockAuthState.user.permissions.includes(perm),
};

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => mockAuthState,
}));

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  vi.restoreAllMocks();
  mockAuthState = {
    login: vi.fn().mockResolvedValue(undefined),
    user: {
      id: 'u-1',
      role: 'EMPLOYEE',
      firstName: 'Alice',
      lastName: 'Smith',
      permissions: ['ai:query', 'attendance:punch', 'payslips:read_own'],
    },
    loading: false,
    can: (perm: string) => mockAuthState.user.permissions.includes(perm),
  };
});

describe('PeopleCore Frontend Login & Role Selector (Assessment 01 & 12)', () => {
  it('renders PeopleCore branding and all 5 demo role presets', () => {
    render(<LoginPage />);
    expect(screen.getByText('Sign in to PeopleCore')).toBeInTheDocument();
    expect(screen.getByText('Administrator')).toBeInTheDocument();
    expect(screen.getByText('HR Officer')).toBeInTheDocument();
    expect(screen.getByText('Payroll Specialist')).toBeInTheDocument();
    expect(screen.getByText('Manager')).toBeInTheDocument();
    expect(screen.getByText('Employee')).toBeInTheDocument();
  });

  it('updates email field when selecting Payroll Specialist demo preset', () => {
    render(<LoginPage />);
    fireEvent.click(screen.getByText('Payroll Specialist'));
    const emailInput = screen.getByDisplayValue('payroll@peoplecore.local');
    expect(emailInput).toBeInTheDocument();
  });
});

describe('F-04: AI Assistant Conversation History UI', () => {
  it('renders persisted conversations and loads messages when a conversation is selected', async () => {
    vi.spyOn(apiModule, 'apiRequest').mockResolvedValueOnce([
      {
        id: 'conv-1',
        title: 'Annual leave carry-forward inquiry',
        messages: [
          { id: 'm1', role: 'USER', content: 'How many days carry forward?' },
          { id: 'm2', role: 'ASSISTANT', content: 'Up to 5 unused days carry forward.', sourcesJson: [] },
        ],
      },
    ]);

    renderWithQuery(<AssistantPage />);
    const convBtn = await screen.findByText('Annual leave carry-forward inquiry');
    expect(convBtn).toBeInTheDocument();

    fireEvent.click(convBtn);
    await waitFor(() => {
      expect(screen.getByText('How many days carry forward?')).toBeInTheDocument();
      expect(screen.getByText('Up to 5 unused days carry forward.')).toBeInTheDocument();
    });
  });

  it('renders empty state and error state gracefully for conversation history', async () => {
    vi.spyOn(apiModule, 'apiRequest').mockResolvedValueOnce([]);
    renderWithQuery(<AssistantPage />);
    expect(await screen.findByText('No previous conversations yet.')).toBeInTheDocument();

    vi.spyOn(apiModule, 'apiRequest').mockRejectedValueOnce(new Error('Network error'));
    renderWithQuery(<AssistantPage />);
    expect(await screen.findByText('Failed to load conversation history.')).toBeInTheDocument();
  });
});

describe('Role-Aware Dashboard Composition & RBAC Gating', () => {
  it('renders EMPLOYEE My Workspace without executive metrics or Launch AI Agent CTA', async () => {
    vi.spyOn(apiModule, 'apiRequest').mockResolvedValueOnce({
      scope: 'SELF',
      scopeLabel: 'My Workspace',
      personal: {
        todayAttendance: { status: 'PRESENT', checkInAt: '2026-12-15T09:00:00Z' },
        assignedShift: { name: 'Day Shift', startTime: '09:00', endTime: '17:30', timezone: 'UTC' },
        leaveBalances: [{ code: 'ANNUAL', leaveType: 'Annual Leave', used: 3, pending: 0, available: 17 }],
        recentLeaveRequests: [],
        latestPayslip: { period: 'October 2026', netSalary: '5345.00', currency: 'USD' },
        expiringDocumentsCount: 0,
      },
      upcomingHolidays: [],
    });

    renderWithQuery(<RoleAwareDashboardPage />);
    expect(await screen.findByText('My Workspace')).toBeInTheDocument();
    expect(screen.getByText('My Leave Balances')).toBeInTheDocument();
    expect(screen.getByText('AI Policy Assistant')).toBeInTheDocument();
    expect(screen.queryByText('Launch AI Agent')).not.toBeInTheDocument();
    expect(screen.queryByText('Attrition Rate')).not.toBeInTheDocument();
    expect(screen.queryByText('Total Net Disbursement')).not.toBeInTheDocument();
  });

  it('renders MANAGER Team View with 15 direct reports and Launch AI Agent CTA without payroll totals', async () => {
    mockAuthState.user = {
      id: 'u-mgr',
      role: 'MANAGER',
      firstName: 'Aarav',
      lastName: 'Sharma',
      permissions: ['attendance:punch', 'leaves:approve_team', 'analytics:read', 'ai:query', 'agent:run', 'agent:approve'],
    };
    vi.spyOn(apiModule, 'apiRequest')
      .mockResolvedValueOnce({
        scope: 'TEAM',
        scopeLabel: 'Team View',
        teamKpis: {
          teamHeadcount: 15,
          teamActive: 15,
          teamPresentToday: 1,
          teamAbsentToday: 0,
          pendingTeamLeaveApprovals: 2,
          teamOnboardingInProgress: 1,
          pendingAgentApprovals: 0,
        },
        attendanceTrend: [],
        todayAttendanceInProgress: { date: '2026-12-15', present: 1, absent: 0, inProgress: true },
        pendingTeamLeaves: [],
        upcomingHolidays: [],
      })
      .mockResolvedValueOnce({
        scope: 'TEAM',
        scopeLabel: 'Team View',
        summary: { attendanceRatePct: 96, absenteeismRatePct: 4, totalOvertimeHours: 8 },
        leaveUtilization: [],
      });

    renderWithQuery(<RoleAwareDashboardPage />);
    expect(await screen.findByText('Team View')).toBeInTheDocument();
    expect(screen.getByText('My Team Headcount')).toBeInTheDocument();
    expect(screen.getByText('15')).toBeInTheDocument();
    expect(screen.getByText('Launch AI Agent')).toBeInTheDocument();
    expect(screen.getByText(/Today \(2026-12-15\) In Progress/i)).toBeInTheDocument();
    expect(screen.queryByText('Total Net Disbursement')).not.toBeInTheDocument();
  });

  it('renders PAYROLL_SPECIALIST Payroll Operations with net disbursement and without Launch AI Agent', async () => {
    mockAuthState.user = {
      id: 'u-pay',
      role: 'PAYROLL_SPECIALIST',
      firstName: 'Marcus',
      lastName: 'Chen',
      permissions: ['payroll:read', 'payroll:run', 'analytics:read', 'ai:query'],
    };
    vi.spyOn(apiModule, 'apiRequest')
      .mockResolvedValueOnce({
        scope: 'PAYROLL',
        scopeLabel: 'Payroll Operations',
        payrollMetrics: {
          currentPeriod: { code: '2026-11', name: 'November 2026', status: 'OPEN' },
          activeEmployees: 100,
          salaryStructuresActive: 100,
          salaryCoveragePct: 100,
          openExceptionsCount: 0,
          unpaidLeaveDaysApproved: 2,
          overtimeHoursRecorded: 18,
          recentRuns: [],
        },
        payrollStatus: {
          period: 'October 2026',
          status: 'FINALIZED',
          totalEmployees: 30,
          totalGross: '240000.00',
          totalNet: '192000.00',
          currency: 'USD',
        },
        upcomingHolidays: [],
      })
      .mockResolvedValueOnce({
        scope: 'PAYROLL',
        scopeLabel: 'Payroll Operations',
        summary: { attendanceRatePct: 95, absenteeismRatePct: 5, totalOvertimeHours: 18 },
        leaveUtilization: [],
      });

    renderWithQuery(<RoleAwareDashboardPage />);
    expect(await screen.findByText('Payroll Operations')).toBeInTheDocument();
    expect(screen.getByText('Total Net Disbursement')).toBeInTheDocument();
    expect(screen.queryByText('Launch AI Agent')).not.toBeInTheDocument();
    expect(screen.getByText('AI Policy Assistant')).toBeInTheDocument();
  });
});
