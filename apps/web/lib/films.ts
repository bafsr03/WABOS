import type { Film } from '@/components/film/FilmPlayer';

/**
 * The launch films, transcoded for the web from content/motion/ (the masters
 * stay out of git). Filenames carry a content hash, so /films/* is served
 * with an immutable cache (next.config.ts). To replace one: re-encode, re-hash,
 * update the paths here.
 *
 *   ffmpeg -i master.mp4 -vf "fps=30,scale=1600:-2:flags=lanczos" -c:v libx264 \
 *     -profile:v high -preset slow -crf 24 -pix_fmt yuv420p -movflags +faststart \
 *     -c:a aac -b:a 96k out.mp4
 *
 * Posters are rendered straight from the film HTML with the atlas-stripe-motion
 * skill's scripts/frames.mjs, so they are sharper than a video frame grab.
 */

/** v4 — 16:9, 20 s, the app's own colours. The hero. */
export const FILM_V4: Film = {
  id: 'v4',
  sources: [
    { src: '/films/wabos-v4-1600.f687dbbd.mp4' },
    { src: '/films/wabos-v4-960.45ce0cc6.mp4', maxWidth: 820 },
  ],
  poster: {
    src: '/films/wabos-v4-poster-1600.56cae48f.jpg',
    srcSet: '/films/wabos-v4-poster-960.95a32c55.jpg 960w, /films/wabos-v4-poster-1600.56cae48f.jpg 1600w',
    width: 1600,
    height: 900,
  },
  ratio: '16 / 9',
  label: 'Video de WABOS en 20 segundos: de un mensaje de WhatsApp a la caja cuadrada.',
  transcript: [
    'WABOS. Tu tienda en WhatsApp.',
    'Empleado IA: responde en segundos. Contesta con tu catálogo, de día y de noche. Andrea pregunta si hay la polera en talla M; la IA responde que quedan 12 y le muestra la Polera Oversize a S/ 45. Andrea se lleva 2.',
    'Cobros verificados: cobra sin dudas. Llega la captura de un pago de S/ 90.00; se revisan monto, operación, fecha y destino, y queda verificado con la notificación real del pago.',
    'Caja y stock: cuadra tu caja al céntimo. Caja del día S/ 1,284.00 en 28 ventas. Al cerrar la caja: caja cuadrada, diferencia S/ 0.00. El stock de la polera baja de 12 a 10.',
    'WABOS. Vende, cobra y cuadra tu caja en WhatsApp. wabos.co. Simulación: nombres y cifras ilustrativos.',
  ],
};

/** v2 — 9:16, 15 s, the vertical reel. */
export const FILM_V2: Film = {
  id: 'v2',
  sources: [{ src: '/films/wabos-v2-720.ff832307.mp4' }],
  poster: { src: '/films/wabos-v2-poster-720.2c650ea3.jpg', width: 720, height: 1280 },
  ratio: '9 / 16',
  label: 'Reel de WABOS en 15 segundos: vende, cobra y cuadra.',
  transcript: [
    'Martes 22 de diciembre, 23:47. Los mensajes se acumulan sin responder: delivery a Miraflores, el precio de la casaca jean, si siguen atendiendo. ¿Y quién responde?',
    'Responde: Andrea pregunta "¿Tienes la polera en M?" y el Empleado IA le responde en 3 segundos con la Polera Oversize, talla M, quedan 12, S/ 45. Andrea se lleva 2.',
    'Cobra: llega la captura del pago de S/ 90.00 a Boutique Lima. WABOS la compara con la notificación real del pago: pago verificado.',
    'Cuadra: sale la nota de venta y la caja del día suma S/ 1,284. Caja cuadrada, diferencia S/ 0.00.',
    'Vende: tu IA responde con tu catálogo. Cobra: cada pago, verificado. Cuadra: caja y stock al día. WABOS: vende, cobra y cuadra tu caja en WhatsApp. wabos.co. Simulación: nombres y cifras ilustrativos.',
  ],
};
