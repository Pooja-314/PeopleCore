'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, Users, Network } from 'lucide-react';
import { apiRequest } from '@/lib/api';

function OrgTreeNode({ node, depth = 0 }: { node: any; depth?: number }) {
  return (
    <div className={depth > 0 ? 'ml-6 border-l border-stone-200 pl-4 mt-2' : 'mt-2'}>
      <div className="inline-flex items-center gap-3 rounded-lg border border-stone-200 bg-white px-3.5 py-2 shadow-sm">
        <div className="h-8 w-8 rounded-full bg-forest-100 text-forest-800 flex items-center justify-center text-xs font-semibold">
          {node.name
            .split(' ')
            .map((p: string) => p[0])
            .join('')}
        </div>
        <div>
          <div className="text-sm font-medium text-stone-900">{node.name}</div>
          <div className="text-xs text-stone-500">
            {node.designation} · {node.department}
          </div>
        </div>
        {node.directReportsCount > 0 && (
          <span className="rounded-full bg-forest-50 px-2 py-0.5 text-[11px] font-medium text-forest-700">
            {node.directReportsCount} reports
          </span>
        )}
      </div>
      {node.children && node.children.slice(0, 6).map((child: any) => <OrgTreeNode key={child.id} node={child} depth={depth + 1} />)}
    </div>
  );
}

export default function OrganizationPage() {
  const { data: departments = [] } = useQuery({
    queryKey: ['departments'],
    queryFn: () => apiRequest<any[]>('/organization/departments'),
  });
  const { data: orgChart } = useQuery({
    queryKey: ['org-chart'],
    queryFn: () => apiRequest<any>('/organization/org-chart'),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Organization Structure &amp; Hierarchy</h1>
        <p className="text-sm text-stone-600">Departments, teams, and cycle-free reporting hierarchy.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {departments.map((d: any) => (
          <div key={d.id} className="card-surface p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-lg bg-forest-50 text-forest-700 flex items-center justify-center">
                  <Building2 className="h-4 w-4" />
                </div>
                <div>
                  <div className="font-semibold text-stone-900">{d.name}</div>
                  <div className="text-xs font-mono text-stone-500">{d.code}</div>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700">
                <Users className="h-3 w-3" /> {d._count?.employees ?? 0}
              </span>
            </div>
            {d.description && <p className="mt-3 text-xs text-stone-600">{d.description}</p>}
          </div>
        ))}
      </div>

      <div className="card-surface p-6">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-900 mb-4">
          <Network className="h-4 w-4 text-forest-700" />
          Reporting Hierarchy ({orgChart?.totalActive ?? 0} active employees)
        </div>
        <div className="overflow-x-auto pb-2">
          {(orgChart?.roots || []).map((root: any) => (
            <OrgTreeNode key={root.id} node={root} />
          ))}
        </div>
      </div>
    </div>
  );
}
