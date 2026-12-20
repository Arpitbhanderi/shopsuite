import { useEffect, useRef, useState, type ReactNode } from 'react';

// A PIN that opens the app on this device after the first password sign-in.
// It is stored per staff account in this device's storage as a salted
// PBKDF2 hash, never in Firebase. The Firebase login stays signed in behind
// it, so the PIN only guards who can look at and use this screen.

export const PIN_DELAYS = [
  { value: 30, label: 'After 30 seconds away' },
  { value: 60, label: 'After 1 minute away' },
  { value: 300, label: 'After 5 minutes away' },
  { value: 900, label: 'After 15 minutes away' },
  { value: -1, label: 'Only when the app is reopened' },
];
const ITERATIONS = 120000;
type Saved = { salt: string; hash: string; length: number; delay: number; iterations: number };
type Attempts = { count: number; until: number };

const key = (uid: string) => 'shopsuite-pin:' + uid;
const attemptsKey = (uid: string) => 'shopsuite-pin-attempts:' + uid;
const ACTIVE_KEY = 'shopsuite-pin-active-at';

function read(uid: string): Saved | null {
  try {
    const value = JSON.parse(localStorage.getItem(key(uid)) || 'null');
    return value?.hash && value?.salt ? value : null;
  } catch {
    return null;
  }
}
const hex = (bytes: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (text: string) => Uint8Array.from(text.match(/../g)!, (h) => parseInt(h, 16));
async function derive(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256));
}

export const validPin = (pin: string) => /^\d{4,6}$/.test(pin);
export const pinSettings = (uid: string) => {
  const saved = read(uid);
  return saved ? { length: saved.length, delay: saved.delay } : null;
};
export async function setPin(uid: string, pin: string, delay: number) {
  if (!validPin(pin)) throw new Error('Use 4 to 6 digits.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const value: Saved = {
    salt: hex(salt),
    hash: await derive(pin, salt, ITERATIONS),
    length: pin.length,
    delay,
    iterations: ITERATIONS,
  };
  localStorage.setItem(key(uid), JSON.stringify(value));
  localStorage.removeItem(attemptsKey(uid));
  markActive();
}
export function setPinDelay(uid: string, delay: number) {
  const saved = read(uid);
  if (saved) localStorage.setItem(key(uid), JSON.stringify({ ...saved, delay }));
}
export async function checkPin(uid: string, pin: string) {
  const saved = read(uid);
  if (!saved) return true;
  return (await derive(pin, unhex(saved.salt), saved.iterations || ITERATIONS)) === saved.hash;
}
export function removePin(uid: string) {
  localStorage.removeItem(key(uid));
  localStorage.removeItem(attemptsKey(uid));
}
function attempts(uid: string): Attempts {
  try {
    return JSON.parse(localStorage.getItem(attemptsKey(uid)) || '') || { count: 0, until: 0 };
  } catch {
    return { count: 0, until: 0 };
  }
}
// Remember when this page was last in use. It survives a page reload (for
// example an automatic update) in the same window, but not reopening the app.
export function markActive() {
  try {
    sessionStorage.setItem(ACTIVE_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
}
function lockedOnOpen(saved: Saved | null) {
  if (!saved) return false;
  const last = Number(sessionStorage.getItem(ACTIVE_KEY) || 0);
  if (!last) return true;
  if (saved.delay < 0) return false;
  return Date.now() - last >= saved.delay * 1000;
}

export function PinGate({
  uid,
  name,
  onUsePassword,
  children,
}: {
  uid: string;
  name: string;
  onUsePassword: () => Promise<void>;
  children: ReactNode;
}) {
  const [locked, setLocked] = useState(() => lockedOnOpen(read(uid)));
  const [pin, setPinText] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [now, setNow] = useState(Date.now());
  const appRef = useRef<HTMLDivElement>(null),
    inputRef = useRef<HTMLInputElement>(null),
    hiddenAt = useRef<number | null>(null);

  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt.current = Date.now();
        markActive();
      } else {
        const saved = read(uid),
          away = hiddenAt.current === null ? 0 : Date.now() - hiddenAt.current;
        hiddenAt.current = null;
        if (saved && saved.delay >= 0 && away >= saved.delay * 1000) setLocked(true);
        else if (!locked) markActive();
      }
    };
    const leave = () => {
      if (!locked) markActive();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', leave);
    };
  }, [uid, locked]);

  // Keep the app mounted under the lock so open drafts survive, but make it
  // unreachable by tapping or keyboard while locked.
  useEffect(() => {
    const app = appRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (app) app.inert = locked;
    if (locked) {
      setPinText('');
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [locked]);

  const wait = Math.max(0, attempts(uid).until - now);
  useEffect(() => {
    if (!wait) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [wait]);

  async function submit(value: string) {
    if (busy || !value || Date.now() < attempts(uid).until) return;
    setBusy(true);
    try {
      if (await checkPin(uid, value)) {
        localStorage.removeItem(attemptsKey(uid));
        setError('');
        setLocked(false);
        markActive();
        return;
      }
      const tries = attempts(uid),
        count = tries.count + 1;
      // Five free tries, then a growing pause: 30 s, 1 min, 2 min ... 15 min.
      const pause = count >= 5 ? Math.min(15 * 60, 30 * 2 ** (count - 5)) * 1000 : 0;
      localStorage.setItem(attemptsKey(uid), JSON.stringify({ count, until: Date.now() + pause }));
      setNow(Date.now());
      setPinText('');
      setError(pause ? 'Wrong PIN.' : `Wrong PIN. ${5 - count} ${5 - count === 1 ? 'try' : 'tries'} left before a pause.`);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  const saved = read(uid);
  return (
    <>
      <div
        ref={appRef}
        aria-hidden={locked || undefined}
        style={locked ? { display: 'contents', visibility: 'hidden' } : { display: 'contents' }}
      >
        {children}
      </div>
      {locked && saved && (
        <div className="access-screen pin-screen">
          <form
            className="access-card"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(pin);
            }}
          >
            <img src="/brand-icon.png" alt="ShopSuite" />
            <p className="shop-eyebrow">ShopSuite</p>
            <h1>Enter your PIN</h1>
            <p>{name}, enter your PIN to open the shop.</p>
            <label className="shop-field">
              <span>PIN</span>
              <input
                ref={inputRef}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                pattern="[0-9]*"
                maxLength={saved.length}
                disabled={busy || wait > 0}
                value={pin}
                className="pin-input"
                onChange={(e) => {
                  const next = e.target.value.replace(/\D/g, '').slice(0, saved.length);
                  setPinText(next);
                  setError('');
                  if (next.length === saved.length) void submit(next);
                }}
              />
            </label>
            {(error || wait > 0) && (
              <p role="alert" className="text-red-700">
                {error} {wait > 0 && `Try again in ${Math.ceil(wait / 1000)} s.`}
              </p>
            )}
            <button className="shop-primary" disabled={busy || wait > 0 || pin.length < 4}>
              {busy ? 'Checking…' : 'Open'}
            </button>
            <button
              type="button"
              className="shop-secondary"
              onClick={async () => {
                if (
                  !confirm(
                    'Sign out and use your email and password instead? On a phone used for sending SMS, open SMS messages afterwards and reconnect it.',
                  )
                )
                  return;
                try {
                  await onUsePassword();
                } catch {
                  setError('Signing out needs the internet. Connect and try again.');
                }
              }}
            >
              Forgot PIN? Sign in with password
            </button>
          </form>
        </div>
      )}
    </>
  );
}
