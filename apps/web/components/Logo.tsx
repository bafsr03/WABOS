import { cn } from '@/lib/cn';

/** The films' lockup: the app icon beside a plain, heavy "WABOS" wordmark. */
export default function Logo({ className, dark }: { className?: string; dark?: boolean }) {
  return (
    <span className={cn('flex items-center gap-2.5', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.png" alt="" width={30} height={30} className="h-[30px] w-[30px] rounded-[9px] object-cover" />
      <span className={cn('text-[1.2rem] font-extrabold tracking-[-0.04em]', dark ? 'text-white' : 'text-fg')}>
        WABOS
      </span>
    </span>
  );
}
