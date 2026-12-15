'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, Printer } from 'lucide-react';
import { apiRequest } from '@/lib/api';

export default function PayslipsPage() {
  const { data: payslips = [], isLoading } = useQuery({
    queryKey: ['payslips'],
    queryFn: () => apiRequest<any[]>('/payroll/payslips'),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Payslips &amp; Salary Breakdown</h1>
        <p className="text-sm text-stone-600">Resource-level authorized payslips (employees view own records only).</p>
      </div>

      {isLoading ? (
        <div className="text-sm text-stone-500">Loading payslips...</div>
      ) : payslips.length === 0 ? (
        <div className="card-surface p-8 text-center text-sm text-stone-500">No payslips issued yet.</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {payslips.slice(0, 12).map((ps: any) => (
            <div key={ps.id} className="card-surface p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-stone-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <FileSpreadsheet className="h-5 w-5 text-forest-700" />
                  <div>
                    <div className="font-semibold text-stone-900">{ps.payslipNumber}</div>
                    <div className="text-xs text-stone-500">
                      {ps.employee?.firstName} {ps.employee?.lastName} ({ps.employee?.employeeCode}) ·{' '}
                      {ps.payloadJson?.period || 'Pay Period'}
                    </div>
                  </div>
                </div>
                <button onClick={() => window.print()} className="btn-secondary py-1.5 px-3 text-xs">
                  <Printer className="h-3.5 w-3.5" /> Print
                </button>
              </div>
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="rounded-lg bg-stone-50 p-3">
                  <div className="text-[11px] uppercase text-stone-500">Gross</div>
                  <div className="mt-1 font-mono font-semibold text-stone-900">${Number(ps.grossSalary).toLocaleString()}</div>
                </div>
                <div className="rounded-lg bg-stone-50 p-3">
                  <div className="text-[11px] uppercase text-stone-500">Deductions</div>
                  <div className="mt-1 font-mono font-semibold text-red-700">-${Number(ps.totalDeductions).toLocaleString()}</div>
                </div>
                <div className="rounded-lg bg-forest-50 p-3">
                  <div className="text-[11px] uppercase text-forest-700">Net Pay</div>
                  <div className="mt-1 font-mono font-semibold text-forest-900">${Number(ps.netSalary).toLocaleString()}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
