'use client';

import { MessageCircle } from 'lucide-react';
import { DEMO_WA_URL } from '@/lib/site';
import { btnClass } from './ui';
import { track } from '@/lib/analytics';

/**
 * "Try it in WhatsApp" — the site's shortest path to understanding the product.
 *
 * Renders nothing at all when NEXT_PUBLIC_DEMO_WA_PHONE is unset, so every
 * placement can drop this in unconditionally and the layout simply closes up
 * until a demo number exists.
 *
 * Defaults to the `wa` variant — WhatsApp green is the one colour on this site
 * that tells a Peruvian shop owner what will happen when they tap it.
 *
 * Renders its own anchor rather than <Button href>: the tap has to be reported
 * (it is the one top-of-funnel action the server can never see), and Button's
 * link branch does not forward event handlers.
 */
export function DemoButton({
  size = 'xl',
  variant = 'wa',
  className,
  placement,
  children = 'Pruébalo en WhatsApp',
}: {
  size?: 'md' | 'lg' | 'xl';
  variant?: 'primary' | 'secondary' | 'wa';
  className?: string;
  /** Which CTA was tapped, so two placements don't blur into one number. */
  placement: string;
  children?: React.ReactNode;
}) {
  if (!DEMO_WA_URL) return null;
  return (
    <a
      href={DEMO_WA_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={btnClass(variant, size, className)}
      onClick={() => track('demo_clicked', { placement })}
    >
      <MessageCircle size={16} /> {children}
    </a>
  );
}
