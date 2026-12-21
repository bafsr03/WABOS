import { describe, it, expect } from 'vitest';
import { resolveIdentification, applyVerdict, unverified, keywordCandidates, type CatalogEntry, type RawIdentification } from './product-identifier.js';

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
      { productId: 1, confidence: 1, verified: true },
      { productId: 2, confidence: 0.9, verified: false },
    ]);
  });

  it('matches SKUs loosely on case, spaces and dashes', () => {
    expect(resolveIdentification(raw({ code: 'cc 500' }), catalog).candidates[0]).toEqual({ productId: 2, confidence: 1, verified: true });
    expect(resolveIdentification(raw({ code: 'ORE-90' }), catalog).candidates[0]).toEqual({ productId: 4, confidence: 1, verified: true });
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
    expect(res.candidates).toEqual([{ productId: 2, confidence: 0.8, verified: false }]);
  });

  it('does not repeat the SKU hit when the model also picked it', () => {
    const res = resolveIdentification(raw({ code: 'CC-500', matches: [{ product_id: 2, confidence: 0.7 }, { product_id: 3, confidence: 0.5 }] }), catalog);
    expect(res.candidates.map((c) => c.productId)).toEqual([2, 3]);
  });

  it('filters loose guesses and ranks the rest best first', () => {
    const res = resolveIdentification(raw({
      matches: [
        { product_id: 4, confidence: 0.1 },
        { product_id: 3, confidence: 0.5 },
        { product_id: 1, confidence: 0.9 },
        { product_id: 2, confidence: 0.7 },
      ],
    }), catalog);
    expect(res.candidates.map((c) => c.productId)).toEqual([1, 2, 3]);
    expect(res.candidates.every((c) => !c.verified)).toBe(true);
  });

  it('returns nothing (but keeps the description) when nothing matches', () => {
    const res = resolveIdentification(raw({ code: '   ', description: ' Una persona ' }), catalog);
    expect(res).toEqual({ candidates: [], code: null, description: 'Una persona', hint: '' });
  });
});

// A shop like Jona's: names are brand/model only, the category says what it is.
const shop: CatalogEntry[] = [
  { id: 10, name: 'Phoenix 30cm', sku: 'BNG001', category: 'bongs completos', image_path: 'https://img.example/10.jpg' },
  { id: 11, name: 'Hulk Glass 25cm', sku: 'BNG002', category: 'bongs completos', image_path: 'https://img.example/11.jpg' },
  { id: 12, name: 'Grinder Sharpstone 4 piezas', sku: 'GRN001', category: 'grinders', image_path: null },
  { id: 13, name: 'Limpiador Phoenix', sku: 'LMP001', category: 'limpieza', image_path: '/local/13.jpg' },
];

describe('keywordCandidates', () => {
  it('finds products whose NAME shares a word the model read on the product', () => {
    expect(keywordCandidates('PHOENIX 30 cm', shop)).toEqual([10, 13]);
  });
  it('ignores matches on the category alone, which would pull in half the shop', () => {
    expect(keywordCandidates('bongs', shop)).toEqual([]);
  });
});

describe('resolveIdentification with what the model read', () => {
  it('adds keyword candidates the model did not rank, after its own picks', () => {
    const res = resolveIdentification(raw({ seen_text: 'Sharpstone', matches: [{ product_id: 10, confidence: 0.5 }] }), shop);
    expect(res.candidates.map((c) => c.productId)).toEqual([10, 12]);
  });
});

describe('applyVerdict', () => {
  const shortlist = [
    { productId: 11, confidence: 0.7, verified: false },
    { productId: 10, confidence: 0.6, verified: false },
    { productId: 12, confidence: 0.4, verified: false },
  ];

  it('verifies the visual pick when it has a photo and high confidence, and puts it first', () => {
    const out = applyVerdict(shortlist, { product_id: 10, confidence: 0.92, others: [11] }, shop);
    expect(out[0]).toEqual({ productId: 10, confidence: 0.92, verified: true });
    expect(out.slice(1).every((c) => !c.verified && c.confidence <= 0.6)).toBe(true);
    expect(out.map((c) => c.productId)).toEqual([10, 11, 12]);
  });

  it('does not verify a pick made at low confidence', () => {
    expect(applyVerdict(shortlist, { product_id: 10, confidence: 0.55, others: [] }, shop)[0].verified).toBe(false);
  });

  it('caps a pick that has no photo, so it can never look sure', () => {
    const out = applyVerdict(shortlist, { product_id: 12, confidence: 0.95, others: [] }, shop);
    expect(out[0]).toEqual({ productId: 12, confidence: 0.6, verified: false });
  });

  it('ignores a verdict id that was not a candidate', () => {
    const out = applyVerdict(shortlist, { product_id: 99, confidence: 0.99, others: [98] }, shop);
    expect(out.map((c) => c.productId)).toEqual([11, 10, 12]);
    expect(out.every((c) => !c.verified)).toBe(true);
  });

  it('keeps every candidate as an unverified option when nothing matched', () => {
    const out = applyVerdict(shortlist, { product_id: null, confidence: 0, others: [] }, shop);
    expect(out.map((c) => c.productId)).toEqual([11, 10, 12]);
    expect(out.every((c) => !c.verified)).toBe(true);
  });
});

describe('unverified', () => {
  it('keeps an exact code hit sure and caps the guesses', () => {
    expect(unverified([
      { productId: 1, confidence: 1, verified: true },
      { productId: 2, confidence: 0.95, verified: false },
    ])).toEqual([
      { productId: 1, confidence: 1, verified: true },
      { productId: 2, confidence: 0.6, verified: false },
    ]);
  });
});
