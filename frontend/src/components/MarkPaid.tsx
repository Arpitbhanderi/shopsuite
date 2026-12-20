import React, { useState } from 'react';
import { CalendarCheck, CheckCircle2, X } from 'lucide-react';
import { useInActionMenu } from './ActionMenu';

export const PAYMENT_MODES = ['Cash', 'UPI', 'Mandate'] as const;

interface Props {
  busy?: boolean;
  onPick: (mode: string) => void;
  /** Opens a form for another received date, a reference or a note. */
  onDetails?: () => void;
}

// "Mark Paid" button that expands into Cash / UPI / Mandate choices,
// so recording a payment is two clicks with the mode saved.
const MarkPaid: React.FC<Props> = ({ busy, onPick, onDetails }) => {
  const [open, setOpen] = useState(false);
  const inMenu = useInActionMenu();
  if (inMenu)
    return (
      <>
        {PAYMENT_MODES.map((mode) => (
          <button key={mode} disabled={busy} onClick={() => onPick(mode)}>
            <CheckCircle2 size={16} />
            Mark paid - {mode}
          </button>
        ))}
        {onDetails && (
          <button disabled={busy} onClick={onDetails}>
            <CalendarCheck size={16} />
            Mark paid - other date / details…
          </button>
        )}
      </>
    );

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        disabled={busy}
        className="bg-green-600 text-white px-3 py-1.5 rounded-lg text-xs font-medium hover:bg-green-700 disabled:opacity-50 flex items-center gap-1"
      >
        <CheckCircle2 size={14} /> Mark Paid
      </button>
    );
  }

  return (
    <div className="flex items-center gap-1">
      {PAYMENT_MODES.map((m) => (
        <button
          key={m}
          disabled={busy}
          onClick={() => {
            setOpen(false);
            onPick(m);
          }}
          className="bg-green-600 text-white px-2 py-1.5 rounded-lg text-xs font-medium hover:bg-green-700 disabled:opacity-50"
        >
          {m}
        </button>
      ))}
      {onDetails && (
        <button
          disabled={busy}
          onClick={() => {
            setOpen(false);
            onDetails();
          }}
          title="Other date, reference or note"
          className="bg-white text-green-700 border border-green-600 px-2 py-1.5 rounded-lg text-xs font-medium hover:bg-green-50 disabled:opacity-50"
        >
          Details…
        </button>
      )}
      <button
        onClick={() => setOpen(false)}
        disabled={busy}
        className="text-gray-400 hover:text-gray-600 p-1"
        title="Cancel"
      >
        <X size={14} />
      </button>
    </div>
  );
};

export default MarkPaid;
