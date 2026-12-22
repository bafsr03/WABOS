'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

/**
 * The films' two-line headline: dark first line(s), last line in brand indigo,
 * every word rising out of a mask in turn.
 *
 * `onMount` (the hero) animates straight from CSS, so the words appear even
 * before — or without — JavaScript. Otherwise the animation waits, paused,
 * until the headline scrolls into view.
 *
 * Screen readers get the plain sentence once (an sr-only span); the per-word
 * spans are hidden from them so the heading isn't read word… by… word.
 */
export function RiseHeadline({
  lines, as: Tag = 'h2', onMount, delay = 0, className, accentClassName = 'text-brand',
}: {
  /** Each entry is one line; the last one is the accent line. */
  lines: string[];
  as?: 'h1' | 'h2' | 'h3';
  onMount?: boolean;
  /** Seconds before the first word moves. */
  delay?: number;
  className?: string;
  accentClassName?: string;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  const [inView, setInView] = useState(Boolean(onMount));

  useEffect(() => {
    if (onMount || !ref.current) return;
    const io = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) { setInView(true); io.disconnect(); } },
      { rootMargin: '0px 0px -12% 0px' },
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [onMount]);

  let i = 0;
  return (
    <Tag ref={ref} className={cn(!inView && 'rise-wait', className)}>
      <span className="sr-only">{lines.join(' ')}</span>
      {lines.map((line, li) => (
        <span
          key={li}
          aria-hidden
          className={cn('rise-line', li === lines.length - 1 && lines.length > 1 && accentClassName)}
        >
          {line.split(' ').map((word, wi, arr) => (
            <span key={wi}>
              <span className="rise-word" style={{ ['--i' as string]: i++, ['--d' as string]: `${delay}s` }}>
                {word}
              </span>
              {wi < arr.length - 1 ? ' ' : null}
            </span>
          ))}
        </span>
      ))}
    </Tag>
  );
}
