import { useEffect } from 'react';
import api from '../services/api';
import { useAccess } from '../services/access';
import { today } from './ShopUI';
import { reminderDue } from '../services/schedules';

// Per-device switches (Shop & bill settings → Automation). Each device that has a
// switch on does the job once a day while the app is open.
export const AUTO_REMINDERS_KEY = 'shopsuite-auto-reminders';
export const AUTO_BACKUP_KEY = 'shopsuite-auto-backup';
export const AUTO_LAST_KEY = (job: string) => `shopsuite-auto-last:${job}`;
export const AUTO_REMINDER_LIMIT = 30; // the gateway sends at most 50 SMS a day; leave room for staff
const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
};

/** A fixed UUID for one reminder on one day, so every device queues the same SMS once. */
async function reminderId(key: string, day: string) {
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`auto-reminder:${key}:${day}`)),
  ).slice(0, 16);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function runAutoReminders(): Promise<{ queued: number; skipped: number }> {
  const day = today();
  const gateway = (await api.get('/sms/gateway')).data;
  if (!gateway?.enabled) throw new Error('The Android SMS gateway is not enabled.');
  const queue: any[] = (await api.get('/business/reminder-queue')).data;
  const due = queue.filter((item) => item.mobile && reminderDue(item.due_date, day)).slice(0, AUTO_REMINDER_LIMIT);
  let queued = 0,
    skipped = 0;
  for (const item of due) {
    try {
      const [kind, target] = String(item.key).split(':');
      await api.post(
        '/sms/messages',
        {
          phone: item.mobile,
          text: item.message,
          customer_name: item.customer_name,
          source: `Automatic reminder ${item.reference}`.slice(0, 120),
        },
        { headers: { 'X-Request-ID': await reminderId(item.key, day) } },
      );
      await api
        .post('/business/reminder-log', {
          kind,
          target_id: target,
          outcome: 'Message sent',
          date: day,
          notes: 'Automatic SMS reminder',
        })
        .catch(() => {});
      queued++;
    } catch {
      skipped++;
    }
  }
  window.dispatchEvent(new Event('shopsuite-sms-updated'));
  return { queued, skipped };
}

export async function runDailyBackup() {
  const desktop = (window as any).ShopSuiteDesktop;
  if (!desktop?.saveDailyBackup) throw new Error('Daily backup copies are saved by the Windows app.');
  const response = await api.get('/sync/export', { responseType: 'text', transformResponse: (data) => data });
  return desktop.saveDailyBackup(typeof response.data === 'string' ? response.data : JSON.stringify(response.data));
}

/** Runs each enabled job at most once a day, a minute after the app opens. */
export default function AutomationRunner() {
  const { staff } = useAccess();
  useEffect(() => {
    if (!staff) return;
    let cancelled = false;
    const run = async () => {
      const day = today();
      const jobs: Array<[string, boolean, () => Promise<unknown>]> = [
        [
          'reminders',
          read(AUTO_REMINDERS_KEY) === '1' &&
            ['owner', 'manager'].includes(staff.role) &&
            import.meta.env.VITE_FIREBASE_ONLY === '1',
          runAutoReminders,
        ],
        ['backup', read(AUTO_BACKUP_KEY) === '1' && staff.role === 'owner', runDailyBackup],
      ];
      for (const [job, enabled, work] of jobs) {
        if (cancelled || !enabled || read(AUTO_LAST_KEY(job)) === day || !navigator.onLine) continue;
        try {
          await work();
          write(AUTO_LAST_KEY(job), day);
        } catch (error) {
          console.warn(`Automatic ${job} did not run:`, error);
        }
      }
    };
    const first = setTimeout(() => void run(), 60_000),
      hourly = setInterval(() => void run(), 3_600_000);
    return () => {
      cancelled = true;
      clearTimeout(first);
      clearInterval(hourly);
    };
  }, [staff?.id, staff?.role]);
  return null;
}
