// Event log as a hash chain: hash = SHA-256(prev hash + canonical event without hash). Events are never edited;
// old schema versions are lifted in memory by migrate.mjs.
import { canonical, sha256Hex } from './canon.mjs';

export const SCHEMA = 3;
export const TYPES = new Set(['session.start', 'order.place', 'order.modify', 'order.cancel', 'order.stash', 'order.restore',
  'order.autocancel', 'fill', 'day.settle', 'pause.skip', 'ruleset.change', 'checkpoint', 'margin.call', 'margin.clear',
  'roll.plan', 'position.roll', 'exit.auto']);

export async function hashOf(ev) {
  const { hash, ...rest } = ev;
  return sha256Hex((ev.prev ?? '') + canonical(rest));
}

// append a new event to a chain (returns the event; the caller pushes it). v defaults to the current schema.
export async function append(events, { session, ts, type, data, v = SCHEMA }) {
  if (!TYPES.has(type)) throw new Error(`unbekannter Ereignistyp: ${type}`);
  const last = events.at(-1);
  if (last && last.session !== session) throw new Error(`Ereignis gehört zu Sitzung ${session}, Kette zu ${last.session}`);
  const ev = { v, seq: events.length, ts, session, type, data, prev: last ? last.hash : null };
  ev.hash = await hashOf(ev);
  return ev;
}

// { ok: true, length } or { ok: false, at, reason } for the first broken event
export async function verifyChain(events) {
  for (let k = 0; k < events.length; k++) {
    const e = events[k];
    if (e.seq !== k) return { ok: false, at: k, reason: `seq ${e.seq} statt ${k}` };
    if (e.prev !== (k ? events[k - 1].hash : null)) return { ok: false, at: k, reason: 'prev passt nicht zum Vorgänger' };
    if (k && e.session !== events[0].session) return { ok: false, at: k, reason: 'andere Sitzung' };
    if (!TYPES.has(e.type)) return { ok: false, at: k, reason: `unbekannter Typ ${e.type}` };
    if (e.hash !== await hashOf(e)) return { ok: false, at: k, reason: 'Hash passt nicht zum Inhalt' };
  }
  return { ok: true, length: events.length };
}
