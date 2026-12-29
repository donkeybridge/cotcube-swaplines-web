// 14. Practice accounts: the next candle on request instead of real time, no lock window, own clock; everything else
// (fills, protective stop, pause, checkpoints, chain) as in a real-time account. Real-time accounts refuse the step.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startSession, sync, step, sessionNow, isPractice, sessionView, saveSession, openSession, listSessions, displayDates } from '../core/session.mjs';
import { placeOrder, modifyOrder, cancelOrder } from '../core/orders.mjs';
import { verifyChain } from '../core/log.mjs';
import { replay } from '../core/state.mjs';
import { trades } from '../core/trades.mjs';
import { memoryStore } from '../core/store.mjs';
import { holidays } from '../core/holidays.mjs';

const BARS = [];
for (let t = Date.parse('2012-01-02T12:00:00Z'); t < Date.parse('2020-01-01T12:00:00Z'); t += 86400000) {
  const d = new Date(t), w = d.getUTCDay(), p = 100 + BARS.length;
  if (w && w < 6) BARS.push({ d: d.toISOString().slice(0, 10), o: p, h: p + 1, l: p - 1, c: p + 0.5 });
}
const ROLLS = [['2012-01-02', null, 'H', 1]], SYMS = ['GC', 'CL'];
const MARKETS = Object.fromEntries(SYMS.map(s => [s, { bars: BARS, rolls: ROLLS }]));
// Friday 16:00 Berlin: inside the lock window of a real-time account
const T = new Date('2027-03-05T16:00:00+01:00');
const open = (practice, rng = () => 0.3) => startSession({ id: 'p1', now: T, startCapital: 50000, ruleset: 2, data: 'v3', rng,
  markets: SYMS.map(sym => ({ meta: { sym, tick: 0.1, multiplier: 100, marginPct: 1 }, bars: BARS, signals: new Set() })),
  params: { markets: SYMS, signals: { today: 0, soon: 0, soonDays: 3 }, ...(practice ? { practice: true } : {}) } });
const settles = ev => ev.filter(e => e.type === 'day.settle');
const steps = async (ev, n) => { for (let k = 0; k < n; k++) ev = await step(ev, { markets: MARKETS }); return ev; };

describe('Übungskonto', () => {
  it('ein Schritt = genau eine Kerze in jedem Markt, auch über das Wochenende', async () => {
    let ev = await open(true);
    const day0 = ev[0].data.legs.map(l => l.asOf.i);
    ev = await steps(ev, 3);
    assert.equal(settles(ev).length, 6);
    const s = await replay(ev);
    assert.deepEqual(SYMS.map(m => s.legs[m].day), day0.map(i => i + 3));
    assert.deepEqual([...new Set(settles(ev).map(e => e.ts))], ['2027-03-05T21:30:00.000Z', '2027-03-08T21:30:00.000Z', '2027-03-09T21:30:00.000Z']);
    assert.ok((await verifyChain(ev)).ok);
  });
  it('eigene Uhr: steht auf der letzten Kerze, echte Zeit bringt nichts dazu', async () => {
    let ev = await open(true);
    assert.equal(sessionNow(ev).toISOString(), T.toISOString());
    ev = await steps(ev, 2);
    const now = sessionNow(ev, new Date('2030-01-01T00:00:00Z'));
    assert.equal(now.toISOString(), '2027-03-08T21:30:00.000Z');
    assert.equal((await sync(ev, { markets: MARKETS, now })).length, ev.length);
    assert.equal(sessionView(await replay(ev), { markets: MARKETS, events: ev, now }).today, '2027-03-08');
  });
  it('keine Sperrzeit: Order aufgeben, ändern, löschen um 16:00', async () => {
    let ev = await open(true);
    const now = sessionNow(ev), st = () => replay(ev);
    ev.push(await placeOrder(ev, await st(), { now, order: { id: 'a', market: 'GC', side: 'buy', type: 'stop', price: 5000, protect: 4000, qty: 0.1, role: 'entry' } }));
    ev.push(await modifyOrder(ev, await st(), { id: 'a', changes: { price: 5100 }, now }));
    ev.push(await cancelOrder(ev, await st(), { id: 'a', now }));
    assert.equal(sessionView(await st(), { markets: MARKETS, events: ev, now }).locked, false);
    assert.equal(sessionView(await st(), { markets: MARKETS, events: ev, now }).practice, true);
  });
  it('ganzer Trade: Einstieg, Schutz-Stop automatisch, Ausstieg, Ergebnis in R', async () => {
    let ev = await open(true);
    const c = BARS[ev[0].data.legs[0].asOf.i].c; // next open = c + 0.5
    ev.push(await placeOrder(ev, await replay(ev), { now: sessionNow(ev), order: { id: 'a', market: 'GC', side: 'buy', type: 'market', protect: c - 9.5, qty: 1, role: 'entry' } }));
    ev = await step(ev, { markets: MARKETS });
    assert.equal((await replay(ev)).orders['a-s'].price, c - 9.5);
    ev = await steps(ev, 4);
    ev.push(await placeOrder(ev, await replay(ev), { now: sessionNow(ev), order: { id: 'b', market: 'GC', side: 'sell', type: 'market', qty: 1, role: 'exit' } }));
    ev = await step(ev, { markets: MARKETS });
    const [t] = trades(ev);
    // entry c+0.5, stop 10 lower: 1R = 1000 $; exit 5 candles later: +5 points = 500 $, less 2 x 2.5 $ fees
    assert.equal(t.open, false); assert.ok(Math.abs(t.r - 0.495) < 1e-9, String(t.r));
  });
  it('Feiertagspause und Monats-Kontrollpunkt laufen mit; Datenende hält an', async () => {
    let ev = await steps(await open(true), 260);
    assert.ok(ev.some(e => e.type === 'pause.skip')); assert.ok(ev.some(e => e.type === 'checkpoint'));
    assert.ok((await verifyChain(ev)).ok);
    let end = await steps(await open(true, () => 0.9999), 60);
    assert.equal((await step(end, { markets: MARKETS })).length, end.length);
  });
});

describe('Echtzeit bleibt streng', () => {
  it('kein Schritt auf Knopfdruck, Sperrzeit gilt, Uhr = echte Zeit', async () => {
    const ev = await open(false);
    assert.equal(isPractice(ev), false);
    await assert.rejects(step(ev, { markets: MARKETS }), /nur im Übungskonto/);
    await assert.rejects(placeOrder(ev, await replay(ev), { now: T, order: { id: 'a', market: 'GC', side: 'buy', type: 'market', protect: 1, qty: 1, role: 'entry' } }), /gesperrt/);
    const real = new Date('2027-03-06T10:00:00Z');
    assert.equal(sessionNow(ev, real), real);
  });
});

describe('Speichern', () => {
  it('nur neue Ereignisse schreiben ergibt dasselbe Protokoll; die Liste kennt die Art', async () => {
    const store = memoryStore(), anchor = memoryStore();
    let ev = await open(true);
    await saveSession(store, anchor, ev);
    for (let k = 0; k < 30; k++) { const from = ev.length; ev = await step(ev, { markets: MARKETS }); await saveSession(store, anchor, ev, { from }); }
    const o = await openSession(store, anchor, 'p1');
    assert.deepEqual(o.events, ev); assert.equal(o.notice, null);
    assert.equal((await listSessions(store))[0].practice, true);
  });
});

describe('Ausstiege schließen nur', () => {
  const enter = async () => {
    const ev = await open(true), c = BARS[ev[0].data.legs[0].asOf.i].c;
    ev.push(await placeOrder(ev, await replay(ev), { now: sessionNow(ev), order: { id: 'a', market: 'GC', side: 'buy', type: 'market', protect: c - 9.5, qty: 1, role: 'entry' } }));
    return { ev: await step(ev, { markets: MARKETS }), c };
  };
  const put = async (ev, order) => [...ev, await placeOrder(ev, await replay(ev), { now: sessionNow(ev), order: { market: 'GC', side: 'sell', role: 'exit', qty: 1, ...order } })];
  it('Ausstieg von Hand: der Schutz-Stop endet mit der Position', async () => {
    let { ev } = await enter();
    ev = await step(await put(ev, { id: 'b', type: 'market' }), { markets: MARKETS });
    const s = await replay(ev);
    assert.deepEqual(Object.keys(s.orders), []); assert.equal(s.legs.GC.position.qty, 0);
    assert.equal(ev.find(e => e.type === 'order.autocancel').data.reason, 'Position geschlossen');
    assert.equal(trades(ev)[0].violations.length, 0);
  });
  it('Stop und Ausstieg in derselben Kerze: der am Open füllt, keine Gegenposition', async () => {
    let { ev, c } = await enter();
    // protective stop trailed to just below the next open: the candle (open c+1.5, low c+0.5) reaches both
    ev.push(await modifyOrder(ev, await replay(ev), { id: 'a-s', changes: { price: c + 1 }, now: sessionNow(ev) }));
    ev = await step(await put(ev, { id: 'b', type: 'market' }), { markets: MARKETS });
    const s = await replay(ev), out = ev.filter(e => e.type === 'fill').slice(1);
    assert.deepEqual(out.map(e => [e.data.orderId, e.data.price]), [['b', c + 1.5]]);
    assert.equal(s.legs.GC.position.qty, 0); assert.deepEqual(Object.keys(s.orders), []);
  });
  it('Teilausstieg: der Schutz-Stop bleibt und schließt höchstens den Rest', async () => {
    let { ev, c } = await enter();
    ev = await step(await put(ev, { id: 'b', type: 'market', qty: 0.4 }), { markets: MARKETS });
    assert.ok((await replay(ev)).orders['a-s']);
    ev.push(await modifyOrder(ev, await replay(ev), { id: 'a-s', changes: { price: c + 2 }, now: sessionNow(ev) }));
    ev = await step(ev, { markets: MARKETS });
    const s = await replay(ev);
    assert.ok(Math.abs(ev.findLast(e => e.type === 'fill').data.qty - 0.6) < 1e-9);
    assert.ok(Math.abs(s.legs.GC.position.qty) < 1e-9); assert.deepEqual(Object.keys(s.orders), []);
  });
});

describe('Datumsanzeige', () => {
  it('jeder Markt endet heute, mit denselben Daten wie einzeln gerechnet', async () => {
    const ev = await steps(await open(true, (() => { let k = 0; return () => [0.2, 0.7, 0.4][k++ % 3]; })()), 4), now = sessionNow(ev), s = await replay(ev);
    const v = sessionView(s, { markets: MARKETS, events: ev, now }), hs = holidays(['DE'], 2027, 2028);
    assert.notEqual(s.legs.GC.day, s.legs.CL.day);
    for (const l of v.legs) assert.deepEqual(l.bars.map(b => b.d), displayDates(BARS, s.legs[l.market].day, { now, holidays: hs }));
  });
});
