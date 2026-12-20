import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import api from './api';
import { PinGate, markActive } from './pinLock';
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
    'collections',
    'visits',
  ].includes(page);
}
export function AccessProvider({ children }: { children: ReactNode }) {
  const [staff, setStaff] = useState<Staff | null>(null),
    [required, setRequired] = useState(false),
    [loading, setLoading] = useState(true),
    [offline, setOffline] = useState(false),
    [error, setError] = useState('');
  const [email, setEmail] = useState('owner@example.com'),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false);
  async function refresh() {
    const config = await api.get('/access/config');
    setRequired(config.data.required);
    try {
      setStaff((await api.get('/access/me')).data);
      setOffline(false);
    } catch (e: any) {
      if (e.response?.status === 401) {
        setStaff(null);
        setOffline(false);
      }
      // Any other failure means this device is still signed in but cannot
      // reach Firebase yet (phone just woke up, slow network). Keep the saved
      // login and retry instead of asking for the password again.
      else {
        setOffline(true);
        throw e;
      }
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
  useEffect(() => {
    if (!offline || staff) return;
    const retry = () => {
      refresh()
        .then(() => setError(''))
        .catch(() => {});
    };
    const timer = setInterval(retry, 5000);
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, [offline, staff]);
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
  if (!staff && offline)
    return (
      <div className="access-screen">
        <div className="access-card">
          <img src="/brand-icon.png" alt="ShopSuite" />
          <p className="shop-eyebrow">ShopSuite</p>
          <h1>Reconnecting…</h1>
          <p>You are still signed in. Waiting for the internet connection; this page opens by itself when it is back.</p>
          <button
            type="button"
            className="shop-primary"
            onClick={() => {
              setError('');
              refresh().catch(() => setError('Still cannot reach ShopSuite. Check Wi-Fi or mobile data.'));
            }}
          >
            Try again now
          </button>
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
        </div>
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
              markActive();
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
  return (
    <Context.Provider value={{ staff, required, refresh, logout }}>
      <PinGate key={staff.id} uid={staff.id} name={staff.name} onUsePassword={logout}>
        {children}
      </PinGate>
    </Context.Provider>
  );
}
