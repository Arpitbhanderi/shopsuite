// Date rules shared by the warranty lookup and automatic reminders. Dates are
// YYYY-MM-DD strings in shop (local) time.

/** Warranty end date: purchase date plus the warranty months on the bill line. */
export function warrantyEnd(issueDate: string, months: number) {
  const d = new Date(issueDate + 'T00:00:00');
  if (!Number.isFinite(d.getTime()) || months <= 0) return '';
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  // 31 Jan + 1 month = last day of February, not 3 March.
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(iso: string, days: number) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to + 'T00:00:00') - Date.parse(from + 'T00:00:00')) / 86400000);

/** Reminder schedule: 3 days before, on the due date, then every 7 days overdue for 8 weeks. */
export function reminderDue(dueDate: string, day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate || '')) return false;
  const overdue = daysBetween(dueDate, day);
  return overdue === -3 || overdue === 0 || (overdue > 0 && overdue <= 56 && overdue % 7 === 0);
}
