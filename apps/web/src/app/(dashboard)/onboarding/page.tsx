'use client';

import React from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Circle, ClipboardCheck } from 'lucide-react';
import { apiRequest } from '@/lib/api';

export default function OnboardingPage() {
  const qc = useQueryClient();
  const { data: instances = [], isLoading } = useQuery({
    queryKey: ['onboarding-instances'],
    queryFn: () => apiRequest<any[]>('/onboarding/instances'),
  });

  const toggleTaskMut = useMutation({
    mutationFn: ({ taskId, status }: { taskId: string; status: string }) =>
      apiRequest(`/onboarding/tasks/${taskId}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['onboarding-instances'] }),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Onboarding &amp; Offboarding Workflows</h1>
        <p className="text-sm text-stone-600">Track new-hire checklists, compliance tasks, and IT provisioning.</p>
      </div>

      {isLoading ? (
        <div className="text-sm text-stone-500">Loading onboarding instances...</div>
      ) : instances.length === 0 ? (
        <div className="card-surface p-8 text-center text-sm text-stone-500">No active onboarding workflows.</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {instances.map((inst: any) => {
            const done = inst.tasks.filter((t: any) => t.status === 'COMPLETED').length;
            const pct = inst.tasks.length > 0 ? Math.round((done / inst.tasks.length) * 100) : 0;
            return (
              <div key={inst.id} className="card-surface p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <ClipboardCheck className="h-5 w-5 text-forest-700" />
                    <div>
                      <div className="font-semibold text-stone-900">
                        {inst.employee?.firstName} {inst.employee?.lastName} ({inst.employee?.employeeCode})
                      </div>
                      <div className="text-xs text-stone-500">{inst.workflowType}</div>
                    </div>
                  </div>
                  <span className="rounded-full bg-forest-50 px-2.5 py-0.5 text-xs font-medium text-forest-800">
                    {pct}% Complete
                  </span>
                </div>

                <div className="h-2 w-full rounded-full bg-stone-100 overflow-hidden">
                  <div className="h-full bg-emerald-600 transition-all" style={{ width: `${pct}%` }} />
                </div>

                <div className="space-y-2">
                  {inst.tasks.map((t: any) => (
                    <button
                      key={t.id}
                      onClick={() =>
                        toggleTaskMut.mutate({
                          taskId: t.id,
                          status: t.status === 'COMPLETED' ? 'PENDING' : 'COMPLETED',
                        })
                      }
                      className="flex w-full items-center justify-between rounded-lg border border-stone-200 px-3 py-2 text-left text-sm hover:bg-stone-50"
                    >
                      <div className="flex items-center gap-2.5">
                        {t.status === 'COMPLETED' ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                        ) : (
                          <Circle className="h-4 w-4 text-stone-400 shrink-0" />
                        )}
                        <span className={t.status === 'COMPLETED' ? 'line-through text-stone-400' : 'text-stone-800'}>
                          {t.title}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-stone-500">{t.ownerRole}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
