import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { smartRank } from '../services/smartSearch';

export default function SearchSelect({
  label,
  labelAction,
  value,
  options,
  onChange,
  onCreate,
  placeholder = 'Choose an option',
  disabled = false,
}: {
  label: string;
  value: string;
  options: { value: string; label: string; search?: string }[];
  onChange: (value: string) => void;
  onCreate?: (name: string) => void;
  placeholder?: string;
  disabled?: boolean;
  labelAction?: ReactNode;
}) {
  const id = useId(),
    root = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(''),
    [open, setOpen] = useState(false),
    [active, setActive] = useState(0);
  const normalized = query.trim().toLowerCase();
  // Best matches first; words in any order, partial words and small typos are found.
  const matches = smartRank(options, query, (option) => `${option.label} ${option.search || ''}`);
  const createName = query.trim().replace(/\s+/g, ' ');
  const canCreate =
    !!onCreate &&
    !!createName &&
    !options.some((option) => option.label.trim().replace(/\s+/g, ' ').toLowerCase() === createName.toLowerCase());
  const visible = normalized ? matches.slice(0, 50) : [{ value: '', label: placeholder }, ...matches.slice(0, 50)];
  if (canCreate) visible.push({ value: '', label: `+ Add ${label.toLowerCase()} "${createName}"` });
  const selected = options.find((option) => option.value === value);
  const choose = (index: number) => {
    const option = visible[index];
    if (option) {
      if (canCreate && index === visible.length - 1) onCreate?.(createName);
      else onChange(option.value);
      setOpen(false);
      setQuery('');
    }
  };
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, []);
  useEffect(() => {
    root.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  return (
    <div
      ref={root}
      className="search-select shop-field"
      onBlur={(event) => {
        if (!root.current?.contains(event.relatedTarget as Node)) setOpen(false);
      }}
    >
      <div className="search-select-label">
        <label htmlFor={id}>{label}</label>
        {labelAction}
      </div>
      <div className="search-combobox">
        <input
          ref={input}
          id={id}
          aria-label={label}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${id}-option-${active}` : undefined}
          autoComplete="off"
          placeholder={open ? 'Type to search...' : placeholder}
          disabled={disabled}
          value={open ? query : selected?.label || ''}
          onClick={() => {
            if (!open) {
              setOpen(true);
              setQuery('');
              setActive(0);
            }
          }}
          onFocus={() => {
            setOpen(true);
            setQuery('');
            setActive(0);
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              if (!open) {
                setOpen(true);
                setQuery('');
                setActive(0);
              } else
                setActive((index) =>
                  Math.max(0, Math.min(visible.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))),
                );
            } else if (event.key === 'Enter' && open) {
              event.preventDefault();
              choose(active);
            } else if (event.key === 'Escape' && open) {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
            }
          }}
        />
        <button
          type="button"
          aria-label={`Open ${label.toLowerCase()} options`}
          disabled={disabled}
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (open) setOpen(false);
            else {
              input.current?.focus();
              setOpen(true);
              setQuery('');
              setActive(0);
            }
          }}
        >
          &#9662;
        </button>
      </div>
      {open && (
        <div className="search-options">
          <div id={`${id}-list`} role="listbox" aria-label={label}>
            {visible.map((option, index) => (
              <div
                id={`${id}-option-${index}`}
                role="option"
                aria-selected={active === index}
                key={`${option.value}-${index}`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(index)}
              >
                {option.label}
              </div>
            ))}
          </div>
          <small role="status">
            {!matches.length
              ? canCreate
                ? `No existing ${label.toLowerCase()} matches. Choose Add ${label.toLowerCase()} to use this name.`
                : 'No matches. Try another search.'
              : matches.length > 50
                ? `${matches.length} matches. Keep typing to narrow the list.`
                : `${matches.length} matches`}
          </small>
        </div>
      )}
    </div>
  );
}
