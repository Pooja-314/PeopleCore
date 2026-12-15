'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Users,
  Network,
  ClipboardCheck,
  Clock,
  CalendarDays,
  Wallet,
  FileSpreadsheet,
  Award,
  FolderLock,
  Sparkles,
  ShieldCheck,
  LogOut,
  Menu,
  X,
  Bell,
  Search,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: string;
}

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Overview',
    items: [
      { href: '/', label: 'Executive Dashboard', icon: LayoutDashboard },
      { href: '/assistant', label: 'AI & Agentic Ops', icon: Sparkles, permission: 'ai:query' },
    ],
  },
  {
    title: 'People & Organization',
    items: [
      { href: '/employees', label: 'Employee Directory', icon: Users, permission: 'employees:read' },
      { href: '/organization', label: 'Org Chart & Depts', icon: Network, permission: 'organization:read' },
      { href: '/onboarding', label: 'Onboarding', icon: ClipboardCheck, permission: 'onboarding:read' },
    ],
  },
  {
    title: 'Workforce & Time',
    items: [
      { href: '/attendance', label: 'Attendance & Shifts', icon: Clock, permission: 'attendance:punch' },
      { href: '/leaves', label: 'Leave & Approvals', icon: CalendarDays, permission: 'leaves:apply' },
    ],
  },
  {
    title: 'Compensation',
    items: [
      { href: '/payroll', label: 'Payroll Operations', icon: Wallet, permission: 'payroll:read' },
      { href: '/payslips', label: 'My Payslips', icon: FileSpreadsheet, permission: 'payslips:read_own' },
    ],
  },
  {
    title: 'Growth & Governance',
    items: [
      { href: '/performance', label: 'Performance', icon: Award, permission: 'performance:read' },
      { href: '/documents', label: 'Document Center', icon: FolderLock, permission: 'documents:read' },
      { href: '/admin', label: 'System Admin & Audit', icon: ShieldCheck, permission: 'admin:manage' },
    ],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout, can } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchTerm.trim()) {
      router.push(`/employees?search=${encodeURIComponent(searchTerm.trim())}`);
    }
  };

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  return (
    <div className="min-h-screen flex bg-stone-50 text-stone-900">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex flex-col bg-forest-900 text-stone-100 transition-all duration-200 lg:static ${
          collapsed ? 'w-20' : 'w-64'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        <div className="flex h-16 items-center justify-between px-4 border-b border-forest-800">
          <Link href="/" className="flex items-center gap-2.5 overflow-hidden">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 font-bold text-lg">
              P
            </div>
            {!collapsed && (
              <div className="leading-tight">
                <div className="font-semibold tracking-tight text-white">PeopleCore</div>
                <div className="text-[11px] text-emerald-300/80 uppercase tracking-wider">Enterprise HRMS</div>
              </div>
            )}
          </Link>
          <button
            onClick={() => setCollapsed(!collapsed)}
            className="hidden lg:flex h-7 w-7 items-center justify-center rounded-md text-stone-300 hover:bg-forest-800"
            aria-label="Toggle sidebar"
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
          <button onClick={() => setMobileOpen(false)} className="lg:hidden text-stone-300">
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter((i) => !i.permission || can(i.permission));
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.title}>
                {!collapsed && (
                  <div className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-forest-300/70">
                    {group.title}
                  </div>
                )}
                <div className="space-y-1">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    const active = pathname === item.href;
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileOpen(false)}
                        className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                          active
                            ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/20'
                            : 'text-stone-300 hover:bg-forest-800 hover:text-white'
                        }`}
                        title={collapsed ? item.label : undefined}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="border-t border-forest-800 p-3">
          {!collapsed && user && (
            <div className="mb-2 px-2">
              <div className="text-sm font-medium text-white truncate">
                {user.firstName} {user.lastName}
              </div>
              <div className="text-xs text-emerald-300/90 font-mono">{user.role}</div>
            </div>
          )}
          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-stone-300 hover:bg-forest-800 hover:text-white transition"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {!collapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-stone-200 bg-white/90 backdrop-blur px-4 lg:px-8">
          <div className="flex items-center gap-3 flex-1 max-w-lg">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-lg p-2 text-stone-700 hover:bg-stone-100"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <form onSubmit={handleSearch} className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search employees by name, code, or email..."
                className="w-full rounded-lg border border-stone-200 bg-stone-50 pl-9 pr-4 py-1.5 text-sm focus:border-forest-600 focus:bg-white focus:outline-none"
              />
            </form>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-forest-50 border border-forest-200 px-3 py-1 text-xs font-medium text-forest-800">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              ACME Verdant Tenant
            </span>
            <Link
              href="/assistant"
              className="inline-flex items-center gap-1.5 rounded-lg bg-forest-50 px-3 py-1.5 text-xs font-medium text-forest-800 hover:bg-forest-100 transition"
            >
              <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
              Ask AI
            </Link>
            <Link
              href="/leaves"
              className="relative rounded-lg p-2 text-stone-600 hover:bg-stone-100"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
