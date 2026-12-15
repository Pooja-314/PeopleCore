'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, ToggleLeft, ToggleRight, AlertTriangle, Activity } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';

export default function AdminPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [simResult, setSimResult] = useState<any>(null);

  const authorized = can('admin:manage');

  const { data: flags = [] } = useQuery({
    queryKey: ['feature-flags'],
    queryFn: () => apiRequest<any[]>('/admin/feature-flags'),
    enabled: authorized,
  });

  const { data: auditLogs = [] } = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => apiRequest<any[]>('/audit?limit=25'),
    enabled: authorized,
  });

  const { data: monitoring } = useQuery({
    queryKey: ['monitoring'],
    queryFn: () => apiRequest<any>('/admin/monitoring'),
    enabled: authorized,
  });

  const toggleFlagMut = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) =>
      apiRequest(`/admin/feature-flags/${key}`, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['feature-flags'] }),
  });

  const simMut = useMutation({
    mutationFn: (scenario: string) =>
      apiRequest('/incidents/simulate', { method: 'POST', body: JSON.stringify({ scenario }) }),
    onSuccess: (res) => {
      setSimResult(res);
      qc.invalidateQueries({ queryKey: ['audit-logs'] });
      qc.invalidateQueries({ queryKey: ['monitoring'] });
    },
  });

  if (!authorized) {
    return <div className="card-surface p-6 text-sm text-stone-600">Administrator permissions required.</div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">System Administration, Observability &amp; Incident Ops</h1>
        <p className="text-sm text-stone-600">Feature flags, immutable audit logs, telemetry metrics, and incident simulations.</p>
      </div>

      {/* Feature Flags */}
      <div className="card-surface p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <ShieldCheck className="h-4 w-4 text-forest-700" />
          Runtime Feature Flags (Graceful AI Degradation)
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {flags.map((f: any) => (
            <div key={f.key} className="flex items-center justify-between rounded-lg border border-stone-200 p-3.5">
              <div>
                <div className="font-mono text-xs font-semibold text-stone-900">{f.key}</div>
                <div className="text-xs text-stone-500">{f.description}</div>
              </div>
              <button
                onClick={() => toggleFlagMut.mutate({ key: f.key, enabled: !f.enabled })}
                className="text-forest-700"
                aria-label={`Toggle ${f.key}`}
              >
                {f.enabled ? <ToggleRight className="h-7 w-7 text-emerald-600" /> : <ToggleLeft className="h-7 w-7 text-stone-400" />}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Incident Simulation Console (Assessment 15) */}
      <div className="card-surface p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          Controlled Incident Response Simulation (Assessment 15)
        </div>
        <div className="flex flex-wrap gap-2">
          {[
            'DUPLICATE_PAYROLL',
            'UNAUTHORIZED_SALARY_ACCESS',
            'FAILED_SCHEDULED_JOB',
            'AI_PROVIDER_OUTAGE',
            'DEGRADED_RETRIEVAL',
            'UNSAFE_AGENT_PROPOSAL',
          ].map((sc) => (
            <button key={sc} onClick={() => simMut.mutate(sc)} className="btn-secondary text-xs">
              Simulate {sc.replace(/_/g, ' ')}
            </button>
          ))}
        </div>
        {simResult && (
          <pre className="rounded-lg bg-forest-950 text-emerald-200 p-4 text-xs overflow-x-auto">
            {JSON.stringify(simResult, null, 2)}
          </pre>
        )}
      </div>

      {/* Live Metrics */}
      {monitoring?.metrics && (
        <div className="card-surface p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <Activity className="h-4 w-4 text-forest-700" />
            Live Operational &amp; AI Metrics
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            {Object.entries(monitoring.metrics).map(([k, v]) => (
              <div key={k} className="rounded-lg bg-stone-50 p-3 border border-stone-200">
                <div className="text-stone-500 font-mono truncate">{k}</div>
                <div className="mt-1 text-lg font-semibold text-stone-900">{String(v)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Audit Logs */}
      <div className="card-surface overflow-x-auto">
        <div className="px-5 py-3.5 border-b border-stone-200 text-sm font-semibold text-stone-900">
          Immutable Security &amp; Operational Audit Trail
        </div>
        <table className="w-full text-left text-xs">
          <thead className="bg-stone-50 uppercase text-stone-500 border-b border-stone-200">
            <tr>
              <th className="px-4 py-2.5">Timestamp</th>
              <th className="px-4 py-2.5">Actor</th>
              <th className="px-4 py-2.5">Action</th>
              <th className="px-4 py-2.5">Resource</th>
              <th className="px-4 py-2.5">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {auditLogs.map((log: any) => (
              <tr key={log.id}>
                <td className="px-4 py-2.5 font-mono">{String(log.createdAt).slice(0, 19).replace('T', ' ')}</td>
                <td className="px-4 py-2.5">
                  {log.actorUser?.email || 'system'} ({log.actorRole || 'SYS'})
                </td>
                <td className="px-4 py-2.5 font-mono font-medium">{log.action}</td>
                <td className="px-4 py-2.5">{log.resourceType}</td>
                <td className="px-4 py-2.5">
                  <span
                    className={`rounded-full px-2 py-0.5 font-medium ${
                      log.status === 'SUCCESS'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-red-50 text-red-700'
                    }`}
                  >
                    {log.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
