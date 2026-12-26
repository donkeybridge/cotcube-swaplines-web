// Account state from the event log: orders, stash, one net position per session, cash, mark, day.
import { upcastAll } from './migrate.mjs';
import { append } from './log.mjs';

export const emptyState = () => ({ started: false, cash: 0, position: { qty: 0, avg: 0 }, orders: {}, stash: {}, mark: null,
  day: null, multiplier: 1, ruleset: null, log: { autocancelled: [] }, replayed: 0 });
const EPS = 1e-9;

export function apply(s, ev) {
  const d = ev.data;
  if (!s.started && ev.type !== 'session.start' && ev.type !== 'checkpoint') throw new Error(`${ev.type} vor session.start`);
  switch (ev.type) {
    case 'session.start':
      return { ...emptyState(), started: true, cash: d.startCapital, day: d.asOf.i, multiplier: d.multiplier, ruleset: d.ruleset };
    case 'order.place': s.orders[d.id] = { ...d }; break;
    case 'order.modify': {
      const { id, ...rest } = d;
      if (s.orders[id]) Object.assign(s.orders[id], rest); else if (s.stash[id]) Object.assign(s.stash[id], rest);
      break;
    }
    case 'order.cancel': delete s.orders[d.id]; break;
    case 'order.autocancel': delete s.orders[d.id]; delete s.stash[d.id]; s.log.autocancelled.push(d.id); break;
    case 'order.stash': if (s.orders[d.id]) { s.stash[d.id] = s.orders[d.id]; delete s.orders[d.id]; } break;
    case 'order.restore': if (s.stash[d.id]) { s.orders[d.id] = s.stash[d.id]; delete s.stash[d.id]; } break;
    case 'fill': {
      const signed = d.side === 'buy' ? d.qty : -d.qty, p = s.position;
      if (p.qty === 0 || Math.sign(p.qty) === Math.sign(signed)) {
        const q = p.qty + signed;
        p.avg = (p.avg * Math.abs(p.qty) + d.price * Math.abs(signed)) / Math.abs(q); p.qty = q;
      } else {
        const closing = Math.min(Math.abs(signed), Math.abs(p.qty));
        s.cash += (d.price - p.avg) * closing * Math.sign(p.qty) * s.multiplier;
        const q = p.qty + signed;
        if (Math.abs(q) < EPS) { p.qty = 0; p.avg = 0; }
        else if (Math.sign(q) !== Math.sign(p.qty)) { p.qty = q; p.avg = d.price; }
        else p.qty = q;
      }
      s.cash -= d.fee;
      const o = s.orders[d.orderId];
      if (o) { o.qty -= d.qty; if (o.qty < EPS) delete s.orders[d.orderId]; }
      break;
    }
    case 'day.settle': s.day = d.i; s.mark = d.bar.c; break;
    case 'pause.skip': s.day = d.to; break;
    case 'ruleset.change': s.ruleset = d.to; break;
    case 'checkpoint': return { ...structuredClone(d.state), started: true, log: { autocancelled: [...(d.state.log?.autocancelled ?? [])] }, replayed: 0 };
    default: throw new Error(`unbekannter Typ ${ev.type}`);
  }
  return s;
}

export const equity = s => s.cash + (s.mark == null ? 0 : (s.mark - s.position.avg) * s.position.qty * s.multiplier);

// state from a chain: start at the last checkpoint (unless disabled), then replay the rest
export async function replay(events, { useCheckpoints = true } = {}) {
  const up = upcastAll(events);
  let from = 0;
  if (useCheckpoints) { const k = up.findLastIndex(e => e.type === 'checkpoint'); if (k >= 0) from = k; }
  let s = emptyState();
  if (from > 0) s = apply(s, up[from]);
  for (let k = from > 0 ? from + 1 : 0; k < up.length; k++) { s = apply(s, up[k]); s.replayed++; }
  return s;
}

const snapshot = s => { const { replayed, ...rest } = s; return structuredClone(rest); };

// a checkpoint is due when ts lies in a later month than the last checkpoint (or the session start)
export function checkpointDue(events, ts) {
  const ref = events.findLast(e => e.type === 'checkpoint') ?? events.find(e => e.type === 'session.start');
  return !!ref && ts.slice(0, 7) > ref.ts.slice(0, 7);
}
export async function checkpointEvent(events, ts) {
  const s = await replay(events);
  return append(events, { session: events[0].session, ts, type: 'checkpoint', data: { state: snapshot(s) } });
}
// after loading an old log: append a checkpoint in the current version so later loads need no replay of the past
export async function migrateWithCheckpoint(events, ts) {
  const checkpoint = await checkpointEvent(events, ts);
  return { events: [...events, checkpoint], checkpoint };
}
