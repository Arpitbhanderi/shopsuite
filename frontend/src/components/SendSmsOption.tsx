import { MessageSquare } from 'lucide-react';
import { useAccess } from '../services/access';

export default function SendSmsOption({
  checked,
  onChange,
  phone,
  busy = false,
  includePdf = false,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  phone?: string;
  busy?: boolean;
  includePdf?: boolean;
}) {
  const { staff } = useAccess();
  if (import.meta.env.VITE_FIREBASE_ONLY !== '1' || !staff || !['owner', 'manager', 'cashier'].includes(staff.role))
    return null;
  return (
    <div className="mt-4">
      <label className="shop-checkbox">
        <input
          aria-label="Send SMS after saving"
          type="checkbox"
          checked={checked && !!phone}
          disabled={!phone || busy}
          onChange={(event) => onChange(event.target.checked)}
        />
        <MessageSquare size={16} aria-hidden="true" />
        Send SMS after saving
      </label>
      <p className="text-xs text-slate-500 mt-2">
        {phone
          ? `Send the saved message template${includePdf ? ' with a PDF link' : ''} to ${phone}.`
          : 'Add a customer mobile number to enable SMS.'}
      </p>
    </div>
  );
}
