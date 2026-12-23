import { engineCartaUrl } from '@/lib/carta-server';

export const dynamic = 'force-dynamic';

/** The store's logo as a real image: inlined as a data URL it would weigh down every page load. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const query = new URL(req.url).searchParams;
  const res = await fetch(engineCartaUrl((await params).slug, query.get('preview') ?? '', '/logo'), {
    cache: 'no-store', signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!res?.ok) return new Response(null, { status: res?.status === 404 ? 404 : 502 });
  return new Response(await res.arrayBuffer(), {
    headers: {
      'Content-Type': res.headers.get('content-type') ?? 'image/png',
      // The page asks for ?v=<last change>, so that URL never changes content.
      'Cache-Control': query.has('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
