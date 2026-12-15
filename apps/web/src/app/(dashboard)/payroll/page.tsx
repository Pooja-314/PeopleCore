'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Play, CheckCircle2, Download, ShieldAlert } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';

export default function PayrollPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [feedback, setFeedback] = useState<string | null>(null);

  const authorized = can('payroll:read');

  const { data: periods = [] } = useQuery({
    queryKey: ['payroll-periods'],
    queryFn: () => apiRequest<any[]>('/payroll/periods'),
    enabled: authorized,
  });

  const { data: runs = [] } = useQuery({
    queryKey: ['payroll-runs'],
    queryFn: () => apiRequest<any[]>('/payroll/runs'),
    enabled: authorized,
  });

  const executeMut = useMutation({
    mutationFn: (payrollPeriodId: string) =>
      apiRequest<any>('/payroll/runs', {
        method: 'POST',
        body: JSON.stringify({
          payrollPeriodId,
          idempotencyKey: `payroll-run-${payrollPeriodId}`,
        }),
      }),
    onSuccess: (res) => {
      setFeedback(
        res.idempotentReplay
          ? 'Idempotency guard active: returned existing payroll run without creating duplicates.'
          : `Payroll calculated via ${res.engine} Decimal engine for ${res.totalEmployees} employees.`
      );
      qc.invalidateQueries({ queryKey: ['payroll-runs'] });
      qc.invalidateQueries({ queryKey: ['payroll-periods'] });
    },
    onError: (err: any) => setFeedback(err.message),
  });

  const approveMut = useMutation({
    mutationFn: (runId: string) => apiRequest(`/payroll/runs/${runId}/approve`, { method: 'POST' }),
    onSuccess: () => {
      setFeedback('Payroll run finalized and immutable payslips generated.');
      qc.invalidateQueries({ queryKey: ['payroll-runs'] });
      qc.invalidateQueries({ queryKey: ['payroll-periods'] });
    },
    onError: (err: any) => setFeedback(err.message),
  });

  const handleExport = async (runId: string) => {
    try {
      const res = await apiRequest<any>(`/payroll/runs/${runId}/export`);
      const blob = new Blob([res.csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `peoplecore-sandbox-payroll-${res.periodCode}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setFeedback(`Downloaded synthetic sandbox CSV (checksum: ${res.checksum.slice(0, 12)}...).`);
    } catch (err: any) {
      setFeedback(err.message);
    }
  };

  if (!authorized) {
    return (
      <div className="card-surface p-8 flex items-start gap-4 border-amber-200 bg-amber-50/50">
        <ShieldAlert className="h-6 w-6 text-amber-700 shrink-0" />
        <div>
          <h2 className="font-semibold text-stone-900">Restricted Payroll Access</h2>
          <p className="text-sm text-stone-600 mt-1">
            Salary structures and payroll runs require explicit Payroll Specialist or Administrator permissions.
            Managers and standard employees can view their own payslips under <strong>My Payslips</strong>.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Payroll Operations &amp; Reconciliation</h1>
        <p className="text-sm text-stone-600">
          Decimal-precision FastAPI payroll runs with idempotency keys, immutability, and synthetic sandbox exports.
        </p>
      </div>

      {feedback && (
        <div className="rounded-lg bg-forest-50 border border-forest-200 px-4 py-2.5 text-sm text-forest-800">{feedback}</div>
      )}

      {/* Open & Closed Payroll Periods */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {periods.map((p: any) => (
          <div key={p.id} className="card-surface p-5 flex items-center justify-between">
            <div>
              <div className="text-xs font-mono text-stone-500">{p.code}</div>
              <div className="text-lg font-semibold text-stone-900">{p.name}</div>
              <div className="text-xs text-stone-500 mt-0.5">
                {p.workingDays} working days · Status: <span className="font-semibold">{p.status}</span>
              </div>
            </div>
            {can('payroll:run') && p.status === 'OPEN' && (
              <button onClick={() => executeMut.mutate(p.id)} disabled={executeMut.isPending} className="btn-primary">
                <Play className="h-4 w-4" />
                Run Payroll
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Payroll Runs Table */}
      <div className="card-surface overflow-x-auto">
        <div className="px-5 py-3.5 border-b border-stone-200 text-sm font-semibold text-stone-900">
          Payroll Run History
        </div>
        <table className="w-full text-left text-sm">
          <thead className="bg-stone-50 text-xs uppercase text-stone-500 border-b border-stone-200">
            <tr>
              <th className="px-4 py-3">Period</th>
              <th className="px-4 py-3">Employees</th>
              <th className="px-4 py-3">Total Gross</th>
              <th className="px-4 py-3">Deductions</th>
              <th className="px-4 py-3">Total Net</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {runs.map((run: any) => (
              <tr key={run.id}>
                <td className="px-4 py-3 font-medium">{run.period?.name}</td>
                <td className="px-4 py-3">{run.totalEmployees}</td>
                <td className="px-4 py-3 font-mono">${Number(run.totalGross).toLocaleString()}</td>
                <td className="px-4 py-3 font-mono text-stone-600">${Number(run.totalDeductions).toLocaleString()}</td>
                <td className="px-4 py-3 font-mono font-semibold text-forest-800">${Number(run.totalNet).toLocaleString()}</td>
                <td className="px-4 py-3">
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                    {run.status}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-2">
                    {run.status !== 'FINALIZED' && can('payroll:approve') && (
                      <button
                        onClick={() => approveMut.mutate(run.id)}
                        className="inline-flex items-center gap-1 rounded-md bg-forest-800 px-2.5 py-1 text-xs text-white hover:bg-forest-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Finalize
                      </button>
                    )}
                    <button
                      onClick={() => handleExport(run.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-stone-300 px-2.5 py-1 text-xs text-stone-700 hover:bg-stone-50"
                    >
                      <Download className="h-3.5 w-3.5" /> Sandbox CSV
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
