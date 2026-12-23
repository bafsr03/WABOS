'use client';

import { useEffect } from 'react';
import { Button } from './primitives';

/** Stays in view while a form has unsaved changes, above the phone's floating nav bar. */
export default function SaveBar({ dirty, saving, onSave, onDiscard }: { dirty: boolean; saving: boolean; onSave: () => void; onDiscard: () => void }) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  if (!dirty) return null;
  return (
    <div className="sticky z-10 flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-3 pl-4 shadow-[var(--glow)]"
      style={{ bottom: 'max(1rem, var(--nav-clearance))' }}>
      <span className="text-sm text-muted">Cambios sin guardar</span>
      <span className="flex gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onDiscard}>Descartar</Button>
        <Button type="button" size="sm" disabled={saving} onClick={onSave}>{saving ? 'Guardando…' : 'Guardar'}</Button>
      </span>
    </div>
  );
}
