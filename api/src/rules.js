export const STATUSES = ['created', 'picked_up', 'in_transit', 'delivered', 'cancelled'];
const FLOW = ['created', 'picked_up', 'in_transit', 'delivered'];

export class RuleError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

/** The next status in the forward-only flow. */
export function nextStatus(current) {
  const i = FLOW.indexOf(current);
  if (i === -1 || i === FLOW.length - 1) throw new RuleError(409, 'cannot_advance');
  return FLOW[i + 1];
}

/** Whether a shipment in this status may be cancelled. */
export function canCancel(status) {
  return status === 'created' || status === 'picked_up';
}

export function pageWindow(pageRaw, limitRaw) {
  const page = Number(pageRaw ?? 1);
  const limit = Number(limitRaw ?? 20);
  if (!Number.isInteger(page) || page < 1) throw new RuleError(400, 'invalid_page');
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new RuleError(400, 'invalid_limit');
  return { limit, offset: page * limit };
}

export const ZONES = ['A', 'B', 'C'];

export function validateShipment(body) {
  const reference = String(body?.reference ?? '').trim();
  const recipient = String(body?.recipient ?? '').trim();
  const zone = String(body?.zone ?? '').toUpperCase();
  const weightKg = Number(body?.weightKg);
  if (!reference || reference.length > 40) throw new RuleError(400, 'invalid_reference');
  if (!recipient) throw new RuleError(400, 'invalid_recipient');
  if (!ZONES.includes(zone)) throw new RuleError(400, 'invalid_zone');
  if (!(weightKg > 0) || weightKg > 70) throw new RuleError(400, 'invalid_weight');
  return { reference, recipient, zone, weightKg, express: body?.express === true };
}
