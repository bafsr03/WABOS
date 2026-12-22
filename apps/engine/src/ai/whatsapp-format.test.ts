import { describe, it, expect } from 'vitest';
import { toWhatsApp } from './whatsapp-format.js';

describe('toWhatsApp', () => {
  it('turns Markdown bold into WhatsApp bold', () => {
    expect(toWhatsApp('El **Bong Phoenix 30cm** cuesta **S/ 120.00**.')).toBe('El *Bong Phoenix 30cm* cuesta *S/ 120.00*.');
    expect(toWhatsApp('__Oferta__ hoy')).toBe('*Oferta* hoy');
  });

  it('leaves WhatsApp formatting untouched (idempotent)', () => {
    const wa = 'El *Bong Phoenix* está en _oferta_ ~S/ 150~ S/ 120 😊';
    expect(toWhatsApp(wa)).toBe(wa);
    expect(toWhatsApp(toWhatsApp('**hola**'))).toBe('*hola*');
  });

  it('converts bullets without turning them into bold', () => {
    expect(toWhatsApp('Tenemos:\n* Bong Phoenix — S/ 120\n* Bong Mini — S/ 65'))
      .toBe('Tenemos:\n- Bong Phoenix — S/ 120\n- Bong Mini — S/ 65');
    expect(toWhatsApp('* **Bong Phoenix**: S/ 120')).toBe('- *Bong Phoenix*: S/ 120');
  });

  it('turns headings into bold lines', () => {
    expect(toWhatsApp('## Precios\nBong: S/ 120')).toBe('*Precios*\nBong: S/ 120');
  });

  it('flattens links and strikethrough', () => {
    expect(toWhatsApp('Paga aquí: [Yape](https://yape.pe/x)')).toBe('Paga aquí: Yape: https://yape.pe/x');
    expect(toWhatsApp('~~S/ 150~~ S/ 120')).toBe('~S/ 150~ S/ 120');
  });

  it('drops horizontal rules and table separators', () => {
    expect(toWhatsApp('Hola\n\n---\n\nChau')).toBe('Hola\n\nChau');
    expect(toWhatsApp('| Producto | Precio |\n|---|---|\n| Bong | S/ 120 |')).toBe('| Producto | Precio |\n| Bong | S/ 120 |');
  });

  it('keeps plain arithmetic and lone asterisks', () => {
    expect(toWhatsApp('2 * 3 = 6')).toBe('2 * 3 = 6');
    expect(toWhatsApp('Precio*')).toBe('Precio*');
  });
});
