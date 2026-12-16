'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiRequest, clearTokens, setTokens } from '@/lib/api';

export interface SessionUser {
  id: string;
  tenantId: string;
  email: string;
  role: 'EMPLOYEE' | 'MANAGER' | 'HR_OFFICER' | 'PAYROLL_SPECIALIST' | 'ADMIN';
  permissions: string[];
  employeeId: string | null;
  firstName: string;
  lastName: string;
}

interface AuthContextValue {
  user: SessionUser | null;
  loading: boolean;
  login: (email: string, password: string, tenantCode?: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (permission: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const stored = typeof window !== 'undefined' ? localStorage.getItem('pc_user') : null;
    if (stored) {
      try {
        setUser(JSON.parse(stored));
      } catch {
        clearTokens();
      }
    }
    setLoading(false);
  }, []);

  const login = async (email: string, password: string, tenantCode = 'ACME') => {
    const data = await apiRequest<{
      accessToken: string;
      refreshToken: string;
      user: SessionUser;
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, tenantCode }),
    });
    queryClient.clear();
    setTokens(data.accessToken, data.refreshToken);
    localStorage.setItem('pc_user', JSON.stringify(data.user));
    setUser(data.user);
  };

  const logout = async () => {
    try {
      const refreshToken = localStorage.getItem('pc_refresh_token');
      await apiRequest('/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken }) });
    } catch {
      // Ignore network errors during logout
    }
    clearTokens();
    queryClient.clear();
    setUser(null);
  };

  const can = (permission: string) => Boolean(user?.permissions?.includes(permission));

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, can }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
