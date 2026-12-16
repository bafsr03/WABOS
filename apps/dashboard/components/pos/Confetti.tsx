'use client';

import { useEffect, useRef } from 'react';
import { prefersReducedMotion } from './types';

// One celebratory burst for a recorded sale. Hand-rolled on a canvas (no
// dependency): a burst from the smiley, two side cannons a beat later, and a
// handful of little gold "S/" coins — the one piece that is unmistakably ours.
// Draws for ~2.8s and then stops its animation loop entirely.

const COLORS = ['#ffffff', '#c9c3ff', '#a99fff', '#ffd166', '#3ddc97', '#ff7ab6'];
const DURATION = 2800;

type Shape = 'rect' | 'circle' | 'streamer' | 'coin';
interface P { x: number; y: number; vx: number; vy: number; rot: number; vr: number; wob: number; vw: number; size: number; color: string; shape: Shape }

export default function Confetti({ originRef }: { originRef: React.RefObject<HTMLElement | null> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth;
    const H = window.innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    ctx.scale(dpr, dpr);

    const r = originRef.current?.getBoundingClientRect();
    const ox = r ? r.left + r.width / 2 : W / 2;
    const oy = r ? r.top + r.height / 2 : H * 0.38;
    const scale = Math.min(1.25, Math.max(0.8, W / 420));

    const parts: P[] = [];
    const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
    const add = (x: number, y: number, angle: number, spread: number, speed: number, n: number, shapes: Shape[]) => {
      for (let i = 0; i < n; i++) {
        const a = angle + (Math.random() - 0.5) * spread;
        const v = speed * (0.45 + Math.random() * 0.75) * scale;
        const shape = pick(shapes);
        parts.push({
          x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
          rot: Math.random() * Math.PI * 2, vr: (Math.random() - 0.5) * 0.3,
          wob: Math.random() * Math.PI * 2, vw: 0.08 + Math.random() * 0.12,
          size: (shape === 'coin' ? 7 : 5 + Math.random() * 5) * scale,
          color: shape === 'coin' ? '#ffd166' : pick(COLORS), shape,
        });
      }
    };

    // Center burst: all directions, a little biased upward.
    add(ox, oy, -Math.PI / 2, Math.PI * 2, 15, 110, ['rect', 'rect', 'circle', 'streamer']);
    add(ox, oy, -Math.PI / 2, Math.PI * 1.2, 13, 10, ['coin']);
    let cannons = false;

    const start = performance.now();
    let last = start;
    let raf = 0;

    const draw = (p: P, alpha: number) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === 'rect') {
        ctx.scale(1, Math.cos(p.wob)); // the flutter: a paper square turning edge-on
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
      } else if (p.shape === 'circle') {
        ctx.beginPath(); ctx.arc(0, 0, p.size / 2.4, 0, Math.PI * 2); ctx.fill();
      } else if (p.shape === 'streamer') {
        ctx.scale(Math.cos(p.wob), 1);
        ctx.fillRect(-1.2, -p.size * 1.1, 2.4, p.size * 2.2);
      } else {
        ctx.scale(Math.max(0.15, Math.abs(Math.cos(p.wob))), 1); // a coin spinning
        ctx.beginPath(); ctx.arc(0, 0, p.size, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#e0a82e'; ctx.lineWidth = 1.2; ctx.stroke();
        ctx.fillStyle = '#9a6b00';
        ctx.font = `700 ${p.size}px Inter, system-ui, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('S/', 0, 0.5);
      }
      ctx.restore();
    };

    const tick = (now: number) => {
      const t = now - start;
      const dt = Math.min(2.5, (now - last) / 16.67); // in 60fps frames; clamped after a stall
      last = now;
      if (!cannons && t > 220) {
        cannons = true;
        add(-10, H * 0.72, -Math.PI / 3.2, 0.6, 19, 32, ['rect', 'streamer', 'circle']);
        add(W + 10, H * 0.72, -Math.PI + Math.PI / 3.2, 0.6, 19, 32, ['rect', 'streamer', 'circle']);
      }
      ctx.clearRect(0, 0, W, H);
      const fade = t < DURATION - 700 ? 1 : Math.max(0, (DURATION - t) / 700);
      for (const p of parts) {
        p.vx *= Math.pow(0.985, dt);
        p.vy = p.vy * Math.pow(0.985, dt) + 0.32 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.rot += p.vr * dt; p.wob += p.vw * dt;
        if (p.y < H + 40) draw(p, fade);
      }
      if (t < DURATION) raf = requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, W, H);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [originRef]);

  return <canvas ref={canvasRef} aria-hidden className="pointer-events-none fixed inset-0 z-[9600]" />;
}
