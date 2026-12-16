import { cn } from '@/lib/cn';

// A product's photo, or — for the many products that never got one — a tinted
// tile with its initial, so every row still has something to recognize at a glance.
// `rounded` is its own prop because cn() only joins classes — two radius
// utilities in one className would be decided by stylesheet order, not intent.
export default function ProductThumb({ name, src, className, rounded = 'rounded-xl' }: {
  name: string; src?: string | null; className?: string; rounded?: string;
}) {
  if (src) {
    return <img src={src} alt="" loading="lazy" className={cn('shrink-0 bg-surface-2 object-cover', rounded, className)} />;
  }
  return (
    <span className={cn('grid shrink-0 place-items-center bg-brand/10 font-semibold uppercase text-brand', rounded, className)}>
      {name.trim().charAt(0) || '·'}
    </span>
  );
}
