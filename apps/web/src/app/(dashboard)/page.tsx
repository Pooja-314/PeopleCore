'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Users,
  UserCheck,
  UserPlus,
  TrendingDown,
  CalendarClock,
  Wallet,
  Sparkles,
  Calendar,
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

export default function ExecutiveDashboardPage() {
  const { user, can } = useAuth();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => apiRequest<any>('/admin/dashboard'),
  });

  const {
    data: analyticsReport,
    isLoading: analyticsLoading,
    error: analyticsError,
    refetch: refetchAnalytics,
  } = useQuery({
    queryKey: ['workforce-analytics-report'],
    queryFn: () => apiRequest<any>('/analytics/report'),
    enabled: can('analytics:read'),
    retry: false,
  });

  if (isLoading) {
    return <div className="py-12 text-center text-sm text-stone-500">Loading real-time workforce telemetry...</div>;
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

  const kpis = [
    { label: 'Total Employees', value: data.kpis.totalEmployees, sub: `${data.kpis.activeEmployees} active`, icon: Users },
    { label: 'New Hires (90d)', value: data.kpis.newHiresLast90Days, sub: `${data.kpis.onboardingInProgress} onboarding`, icon: UserPlus },
    { label: 'Attrition Rate', value: `${data.kpis.attritionRate}%`, sub: 'Rolling synthetic cohort', icon: TrendingDown },
    { label: 'Pending Leave Approvals', value: data.kpis.pendingLeaveApprovals, sub: 'Awaiting Manager / HR', icon: CalendarClock },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
            Welcome back, {user?.firstName}
          </h1>
          <p className="text-sm text-stone-600 mt-0.5">
            Live enterprise workforce metrics computed directly from PostgreSQL ({user?.role}).
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Link href="/attendance" className="btn-secondary">
            Check In / Out
          </Link>
          <Link href="/assistant" className="btn-primary">
            <Sparkles className="h-4 w-4" />
            Launch AI Agent
          </Link>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="card-surface p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wider text-stone-500">{k.label}</span>
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-forest-50 text-forest-700">
                  <Icon className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-3 text-3xl font-semibold text-stone-900">{k.value}</div>
              <div className="mt-1 text-xs text-stone-500">{k.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card-surface p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-stone-900">Department Headcount Distribution</h2>
              <p className="text-xs text-stone-500">Employees across organizational units</p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.departmentDistribution}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e7e5df" />
                <XAxis dataKey="code" tick={{ fontSize: 12, fill: '#454a46' }} />
                <YAxis tick={{ fontSize: 12, fill: '#454a46' }} />
                <Tooltip />
                <Bar dataKey="count" fill="#155541" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-stone-900">Attendance Trend</h2>
              <p className="text-xs text-stone-500">Daily present vs absent counts</p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.attendanceTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e7e5df" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#454a46' }} />
                <YAxis tick={{ fontSize: 12, fill: '#454a46' }} />
                <Tooltip />
                <Area type="monotone" dataKey="present" stroke="#1a6b51" fill="#addac7" fillOpacity={0.5} />
                <Area type="monotone" dataKey="absent" stroke="#b91c1c" fill="#fecaca" fillOpacity={0.4} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Row: Payroll Status & Upcoming Holidays */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card-surface p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900 mb-3">
            <Wallet className="h-4 w-4 text-forest-700" />
            Latest Payroll Run Status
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
              {data.payrollStatus.redacted ? (
                <div className="mt-2 rounded-lg bg-stone-100 px-3 py-2 text-xs text-stone-600">
                  Financial totals are restricted to Payroll Specialist &amp; Admin roles (RBAC enforced server-side).
                </div>
              ) : (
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

        <div className="card-surface p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900 mb-3">
            <Calendar className="h-4 w-4 text-forest-700" />
            Upcoming Company Holidays
          </div>
          <div className="divide-y divide-stone-100">
            {(data.upcomingHolidays || []).map((h: any) => (
              <div key={h.id} className="flex items-center justify-between py-2.5 text-sm">
                <span className="font-medium text-stone-800">{h.name}</span>
                <span className="font-mono text-xs text-stone-500">{String(h.date).slice(0, 10)}</span>
              </div>
            ))}
            {(!data.upcomingHolidays || data.upcomingHolidays.length === 0) && (
              <p className="text-sm text-stone-500 py-4">No upcoming holidays scheduled.</p>
            )}
          </div>
        </div>
      </div>

      {/* FastAPI Workforce Analytics Live Integration Panel */}
      {can('analytics:read') && (
        <div className="card-surface p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-stone-900">Workforce Analytics Service (FastAPI)</h2>
              <p className="text-xs text-stone-500">Live attendance, absenteeism, overtime &amp; leave utilization metrics</p>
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
