import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export default function SmsToast() {
  const [notice, setNotice] = useState<{ text: string; error: boolean; busy: boolean } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const show = (event: Event) => {
      clearTimeout(timer);
      const next = (event as CustomEvent).detail;
      setNotice(next);
      if (!next.busy) timer = setTimeout(() => setNotice(null), next.error ? 7000 : 3500);
    };
    window.addEventListener('shopsuite-sms-toast', show);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('shopsuite-sms-toast', show);
    };
  }, []);
  return notice
    ? createPortal(
        <div
          className={`sms-toast${notice.error ? ' sms-toast-error' : ''}`}
          role={notice.error ? 'alert' : 'status'}
          aria-live={notice.error ? 'assertive' : 'polite'}
          aria-busy={notice.busy}
        >
          {notice.text}
        </div>,
        document.fullscreenElement || document.body,
      )
    : null;
}
