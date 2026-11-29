import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';

const MenuContext = createContext(false);
export const useInActionMenu = () => useContext(MenuContext);

export default function ActionMenu({ label, children }: { label: string; children: ReactNode }) {
  const id = useId(),
    trigger = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false),
    [position, setPosition] = useState({ top: 0, left: 0 });
  const items = () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || []);
  function close(restore = false) {
    setOpen(false);
    if (restore) trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open) return;
    window.dispatchEvent(new CustomEvent('shopsuite-action-menu-open', { detail: id }));
    const anchor = trigger.current!.getBoundingClientRect(),
      panel = menu.current!;
    panel.querySelectorAll('button').forEach((button) => {
      button.setAttribute('role', 'menuitem');
      button.tabIndex = -1;
    });
    const rect = panel.getBoundingClientRect();
    setPosition({
      left: Math.max(8, Math.min(anchor.right - rect.width, innerWidth - rect.width - 8)),
      top: Math.max(
        8,
        Math.min(
          anchor.bottom + 6 + rect.height <= innerHeight - 8 ? anchor.bottom + 6 : anchor.top - rect.height - 6,
          innerHeight - rect.height - 8,
        ),
      ),
    });
    (items()[0] || panel).focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!panel.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) close();
    };
    const scroll = (event: Event) => {
      if (!panel.contains(event.target as Node)) close();
    };
    const another = (event: Event) => {
      if ((event as CustomEvent).detail !== id) close();
    };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', scroll);
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('shopsuite-action-menu-open', another);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', scroll);
      document.removeEventListener('scroll', scroll, true);
      window.removeEventListener('shopsuite-action-menu-open', another);
    };
  }, [open, id]);
  return (
    <>
      <button
        ref={trigger}
        className="record-action-trigger"
        aria-label={`Actions for ${label}`}
        title="Actions"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(!open);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            event.stopPropagation();
            setOpen(true);
          }
        }}
      >
        <MoreHorizontal size={20} />
      </button>
      {open &&
        createPortal(
          <MenuContext.Provider value={true}>
            <div
              ref={menu}
              id={id}
              role="menu"
              tabIndex={-1}
              aria-label={`Actions for ${label}`}
              className="record-action-menu"
              style={position}
              onClick={(event) => {
                event.stopPropagation();
                const button = (event.target as Element).closest('button');
                if (button && !button.disabled) close();
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  close(true);
                } else if (event.key === 'Tab') close(true);
                else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                  event.preventDefault();
                  event.stopPropagation();
                  const buttons = items(),
                    current = buttons.indexOf(document.activeElement as HTMLButtonElement);
                  const next =
                    event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? buttons.length - 1
                        : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
                  buttons[next]?.focus();
                }
              }}
            >
              {children}
            </div>
          </MenuContext.Provider>,
          document.fullscreenElement || document.body,
        )}
    </>
  );
}
