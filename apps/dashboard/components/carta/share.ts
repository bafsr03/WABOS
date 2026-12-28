/** Call it straight from the tap: iOS won't open the sheet after waiting for a request. */
export async function shareLink(url: string): Promise<void> {
  const text = `Mira nuestra carta y haz tu pedido: ${url}`;
  // The native sheet offers WhatsApp Status, groups and Instagram; the wa.me fallback is for desktop.
  if (navigator.share) { try { await navigator.share({ text }); } catch { /* closed by the user */ } return; }
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}
