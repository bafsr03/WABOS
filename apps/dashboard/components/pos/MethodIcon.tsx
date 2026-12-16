import { Banknote, CreditCard, Landmark, Wallet } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { PayMethod } from './types';

// Colored initials for the wallets, icons for the rest — never brand logos.
// Shared by the checkout's method buttons and every sale row in the history.
const SIZES = {
  xs: { tile: 'h-6 w-6 rounded-md text-[11px]', icon: 13 },
  sm: { tile: 'h-8 w-8 rounded-lg text-sm', icon: 16 },
  md: { tile: 'h-10 w-10 rounded-xl text-base', icon: 20 },
} as const;

export default function MethodIcon({ method, size = 'md' }: { method: Pick<PayMethod, 'id' | 'label'>; size?: keyof typeof SIZES }) {
  const key = `${method.id} ${method.label}`.toLowerCase();
  const s = SIZES[size];
  const tile = cn('grid shrink-0 place-items-center font-bold', s.tile);
  if (method.id === 'cash' || key.includes('efectivo')) return <span className={cn(tile, 'bg-success/12 text-success')}><Banknote size={s.icon} /></span>;
  if (key.includes('yape')) return <span className={cn(tile, 'text-white')} style={{ background: '#742284' }}>Y</span>;
  if (key.includes('plin')) return <span className={cn(tile, 'text-white')} style={{ background: '#00a19b' }}>P</span>;
  if (method.id === 'card' || key.includes('tarjeta')) return <span className={cn(tile, 'bg-brand/10 text-brand')}><CreditCard size={s.icon} /></span>;
  if (key.includes('transfer')) return <span className={cn(tile, 'bg-info/10 text-info')}><Landmark size={s.icon} /></span>;
  return <span className={cn(tile, 'bg-surface-2 text-muted')}><Wallet size={s.icon} /></span>;
}
