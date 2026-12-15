'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, X, CalendarPlus } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';

export default function LeavesPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [form, setForm] = useState({
    leaveTypeId: '',
    startDate: '2026-12-28',
    endDate: '2026-12-29',
    isHalfDay: false,
    reason: '',
  });
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: leaveTypes = [] } = useQuery({
    queryKey: ['leave-types'],
    queryFn: () => apiRequest<any[]>('/leaves/types'),
  });

  const { data: balances = [] } = useQuery({
    queryKey: ['leave-balances'],
    queryFn: () => apiRequest<any[]>('/leaves/balances?year=2026'),
  });

  const { data: myRequests = [] } = useQuery({
    queryKey: ['leave-requests-self'],
    queryFn: () => apiRequest<any[]>('/leaves/requests?scope=self'),
  });

  const canApprove = can('leaves:approve_team') || can('leaves:approve_all');
  const { data: approvalQueue = [] } = useQuery({
    queryKey: ['leave-requests-queue'],
    queryFn: () => apiRequest<any[]>(`/leaves/requests?scope=${can('leaves:approve_all') ? 'all' : 'team'}`),
    enabled: canApprove,
  });

  const applyMut = useMutation({
    mutationFn: () =>
      apiRequest('/leaves/requests', {
        method: 'POST',
        body: JSON.stringify({ ...form, idempotencyKey: `ui-leave-${Date.now()}` }),
      }),
    onSuccess: () => {
      setFeedback('Leave request submitted transactionally.');
      setForm({ ...form, reason: '' });
      qc.invalidateQueries({ queryKey: ['leave-balances'] });
      qc.invalidateQueries({ queryKey: ['leave-requests-self'] });
      qc.invalidateQueries({ queryKey: ['leave-requests-queue'] });
    },
    onError: (err: any) => setFeedback(err.message),
  });

  const decideMut = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'APPROVED' | 'REJECTED' }) =>
      apiRequest(`/leaves/requests/${id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, comment: `${decision} via PeopleCore portal` }),
      }),
    onSuccess: () => {
      setFeedback('Leave decision recorded and balances updated.');
      qc.invalidateQueries({ queryKey: ['leave-requests-queue'] });
      qc.invalidateQueries({ queryKey: ['leave-balances'] });
    },
    onError: (err: any) => setFeedback(err.message),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Leave Management &amp; Approvals</h1>
        <p className="text-sm text-stone-600">Transactional leave balances, overlap protection, and Manager → HR approval chain.</p>
      </div>

      {feedback && (
        <div className="rounded-lg bg-forest-50 border border-forest-200 px-4 py-2.5 text-sm text-forest-800">{feedback}</div>
      )}

      {/* Leave Balances */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {balances.map((b: any) => (
          <div key={b.id} className="card-surface p-4">
            <div className="text-xs font-medium uppercase tracking-wider text-stone-500">{b.leaveType?.name}</div>
            <div className="mt-2 text-3xl font-semibold text-forest-800">{b.availableDays}</div>
            <div className="mt-1 text-xs text-stone-500">
              Allocated {Number(b.allocatedDays)} · Used {Number(b.usedDays)} · Pending {Number(b.pendingDays)}
            </div>
          </div>
        ))}
      </div>

      {/* Apply Leave Form */}
      <div className="card-surface p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <CalendarPlus className="h-4 w-4 text-forest-700" />
          Apply for Leave
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <select
            value={form.leaveTypeId}
            onChange={(e) => setForm({ ...form, leaveTypeId: e.target.value })}
            className="input-field"
          >
            <option value="">Select Leave Type</option>
            {leaveTypes.map((lt: any) => (
              <option key={lt.id} value={lt.id}>
                {lt.name}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={form.startDate}
            onChange={(e) => setForm({ ...form, startDate: e.target.value })}
            className="input-field"
          />
          <input
            type="date"
            value={form.endDate}
            onChange={(e) => setForm({ ...form, endDate: e.target.value })}
            className="input-field"
          />
          <label className="flex items-center gap-2 text-sm text-stone-700 px-2">
            <input
              type="checkbox"
              checked={form.isHalfDay}
              onChange={(e) => setForm({ ...form, isHalfDay: e.target.checked })}
            />
            Half Day
          </label>
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            placeholder="Reason for leave (min 5 characters)..."
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
            className="input-field flex-1"
          />
          <button
            onClick={() => applyMut.mutate()}
            disabled={applyMut.isPending || !form.leaveTypeId || form.reason.length < 5}
            className="btn-primary"
          >
            {applyMut.isPending ? 'Submitting...' : 'Submit Leave Request'}
          </button>
        </div>
      </div>

      {/* Approval Queue (Managers / HR / Admin) */}
      {canApprove && (
        <div className="card-surface overflow-x-auto">
          <div className="px-5 py-3.5 border-b border-stone-200 text-sm font-semibold text-stone-900">
            Team &amp; Organization Approval Queue
          </div>
          <table className="w-full text-left text-sm">
            <thead className="bg-stone-50 text-xs uppercase text-stone-500 border-b border-stone-200">
              <tr>
                <th className="px-4 py-3">Employee</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Dates</th>
                <th className="px-4 py-3">Days</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Decision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {approvalQueue.map((r: any) => (
                <tr key={r.id}>
                  <td className="px-4 py-3 font-medium">
                    {r.employee?.firstName} {r.employee?.lastName}
                    <div className="text-xs text-stone-500">{r.employee?.department?.name}</div>
                  </td>
                  <td className="px-4 py-3">{r.leaveType?.name}</td>
                  <td className="px-4 py-3 font-mono text-xs">
                    {String(r.startDate).slice(0, 10)} → {String(r.endDate).slice(0, 10)}
                  </td>
                  <td className="px-4 py-3">{Number(r.totalDays)}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-700">
                      {r.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {['PENDING', 'MANAGER_APPROVED', 'ESCALATED'].includes(r.status) && (
                      <div className="flex gap-1.5">
                        <button
                          onClick={() => decideMut.mutate({ id: r.id, decision: 'APPROVED' })}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700"
                        >
                          <Check className="h-3.5 w-3.5" /> Approve
                        </button>
                        <button
                          onClick={() => decideMut.mutate({ id: r.id, decision: 'REJECTED' })}
                          className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700"
                        >
                          <X className="h-3.5 w-3.5" /> Reject
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* My Leave Requests */}
      <div className="card-surface overflow-x-auto">
        <div className="px-5 py-3.5 border-b border-stone-200 text-sm font-semibold text-stone-900">
          My Leave History
        </div>
        <table className="w-full text-left text-sm">
          <thead className="bg-stone-50 text-xs uppercase text-stone-500 border-b border-stone-200">
            <tr>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Dates</th>
              <th className="px-4 py-3">Days</th>
              <th className="px-4 py-3">Reason</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {myRequests.map((r: any) => (
              <tr key={r.id}>
                <td className="px-4 py-3 font-medium">{r.leaveType?.name}</td>
                <td className="px-4 py-3 font-mono text-xs">
                  {String(r.startDate).slice(0, 10)} → {String(r.endDate).slice(0, 10)}
                </td>
                <td className="px-4 py-3">{Number(r.totalDays)}</td>
                <td className="px-4 py-3 text-stone-600">{r.reason}</td>
                <td className="px-4 py-3">
                  <span className="rounded-full bg-forest-50 px-2.5 py-0.5 text-xs font-medium text-forest-800">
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
