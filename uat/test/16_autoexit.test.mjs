// 16. Automatic exit bar by bar: stop one tick behind the last bar that is not an inside bar, only towards the price;
// switched on by the player, or forced in the last 3 candles of a contract without the decision to roll.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startSession, step, sessionNow, sessionView } from '../core/session.mjs';
import { placeOrder, planRoll, setAutoExit, trailStop } from '../core/orders.mjs';
import { verifyChain } from '../core/log.mjs';
import { replay } from '../core/state.mjs';
import { trades } from '../core/trades.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} statt ${b}`);
const bar = (o, h, l, c) => ({ o, h, l, c });
describe('Stab für Stab', () => {
  const B = [bar(10, 12, 8, 11), bar(11, 14, 10, 13), bar(13, 13.5, 11, 12), bar(12, 13.8, 10.5, 13), bar(13, 16, 12, 15), bar(15, 17, 11, 12)];
  it('Tief / Hoch der letzten Kerze ± 1 Tick', () => { near(trailStop(B, 1, 'long', 0.5), 9.5); near(trailStop(B, 1, 'short', 0.5), 14.5); });
  it('Innenstäbe zählen nicht: der Außenstab davor bleibt maßgeblich', () => { near(trailStop(B, 2, 'long', 0), 10); near(trailStop(B, 3, 'long', 0), 10); near(trailStop(B, 3, 'short', 0), 14); });
  it('Ausbruch aus den Innenstäben und Außenstab setzen neu', () => { near(trailStop(B, 4, 'long', 0), 12); near(trailStop(B, 5, 'long', 0), 11); });
});

// rising 1 point a day (range ±2); `edit` changes single days
function market(edit = {}) {
  const bars = [];
  for (let t = Date.parse('2015-01-05T12:00:00Z'); t < Date.parse('2018-06-01T12:00:00Z'); t += 86400000) {
    const d = new Date(t), w = d.getUTCDay(), p = 1000 + bars.length, ymd = d.toISOString().slice(0, 10);
    if (w && w < 6) bars.push({ d: ymd, o: p, h: p + 2, l: p - 2, c: p + 0.5, ...edit[ymd]?.(p) });
  }
  return { GC: { bars, rolls: [['2015-01-05', null, 'A', 1], ['2018-03-09', 'A', 'B', 1]] } };
}
const at = (mk, d) => mk.GC.bars.findIndex(b => b.d === d);
async function begin(mk, { from = '2018-03-01', side = 'buy' } = {}) {
  const ev = await startSession({ id: 'x', now: new Date('2027-03-01T10:00:00+01:00'), startCapital: 100000, ruleset: 2, data: 'v3', rng: () => 0,
    markets: [{ meta: { sym: 'GC', tick: 0.1, multiplier: 100, marginPct: 1 }, bars: mk.GC.bars, signals: new Set() }],
    params: { practice: true, markets: ['GC'], signals: { today: 0, soon: 0, soonDays: 3 }, range: { from, to: from } } });
  const c = mk.GC.bars[at(mk, from)].c;
  ev.push(await placeOrder(ev, await replay(ev), { now: sessionNow(ev), order: { id: 'a', market: 'GC', side, type: 'market', protect: side === 'buy' ? c - 50 : c + 50, qty: 1, role: 'entry' } }));
  return { ev: await step(ev, { markets: mk }), c };
}
const go = async (ev, mk, n) => { for (let k = 0; k < n; k++) ev = await step(ev, { markets: mk }); return ev; };
const stop = async ev => (await replay(ev)).orders['a-s']?.price;
const low = (mk, d) => mk.GC.bars[at(mk, d)].l;

describe('Auto-Ausstieg von Hand eingeschaltet', () => {
  it('wirkt sofort, folgt jeder Kerze, kein Regelverstoß, 1 R bleibt', async () => {
    const mk = market({ '2018-02-08': p => ({ o: p - 6, l: p - 8, c: p - 7 }) });
    let { ev } = await begin(mk, { from: '2018-02-01' });
    ev = [...ev, ...await setAutoExit(ev, await replay(ev), { market: 'GC', on: true, ...mk.GC, now: sessionNow(ev) })];
    near(await stop(ev), low(mk, '2018-02-02') - 0.1);
    ev = await go(ev, mk, 1); near(await stop(ev), low(mk, '2018-02-05') - 0.1);
    ev = await go(ev, mk, 3); // 08.02. gaps down below the stop: filled at the open
    const [t] = trades(ev), f = ev.findLast(e => e.type === 'fill').data;
    assert.equal(f.price, mk.GC.bars[at(mk, '2018-02-08')].o); assert.equal(t.open, false); assert.deepEqual(t.violations, []); assert.equal(t.risk, 5050);
    assert.deepEqual((await replay(ev)).autoExit, {}); assert.ok((await verifyChain(ev)).ok);
  });
  it('ausgeschaltet bleibt der Stop stehen; short spiegelbildlich', async () => {
    const mk = market();
    let { ev } = await begin(mk, { from: '2018-02-01', side: 'sell' });
    ev = [...ev, ...await setAutoExit(ev, await replay(ev), { market: 'GC', on: true, ...mk.GC, now: sessionNow(ev) })];
    const s = await stop(ev); near(s, mk.GC.bars[at(mk, '2018-02-02')].h + 0.1);
    ev = [...ev, ...await setAutoExit(ev, await replay(ev), { market: 'GC', on: false, ...mk.GC, now: sessionNow(ev) })];
    assert.equal(await stop(ev), s);
  });
});

describe('Letzte 3 Tage des Kontrakts (letzte Kerze 08.03.)', () => {
  it('vorher unverändert, ab 3 Resttagen Stab für Stab, sonst letzter Schlusskurs', async () => {
    const mk = market(); let { ev, c } = await begin(mk); // 02.03.: 4 left
    assert.equal(await stop(ev), c - 50);
    ev = await go(ev, mk, 1); near(await stop(ev), low(mk, '2018-03-05') - 0.1);
    assert.equal(sessionView(await replay(ev), { markets: mk, events: ev, now: sessionNow(ev) }).legs[0].autoExit, 'contract');
    ev = await go(ev, mk, 3); assert.equal(ev.findLast(e => e.type === 'fill').data.reason, 'Kontraktende');
  });
  it('dreht der Kurs vorher, wird am Stop geschlossen und nicht gewartet', async () => {
    const mk = market({ '2018-03-07': p => ({ l: p - 9, c: p - 8 }) }); let { ev } = await begin(mk);
    ev = await go(ev, mk, 3);
    near(ev.findLast(e => e.type === 'fill').data.price, low(mk, '2018-03-06') - 0.1);
    assert.equal((await replay(ev)).legs.GC.position.qty, 0);
  });
  it('Rollen in den letzten Tagen: Stop zurück an den alten Platz, kein Nachziehen mehr', async () => {
    const mk = market(); let { ev, c } = await begin(mk); ev = await go(ev, mk, 2);
    ev.push(await planRoll(ev, await replay(ev), { market: 'GC', on: true, now: sessionNow(ev) }));
    assert.equal(await stop(ev), c - 50);
    ev = await go(ev, mk, 5); assert.equal(await stop(ev), c - 50); assert.equal((await replay(ev)).legs.GC.position.qty, 1);
    assert.equal(trades(ev)[0].rolls, 1);
  });
  it('mit eingeschaltetem Auto-Ausstieg bleibt der Stop auch beim Rollen eng', async () => {
    const mk = market(); let { ev } = await begin(mk);
    ev = [...ev, ...await setAutoExit(ev, await replay(ev), { market: 'GC', on: true, ...mk.GC, now: sessionNow(ev) })];
    ev = await go(ev, mk, 1); const s = await stop(ev);
    ev.push(await planRoll(ev, await replay(ev), { market: 'GC', on: true, now: sessionNow(ev) }));
    assert.equal(await stop(ev), s);
  });
});
