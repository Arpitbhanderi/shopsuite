import { useEffect, useRef, useState } from 'react';
import type { InputHTMLAttributes } from 'react';

type Props = InputHTMLAttributes<HTMLInputElement>;
function EditableNumber({ value, onChange, onFocus, onBlur, ...props }: Props) {
  const text = (value: Props['value']) => (value === undefined || value === null ? '' : String(value));
  const [draft, setDraft] = useState(() => text(value));
  const draftRef = useRef(draft);
  useEffect(() => {
    const next = text(value);
    // Keep the user's blank or decimal draft when the parent stores its numeric
    // equivalent; accept actual value changes such as choosing another product.
    if (Number(draftRef.current) !== Number(next)) {
      draftRef.current = next;
      setDraft(next);
    }
  }, [value]);
  return (
    <input
      {...props}
      type="number"
      value={draft}
      onChange={(event) => {
        const next = event.currentTarget.value.replace(/^(-?)0+(?=\d)/, '$1');
        if (next !== event.currentTarget.value) event.currentTarget.value = next;
        draftRef.current = next;
        setDraft(next);
        onChange?.(event);
      }}
      onFocus={(event) => {
        if (Number(event.currentTarget.value) === 0) event.currentTarget.select();
        onFocus?.(event);
      }}
      onBlur={(event) => {
        onBlur?.(event);
      }}
    />
  );
}
export default function NumberInput(props: Props) {
  return props.type === 'number' ? <EditableNumber {...props} /> : <input {...props} />;
}
