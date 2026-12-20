import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useShopData, reloadShopData } from '../../data/shopData';
import { razorpay, razorpayStatus, LIVE_AUTOPAY } from '../../services/razorpay';
import { useAccess } from '../../services/access';
import { errorText } from '../../components/ShopUI';
import { toast } from '../../ui';

/**
 * After switching Razorpay to live keys, plans still linked to test-mode subscriptions
 * collect no real money but look as if AutoPay is charging them (and drop out of reminders).
 * This finds them and lets the owner unlink them all, so live AutoPay can be set up.
 */
export default function TestAutoPayNotice() {
  const { emis } = useShopData(['emis']);
  const { staff } = useAccess();
  const [mode, setMode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void razorpayStatus().then((s) => live && setMode(s.mode));
    return () => {
      live = false;
    };
  }, []);
  const stale = emis.filter(
    (e) =>
      e.razorpay?.subscription_id &&
      e.razorpay.mode === 'test' &&
      [...LIVE_AUTOPAY, 'halted'].includes(e.razorpay.status || ''),
  );
  if (mode !== 'live' || !stale.length) return null;
  const owner = !staff || staff.role === 'owner';

  async function retire() {
    if (
      !confirm(
        `Remove test-mode AutoPay from ${stale.length} plan(s)? They will show "AutoPay not set up" so you can set up live AutoPay for real customers.`,
      )
    )
      return;
    setBusy(true);
    let done = 0;
    try {
      for (const plan of stale) {
        await razorpay('unlink', { emi_id: plan.id });
        done++;
      }
      toast(`Test AutoPay removed from ${done} plan(s)`);
    } catch (e) {
      toast(`Removed from ${done}; stopped at an error: ${errorText(e)}`, { tone: 'bad' });
    } finally {
      await reloadShopData(['emis']);
      setBusy(false);
    }
  }

  return (
    <div role="alert" className="ui-alert">
      <AlertTriangle size={18} />
      <span>
        <strong>{stale.length} plan(s) still use test-mode AutoPay</strong>, which collects no real money (
        {stale
          .slice(0, 3)
          .map((p) => p.customer_name)
          .join(', ')}
        {stale.length > 3 ? '…' : ''}). Remove it, then set up live AutoPay for real customers.
      </span>
      {owner ? (
        <button className="shop-secondary" disabled={busy} onClick={() => void retire()}>
          {busy ? 'Removing…' : 'Remove test AutoPay'}
        </button>
      ) : (
        <small>Ask the owner to remove it.</small>
      )}
    </div>
  );
}
