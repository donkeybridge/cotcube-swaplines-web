// 9. Chart UI logic (phase 3): display candles per week/month, detail level by zoom, favourites in the
// market dropdown, settings with favourites. Display only — calculations stay on daily bars.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getImpl, skipUnless, loadFixture } from './lib.mjs';
import { DEFAULTS } from './06_settings.test.mjs';

const impl = await getImpl();
const bar = (d, o, h, l, c) => ({ d, o, h, l, c });

describe(`Anzeige-Kerzen (${impl.name})`, () => {
  const need = skipUnless(impl, 'aggregateBars');
  // Mon 2015-01-05 .. Fri 2015-01-16 plus Mon 2015-02-02: two full weeks, one bar in February
  const days = [
    bar('2015-01-05', 10, 12, 9, 11), bar('2015-01-06', 11, 15, 10, 14), bar('2015-01-07', 14, 14, 8, 9),
    bar('2015-01-08', 9, 10, 7, 8), bar('2015-01-09', 8, 9, 6, 7),
    bar('2015-01-12', 7, 20, 7, 19), bar('2015-01-16', 19, 21, 18, 20),
    bar('2015-02-02', 20, 22, 5, 6),
  ];
  it('Woche: Eröffnung des ersten Tags, Hoch/Tief der Woche, Schluss des letzten Tags', { skip: need }, () => {
    const w = impl.aggregateBars(days, 'week');
    assert.deepEqual(w.map(x => [x.d, x.o, x.h, x.l, x.c]), [
      ['2015-01-05', 10, 15, 6, 7], ['2015-01-12', 7, 21, 7, 20], ['2015-02-02', 20, 22, 5, 6]]);
  });
  it('Woche: jede Anzeige-Kerze kennt ihre Tagesbars (Index erster/letzter Tag)', { skip: need }, () => {
    const w = impl.aggregateBars(days, 'week');
    assert.deepEqual(w.map(x => [x.i0, x.i1]), [[0, 4], [5, 6], [7, 7]]);
  });
  it('Monat: Januar und Februar getrennt', { skip: need }, () => {
    const m = impl.aggregateBars(days, 'month');
    assert.deepEqual(m.map(x => [x.d, x.o, x.h, x.l, x.c, x.i0, x.i1]), [
      ['2015-01-05', 10, 21, 6, 20, 0, 6], ['2015-02-02', 20, 22, 5, 6, 7, 7]]);
  });
  it('Tag: unverändert, Index = Tag', { skip: need }, () => {
    const t = impl.aggregateBars(days, 'day');
    assert.equal(t.length, days.length);
    t.forEach((x, k) => assert.deepEqual([x.d, x.o, x.h, x.l, x.c, x.i0, x.i1], [days[k].d, days[k].o, days[k].h, days[k].l, days[k].c, k, k]));
  });
  it('Jahreswechsel: Woche über Silvester bleibt eine Woche (Mo 29.12.2014 – Fr 02.01.2015)', { skip: need }, () => {
    const x = [bar('2014-12-29', 1, 2, 1, 2), bar('2014-12-31', 2, 3, 1, 3), bar('2015-01-02', 3, 4, 2, 4)];
    assert.equal(impl.aggregateBars(x, 'week').length, 1);
    assert.equal(impl.aggregateBars(x, 'month').length, 2);
  });
  it('echte Daten (GC): Summe der Wochen deckt jeden Tag genau einmal ab, Hoch/Tief stimmen', { skip: need }, () => {
    const fx = loadFixture('GC'), w = impl.aggregateBars(fx.bars, 'week');
    let next = 0;
    for (const x of w) {
      assert.equal(x.i0, next);
      const seg = fx.bars.slice(x.i0, x.i1 + 1);
      assert.equal(x.h, Math.max(...seg.map(b => b.h)));
      assert.equal(x.l, Math.min(...seg.map(b => b.l)));
      next = x.i1 + 1;
    }
    assert.equal(next, fx.bars.length);
  });
});

describe(`Ansichtsstufe nach Zoom (${impl.name})`, () => {
  const need = skipUnless(impl, 'detailLevel');
  const lod = { week: 250, month: 1250 };
  it('bis 250 Tage: Tag, alle Längen wählbar', { skip: need }, () => {
    assert.deepEqual(impl.detailLevel(250, lod), { unit: 'day', locked: [] });
  });
  it('über 250 Tage: Woche, „< 3 M“ gesperrt', { skip: need }, () => {
    assert.deepEqual(impl.detailLevel(251, lod), { unit: 'week', locked: ['s'] });
  });
  it('über 1250 Tage: Monat, „< 3 M“ und „3 M–1 J“ gesperrt', { skip: need }, () => {
    assert.deepEqual(impl.detailLevel(1251, lod), { unit: 'month', locked: ['s', 'q'] });
  });
  it('gesperrte Längen fallen aus der wirksamen Auswahl, die eigene Auswahl bleibt erhalten', { skip: skipUnless(impl, 'detailLevel', 'effectiveLengths') }, () => {
    const mine = new Set(['s', 'q', '1']);
    assert.deepEqual([...impl.effectiveLengths(mine, impl.detailLevel(2000, lod))].sort(), ['1']);
    assert.deepEqual([...impl.effectiveLengths(mine, impl.detailLevel(100, lod))].sort(), ['1', 'q', 's']);
    assert.deepEqual([...mine].sort(), ['1', 'q', 's'], 'Auswahl unverändert');
  });
});

describe(`Favoriten im Markt-Dropdown (${impl.name})`, () => {
  const need = skipUnless(impl, 'groupMarkets');
  const markets = [
    { sym: 'GC', name: 'Gold', cat: 'Metalle' }, { sym: 'SI', name: 'Silver', cat: 'Metalle' },
    { sym: 'ZC', name: 'Corn', cat: 'Getreide' }, { sym: 'ES', name: 'E-mini S&P', cat: 'Indizes' },
  ];
  it('ohne Favoriten keine Gruppe „Favoriten“, Kategorien alphabetisch, Märkte nach Name', { skip: need }, () => {
    const g = impl.groupMarkets(markets, []);
    assert.deepEqual(g.map(x => x.label), ['Getreide', 'Indizes', 'Metalle']);
    assert.deepEqual(g[2].markets.map(m => m.sym), ['GC', 'SI']);
  });
  it('ab dem ersten Favoriten steht „Favoriten“ ganz oben, Märkte bleiben zusätzlich in ihrer Kategorie', { skip: need }, () => {
    const g = impl.groupMarkets(markets, ['ZC', 'GC']);
    assert.equal(g[0].label, 'Favoriten');
    assert.deepEqual(g[0].markets.map(m => m.sym).sort(), ['GC', 'ZC']);
    assert.deepEqual(g.slice(1).map(x => x.label), ['Getreide', 'Indizes', 'Metalle']);
    assert.ok(g.find(x => x.label === 'Metalle').markets.some(m => m.sym === 'GC'));
  });
  it('unbekannte Favoriten (Markt nicht mehr vorhanden) werden ignoriert', { skip: need }, () => {
    assert.deepEqual(impl.groupMarkets(markets, ['XX']).map(x => x.label), ['Getreide', 'Indizes', 'Metalle']);
  });
  it('Favorit umschalten: an, aus, keine Doppelten', { skip: skipUnless(impl, 'toggleFavorite') }, () => {
    let f = [];
    f = impl.toggleFavorite(f, 'GC'); f = impl.toggleFavorite(f, 'ZC'); f = impl.toggleFavorite(f, 'GC');
    assert.deepEqual(f, ['ZC']);
    assert.deepEqual(impl.toggleFavorite(impl.toggleFavorite([], 'NG'), 'NG'), []);
  });
});

describe(`Einstellungen mit Favoriten und Ansichtsstufen (${impl.name})`, () => {
  const need = skipUnless(impl, 'loadSettings', 'saveSettings');
  const store = () => { const data = {}; return { getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = String(v); } }; };
  const defaults = { ...DEFAULTS, favorites: [], lod: { week: 250, month: 1250 } };
  it('Favoriten werden gespeichert und wieder geladen', { skip: need }, () => {
    const s = store();
    impl.saveSettings(s, { ...defaults, favorites: ['GC', 'ZC'] });
    assert.deepEqual(impl.loadSettings(s, defaults).favorites, ['GC', 'ZC']);
  });
  it('ältere gespeicherte Einstellungen ohne Favoriten → leere Favoriten, Rest bleibt', { skip: need }, () => {
    const s = store();
    impl.saveSettings(s, { ...DEFAULTS, tol: 10 });
    const got = impl.loadSettings(s, defaults);
    assert.deepEqual(got.favorites, []);
    assert.equal(got.tol, 10);
    assert.deepEqual(got.lod, { week: 250, month: 1250 });
  });
});
