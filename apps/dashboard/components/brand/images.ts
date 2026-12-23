import { logoDataUrl } from './logo';

/** A phone photo is 4+ MB; the carta shows it at most 1600 px wide. */
export async function photoJpeg(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('No se pudo leer la imagen'); });
  const r = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * r);
  canvas.height = Math.round(bitmap.height * r);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.84).split(',')[1];
}

/** Up to three distinct, saturated colours of the logo, most present first. */
export async function logoColors(src: string): Promise<string[]> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, 64, 64);
  const { data } = ctx.getImageData(0, 0, 64, 64);
  const buckets = new Map<string, { n: number; rgb: [number, number, number] }>();
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    const max = Math.max(r, g, b);
    // Skip transparent pixels, greys, whites and near-blacks: they aren't "the colour".
    if (a < 200 || max < 60 || (max - Math.min(r, g, b)) / max < 0.35) continue;
    const key = [r, g, b].map((v) => v >> 5).join();
    const e = buckets.get(key) ?? { n: 0, rgb: [0, 0, 0] };
    e.n++; e.rgb = [e.rgb[0] + r, e.rgb[1] + g, e.rgb[2] + b];
    buckets.set(key, e);
  }
  // Under 4% of the logo is an edge blur or a detail, not one of its colours.
  const picked: [number, number, number][] = [];
  for (const { n, rgb } of [...buckets.values()].sort((x, y) => y.n - x.n)) {
    if (n < 160 || picked.length === 3) break;
    const c = rgb.map((v) => Math.round(v / n)) as [number, number, number];
    if (picked.every((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) > 90)) picked.push(c);
  }
  return picked.map((c) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase());
}

/** Near enough to look like the same swatch twice. */
export function similar(a: string, b: string): boolean {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [rgb(a), rgb(b)];
  return Math.hypot(...x.map((v, i) => v - y[i])) < 60;
}

export { logoDataUrl };
