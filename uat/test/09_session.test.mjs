// 9. Sessions = accounts: several markets (one per group, parameters pinned per session), each with its own hidden
// start day mapped to today; at least one market has a signal today and another one within the next days; one new
// candle per market and real trading day at 22:30; shared capital with margin and margin call.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { rollovers, settledDays, nextRollover } from '../core/calendar.mjs';
import { DEFAULT_PARAMS, pickHiddenDate, pickLegDates, startSession, sync, upcomingPause, displayDates, sessionView,
         listSessions, saveSession, openSession, deleteSession } from '../core/session.mjs';
import { append, verifyChain } from '../core/log.mjs';
import { replay, equity, margin } from '../core/state.mjs';
import { memoryStore, anchors } from '../core/store.mjs';

// synthetic market: every Mon–Fri from 2008 to 2022, price walks up by `step` per day from `base`
function makeBars(base = 100, step = 1) {
  const bars = [];
  for (let t = Date.parse('2008-01-01T12:00:00Z'), k = 0; t < Date.parse('2023-01-01T12:00:00Z'); t += 86400000) {
    const d = new Date(t), w = d.getUTCDay();
    if (w === 0 || w === 6) continue;
    const p = base + k * step;
    bars.push({ d: d.toISOString().slice(0, 10), o: p, h: p + 1, l: p - 1, c: p + 0.5 }); k++;
  }
  return bars;
}
const BARS = makeBars();
const idx = d => BARS.findIndex(b => b.d === d);
const at = s => new Date(s);
const seq = vals => { let k = 0; return () => vals[k++ % vals.length]; };
const SYMS = ['YM', 'ZN', 'E6', 'CL', 'GC', 'ZS'];
const META = sym => ({ sym, tick: 0.1, multiplier: 100, marginPct: 10, rolls: [['2008-01-01', null, `${sym}H08`, 1]] });
const MARKETS = Object.fromEntries(SYMS.map(s => [s, { bars: BARS, rolls: META(s).rolls }]));
// signal days per market: a few scattered days in 2010–2020 (different per market)
const SIG = Object.fromEntries(SYMS.map((s, k) => [s, new Set([idx('2011-03-15') + 40 * k, idx('2014-06-10') + 17 * k, idx('2018-09-12') - 9 * k])]));
const inputs = (sig = SIG) => SYMS.map(s => ({ meta: META(s), bars: BARS, signals: sig[s] }));

describe('Echte Uhr: Zeitpunkte der neuen Kerzen', () => {
  it('22:30 Berliner Zeit, Winter = 21:30 UTC, Sommer = 20:30 UTC', () => {
    assert.deepEqual(rollovers(at('2027-03-25T10:00:00+01:00'), at('2027-03-30T23:00:00+02:00')).map(d => d.toISOString()),
      ['2027-03-25T21:30:00.000Z', '2027-03-26T21:30:00.000Z', '2027-03-29T20:30:00.000Z', '2027-03-30T20:30:00.000Z']);
  });
  it('Anzahl stimmt mit settledDays überein (Feiertag, Start nach 22:30)', () => {
    const o = { holidays: ['2027-03-03'] };
    assert.equal(rollovers(at('2027-03-01T23:00:00+01:00'), at('2027-03-08T22:30:00+01:00'), o).length,
      settledDays(at('2027-03-01T23:00:00+01:00'), at('2027-03-08T22:30:00+01:00'), o));
  });
  it('Countdown: heute 22:30, nach 22:30 der nächste Handelstag, über Wochenende und Feiertag', () => {
    assert.equal(nextRollover(at('2027-03-01T10:00:00+01:00')).toISOString(), '2027-03-01T21:30:00.000Z');
    assert.equal(nextRollover(at('2027-03-01T22:30:00+01:00')).toISOString(), '2027-03-02T21:30:00.000Z');
    assert.equal(nextRollover(at('2027-03-05T23:00:00+01:00')).toISOString(), '2027-03-08T21:30:00.000Z');
    assert.equal(nextRollover(at('2027-03-25T23:00:00+01:00'), { holidays: ['2027-03-26', '2027-03-29'] }).toISOString(), '2027-03-30T20:30:00.000Z');
  });
});

describe('Verdeckter Starttag eines Marktes', () => {
  it('liegt 2015–2025, hat mindestens 320 Tage Vorlauf und nie in der Pause', () => {
    for (const r of [0, 0.13, 0.5, 0.77, 0.999]) {
      const i = pickHiddenDate(BARS, () => r);
      assert.ok(BARS[i].d >= '2015-01-01' && BARS[i].d <= '2025-12-31', BARS[i].d);
      assert.ok(i >= 320);
      const md = BARS[i].d.slice(5);
      assert.ok(md < '12-24' && md > '01-01', BARS[i].d);
    }
  });
  it('Markt mit kurzer Historie: Vorlauf geht vor', () => {
    assert.equal(pickHiddenDate(BARS.filter(b => b.d >= '2019-06-01'), () => 0), 320);
  });
  it('zu wenig Daten: klare Fehlermeldung', () => {
    assert.throws(() => pickHiddenDate(BARS.slice(0, 100), () => 0), /zu wenig/);
  });
});

describe('Starttage aller Märkte mit Signalvorgabe', () => {
  const check = (legs, sig = SIG, p = DEFAULT_PARAMS.signals) => {
    const today = legs.filter(l => sig[l.sym].has(l.i));
    const soon = legs.filter(l => !today.includes(l) && [...Array(p.soonDays)].some((_, k) => sig[l.sym].has(l.i + k + 1)));
    return { today: today.length, soon: soon.length };
  };
  it('Standard: mindestens einer mit Signal heute, mindestens ein anderer in den nächsten 3 Handelstagen', () => {
    for (const r of [0.01, 0.3, 0.62, 0.95]) {
      const legs = pickLegDates(SYMS.map(s => ({ sym: s, bars: BARS, signals: SIG[s] })), seq([r, 1 - r, r / 2, 0.4]), DEFAULT_PARAMS);
      assert.deepEqual(legs.map(l => l.sym).sort(), [...SYMS].sort());
      const c = check(legs);
      assert.ok(c.today >= 1, `heute ${c.today}`);
      assert.ok(c.soon >= 1, `bald ${c.soon}`);
      for (const l of legs) assert.ok(l.i >= 320 && l.i < BARS.length - 1);
    }
  });
  it('jeder Markt hat seinen eigenen Starttag', () => {
    const legs = pickLegDates(SYMS.map(s => ({ sym: s, bars: BARS, signals: SIG[s] })), seq([0.11, 0.53, 0.97, 0.29, 0.71, 0.05]), DEFAULT_PARAMS);
    assert.ok(new Set(legs.map(l => l.i)).size >= 4, legs.map(l => l.i).join(','));
  });
  it('Vorgabe einstellbar: 2 heute, 0 bald', () => {
    const p = { ...DEFAULT_PARAMS, signals: { today: 2, soon: 0, soonDays: 3 } };
    const legs = pickLegDates(SYMS.map(s => ({ sym: s, bars: BARS, signals: SIG[s] })), seq([0.4, 0.8]), p);
    assert.ok(check(legs).today >= 2);
  });
  it('ohne Signale nicht erfüllbar: klare Fehlermeldung', () => {
    const none = Object.fromEntries(SYMS.map(s => [s, new Set()]));
    assert.throws(() => pickLegDates(SYMS.map(s => ({ sym: s, bars: BARS, signals: none[s] })), () => 0.5, DEFAULT_PARAMS), /Signal/);
  });
});

describe('Sitzung starten', () => {
  it('session.start mit allen Märkten, eigenen Starttagen und festgeschriebenen Parametern', async () => {
    const ev = await startSession({ id: 's1', markets: inputs(), rng: seq([0.2, 0.7, 0.4]), now: at('2027-03-01T10:00:00+01:00'),
      startCapital: 50000, ruleset: 1, data: 'v3' });
    const d = ev[0].data;
    assert.equal(ev[0].type, 'session.start');
    assert.equal(d.startCapital, 50000);
    assert.deepEqual(d.legs.map(l => l.market).sort(), [...SYMS].sort());
    for (const l of d.legs) { assert.equal(BARS[l.asOf.i].d, l.asOf.d); assert.equal(l.marginPct, 10); assert.equal(l.multiplier, 100); }
    assert.deepEqual(d.params, DEFAULT_PARAMS);
    assert.deepEqual(d.holidays, ['DE']);
    assert.ok((await verifyChain(ev)).ok);
  });
  it('eigene Parameter werden übernommen (z. B. Margin-Call-Regel)', async () => {
    const params = { ...DEFAULT_PARAMS, marginCall: { maintenance: 0.75, mode: 'warn' } };
    const ev = await startSession({ id: 's1', markets: inputs(), rng: () => 0.5, now: new Date(), startCapital: 50000, ruleset: 1, data: 'v3', params });
    assert.deepEqual(ev[0].data.params.marginCall, { maintenance: 0.75, mode: 'warn' });
  });
  it('Startkapital muss positiv sein', async () => {
    await assert.rejects(startSession({ id: 's1', markets: inputs(), rng: () => 0.5, now: new Date(), startCapital: 0, ruleset: 1, data: 'v3' }), /Startkapital/);
  });
});

// a session with fixed start days per market instead of random ones
async function fixed(days, { startCapital = 50000, params = DEFAULT_PARAMS, start = at('2027-03-01T10:00:00+01:00'), markets = SYMS } = {}) {
  const ev = [];
  ev.push(await append(ev, { session: 's1', ts: start.toISOString(), type: 'session.start', data: {
    startCapital, ruleset: 1, data: 'v3', params, holidays: ['DE'],
    legs: markets.map((m, k) => ({ market: m, asOf: { i: idx(days[k] ?? days[0]), d: days[k] ?? days[0] }, multiplier: 100, tick: 0.1, marginPct: 10 })) } }));
  return ev;
}

describe('Neue Kerzen nach echter Zeit, je Markt', () => {
  it('vor 22:30 keine, um 22:30 je Markt genau eine (mit Kurs und Faktor)', async () => {
    let ev = await fixed(['2012-03-05', '2015-06-10'], { markets: ['GC', 'CL'] });
    ev = await sync(ev, { markets: MARKETS, now: at('2027-03-01T22:29:00+01:00') });
    assert.equal(ev.length, 1);
    ev = await sync(ev, { markets: MARKETS, now: at('2027-03-01T22:30:00+01:00') });
    const settles = ev.filter(e => e.type === 'day.settle');
    assert.deepEqual(settles.map(e => [e.data.market, BARS[e.data.i].d]), [['GC', '2012-03-06'], ['CL', '2015-06-11']]);
    assert.equal(settles[0].ts, '2027-03-01T21:30:00.000Z');
    assert.deepEqual(settles[0].data.bar, { o: BARS[idx('2012-03-06')].o, h: BARS[idx('2012-03-06')].h, l: BARS[idx('2012-03-06')].l, c: BARS[idx('2012-03-06')].c, f: 1 });
  });
  it('mehrere Tage nachholen, Wochenende zählt nicht, erneutes sync ändert nichts', async () => {
    let ev = await fixed(['2012-03-05', '2015-06-10'], { markets: ['GC', 'CL'] });
    ev = await sync(ev, { markets: MARKETS, now: at('2027-03-08T09:00:00+01:00') });
    assert.equal(ev.filter(e => e.type === 'day.settle').length, 10);
    const n = ev.length;
    ev = await sync(ev, { markets: MARKETS, now: at('2027-03-08T09:00:00+01:00') });
    assert.equal(ev.length, n);
    assert.ok((await verifyChain(ev)).ok);
  });
  it('Weihnachtspause nur für den Markt, dessen Starttag davor liegt; nur dessen Einstiegsorders werden gelöscht', async () => {
    let ev = await fixed(['2012-12-21', '2015-06-10'], { markets: ['GC', 'CL'] });
    const add = async data => ev.push(await append(ev, { session: 's1', ts: ev[0].ts, type: 'order.place', data }));
    await add({ market: 'GC', id: 'e1', role: 'entry', side: 'buy', type: 'stop', qty: 1, price: 9999 });
    await add({ market: 'CL', id: 'e2', role: 'entry', side: 'buy', type: 'stop', qty: 1, price: 9999 });
    await add({ market: 'GC', id: 'x1', role: 'exit', side: 'sell', type: 'stop', qty: 1, price: 1 });
    ev = await sync(ev, { markets: MARKETS, now: at('2027-03-01T23:00:00+01:00') });
    assert.deepEqual(ev.slice(4).map(e => e.type + (e.data.market ? ':' + e.data.market : '')),
      ['order.autocancel', 'pause.skip:GC', 'day.settle:GC', 'day.settle:CL']);
    const s = await replay(ev);
    assert.deepEqual(Object.keys(s.orders).sort(), ['e2', 'x1']);
    assert.equal(BARS[s.legs.GC.day].d, '2013-01-02');
  });
  it('Monatswechsel (echte Zeit): Kontrollpunkt', async () => {
    let ev = await fixed(['2012-03-05'], { markets: ['GC'] });
    ev = await sync(ev, { markets: MARKETS, now: at('2027-04-01T23:00:00+02:00') });
    assert.equal(ev.filter(e => e.type === 'checkpoint').length, 1);
    const a = await replay(ev), b = await replay(ev, { useCheckpoints: false });
    assert.equal(a.legs.GC.day, b.legs.GC.day);
  });
  it('Ende der Daten eines Marktes: dieser bleibt stehen, die anderen laufen weiter', async () => {
    const short = BARS.filter(b => b.d < '2022-12-01');
    const mk = { ...MARKETS, GC: { bars: short, rolls: MARKETS.GC.rolls } };
    let ev = await fixed([short.at(-3).d, '2015-06-10'], { markets: ['GC', 'CL'] });
    ev = await sync(ev, { markets: mk, now: at('2027-03-12T23:00:00+01:00') });
    const s = await replay(ev);
    assert.equal(ev.filter(e => e.type === 'day.settle' && e.data.market === 'GC').length, 2);
    assert.equal(ev.filter(e => e.type === 'day.settle' && e.data.market === 'CL').length, 10);
    const v = sessionView(s, { markets: mk, events: ev, now: at('2027-03-12T23:00:00+01:00') });
    assert.equal(v.legs.find(l => l.market === 'GC').ended, true);
    assert.equal(v.ended, false);
  });
});

describe('Margin und Margin Call (ein Topf Kapital)', () => {
  // GC long 1 @100 (multiplier 100, margin 10 %): initial = 1 × 100 × 100 × 0.1 = 1000, maintenance 900
  async function longOne(params = DEFAULT_PARAMS, path = []) {
    const bars = BARS.map(b => ({ ...b })), i0 = idx('2012-03-05');
    path.forEach((p, k) => Object.assign(bars[i0 + 1 + k], p));
    let ev = await fixed(['2012-03-05'], { markets: ['GC'], startCapital: 1500, params });
    ev.push(await append(ev, { session: 's1', ts: ev[0].ts, type: 'fill', data: { market: 'GC', orderId: null, side: 'buy', qty: 1, price: 100, fee: 0 } }));
    return { ev, mk: { ...MARKETS, GC: { bars, rolls: MARKETS.GC.rolls } } };
  }
  it('Margin = Menge × nominaler Kurs (bereinigt / Faktor) × Multiplikator × Anteil', async () => {
    const { ev } = await longOne();
    const s = await replay(ev);
    s.legs.GC.mark = 100; s.legs.GC.factor = 1;
    assert.deepEqual(margin(s), { initial: 1000, maintenance: 900 });
    s.legs.GC.factor = 2;
    assert.equal(margin(s).initial, 500);
  });
  it('Konto unter Erhaltungsmargin zum Tagesschluss → Margin Call', async () => {
    const { ev: e0, mk } = await longOne(DEFAULT_PARAMS, [{ o: 98, h: 99, l: 92, c: 93 }]);
    const ev = await sync(e0, { markets: mk, now: at('2027-03-01T23:00:00+01:00') });
    const call = ev.find(e => e.type === 'margin.call');
    assert.ok(call, 'margin.call fehlt');
    assert.equal(call.data.equity, 800);
    assert.ok(Math.abs(call.data.maintenance - 837) < 1e-9); // 1 × 93 × 100 × 0.1 × 0.9
    assert.ok((await replay(ev)).marginCall);
  });
  it('Frist: am nächsten Open immer noch darunter → zwangsweise glattgestellt zum Open', async () => {
    const { ev: e0, mk } = await longOne(DEFAULT_PARAMS, [{ o: 98, h: 99, l: 92, c: 93 }, { o: 92, h: 95, l: 90, c: 94 }]);
    const ev = await sync(e0, { markets: mk, now: at('2027-03-02T23:00:00+01:00') });
    const liq = ev.find(e => e.type === 'fill' && e.data.reason === 'margin');
    assert.ok(liq, 'Zwangsglattstellung fehlt');
    assert.deepEqual({ side: liq.data.side, qty: liq.data.qty, price: liq.data.price }, { side: 'sell', qty: 1, price: 92 });
    const s = await replay(ev);
    assert.equal(s.legs.GC.position.qty, 0);
    assert.equal(s.cash, 700);
    assert.equal(s.marginCall, null);
  });
  it('Frist: am nächsten Open wieder darüber → Margin Call aufgehoben, nichts glattgestellt', async () => {
    const { ev: e0, mk } = await longOne(DEFAULT_PARAMS, [{ o: 98, h: 99, l: 92, c: 93 }, { o: 99, h: 100, l: 98, c: 99.5 }]);
    const ev = await sync(e0, { markets: mk, now: at('2027-03-02T23:00:00+01:00') });
    assert.equal(ev.some(e => e.type === 'fill' && e.data.reason === 'margin'), false);
    assert.ok(ev.some(e => e.type === 'margin.clear'));
    assert.equal((await replay(ev)).legs.GC.position.qty, 1);
  });
  it('Regel "warn": nur Meldung, keine Glattstellung', async () => {
    const p = { ...DEFAULT_PARAMS, marginCall: { maintenance: 0.9, mode: 'warn' } };
    const { ev: e0, mk } = await longOne(p, [{ o: 98, h: 99, l: 92, c: 93 }, { o: 92, h: 95, l: 90, c: 94 }]);
    const ev = await sync(e0, { markets: mk, now: at('2027-03-02T23:00:00+01:00') });
    assert.ok(ev.some(e => e.type === 'margin.call'));
    assert.equal(ev.some(e => e.type === 'fill'), true); // only the opening fill
    assert.equal(ev.filter(e => e.type === 'fill').length, 1);
  });
  it('Regel "immediate": am nächsten Open glattgestellt, auch wenn es sich erholt hat', async () => {
    const p = { ...DEFAULT_PARAMS, marginCall: { maintenance: 0.9, mode: 'immediate' } };
    const { ev: e0, mk } = await longOne(p, [{ o: 98, h: 99, l: 92, c: 93 }, { o: 99, h: 100, l: 98, c: 99.5 }]);
    const ev = await sync(e0, { markets: mk, now: at('2027-03-02T23:00:00+01:00') });
    const liq = ev.find(e => e.type === 'fill' && e.data.reason === 'margin');
    assert.equal(liq?.data.price, 99);
  });
});

describe('Spielleiter: Pause kündigt sich an', () => {
  it('Tage bis zur Pause innerhalb der Vorschau, sonst null', () => {
    assert.equal(upcomingPause(BARS, idx('2012-12-18'), 5), 4);
    assert.equal(upcomingPause(BARS, idx('2012-12-21'), 5), 1);
    assert.equal(upcomingPause(BARS, idx('2012-12-03'), 5), null);
  });
});

describe('Datum verbergen: Kerzen tragen echte Kalenderdaten', () => {
  it('heutige Kerze = letzter echter Handelstag nach 22:30, ältere gehen Handelstag für Handelstag zurück', () => {
    const day = idx('2012-03-07');
    const labels = displayDates(BARS, day, { now: at('2027-03-03T23:00:00+01:00'), holidays: [] });
    assert.equal(labels[day], '2027-03-03');
    assert.equal(labels[day - 3], '2027-02-26');
    assert.equal(displayDates(BARS, day, { now: at('2027-03-03T15:00:00+01:00'), holidays: [] })[day], '2027-03-02');
    assert.equal(displayDates(BARS, day, { now: at('2027-03-03T23:00:00+01:00'), holidays: ['2027-03-02'] })[day - 1], '2027-03-01');
  });
});

describe('Sitzungsansicht', () => {
  it('alle Märkte mit demselben Heute, keine historischen Daten, Konto mit Margin, Sperrfenster', async () => {
    const ev = await startSession({ id: 's1', markets: inputs(), rng: seq([0.3, 0.6]), now: at('2027-03-01T10:00:00+01:00'), startCapital: 50000, ruleset: 1, data: 'v3' });
    const v = sessionView(await replay(ev), { markets: MARKETS, events: ev, now: at('2027-03-01T16:00:00+01:00') });
    assert.equal(v.legs.length, 6);
    assert.ok(v.legs.every(l => l.bars.at(-1).d === '2027-02-26'));
    for (const l of v.legs) assert.equal(l.bars.length, ev[0].data.legs.find(x => x.market === l.market).asOf.i + 1);
    // no bar shows its own historic date (an old bar may by chance carry the hidden day's date string as its label)
    for (const l of v.legs) assert.ok(l.bars.every((b, j) => b.d !== BARS[j].d), `${l.market}: historisches Datum sichtbar`);
    const json = JSON.stringify(v);
    for (const l of ev[0].data.legs) assert.equal(json.includes(`"${l.asOf.i}"`), false, 'Index des verdeckten Tages taucht auf');
    assert.equal(v.today, '2027-02-26');
    assert.equal(v.equity, 50000);
    assert.deepEqual(v.margin, { initial: 0, maintenance: 0, free: 50000 });
    assert.equal(v.locked, true);
  });
});

describe('Mehrere Sitzungen: Liste, Speichern, Öffnen', () => {
  const mk = id => startSession({ id, markets: inputs(), rng: seq([0.2, 0.9]), now: at('2027-03-01T10:00:00+01:00'), startCapital: 50000, ruleset: 1, data: 'v3' });
  it('zwei Konten nebeneinander, beim Öffnen Kette und Anker geprüft', async () => {
    const store = memoryStore(), anchorStore = memoryStore();
    const a = await mk('a'), b = await mk('b');
    await saveSession(store, anchorStore, a); await saveSession(store, anchorStore, b);
    const list = await listSessions(store);
    assert.deepEqual(list.map(s => s.id), ['a', 'b']);
    assert.deepEqual(list[0].markets.sort(), [...SYMS].sort());
    assert.equal((await openSession(store, anchorStore, 'b')).notice, null);
    assert.equal((await anchors(anchorStore, 'b')).at(-1), b.at(-1).hash);
  });
  it('erneutes Speichern legt keinen zweiten Listeneintrag an', async () => {
    const store = memoryStore(), anchorStore = memoryStore();
    let a = await mk('a');
    await saveSession(store, anchorStore, a);
    a = await sync(a, { markets: MARKETS, now: at('2027-03-02T23:00:00+01:00') });
    await saveSession(store, anchorStore, a);
    assert.equal((await listSessions(store)).length, 1);
    assert.equal((await openSession(store, anchorStore, 'a')).events.length, a.length);
  });
  it('manipuliertes Protokoll wird erkannt, älterer Stand gibt einen Hinweis', async () => {
    const store = memoryStore(), anchorStore = memoryStore();
    let a = await mk('a');
    await saveSession(store, anchorStore, a);
    const old = structuredClone(await store.get((await store.list('uat/a/'))[0]));
    a = await sync(a, { markets: MARKETS, now: at('2027-03-03T23:00:00+01:00') });
    await saveSession(store, anchorStore, a);
    const k = (await store.list('uat/a/'))[0];
    await store.set(k, old);
    assert.match((await openSession(store, anchorStore, 'a')).notice, /älter/);
    const bad = structuredClone(old); bad[0].data.startCapital = 1e6;
    await store.set(k, bad);
    await assert.rejects(openSession(store, anchorStore, 'a'), /Kette/);
  });
});

describe('Alte Sitzung aus der Einzelmarkt-Zeit (Schema v2)', () => {
  it('lässt sich weiterführen: neue Kerzen für ihren einen Markt, Ansicht mit einem Bein', async () => {
    const { readFileSync } = await import('node:fs');
    const fx = JSON.parse(readFileSync(new URL('./fixtures/log_v2.json', import.meta.url), 'utf8'));
    const mk = { GC: { bars: makeBars(1600, 0.1), rolls: [['2008-01-01', null, 'GCG08', 1.2]] } };
    const before = fx.events.filter(e => e.type === 'day.settle').length;
    const ev = await sync(fx.events, { markets: mk, now: new Date(Date.parse(fx.events.at(-1).ts) + 3 * 86400000) });
    assert.ok(ev.filter(e => e.type === 'day.settle').length > before);
    assert.ok((await verifyChain(ev)).ok);
    const v = sessionView(await replay(ev), { markets: mk, events: ev, now: new Date(Date.parse(fx.events.at(-1).ts) + 3 * 86400000) });
    assert.deepEqual(v.legs.map(l => l.market), ['GC']);
  });
});

describe('Konto löschen', () => {
  it('Ereignisse aller Monate, Anker und Listeneintrag weg; andere Konten unberührt', async () => {
    const store = memoryStore(), anchorStore = memoryStore();
    const mk = id => startSession({ id, markets: inputs(), rng: seq([0.2, 0.9]), now: at('2027-03-01T10:00:00+01:00'), startCapital: 50000, ruleset: 1, data: 'v3' });
    let a = await mk('a');
    const b = await mk('b');
    a = await sync(a, { markets: MARKETS, now: at('2027-04-02T23:00:00+02:00') }); // two month chunks
    await saveSession(store, anchorStore, a); await saveSession(store, anchorStore, b);
    assert.equal((await store.list('uat/a/')).length, 2);
    await deleteSession(store, anchorStore, 'a');
    assert.deepEqual((await listSessions(store)).map(s => s.id), ['b']);
    assert.deepEqual(await store.list('uat/a/'), []);
    assert.deepEqual(await anchors(anchorStore, 'a'), []);
    await assert.rejects(openSession(store, anchorStore, 'a'), /nicht gefunden/);
    assert.equal((await openSession(store, anchorStore, 'b')).events.length, b.length);
    assert.equal((await anchors(anchorStore, 'b')).at(-1), b.at(-1).hash);
  });
  it('Präfix trifft nur das eine Konto (a, nicht ab)', async () => {
    const store = memoryStore(), anchorStore = memoryStore();
    const mk = id => startSession({ id, markets: inputs(), rng: seq([0.2, 0.9]), now: at('2027-03-01T10:00:00+01:00'), startCapital: 50000, ruleset: 1, data: 'v3' });
    await saveSession(store, anchorStore, await mk('a'));
    await saveSession(store, anchorStore, await mk('ab'));
    await deleteSession(store, anchorStore, 'a');
    assert.deepEqual((await listSessions(store)).map(s => s.id), ['ab']);
    assert.equal((await store.list('uat/ab/')).length, 1);
  });
});

describe('Linienregeln je Konto', () => {
  it('werden beim Eröffnen mit den Parametern festgeschrieben', async () => {
    const lines = { tol: 5, dev: '0.5-2', ratio: 0.15, lengths: ['q', 's'], sides: ['u', 'l'], near: 0.5 };
    const ev = await startSession({ id: 's1', markets: inputs(), rng: () => 0.5, now: new Date(), startCapital: 50000, ruleset: 1, data: 'v3', params: { lines } });
    assert.deepEqual(ev[0].data.params.lines, lines);
    assert.deepEqual(ev[0].data.params.signals, DEFAULT_PARAMS.signals);
  });
});
