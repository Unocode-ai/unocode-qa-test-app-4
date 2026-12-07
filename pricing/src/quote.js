export const ZONES = { A: 5, B: 8, C: 12 };
export const PER_KG = 1.2;
export const HEAVY_FROM_KG = 20;
export const HEAVY_FEE = 15;
export const EXPRESS_RATE = 0.5;
export const MAX_KG = 70;

export class QuoteError extends Error {}

const cents = (n) => Math.round(n * 100) / 100;

export function quote({ zone, weightKg, express }, fuelSurchargePct) {
  const base = ZONES[zone];
  if (base === undefined) throw new QuoteError(`unknown zone ${zone}`);
  if (!(weightKg > 0) || weightKg > MAX_KG) throw new QuoteError('weight must be more than 0 and at most 70 kg');
  const weightCost = cents(weightKg * PER_KG);
  const heavyFee = weightKg > HEAVY_FROM_KG ? HEAVY_FEE : 0;
  const subtotal = base + weightCost + heavyFee;
  const expressFee = express ? cents(subtotal * EXPRESS_RATE) : 0;
  const beforeFuel = subtotal + expressFee;
  const fuelSurcharge = cents((beforeFuel * fuelSurchargePct) / 100);
  return {
    base,
    weightCost,
    heavyFee,
    expressFee,
    fuelSurcharge,
    total: cents(beforeFuel + fuelSurcharge),
  };
}
