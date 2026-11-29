import { useEffect, useRef, useState } from 'react';
import { useAccess } from '../services/access';
import { type SmsDraft } from '../services/sms';
import { sendCustomerSms, sendDocumentSms, smsToast } from '../services/sendSms';
import { Preview } from './ShopUI';
import { MessageSquare, FileText, Send } from 'lucide-react';
import { sendWhatsApp } from '../services/whatsapp';
export interface ShareDocument {
  kind: 'invoices' | 'estimates' | 'payments';
  id: string;
  number: string;
  message: SmsDraft;
  channel?: 'sms' | 'whatsapp';
}
// PDF links are stored in Firebase; the shop-computer mode has no share links.
const pdfLinks = import.meta.env.VITE_FIREBASE_ONLY === '1';
export function CustomerMessageActions({
  message,
  document,
  label = 'Send SMS',
}: {
  message: SmsDraft;
  document?: Omit<ShareDocument, 'message' | 'channel'>;
  label?: string;
}) {
  const { staff } = useAccess();
  if (staff && !['owner', 'manager', 'cashier'].includes(staff.role)) return null;
  return (
    <>
      <button className="shop-secondary" onClick={() => void sendCustomerSms(message)}>
        <MessageSquare size={16} aria-hidden="true" />
        {label}
      </button>
      {document?.id && pdfLinks && (
        <button className="shop-secondary" onClick={() => sendDocumentSms({ ...document, message })}>
          <FileText size={16} aria-hidden="true" />
          Send PDF link
        </button>
      )}
      <button className="shop-secondary" onClick={() => void sendWhatsApp(message)}>
        <Send size={16} aria-hidden="true" />
        WhatsApp
      </button>
      {document?.id && pdfLinks && (
        <button
          className="shop-secondary"
          onClick={() => sendDocumentSms({ ...document, message, channel: 'whatsapp' })}
        >
          <FileText size={16} aria-hidden="true" />
          WhatsApp PDF link
        </button>
      )}
    </>
  );
}
export function DocumentMessagePreview() {
  const [queue, setQueue] = useState<ShareDocument[]>([]);
  const pending = useRef(new Set<string>());
  useEffect(() => {
    const handler = (event: Event) => {
      const next = (event as CustomEvent<ShareDocument>).detail,
        key = `${next.kind}:${next.id}:${next.channel || 'sms'}`;
      if (pending.current.has(key)) return;
      pending.current.add(key);
      smsToast(
        next.channel === 'whatsapp' ? 'Preparing PDF link for WhatsApp…' : 'Preparing PDF and SMS…',
        false,
        true,
      );
      setQueue((current) => [...current, next]);
    };
    window.addEventListener('shopsuite-share-document', handler);
    return () => window.removeEventListener('shopsuite-share-document', handler);
  }, []);
  const document = queue[0];
  return document ? (
    <Preview
      key={`${document.kind}:${document.id}:${document.channel || 'sms'}`}
      autoSend
      channel={document.channel}
      kind={document.kind}
      id={document.id}
      number={document.number}
      smsDraft={document.message}
      onClose={() => {
        pending.current.delete(`${document.kind}:${document.id}:${document.channel || 'sms'}`);
        setQueue((current) => current.slice(1));
      }}
    />
  ) : null;
}
