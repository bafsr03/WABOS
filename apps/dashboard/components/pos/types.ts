'use client';

import { useEffect, useState } from 'react';

// What the register needs to know about a product, a payment method and a cart
// line. Shared by the search list, the cart, the checkout and the camera so they
// agree on how a product becomes a line.

export interface PosProduct {
  id: number; name: string; price: number; cost: number | null; sku: string | null;
  category: string; stock: number | null; track_stock: number; active: number;
  image_path: string | null;
}
export interface PayMethod { id: string; label: string; fee_pct: number }
export interface Line { productId: number | null; name: string; qty: number; unitPrice: number; unitCost: number | null; image?: string | null }

export const money = (n: number) => `S/ ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const round2 = (n: number) => Math.round(n * 100) / 100;

// A catalog product merges with itself; two free-text lines merge by name.
export const lineKey = (l: Pick<Line, 'productId' | 'name'>) => l.productId ?? `c:${l.name}`;

export const isOut = (p: PosProduct) => p.track_stock === 1 && (p.stock ?? 0) <= 0;

export const toLine = (p: PosProduct, qty = 1): Line =>
  ({ productId: p.id, name: p.name, qty, unitPrice: p.price, unitCost: p.cost, image: p.image_path });

export const stockNote = (p: PosProduct) =>
  p.track_stock !== 1 ? null : isOut(p) ? 'Agotado' : `${p.stock} en stock`;

// Same breakpoint as Tailwind's `lg` (64rem), where the sidebar replaces the
// floating nav bar and the register becomes two columns.
export function useIsDesktop() {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 64rem)');
    const update = () => setDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return desktop;
}

export function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
