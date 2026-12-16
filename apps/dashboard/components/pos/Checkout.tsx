'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, Tag, ChevronRight, X, Banknote, CreditCard, Landmark, Wallet, Check, Loader2, Pencil } from 'lucide-react';
import Portal from '@/components/ui/Portal';
import { Segmented } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import NumPad, { amountOf, useNumKeys } from './NumPad';
import SaleSuccess, { type SaleResult } from './SaleSuccess';
import { type Line, type PayMethod, money, round2, useIsDesktop } from './types';

// The checkout, as a payment gateway: one screen that says how much, takes an
// optional discount, asks "¿con qué medio de pago se realizó?", and confirms —
// then the celebration. Full screen on a phone, a centered panel on a desktop.
// It renders through a Portal so nothing in the shell (the nav bar above all)
// can paint over it.

type Discount = { mode: 'pct' | 'amount'; value: number };

export default function Checkout({ open, lines, methods, onClose, onRecorded, toast }: {
  open: boolean;
  lines: Line[];
  methods: PayMethod[];
  onClose: () => void;
  onRecorded: () => void;
  toast: (m: string, t?: 'success' | 'info' | 'error') => void;
}) {
  const desktop = useIsDesktop();
  const [method, setMethod] = useState<string | null>(null);
  const [discount, setDiscount] = useState<Discount | null>(null);
  const [discountOpen, setDiscountOpen] = useState(false);
  const [received, setReceived] = useState('');
  const [padOpen, setPadOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<SaleResult | null>(null);
  const cashRef = useRef<HTMLDivElement>(null);

  // Every opening is a fresh checkout.
  useEffect(() => {
    if (!open) return;
    setMethod(null); setDiscount(null); setDiscountOpen(false);
    setReceived(''); setPadOpen(false); setResult(null);
  }, [open]);

  const count = lines.reduce((a, l) => a + l.qty, 0);
  const subtotal = round2(lines.reduce((a, l) => a + l.qty * l.unitPrice, 0));
  const disc = discount
    ? round2(Math.min(subtotal, discount.mode === 'pct' ? subtotal * discount.value / 100 : discount.value))
    : 0;
  const total = round2(subtotal - disc);
  const chosen = methods.find((m) => m.id === method) ?? null;
  const fee = chosen ? round2(total * chosen.fee_pct / 100) : 0;
  const cash = method === 'cash';
  const change = cash && received !== '' ? round2(amountOf(received) - total) : null;
  const short = change !== null && change < 0;
  const canConfirm = !!chosen && lines.length > 0 && !short && !saving;

  async function confirm() {
    if (!canConfirm || !chosen) return;
    setSaving(true);
    try {
      await api('/api/sales', {
        method: 'POST',
        body: JSON.stringify({
          items: lines.map((l) => ({ productId: l.productId, name: l.name, qty: l.qty, unitPrice: l.unitPrice, unitCost: l.unitCost })),
          paymentMethod: chosen.id,
          discount: disc || undefined,
          // The amount is what the ledger needs; the percentage is what the
          // shopkeeper said, so it's kept where they'll read it back.
          note: discount?.mode === 'pct' && disc > 0 ? `Descuento ${discount.value}%` : undefined,
        }),
      });
      setResult({ total, methodLabel: chosen.label, change: cash ? change : null, count, discount: disc });
      onRecorded();
    } catch (err: any) {
      toast(err.message ?? 'No se pudo registrar la venta', 'error');
    } finally { setSaving(false); }
  }

  // Physical keyboard (desktop): digits go to "recibido" while paying cash.
  useNumKeys(open && !result && cash && !discountOpen, received, setReceived, confirm);

  // Escape closes the innermost layer.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (discountOpen) setDiscountOpen(false);
      else if (!saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, discountOpen, saving, onClose]);

  function pickMethod(id: string) {
    setMethod(id);
    if (id === 'cash') window.setTimeout(() => cashRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 220);
  }

  // Bills a customer is likely to hand over for this total.
  const bills = useMemo(() => {
    const c = [10, 20, 50, 100, 200, Math.ceil(total / 50) * 50, Math.ceil(total / 100) * 100];
    return Array.from(new Set(c.filter((b) => b > total))).sort((a, b) => a - b).slice(0, 3);
  }, [total]);

  const safeTop = desktop ? '0.75rem' : 'max(env(safe-area-inset-top), 0.75rem)';
  const safeBottom = desktop ? '1rem' : 'max(env(safe-area-inset-bottom), 1rem)';

  return (
    <Portal>
      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-[9500] flex items-end justify-center lg:items-center lg:p-6" role="dialog" aria-modal="true" aria-label="Cobrar">
            <motion.div className="absolute inset-0 bg-black/45 backdrop-blur-sm"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => { if (!saving) onClose(); }} />
            <motion.div
              initial={desktop ? { opacity: 0, y: 24, scale: 0.98 } : { y: '100%' }}
              animate={desktop ? { opacity: 1, y: 0, scale: 1 } : { y: 0 }}
              exit={desktop ? { opacity: 0, y: 24, scale: 0.98 } : { y: '100%' }}
              transition={{ type: 'spring', stiffness: 380, damping: 38 }}
              className="relative flex h-full w-full flex-col overflow-hidden bg-bg lg:h-[min(48rem,92vh)] lg:max-w-md lg:rounded-[1.75rem] lg:shadow-2xl"
            >
              {result ? (
                <SaleSuccess result={result} onNew={onClose} />
              ) : (
                <>
                  <header className="flex items-center gap-1 px-2 pb-2" style={{ paddingTop: safeTop }}>
                    <button onClick={onClose} disabled={saving} aria-label="Volver"
                      className="grid h-11 w-11 place-items-center rounded-full text-fg transition hover:bg-surface-2 disabled:opacity-40">
                      <ArrowLeft size={20} />
                    </button>
                    <p className="text-base font-semibold text-fg">Cobrar</p>
                    <span className="ml-auto pr-3 text-xs text-muted">{count} artículo{count === 1 ? '' : 's'}</span>
                  </header>

                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
                    {/* 1. How much — the number said out loud. */}
                    <div className="rounded-3xl border border-border bg-surface px-5 py-6 text-center shadow-[var(--shadow-card)]">
                      <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">Total a cobrar</p>
                      <motion.p key={total} initial={{ opacity: 0.3, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }}
                        className="tabular mt-1.5 text-5xl font-semibold tracking-tight text-fg">
                        {money(total)}
                      </motion.p>
                      {disc > 0 && (
                        <p className="mt-1.5 text-sm text-muted">
                          <span className="tabular line-through">{money(subtotal)}</span>
                          <span className="ml-2 font-medium text-success">ahorra {money(disc)}</span>
                        </p>
                      )}
                    </div>

                    {/* 2. Discount — a full row, not a 12px link. */}
                    {disc > 0 && discount ? (
                      <div className="mt-3 flex items-center gap-3 rounded-2xl border border-success/30 bg-success/8 p-3">
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-success/15 text-success"><Tag size={18} /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px] font-semibold text-fg">
                            Descuento {discount.mode === 'pct' ? `${discount.value}%` : ''}
                          </span>
                          <span className="tabular text-sm text-success">−{money(disc)}</span>
                        </span>
                        <button onClick={() => setDiscountOpen(true)} aria-label="Editar descuento"
                          className="grid h-10 w-10 place-items-center rounded-xl text-muted transition hover:bg-surface-2 hover:text-fg"><Pencil size={16} /></button>
                        <button onClick={() => setDiscount(null)} aria-label="Quitar descuento"
                          className="grid h-10 w-10 place-items-center rounded-xl text-muted transition hover:bg-danger/10 hover:text-danger"><X size={18} /></button>
                      </div>
                    ) : (
                      <button onClick={() => setDiscountOpen(true)}
                        className="mt-3 flex h-16 w-full items-center gap-3 rounded-2xl border border-dashed border-brand/35 bg-brand/5 px-3 text-left transition hover:bg-brand/10 active:scale-[.99]">
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/12 text-brand"><Tag size={18} /></span>
                        <span className="flex-1 text-[15px] font-semibold text-fg">Aplicar descuento</span>
                        <ChevronRight size={18} className="text-brand" />
                      </button>
                    )}

                    {/* 3. How they paid. */}
                    <h3 className="mb-2.5 mt-6 px-1 text-[15px] font-semibold text-fg">¿Con qué medio de pago se realizó?</h3>
                    <div className="space-y-2">
                      {methods.map((m) => {
                        const sel = method === m.id;
                        return (
                          <button key={m.id} onClick={() => pickMethod(m.id)}
                            className={cn('flex h-16 w-full items-center gap-3 rounded-2xl border-2 px-3 text-left transition active:scale-[.99]',
                              sel ? 'border-brand bg-brand/6' : 'border-border bg-surface hover:border-border-strong')}>
                            <MethodIcon method={m} />
                            <span className="min-w-0 flex-1">
                              <span className="block text-base font-semibold text-fg">{m.label}</span>
                              {m.fee_pct > 0 && <span className="text-xs text-muted">Comisión {m.fee_pct}%</span>}
                            </span>
                            <span className={cn('grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 transition',
                              sel ? 'border-brand bg-brand text-white' : 'border-border-strong')}>
                              {sel && <Check size={14} strokeWidth={3} />}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* 4. Cash in, change out. */}
                    <AnimatePresence initial={false}>
                      {cash && (
                        <motion.div ref={cashRef} key="cash"
                          initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
                          transition={{ type: 'spring', stiffness: 420, damping: 40 }} className="overflow-hidden">
                          <div className="mt-4 rounded-3xl border border-border bg-surface p-4">
                            <p className="text-[15px] font-semibold text-fg">¿Cuánto te dieron?</p>
                            <button onClick={() => setPadOpen((v) => !v)}
                              className="mt-2.5 flex w-full items-baseline justify-between rounded-2xl bg-surface-2 px-4 py-3 text-left">
                              <span className="text-sm text-muted">Recibido</span>
                              <span className={cn('tabular text-3xl font-semibold tracking-tight', received ? 'text-fg' : 'text-subtle')}>
                                S/ {received || '0.00'}
                              </span>
                            </button>
                            <div className="mt-3 flex flex-wrap gap-2">
                              <QuickChip active={received !== '' && amountOf(received) === total} onClick={() => { setReceived(String(total)); setPadOpen(false); }}>Exacto</QuickChip>
                              {bills.map((b) => (
                                <QuickChip key={b} active={amountOf(received) === b} onClick={() => { setReceived(String(b)); setPadOpen(false); }}>{money(b).replace('.00', '')}</QuickChip>
                              ))}
                              <QuickChip active={padOpen} onClick={() => { setPadOpen((v) => !v); if (!padOpen) setReceived(''); }}>Otro monto</QuickChip>
                            </div>
                            <AnimatePresence initial={false}>
                              {padOpen && (
                                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                                  <div className="pt-3"><NumPad value={received} onChange={setReceived} keyboard={false} /></div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                            {change === null ? (
                              <p className="mt-3 text-xs text-muted">Opcional — anótalo y te calculo el vuelto.</p>
                            ) : short ? (
                              <div className="mt-3 flex items-baseline justify-between rounded-2xl bg-warn/10 px-4 py-3">
                                <span className="text-sm font-medium text-warn">Falta</span>
                                <span className="tabular text-2xl font-semibold text-warn">{money(-change)}</span>
                              </div>
                            ) : (
                              <div className="mt-3 flex items-baseline justify-between rounded-2xl bg-success/10 px-4 py-3">
                                <span className="text-sm font-medium text-success">Vuelto</span>
                                <span className="tabular text-3xl font-semibold tracking-tight text-success">{money(change)}</span>
                              </div>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  <footer className="border-t border-border bg-surface/90 px-4 pt-3 backdrop-blur" style={{ paddingBottom: safeBottom }}>
                    {chosen && fee > 0 && (
                      <p className="mb-2 text-center text-xs text-muted">
                        Comisión {chosen.fee_pct}%: −{money(fee)} · recibes <span className="tabular font-medium text-fg">{money(round2(total - fee))}</span>
                      </p>
                    )}
                    <button onClick={confirm} disabled={!canConfirm}
                      className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand text-base font-semibold text-white shadow-[var(--shadow-card)] transition hover:bg-brand-strong active:scale-[.99] disabled:cursor-not-allowed disabled:opacity-45">
                      {saving ? <><Loader2 size={18} className="animate-spin" /> Registrando…</>
                        : !chosen ? 'Elige el medio de pago'
                        : short ? `Falta ${money(-(change ?? 0))}`
                        : <><Check size={18} strokeWidth={2.5} /> Confirmar pago · {money(total)}</>}
                    </button>
                  </footer>
                </>
              )}

              <AnimatePresence>
                {discountOpen && !result && (
                  <DiscountPanel
                    subtotal={subtotal}
                    initial={discount}
                    safeBottom={safeBottom}
                    onApply={(d) => { setDiscount(d); setDiscountOpen(false); }}
                    onRemove={() => { setDiscount(null); setDiscountOpen(false); }}
                    onClose={() => setDiscountOpen(false)}
                  />
                )}
              </AnimatePresence>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </Portal>
  );
}

/* ----------------------------------------------------------------- Pieces */

function QuickChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick}
      className={cn('tabular h-10 rounded-xl border px-3.5 text-sm font-semibold transition active:scale-95',
        active ? 'border-brand bg-brand text-white' : 'border-border bg-surface text-fg hover:border-border-strong')}>
      {children}
    </button>
  );
}

// Colored initials for the wallets, icons for the rest — never brand logos.
function MethodIcon({ method }: { method: PayMethod }) {
  const key = `${method.id} ${method.label}`.toLowerCase();
  const tile = 'grid h-10 w-10 shrink-0 place-items-center rounded-xl text-base font-bold';
  if (method.id === 'cash' || key.includes('efectivo')) return <span className={cn(tile, 'bg-success/12 text-success')}><Banknote size={20} /></span>;
  if (key.includes('yape')) return <span className={cn(tile, 'text-white')} style={{ background: '#742284' }}>Y</span>;
  if (key.includes('plin')) return <span className={cn(tile, 'text-white')} style={{ background: '#00a19b' }}>P</span>;
  if (method.id === 'card' || key.includes('tarjeta')) return <span className={cn(tile, 'bg-brand/10 text-brand')}><CreditCard size={20} /></span>;
  if (key.includes('transfer')) return <span className={cn(tile, 'bg-info/10 text-info')}><Landmark size={20} /></span>;
  return <span className={cn(tile, 'bg-surface-2 text-muted')}><Wallet size={20} /></span>;
}

function DiscountPanel({ subtotal, initial, safeBottom, onApply, onRemove, onClose }: {
  subtotal: number;
  initial: Discount | null;
  safeBottom: string;
  onApply: (d: Discount) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<Discount['mode']>(initial?.mode ?? 'pct');
  const [value, setValue] = useState(initial ? String(initial.value) : '');
  const n = amountOf(value);
  const amount = round2(mode === 'pct' ? subtotal * n / 100 : n);
  const error = n <= 0 ? null
    : mode === 'pct' && n > 100 ? 'No puede pasar de 100%'
    : amount > subtotal ? `No puede ser mayor que el total (${money(subtotal)})`
    : null;
  const valid = n > 0 && !error;
  const chips = mode === 'pct' ? [5, 10, 15, 20, 25, 50] : [1, 2, 5, 10, 20, 50].filter((c) => c < subtotal);

  const apply = () => { if (valid) onApply({ mode, value: n }); };

  return (
    <div className="absolute inset-0 z-10 flex flex-col justify-end">
      <motion.div className="absolute inset-0 bg-black/35" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
      <motion.div
        initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
        transition={{ type: 'spring', stiffness: 420, damping: 40 }}
        className="relative max-h-full overflow-y-auto rounded-t-[1.75rem] bg-surface px-4 pt-4 shadow-2xl"
        style={{ paddingBottom: safeBottom }}
      >
        <div className="mb-3 flex items-center justify-between">
          <p className="text-lg font-semibold text-fg">Descuento</p>
          <button onClick={onClose} aria-label="Cerrar" className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"><X size={18} /></button>
        </div>

        <Segmented<Discount['mode']>
          value={mode}
          onChange={(m) => { setMode(m); setValue(''); }}
          options={[{ id: 'pct', label: '% Porcentaje' }, { id: 'amount', label: 'S/ Monto' }]}
        />

        <div className="mt-2 rounded-2xl bg-surface-2 px-4 py-4 text-center">
          <p className={cn('tabular text-4xl font-semibold tracking-tight', value ? 'text-fg' : 'text-subtle')}>
            {mode === 'pct' ? `${value || '0'} %` : `S/ ${value || '0'}`}
          </p>
          <p className={cn('mt-1 text-sm', error ? 'text-danger' : 'text-muted')}>
            {error ?? (valid
              ? <>−{money(amount)} · nuevo total <span className="tabular font-semibold text-fg">{money(round2(subtotal - amount))}</span></>
              : 'Elige o escribe el descuento')}
          </p>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {chips.map((c) => (
            <QuickChip key={c} active={n === c} onClick={() => setValue(String(c))}>{mode === 'pct' ? `${c}%` : `S/ ${c}`}</QuickChip>
          ))}
        </div>

        <div className="mt-3"><NumPad value={value} onChange={setValue} onEnter={apply} /></div>

        {/* Pinned: on a 568pt-tall phone the panel scrolls, and the button
            that finishes the job must not be the part that scrolls away. */}
        <div className="sticky bottom-0 -mx-4 mt-1 flex gap-2 bg-surface px-4 pt-2">
          {initial && (
            <button onClick={onRemove} className="h-14 rounded-2xl border border-border px-4 text-sm font-semibold text-danger transition hover:bg-danger/10">Quitar</button>
          )}
          <button onClick={apply} disabled={!valid}
            className="h-14 flex-1 rounded-2xl bg-brand text-base font-semibold text-white transition hover:bg-brand-strong active:scale-[.99] disabled:cursor-not-allowed disabled:opacity-45">
            Aplicar descuento
          </button>
        </div>
      </motion.div>
    </div>
  );
}
