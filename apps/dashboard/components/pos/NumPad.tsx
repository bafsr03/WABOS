'use client';

import { useEffect, useRef } from 'react';
import { Delete } from 'lucide-react';

// The register's own keypad. Amounts in the checkout never use an <input>:
// on iOS the system keyboard resizes the visual viewport under a full-screen
// overlay, which is what made the old "Aplicar descuento" field jump around.
// On a desktop the same pad also takes the physical keyboard while it's shown.

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'] as const;
const MAX_INT_DIGITS = 6;

export function pressKey(value: string, key: string): string {
  if (key === 'del') return value.slice(0, -1);
  if (key === '.') {
    if (value.includes('.')) return value;
    return value === '' ? '0.' : `${value}.`;
  }
  if (!/^\d$/.test(key)) return value;
  const [int, dec] = value.split('.');
  if (dec !== undefined) return dec.length >= 2 ? value : value + key;
  if (int === '0') return key;
  return int.length >= MAX_INT_DIGITS ? value : value + key;
}

export const amountOf = (value: string) => Number(value) || 0;

// Physical keyboard → the same edits as the pad. Bound to window only while
// `active`, and never while focus is in a real text field.
export function useNumKeys(active: boolean, value: string, onChange: (v: string) => void, onEnter?: () => void) {
  // Latest value/handlers without re-binding the listener on every keystroke.
  const ref = useRef({ value, onChange, onEnter });
  ref.current = { value, onChange, onEnter };

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const { value: v, onChange: set, onEnter: enter } = ref.current;
      if (/^\d$/.test(e.key)) set(pressKey(v, e.key));
      else if (e.key === '.' || e.key === ',') set(pressKey(v, '.'));
      else if (e.key === 'Backspace') set(pressKey(v, 'del'));
      else if (e.key === 'Enter' && enter) enter();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
}

export default function NumPad({ value, onChange, onEnter, keyboard = true }: {
  value: string;
  onChange: (v: string) => void;
  onEnter?: () => void;
  keyboard?: boolean;
}) {
  useNumKeys(keyboard, value, onChange, onEnter);

  return (
    <div className="grid grid-cols-3 gap-2">
      {KEYS.map((k) => (
        <button
          key={k}
          type="button"
          onClick={() => onChange(pressKey(value, k))}
          aria-label={k === 'del' ? 'Borrar' : k}
          // 48px keys on short phones (an SE is 568pt tall), 56px everywhere else.
          className="tabular grid h-12 touch-manipulation select-none place-items-center rounded-2xl bg-surface-2 text-xl font-medium text-fg transition active:scale-95 active:bg-surface-3 [@media(min-height:700px)]:h-14"
        >
          {k === 'del' ? <Delete size={20} className="text-muted" /> : k}
        </button>
      ))}
    </div>
  );
}
