// The first-run product tour script. Each step (except the centered welcome/finish
// ones) points at a `data-tour` value present on BOTH the desktop sidebar link and
// the mobile bottom-bar pill for that destination — the visible one wins at runtime.
export interface TourStep {
  id: string;
  target?: string; // data-tour value; omit for a centered card
  title: string;
  body: string;
  placement?: 'top' | 'bottom' | 'left' | 'right';
}

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    title: 'Bienvenido a WABOS',
    body: 'Son tres pantallas las que vas a usar todos los días. Te las muestro.',
  },
  {
    id: 'orders',
    target: 'orders',
    title: 'Pedidos',
    body: 'Lo que te piden desde tu carta llega aquí. Lo aceptas, lo cobras y lo marcas entregado.',
    placement: 'right',
  },
  {
    id: 'sales',
    target: 'sales',
    title: 'Vender',
    body: 'Para lo que vendes en persona: toca los productos y cobra en efectivo, Yape, Plin o tarjeta.',
    placement: 'right',
  },
  {
    id: 'cashflow',
    target: 'cashflow',
    title: 'Caja',
    body: 'Todo lo vendido se suma solo. Al cerrar, cuentas tu efectivo y ves si cuadra.',
    placement: 'right',
  },
];
