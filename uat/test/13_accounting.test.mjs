// 13. Accounting in R after Van Tharp (phase 7, decided 2026-12-29): entry orders need a protective stop; the stop is
// placed automatically when the entry fills; if the entry's candle also reaches the stop, the stop counts as hit;
// 1 R = (fill price − stop) in nominal $ and stays fixed; moving the stop further away or deleting it is logged as a
// rule break; position size from 1 % of the cash; a trade runs flat to flat per market (adding grows 1 R);
// statistics only over closed trades: expectancy, SQN (n capped at 100), hit rate, average win / loss, max drawdown.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validate, processBar } from '../core/orders.mjs';
import { append } from '../core/log.mjs';
import { replay, equity } from '../core/state.mjs';
import { riskSize, trades, stats } from '../core/trades.mjs';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const LEG = { market: 'GC', asOf: { i: 10, d: '2015-01-02' }, multiplier: 100, tick: 0.1, marginPct: 6 };

// a chain by hand: session.start, then [type, data] pairs
async function chain(steps, { startCapital = 50000, legs = [LEG], ruleset = 2 } = {}) {
  const ev = [];
  const add = async (type, data) => ev.push(await append(ev, { session: 't', ts: `2027-01-0${Math.min(9, 1 + ev.length % 9)}T10:00:00Z`, type, data }));
  await add('session.start', { startCapital, ruleset, data: 'v3', params: {}, holidays: ['DE'], legs });
  for (const [type, data] of steps) await add(type, data);
  return ev;
}
const place = (id, o) => ['order.place', { id, market: 'GC', qty: 1, validity: { days: 10 }, expires: 20, placedDay: 10, ...o }];
const fill = (orderId, side, price, o = {}) => ['fill', { market: 'GC', orderId, side, qty: 1, price, fee: 0, ...o }];

describe('Stop-Pflicht beim Einstieg', () => {
  const state = { legs: { GC: { day: 10, tick: 0.1 } }, orders: {}, stash: {}, params: {} };
  const entry = { market: 'GC', side: 'buy', type: 'stop', qty: 1, price: 2000, role: 'entry' };
  it('Einstieg ohne Schutz-Stop wird abgelehnt', () => {
    assert.throws(() => validate(entry, state), /Schutz-Stop/);
  });
  it('Schutz-Stop muss auf der Verlustseite liegen', () => {
    assert.doesNotThrow(() => validate({ ...entry, protect: 1990 }, state));
    assert.throws(() => validate({ ...entry, protect: 2010 }, state), /unter/);
    assert.throws(() => validate({ ...entry, side: 'sell', protect: 1990 }, state), /über/);
  });
  it('Ausstiege brauchen keinen; ausgeschaltet per Regel requireStop: false', () => {
    assert.doesNotThrow(() => validate({ ...entry, role: 'exit', side: 'sell' }, state));
    assert.doesNotThrow(() => validate(entry, { ...state, params: { requireStop: false } }));
  });
});

describe('Schutz-Stop wird mit dem Einstieg gesetzt', () => {
  const st = o => ({ legs: { GC: { day: 10, tick: 0.1 } }, stash: {}, orders: { e: { id: 'e', market: 'GC', side: 'buy', type: 'stop', price: 2000, qty: 2, role: 'entry', protect: 1990, ...o } } });
  it('Füllung, dann der Stop als Ausstieg bis Kontraktende', () => {
    const out = processBar(st(), 'GC', { o: 1995, h: 2010, l: 1994, c: 2008, f: 1 });
    assert.deepEqual(out.map(x => x.type), ['fill', 'order.place']);
    assert.equal(out[0].data.f, 1);
    assert.deepEqual(out[1].data, { id: 'e-s', market: 'GC', side: 'sell', type: 'stop', price: 1990, qty: 2, role: 'exit',
      parent: 'e', auto: true, validity: { days: null }, placedDay: 10, expires: null });
  });
  it('erreicht dieselbe Kerze den Stop, gilt er als getroffen (vorsichtige Annahme)', () => {
    const out = processBar(st(), 'GC', { o: 1995, h: 2010, l: 1985, c: 1992, f: 1 });
    assert.deepEqual(out.map(x => [x.type, x.data.orderId ?? x.data.id]), [['fill', 'e'], ['order.place', 'e-s'], ['fill', 'e-s']]);
    assert.equal(out[2].data.price, 1990);
    assert.equal(out[2].data.reason, 'gleiche Kerze');
  });
  it('Einstieg schon jenseits des Stops (Lücke beim Limit): Stop sofort zum Einstiegskurs', () => {
    const out = processBar(st({ type: 'limit', price: 1995 }), 'GC', { o: 1985, h: 1988, l: 1980, c: 1986, f: 1 });
    assert.equal(out[0].data.price, 1985);
    assert.equal(out[2].data.price, 1985);
  });
});

describe('Kontostand in echten Dollar', () => {
  it('Gewinn = Kursdifferenz / Bereinigungsfaktor × Multiplikator', async () => {
    const s = await replay(await chain([fill('a', 'buy', 2000, { f: 2 }), fill('b', 'sell', 2020, { f: 2 })]));
    assert.equal(s.cash, 50000 + 20 / 2 * 100);
  });
  it('offener Gewinn (Equity) ebenso durch den Faktor', async () => {
    const s = await replay(await chain([['day.settle', { market: 'GC', i: 11, bar: { o: 1, h: 1, l: 1, c: 2040, f: 2 } }], fill('a', 'buy', 2000, { f: 2 })]));
    assert.equal(equity(s), 50000 + 40 / 2 * 100);
  });
  it('Regelwerk 1 (alte Protokolle) rechnet weiter in bereinigten Punkten', async () => {
    const ev = await chain([fill('a', 'buy', 2000, { f: 2 }), fill('b', 'sell', 2020, { f: 2 })], { ruleset: 1 });
    assert.equal((await replay(ev)).cash, 50000 + 20 * 100);
    assert.equal(trades(ev)[0].pnl, 2000);
  });
  it('ohne Faktor in der Füllung gilt der Faktor der letzten Kerze, sonst 1', async () => {
    const s = await replay(await chain([['day.settle', { market: 'GC', i: 11, bar: { o: 1, h: 1, l: 1, c: 1, f: 4 } }], fill('a', 'buy', 2000), fill('b', 'sell', 2020)]));
    assert.equal(s.cash, 50000 + 20 / 4 * 100);
  });
});

describe('Positionsgröße aus 1 % des Kontos', () => {
  it('Kontrakte = Budget / Risiko je Kontrakt, abgerundet auf 0,01', () => {
    // 50 000 $ × 1 % = 500 $; Risiko je Kontrakt 13 Punkte × 100 $ = 1 300 $ → 0,38
    const r = riskSize({ cash: 50000, entry: 2003, stop: 1990, multiplier: 100 });
    assert.equal(r.budget, 500);
    assert.equal(r.perContract, 1300);
    assert.equal(r.qty, 0.38);
  });
  it('bereinigte Kurse: Risiko in echten Dollar (durch den Faktor)', () => {
    assert.equal(riskSize({ cash: 50000, entry: 2003, stop: 1990, multiplier: 100, factor: 2 }).qty, 0.76);
  });
  it('anderer Prozentsatz, ungültiger Stop', () => {
    assert.equal(riskSize({ cash: 50000, pct: 2, entry: 2003, stop: 1990, multiplier: 100 }).qty, 0.76);
    assert.equal(riskSize({ cash: 50000, entry: 2003, stop: 2003, multiplier: 100 }).qty, 0);
  });
});

describe('Trades in R', () => {
  // Beispiel aus dem Gespräch: Stop-Buy 2000, gefüllt 2003 (Lücke), Stop 1990 → 1 R = 13 Punkte
  const opening = [place('e', { side: 'buy', type: 'stop', price: 2000, role: 'entry', protect: 1990 }), fill('e', 'buy', 2003),
    place('e-s', { side: 'sell', type: 'stop', price: 1990, role: 'exit', parent: 'e', auto: true, expires: null })];
  it('1 R zum tatsächlichen Füllkurs, Nachziehen ändert R nicht: Ausstieg 2020 = +1,3 R', async () => {
    const [t] = trades(await chain([...opening, ['order.modify', { id: 'e-s', price: 2020 }], fill('e-s', 'sell', 2020)]));
    assert.equal(t.open, false);
    assert.equal(t.side, 'long');
    assert.equal(t.risk, 1300);
    assert.equal(t.pnl, 1700);
    assert.ok(near(t.r, 17 / 13));
    assert.deepEqual(t.violations, []);
  });
  it('Stop weiter weg = Regelverstoß, Verlust zählt voll: 1980 = −1,8 R', async () => {
    const [t] = trades(await chain([...opening, ['order.modify', { id: 'e-s', price: 1980 }], fill('e-s', 'sell', 1980)]));
    assert.ok(near(t.r, -23 / 13));
    assert.deepEqual(t.violations.map(v => v.kind), ['Stop weiter weg']);
  });
  it('Stop gelöscht bei offener Position = Regelverstoß', async () => {
    const [t] = trades(await chain([...opening, ['order.cancel', { id: 'e-s', reason: 'vom Nutzer' }]]));
    assert.equal(t.open, true);
    assert.deepEqual(t.violations.map(v => v.kind), ['Stop gelöscht']);
  });
  it('Gebühren gehen ins Ergebnis und damit in R', async () => {
    const [t] = trades(await chain([...opening.slice(0, 1), fill('e', 'buy', 2003, { fee: 2.5 }), opening[2], fill('e-s', 'sell', 2016, { fee: 2.5 })]));
    assert.equal(t.fees, 5);
    assert.ok(near(t.r, (1300 - 5) / 1300));
  });
  it('flach bis flach: Nachkauf gehört zum Trade, 1 R wächst mit', async () => {
    const [t, u] = trades(await chain([...opening,
      place('n', { side: 'buy', type: 'stop', price: 2010, role: 'entry', protect: 2000 }), fill('n', 'buy', 2010),
      fill('e-s', 'sell', 2030), fill(null, 'sell', 2030, { reason: 'margin' })]));
    assert.equal(u, undefined, 'ein Trade');
    assert.equal(t.risk, 1300 + 1000);
    assert.equal(t.pnl, 2700 + 2000);
    assert.equal(t.entries.length, 2);
  });
  it('Füllung ohne Schutz-Stop (alte Sitzungen, Market ohne Rolle): R unbekannt, $ trotzdem', async () => {
    const [t] = trades(await chain([fill('x', 'buy', 2000), fill('y', 'sell', 2010)]));
    assert.equal(t.r, null);
    assert.equal(t.pnl, 1000);
  });
  it('Faktor: Risiko und Ergebnis in echten Dollar', async () => {
    const [t] = trades(await chain([opening[0], fill('e', 'buy', 2003, { f: 2 }), opening[2], fill('e-s', 'sell', 2016, { f: 2 })]));
    assert.equal(t.risk, 650);
    assert.equal(t.pnl, 650);
    assert.ok(near(t.r, 1));
  });
  it('Seitenwechsel mit einer Füllung: alter Trade endet, neuer beginnt ohne bekanntes R', async () => {
    const ts = trades(await chain([...opening, fill('z', 'sell', 2010, { qty: 3 })]));
    assert.equal(ts.length, 2);
    assert.equal(ts[0].open, false);
    assert.deepEqual([ts[1].side, ts[1].open, ts[1].r], ['short', true, null]);
  });
});

describe('Kennzahlen', () => {
  // die zehn Trades aus dem Gespräch
  const R = [-1, -1, 3, -1, -0.5, 2, -1, 5, -1, 0.5];
  const st = stats(R.map(r => ({ open: false, r })));
  it('Summe, Trefferquote, Durchschnitt Gewinn / Verlust, Erwartungswert', () => {
    assert.equal(st.n, 10);
    assert.ok(near(st.sumR, 5));
    assert.ok(near(st.winRate, 0.4));
    assert.ok(near(st.avgWin, 10.5 / 4));
    assert.ok(near(st.avgLoss, -5.5 / 6));
    assert.ok(near(st.expectancy, 0.5));
  });
  it('SQN = Erwartungswert / Standardabweichung × √n', () => {
    assert.ok(near(st.sd, Math.sqrt(41 / 9)));
    assert.ok(near(st.sqn, 0.5 / Math.sqrt(41 / 9) * Math.sqrt(10)));
  });
  it('größter Drawdown in R vom letzten Hoch (Start bei 0)', () => {
    assert.ok(near(st.maxDD, 2));
  });
  it('n in der SQN höchstens 100; offene und Trades ohne R zählen nicht', () => {
    const many = stats(Array.from({ length: 400 }, (_, k) => ({ open: false, r: k % 2 ? 2 : -1 })));
    assert.ok(near(many.sqn, many.expectancy / many.sd * 10));
    const mixed = stats([{ open: true, r: null }, { open: false, r: null }, { open: false, r: 1 }, { open: false, r: -1 }]);
    assert.deepEqual([mixed.n, mixed.unknownR, mixed.openTrades], [2, 1, 1]);
  });
  it('weniger als zwei Trades: keine SQN', () => {
    assert.equal(stats([{ open: false, r: 1 }]).sqn, null);
  });
});

describe('Faktor für die Größenrechnung', () => {
  it('die Sitzungsansicht nennt je Markt den Bereinigungsfaktor des heutigen Balkens', async () => {
    const { sessionView } = await import('../core/session.mjs');
    const bars = Array.from({ length: 30 }, (_, k) => ({ d: `2018-01-${String(k + 1).padStart(2, '0')}`, o: 100, h: 101, l: 99, c: 100 }));
    const markets = { GC: { bars, rolls: [['2018-01-01', null, 'GCG18', 2], ['2018-01-20', 'GCG18', 'GCJ18', 1]] } };
    const ev = await chain([], { legs: [{ ...LEG, asOf: { i: 5, d: '2018-01-06' } }] });
    const v = sessionView(await replay(ev), { markets, events: ev, now: new Date('2027-01-05T10:00:00Z') });
    assert.equal(v.legs[0].factor, 2);
  });
});
