// 14. Scheduled releases (phase 8): attached to candles, never ahead of their day, announced in trading days.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { eventLayer, stormDays, eventLines, eventHtml, whenText, cleanLevel } from '../events.mjs';

const bars = ['2020-04-06', '2020-04-07', '2020-04-08', '2020-04-09', '2020-04-13', '2020-04-14', '2020-04-15'].map(d => ({ d }));
const data = {
  types: {
    jobs: { name: 'Arbeitsmarkt', short: 'Jobs', levels: { GC: 3, ZC: 2 }, fields: [{ l: 'Stellen', u: 'Tsd', d: 0, s: 1 }, { l: 'Quote', u: '%', d: 1 }] },
    fed: { name: 'Fed', short: 'Fed', levels: { GC: 3 }, fields: [{ l: 'Leitzins', u: '%', d: 2 }] },
    wasde: { name: 'WASDE', short: 'WASDE', levels: { ZC: 3, ZS: 3 }, fields: [{ l: 'Mais', d: 0, m: ['ZC'] }, { l: 'Soja', d: 0, m: ['ZS'] }] },
  },
  events: [['2020-04-01', 'jobs', [[1, 2]], 0], ['2020-04-08', 'fed', [[0.25, 1.25]], 1], ['2020-04-09', 'wasde', [[2092, 1892], [480, 425]], 0],
    ['2020-04-10', 'jobs', [[-701, 275], [4.4, 3.5]], 0], ['2020-04-15', 'fed', [[0.25, 0.25]], 2], ['2020-04-20', 'jobs', null, 0]],
};

describe('Hurrikan-Signale', () => {
  // Mon 2020-09-07 .. Fri 2020-09-25, weekdays
  const wd = Array.from({ length: 19 }, (_, k) => new Date(Date.UTC(2020, 8, 7 + k)).toISOString().slice(0, 10)).filter(d => ![0, 6].includes(new Date(d).getUTCDay())).map(d => ({ d }));
  const ev = (type, ...days) => ({ types: {}, events: days.map(d => [d, type, [[150, null], [40, null]], 4]) }), on = (data, sym) => [...stormDays(data, sym, wd)].map(([i, x]) => `${wd[i].d} ${x.dir}`);
  it('Orangensaft: nur die erste Warnung eines Sturms, am Wochenende die nächste Kerze', () => {
    assert.deepEqual(on(ev('hurrfla', '2020-09-12', '2020-09-14', '2020-09-24'), 'OJ'), ['2020-09-14 long', '2020-09-24 long']);
  });
  it('Golf: erst wenn die ruhigen Tage vorbei sind; eine neue Warnung hebt es auf', () => {
    const d = ev('hurrgulf', '2020-09-08', '2020-09-10', '2020-09-18');
    assert.deepEqual(on(d, 'NG'), ['2020-09-14 long', '2020-09-21 long']); assert.deepEqual(on(d, 'CL'), ['2020-09-09 short', '2020-09-11 short', '2020-09-21 short']);
    assert.deepEqual(on(ev('hurrgulf', '2020-09-24'), 'NG'), []); assert.deepEqual(on(d, 'GC'), []);
  });
});

describe('Termine', () => {
  const gc = eventLayer(data, 'GC', bars), zc = eventLayer(data, 'ZC', bars);
  it('ohne Kerze am Tag zählt die nächste; vor der ersten und nach der letzten Kerze nichts', () => {
    assert.deepEqual(gc.day(4, 1).map(e => e.date), ['2020-04-10']);
    assert.equal([0, 1, 2, 3, 4, 5, 6].flatMap(i => gc.day(i, 1)).length, 3);
  });
  it('Wichtigkeit je Markt, 0 = aus', () => {
    assert.equal(zc.day(4, 3).length, 0); assert.equal(zc.day(4, 2).length, 1); assert.equal(gc.day(4, 0).length, 0); assert.equal(gc.day(3, 1).length, 0);
  });
  it('Ankündigung in Handelstagen, ohne Werte und Datum', () => {
    assert.deepEqual(gc.ahead(2, 3), [{ in: 2, type: 'jobs', name: 'Arbeitsmarkt', short: 'Jobs', level: 3 }, { in: 4, type: 'fed', name: 'Fed', short: 'Fed', level: 3 }]);
    assert.equal(gc.ahead(2, 3, 1).length, 0); assert.equal(whenText(1), 'morgen'); assert.equal(whenText(3), 'in 3 Handelstagen');
  });
  it('überraschende Zinsschritte werden nie angekündigt', () => {
    assert.equal(gc.ahead(1, 1, 1).length, 0); assert.match(eventLines(gc.day(2, 3)[0])[0], /überraschend/);
  });
  it('Werte nur des eigenen Marktes, mit Vorwert und Vorzeichen', () => {
    assert.deepEqual(eventLines(zc.day(3, 3)[0]), ['WASDE', 'Mais 2.092, zuvor 1.892']);
    assert.deepEqual(eventLines(gc.day(4, 3)[0]), ['Arbeitsmarkt', 'Stellen -701 Tsd, zuvor +275 Tsd', 'Quote 4,4 %, zuvor 3,5 %']);
    assert.match(eventLines(gc.day(6, 3)[0]).at(-1), /geschätzt/);
  });
  it('fehlende Daten und unbekannte Stufe', () => {
    assert.deepEqual(eventLayer(null, 'GC', bars).day(3, 1), []); assert.equal(cleanLevel('x'), 3); assert.equal(cleanLevel(0), 0);
    assert.equal(eventHtml({ name: 'a<b', values: [] }), '<b>a&lt;b</b>');
  });
  it('Hurrikan-Prognosen: nie angekündigt, ohne „überraschend“, eigener Vergleichswert', () => {
    const d = { types: { h: { name: 'Hurrikan', short: 'H', levels: { GC: 3 }, fields: [{ l: 'Wind', u: 'km/h' }, { l: 'Bestand', p: 'Vorjahr' }] } }, events: [['2020-04-08', 'h', [[185, 150], [3, 2]], 4]] };
    const l = eventLayer(d, 'GC', bars);
    assert.equal(l.ahead(1, 1).length, 0); assert.deepEqual(eventLines(l.day(2, 3)[0]), ['Hurrikan', 'Wind 185 km/h, zuvor 150 km/h', 'Bestand 3, Vorjahr 2']);
  });
});
