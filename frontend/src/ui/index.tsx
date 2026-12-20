import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useUIStore, type EntityKind } from '../store/index';

// Shared building blocks of the design system. Styles are in ui/ui.css.

/** Semantic status colours used across every module. */
export type Tone = 'good' | 'warn' | 'bad' | 'muted' | 'info';
export function Badge({ tone = 'muted', children, title }: { tone?: Tone; children: React.ReactNode; title?: string }) {
  return (
    <span className={`ui-badge ui-${tone}`} title={title}>
      {children}
    </span>
  );
}

/** Opens a record's drawer from anywhere: a customer, invoice, plan, serial or product. */
export function EntityLink({
  kind,
  id,
  children,
  className = '',
  title,
}: {
  kind: EntityKind;
  id?: string | null;
  children: React.ReactNode;
  className?: string;
  title?: string;
}) {
  const openEntity = useUIStore((s) => s.openEntity);
  if (!id) return <>{children}</>;
  return (
    <button
      type="button"
      className={`ui-link ${className}`}
      title={title || `Open ${kind}`}
      onClick={(e) => {
        e.stopPropagation();
        openEntity(kind, id);
      }}
    >
      {children}
    </button>
  );
}

/** A panel that slides in from the right (a full-height sheet on phones). */
export function Drawer({
  title,
  subtitle,
  onClose,
  actions,
  children,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  onClose: () => void;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.shop-modal[role=dialog]')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="ui-drawer-layer">
      <button className="ui-drawer-scrim" aria-label="Close panel" onClick={onClose} />
      <aside className="ui-drawer" role="complementary" aria-label={typeof title === 'string' ? title : 'Details'}>
        <header>
          <div className="min-w-0">
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions}
          <button className="ui-icon-button" aria-label="Close panel" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        <div className="ui-drawer-body">{children}</div>
      </aside>
    </div>
  );
}

/** Loading placeholder rows. */
export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="ui-skeleton" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="ui-empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

/** A small labelled figure. */
export function Figure({ label, value, tone }: { label: string; value: React.ReactNode; tone?: Tone }) {
  return (
    <div className={`ui-figure ${tone ? 'ui-' + tone : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

// Notifications: toast('Saved') from anywhere; <Toaster/> once in the app shell.
type ToastItem = { id: number; text: string; tone: Tone; action?: { label: string; run: () => void } };
const TOAST_EVENT = 'shopsuite-toast';
let toastId = 0;
export function toast(text: string, options: { tone?: Tone; action?: ToastItem['action'] } = {}) {
  window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: { id: ++toastId, text, tone: options.tone || 'good', action: options.action } }));
}
export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    const add = (e: Event) => {
      const item = (e as CustomEvent<ToastItem>).detail;
      setItems((list) => [...list.slice(-3), item]);
      setTimeout(() => setItems((list) => list.filter((i) => i.id !== item.id)), item.action ? 9000 : 4500);
    };
    window.addEventListener(TOAST_EVENT, add);
    return () => window.removeEventListener(TOAST_EVENT, add);
  }, []);
  if (!items.length) return null;
  return (
    <div className="ui-toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`ui-toast ui-${t.tone}`}>
          <span>{t.text}</span>
          {t.action && (
            <button
              onClick={() => {
                t.action!.run();
                setItems((list) => list.filter((i) => i.id !== t.id));
              }}
            >
              {t.action.label}
            </button>
          )}
          <button aria-label="Dismiss" onClick={() => setItems((list) => list.filter((i) => i.id !== t.id))}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Keeps one broken screen from blanking the whole app. */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode; name?: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error('Screen error', this.props.name || '', error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="ui-crash" role="alert">
        <strong>This screen hit a problem.</strong>
        <p>Your data is safe. Reload the screen; if it happens again, note what you clicked.</p>
        <code>{this.state.error.message}</code>
        <button className="shop-primary" onClick={() => this.setState({ error: null })}>
          Reload this screen
        </button>
      </div>
    );
  }
}
