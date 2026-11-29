import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import api from './api';
export type Role = 'owner' | 'manager' | 'cashier' | 'technician';
export interface Staff {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
}
const Context = createContext<{
  staff: Staff | null;
  required: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}>({ staff: null, required: false, refresh: async () => {}, logout: async () => {} });
export const useAccess = () => useContext(Context);
export function canOpen(role: Role, page: string) {
  if (page === 'settings' || role === 'owner') return true;
  if (role === 'manager') return !['settings', 'backups', 'staff', 'activity'].includes(page);
  if (role === 'technician') return ['repairs', 'customers', 'inventory'].includes(page);
  return [
    'dashboard',
    'billing',
    'estimates',
    'credit',
    'customers',
    'payments',
    'emis',
    'sms',
    'pdf-links',
    'warranty',
  ].includes(page);
}
export function AccessProvider({ children }: { children: ReactNode }) {
  const [staff, setStaff] = useState<Staff | null>(null),
    [required, setRequired] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  const [email, setEmail] = useState('owner@example.com'),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false);
  async function refresh() {
    const config = await api.get('/access/config');
    setRequired(config.data.required);
    try {
      setStaff((await api.get('/access/me')).data);
    } catch (e: any) {
      if (e.response?.status === 401) setStaff(null);
      else throw e;
    }
  }
  useEffect(() => {
    refresh()
      .catch(() => setError('Cannot reach ShopSuite. Check your internet or shop connection.'))
      .finally(() => setLoading(false));
    const signedOut = () => setStaff(null);
    window.addEventListener('shopsuite-signed-out', signedOut);
    return () => window.removeEventListener('shopsuite-signed-out', signedOut);
  }, []);
  async function logout() {
    await api.post('/access/logout');
    setStaff(null);
  }
  if (loading)
    return (
      <div className="access-screen">
        <p>Connecting to ShopSuite…</p>
      </div>
    );
  if (!staff)
    return (
      <div className="access-screen">
        <form
          className="access-card"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError('');
            try {
              const r = await api.post('/access/login', { email, password });
              setPassword('');
              setStaff(r.data);
            } catch (e: any) {
              setError(e.response?.data?.error || 'ShopSuite cannot be reached. Try again when connected.');
            } finally {
              setBusy(false);
            }
          }}
        >
          <img src="/brand-icon.png" alt="ShopSuite" />
          <p className="shop-eyebrow">ShopSuite</p>
          <h1>Welcome to your shop</h1>
          <p>Sign in once on this device. Your session stays saved until you sign out or access is revoked.</p>
          <label className="shop-field">
            <span>Email</span>
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="shop-field">
            <span>Password</span>
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
          <button className="shop-primary" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
          <button
            type="button"
            className="shop-secondary"
            onClick={() => {
              setError('');
              refresh().catch(() => setError('Cannot reach ShopSuite. Check your connection.'));
            }}
          >
            Retry connection
          </button>
        </form>
      </div>
    );
  return <Context.Provider value={{ staff, required, refresh, logout }}>{children}</Context.Provider>;
}
