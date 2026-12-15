const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('pc_access_token');
}

export function setTokens(accessToken: string, refreshToken: string) {
  localStorage.setItem('pc_access_token', accessToken);
  localStorage.setItem('pc_refresh_token', refreshToken);
}

export function clearTokens() {
  localStorage.removeItem('pc_access_token');
  localStorage.removeItem('pc_refresh_token');
  localStorage.removeItem('pc_user');
}

async function tryRefreshToken(): Promise<boolean> {
  const refreshToken = typeof window !== 'undefined' ? localStorage.getItem('pc_refresh_token') : null;
  if (!refreshToken) return false;
  try {
    const resp = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!resp.ok) return false;
    const json = await resp.json();
    if (json.success && json.data?.accessToken) {
      setTokens(json.data.accessToken, json.data.refreshToken);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function apiRequest<T = any>(
  path: string,
  options: RequestInit & { retryAuth?: boolean } = {}
): Promise<T> {
  const token = getAccessToken();
  const headers: Record<string, string> = {
    ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers as Record<string, string>),
  };

  const resp = await fetch(`${API_BASE}${path}`, { ...options, headers });

  if (resp.status === 401 && options.retryAuth !== false && path !== '/auth/login') {
    const refreshed = await tryRefreshToken();
    if (refreshed) {
      return apiRequest<T>(path, { ...options, retryAuth: false });
    }
    clearTokens();
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
      window.location.href = '/login';
    }
  }

  const json = await resp.json().catch(() => ({ success: false, error: { code: 'PARSE_ERROR', message: 'Invalid response' } }));
  if (!resp.ok || !json.success) {
    throw new ApiError(
      resp.status,
      json.error?.code || 'REQUEST_FAILED',
      json.error?.message || `Request failed with status ${resp.status}`
    );
  }
  return json.data as T;
}

export { API_BASE };
