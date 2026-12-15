'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Award, Target, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';

export default function PerformancePage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [managerNote, setManagerNote] = useState('');
  const [managerRating, setManagerRating] = useState(4.5);
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: goals = [] } = useQuery({
    queryKey: ['perf-goals'],
    queryFn: () => apiRequest<any[]>('/performance/goals'),
  });

  const { data: reviews = [] } = useQuery({
    queryKey: ['perf-reviews'],
    queryFn: () => apiRequest<any[]>('/performance/reviews'),
  });

  const completeReviewMut = useMutation({
    mutationFn: (reviewId: string) =>
      apiRequest(`/performance/reviews/${reviewId}/manager-assessment`, {
        method: 'POST',
        body: JSON.stringify({
          managerAssessment: managerNote || 'Strong execution and technical ownership across H2 milestones.',
          managerRating,
          feedback: 'Recommended for continued technical leadership growth.',
        }),
      }),
    onSuccess: () => {
      setFeedback('Performance review completed and finalized.');
      qc.invalidateQueries({ queryKey: ['perf-reviews'] });
    },
    onError: (err: any) => setFeedback(err.message),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Performance Management &amp; KPIs</h1>
        <p className="text-sm text-stone-600">Review cycles, weighted goals, self-assessments, and manager ratings.</p>
      </div>

      {feedback && (
        <div className="rounded-lg bg-forest-50 border border-forest-200 px-4 py-2.5 text-sm text-forest-800">{feedback}</div>
      )}

      {/* Goals */}
      <div className="card-surface p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <Target className="h-4 w-4 text-forest-700" />
          Active Cycle Goals
        </div>
        <div className="space-y-3">
          {goals.map((g: any) => (
            <div key={g.id} className="rounded-lg border border-stone-200 p-4">
              <div className="flex items-center justify-between">
                <div className="font-medium text-stone-900">{g.title}</div>
                <span className="text-xs font-mono text-forest-700">
                  Weight {g.weight}% · {g.progress}%
                </span>
              </div>
              {g.kpiMetric && <div className="text-xs text-stone-500 mt-1">KPI: {g.kpiMetric}</div>}
              <div className="mt-2.5 h-2 w-full rounded-full bg-stone-100 overflow-hidden">
                <div className="h-full bg-emerald-600" style={{ width: `${g.progress}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Reviews */}
      <div className="card-surface p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
          <Award className="h-4 w-4 text-forest-700" />
          Performance Reviews
        </div>
        {reviews.map((r: any) => (
          <div key={r.id} className="rounded-lg border border-stone-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-semibold text-stone-900">
                  {r.employee?.firstName} {r.employee?.lastName} — {r.cycle?.name}
                </div>
                <div className="text-xs text-stone-500">
                  Reviewer: {r.reviewer?.firstName} {r.reviewer?.lastName}
                </div>
              </div>
              <span className="rounded-full bg-forest-50 px-2.5 py-0.5 text-xs font-medium text-forest-800">{r.status}</span>
            </div>
            {r.selfAssessment && (
              <div className="rounded-lg bg-stone-50 p-3 text-sm text-stone-700">
                <div className="text-xs font-semibold text-stone-500 mb-1">
                  Self-Assessment (Rating: {Number(r.selfRating)}/5)
                </div>
                {r.selfAssessment}
              </div>
            )}
            {r.status === 'MANAGER_REVIEW' && can('performance:review_team') && (
              <div className="space-y-2 pt-2 border-t border-stone-100">
                <textarea
                  value={managerNote}
                  onChange={(e) => setManagerNote(e.target.value)}
                  placeholder="Enter manager evaluation..."
                  className="input-field"
                  rows={2}
                />
                <div className="flex items-center gap-3">
                  <label className="text-xs text-stone-600">
                    Rating (1–5):
                    <input
                      type="number"
                      min={1}
                      max={5}
                      step={0.5}
                      value={managerRating}
                      onChange={(e) => setManagerRating(Number(e.target.value))}
                      className="input-field ml-2 w-20 inline-block"
                    />
                  </label>
                  <button onClick={() => completeReviewMut.mutate(r.id)} className="btn-primary text-xs">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Complete Review
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
