'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X, ImagePlus, RotateCcw, Search, Plus, Minus, Check, Barcode, Sparkles, CameraOff } from 'lucide-react';
import Portal from '@/components/ui/Portal';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import ProductThumb from './ProductThumb';
import { type Line, type PosProduct, isOut, money, stockNote, toLine } from './types';

// The register's camera. Point at a product, tap, and the engine says which
// catalog item it is. Only a confirmed match (an exact barcode/SKU, or one the
// engine checked against the product's own photo) gets the big "Encontrado"
// card. Anything less is shown as "¿Cuál es?": a few options with their photos
// for the cashier to pick, so a guess never looks like an answer. With no
// camera access, the same flow runs from a photo picker.

type Phase = 'starting' | 'live' | 'nocamera' | 'analyzing' | 'result';
interface Found { product: PosProduct; confidence: number; verified: boolean }
interface IdentifyResponse {
  candidates: { productId: number; confidence: number; verified?: boolean }[];
  code: string | null; description: string; hint?: string;
}

// Claude reads images best up to ~1568px on the long side; more is just upload.
const MAX_SIDE = 1568;
const SURE = 0.8;

interface Crop { sx: number; sy: number; sw: number; sh: number }

// The viewfinder shows the video with object-cover, so the cashier sees only
// its middle. Send exactly that part: what they framed is what gets read, and
// the product fills more of the pixels.
function visibleCrop(v: HTMLVideoElement): Crop {
  const vw = v.videoWidth, vh = v.videoHeight;
  const cw = v.clientWidth || vw, ch = v.clientHeight || vh;
  const k = Math.max(cw / vw, ch / vh);
  const sw = Math.min(vw, cw / k), sh = Math.min(vh, ch / k);
  return { sx: (vw - sw) / 2, sy: (vh - sh) / 2, sw, sh };
}

function frameToJpeg(source: CanvasImageSource, crop: Crop): string {
  const k = Math.min(1, MAX_SIDE / Math.max(crop.sw, crop.sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(crop.sw * k); canvas.height = Math.round(crop.sh * k);
  canvas.getContext('2d')!.drawImage(source, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

export default function CameraIdentify({ open, products, onClose, onAdd, onSearch, toast }: {
  open: boolean;
  products: PosProduct[];
  onClose: () => void;
  onAdd: (l: Line) => void;
  onSearch: (text: string) => void;
  toast: (m: string, t?: 'success' | 'info' | 'error') => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>('starting');
  const [shot, setShot] = useState<string | null>(null);
  const [found, setFound] = useState<Found[]>([]);
  const [code, setCode] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [hint, setHint] = useState('');
  // The option the cashier tapped under "¿Cuál es?", shown big before adding.
  const [picked, setPicked] = useState<PosProduct | null>(null);
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(0);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const reset = useCallback(() => {
    setShot(null); setFound([]); setCode(null); setDescription(''); setHint(''); setPicked(null); setQty(1);
    setPhase(streamRef.current ? 'live' : 'nocamera');
  }, []);

  // Start the rear camera when opened; release it when closed. Releasing
  // matters: an open stream keeps the camera light on and drains the battery.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setAdded(0); setShot(null); setFound([]); setPhase('starting');
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no getUserMedia');
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play().catch(() => {}); }
        setPhase('live');
      } catch {
        if (!cancelled) setPhase('nocamera');
      }
    })();
    return () => { cancelled = true; stop(); };
  }, [open, stop]);

  async function identify(dataUrl: string) {
    setShot(dataUrl);
    setPhase('analyzing');
    try {
      const res = await api<IdentifyResponse>('/api/pos/identify', {
        method: 'POST',
        body: JSON.stringify({ image: dataUrl.split(',')[1], mime: 'image/jpeg' }),
      });
      const byId = new Map(products.map((p) => [p.id, p]));
      setFound(res.candidates.flatMap((c) => {
        const product = byId.get(c.productId);
        return product ? [{ product, confidence: c.confidence, verified: c.verified === true }] : [];
      }));
      setCode(res.code);
      setDescription(res.description);
      setHint(res.hint ?? '');
      setPicked(null);
      setQty(1);
      setPhase('result');
    } catch (err: any) {
      toast(err.message ?? 'No se pudo identificar el producto', 'error');
      reset();
    }
  }

  function capture() {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    identify(frameToJpeg(v, visibleCrop(v)));
  }

  function fromFile(file: File) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      identify(frameToJpeg(img, { sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight }));
      URL.revokeObjectURL(url);
    };
    img.onerror = () => { toast('No se pudo leer la imagen', 'error'); URL.revokeObjectURL(url); };
    img.src = url;
  }

  function add(p: PosProduct, n: number) {
    onAdd(toLine(p, n));
    setAdded((a) => a + n);
    toast(`+${n} ${p.name}`, 'success');
    reset();
  }

  const best = found[0];
  // Sure only when the engine confirmed it. A guess is never shown as the answer.
  const sure = !!best && best.verified && best.confidence >= SURE;
  const others = sure ? found.slice(1) : [];
  const searchText = hint || description.split(/\s+/)[0] || '';
  const live = phase === 'live' || phase === 'starting';

  return (
    <Portal>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[9500] flex justify-center bg-black lg:items-center lg:bg-black/70 lg:p-6"
            role="dialog" aria-modal="true" aria-label="Identificar producto"
          >
            <div className="relative flex h-full w-full flex-col bg-black text-white lg:h-[min(52rem,94vh)] lg:max-w-md lg:overflow-hidden lg:rounded-[1.75rem]">
              <header className="flex items-center gap-2 px-3 pb-2" style={{ paddingTop: 'max(env(safe-area-inset-top), 0.75rem)' }}>
                <button onClick={onClose} aria-label="Cerrar" className="grid h-11 w-11 place-items-center rounded-full bg-white/10 transition hover:bg-white/20">
                  <X size={20} />
                </button>
                <p className="text-base font-semibold">Identificar producto</p>
                {added > 0 && (
                  <button onClick={onClose} className="ml-auto flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-[#4a3ae0]">
                    <Check size={15} strokeWidth={3} /> {added} en la venta · Listo
                  </button>
                )}
              </header>

              {/* The viewfinder: as tall as the screen allows, so the whole product fits in frame. */}
              <div className={cn('relative mx-3 min-h-0 overflow-hidden rounded-3xl bg-neutral-900 transition-[flex-basis] duration-300',
                phase === 'result' ? 'flex-[0_0_38%]' : 'flex-1')}>
                <video ref={videoRef} playsInline muted autoPlay className={cn('absolute inset-0 h-full w-full object-cover', phase === 'nocamera' && 'hidden')} />
                {shot && <img src={shot} alt="" className="absolute inset-0 h-full w-full object-cover" />}

                {phase === 'nocamera' && !shot && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
                    <CameraOff size={30} className="text-white/60" />
                    <p className="text-sm text-white/75">No pudimos abrir la cámara aquí. Toma o elige una foto del producto.</p>
                  </div>
                )}

                {/* Framing corners. */}
                {phase !== 'nocamera' && (
                  <div className="pointer-events-none absolute inset-[7%]">
                    {['left-0 top-0 border-l-4 border-t-4 rounded-tl-2xl', 'right-0 top-0 border-r-4 border-t-4 rounded-tr-2xl',
                      'bottom-0 left-0 border-b-4 border-l-4 rounded-bl-2xl', 'bottom-0 right-0 border-b-4 border-r-4 rounded-br-2xl'].map((c) => (
                      <span key={c} className={cn('absolute h-9 w-9 border-white/90', c)} />
                    ))}
                  </div>
                )}

                {phase === 'analyzing' && (
                  <>
                    <motion.div className="pointer-events-none absolute inset-x-[7%] h-16 bg-gradient-to-b from-transparent via-[#8f84ff]/55 to-transparent"
                      initial={{ top: '4%' }} animate={{ top: ['4%', '82%', '4%'] }} transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }} />
                    <div className="absolute inset-x-0 bottom-4 flex justify-center">
                      <span className="flex items-center gap-2 rounded-full bg-black/60 px-4 py-2 text-sm font-medium backdrop-blur">
                        <Sparkles size={15} className="animate-pulse text-[#c9c3ff]" /> Identificando…
                      </span>
                    </div>
                  </>
                )}
                {live && (
                  <p className="pointer-events-none absolute inset-x-0 bottom-4 text-center text-sm font-medium text-white/85 [text-shadow:0_1px_8px_rgba(0,0,0,.6)]">
                    Encuadra el producto completo
                  </p>
                )}
              </div>

              <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) fromFile(f); e.target.value = ''; }} />

              {/* Below the frame: the shutter, or what was found. */}
              {phase !== 'result' ? (
                <div className="flex items-center justify-between px-8 pt-5" style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 1.25rem)' }}>
                  <button onClick={() => fileRef.current?.click()} aria-label="Elegir foto" disabled={phase === 'analyzing'}
                    className="grid h-12 w-12 place-items-center rounded-full bg-white/10 transition hover:bg-white/20 disabled:opacity-40">
                    <ImagePlus size={20} />
                  </button>
                  <button
                    onClick={() => (phase === 'nocamera' ? fileRef.current?.click() : capture())}
                    disabled={phase === 'analyzing' || phase === 'starting'}
                    aria-label="Tomar foto"
                    className="grid h-[4.5rem] w-[4.5rem] place-items-center rounded-full border-4 border-white/90 transition active:scale-90 disabled:opacity-50"
                  >
                    <span className="h-14 w-14 rounded-full bg-white" />
                  </button>
                  <span className="h-12 w-12" />
                </div>
              ) : (
                <motion.div
                  initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 380, damping: 34 }}
                  className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-t-[1.75rem] bg-bg px-4 pt-4 text-fg"
                  style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 1rem)' }}
                >
                  {sure ? (
                    <BestMatch found={best} code={code} qty={qty} setQty={setQty} onAdd={() => add(best.product, qty)} />
                  ) : picked ? (
                    <>
                      <BestMatch found={{ product: picked, confidence: 1, verified: true }} code={null} chosen qty={qty} setQty={setQty} onAdd={() => add(picked, qty)} />
                      <button onClick={() => { setPicked(null); setQty(1); }} className="mt-2 w-full py-2 text-sm font-medium text-muted hover:text-fg">
                        ← Ver las otras opciones
                      </button>
                    </>
                  ) : found.length > 0 ? (
                    <div>
                      <p className="px-1 text-base font-semibold">¿Cuál es?</p>
                      <p className="mb-3 px-1 text-sm text-muted">
                        No estoy seguro{description ? <> — parece “{description}”</> : null}. Toca el correcto.
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        {found.map(({ product: p }) => (
                          <button key={p.id} onClick={() => { setPicked(p); setQty(1); }}
                            className="overflow-hidden rounded-2xl border border-border bg-surface text-left transition hover:border-border-strong active:scale-[.99]">
                            {p.image_path ? (
                              <img src={p.image_path} alt="" className="h-28 w-full bg-surface-2 object-contain" />
                            ) : (
                              <ProductThumb name={p.name} rounded="rounded-none" className="h-28 w-full text-3xl" />
                            )}
                            <span className="block px-2.5 pt-2 text-[14px] font-medium leading-snug line-clamp-2">{p.name}</span>
                            <span className="tabular block px-2.5 pb-2.5 pt-0.5 text-sm font-semibold">{money(p.price)}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-3xl border border-border bg-surface p-5 text-center">
                      <p className="text-base font-semibold">No lo encontré en tu catálogo</p>
                      {description && <p className="mt-1 text-sm text-muted">Parece: “{description}”</p>}
                    </div>
                  )}

                  {others.length > 0 && (
                    <div className="mt-4">
                      <p className="mb-2 px-1 text-xs font-medium text-muted">¿O es alguno de estos?</p>
                      <div className="space-y-2">
                        {others.map(({ product: p }) => (
                          <button key={p.id} disabled={isOut(p)} onClick={() => add(p, 1)}
                            className="flex w-full items-center gap-3 rounded-2xl border border-border bg-surface p-2.5 text-left transition hover:border-border-strong disabled:opacity-50">
                            <ProductThumb name={p.name} src={p.image_path} className="h-12 w-12" />
                            <span className="min-w-0 flex-1 text-[15px] font-medium leading-snug">{p.name}</span>
                            <span className="tabular shrink-0 font-semibold">{money(p.price)}</span>
                            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-border text-brand"><Plus size={16} /></span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <button onClick={reset} className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-border bg-surface text-sm font-semibold transition hover:border-border-strong">
                      <RotateCcw size={16} /> Otra foto
                    </button>
                    <button onClick={() => onSearch(searchText)}
                      className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-border bg-surface text-sm font-semibold transition hover:border-border-strong">
                      <Search size={16} /> Buscar a mano
                    </button>
                  </div>
                </motion.div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </Portal>
  );
}

// The match, stretched to the full width: big photo, the whole name, price and
// stock — everything needed to confirm it's the right product at a glance.
function BestMatch({ found, code, chosen, qty, setQty, onAdd }: {
  found: Found; code: string | null; chosen?: boolean; qty: number; setQty: (n: number) => void; onAdd: () => void;
}) {
  const p = found.product;
  const out = isOut(p);
  const note = stockNote(p);
  return (
    <div className="overflow-hidden rounded-3xl border border-border bg-surface shadow-[var(--shadow-card)]">
      {p.image_path ? (
        <img src={p.image_path} alt={p.name} className="h-44 w-full bg-surface-2 object-contain" />
      ) : (
        <ProductThumb name={p.name} rounded="rounded-none" className="h-28 w-full text-4xl" />
      )}
      <div className="p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {found.confidence >= 1 && code ? (
            <span className="flex items-center gap-1 rounded-full bg-success/12 px-2.5 py-1 text-xs font-semibold text-success"><Barcode size={13} /> Código {code}</span>
          ) : (
            <span className="rounded-full bg-brand/10 px-2.5 py-1 text-xs font-semibold text-brand">
              {chosen ? 'Elegido' : 'Encontrado'}
            </span>
          )}
          {note && <span className={cn('text-xs', out ? 'text-danger' : 'text-muted')}>{note}</span>}
        </div>
        <p className="mt-2 text-lg font-semibold leading-snug">{p.name}</p>
        <p className="tabular mt-1 text-2xl font-semibold tracking-tight">{money(p.price)}</p>

        <div className="mt-4 flex items-center gap-2">
          <div className="flex items-center rounded-2xl border border-border">
            <button onClick={() => setQty(Math.max(1, qty - 1))} aria-label="Uno menos" className="grid h-14 w-12 place-items-center text-muted hover:text-fg"><Minus size={16} /></button>
            <span className="tabular w-7 text-center text-lg font-semibold">{qty}</span>
            <button onClick={() => setQty(qty + 1)} aria-label="Uno más" className="grid h-14 w-12 place-items-center text-muted hover:text-fg"><Plus size={16} /></button>
          </div>
          <button onClick={onAdd} disabled={out}
            className="flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-brand text-base font-semibold text-white transition hover:bg-brand-strong active:scale-[.99] disabled:opacity-45">
            {out ? 'Agotado' : <><Plus size={18} /> Agregar · {money(p.price * qty)}</>}
          </button>
        </div>
      </div>
    </div>
  );
}
