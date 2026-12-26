// Schema upcasters: lift stored events to the current version in memory; stored events stay untouched.
// v1 -> v2: session.start data.capital renamed to data.startCapital; fill data.fee became mandatory (default 0).
import { SCHEMA } from './log.mjs';

export const CURRENT = SCHEMA;
const UP = {
  1: ev => {
    const data = { ...ev.data };
    if (ev.type === 'session.start' && 'capital' in data) { data.startCapital = data.capital; delete data.capital; }
    if (ev.type === 'fill' && data.fee == null) data.fee = 0;
    return { ...ev, v: 2, data };
  },
};

export function upcast(ev) {
  if (ev.v > CURRENT) throw new Error(`Version ${ev.v} ist neuer als diese Fassung (${CURRENT}); bitte aktualisieren`);
  let out = ev;
  while (out.v < CURRENT) {
    const step = UP[out.v];
    if (!step) throw new Error(`keine Migration für Version ${out.v}`);
    out = step(out);
  }
  return out;
}
export const upcastAll = events => events.map(upcast);
