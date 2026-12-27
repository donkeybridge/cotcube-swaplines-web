// 9. Sessions: hidden random start date, one new candle per real trading day at 22:30, pause in zero time with
// entry orders deleted beforehand, monthly checkpoints, dates shown as real calendar dates, several sessions side by side.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { rollovers, settledDays } from '../core/calendar.mjs';
import { pickHiddenDate, startSession, sync, upcomingPause, displayDates, sessionView,
         listSessions, saveSession, openSession } from '../core/session.mjs';
import { append, verifyChain } from '../core/log.mjs';
import { replay } from '../core/state.mjs';
import { memoryStore, anchors } from '../core/store.mjs';

// synthetic market: every Mon–Fri from 2008 to 2022, price walks up by 1 per day
function makeBars() {
  const bars = [];
  for (let t = Date.parse('2008-01-01T12:00:00Z'), k = 0; t < Date.parse('2023-01-01T12:00:00Z'); t += 86400000) {
    const d = new Date(t), w = d.getUTCDay();
    if (w === 0 || w === 6) continue;
    bars.push({ d: d.toISOString().slice(0, 10), o: 100 + k, h: 101 + k, l: 99 + k, c: 100.5 + k }); k++;
  }
  return bars;
}
const BARS = makeBars();
const META = { sym: 'GC', tick: 0.1, multiplier: 100, rolls: [['2008-01-01', null, 'GCG08', 1.5]] };
const seq = vals => { let k = 0; return () => vals[k++ % vals.length]; };
const at = s => new Date(s);
const idx = d => BARS.findIndex(b => b.d === d);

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
});

describe('Verdeckter Starttag', () => {
  it('liegt 2010–2020, hat mindestens 320 Tage Vorlauf und nie in der Pause', () => {
    for (const r of [0, 0.13, 0.5, 0.77, 0.999]) {
      const i = pickHiddenDate(BARS, () => r);
      assert.ok(BARS[i].d >= '2010-01-01' && BARS[i].d <= '2020-12-31', BARS[i].d);
      assert.ok(i >= 320);
      const md = BARS[i].d.slice(5);
      assert.ok(md < '12-24' && md > '01-01', BARS[i].d);
    }
  });
  it('Markt mit kurzer Historie: Vorlauf geht vor, Bereich verschiebt sich nach hinten', () => {
    const short = BARS.filter(b => b.d >= '2019-06-01');
    const i = pickHiddenDate(short, () => 0);
    assert.equal(i, 320);
  });
  it('zu wenig Daten: klare Fehlermeldung', () => {
    assert.throws(() => pickHiddenDate(BARS.slice(0, 100), () => 0), /zu wenig/);
  });
});

describe('Sitzung starten', () => {
  it('erstes Ereignis session.start mit festgeschriebenem Regelwerk und Datenstand', async () => {
    const ev = await startSession({ id: 's1', meta: META, bars: BARS, rng: () => 0.5, now: at('2027-03-01T10:00:00+01:00'),
      startCapital: 50000, ruleset: 1, data: 'v3' });
    assert.equal(ev.length, 1);
    const e = ev[0];
    assert.equal(e.type, 'session.start');
    assert.equal(e.session, 's1');
    assert.equal(e.ts, '2027-03-01T09:00:00.000Z');
    assert.deepEqual({ ...e.data, asOf: undefined }, { startCapital: 50000, market: 'GC', multiplier: 100, tick: 0.1, ruleset: 1,
      data: 'v3', asOf: undefined, holidays: ['DE'] });
    assert.equal(BARS[e.data.asOf.i].d, e.data.asOf.d);
    assert.ok((await verifyChain(ev)).ok);
  });
  it('Startkapital muss positiv sein', async () => {
    await assert.rejects(startSession({ id: 's1', meta: META, bars: BARS, rng: () => 0.5, now: new Date(), startCapital: 0, ruleset: 1, data: 'v3' }), /Startkapital/);
  });
});

describe('Neue Kerzen nach echter Zeit', () => {
  const start = at('2027-03-01T10:00:00+01:00'); // Montag
  // fixed start day instead of a random one
  const fixed = async d => {
    const ev = [];
    ev.push(await append(ev, { session: 's1', ts: start.toISOString(), type: 'session.start',
      data: { startCapital: 50000, market: 'GC', multiplier: 100, tick: 0.1, ruleset: 1, data: 'v3', asOf: { i: idx(d), d }, holidays: ['DE'] } }));
    return ev;
  };
  it('vor 22:30 keine neue Kerze, um 22:30 genau eine (mit Kurs und Faktor)', async () => {
    let ev = await fixed('2012-03-05');
    ev = await sync(ev, { bars: BARS, meta: META, now: at('2027-03-01T22:29:00+01:00') });
    assert.equal(ev.length, 1);
    ev = await sync(ev, { bars: BARS, meta: META, now: at('2027-03-01T22:30:00+01:00') });
    assert.equal(ev.length, 2);
    const s = ev[1];
    assert.equal(s.type, 'day.settle');
    assert.equal(s.ts, '2027-03-01T21:30:00.000Z');
    const i = idx('2012-03-06');
    assert.deepEqual(s.data, { i, bar: { o: BARS[i].o, h: BARS[i].h, l: BARS[i].l, c: BARS[i].c, f: 1.5 } });
  });
  it('mehrere Tage nachholen: eine Kerze pro echtem Handelstag, Wochenende zählt nicht', async () => {
    let ev = await fixed('2012-03-05');
    ev = await sync(ev, { bars: BARS, meta: META, now: at('2027-03-08T09:00:00+01:00') }); // Mo–Fr vergangen
    const settles = ev.filter(e => e.type === 'day.settle');
    assert.equal(settles.length, 5);
    assert.deepEqual(settles.map(e => BARS[e.data.i].d), ['2012-03-06', '2012-03-07', '2012-03-08', '2012-03-09', '2012-03-12']);
    assert.ok((await verifyChain(ev)).ok);
  });
  it('erneutes sync ohne neue Zeit ändert nichts (idempotent)', async () => {
    let ev = await fixed('2012-03-05');
    ev = await sync(ev, { bars: BARS, meta: META, now: at('2027-03-03T23:00:00+01:00') });
    const n = ev.length;
    ev = await sync(ev, { bars: BARS, meta: META, now: at('2027-03-03T23:00:00+01:00') });
    assert.equal(ev.length, n);
  });
  it('echter Feiertag (DE): keine Kerze an dem Tag', async () => {
    let ev = await fixed('2012-03-05');
    // Karfreitag 26.03.2027, Ostermontag 29.03.2027
    ev[0] = await append([], { session: 's1', ts: at('2027-03-25T10:00:00+01:00').toISOString(), type: 'session.start', data: ev[0].data });
    ev = await sync(ev, { bars: BARS, meta: META, now: at('2027-03-30T23:00:00+02:00') });
    assert.equal(ev.filter(e => e.type === 'day.settle').length, 2); // Do 25., Di 30.
  });
  it('Weihnachtspause: Einstiegsorders vorher gelöscht, Pause in Nullzeit, dann die Kerze danach', async () => {
    let ev = await fixed('2012-12-21'); // Freitag vor der Pause
    ev.push(await append(ev, { session: 's1', ts: start.toISOString(), type: 'order.place', data: { id: 'e1', role: 'entry', side: 'buy', type: 'stop', qty: 1, price: 2000 } }));
    ev.push(await append(ev, { session: 's1', ts: start.toISOString(), type: 'order.place', data: { id: 'x1', role: 'exit', side: 'sell', type: 'stop', qty: 1, price: 50 } }));
    ev = await sync(ev, { bars: BARS, meta: META, now: at('2027-03-01T23:00:00+01:00') });
    const types = ev.slice(3).map(e => e.type);
    assert.deepEqual(types, ['order.autocancel', 'pause.skip', 'day.settle']);
    assert.deepEqual(ev[3].data, { id: 'e1', reason: 'Spielpause' });
    assert.deepEqual(ev[4].data, { from: idx('2012-12-24'), to: idx('2013-01-01') });
    assert.equal(BARS[ev[5].data.i].d, '2013-01-02');
    const s = await replay(ev);
    assert.deepEqual(Object.keys(s.orders), ['x1']); // Ausstiege bleiben stehen
    assert.equal(s.day, idx('2013-01-02'));
  });
  it('Monatswechsel (echte Zeit): Kontrollpunkt wird angehängt', async () => {
    let ev = await fixed('2012-03-05');
    ev = await sync(ev, { bars: BARS, meta: META, now: at('2027-04-01T23:00:00+02:00') });
    const cps = ev.filter(e => e.type === 'checkpoint');
    assert.equal(cps.length, 1);
    assert.equal(cps[0].ts.slice(0, 7), '2027-04');
    const a = await replay(ev), b = await replay(ev, { useCheckpoints: false });
    assert.equal(a.day, b.day);
  });
  it('Ende der Daten: keine weiteren Kerzen, Sitzung gilt als beendet', async () => {
    const B = BARS.filter(b => b.d < '2022-12-01'); // the synthetic series would otherwise end inside the pause
    let ev = await fixed(B.at(-3).d);
    ev = await sync(ev, { bars: B, meta: META, now: at('2027-03-12T23:00:00+01:00') });
    assert.equal(ev.filter(e => e.type === 'day.settle').length, 2);
    const v = sessionView(await replay(ev), { bars: B, events: ev, now: at('2027-03-12T23:00:00+01:00') });
    assert.equal(v.ended, true);
  });
});

describe('Spielleiter: Pause kündigt sich an', () => {
  it('Tage bis zur Pause innerhalb der Vorschau, sonst null', () => {
    assert.equal(upcomingPause(BARS, idx('2012-12-18'), 5), 4); // 19., 20., 21. noch Handel, 24. Pause → in 4 Tagen
    assert.equal(upcomingPause(BARS, idx('2012-12-21'), 5), 1);
    assert.equal(upcomingPause(BARS, idx('2012-12-03'), 5), null);
  });
});

describe('Datum verbergen: Kerzen tragen echte Kalenderdaten', () => {
  it('die heutige Kerze bekommt den letzten echten Handelstag, ältere gehen Handelstag für Handelstag zurück', () => {
    const day = idx('2012-03-07');
    const labels = displayDates(BARS, day, { now: at('2027-03-03T23:00:00+01:00'), holidays: [] });
    assert.equal(labels.length, day + 1);
    assert.equal(labels[day], '2027-03-03');
    assert.equal(labels[day - 1], '2027-03-02');
    assert.equal(labels[day - 3], '2027-02-26'); // über das Wochenende
  });
  it('vor 22:30 ist die heutige Kerze die von gestern (der heutige Tag ist noch offen)', () => {
    const day = idx('2012-03-07');
    assert.equal(displayDates(BARS, day, { now: at('2027-03-03T15:00:00+01:00'), holidays: [] })[day], '2027-03-02');
  });
  it('Feiertage werden übersprungen', () => {
    const day = idx('2012-03-07');
    const labels = displayDates(BARS, day, { now: at('2027-03-03T23:00:00+01:00'), holidays: ['2027-03-02'] });
    assert.equal(labels[day - 1], '2027-03-01');
  });
});

describe('Sitzungsansicht', () => {
  it('nur Kerzen bis heute, keine echten historischen Daten, Konto und Sperrfenster', async () => {
    const ev = await startSession({ id: 's1', meta: META, bars: BARS, rng: () => 0.5, now: at('2027-03-01T10:00:00+01:00'), startCapital: 50000, ruleset: 1, data: 'v3' });
    const v = sessionView(await replay(ev), { bars: BARS, events: ev, now: at('2027-03-01T16:00:00+01:00') });
    assert.equal(v.bars.length, ev[0].data.asOf.i + 1);
    assert.equal(v.bars.at(-1).d, '2027-02-26', 'heute = letzter abgerechneter echter Handelstag (Montag 16:00 → Freitag)');
    assert.ok(v.bars.every((b, j) => !j || b.d > v.bars[j - 1].d), 'Daten aufsteigend');
    assert.ok(v.bars.every((b, j) => b.d !== BARS[j].d), 'kein echtes historisches Datum');
    assert.equal(JSON.stringify(v).includes(ev[0].data.asOf.d), false, 'verdecktes Datum taucht nirgends auf');
    assert.equal(v.locked, true);
    assert.equal(v.equity, 50000);
    assert.equal(v.ended, false);
  });
});

describe('Mehrere Sitzungen: Liste, Speichern, Öffnen', () => {
  it('zwei Sitzungen nebeneinander, beim Öffnen Kette und Anker geprüft', async () => {
    const store = memoryStore(), anchorStore = memoryStore();
    const a = await startSession({ id: 'a', meta: META, bars: BARS, rng: () => 0.2, now: at('2027-03-01T10:00:00+01:00'), startCapital: 50000, ruleset: 1, data: 'v3' });
    const b = await startSession({ id: 'b', meta: { ...META, sym: 'CL' }, bars: BARS, rng: () => 0.7, now: at('2027-03-02T10:00:00+01:00'), startCapital: 25000, ruleset: 1, data: 'v3' });
    await saveSession(store, anchorStore, a);
    await saveSession(store, anchorStore, b);
    assert.deepEqual((await listSessions(store)).map(s => [s.id, s.market, s.startCapital]), [['a', 'GC', 50000], ['b', 'CL', 25000]]);
    const opened = await openSession(store, anchorStore, 'b');
    assert.equal(opened.events.length, 1);
    assert.equal(opened.notice, null);
    assert.equal((await anchors(anchorStore, 'b')).at(-1), b.at(-1).hash);
  });
  it('erneutes Speichern derselben Sitzung legt keinen zweiten Listeneintrag an', async () => {
    const store = memoryStore(), anchorStore = memoryStore();
    let a = await startSession({ id: 'a', meta: META, bars: BARS, rng: () => 0.2, now: at('2027-03-01T10:00:00+01:00'), startCapital: 50000, ruleset: 1, data: 'v3' });
    await saveSession(store, anchorStore, a);
    a = await sync(a, { bars: BARS, meta: META, now: at('2027-03-02T23:00:00+01:00') });
    await saveSession(store, anchorStore, a);
    assert.equal((await listSessions(store)).length, 1);
    assert.equal((await openSession(store, anchorStore, 'a')).events.length, a.length);
  });
  it('lokal manipuliertes Protokoll wird beim Öffnen erkannt', async () => {
    const store = memoryStore(), anchorStore = memoryStore();
    let a = await startSession({ id: 'a', meta: META, bars: BARS, rng: () => 0.2, now: at('2027-03-01T10:00:00+01:00'), startCapital: 50000, ruleset: 1, data: 'v3' });
    a = await sync(a, { bars: BARS, meta: META, now: at('2027-03-03T23:00:00+01:00') });
    await saveSession(store, anchorStore, a);
    const k = (await store.list('uat/a/'))[0], chunk = await store.get(k);
    chunk[0].data.startCapital = 1e6;
    await store.set(k, chunk);
    await assert.rejects(openSession(store, anchorStore, 'a'), /Kette/);
  });
  it('lokaler Stand älter als der Anker: Hinweis, kein Fehler', async () => {
    const store = memoryStore(), anchorStore = memoryStore();
    let a = await startSession({ id: 'a', meta: META, bars: BARS, rng: () => 0.2, now: at('2027-03-01T10:00:00+01:00'), startCapital: 50000, ruleset: 1, data: 'v3' });
    await saveSession(store, anchorStore, a);
    const old = structuredClone(await store.get((await store.list('uat/a/'))[0]));
    a = await sync(a, { bars: BARS, meta: META, now: at('2027-03-03T23:00:00+01:00') });
    await saveSession(store, anchorStore, a);
    await store.set((await store.list('uat/a/'))[0], old);
    const opened = await openSession(store, anchorStore, 'a');
    assert.match(opened.notice, /älter/);
  });
});

describe('Nächste neue Kerze (Countdown)', () => {
  it('heute 22:30, nach 22:30 der nächste Handelstag, über Wochenende und Feiertag', async () => {
    const { nextRollover } = await import('../core/calendar.mjs');
    assert.equal(nextRollover(at('2027-03-01T10:00:00+01:00')).toISOString(), '2027-03-01T21:30:00.000Z');
    assert.equal(nextRollover(at('2027-03-01T22:30:00+01:00')).toISOString(), '2027-03-02T21:30:00.000Z');
    assert.equal(nextRollover(at('2027-03-05T23:00:00+01:00')).toISOString(), '2027-03-08T21:30:00.000Z');
    assert.equal(nextRollover(at('2027-03-25T23:00:00+01:00'), { holidays: ['2027-03-26', '2027-03-29'] }).toISOString(), '2027-03-30T20:30:00.000Z');
  });
});
