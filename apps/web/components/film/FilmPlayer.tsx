'use client';

import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { cn } from '@/lib/cn';
import { track } from '@/lib/analytics';

export interface Film {
  id: 'v4' | 'v2';
  /** Sources, largest first; `maxWidth` picks the small one on narrow screens. */
  sources: { src: string; maxWidth?: number }[];
  poster: { src: string; srcSet?: string; width: number; height: number };
  /** CSS aspect-ratio, e.g. '16 / 9'. Fixed so nothing jumps while loading. */
  ratio: string;
  /** What the film shows, for screen readers (the films carry no voice). */
  label: string;
  transcript: string[];
}

/**
 * Plays one of the launch films the way a feed would: muted, inline, looping,
 * only while on screen.
 *
 * - No bytes are fetched until the player decides to play: <video> has no src
 *   in the HTML; it is assigned once the film is near the viewport. The poster
 *   is a real <img>, so it can be the page's LCP element and paints without JS.
 * - It does NOT autoplay for people who asked for less motion, or for
 *   data-saver / 2G connections. They get the poster and a play button.
 * - Pause and sound controls are always there (WCAG 2.2.2: anything moving for
 *   more than five seconds needs a pause). Turning the sound on restarts the
 *   film from the top, so the music lands on the cuts it was written for.
 */
export function FilmPlayer({
  film, priority, className, controlsClassName,
}: {
  film: Film;
  /** Above the fold: fetch the poster with high priority. */
  priority?: boolean;
  className?: string;
  controlsClassName?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [auto, setAuto] = useState<boolean | null>(null); // null = not decided yet
  const [started, setStarted] = useState(false); // first frame painted
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const userPaused = useRef(false);
  const completed = useRef(false);

  const pickSrc = () => {
    const w = window.innerWidth;
    const small = film.sources.find((s) => s.maxWidth && w <= s.maxWidth);
    return (small ?? film.sources[0]).src;
  };

  const load = () => {
    const v = videoRef.current;
    if (v && !v.getAttribute('src')) v.src = pickSrc();
    return v;
  };

  // Decide once, on the client, whether this visitor gets autoplay.
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    const slow = Boolean(conn?.saveData) || /(^|-)2g$/.test(conn?.effectiveType ?? '');
    setAuto(!reduce && !slow);
  }, []);

  // Play while on screen, pause when scrolled away.
  useEffect(() => {
    if (!auto || !wrapRef.current) return;
    const io = new IntersectionObserver(
      ([e]) => {
        const v = videoRef.current;
        if (!v) return;
        if (e.isIntersecting) {
          if (!userPaused.current) load()?.play().catch(() => { /* autoplay refused: poster stays */ });
        } else {
          v.pause();
        }
      },
      { threshold: 0.35 },
    );
    io.observe(wrapRef.current);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);

  const togglePlay = () => {
    const v = load();
    if (!v) return;
    if (v.paused) {
      userPaused.current = false;
      // A deliberate tap on "play" (the no-autoplay path) means "show me": with sound.
      if (!auto && !started) { v.muted = false; setMuted(false); }
      v.play().catch(() => {});
    } else {
      userPaused.current = true;
      v.pause();
    }
  };

  const toggleSound = () => {
    const v = load();
    if (!v) return;
    if (v.muted) {
      v.muted = false;
      setMuted(false);
      v.currentTime = 0;
      userPaused.current = false;
      v.play().catch(() => {});
      track('film_unmute', { film: film.id });
    } else {
      v.muted = true;
      setMuted(true);
    }
  };

  const descId = `film-${film.id}-desc`;

  return (
    <div
      ref={wrapRef}
      className={cn('group relative isolate overflow-hidden bg-surface', className)}
      style={{ aspectRatio: film.ratio }}
    >
      <video
        ref={videoRef}
        className="absolute inset-0 h-full w-full object-cover"
        muted
        loop
        playsInline
        preload="none"
        aria-label={film.label}
        aria-describedby={descId}
        onPlaying={() => { setStarted(true); setPlaying(true); }}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          if (!completed.current && v.duration && v.currentTime / v.duration > 0.95) {
            completed.current = true;
            track('film_complete', { film: film.id, sound: !v.muted });
          }
        }}
      />

      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={film.poster.src}
        srcSet={film.poster.srcSet}
        sizes="(max-width: 768px) 100vw, 1024px"
        width={film.poster.width}
        height={film.poster.height}
        alt=""
        fetchPriority={priority ? 'high' : undefined}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        className={cn(
          'pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-500',
          started && 'opacity-0',
        )}
      />

      {/* No autoplay for this visitor: a clear play button over the poster. */}
      {auto === false && !started && (
        <button
          type="button"
          onClick={togglePlay}
          className="absolute inset-0 z-10 grid place-items-center bg-fg/5 transition-colors hover:bg-fg/10 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
          aria-label={`Reproducir: ${film.label}`}
        >
          <span className="grid h-16 w-16 place-items-center rounded-full bg-fg text-white shadow-[var(--shadow-float)]">
            <Play size={22} className="translate-x-0.5" fill="currentColor" />
          </span>
        </button>
      )}

      {(auto || started) && (
        <div className={cn('absolute z-10 flex gap-2', controlsClassName ?? 'bottom-3 right-3')}>
          <button
            type="button"
            onClick={togglePlay}
            className="grid h-9 w-9 place-items-center rounded-full bg-fg/75 text-white backdrop-blur transition hover:bg-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            aria-label={playing ? 'Pausar' : 'Reproducir'}
          >
            {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" className="translate-x-px" />}
          </button>
          <button
            type="button"
            onClick={toggleSound}
            aria-pressed={!muted}
            className="inline-flex h-9 items-center gap-2 rounded-full bg-fg/75 pl-3 pr-3.5 text-xs font-semibold text-white backdrop-blur transition hover:bg-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
            {muted ? 'Activar sonido' : 'Silenciar'}
          </button>
        </div>
      )}

      <div id={descId} className="sr-only">
        {film.transcript.map((line) => <p key={line}>{line}</p>)}
      </div>
    </div>
  );
}
