import { describe, it, expect } from 'vitest';
import { quote, QuoteError } from '../../src/quote.js';

describe('quote', () => {
  it('[B1.1] zone A, 1 kg, no express, fuel 0 gives the base breakdown', () => {
    expect(quote({ zone: 'A', weightKg: 1, express: false }, 0)).toEqual({
      base: 5,
      weightCost: 1.2,
      heavyFee: 0,
      expressFee: 0,
      fuelSurcharge: 0,
      total: 6.2,
    });
  });

  it('[B1.1] zones B and C have base 8 and 12', () => {
    expect(quote({ zone: 'B', weightKg: 1, express: false }, 0).base).toBe(8);
    expect(quote({ zone: 'C', weightKg: 1, express: false }, 0).base).toBe(12);
    expect(quote({ zone: 'B', weightKg: 1, express: false }, 0).total).toBe(9.2);
    expect(quote({ zone: 'C', weightKg: 1, express: false }, 0).total).toBe(13.2);
  });

  it("[B1.2] unknown zone 'D' throws QuoteError", () => {
    expect(() => quote({ zone: 'D', weightKg: 1, express: false }, 0)).toThrow(QuoteError);
  });

  it("[B1.2] lowercase zone 'a' throws QuoteError", () => {
    expect(() => quote({ zone: 'a', weightKg: 1, express: false }, 0)).toThrow(QuoteError);
  });

  it.each([0, -1, NaN])('[B1.3] weight %s throws QuoteError', (w) => {
    expect(() => quote({ zone: 'A', weightKg: w, express: false }, 0)).toThrow(QuoteError);
  });

  it('[B1.3] weight 70.01 throws QuoteError', () => {
    expect(() => quote({ zone: 'A', weightKg: 70.01, express: false }, 0)).toThrow(QuoteError);
  });

  it('[B1.3] weight exactly 70 is accepted', () => {
    const q = quote({ zone: 'A', weightKg: 70, express: false }, 0);
    expect(q.weightCost).toBe(84);
    expect(q.heavyFee).toBe(15);
    expect(q.total).toBe(104);
  });

  it('[B1.4] weight 20.01 kg adds heavy fee 15', () => {
    expect(quote({ zone: 'A', weightKg: 20.01, express: false }, 0).heavyFee).toBe(15);
  });

  it('[B1.4] weight 19.99 kg has no heavy fee', () => {
    expect(quote({ zone: 'A', weightKg: 19.99, express: false }, 0).heavyFee).toBe(0);
  });

  it('[B1.5] express adds 50% of base+weight+heavy: zone B, 10 kg', () => {
    const q = quote({ zone: 'B', weightKg: 10, express: true }, 0);
    expect(q.expressFee).toBe(10);
    expect(q.total).toBe(30);
  });

  it('[B1.5] express fee includes the heavy fee in its base', () => {
    // zone A, 30 kg: 5 + 36 + 15 = 56 -> express 28
    const q = quote({ zone: 'A', weightKg: 30, express: true }, 0);
    expect(q.heavyFee).toBe(15);
    expect(q.expressFee).toBe(28);
    expect(q.total).toBe(84);
  });

  it('[B1.6] fuel surcharge applies last to the whole price including express', () => {
    const q = quote({ zone: 'A', weightKg: 10, express: true }, 12);
    expect(q.base + q.weightCost + q.heavyFee).toBe(17);
    expect(q.expressFee).toBe(8.5);
    expect(q.fuelSurcharge).toBe(3.06);
    expect(q.total).toBe(28.56);
  });

  it('[B1.7] amounts are rounded to cents: 0.333 kg -> weightCost 0.4', () => {
    const q = quote({ zone: 'A', weightKg: 0.333, express: false }, 0);
    expect(q.weightCost).toBe(0.4);
    expect(q.total).toBe(5.4);
  });
});
