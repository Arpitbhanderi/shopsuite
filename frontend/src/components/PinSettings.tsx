import { useState } from 'react';
import { Field } from './ShopUI';
import { PIN_DELAYS, checkPin, pinSettings, removePin, setPin, setPinDelay, validPin } from '../services/pinLock';

// App PIN for this device: set, change, remove, and when to ask for it.
export default function PinSettings({ uid }: { uid: string }) {
  const [current, setCurrent] = useState(() => pinSettings(uid));
  const [mode, setMode] = useState<'' | 'set' | 'remove'>(''),
    [oldPin, setOldPin] = useState(''),
    [pin, setPinText] = useState(''),
    [again, setAgain] = useState(''),
    [delay, setDelay] = useState(current?.delay ?? 60),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);
  const reset = () => {
    setMode('');
    setOldPin('');
    setPinText('');
    setAgain('');
  };
  const pinInput = (label: string, value: string, change: (v: string) => void) => (
    <Field label={label}>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        pattern="[0-9]*"
        maxLength={6}
        value={value}
        onChange={(e) => change(digits(e.target.value))}
      />
    </Field>
  );
  async function save() {
    setMessage('');
    if (current && !(await checkPin(uid, oldPin))) return setMessage('Current PIN is wrong.');
    if (mode === 'remove') {
      removePin(uid);
      setCurrent(null);
      reset();
      return setMessage('PIN removed. This device opens straight into the shop while signed in.');
    }
    if (!validPin(pin)) return setMessage('Use 4 to 6 digits.');
    if (pin !== again) return setMessage('The two PINs do not match.');
    await setPin(uid, pin, delay);
    setCurrent(pinSettings(uid));
    reset();
    setMessage('PIN saved. It is asked when the app opens and after you have been away.');
  }
  return (
    <div className="mt-5 pt-5 border-t">
      <h3 className="font-semibold">App PIN on this device</h3>
      <p className="my-2 text-sm text-gray-600">
        {current
          ? `On: a ${current.length}-digit PIN opens the app. Your login stays saved behind it.`
          : 'Off. Set a 4 to 6 digit PIN to open the app quickly without your password, and to stop others opening it.'}
      </p>
      {current && (
        <Field label="Ask for the PIN">
          <select
            value={current.delay}
            onChange={(e) => {
              const value = Number(e.target.value);
              setPinDelay(uid, value);
              setCurrent(pinSettings(uid));
              setDelay(value);
            }}
          >
            {PIN_DELAYS.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        </Field>
      )}
      {mode ? (
        <form
          className="shop-form-grid mt-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await save();
            } catch (error: any) {
              setMessage(error?.message || 'Could not save the PIN.');
            } finally {
              setBusy(false);
            }
          }}
        >
          {current && pinInput('Current PIN', oldPin, setOldPin)}
          {mode === 'set' && pinInput('New PIN (4-6 digits)', pin, setPinText)}
          {mode === 'set' && pinInput('New PIN again', again, setAgain)}
          {mode === 'set' && !current && (
            <Field label="Ask for the PIN">
              <select value={delay} onChange={(e) => setDelay(Number(e.target.value))}>
                {PIN_DELAYS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <div className="flex gap-2 items-end">
            <button className="shop-primary" disabled={busy}>
              {mode === 'remove' ? 'Remove PIN' : 'Save PIN'}
            </button>
            <button type="button" className="shop-secondary" onClick={reset}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="flex gap-2 mt-3">
          <button className="shop-secondary" onClick={() => setMode('set')}>
            {current ? 'Change PIN' : 'Set PIN'}
          </button>
          {current && (
            <button className="shop-secondary" onClick={() => setMode('remove')}>
              Remove PIN
            </button>
          )}
        </div>
      )}
      {message && <p className="mt-3 text-sm">{message}</p>}
    </div>
  );
}
