'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { LogIn, LogOut, Clock } from 'lucide-react';
import { apiRequest } from '@/lib/api';

export default function AttendancePage() {
  const qc = useQueryClient();
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: records = [] } = useQuery({
    queryKey: ['attendance-records'],
    queryFn: () => apiRequest<any[]>('/attendance/records?scope=self&limit=30'),
  });

  const { data: shifts = [] } = useQuery({
    queryKey: ['shifts'],
    queryFn: () => apiRequest<any[]>('/attendance/shifts'),
  });

  const punchMut = useMutation({
    mutationFn: (eventType: 'CHECK_IN' | 'CHECK_OUT') =>
      apiRequest('/attendance/punch', {
        method: 'POST',
        body: JSON.stringify({
          eventType,
          idempotencyKey: `ui-punch-${eventType}-${new Date().toISOString().slice(0, 16)}`,
        }),
      }),
    onSuccess: (_data, eventType) => {
      setFeedback(`${eventType === 'CHECK_IN' ? 'Checked in' : 'Checked out'} successfully (UTC recorded).`);
      qc.invalidateQueries({ queryKey: ['attendance-records'] });
    },
    onError: (err: any) => setFeedback(err.message),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-stone-900">Attendance &amp; Shift Management</h1>
          <p className="text-sm text-stone-600">UTC-normalized punches, overnight shift schedules, overtime &amp; corrections.</p>
        </div>
        <div className="flex gap-2.5">
          <button onClick={() => punchMut.mutate('CHECK_IN')} disabled={punchMut.isPending} className="btn-primary">
            <LogIn className="h-4 w-4" />
            Check In
          </button>
          <button onClick={() => punchMut.mutate('CHECK_OUT')} disabled={punchMut.isPending} className="btn-secondary">
            <LogOut className="h-4 w-4" />
            Check Out
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-lg bg-forest-50 border border-forest-200 px-4 py-2.5 text-sm text-forest-800">{feedback}</div>
      )}

      {/* Shifts */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {shifts.map((s: any) => (
          <div key={s.id} className="card-surface p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono font-semibold text-forest-700">{s.shiftType}</span>
              <Clock className="h-4 w-4 text-stone-400" />
            </div>
            <div className="mt-1.5 text-sm font-semibold text-stone-900">{s.name}</div>
            <div className="mt-1 text-xs text-stone-500">
              {s.startTime} – {s.endTime} ({s.timezone}) · Grace {s.graceMinutes}m
            </div>
          </div>
        ))}
      </div>

      {/* Attendance History */}
      <div className="card-surface overflow-x-auto">
        <div className="px-5 py-3.5 border-b border-stone-200 text-sm font-semibold text-stone-900">
          Recent Attendance History
        </div>
        <table className="w-full text-left text-sm">
          <thead className="bg-stone-50 text-xs uppercase text-stone-500 border-b border-stone-200">
            <tr>
              <th className="px-4 py-3">Work Date</th>
              <th className="px-4 py-3">Check In (UTC)</th>
              <th className="px-4 py-3">Check Out (UTC)</th>
              <th className="px-4 py-3">Working Hrs</th>
              <th className="px-4 py-3">Overtime</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {records.map((r: any) => (
              <tr key={r.id}>
                <td className="px-4 py-3 font-mono text-xs">{String(r.workDate).slice(0, 10)}</td>
                <td className="px-4 py-3 font-mono text-xs">{r.checkInAt ? String(r.checkInAt).slice(11, 19) : '—'}</td>
                <td className="px-4 py-3 font-mono text-xs">{r.checkOutAt ? String(r.checkOutAt).slice(11, 19) : '—'}</td>
                <td className="px-4 py-3">{(r.workingMinutes / 60).toFixed(1)}h</td>
                <td className="px-4 py-3">{r.overtimeMinutes > 0 ? `+${r.overtimeMinutes}m` : '—'}</td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      r.status === 'PRESENT'
                        ? 'bg-emerald-50 text-emerald-700'
                        : r.status === 'ABSENT'
                          ? 'bg-red-50 text-red-700'
                          : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {r.status}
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
