// Copy of the colour rules in apps/web/lib/carta.ts, so the preview in Ajustes →
// Marca looks like the page customers see. Change both together.
import type { Background } from './types';

type RGB = [number, number, number];
const toRgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
const toHex = (c: RGB) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const luminance = (c: RGB) => {
  const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(toRgb(a)), luminance(toRgb(b))];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** Text on top of the brand colour. White unless it would really be hard to read. */
export const onColor = (brand: string) => (contrast(brand, '#ffffff') >= 3 ? '#ffffff' : '#161616');

/** The brand colour as text on `bg`, moved toward black or white until it passes AA. */
export function readableOn(brand: string, bg: string): string {
  const target: RGB = luminance(toRgb(bg)) > 0.4 ? [0, 0, 0] : [255, 255, 255];
  const base = toRgb(brand);
  for (let t = 0; t < 1; t += 0.05) {
    const c = toHex(base.map((v, i) => v + (target[i] - v) * t) as RGB);
    if (contrast(c, bg) >= 4.5) return c;
  }
  return toHex(target);
}

const mix = (a: string, b: string, t: number) => { const [x, y] = [toRgb(a), toRgb(b)]; return toHex(x.map((v, i) => v + (y[i] - v) * t) as RGB); };

/**
 * Every colour of the page, from the one or two the owner picked. The neutrals
 * lean slightly toward the brand, which is what keeps two stores from looking
 * like the same page with another logo.
 */
export function look(c: { color: string; accent: string | null; theme: 'light' | 'dark'; background: Background }) {
  const dark = c.theme === 'dark';
  const bg = dark ? mix('#131211', c.color, 0.06) : mix('#fffdfa', c.color, 0.035);
  const surface = dark ? mix('#201e1d', c.color, 0.05) : '#ffffff';
  const accent = c.accent ?? c.color;
  const on = onColor(c.color);
  return {
    bg, surface, accent, on, brand: c.color, onAccent: onColor(accent),
    fg: dark ? '#f6f1ec' : '#1f1a17', muted: dark ? '#b3aaa3' : '#645b55',
    line: mix(dark ? '#38332f' : '#ebe5de', c.color, 0.08),
    brandText: readableOn(c.color, dark ? surface : bg),
    // The banner ends away from its text colour, so the text reads all the way across.
    brandEnd: on === '#ffffff' ? mix(c.color, '#140f0e', 0.72) : mix(c.color, '#ffffff', 0.4),
    pattern: pattern(c.background, c.color),
  };
}

function pattern(kind: Background, color: string): { image: string; size: string } | null {
  if (kind === 'cuadros') return { image: `linear-gradient(90deg, ${color}0c 50%, transparent 50%), linear-gradient(${color}0c 50%, transparent 50%)`, size: '44px 44px' };
  if (kind === 'puntos') return { image: `radial-gradient(${color}38 1.6px, transparent 2px)`, size: '20px 20px' };
  if (kind === 'diagonal') return { image: `repeating-linear-gradient(135deg, ${color}0e 0 14px, transparent 14px 28px)`, size: 'auto' };
  return null;
}
