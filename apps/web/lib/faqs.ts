/**
 * FAQ copy lives here so the visible <FAQ> accordion and the FAQPage JSON-LD are
 * generated from the same strings — they cannot drift apart.
 *
 * Two rules:
 *
 * 1. An FAQ earns its slot only if the answer ISN'T already on the page above
 *    it. These lists were previously six-for-six restatements of sections the
 *    visitor had just scrolled past. If you add one, check the page first.
 * 2. Every answer must be true of the shipped product. WABOS pairs with
 *    WhatsApp Web (Baileys), it is NOT the official WhatsApp Business API;
 *    receipt verification checks consistency and never auto-rejects; there are
 *    no groups and no outbound audio.
 */

export interface Faq { q: string; a: string }

export const HOME_FAQS: Faq[] = [
  {
    q: 'WhatsApp ya trae una IA gratis. ¿Para qué necesito WABOS?',
    a: 'La IA que trae WhatsApp Business sirve para contestar preguntas, y está bien para eso. WABOS empieza donde termina la conversación: revisa cada captura de pago contra la notificación real antes de darla por buena, registra la venta, descuenta el stock y te deja la caja cuadrada al cierre del día. Contestar es la parte fácil; lo que te cuesta plata es lo que pasa después.',
  },
  {
    q: '¿Tengo que conectar mi WhatsApp o cambiar de número?',
    a: 'No. Con tu carta, el cliente te escribe a tu número de siempre y el pedido aparece también en WABOS; no conectas nada. Conectar es opcional y sirve para que la IA conteste tus chats y revise las capturas de pago. Funciona con WhatsApp normal o Business, como un dispositivo más, igual que WhatsApp Web.',
  },
  {
    q: 'Ya tengo a alguien contestando el WhatsApp. ¿Lo reemplaza?',
    a: 'Trabajan juntos. La IA se encarga de lo repetitivo — precios, stock, horarios, cobros — y tu persona se queda con lo que de verdad necesita criterio. En cualquier chat pueden tomar el control con un interruptor, y la propia IA les pasa la conversación cuando se le sale del libreto. La mayoría lo usa para que su gente deje de contestar lo mismo cien veces y se dedique a cerrar ventas.',
  },
  {
    q: '¿Qué pasa si se me apaga el celular o me quedo sin internet?',
    a: 'WABOS corre en nuestros servidores, no en tu teléfono, así que sigue atendiendo aunque tu celular esté apagado o sin señal. Si se corta la conexión, se reconecta solo. Lo único a tener en cuenta es que WhatsApp cierra las sesiones vinculadas cuando el teléfono principal pasa muchos días sin conectarse; si eso ocurre, vuelves a vincularlo y listo.',
  },
  {
    q: '¿Se puede bloquear mi número?',
    a: 'Si solo usas la carta, los pedidos y la caja, no conectas tu número y ese riesgo no existe. Si lo conectas para usar la IA, es el riesgo real de cualquier herramienta de este tipo, y preferimos decirlo. Para reducirlo, los envíos masivos salen espaciados de forma aleatoria y nunca de golpe. Aun así, ningún proveedor puede garantizarte que WhatsApp no tome medidas, así que la recomendación es empezar con volúmenes moderados y escribirle sobre todo a gente que ya te conoce.',
  },
  {
    q: '¿Funciona si no quiero usar la IA?',
    a: 'Sí, y mucha gente empieza así. Sin activar la IA, WABOS te sirve igual para tu carta, tus pedidos, tu punto de venta, tu caja y tus reportes. La IA es una capa encima que puedes prender, apagar, o dejar activa solo en algunas conversaciones.',
  },
];

export const PRICING_FAQS: Faq[] = [
  {
    q: '¿El plan gratis vence?',
    a: 'No. Puedes quedarte ahí el tiempo que quieras. Te conviene pasar a Básico cuando tengas más de 20 productos, cuando quieras quitar «Hecho con WABOS» de tu carta o cuando la IA necesite contestar más mensajes.',
  },
  {
    q: '¿WABOS cobra comisión por pedido?',
    a: 'No. Tus clientes te pagan directo a ti, en efectivo o a tu Yape o Plin. Solo pagas tu plan.',
  },
  {
    q: '¿Puedo cambiar de plan cuando quiera?',
    a: 'Sí, cuando quieras. Los días que ya pagaste pasan al plan nuevo según su precio. No hay permanencia ni penalidad: pagas por adelantado y, si no sigues, tu cuenta vuelve al espacio gratuito.',
  },
  {
    q: '¿Puedo pagar todo el año?',
    a: 'Sí, en un solo pago y con 5% menos: Básico S/444, Avanzado S/900 y Pro S/1,584 por 12 meses. No se renueva solo: te avisamos antes de que venza.',
  },
  {
    q: 'El precio, ¿es por número de WhatsApp o por negocio?',
    a: 'Por negocio. Cada plan cubre un negocio con su catálogo, sus contactos y su equipo. Cada plan incluye un número de WhatsApp. Si necesitas otro, escríbenos y vemos tu caso.',
  },
  {
    q: '¿Qué pasa con mi información si dejo de pagar?',
    a: 'No se borra nada. Tu cuenta vuelve al espacio gratuito y conservas tus conversaciones, tus contactos y tu catálogo; lo que cambia son los límites. Puedes exportar tus datos en CSV en cualquier momento, pagues o no.',
  },
];

/** /ventas: where the «¿Cuánto ganaste hoy?» ad lands. */
export const VENTAS_FAQS: Faq[] = [
  {
    q: '¿Cómo sabe cuánto gané?',
    a: 'Pones una vez cuánto te cuesta cada producto. Al registrar una venta, WABOS resta ese costo y la comisión del pago. Si también anotas tus gastos, en Analítica ves tu ganancia neta.',
  },
  {
    q: '¿Qué incluye gratis?',
    a: 'Hasta 20 productos, ventas, stock, caja y tu carta digital. No vence y no pide tarjeta. Si tienes más productos, los planes empiezan en S/ 39 al mes.',
  },
  {
    q: '¿Necesito una computadora o un equipo especial?',
    a: 'No. Funciona en el navegador de tu celular, con internet. También puedes usarlo en una tablet o una computadora con la misma cuenta.',
  },
  {
    q: 'Tengo muchos productos. ¿Los subo uno por uno?',
    a: 'No hace falta. Puedes importarlos todos de una vez desde una hoja de cálculo, con su precio, su costo y su stock.',
  },
  {
    q: '¿Emite boletas o facturas electrónicas?',
    a: 'Todavía no. Por ahora WABOS genera notas de venta, que no reemplazan un comprobante de SUNAT.',
  },
];

/** /carta-digital: the ad's landing page. */
export const CARTA_FAQS: Faq[] = [
  {
    q: '¿De verdad es gratis?',
    a: 'Sí, y no vence. El plan gratis incluye tu carta con hasta 20 productos, tus pedidos, punto de venta y caja, y no pide tarjeta. Al final de la carta dice «Hecho con WABOS». Si necesitas más productos o quitar esa marca, los planes empiezan en S/ 39 al mes.',
  },
  HOME_FAQS[1],
  {
    q: '¿Cómo me pagan mis clientes?',
    a: 'Directo a ti, en efectivo o a tu Yape o Plin. Si quieres, tu número aparece al terminar el pedido. WABOS no recibe ese dinero ni cobra comisión por pedido.',
  },
  {
    q: '¿Sirve si no vendo comida?',
    a: 'Sí. Funciona igual para una tienda de ropa, una bodega o una florería: subes tus productos con foto y precio y compartes el enlace.',
  },
];
