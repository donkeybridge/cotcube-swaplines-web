// 19. No entry in the last 3 candles of a contract (user, 2026-12-29): where the automatic exit runs, nothing new starts.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startSession, step, sessionNow, sessionView } from '../core/session.mjs';
import { placeOrder, planRoll, lastCandles } from '../core/orders.mjs';
import { replay } from '../core/state.mjs';

const BARS = [];
for (let t = Date.parse('2015-01-05T12:00:00Z'); t < Date.parse('2018-06-01T12:00:00Z'); t += 86400000) {
  const d = new Date(t), w = d.getUTCDay(), p = 1000 + BARS.length;
  if (w && w < 6) BARS.push({ d: d.toISOString().slice(0, 10), o: p, h: p + 1, l: p - 1, c: p + 0.5 });
}
// the old contract's last candle is Thu 2018-03-08, so its last three are 06., 07. and 08.03.
const MK = { GC: { bars: BARS, rolls: [['2015-01-05', null, 'A', 1], ['2018-03-09', 'A', 'B', 1]] } };
const at = d => BARS.findIndex(b => b.d === d);
async function begin(from, order) {
  const ev = await startSession({ id: 'g', now: new Date('2027-03-01T10:00:00+01:00'), startCapital: 100000, ruleset: 2, data: 'v3', rng: () => 0,
    markets: [{ meta: { sym: 'GC', tick: 0.1, multiplier: 100, marginPct: 1 }, bars: BARS, signals: new Set() }],
    params: { practice: true, markets: ['GC'], signals: { today: 0, soon: 0, soonDays: 3 }, range: { from, to: from } } });
  return order ? put(ev, order) : ev;
}
const put = async (ev, order) => [...ev, await placeOrder(ev, await replay(ev), { now: sessionNow(ev), ...MK.GC, order: { id: 'a', market: 'GC', side: 'buy', type: 'market', qty: 1, role: 'entry', protect: 500, ...order } })];
const go = async (ev, n) => { for (let k = 0; k < n; k++) ev = await step(ev, { markets: MK }); return ev; };
const leg = async ev => sessionView(await replay(ev), { markets: MK, events: ev, now: sessionNow(ev) }).legs[0];

describe('Kein Einstieg in den letzten 3 Kerzen', () => {
  it('Grenze: am Abend des 02.03. noch erlaubt, ab dem 05.03. nicht, am letzten Abend wieder', async () => {
    assert.deepEqual(['2018-03-02', '2018-03-05', '2018-03-06', '2018-03-07', '2018-03-08'].map(d => lastCandles(BARS, MK.GC.rolls, at(d))), [false, true, true, true, false]);
    await begin('2018-03-02', {});
    for (const d of ['2018-03-05', '2018-03-07']) { await assert.rejects(begin(d, {}), /Kein Einstieg/); assert.equal((await leg(await begin(d))).entryClosed, true); }
    const ev = await go(await begin('2018-03-08', {}), 1);
    assert.equal((await leg(ev)).position.qty, 1, 'neuer Kontrakt');
  });
  it('wartende Einstiegsorder läuft am Abend davor aus und füllt nie mehr', async () => {
    let ev = await begin('2018-03-01', { type: 'stop', price: BARS[at('2018-03-07')].h, validity: { days: null } });
    ev = await go(ev, 1); assert.equal(Object.keys((await replay(ev)).orders).length, 1);
    ev = await go(ev, 1);
    assert.equal(ev.findLast(e => e.type === 'order.autocancel').data.reason, 'Kontrakt läuft aus');
    ev = await go(ev, 4); assert.equal(ev.filter(e => e.type === 'fill').length, 0);
  });
  it('Ausstieg bleibt möglich, Nachkaufen auch bei geplantem Rollen nicht', async () => {
    let ev = await go(await begin('2018-03-01', {}), 2);
    ev = [...ev, await planRoll(ev, await replay(ev), { market: 'GC', on: true, now: sessionNow(ev) })];
    await assert.rejects(put(ev, { id: 'b' }), /Kein Einstieg/);
    ev = await go(await put(ev, { id: 'c', side: 'sell', role: 'exit', protect: undefined }), 1);
    assert.equal((await leg(ev)).position.qty, 0);
  });
  it('letzter Kontrakt der Daten: nichts folgt, keine Sperre', () => assert.equal(lastCandles(BARS, MK.GC.rolls, BARS.length - 2), false));
});
