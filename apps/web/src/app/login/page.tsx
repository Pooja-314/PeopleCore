'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck, Lock, Mail, Building2, ArrowRight } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';

const DEMO_ROLES = [
  { label: 'Administrator', email: 'admin@peoplecore.local', desc: 'Full HR, Payroll, Security, AI & Admin' },
  { label: 'HR Officer', email: 'hr@peoplecore.local', desc: 'Lifecycle, Onboarding, Leaves, Org, AI Docs' },
  { label: 'Payroll Specialist', email: 'payroll@peoplecore.local', desc: 'Salary Structures, Decimal Payroll Runs, Exports' },
  { label: 'Manager', email: 'manager@peoplecore.local', desc: 'Team Attendance, Leave Approvals, Agent HITL' },
  { label: 'Employee', email: 'employee@peoplecore.local', desc: 'Self-Service Punch, Leave, Own Payslips, AI' },
];

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('admin@peoplecore.local');
  const [password, setPassword] = useState('PeopleCore@2026!');
  const [tenantCode, setTenantCode] = useState('ACME');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password, tenantCode);
      router.push('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-stone-50">
      {/* Left Brand Panel — Deep Forest Green */}
      <div className="hidden lg:flex flex-col justify-between bg-forest-900 p-12 text-stone-100 relative overflow-hidden">
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="relative z-10">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 font-bold text-xl">
              P
            </div>
            <div>
              <div className="text-xl font-semibold tracking-tight text-white">PeopleCore</div>
              <div className="text-xs uppercase tracking-widest text-emerald-300/80">Enterprise HRMS</div>
            </div>
          </div>
          <h1 className="mt-14 text-4xl font-semibold tracking-tight leading-tight text-white">
            Unified Workforce, Payroll Precision &amp; Governed Agentic AI.
          </h1>
          <p className="mt-4 text-base text-stone-300 max-w-md leading-relaxed">
            Built for transactional integrity: Decimal payroll runs, UTC-normalized overnight shifts,
            role-isolated RAG retrieval, and human-in-the-loop workforce automation.
          </p>
        </div>

        <div className="relative z-10 grid grid-cols-3 gap-4 border-t border-forest-800 pt-6">
          <div>
            <div className="text-2xl font-semibold text-emerald-300">105+</div>
            <div className="text-xs text-stone-400 mt-0.5">Synthetic Employees</div>
          </div>
          <div>
            <div className="text-2xl font-semibold text-emerald-300">5 Roles</div>
            <div className="text-xs text-stone-400 mt-0.5">Server-Enforced RBAC</div>
          </div>
          <div>
            <div className="text-2xl font-semibold text-emerald-300">Decimal</div>
            <div className="text-xs text-stone-400 mt-0.5">Idempotent Payroll</div>
          </div>
        </div>
      </div>

      {/* Right Login Form */}
      <div className="flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-md space-y-6">
          <div>
            <h2 className="text-2xl font-semibold text-stone-900">Sign in to PeopleCore</h2>
            <p className="text-sm text-stone-600 mt-1">Enter your organization credentials or select a demo role below.</p>
          </div>

          <form onSubmit={handleSubmit} className="card-surface p-6 space-y-4">
            {error && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-700">
                {error}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Tenant Code</label>
              <div className="relative">
                <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-stone-400" />
                <input
                  type="text"
                  value={tenantCode}
                  onChange={(e) => setTenantCode(e.target.value)}
                  className="input-field pl-9"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Work Email</label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-stone-400" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="input-field pl-9"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-stone-400" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input-field pl-9"
                  required
                />
              </div>
            </div>

            <button type="submit" disabled={submitting} className="btn-primary w-full py-2.5">
              {submitting ? 'Authenticating...' : 'Sign In'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          {/* Development Demo Role Quick-Fill */}
          <div className="card-surface p-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-forest-800 mb-2.5">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              Local Demo Accounts (Password: PeopleCore@2026!)
            </div>
            <div className="space-y-1.5">
              {DEMO_ROLES.map((r) => (
                <button
                  key={r.email}
                  type="button"
                  onClick={() => {
                    setEmail(r.email);
                    setPassword('PeopleCore@2026!');
                  }}
                  className={`w-full text-left rounded-lg border px-3 py-2 text-xs transition ${
                    email === r.email
                      ? 'border-forest-600 bg-forest-50/70 text-forest-900'
                      : 'border-stone-200 hover:bg-stone-50 text-stone-700'
                  }`}
                >
                  <div className="flex items-center justify-between font-medium">
                    <span>{r.label}</span>
                    <span className="font-mono text-[11px] text-stone-500">{r.email}</span>
                  </div>
                  <div className="text-[11px] text-stone-500 mt-0.5">{r.desc}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
