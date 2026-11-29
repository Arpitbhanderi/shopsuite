import { renderSmsTemplate, attachPdfLink } from '../services/messageTemplates';
import { createPortal } from 'react-dom';
import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import api from '../services/api';
import { type SmsDraft } from '../services/sms';
import { sendCustomerSms, smsToast } from '../services/sendSms';
import { prepareMessage, whatsappUrl, openWhatsAppUrl } from '../services/whatsapp';
import { useAccess } from '../services/access';

export const money = (value: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(
    Number(value) || 0,
  );
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const errorText = (error: any) =>
  error.response?.data?.error || error.message || 'Could not save. Please try again.';
export const Field: React.FC<{ label: string; children: React.ReactNode; hint?: string }> = ({
  label,
  children,
  hint,
}) => (
  <label className="shop-field">
    <span>{label}</span>
    {children}
    {hint && <small>{hint}</small>}
  </label>
);
export const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="shop-empty">{children}</div>
);
export function Notice({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, 5000);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <div role="status" className="shop-notice">
      {message}
      <button aria-label="Dismiss notification" onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}
export const Stat: React.FC<{ label: string; value: React.ReactNode; hint?: string }> = ({ label, value, hint }) => (
  <div className="shop-stat">
    <p>{label}</p>
    <strong>{value}</strong>
    {hint && <small>{hint}</small>}
  </div>
);
export function DocumentEditorPage({
  title,
  backLabel,
  onClose,
  children,
}: {
  title: string;
  backLabel: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    heading.current?.closest('.shop-page')?.scrollTo(0, 0);
  }, []);
  return (
    <section className="shop-editor-page" data-editing="true">
      <header className="shop-document-header">
        <button className="shop-secondary" onClick={onClose}>
          {backLabel}
        </button>
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
      </header>
      <div className="shop-document-body">{children}</div>
    </section>
  );
}
export const Modal: React.FC<{ title: string; children: React.ReactNode; onClose: () => void; wide?: boolean }> = ({
  title,
  children,
  onClose,
  wide,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [portalTarget, setPortalTarget] = useState<Element>(document.fullscreenElement || document.body);
  useEffect(() => {
    const updateTarget = () => setPortalTarget(document.fullscreenElement || document.body);
    document.addEventListener('fullscreenchange', updateTarget);
    return () => document.removeEventListener('fullscreenchange', updateTarget);
  }, []);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () =>
      Array.from(
        ref.current?.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],[tabindex="0"]') || [],
      ).filter((el) => !el.hasAttribute('disabled'));
    focusable()[0]?.focus();
    const handle = (event: KeyboardEvent) => {
      const dialogs = document.querySelectorAll('[role=dialog]');
      if (dialogs[dialogs.length - 1] !== ref.current) return;
      if (event.key === 'Escape') onClose();
      if (event.key !== 'Tab') return;
      const items = focusable();
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', handle);
    return () => {
      document.removeEventListener('keydown', handle);
      previous?.focus();
    };
  }, []);
  return createPortal(
    <div className="shop-overlay">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`shop-modal ${wide ? 'shop-modal-wide' : ''}`}
      >
        <header>
          <h2>{title}</h2>
          <button aria-label="Close dialog" onClick={onClose} className="shop-icon">
            <X size={20} />
          </button>
        </header>
        <div className="shop-modal-body">{children}</div>
      </div>
    </div>,
    portalTarget,
  );
};
export const Preview: React.FC<{
  kind: 'invoices' | 'estimates' | 'payments';
  id: string;
  draft?: any;
  number: string;
  smsDraft?: SmsDraft;
  autoSend?: boolean;
  channel?: 'sms' | 'whatsapp';
  autoAction?: 'print' | 'pdf';
  onClose: () => void;
}> = ({ kind, id, draft, number, smsDraft, autoSend, channel, autoAction, onClose }) => {
  const { staff } = useAccess();
  const ref = useRef<HTMLIFrameElement>(null);
  const actionStarted = useRef(false);
  const [printColor, setPrintColor] = useState('color');
  const [paper, setPaper] = useState('A5');
  const [language, setLanguage] = useState('en');
  const [ready, setReady] = useState(false);
  const [html, setHtml] = useState('');
  const [printError, setPrintError] = useState('');
  const [printing, setPrinting] = useState(false);
  const [loadingDocument, setLoadingDocument] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shared, setShared] = useState<{ id: string; url: string } | null>(null);
  async function sharePdf() {
    if (!ready || sharing || !ref.current) return;
    setSharing(true);
    setPrintError('');
    try {
      const { documentPdf } = await import('../services/documentPdf');
      const bytes = await documentPdf(ref.current, paper);
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 32768)
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
      const result = await api.post('/document-shares', {
        pdf: btoa(binary),
        kind,
        record_id: id,
        title: number,
        file_name: number + '.pdf',
      });
      setShared(result.data);
      const context =
        smsDraft || (id ? await (await import('../services/customerMessages')).savedDocumentMessage(kind, id) : {});
      const prefix =
        context.text ||
        `ShopSuite: Your ${kind === 'payments' ? 'EMI receipt' : kind === 'estimates' ? 'quotation' : 'invoice'} ${number}.`;
      const message = {
        ...context,
        source: `${kind === 'payments' ? 'EMI receipt' : kind === 'estimates' ? 'Quotation' : 'Invoice'} PDF`,
        pdf_url: result.data.url,
        text:
          context.template && context.template !== 'custom'
            ? renderSmsTemplate(context.template, context.fields, context.customer_name, result.data.url)
            : attachPdfLink(prefix, result.data.url),
      };
      if (channel === 'whatsapp') {
        const ready = await prepareMessage(message);
        openWhatsAppUrl(whatsappUrl(String(ready.phone), String(ready.text)), String(ready.text));
        smsToast('WhatsApp opened with the PDF link. Press Send in WhatsApp.');
      } else await sendCustomerSms(message);
    } catch (error) {
      setPrintError(errorText(error));
      smsToast(errorText(error), true);
    } finally {
      setSharing(false);
      if (autoSend) onClose();
    }
  }
  const firebaseOnly = import.meta.env.VITE_FIREBASE_ONLY === '1';
  useEffect(() => {
    if (autoSend && ready && !loadingDocument && !actionStarted.current) {
      actionStarted.current = true;
      void sharePdf();
    }
  }, [autoSend, ready, loadingDocument]);
  useEffect(() => {
    if (autoSend && printError) {
      smsToast(printError, true);
      onClose();
    }
  }, [autoSend, printError]);
  useEffect(() => {
    if (!autoSend || ready) return;
    const timer = setTimeout(() => {
      smsToast('Could not prepare the PDF. Please try again.', true);
      onClose();
    }, 30000);
    return () => clearTimeout(timer);
  }, [autoSend, ready]);
  useEffect(() => {
    if (!firebaseOnly && !draft) return;
    let active = true;
    setReady(false);
    setHtml('');
    setPrintError('');
    setLoadingDocument(true);
    (draft
      ? api.post(
          `/${draft.one_time ? 'invoices/one-time-print' : `${kind}/preview`}?paper=${paper}&language=${language}&color=${printColor}`,
          draft,
        )
      : api.get(`/${kind}/${id}/print?paper=${paper}&language=${language}&color=${printColor}`)
    )
      .then((response) => {
        if (active) {
          setReady(false);
          const nonce = document.querySelector<HTMLMetaElement>('meta[name="document-nonce"]')?.content;
          setHtml(nonce ? response.data.replaceAll('<script>', `<script nonce="${nonce}">`) : response.data);
          setLoadingDocument(false);
        }
      })
      .catch((error) => {
        if (active) {
          setPrintError(errorText(error));
          setLoadingDocument(false);
        }
      });
    return () => {
      active = false;
    };
  }, [firebaseOnly, kind, id, draft, paper, language, printColor]);
  async function print(action: 'print' | 'pdf' = 'print') {
    if (printing || loadingDocument || !ready) return;
    setPrintError('');
    setPrinting(true);
    try {
      const native = (window as any).ShopSuiteAndroid;
      const desktop = (window as any).ShopSuiteDesktop;
      if (
        (native?.printDocument || desktop?.printDocument || desktop?.saveDocumentPDF) &&
        ref.current?.contentDocument
      ) {
        const doc = ref.current.contentDocument.documentElement.cloneNode(true) as HTMLElement;
        doc.querySelectorAll('script').forEach((script) => script.remove());
        const frozen = '<!doctype html>' + doc.outerHTML;
        const request = { html: frozen, title: number, paper, pages: doc.querySelectorAll('.page').length };
        if (action === 'pdf' && desktop?.saveDocumentPDF) await desktop.saveDocumentPDF(request);
        else if (desktop?.printDocument) await desktop.printDocument(request);
        else if (native?.printDocument) native.printDocument(frozen, number, paper);
        else ref.current?.contentWindow?.print();
      } else ref.current?.contentWindow?.print();
    } catch (error) {
      setPrintError('Could not open printing: ' + errorText(error));
    } finally {
      setPrinting(false);
    }
  }
  useEffect(() => {
    if (autoAction && ready && !loadingDocument && !actionStarted.current) {
      actionStarted.current = true;
      void print(autoAction);
    }
  }, [autoAction, ready, loadingDocument]);
  useEffect(() => {
    const handle = (event: MessageEvent) => {
      if (
        event.source === ref.current?.contentWindow &&
        event.origin === window.location.origin &&
        event.data?.type === 'shopsuite-print-ready'
      )
        setReady(true);
    };
    window.addEventListener('message', handle);
    const timer = window.setInterval(() => {
      if (ref.current?.contentWindow && (ref.current.contentWindow as Window & { printReady?: boolean }).printReady)
        setReady(true);
    }, 250);
    return () => {
      window.removeEventListener('message', handle);
      window.clearInterval(timer);
    };
  }, []);
  if (autoSend)
    return (
      <div
        aria-busy="true"
        aria-hidden="true"
        style={{ position: 'fixed', left: '-10000px', top: 0, width: 800, pointerEvents: 'none' }}
      >
        <iframe
          ref={ref}
          title="Preparing PDF"
          tabIndex={-1}
          style={{ width: 800, height: 1100, border: 0 }}
          src={
            firebaseOnly || draft
              ? undefined
              : `/api/${kind}/${id}/print?paper=${paper}&language=${language}&color=${printColor}`
          }
          srcDoc={firebaseOnly || draft ? html : undefined}
        />
      </div>
    );
  return (
    <Modal
      title={
        kind === 'payments'
          ? 'EMI payment receipt'
          : `${kind === 'estimates' ? 'Estimate / quotation' : 'Invoice'} ${number}`
      }
      wide
      onClose={onClose}
    >
      <div className="shop-toolbar">
        <Field label="Paper size">
          <select
            value={paper}
            onChange={(e) => {
              setReady(false);
              setPaper(e.target.value);
            }}
          >
            <option>A5</option>
            <option>A4</option>
          </select>
        </Field>
        {kind !== 'payments' && (
          <Field label="Print language">
            <select
              value={language}
              onChange={(e) => {
                setReady(false);
                setLanguage(e.target.value);
              }}
            >
              <option value="gu">Gujarati</option>
              <option value="en">English</option>
            </select>
          </Field>
        )}
        {kind !== 'payments' && (
          <Field label="Print color">
            <select
              value={printColor}
              onChange={(e) => {
                setReady(false);
                setPrintColor(e.target.value);
              }}
            >
              <option value="color">Color</option>
              <option value="bw">Black &amp; white</option>
            </select>
          </Field>
        )}
        <button className="shop-primary" disabled={!ready || printing || loadingDocument} onClick={() => void print()}>
          Print
        </button>
        <button
          className="shop-secondary"
          disabled={!ready || printing || loadingDocument}
          onClick={() => void print('pdf')}
        >
          Save as PDF
        </button>
        {firebaseOnly && (!staff || ['owner', 'manager', 'cashier'].includes(staff.role)) && (
          <button
            className="shop-secondary"
            disabled={!ready || printing || loadingDocument || sharing}
            onClick={() => void sharePdf()}
          >
            {sharing ? 'Preparing PDF link...' : 'Send PDF link by SMS'}
          </button>
        )}
      </div>
      {shared && (
        <p className="text-sm mb-3">
          PDF link is valid for seven days. Anyone with the link can view this copy.{' '}
          <button
            className="shop-secondary"
            disabled={sharing}
            onClick={async () => {
              try {
                await api.post(`/document-shares/${shared.id}/revoke`);
                setShared(null);
              } catch (e) {
                setPrintError(errorText(e));
              }
            }}
          >
            Disable this PDF link
          </button>
        </p>
      )}
      {!(window as any).ShopSuiteDesktop?.saveDocumentPDF && (
        <p className="text-sm mb-3">To save a PDF, choose Save as PDF in the print dialog.</p>
      )}
      {printError && (
        <p role="alert" className="text-red-700">
          {printError}
        </p>
      )}
      <iframe
        ref={ref}
        onLoad={() =>
          setReady(Boolean((ref.current?.contentWindow as (Window & { printReady?: boolean }) | null)?.printReady))
        }
        title="Document preview"
        className="shop-preview"
        src={
          firebaseOnly || draft
            ? undefined
            : `/api/${kind}/${id}/print?paper=${paper}&language=${language}&color=${printColor}`
        }
        srcDoc={firebaseOnly || draft ? html : undefined}
      />
    </Modal>
  );
};
