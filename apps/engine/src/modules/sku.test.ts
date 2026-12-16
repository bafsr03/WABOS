import { describe, it, expect } from 'vitest';
import { suggestSku, parseSku, prefixCandidates, findSkuOwner, type SkuProduct } from './sku.js';

let nextId = 1;
const p = (sku: string | null, category: string, id = nextId++): SkuProduct => ({ id, sku, category });

describe('parseSku', () => {
  it('splits prefix and trailing number, keeping the padding', () => {
    expect(parseSku('BWL012')).toMatchObject({ prefix: 'BWL', num: 12, width: 3 });
    expect(parseSku('POL-001')).toMatchObject({ prefix: 'POL-', num: 1, width: 3 });
    expect(parseSku('B2B-07')).toMatchObject({ prefix: 'B2B-', num: 7, width: 2 });
    expect(parseSku('015')).toMatchObject({ prefix: '', num: 15, width: 3 });
  });

  it('ignores codes that are not a series', () => {
    expect(parseSku('7751234567890')).toBeNull(); // EAN-13
    expect(parseSku('12345678')).toBeNull();      // EAN-8
    expect(parseSku('POLO-ROJO-M')).toBeNull();
    expect(parseSku('')).toBeNull();
    expect(parseSku(null)).toBeNull();
  });
});

describe('prefixCandidates', () => {
  it('abbreviates a name to its first letter and following consonants', () => {
    expect(prefixCandidates('Bowls')[0]).toBe('BWL');
    expect(prefixCandidates('Tazas')[0]).toBe('TZS');
    expect(prefixCandidates('Accesorios')[0]).toBe('ACS');
    expect(prefixCandidates('Cerámica')[0]).toBe('CRM');
  });

  it('copes with short, accented, multi-word and empty names', () => {
    expect(prefixCandidates('Ropa')[0]).toBe('ROP');
    expect(prefixCandidates('Té')[0]).toBe('TE');
    expect(prefixCandidates('Platos hondos')).toContain('PLH');
    expect(prefixCandidates('')[0]).toBe('PRD');
    expect(prefixCandidates('2025')[0]).toBe('PRD');
  });

  it('never ends a prefix in a digit', () => {
    for (const c of prefixCandidates('Polos 2025')) expect(c).toMatch(/[A-Z]$/);
  });
});

describe('suggestSku — continuing a series', () => {
  it('gives the next number of the category series (BWL012 → BWL013)', () => {
    const products = [p('BWL010', 'Bowls'), p('BWL012', 'Bowls'), p('BWL011', 'Bowls'), p('TZS004', 'Tazas')];
    expect(suggestSku('Bowls', products)).toEqual({ sku: 'BWL013', prefix: 'BWL', last: 'BWL012', continues: true });
    expect(suggestSku('Tazas', products).sku).toBe('TZS005');
  });

  it('matches the category regardless of case, accents and spaces', () => {
    const products = [p('CRM007', 'Cerámica')];
    expect(suggestSku('  ceramica ', products).sku).toBe('CRM008');
  });

  it('keeps separator and padding, and grows past the padding', () => {
    expect(suggestSku('Polos', [p('POL-009', 'Polos')]).sku).toBe('POL-010');
    expect(suggestSku('Polos', [p('POL-999', 'Polos')]).sku).toBe('POL-1000');
  });

  it('counts a product of the series filed under another category', () => {
    const products = [p('BWL012', 'Bowls'), p('BWL020', 'Platos')];
    expect(suggestSku('Bowls', products).sku).toBe('BWL021');
  });

  it('skips a code that is already taken, compared the way the POS compares', () => {
    const products = [p('BWL012', 'Bowls'), p('bwl-013', 'Otros')];
    expect(suggestSku('Bowls', products).sku).toBe('BWL014');
  });

  it('follows the dominant prefix; a tie goes to the newest product', () => {
    const products = [p('BWL001', 'Bowls', 1), p('BWL002', 'Bowls', 2), p('BOW050', 'Bowls', 3)];
    expect(suggestSku('Bowls', products).sku).toBe('BWL003');
    const tie = [p('BWL001', 'Bowls', 1), p('BOW050', 'Bowls', 2)];
    expect(suggestSku('Bowls', tie).sku).toBe('BOW051');
  });

  it('ignores barcodes when looking for the series', () => {
    const products = [p('7751234567890', 'Bowls'), p('BWL004', 'Bowls')];
    expect(suggestSku('Bowls', products).sku).toBe('BWL005');
  });

  it('leaves the product being edited out of its own suggestion', () => {
    const products = [p('BWL001', 'Bowls', 1), p('BWL002', 'Bowls', 2)];
    expect(suggestSku('Bowls', products, { excludeId: 2 }).sku).toBe('BWL002');
  });
});

describe('suggestSku — starting a series', () => {
  it('derives a prefix from the category name and starts at 001', () => {
    expect(suggestSku('Bowls', [])).toEqual({ sku: 'BWL001', prefix: 'BWL', last: null, continues: false });
  });

  it("follows the shop's house style for separator and padding", () => {
    const products = [p('POL-01', 'Polos'), p('POL-02', 'Polos'), p('CAS-01', 'Casacas')];
    expect(suggestSku('Bowls', products).sku).toBe('BWL-01');
  });

  it('avoids a prefix another category already uses', () => {
    const products = [p('PLT001', 'Platos')];
    expect(suggestSku('Platos hondos', products).sku).toBe('PLH001');
  });

  it('numbers past a shared prefix when no alternative is free', () => {
    const products = [p('BWL003', 'Otros')];
    const s = suggestSku('BWL', products); // every candidate is BWL
    expect(s.sku).toBe('BWL004');
    expect(s.continues).toBe(false);
  });

  it('uses PRD for products without a category', () => {
    expect(suggestSku('', []).sku).toBe('PRD001');
  });
});

describe('findSkuOwner', () => {
  const products = [{ id: 1, sku: 'BWL-012', category: 'Bowls', name: 'Bowl azul' }];
  it('finds the product using a code, loosely', () => {
    expect(findSkuOwner('bwl012', products)?.name).toBe('Bowl azul');
    expect(findSkuOwner(' BWL 012 ', products)?.name).toBe('Bowl azul');
  });
  it('ignores the product itself and empty codes', () => {
    expect(findSkuOwner('BWL012', products, 1)).toBeNull();
    expect(findSkuOwner('', products)).toBeNull();
    expect(findSkuOwner('—', products)).toBeNull();
  });
});
