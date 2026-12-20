export const formatCurrency = (amount: number): string => {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 0,
  }).format(amount || 0);
};

// Firestore timestamps arrive as {_seconds, _nanoseconds}; also handle strings/Dates
export const toDate = (value: any): Date | null => {
  if (!value) return null;
  if (typeof value === 'object' && '_seconds' in value) {
    return new Date(value._seconds * 1000);
  }
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
};

export const formatDate = (value: any): string => {
  const d = toDate(value);
  if (!d) return '-';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** "04 Jan 2027, 3:15 pm" in India time: the one date and time format of the app. */
export const formatDateTime = (value: any): string => {
  const d = toDate(value);
  if (!d) return '-';
  const day = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  return `${day}, ${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}`;
};

export const getStatusColor = (status: string): string => {
  switch (status) {
    case 'Done':
    case 'Completed':
      return 'bg-green-100 text-green-800';
    case 'Remaining':
    case 'Defaulted':
      return 'bg-red-100 text-red-800';
    case 'Ongoing':
      return 'bg-blue-100 text-blue-800';
    default:
      return 'bg-gray-100 text-gray-800';
  }
};

export const monthKey = (value: any): string | null => {
  const d = toDate(value);
  if (!d) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export const monthLabel = (key: string): string => {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
};
