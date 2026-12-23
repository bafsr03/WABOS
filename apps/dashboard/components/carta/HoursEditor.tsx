'use client';

import { Button, Input, Switch } from '@/components/ui/primitives';
import type { Hours } from './types';

const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // stored Sunday first, shown Monday first
const DEFAULT = { open: '09:00', close: '18:00' };

export default function HoursEditor({ value, onChange }: { value: Hours | null; onChange: (h: Hours | null) => void }) {
  const set = (d: number, v: Hours[number]) => onChange(value!.map((x, i) => (i === d ? v : x)));
  const first = value ? WEEK.map((d) => value[d]).find(Boolean) : null;

  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-fg">Mostrar horario</p>
          <p className="mt-0.5 text-xs text-muted">Sin horario, la carta recibe pedidos a toda hora.</p>
        </div>
        <Switch label="Mostrar horario" checked={!!value} onChange={(on) => onChange(on ? DAYS.map(() => ({ ...DEFAULT })) : null)} />
      </div>
      {value && (
        <div className="mt-4 space-y-2">
          {WEEK.map((d) => {
            const h = value[d];
            return (
              <div key={d} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1.5">
                <Switch label={`Abre el ${DAYS[d].toLowerCase()}`} checked={!!h} onChange={(on) => set(d, on ? { ...(first ?? DEFAULT) } : null)} />
                <span className="w-20 text-sm text-fg">{DAYS[d]}</span>
                {h ? (
                  <span className="flex items-center gap-2">
                    <Input type="time" aria-label={`${DAYS[d]}: abre`} value={h.open} onChange={(e) => e.target.value && set(d, { ...h, open: e.target.value })} className="!w-28 !px-2.5" />
                    <span className="text-sm text-subtle">a</span>
                    <Input type="time" aria-label={`${DAYS[d]}: cierra`} value={h.close} onChange={(e) => e.target.value && set(d, { ...h, close: e.target.value })} className="!w-28 !px-2.5" />
                  </span>
                ) : <span className="text-sm text-subtle">Cerrado</span>}
              </div>
            );
          })}
          {first && (
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange(value.map((h) => (h ? { ...first } : null)))}>
              Usar el mismo horario todos los días abiertos
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
