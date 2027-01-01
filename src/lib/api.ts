// Without a server address the site still converts JavaScript and Python. The server adds AI for more languages.
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const TOKEN = 'codemorph-token';
export const hasServer = Boolean(API);

export interface User { id: number; full_name: string; email: string; role: 'USER' | 'PRO' | 'ADMIN'; is_active: boolean; free_credits_used: number; remaining_free_credits: number | null }
export interface Saved { id: number; source_language: string; target_language: string; source_code: string; target_code: string; created_at: string }

async function ask<T>(path: string, body?: unknown, method = body ? 'POST' : 'GET'): Promise<T> {
  const token = sessionStorage.getItem(TOKEN);
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Error('The server cannot be reached. Check your connection, then try again.'); }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data as T;
  if (res.status === 401 && token) sessionStorage.removeItem(TOKEN);
  const detail = Array.isArray(data.detail) ? data.detail.map((d: { msg: string }) => d.msg.replace(/^Value error, /, '')).join(' ') : data.detail;
  throw new Error(detail || 'The server could not answer. Try again in a minute.');
}
const enter = async (path: string, body: unknown) => { const data = await ask<{ access_token: string; user: User }>(path, body); sessionStorage.setItem(TOKEN, data.access_token); return data.user; };

export const api = {
  remembered: () => hasServer && Boolean(sessionStorage.getItem(TOKEN)),
  me: () => ask<User>('/users/me'),
  signIn: (identifier: string, password: string) => enter('/auth/login', { identifier, password }),
  signUp: (full_name: string, email: string, password: string) => enter('/auth/signup', { full_name, email, password }),
  signOut: () => sessionStorage.removeItem(TOKEN),
  convert: (source_language: string, target_language: string, source_code: string) => ask<Saved & { notes: string[] }>('/conversions/convert', { source_language, target_language, source_code }),
  history: () => ask<Saved[]>('/history'),
  forget: (id: number) => ask<void>(`/history/${id}`, undefined, 'DELETE'),
  metrics: () => ask<{ users: Record<string, number>; conversions: Record<string, number>; pairs: { source: string; target: string; count: number }[] }>('/admin/metrics'),
  people: (search: string) => ask<{ total: number; users: User[] }>(`/admin/users?search=${encodeURIComponent(search)}`),
  change: (id: number, body: Partial<Pick<User, 'role' | 'is_active' | 'free_credits_used'>>) => ask<{ user: User }>(`/admin/users/${id}`, body, 'PATCH'),
};
