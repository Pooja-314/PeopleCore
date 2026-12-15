'use client';

import React, { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, UserCheck } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';

export default function EmployeesPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search).get('search');
      if (q) setSearch(q);
    }
  }, []);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    employeeCode: `PC-${Math.floor(1000 + Math.random() * 8999)}`,
    firstName: '',
    lastName: '',
    email: '',
    departmentId: '',
    designationId: '',
    joiningDate: '2026-12-15',
  });
  const [msg, setMsg] = useState<string | null>(null);

  const { data: employees = [], isLoading } = useQuery({
    queryKey: ['employees', search, statusFilter],
    queryFn: () =>
      apiRequest<any[]>(
        `/employees?limit=50${search ? `&search=${encodeURIComponent(search)}` : ''}${statusFilter ? `&status=${statusFilter}` : ''}`
      ),
  });

  const { data: departments = [] } = useQuery({
    queryKey: ['departments'],
    queryFn: () => apiRequest<any[]>('/organization/departments'),
  });

  const { data: designations = [] } = useQuery({
    queryKey: ['designations'],
    queryFn: () => apiRequest<any[]>('/organization/designations'),
  });

  const createMut = useMutation({
    mutationFn: () => apiRequest('/employees', { method: 'POST', body: JSON.stringify(form) }),
    onSuccess: () => {
      setShowCreate(false);
      setMsg('Employee created successfully.');
      qc.invalidateQueries({ queryKey: ['employees'] });
    },
    onError: (err: any) => setMsg(err.message),
  });

  const confirmMut = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/employees/${id}/lifecycle`, {
        method: 'POST',
        body: JSON.stringify({
          changeType: 'CONFIRMED',
          effectiveDate: new Date().toISOString().slice(0, 10),
          reason: 'Completed probation successfully',
        }),
      }),
    onSuccess: () => {
      setMsg('Employee confirmed to ACTIVE status.');
      qc.invalidateQueries({ queryKey: ['employees'] });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-stone-900">Employee Directory</h1>
          <p className="text-sm text-stone-600">Manage workforce profiles, reporting lines, and lifecycle states.</p>
        </div>
        {can('employees:write') && (
          <button onClick={() => setShowCreate(!showCreate)} className="btn-primary">
            <Plus className="h-4 w-4" />
            Add Employee
          </button>
        )}
      </div>

      {msg && (
        <div className="rounded-lg bg-forest-50 border border-forest-200 px-4 py-2.5 text-sm text-forest-800">{msg}</div>
      )}

      {showCreate && (
        <div className="card-surface p-5 space-y-4">
          <h2 className="text-sm font-semibold text-stone-900">Create New Employee</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              placeholder="Employee Code (e.g. PC-1042)"
              value={form.employeeCode}
              onChange={(e) => setForm({ ...form, employeeCode: e.target.value })}
              className="input-field"
            />
            <input
              placeholder="First Name"
              value={form.firstName}
              onChange={(e) => setForm({ ...form, firstName: e.target.value })}
              className="input-field"
            />
            <input
              placeholder="Last Name"
              value={form.lastName}
              onChange={(e) => setForm({ ...form, lastName: e.target.value })}
              className="input-field"
            />
            <input
              type="email"
              placeholder="Work Email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="input-field"
            />
            <select
              value={form.departmentId}
              onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
              className="input-field"
            >
              <option value="">Select Department</option>
              {departments.map((d: any) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <select
              value={form.designationId}
              onChange={(e) => setForm({ ...form, designationId: e.target.value })}
              className="input-field"
            >
              <option value="">Select Designation</option>
              {designations.map((d: any) => (
                <option key={d.id} value={d.id}>
                  {d.title} ({d.grade})
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button onClick={() => setShowCreate(false)} className="btn-secondary">
              Cancel
            </button>
            <button onClick={() => createMut.mutate()} disabled={createMut.isPending} className="btn-primary">
              {createMut.isPending ? 'Saving...' : 'Create Employee'}
            </button>
          </div>
        </div>
      )}

      {/* Filter bar */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-stone-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by name, code, or email..."
            className="input-field pl-9"
          />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="input-field sm:w-48">
          <option value="">All Statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="PROBATION">Probation</option>
          <option value="NOTICE_PERIOD">Notice Period</option>
          <option value="RESIGNED">Resigned</option>
        </select>
      </div>

      {/* Table */}
      <div className="card-surface overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 bg-stone-50 text-xs uppercase text-stone-500">
            <tr>
              <th className="px-4 py-3">Code</th>
              <th className="px-4 py-3">Employee</th>
              <th className="px-4 py-3">Department</th>
              <th className="px-4 py-3">Designation</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {isLoading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-stone-500">
                  Loading employees...
                </td>
              </tr>
            ) : (
              employees.map((emp: any) => (
                <tr key={emp.id} className="hover:bg-stone-50/70">
                  <td className="px-4 py-3 font-mono text-xs text-stone-600">{emp.employeeCode}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-stone-900">
                      {emp.firstName} {emp.lastName}
                    </div>
                    <div className="text-xs text-stone-500">{emp.email}</div>
                  </td>
                  <td className="px-4 py-3 text-stone-700">{emp.department?.name}</td>
                  <td className="px-4 py-3 text-stone-700">{emp.designation?.title}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        emp.status === 'ACTIVE'
                          ? 'bg-emerald-50 text-emerald-700'
                          : emp.status === 'PROBATION'
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-stone-100 text-stone-700'
                      }`}
                    >
                      {emp.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {can('employees:write') && emp.status === 'PROBATION' && (
                      <button
                        onClick={() => confirmMut.mutate(emp.id)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-forest-700 hover:underline"
                      >
                        <UserCheck className="h-3.5 w-3.5" /> Confirm
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
