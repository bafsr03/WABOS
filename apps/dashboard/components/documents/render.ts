import { CUSTOMER_DOC_OPTIONS, DOC_TYPE_TITLE, type DocumentProfile, type SaleDocument } from './types';

// Draws a sale document onto a canvas: logo and brand on top, then the
// document box, customer, lines, totals, the amount in words and the footer.
//
// A canvas, not a screenshot of the DOM: the image and the PDF come out exactly
// as previewed on every browser (DOM-to-image libraries break on iOS Safari),
// and the logo is a same-origin data URL, so the canvas never taints.
//
// Every block is laid out twice: a dry pass measures the height, the second
// pass paints at that height.

export interface RenderInput {
  profile: DocumentProfile;
  doc: SaleDocument;
  dateLabel: string;   // "16/12/2026 18:27"
  methodLabel: string; // "Yape"
}

const W = 560;
const PAD = 32;
const INK = '#111827';
const MUTED = '#6b7280';
const RULE = '#e5e7eb';

const amount = (n: number) => n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyText = (q: number) => (Number.isInteger(q) ? String(q) : q.toLocaleString('es-PE', { maximumFractionDigits: 3 }));

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) { line = candidate; continue; }
      if (line) out.push(line);
      line = word;
      // One word wider than the column (a long code or link): cut it.
      while (ctx.measureText(line).width > maxWidth && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxWidth) cut--;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    if (line) out.push(line);
  }
  return out.length ? out : [''];
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function paint(ctx: CanvasRenderingContext2D, input: RenderInput, logo: HTMLImageElement | null, family: string, draw: boolean): number {
  const { profile, doc, dateLabel, methodLabel } = input;
  const font = (size: number, weight = 400) => { ctx.font = `${weight} ${size}px ${family}`; };
  const text = (s: string, x: number, y: number, align: CanvasTextAlign = 'left', color = INK) => {
    if (!draw) return;
    ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
    ctx.fillText(s, x, y);
  };
  const rule = (y: number) => {
    if (!draw) return;
    ctx.strokeStyle = RULE; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(W - PAD, y); ctx.stroke();
  };
  const inner = W - PAD * 2;
  const cx = W / 2;
  let y = PAD;

  // Brand: the logo above the name.
  if (logo && logo.width && logo.height) {
    const r = Math.min(220 / logo.width, 100 / logo.height);
    const w = logo.width * r;
    const h = logo.height * r;
    if (draw) ctx.drawImage(logo, cx - w / 2, y, w, h);
    y += h + 6;
  }
  font(20, 700);
  for (const l of wrap(ctx, profile.trade_name || profile.legal_name || 'Mi negocio', inner)) { y += 24; text(l, cx, y, 'center'); }
  font(12);
  const sub = [
    profile.legal_name && profile.legal_name !== profile.trade_name ? profile.legal_name : '',
    profile.ruc ? `RUC ${profile.ruc}` : '',
    profile.address,
    [profile.phone && `Tel. ${profile.phone}`, profile.email].filter(Boolean).join(' · '),
  ].filter(Boolean);
  y += 4;
  for (const s of sub) for (const l of wrap(ctx, s, inner)) { y += 16; text(l, cx, y, 'center', MUTED); }

  // The document box: type and number.
  y += 18;
  const boxH = 60;
  if (draw) { ctx.strokeStyle = INK; ctx.lineWidth = 1.25; roundRect(ctx, PAD, y, inner, boxH, 10); ctx.stroke(); }
  font(14, 700); text(DOC_TYPE_TITLE[doc.doc_type], cx, y + 25, 'center');
  font(15, 600); text(doc.code, cx, y + 46, 'center');
  y += boxH + 24;

  // Date, payment and customer.
  const docShort = CUSTOMER_DOC_OPTIONS.find((o) => o.value === doc.customer_doc_type)?.short ?? '';
  const meta: [string, string][] = [['Fecha', dateLabel], ['Pago', methodLabel]];
  if (doc.customer_name) meta.push([doc.customer_doc_type === 'ruc' ? 'Razón social' : 'Cliente', doc.customer_name]);
  if (docShort && doc.customer_doc_number) meta.push([docShort, doc.customer_doc_number]);
  if (doc.customer_address) meta.push(['Dirección', doc.customer_address]);
  const labelW = 92;
  for (const [k, v] of meta) {
    font(12); text(k, PAD, y, 'left', MUTED);
    font(12.5, 500);
    const lines = wrap(ctx, v, inner - labelW);
    lines.forEach((l, i) => text(l, PAD + labelW, y + i * 17, 'left'));
    y += lines.length * 17 + 4;
  }

  // Lines.
  const unitRight = W - PAD - 84;
  const descX = PAD + 42;
  const descW = unitRight - 72 - descX;
  y += 4; rule(y); y += 17;
  font(10.5, 700);
  text('CANT.', PAD, y, 'left', MUTED);
  text('DESCRIPCIÓN', descX, y, 'left', MUTED);
  text('P. UNIT.', unitRight, y, 'right', MUTED);
  text('IMPORTE', W - PAD, y, 'right', MUTED);
  y += 9; rule(y); y += 19;
  for (const line of doc.lines) {
    font(12.5);
    const desc = wrap(ctx, line.description, descW);
    text(qtyText(line.qty), PAD, y);
    desc.forEach((l, i) => text(l, descX, y + i * 16));
    text(amount(line.unit_price), unitRight, y, 'right');
    font(12.5, 600); text(amount(line.line_total), W - PAD, y, 'right');
    y += desc.length * 16 + 9;
  }
  rule(y - 4); y += 18;

  // Totals and the amount in words.
  const total = (label: string, value: string, strong = false) => {
    font(strong ? 15 : 12.5, strong ? 700 : 400);
    text(label, W - PAD - 130, y, 'right', strong ? INK : MUTED);
    text(value, W - PAD, y, 'right');
    y += strong ? 24 : 18;
  };
  if (doc.discount > 0) {
    total('Subtotal', `S/ ${amount(doc.subtotal)}`);
    total('Descuento', `−S/ ${amount(doc.discount)}`);
  }
  total('TOTAL', `S/ ${amount(doc.total)}`, true);
  font(11);
  for (const l of wrap(ctx, `SON: ${doc.total_words}`, inner)) { text(l, PAD, y, 'left', MUTED); y += 15; }

  if (doc.notes) {
    y += 8; font(12);
    for (const l of wrap(ctx, `Nota: ${doc.notes}`, inner)) { text(l, PAD, y); y += 16; }
  }

  // Footer.
  y += 10; rule(y); y += 24;
  font(13, 600);
  for (const l of wrap(ctx, profile.footer || '¡Gracias por su compra!', inner)) { text(l, cx, y, 'center'); y += 18; }
  if (doc.doc_type === 'nota') {
    font(10.5); y += 2;
    text('Este documento no es un comprobante de pago.', cx, y, 'center', MUTED);
    y += 14;
  }
  y += PAD - 8;

  if (draw && doc.sale_status === 'void') {
    ctx.save();
    ctx.translate(cx, y / 2);
    ctx.rotate(-Math.PI / 7);
    ctx.font = `800 72px ${family}`; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(220, 38, 38, 0.22)';
    ctx.fillText('ANULADA', 0, 24);
    ctx.restore();
  }
  return Math.ceil(y);
}

/** Paints the document into `canvas` at `scale` device pixels per layout pixel (3 ≈ 250 dpi on A4 width). */
export async function renderDocument(canvas: HTMLCanvasElement, input: RenderInput, scale = 3): Promise<void> {
  await document.fonts?.ready;
  const logo = input.profile.logo ? await loadImage(input.profile.logo) : null;
  const family = getComputedStyle(document.body).fontFamily || 'Helvetica, Arial, sans-serif';
  const measure = document.createElement('canvas').getContext('2d')!;
  const height = paint(measure, input, logo, family, false);
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, height);
  paint(ctx, input, logo, family, true);
}

/** "2026-12-16" + "18:27" → "16/12/2026 18:27" (the history already resolved the shop's timezone). */
export const documentDate = (day: string, time: string) => `${day.split('-').reverse().join('/')} ${time}`;
