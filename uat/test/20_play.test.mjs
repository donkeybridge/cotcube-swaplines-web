// 20. Playing a trade through from the chart: strategies = entry + stop + target, same candle loop as the UAT.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createPlay, cleanStrat, STRATS } from '../core/play.mjs';
import { rulesFor } from '../core/rules.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} statt ${b}`);
const market = { sym: 'GC', tick: 0.1, multiplier: 100 };
// 60 weekdays from 2018-02-01 at 1000, range ±2; then the closes of `path`, each candle ±2 around its close
function data(path, { rollAt = null } = {}) {
  const bars = []; let t = Date.parse('2018-02-01T12:00:00Z');
  const push = c => { while ([0, 6].includes(new Date(t).getUTCDay())) t += 864e5; bars.push({ d: new Date(t).toISOString().slice(0, 10), o: c, h: c + 2, l: c - 2, c }); t += 864e5; };
  for (let k = 0; k < 60; k++) push(1000);
  path.forEach(push);
  const rolls = [['2018-02-01', null, 'A', 1], ...(rollAt == null ? [] : [[bars[60 + rollAt].d, 'A', 'B', 1]])];
  return { market, bars, rolls, day: 59 };
}
const strat = x => ({ name: 't', entry: { id: 'markt' }, stop: { id: 'atr', x: 1 }, target: 0, ...x });
const play = async (d, x, side = 'long') => { const r = createPlay({ ...d, side, strat: strat(x) }); await r.begin(); return r; };
const go = async (r, n = 500) => { while (n-- && await r.step()); return r; };
const up = Array.from({ length: 30 }, (_, k) => 1001 + k * 3);

describe('Durchspielen', () => {
  it('Markt, fester Stop, Ziel 2 R: Ergebnis in R mit Gebühren', async () => {
    const r = await go(await play(data(up), { target: 2 }));
    // ATR 4: stop 996, entry at the next open 1001 → 1 R = 5 points = 500 $; target 1011, two fees of 2.5 $
    assert.deepEqual([r.entry.price, r.entry.stop, r.exit.price, r.exit.why], [1001, 996, 1011, 'Ziel']); near(r.r(), 2 - 5 / 500);
  });
  it('short spiegelbildlich', async () => {
    const r = await go(await play(data(up.map(c => 2000 - c)), { target: 2 }, 'short'));
    assert.equal(r.exit.why, 'Ziel'); near(r.r(), 1.99);
  });
  it('Stop: −1 R und Gebühren, Kerze bei Stop und Ziel zugleich zählt als Stop', async () => {
    const r = await go(await play(data([1001, 1000, 990, 980]), {})); assert.equal(r.exit.why, 'Stop'); assert.ok(r.r() <= -1);
    const d = data([1001, 1005]); Object.assign(d.bars[61], { o: 1003, h: 1030, l: 980 });
    assert.equal((await go(await play(d, { target: 2 }))).exit.why, 'Stop');
  });
  it('nachgezogen wird nur in Richtung Kurs', async () => {
    const wave = [1001, 1010, 1020, 1018, 1019, 1030, 1027, 1026, 1008];
    for (const id of ['zug', 'stab']) {
      const r = await go(await play(data(wave), { stop: { id } })), px = r.stops.map(x => x[1]);
      assert.ok(px.length > 3 && px.every((p, k) => !k || p >= px[k - 1]), id); assert.equal(r.exit.why, 'Stop'); assert.ok(r.exit.price > r.entry.price, id);
    }
  });
  it('1-2-3: Stop hinter Punkt 3 und fest; ohne 1-2-3 kein Einstieg; short gespiegelt', async () => {
    const zig = [990, 980, 970, 980, 990, 1000, 1010, 1000, 990, 985, 990, 995], run = async (path, side) => {
      const r = createPlay({ ...data([...path, ...Array.from({ length: 20 }, (_, k) => path.at(-1) + (side === 'long' ? 4 : -4) * (k + 1))]), day: 59 + path.length, side, strat: strat({ stop: { id: '123' } }) });
      await r.begin(); return go(r); };
    const r = await run(zig, 'long'); near(r.entry.stop, 983 - 0.1); assert.equal(new Set(r.stops.map(x => x[1])).size, 1);
    near((await run(zig.map(c => 2000 - c), 'short')).entry.stop, 1017.1);
    assert.equal((await play(data(up), { stop: { id: '123' } })).note, 'kein 1-2-3');
  });
  it('fester Stop bleibt stehen', async () => { const r = await go(await play(data(up), { stop: { id: 'kerzen' } })); assert.equal(new Set(r.stops.map(x => x[1])).size, 1); assert.equal(r.status, 'Daten zu Ende'); });
  it('Ausbruch: wartet, füllt am Preis; nicht erreicht läuft ab', async () => {
    const r = await go(await play(data([1000, 1000, 1010, 1012]), { entry: { id: 'ausbruch' } })); near(r.entry.price, 1010); assert.equal(r.entry.day, 62); // gap: filled at the open
    const q = await go(await play(data(Array(20).fill(1000)), { entry: { id: 'ausbruch' }, days: 5 })); assert.equal(q.status, 'kein Einstieg'); assert.match(q.note, /5 Kerzen/); assert.equal(q.r(), null);
  });
  it('Linie: Order folgt der fallenden Linie; Stop an der steigenden Linie; ohne Linie kein Einstieg', async () => {
    const line = { s: 'u', d: 'f', p: 1010, m: -1, e: 59, log: false }, below = { s: 'l', d: 'r', p: 990, m: 2, e: 59, log: false };
    const d = { ...data([1000, 1000, 1000, 1004, 1006, 1008, 1010]), linesAt: () => ({ up: line, down: below }) };
    const r = createPlay({ ...d, side: 'long', strat: strat({ entry: { id: 'linie', ticks: 1 }, stop: { id: 'linie', x: 0.25 } }) }); await r.begin();
    near(r.order().price, 1009.1); await r.step(); near(r.order().price, 1008.1);
    await go(r, 4); assert.ok(r.entry); near(r.stops.at(-1)[1], 990 + 2 * (r.day() + 1 - 59) - 0.25 * r.atr());
    assert.match((await play(data(up), { entry: { id: 'linie' } })).note, /keine fallende Linie/);
  });
  it('wandert die Order mit der Linie, geht ihr Stop mit; R zählt ab dem neuen Stop', async () => {
    const down = { s: 'l', d: 'r', p: 980, m: 2, e: 59, log: false }, d = { ...data([1000, 1000, 1000, 1000, 1000, 1000, 995, 990, 985, 980]), linesAt: () => ({ down }) };
    const r = createPlay({ ...d, side: 'long', strat: strat({ entry: { id: 'anlinie', ticks: 1 }, stop: { id: 'linie', x: 0.5 } }) }); await r.begin();
    near(r.order().price - r.order().protect, 0.1 + 2); await go(r, 4); near(r.order().price, 990.1); near(r.order().protect, 988);
    await go(r); near(r.entry.price - r.entry.stop, 2.1); near(r.stops[0][1], r.entry.stop); assert.ok(r.r() < 0 && r.r() > -4);
  });
  it('Limit vor der Linie: hält sich an die erste Linie, nie schlechter als der Schluss, short gespiegelt', async () => {
    const up1 = { s: 'u', d: 'f', p: 1003, m: -0.5, e: 59, log: false }, other = { ...up1, p: 1100 }, d = { ...data([1001, 1001, 1001, 996, 990]), linesAt: k => ({ up: k === 59 ? up1 : other }) };
    const r = createPlay({ ...d, side: 'long', strat: strat({ entry: { id: 'vorlinie', x: 1 }, stop: { id: 'atr', x: 2 } }) }); await r.begin();
    near(r.order().price, 1003 - 0.5 - 4); await r.step(); near(r.order().price, 1003 - 1 - r.atr()); assert.ok(r.order().price - r.order().protect > 7);
    const near0 = createPlay({ ...d, side: 'long', strat: strat({ entry: { id: 'vorlinie', x: 0 } }) }); await near0.begin(); near(near0.order().price, 1000);
    const s = createPlay({ ...d, linesAt: () => ({ down: { s: 'l', d: 'r', p: 997, m: 0.5, e: 59, log: false } }), side: 'short', strat: strat({ entry: { id: 'vorlinie', x: 1 } }) }); await s.begin(); near(s.order().price, 997.5 + 4);
    assert.match((await play(data(up), { entry: { id: 'vorlinie' } })).note, /keine fallende Linie/);
  });
  it('Kontraktende: gesperrt in den letzten 3 Kerzen; gerollt wird mit Stop und Ziel, auf Wunsch nicht', async () => {
    assert.match((await play(data(up, { rollAt: 3 }), {})).note, /Kontrakt/);
    const r = await go(await play(data(up, { rollAt: 6 }), { target: 8 })); assert.equal(r.exit.why, 'Ziel'); near(r.exit.price, 1041); assert.ok(r.events.some(e => e.type === 'position.roll'));
    assert.notEqual((await go(await play(data(up, { rollAt: 6 }), { roll: false }))).exit.day, r.exit.day);
  });
  it('von Hand: Stop setzen, schließen', async () => {
    const r = await play(data(up), { stop: { id: 'zug' } }); await assert.rejects(r.setStop(990), /keine Position/); await go(r, 3);
    await assert.rejects(r.setStop(2000), /unter/); await r.setStop(1003); await go(r, 3); assert.equal(r.stop(), 1003);
    await r.close(); await r.step(); assert.equal(r.exit.why, 'von Hand');
  });
  it('kein Blick nach vorn: die Zukunft ändert nichts am Bisherigen', async () => {
    for (const st of STRATS) {
      const a = data(up), b = data([...up.slice(0, 5), ...Array(25).fill(500)]);
      const [x, y] = await Promise.all([a, b].map(async d => { const r = createPlay({ ...d, side: 'long', strat: st }); await r.begin(); await go(r, 5); return r; }));
      assert.deepEqual([x.stops, x.entry, x.status], [y.stops, y.entry, y.status], st.name);
    }
  });
  it('gespeicherte Strategien werden bereinigt', () => {
    assert.equal(cleanStrat({ entry: { id: 'ruecksetzer' } }).days, 20); assert.equal(cleanStrat({ entry: { id: 'ruecksetzer' }, days: 7 }).days, 7); assert.equal(STRATS.length, 6);
    const s = cleanStrat({ entry: { id: 'gibtsnicht' }, stop: { id: 'atr', x: -5 }, target: 'x', days: 0 });
    assert.equal(s.entry.id, 'linie'); assert.equal(s.stop.x, 0.1); assert.equal(s.target, 0); assert.equal(s.days, 10); assert.equal(cleanStrat(null).stop.id, 'stab');
    assert.equal(rulesFor('entry').length, 6); assert.equal(rulesFor('stop').length, 1);
  });
});
