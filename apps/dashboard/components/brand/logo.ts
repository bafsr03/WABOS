/** Bounds of what is not background: transparent or near-white margins don't count. */
function contentBox(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const { data } = ctx.getImageData(0, 0, w, h);
  let left = w, top = h, right = -1, bottom = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] < 16) continue;
      if (data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

/**
 * Prepares a picked logo for the document: trims the empty margin most logos
 * come with (a square profile picture with the mark in the middle would print
 * tiny), fits it in 512 px, and returns a data URL small enough to store.
 */
export async function logoDataUrl(file: File): Promise<string> {
  const src = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('No se pudo leer la imagen'));
      i.src = src;
    });
    // Work at up to 1024 px: enough to find the edges, cheap to scan.
    const r0 = Math.min(1, 1024 / Math.max(img.width, img.height));
    const work = document.createElement('canvas');
    work.width = Math.max(1, Math.round(img.width * r0));
    work.height = Math.max(1, Math.round(img.height * r0));
    const wctx = work.getContext('2d', { willReadFrequently: true })!;
    wctx.drawImage(img, 0, 0, work.width, work.height);
    // A logo that is all white (or empty) has no edges to find: keep it whole.
    const box = contentBox(wctx, work.width, work.height) ?? { x: 0, y: 0, w: work.width, h: work.height };
    const pad = Math.round(Math.max(box.w, box.h) * 0.04);
    const sx = Math.max(0, box.x - pad);
    const sy = Math.max(0, box.y - pad);
    const sw = Math.min(work.width - sx, box.w + pad * 2);
    const sh = Math.min(work.height - sy, box.h + pad * 2);

    const r = Math.min(1, 512 / Math.max(sw, sh));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sw * r));
    canvas.height = Math.max(1, Math.round(sh * r));
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(work, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL('image/png'); // keeps transparency
    if (png.length <= 350_000) return png;
    // A photo-like logo: JPEG on white is far smaller and prints the same.
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.88);
  } finally {
    URL.revokeObjectURL(src);
  }
}
