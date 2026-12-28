import { engineCartaUrl, fetchCarta } from '@/lib/carta-server';
import { readCapped } from '@/lib/read-capped'; // moved out of app/api/contact/route.ts, unchanged
import { isOpen, orderMessage, priceLines, type Line, type OrderRequest } from '@/lib/carta';

export const dynamic = 'force-dynamic';

const MAX_BODY = 32 * 1024;
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/**
 * Registers an order as the customer leaves for WhatsApp, so the engine can turn
 * their message into a charge (apps/engine/src/modules/carta-orders.ts).
 *
 * The expected message is written HERE, from the current catalog. If the browser
 * sent it, someone could register one chicken and message the store about five.
 */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const preview = new URL(req.url).searchParams.get('preview') ?? '';
  let raw: string;
  try { raw = await readCapped(req, MAX_BODY); }
  catch { return Response.json({ registered: false }, { status: 413 }); }

  let order: OrderRequest;
  try {
    const b = JSON.parse(raw);
    const lines: Line[] = b.lines.map((l: any) => ({
      key: '', productId: Number(l.productId), qty: Number(l.qty), note: text(l.note, 300),
      picks: l.picks.map((g: any) => g.map(String)),
    }));
    order = {
      code: text(b.code, 6), lines, ...(b.replaces ? { replaces: text(b.replaces, 6) } : {}),
      customer: {
        name: text(b.customer.name, 80), mode: b.customer.mode === 'pickup' ? 'pickup' : 'delivery',
        address: text(b.customer.address, 200), reference: text(b.customer.reference, 200),
      },
    };
  } catch { return Response.json({ registered: false }, { status: 400 }); }

  try {
    const carta = await fetchCarta(slug, preview);
    if (!carta) return Response.json({ registered: false }, { status: 404 });
    const lines = priceLines(order.lines, carta);
    // Something sold out or changed since the page loaded: leave it to the chat.
    if (lines.length !== order.lines.length || !(isOpen(carta.hours, Date.now()) || carta.ordersAfterHours)) {
      return Response.json({ registered: false });
    }
    const res = await fetch(engineCartaUrl(slug, preview, '/orders'), {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for') ?? '' },
      body: JSON.stringify({ ...order, message: orderMessage(carta, lines, order.customer, order.code) }),
    });
    return Response.json({ registered: res.ok && (await res.json()).registered === true }, { status: res.ok ? 200 : res.status });
  } catch { return Response.json({ registered: false }, { status: 502 }); }
}
