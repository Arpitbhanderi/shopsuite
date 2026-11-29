import React, { useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { useInActionMenu } from './ActionMenu';

export const PAYMENT_MODES = ['Cash', 'UPI', 'Mandate'] as const;

interface Props {
  busy?: boolean;
  onPick: (mode: string) => void;
}

// "Mark Paid" button that expands into Cash / UPI / Mandate choices,
// so recording a payment is two clicks with the mode saved.
const MarkPaid: React.FC<Props> = ({ busy, onPick }) => {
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
