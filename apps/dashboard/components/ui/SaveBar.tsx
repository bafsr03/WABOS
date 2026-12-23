'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useConfirm } from './Modal';
import { Button } from './primitives';

/**
 * Shows while a form has unsaved changes. It is a row of the layout, not an
 * overlay: it renders in Shell's #shell-dock, under the scrolling page, so it
 * covers nothing. On a phone it replaces the floating nav bar (see globals.css).
 *
 * Leaving asks first: any in-app link, or a control marked `data-leaves` that
 * would unmount the form (the tabs of Ajustes).
 */
export default function SaveBar({ dirty, saving, onSave, onDiscard }: { dirty: boolean; saving: boolean; onSave: () => void; onDiscard: () => void }) {
  const [dock, setDock] = useState<HTMLElement | null>(null);
  useEffect(() => setDock(document.getElementById('shell-dock')), []);
  useLayoutEffect(() => {
    const shell = dock?.closest('[data-shell]');
    if (!shell || !dirty) return;
    shell.setAttribute('data-docked', '');
    return () => shell.removeAttribute('data-docked');
  }, [dock, dirty]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const confirm = useConfirm();
  const leaving = useRef(false);
  const latest = useRef({ confirm, onDiscard });
  latest.current = { confirm, onDiscard };
  useEffect(() => {
    if (!dirty) return;
    const guard = async (e: MouseEvent) => {
      const el = (e.target as Element).closest?.<HTMLElement>('a[href]:not([target]):not([download]), [data-leaves]');
      if (!el || leaving.current || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (!(await latest.current.confirm({ title: 'Tienes cambios sin guardar', message: 'Si sales ahora, se pierden.', confirmLabel: 'Salir sin guardar', danger: true }))) return;
      leaving.current = true;
      latest.current.onDiscard();
      el.click();
      leaving.current = false;
    };
    // Capture on window: before React and next/link see the click.
    window.addEventListener('click', guard, true);
    return () => window.removeEventListener('click', guard, true);
  }, [dirty]);

  if (!dirty || !dock) return null;
  return createPortal(
    <div role="region" aria-label="Cambios sin guardar" className="border-t border-border bg-surface" style={{ paddingBottom: 'max(0.75rem, var(--nav-inset))' }}>
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-6 pt-3 lg:px-8">
        <span className="min-w-0 text-sm leading-tight text-muted max-[359px]:text-xs">Cambios sin guardar</span>
        <span className="flex shrink-0 gap-2">
          <Button type="button" variant="ghost" disabled={saving} onClick={onDiscard}>Descartar</Button>
          <Button type="button" disabled={saving} onClick={onSave}>{saving ? 'Guardando…' : 'Guardar'}</Button>
        </span>
      </div>
    </div>, dock);
}
