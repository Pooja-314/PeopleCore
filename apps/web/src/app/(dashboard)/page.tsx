'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Users,
  UserPlus,
  TrendingDown,
  CalendarClock,
  Wallet,
  Sparkles,
  Calendar,
  Clock,
  FileWarning,
  ShieldCheck,
  Activity,
  Briefcase,
  AlertTriangle,
  Bot,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  AreaChart,
  Area,
  CartesianGrid,
} from 'recharts';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';

type DashboardScope = 'ORGANIZATION' | 'ORGANIZATION_HR' | 'PAYROLL' | 'TEAM' | 'SELF';

function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
}: {
  label: string;
  value: string | number;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="card-surface p-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-stone-500">{label}</span>
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-forest-50 text-forest-700">
          <Icon className="h-4 w-4" />
        </div>
      </div>
      <div className="mt-3 text-3xl font-semibold text-stone-900">{value}</div>
      <div className="mt-1 text-xs text-stone-500">{sub}</div>
    </div>
  );
}

function AttendanceTrendCard({
  title,
  subtitle,
  data,
  todayInProgress,
}: {
  title: string;
  subtitle: string;
  data: Array<{ date: string; present: number; absent: number }>;
  todayInProgress?: { date: string; present: number; absent: number; inProgress: true } | null;
}) {
  return (
    <div className="card-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <h2 className="text-sm font-semibold text-stone-900">{title}</h2>
          <p className="text-xs text-stone-500">{subtitle}</p>
        </div>
        {todayInProgress && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-[11px] font-medium text-amber-800">
            <Clock className="h-3 w-3" />
            Today ({todayInProgress.date}) In Progress: {todayInProgress.present} present
          </span>
        )}
      </div>
      {data && data.length > 0 ? (
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e7e5df" />
              <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#454a46' }} />
              <YAxis tick={{ fontSize: 12, fill: '#454a46' }} />
              <Tooltip />
              <Area type="monotone" dataKey="present" stroke="#1a6b51" fill="#addac7" fillOpacity={0.5} />
              <Area type="monotone" dataKey="absent" stroke="#b91c1c" fill="#fecaca" fillOpacity={0.4} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="py-12 text-center text-xs text-stone-500">
          No completed historical attendance days available yet for this scope.
        </div>
      )}
    </div>
  );
}

function HolidaysCard({ holidays }: { holidays: Array<{ id: string; name: string; date: string }> }) {
  return (
    <div className="card-surface p-5">
      <div className="flex items-center gap-2 text-sm font-semibold text-stone-900 mb-3">
        <Calendar className="h-4 w-4 text-forest-700" />
        Upcoming Company Holidays
      </div>
      <div className="divide-y divide-stone-100">
        {(holidays || []).map((h) => (
          <div key={h.id} className="flex items-center justify-between py-2.5 text-sm">
            <span className="font-medium text-stone-800">{h.name}</span>
            <span className="font-mono text-xs text-stone-500">{String(h.date).slice(0, 10)}</span>
          </div>
        ))}
        {(!holidays || holidays.length === 0) && (
          <p className="text-sm text-stone-500 py-4">No upcoming holidays scheduled.</p>
        )}
      </div>
    </div>
  );
}

export default function RoleAwareDashboardPage() {
  const { user, can } = useAuth();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard', user?.id, user?.role],
    queryFn: () => apiRequest<any>('/admin/dashboard'),
    enabled: Boolean(user?.id),
  });

  const {
    data: analyticsReport,
    isLoading: analyticsLoading,
    error: analyticsError,
    refetch: refetchAnalytics,
  } = useQuery({
    queryKey: ['workforce-analytics-report', user?.id, user?.role],
    queryFn: () => apiRequest<any>('/analytics/report'),
    enabled: Boolean(user?.id) && can('analytics:read'),
    retry: false,
  });

  if (isLoading) {
    return <div className="py-12 text-center text-sm text-stone-500">Loading role-scoped workforce telemetry...</div>;
  }

  if (error || !data) {
    return (
      <div className="card-surface p-6 text-sm text-red-700 bg-red-50 border-red-200 flex items-center justify-between">
        <span>Failed to load dashboard metrics: {error instanceof Error ? error.message : 'Unknown error'}</span>
        <button onClick={() => refetch()} className="btn-secondary text-xs">
          Retry
        </button>
      </div>
    );
  }

  const scope: DashboardScope = data.scope || 'SELF';
  const scopeLabel: string = data.scopeLabel || 'My Workspace';

  return (
    <div className="space-y-6">
      {/* Header with Server-Derived Scope Badge & RBAC-Gated CTAs */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
              Welcome back, {user?.firstName}
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full bg-forest-50 border border-forest-200 px-2.5 py-0.5 text-xs font-medium text-forest-800">
              <ShieldCheck className="h-3.5 w-3.5" />
              {scopeLabel}
            </span>
          </div>
          <p className="text-sm text-stone-600 mt-0.5">
            Server-scoped metrics for {user?.role} ({scope}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {can('attendance:punch') && (
            <Link href="/attendance" className="btn-secondary">
              Check In / Out
            </Link>
          )}
          {can('payroll:run') && (
            <Link href="/payroll" className="btn-secondary">
              Payroll Runs
            </Link>
          )}
          {can('agent:run') ? (
            <Link href="/assistant" className="btn-primary">
              <Sparkles className="h-4 w-4" />
              Launch AI Agent
            </Link>
          ) : can('ai:query') ? (
            <Link href="/assistant" className="btn-primary">
              <Bot className="h-4 w-4" />
              AI Policy Assistant
            </Link>
          ) : null}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 1. EMPLOYEE — SELF WORKSPACE                                          */}
      {/* ===================================================================== */}
      {scope === 'SELF' && data.personal && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Today's Attendance"
              value={data.personal.todayAttendance?.status || 'Not Checked In'}
              sub={
                data.personal.todayAttendance?.checkInAt
                  ? `Checked in ${String(data.personal.todayAttendance.checkInAt).slice(11, 16)} UTC`
                  : 'Use Check In / Out to log punch'
              }
              icon={Clock}
            />
            <KpiCard
              label="Assigned Shift"
              value={data.personal.assignedShift?.name || 'Unassigned'}
              sub={
                data.personal.assignedShift
                  ? `${data.personal.assignedShift.startTime}–${data.personal.assignedShift.endTime} (${data.personal.assignedShift.timezone})`
                  : 'No active shift assignment'
              }
              icon={Briefcase}
            />
            <KpiCard
              label="Available Leave Days"
              value={(data.personal.leaveBalances || []).reduce((acc: number, b: any) => acc + (b.available ?? 0), 0)}
              sub={`${(data.personal.leaveBalances || []).length} leave categories`}
              icon={CalendarClock}
            />
            <KpiCard
              label="Latest Net Payslip"
              value={
                data.personal.latestPayslip
                  ? `$${Number(data.personal.latestPayslip.netSalary).toLocaleString()} ${data.personal.latestPayslip.currency}`
                  : 'N/A'
              }
              sub={data.personal.latestPayslip ? data.personal.latestPayslip.period : 'No payslips generated yet'}
              icon={Wallet}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="card-surface p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-stone-900">My Leave Balances</h2>
                <Link href="/leaves" className="text-xs font-medium text-forest-700 hover:underline">
                  Apply for Leave
                </Link>
              </div>
              {(data.personal.leaveBalances || []).length > 0 ? (
                <div className="divide-y divide-stone-100 text-sm">
                  {data.personal.leaveBalances.map((b: any) => (
                    <div key={b.code} className="flex items-center justify-between py-2.5">
                      <div>
                        <span className="font-medium text-stone-800">{b.leaveType}</span>
                        <span className="ml-2 text-xs text-stone-500">
                          ({b.used} used · {b.pending} pending)
                        </span>
                      </div>
                      <span className="font-semibold text-forest-800">{b.available} days left</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-stone-500 py-4">No leave balances allocated for the current year.</p>
              )}
            </div>

            <div className="card-surface p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-stone-900">My Recent Leave Requests</h2>
                <Link href="/leaves" className="text-xs font-medium text-forest-700 hover:underline">
                  View All
                </Link>
              </div>
              {(data.personal.recentLeaveRequests || []).length > 0 ? (
                <div className="divide-y divide-stone-100 text-sm">
                  {data.personal.recentLeaveRequests.map((lr: any) => (
                    <div key={lr.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <div className="font-medium text-stone-800">{lr.leaveType}</div>
                        <div className="text-xs text-stone-500">
                          {String(lr.startDate).slice(0, 10)} → {String(lr.endDate).slice(0, 10)} ({lr.totalDays}d)
                        </div>
                      </div>
                      <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-700">
                        {lr.status}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-stone-500 py-4">No leave requests submitted yet.</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <HolidaysCard holidays={data.upcomingHolidays || []} />
            <div className="card-surface p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-stone-900 mb-2">
                  <FileWarning className="h-4 w-4 text-forest-700" />
                  Personal Document Reminders
                </div>
                <p className="text-sm text-stone-600">
                  {data.personal.expiringDocumentsCount > 0
                    ? `${data.personal.expiringDocumentsCount} personal document(s) expiring within 30 days.`
                    : 'All personal documents are up to date with no expirations in the next 30 days.'}
                </p>
              </div>
              <div className="mt-4">
                <Link href="/documents" className="btn-secondary text-xs">
                  Open Document Center
                </Link>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ===================================================================== */}
      {/* 2. MANAGER — TEAM VIEW                                                */}
      {/* ===================================================================== */}
      {scope === 'TEAM' && data.teamKpis && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="My Team Headcount"
              value={data.teamKpis.teamHeadcount}
              sub={`${data.teamKpis.teamActive} active direct reports`}
              icon={Users}
            />
            <KpiCard
              label="Pending Team Leaves"
              value={data.teamKpis.pendingTeamLeaveApprovals}
              sub="Awaiting your approval"
              icon={CalendarClock}
            />
            <KpiCard
              label="Team Onboarding"
              value={data.teamKpis.teamOnboardingInProgress}
              sub="Active checklists in your team"
              icon={UserPlus}
            />
            <KpiCard
              label="Pending Agent HITL"
              value={data.teamKpis.pendingAgentApprovals}
              sub="Human-in-the-loop proposals"
              icon={Bot}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <AttendanceTrendCard
              title="Team Attendance Trend"
              subtitle="Completed daily present vs absent counts (direct reports only)"
              data={data.attendanceTrend || []}
              todayInProgress={data.todayAttendanceInProgress}
            />

            <div className="card-surface p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-stone-900">Pending Team Leave Requests</h2>
                <Link href="/leaves" className="text-xs font-medium text-forest-700 hover:underline">
                  Review Queue
                </Link>
              </div>
              {(data.pendingTeamLeaves || []).length > 0 ? (
                <div className="divide-y divide-stone-100 text-sm">
                  {data.pendingTeamLeaves.map((lr: any) => (
                    <div key={lr.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <div className="font-medium text-stone-800">{lr.employeeName}</div>
                        <div className="text-xs text-stone-500">
                          {lr.leaveType} · {String(lr.startDate).slice(0, 10)} ({lr.totalDays}d)
                        </div>
                      </div>
                      <span className="rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                        {lr.status}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-stone-500 py-8 text-center">No pending leave requests from your direct reports.</p>
              )}
            </div>
          </div>

          <HolidaysCard holidays={data.upcomingHolidays || []} />
        </>
      )}

      {/* ===================================================================== */}
      {/* 3. PAYROLL_SPECIALIST — PAYROLL OPERATIONS                            */}
      {/* ===================================================================== */}
      {scope === 'PAYROLL' && data.payrollMetrics && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Active Pay Period"
              value={data.payrollMetrics.currentPeriod?.code || 'None Open'}
              sub={data.payrollMetrics.currentPeriod?.name || 'All periods closed'}
              icon={Calendar}
            />
            <KpiCard
              label="Salary Coverage"
              value={`${data.payrollMetrics.salaryCoveragePct}%`}
              sub={`${data.payrollMetrics.salaryStructuresActive} / ${data.payrollMetrics.activeEmployees} active staff`}
              icon={Wallet}
            />
            <KpiCard
              label="Open Payroll Exceptions"
              value={data.payrollMetrics.openExceptionsCount}
              sub="Draft or failed payroll runs"
              icon={AlertTriangle}
            />
            <KpiCard
              label="Payroll Inputs"
              value={`${data.payrollMetrics.overtimeHoursRecorded}h OT`}
              sub={`${data.payrollMetrics.unpaidLeaveDaysApproved} approved unpaid leave days`}
              icon={Clock}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="card-surface p-5">
              <div className="flex items-center gap-2 text-sm font-semibold text-stone-900 mb-3">
                <Wallet className="h-4 w-4 text-forest-700" />
                Latest Payroll Run Disbursement
              </div>
              {data.payrollStatus ? (
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between py-1.5 border-b border-stone-100">
                    <span className="text-stone-500">Pay Period</span>
                    <span className="font-medium">{data.payrollStatus.period}</span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-stone-100">
                    <span className="text-stone-500">Status</span>
                    <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                      {data.payrollStatus.status}
                    </span>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-stone-100">
                    <span className="text-stone-500">Employees Processed</span>
                    <span className="font-medium">{data.payrollStatus.totalEmployees}</span>
                  </div>
                  {!data.payrollStatus.redacted && (
                    <>
                      <div className="flex justify-between py-1.5 border-b border-stone-100">
                        <span className="text-stone-500">Total Gross Payroll</span>
                        <span className="font-medium text-stone-900">
                          ${Number(data.payrollStatus.totalGross).toLocaleString()} {data.payrollStatus.currency}
                        </span>
                      </div>
                      <div className="flex justify-between py-1.5">
                        <span className="text-stone-500">Total Net Disbursement</span>
                        <span className="font-semibold text-forest-800">
                          ${Number(data.payrollStatus.totalNet).toLocaleString()} {data.payrollStatus.currency}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <p className="text-sm text-stone-500">No payroll runs executed yet.</p>
              )}
            </div>

            <div className="card-surface p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-stone-900">Recent Payroll Runs</h2>
                <Link href="/payroll" className="text-xs font-medium text-forest-700 hover:underline">
                  Manage Runs
                </Link>
              </div>
              <div className="divide-y divide-stone-100 text-sm">
                {(data.payrollMetrics.recentRuns || []).map((r: any) => (
                  <div key={r.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <div className="font-medium text-stone-800">{r.period}</div>
                      <div className="text-xs text-stone-500">{r.totalEmployees} employees</div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-medium text-emerald-700">{r.status}</div>
                      {!r.redacted && (
                        <div className="text-xs font-semibold text-stone-900">
                          ${Number(r.totalNet).toLocaleString()} {r.currency}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {(!data.payrollMetrics.recentRuns || data.payrollMetrics.recentRuns.length === 0) && (
                  <p className="text-xs text-stone-500 py-4">No payroll runs recorded yet.</p>
                )}
              </div>
            </div>
          </div>

          <HolidaysCard holidays={data.upcomingHolidays || []} />
        </>
      )}

      {/* ===================================================================== */}
      {/* 4. ADMIN (ORGANIZATION) & HR_OFFICER (ORGANIZATION_HR)                */}
      {/* ===================================================================== */}
      {(scope === 'ORGANIZATION' || scope === 'ORGANIZATION_HR') && data.kpis && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Total Employees"
              value={data.kpis.totalEmployees}
              sub={`${data.kpis.activeEmployees} active`}
              icon={Users}
            />
            <KpiCard
              label="New Hires (90d)"
              value={data.kpis.newHiresLast90Days}
              sub={`${data.kpis.onboardingInProgress} onboarding in progress`}
              icon={UserPlus}
            />
            {scope === 'ORGANIZATION_HR' ? (
              <KpiCard
                label="Expiring Docs (30d)"
                value={data.kpis.expiringDocuments30d}
                sub="Employee compliance tracking"
                icon={FileWarning}
              />
            ) : (
              <KpiCard
                label="Attrition Rate"
                value={`${data.kpis.attritionRate}%`}
                sub="Rolling synthetic cohort"
                icon={TrendingDown}
              />
            )}
            <KpiCard
              label="Pending Leave Approvals"
              value={data.kpis.pendingLeaveApprovals}
              sub={`${data.kpis.hrEscalatedLeaves ?? 0} awaiting HR escalation`}
              icon={CalendarClock}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="card-surface p-5">
              <div className="mb-4">
                <h2 className="text-sm font-semibold text-stone-900">Department Headcount Distribution</h2>
                <p className="text-xs text-stone-500">Employees across organizational units</p>
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.departmentDistribution || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e7e5df" />
                    <XAxis dataKey="code" tick={{ fontSize: 12, fill: '#454a46' }} />
                    <YAxis tick={{ fontSize: 12, fill: '#454a46' }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#155541" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <AttendanceTrendCard
              title="Attendance Trend"
              subtitle="Completed daily present vs absent counts"
              data={data.attendanceTrend || []}
              todayInProgress={data.todayAttendanceInProgress}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {scope === 'ORGANIZATION' && (
              <div className="card-surface p-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
                    <Wallet className="h-4 w-4 text-forest-700" />
                    Latest Payroll Run Status
                  </div>
                  {data.systemHealth && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-[11px] font-medium text-stone-700">
                      <Activity className="h-3 w-3 text-forest-700" />
                      Failed Jobs: {data.systemHealth.failedJobsCount}
                    </span>
                  )}
                </div>
                {data.payrollStatus ? (
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between py-1.5 border-b border-stone-100">
                      <span className="text-stone-500">Pay Period</span>
                      <span className="font-medium">{data.payrollStatus.period}</span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-stone-100">
                      <span className="text-stone-500">Status</span>
                      <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                        {data.payrollStatus.status}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-stone-100">
                      <span className="text-stone-500">Employees Processed</span>
                      <span className="font-medium">{data.payrollStatus.totalEmployees}</span>
                    </div>
                    {!data.payrollStatus.redacted && (
                      <div className="flex justify-between py-1.5">
                        <span className="text-stone-500">Total Net Disbursement</span>
                        <span className="font-semibold text-forest-800">
                          ${Number(data.payrollStatus.totalNet).toLocaleString()} {data.payrollStatus.currency}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-stone-500">No payroll runs executed yet.</p>
                )}
              </div>
            )}

            <HolidaysCard holidays={data.upcomingHolidays || []} />
          </div>
        </>
      )}

      {/* ===================================================================== */}
      {/* FastAPI Workforce Analytics Panel (Server-Scoped for ADMIN/HR/PAY/MGR)*/}
      {/* ===================================================================== */}
      {can('analytics:read') && (
        <div className="card-surface p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-stone-900">
                Workforce Analytics Service (FastAPI) — {analyticsReport?.scopeLabel || scopeLabel}
              </h2>
              <p className="text-xs text-stone-500">
                {scope === 'TEAM'
                  ? 'Server-scoped attendance, absenteeism, overtime & leave utilization for your direct reports'
                  : 'Live attendance, absenteeism, overtime & leave utilization metrics'}
              </p>
            </div>
            {analyticsError && (
              <button onClick={() => refetchAnalytics()} className="btn-secondary text-xs">
                Retry Analytics
              </button>
            )}
          </div>
          {analyticsLoading ? (
            <div className="text-xs text-stone-500 py-3">Loading FastAPI workforce analytics...</div>
          ) : analyticsError ? (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-800">
              Analytics microservice unavailable ({analyticsError instanceof Error ? analyticsError.message : 'offline'}). Core dashboard metrics remain operational.
            </div>
          ) : analyticsReport?.summary ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg bg-stone-50 p-3 border border-stone-200">
                <div className="text-stone-500">Attendance Rate</div>
                <div className="mt-1 text-lg font-semibold text-forest-800">{analyticsReport.summary.attendanceRatePct}%</div>
              </div>
              <div className="rounded-lg bg-stone-50 p-3 border border-stone-200">
                <div className="text-stone-500">Absenteeism Rate</div>
                <div className="mt-1 text-lg font-semibold text-stone-900">{analyticsReport.summary.absenteeismRatePct}%</div>
              </div>
              <div className="rounded-lg bg-stone-50 p-3 border border-stone-200">
                <div className="text-stone-500">Total Overtime</div>
                <div className="mt-1 text-lg font-semibold text-stone-900">{analyticsReport.summary.totalOvertimeHours} hrs</div>
              </div>
              <div className="rounded-lg bg-stone-50 p-3 border border-stone-200">
                <div className="text-stone-500">Approved Leave Types</div>
                <div className="mt-1 text-lg font-semibold text-stone-900">{analyticsReport.leaveUtilization?.length ?? 0}</div>
              </div>
            </div>
          ) : (
            <div className="text-xs text-stone-500">No workforce analytics data available yet.</div>
          )}
        </div>
      )}
    </div>
  );
}
