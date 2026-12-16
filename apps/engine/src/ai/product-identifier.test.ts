import { describe, it, expect } from 'vitest';
import { resolveIdentification, type CatalogEntry, type RawIdentification } from './product-identifier.js';

// The register's camera may only ever put a real product of THIS shop in the
// cart. resolveIdentification is the gate between what the model said and what
// the cashier sees, so it is tested without the model.

const catalog: CatalogEntry[] = [
  { id: 1, name: 'Inca Kola 500 ml', sku: '7750182002363', category: 'Bebidas' },
  { id: 2, name: 'Coca-Cola 500 ml', sku: 'CC-500', category: 'Bebidas' },
  { id: 3, name: 'Coca-Cola 1.5 L', sku: null, category: 'Bebidas' },
  { id: 4, name: 'Galletas Oreo', sku: 'ore 90', category: 'Snacks' },
];

const raw = (r: Partial<RawIdentification>): RawIdentification => ({ code: null, description: '', matches: [], ...r });

describe('resolveIdentification', () => {
  it('ranks a legible barcode that matches a SKU first, at full confidence, over the model guess', () => {
    const res = resolveIdentification(raw({
      code: '7750182002363',
      matches: [{ product_id: 2, confidence: 0.9 }, { product_id: 1, confidence: 0.6 }],
    }), catalog);
    expect(res.candidates).toEqual([
      { productId: 1, confidence: 1 },
      { productId: 2, confidence: 0.9 },
    ]);
  });

  it('matches SKUs loosely on case, spaces and dashes', () => {
    expect(resolveIdentification(raw({ code: 'cc 500' }), catalog).candidates[0]).toEqual({ productId: 2, confidence: 1 });
    expect(resolveIdentification(raw({ code: 'ORE-90' }), catalog).candidates[0]).toEqual({ productId: 4, confidence: 1 });
  });

  it('matches a barcode read with spaces against the stored digits', () => {
    expect(resolveIdentification(raw({ code: '7 750182 002363' }), catalog).candidates[0].productId).toBe(1);
  });

  it('does not digit-match on a short code', () => {
    // "90" digits would equal "ore 90"'s digits, but two digits are not a barcode.
    expect(resolveIdentification(raw({ code: '#90' }), catalog).candidates).toEqual([]);
  });

  it('drops ids that are not in this catalog and duplicates', () => {
    const res = resolveIdentification(raw({
      matches: [
        { product_id: 99, confidence: 0.95 },
        { product_id: 2, confidence: 0.8 },
        { product_id: 2, confidence: 0.7 },
      ],
    }), catalog);
    expect(res.candidates).toEqual([{ productId: 2, confidence: 0.8 }]);
  });

  it('does not repeat the SKU hit when the model also picked it', () => {
    const res = resolveIdentification(raw({ code: 'CC-500', matches: [{ product_id: 2, confidence: 0.7 }, { product_id: 3, confidence: 0.5 }] }), catalog);
    expect(res.candidates.map((c) => c.productId)).toEqual([2, 3]);
  });

  it('filters loose guesses and caps the list at three, best first', () => {
    const res = resolveIdentification(raw({
      matches: [
        { product_id: 4, confidence: 0.2 },
        { product_id: 3, confidence: 0.5 },
        { product_id: 1, confidence: 0.9 },
        { product_id: 2, confidence: 0.7 },
      ],
    }), catalog);
    expect(res.candidates.map((c) => c.productId)).toEqual([1, 2, 3]);
  });

  it('returns nothing (but keeps the description) when nothing matches', () => {
    const res = resolveIdentification(raw({ code: '   ', description: ' Una persona ' }), catalog);
    expect(res).toEqual({ candidates: [], code: null, description: 'Una persona' });
  });
});
