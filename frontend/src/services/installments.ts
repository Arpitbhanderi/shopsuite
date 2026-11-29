export function newInstallmentDefaults(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === 'year')!.value),
    month = Number(parts.find((part) => part.type === 'month')!.value);
  return { count: 8, day: 4, start: new Date(Date.UTC(year, month, 4)).toISOString().slice(0, 10) };
}

export function installmentEndDate(start: string, count: number, day: number) {
  const anchor = new Date(start + 'T00:00:00Z');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(start) ||
    !Number.isFinite(anchor.getTime()) ||
    anchor.toISOString().slice(0, 10) !== start ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 120 ||
    !Number.isInteger(day) ||
    day < 1 ||
    day > 31
  )
    return '';
  const due = (offset: number) =>
    new Date(
      Date.UTC(
        anchor.getUTCFullYear(),
        anchor.getUTCMonth() + offset,
        Math.min(day, new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + offset + 1, 0)).getUTCDate()),
      ),
    );
  return due(count - 1 + (due(0) < anchor ? 1 : 0))
    .toISOString()
    .slice(0, 10);
}
