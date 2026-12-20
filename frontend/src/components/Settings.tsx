import { useAccess } from '../services/access';
import { useEffect, useState } from 'react';
import { shopAPI } from '../services/api';
import { Field, Notice, errorText } from './ShopUI';
import StaffDevices from './StaffDevices';
import PinSettings from './PinSettings';
import {
  AUTO_BACKUP_KEY,
  AUTO_LAST_KEY,
  AUTO_REMINDERS_KEY,
  AUTO_REMINDER_LIMIT,
  runAutoReminders,
  runDailyBackup,
} from './AutomationRunner';

export default function Settings() {
  const { staff, required, logout } = useAccess();
  const owner = !staff || staff.role === 'owner';
  const [dirty, setDirty] = useState(false);
  const [data, setData] = useState<any>(null),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    shopAPI
      .settings()
      .then((r) => setData(r.data))
      .catch((e) => setNotice(errorText(e)));
  }, []);
  async function uploadQR(file: File) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 250 * 1024) {
      setNotice('Choose a PNG, JPEG or WebP QR image smaller than 250 KB.');
      return;
    }
    try {
      const image = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read QR image'));
        reader.readAsDataURL(file);
      });
      const check = new Image();
      check.src = image;
      await check.decode();
      setData((current: any) => ({ ...current, payment_qr: image }));
      setDirty(true);
      setNotice('QR image selected. Click Save settings to use it on printed documents.');
    } catch (e) {
      setNotice(errorText(e));
    }
  }
  const fields = (items: string[][]) => (
    <div className="shop-form-grid">
      {items.map(([key, label]) => (
        <Field key={key} label={label}>
          <input
            value={data[key] || ''}
            onChange={(e) => {
              setData({ ...data, [key]: e.target.value });
              setDirty(true);
            }}
          />
        </Field>
      ))}
    </div>
  );
  return (
    <main className="shop-page">
      <header className="shop-page-header">
        <div>
          <p className="shop-eyebrow">ShopSuite / Settings</p>
          <h1>Shop & bill settings</h1>
          <p>Your business and payment details appear on invoices, estimates and quotations.</p>
        </div>
      </header>
      {notice && <Notice message={notice} onDismiss={() => setNotice('')} />}
      {required && (
        <section className="shop-card p-6">
          <h2>Account</h2>
          <p className="my-3">
            {staff?.name} - {staff?.role}
          </p>
          <button
            className="shop-secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await logout();
              } catch (e) {
                setNotice(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Sign out
          </button>
          {staff && <PinSettings uid={staff.id} />}
        </section>
      )}
      {owner && data && (
        <section data-editing={dirty ? 'true' : undefined} className="shop-card p-6 max-w-3xl">
          <h2 className="font-semibold mb-5">Business details</h2>
          {fields([
            ['name', 'Shop name'],
            ['name_gu', 'Gujarati shop name'],
            ['phone', 'Phone'],
            ['email', 'Email'],
            ['gstin', 'GST number (GSTIN)'],
            ['address', 'Shop address'],
            ['address_en', 'English shop address'],
            ['invoice_prefix', 'Invoice number prefix'],
            ['estimate_prefix', 'Estimate number prefix'],
          ])}
          <Field label="Default bill terms">
            <textarea
              value={data.terms}
              onChange={(e) => {
                setData({ ...data, terms: e.target.value });
                setDirty(true);
              }}
            />
          </Field>
          <h2 className="font-semibold mt-6 mb-5">Bank & payment details</h2>
          {fields([
            ['bank_name', 'Bank name'],
            ['bank_branch', 'Branch'],
            ['bank_account', 'Bank account number'],
            ['bank_ifsc', 'Bank IFSC code'],
            ['upi_id', 'UPI ID (for example shopname@okaxis)'],
            ['upi_name', 'Name shown in UPI apps (optional)'],
          ])}
          <p className="text-sm text-slate-500 mt-2">
            With a UPI ID, each invoice prints a QR code for its balance due (and each estimate for its total), so
            customers pay the exact amount. Without one, the QR image below is printed.
          </p>
          <div className="mt-5">
            <Field
              label="Payment QR code"
              hint="Upload your payment QR as PNG, JPEG or WebP, up to 250 KB. The QR prints on the final page of each document."
            >
              <input
                aria-label="Upload payment QR code"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void uploadQR(file);
                }}
              />
            </Field>
            {data.payment_qr ? (
              <div className="flex items-center gap-4 mt-4">
                <img
                  src={data.payment_qr}
                  alt="Payment QR code preview"
                  className="w-32 h-32 object-contain border rounded bg-white p-2"
                />
                <button
                  className="shop-secondary"
                  onClick={() => {
                    setData({ ...data, payment_qr: '' });
                    setDirty(true);
                  }}
                >
                  Remove QR code
                </button>
              </div>
            ) : (
              <div className="mt-3 border border-dashed rounded p-4 text-sm text-slate-500">
                A reserved QR space appears on printed documents until you upload an image.
              </div>
            )}
          </div>
          <footer className="shop-modal-footer">
            <button
              className="shop-primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await shopAPI.saveSettings(data);
                  setDirty(false);
                  setNotice('Shop settings saved.');
                  window.dispatchEvent(new Event('shop-settings-updated'));
                } catch (e) {
                  setNotice(errorText(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Saving…' : 'Save settings'}
            </button>
          </footer>
        </section>
      )}
      {staff && ['owner', 'manager'].includes(staff.role) && (
        <Automation owner={staff.role === 'owner'} onNotice={setNotice} />
      )}
      {owner && <StaffDevices />}
    </main>
  );
}

/** Per-device daily jobs. They run once a day while the app is open on this device. */
function Automation({ owner, onNotice }: { owner: boolean; onNotice: (text: string) => void }) {
  const get = (key: string) => {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  };
  const [reminders, setReminders] = useState(() => get(AUTO_REMINDERS_KEY)),
    [backup, setBackup] = useState(() => get(AUTO_BACKUP_KEY)),
    [busy, setBusy] = useState('');
  const toggle = (key: string, value: boolean, set: (value: boolean) => void) => {
    try {
      localStorage.setItem(key, value ? '1' : '0');
    } catch {
      /* private mode */
    }
    set(value);
  };
  const firebase = import.meta.env.VITE_FIREBASE_ONLY === '1',
    desktop = !!(window as any).ShopSuiteDesktop?.saveDailyBackup;
  async function now(job: 'reminders' | 'backup') {
    setBusy(job);
    try {
      if (job === 'reminders') {
        const r = await runAutoReminders();
        onNotice(`${r.queued} reminder SMS queued${r.skipped ? `, ${r.skipped} could not be queued` : ''}.`);
      } else {
        const r = await runDailyBackup();
        onNotice(`Backup saved to ${r.file}`);
      }
      try {
        localStorage.setItem(AUTO_LAST_KEY(job), new Date().toLocaleDateString('en-CA'));
      } catch {
        /* ignore */
      }
    } catch (e) {
      onNotice(errorText(e));
    } finally {
      setBusy('');
    }
  }
  return (
    <section className="shop-card p-6 max-w-3xl">
      <h2 className="font-semibold mb-2">Automation on this device</h2>
      <p className="text-sm text-slate-500 mb-4">These run once a day while ShopSuite is open on this device.</p>
      {firebase && (
        <div className="mb-4">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={reminders}
              onChange={(e) => toggle(AUTO_REMINDERS_KEY, e.target.checked, setReminders)}
            />{' '}
            Send automatic payment reminders by SMS
          </label>
          <p className="text-sm text-slate-500 ml-6">
            Invoice and installment dues get an SMS 3 days before the due date, on the due date, and every 7 days while
            overdue (up to 8 weeks). At most {AUTO_REMINDER_LIMIT} a day, through the Android SMS gateway. Running it on
            several devices never sends the same reminder twice.
          </p>
          <button className="shop-secondary ml-6 mt-2" disabled={!!busy} onClick={() => void now('reminders')}>
            {busy === 'reminders' ? 'Sending…' : 'Send today’s reminders now'}
          </button>
        </div>
      )}
      {owner && (
        <div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              disabled={!desktop}
              checked={backup}
              onChange={(e) => toggle(AUTO_BACKUP_KEY, e.target.checked, setBackup)}
            />{' '}
            Save a daily backup copy on this computer
          </label>
          <p className="text-sm text-slate-500 ml-6">
            {desktop
              ? 'A complete copy of the shop records is saved to Documents\\ShopSuite Backups each day; the newest 30 are kept. Copy that folder to a USB drive or Google Drive now and then.'
              : 'Available in the Windows app.'}
          </p>
          {desktop && (
            <button className="shop-secondary ml-6 mt-2" disabled={!!busy} onClick={() => void now('backup')}>
              {busy === 'backup' ? 'Saving…' : 'Save a backup now'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
