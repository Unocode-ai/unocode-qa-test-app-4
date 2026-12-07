import { describe, it, expect } from 'vitest';
import { nextStatus, canCancel, pageWindow, validateShipment, RuleError } from '../src/rules.js';

function catchErr(fn) {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

function expectRule(fn, status, code) {
  const e = catchErr(fn);
  expect(e).toBeInstanceOf(RuleError);
  expect(e.status).toBe(status);
  expect(e.code).toBe(code);
}

const valid = { reference: 'REF-1', recipient: 'Ann', zone: 'A', weightKg: 5 };

describe('nextStatus', () => {
  it('[B2.1] walks created→picked_up→in_transit→delivered', () => {
    expect(nextStatus('created')).toBe('picked_up');
    expect(nextStatus('picked_up')).toBe('in_transit');
    expect(nextStatus('in_transit')).toBe('delivered');
  });

  it('[B2.1] throws 409 cannot_advance from delivered', () => {
    expectRule(() => nextStatus('delivered'), 409, 'cannot_advance');
  });

  it('[B2.1] throws 409 cannot_advance from cancelled', () => {
    expectRule(() => nextStatus('cancelled'), 409, 'cannot_advance');
  });

  it('[B2.1] throws 409 cannot_advance for an unknown status', () => {
    expectRule(() => nextStatus('bogus'), 409, 'cannot_advance');
  });
});

describe('canCancel', () => {
  it('[B2.2] is true for created', () => {
    expect(canCancel('created')).toBe(true);
  });

  it.each(['in_transit', 'delivered', 'cancelled'])('[B2.2] is false for %s', (s) => {
    expect(canCancel(s)).toBe(false);
  });
});

describe('pageWindow', () => {
  it.each([0, -1, 1.5, 'abc'])('[B2.4] rejects page %j with 400 invalid_page', (p) => {
    expectRule(() => pageWindow(p, 20), 400, 'invalid_page');
  });

  it.each([0, 51])('[B2.5] rejects limit %i with 400 invalid_limit', (l) => {
    expectRule(() => pageWindow(1, l), 400, 'invalid_limit');
  });
});

describe('validateShipment', () => {
  it('[B2.6] [characterisation] trims reference and recipient and uppercases zone', () => {
    const r = validateShipment({ reference: '  R1  ', recipient: '  Bob  ', zone: 'b', weightKg: 3 });
    expect(r).toEqual({ reference: 'R1', recipient: 'Bob', zone: 'B', weightKg: 3, express: false });
  });

  it('[B2.6] [characterisation] express is true only for boolean true', () => {
    expect(validateShipment({ ...valid, express: true }).express).toBe(true);
    expect(validateShipment({ ...valid, express: 'true' }).express).toBe(false);
    expect(validateShipment({ ...valid, express: 1 }).express).toBe(false);
    expect(validateShipment(valid).express).toBe(false);
  });

  it('[B2.7] rejects an empty reference', () => {
    expectRule(() => validateShipment({ ...valid, reference: '' }), 400, 'invalid_reference');
    expectRule(() => validateShipment({ ...valid, reference: '   ' }), 400, 'invalid_reference');
  });

  it('[B2.7] accepts a 40-char reference and rejects 41', () => {
    expect(validateShipment({ ...valid, reference: 'x'.repeat(40) }).reference).toHaveLength(40);
    expectRule(() => validateShipment({ ...valid, reference: 'x'.repeat(41) }), 400, 'invalid_reference');
  });

  it('[B2.7] rejects a blank recipient', () => {
    expectRule(() => validateShipment({ ...valid, recipient: '   ' }), 400, 'invalid_recipient');
    expectRule(() => validateShipment({ ...valid, recipient: undefined }), 400, 'invalid_recipient');
  });

  it('[B2.7] rejects zone D', () => {
    expectRule(() => validateShipment({ ...valid, zone: 'D' }), 400, 'invalid_zone');
  });

  it('[B2.7] accepts zones A, B and C', () => {
    for (const z of ['A', 'B', 'C']) expect(validateShipment({ ...valid, zone: z }).zone).toBe(z);
  });

  it.each([0, 70.01, -1])('[B2.7] rejects weight %j', (w) => {
    expectRule(() => validateShipment({ ...valid, weightKg: w }), 400, 'invalid_weight');
  });

  it('[B2.7] rejects a missing weight', () => {
    const { weightKg, ...noWeight } = valid;
    expectRule(() => validateShipment(noWeight), 400, 'invalid_weight');
  });

  it('[B2.7] accepts weight 70 and a tiny positive weight', () => {
    expect(validateShipment({ ...valid, weightKg: 70 }).weightKg).toBe(70);
    expect(validateShipment({ ...valid, weightKg: 0.01 }).weightKg).toBe(0.01);
  });
});

describe('rules edge cases (T3)', () => {
  it('[B3.1] pageWindow with undefined page and limit does not throw and defaults limit to 20', () => {
    expect(catchErr(() => pageWindow(undefined, undefined))).toBeUndefined();
    expect(pageWindow(undefined, undefined).limit).toBe(20);
  });

  it.each([1, 50])('[B3.2] pageWindow accepts limit %i', (l) => {
    expect(pageWindow(1, l).limit).toBe(l);
  });

  it.each([1.5, 'abc'])('[B3.3] pageWindow rejects limit %j with 400 invalid_limit', (l) => {
    expectRule(() => pageWindow(1, l), 400, 'invalid_limit');
  });

  it('[B3.4] [characterisation] validateShipment(undefined) throws 400 invalid_reference, not a TypeError', () => {
    expectRule(() => validateShipment(undefined), 400, 'invalid_reference');
  });

  it('[B3.6] [characterisation] validateShipment coerces numeric string weight to a number', () => {
    const r = validateShipment({ ...valid, weightKg: '5' });
    expect(r.weightKg).toBe(5);
    expect(typeof r.weightKg).toBe('number');
  });

  it('[B3.6] [characterisation] validateShipment rejects non-numeric weight abc with invalid_weight', () => {
    expectRule(() => validateShipment({ ...valid, weightKg: 'abc' }), 400, 'invalid_weight');
  });

  it('[B3.7] nextStatus(undefined) throws 409 cannot_advance', () => {
    expectRule(() => nextStatus(undefined), 409, 'cannot_advance');
  });
});
