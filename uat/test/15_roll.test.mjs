// 15. Contract end with an open position: alarm in the last 5 candles, the player decides to roll; without the decision
// the position is closed at the last close. A roll keeps trade, 1R and protective stop, and costs two fees.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startSession, step, sessionNow, sessionView } from '../core/session.mjs';
import { placeOrder, planRoll } from '../core/orders.mjs';
import { verifyChain } from '../core/log.mjs';
import { replay, equity } from '../core/state.mjs';
import { trades } from '../core/trades.mjs';

const BARS = [];
for (let t = Date.parse('2015-01-05T12:00:00Z'); t < Date.parse('2018-06-01T12:00:00Z'); t += 86400000) {
  const d = new Date(t), w = d.getUTCDay(), p = 1000 + BARS.length;
  if (w && w < 6) BARS.push({ d: d.toISOString().slice(0, 10), o: p, h: p + 1, l: p - 1, c: p + 0.5 });
}
const at = d => BARS.findIndex(b => b.d === d);
// old contract with factor 2 up to 2018-03-08, new one with factor 4 from 2018-03-09
const MK = { GC: { bars: BARS, rolls: [['2015-01-05', null, 'A', 2], ['2018-03-09', 'A', 'B', 4]] } };
const START = '2018-03-01', c0 = BARS[at(START)].c, close = BARS[at('2018-03-08')].c; // close = c0 + 5
async function begin({ practice = true } = {}) {
  const ev = await startSession({ id: 'r', now: new Date('2027-03-01T10:00:00+01:00'), startCapital: 100000, ruleset: 2, data: 'v3', rng: () => 0,
    markets: [{ meta: { sym: 'GC', tick: 0.1, multiplier: 100, marginPct: 1 }, bars: BARS, signals: new Set() }],
    params: { practice, markets: ['GC'], signals: { today: 0, soon: 0, soonDays: 3 }, range: { from: START, to: START } } });
  // market order: fills at the next open = c0 + 0.5; stop 10 below the fill: 1R = 10 / 2 x 100 = 500 $
  ev.push(await placeOrder(ev, await replay(ev), { now: new Date('2027-03-01T10:00:00+01:00'), order: { id: 'a', market: 'GC', side: 'buy', type: 'market', protect: c0 - 9.5, qty: 1, role: 'entry' } }));
  return ev;
}
const go = async (ev, n) => { for (let k = 0; k < n; k++) ev = await step(ev, { markets: MK }); return ev; };
const view = async ev => sessionView(await replay(ev), { markets: MK, events: ev, now: sessionNow(ev) }).legs[0];
const plan = async (ev, on) => [...ev, await planRoll(ev, await replay(ev), { market: 'GC', on, now: sessionNow(ev) })];

describe('Alarm vor dem Kontraktende', () => {
  it('erst mit Position, dann täglich herunter, nach dem Wechsel vorbei', async () => {
    let ev = await begin();
    assert.equal((await view(ev)).rollIn, null, 'noch keine Position');
    const seen = [];
    for (let k = 0; k < 4; k++) { ev = await go(ev, 1); seen.push((await view(ev)).rollIn); }
    assert.deepEqual(seen, [4, 3, 2, 1]);
    ev = await go(await plan(ev, true), 1);
    assert.equal((await view(ev)).rollIn, null); assert.equal((await view(ev)).rollPlanned, false);
  });
});

describe('Am Kontraktende', () => {
  it('nicht entschieden: geschlossen zum letzten Schlusskurs, keine Order bleibt', async () => {
    const ev = await go(await begin(), 5), s = await replay(ev), [t] = trades(ev), f = ev.findLast(e => e.type === 'fill').data;
    assert.deepEqual([f.price, f.reason, f.f], [close, 'Kontraktende', 2]);
    assert.equal(s.legs.GC.position.qty, 0); assert.deepEqual(s.orders, {});
    // + 4.5 points / 2 x 100 = 225 $, less two fees of 2.5 $
    assert.equal(s.cash, 100220); assert.equal(t.open, false); assert.ok(Math.abs(t.r - 220 / 500) < 1e-9); assert.equal(t.violations.length, 0);
  });
  it('gerollt: Trade, 1 R und Schutz-Stop bleiben, zwei Gebühren, jeder Kontrakt mit seinem Faktor', async () => {
    let ev = await go(await plan(await go(await begin(), 2), true), 3), s = await replay(ev);
    assert.equal(s.legs.GC.position.qty, 1); assert.equal(s.orders['a-s'].price, c0 - 9.5);
    assert.equal(s.cash, 100000 + 225 - 2.5 - 5); assert.equal(equity(s), s.cash);
    ev = await go(ev, 2); // new contract: +2 points / 4 x 100 = 50 $
    assert.equal(equity(await replay(ev)), 100000 + 225 + 50 - 7.5);
    ev.push(await placeOrder(ev, await replay(ev), { now: sessionNow(ev), order: { id: 'x', market: 'GC', side: 'sell', type: 'market', qty: 1, role: 'exit' } }));
    ev = await go(ev, 1);
    const [t, more] = trades(ev), end = await replay(ev);
    assert.equal(more, undefined); assert.equal(t.rolls, 1); assert.equal(t.risk, 500);
    assert.ok(Math.abs(t.pnl - t.fees - (end.cash - 100000)) < 1e-6); assert.ok(Math.abs(t.r - (end.cash - 100000) / 500) < 1e-9);
    assert.ok((await verifyChain(ev)).ok);
    assert.deepEqual(await replay(ev, { useCheckpoints: false }).then(x => x.cash), end.cash);
  });
  it('zurückgenommen zählt als nicht entschieden; andere Ausstiege enden trotz Rollen', async () => {
    let ev = await go(await begin(), 1);
    ev = await go(await plan(await plan(ev, true), false), 4);
    assert.equal((await replay(ev)).legs.GC.position.qty, 0);
    ev = await go(await begin(), 1);
    ev.push(await placeOrder(ev, await replay(ev), { now: sessionNow(ev), order: { id: 'z', market: 'GC', side: 'sell', type: 'limit', price: 9999, qty: 1, role: 'exit', validity: { days: null } } }));
    ev = await go(await plan(ev, true), 4);
    assert.deepEqual(Object.keys((await replay(ev)).orders), ['a-s']);
  });
  it('vorher ausgestiegen: die Entscheidung verfällt mit der Position', async () => {
    let ev = await plan(await go(await begin(), 1), true);
    ev.push(await placeOrder(ev, await replay(ev), { now: sessionNow(ev), order: { id: 'x', market: 'GC', side: 'sell', type: 'market', qty: 1, role: 'exit' } }));
    ev = await go(ev, 1);
    assert.equal((await view(ev)).rollPlanned, false);
  });
  it('ohne Position kein Rollen; im Echtzeit-Konto gilt die Sperrzeit', async () => {
    const ev = await begin();
    await assert.rejects(planRoll(ev, await replay(ev), { market: 'GC', on: true, now: sessionNow(ev) }), /Keine Position/);
    const real = await begin({ practice: false });
    await assert.rejects(planRoll(real, await replay(real), { market: 'GC', on: true, now: new Date('2027-03-01T16:00:00+01:00') }), /gesperrt/);
  });
});
