// 10. Stepping the as-of day (phase 3): the step follows the displayed candles (day / week / month), and the
// lines that changed with a step (newly valid, new touch, broken) are reported so the page can highlight them
// until the next step.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getImpl, skipUnless, loadFixture, refSnapshot } from './lib.mjs';

const impl = await getImpl();
const bar = d => ({ d, o: 1, h: 2, l: 0, c: 1 });
// Mon 05.01. .. Fri 09.01., Mon 12.01. .. Fri 16.01., Mon 02.02., Tue 03.02.
const days = ['2015-01-05', '2015-01-06', '2015-01-07', '2015-01-08', '2015-01-09',
  '2015-01-12', '2015-01-13', '2015-01-14', '2015-01-15', '2015-01-16', '2015-02-02', '2015-02-03'].map(bar);

describe(`Schrittweite nach Kerzen (${impl.name})`, () => {
  const need = skipUnless(impl, 'stepAsOf');
  it('Tag: ±1 Handelstag, an den Rändern begrenzt', { skip: need }, () => {
    assert.equal(impl.stepAsOf(days, 3, 1, 'day'), 4);
    assert.equal(impl.stepAsOf(days, 3, -1, 'day'), 2);
    assert.equal(impl.stepAsOf(days, 0, -1, 'day'), 0);
    assert.equal(impl.stepAsOf(days, 11, 1, 'day'), 11);
  });
  it('Woche vorwärts: mitten in der Woche zuerst zum Wochenende, vom Wochenende zum Ende der nächsten Woche', { skip: need }, () => {
    assert.equal(impl.stepAsOf(days, 2, 1, 'week'), 4, 'Mi → Fr derselben Woche');
    assert.equal(impl.stepAsOf(days, 4, 1, 'week'), 9, 'Fr → Fr der nächsten Woche');
    assert.equal(impl.stepAsOf(days, 9, 1, 'week'), 11, 'Fr → letzter Tag der Woche ab 02.02.');
    assert.equal(impl.stepAsOf(days, 11, 1, 'week'), 11, 'am Ende bleibt es');
  });
  it('Woche rückwärts: zum Ende der vorigen Woche', { skip: need }, () => {
    assert.equal(impl.stepAsOf(days, 7, -1, 'week'), 4, 'Mi 14.01. → Fr 09.01.');
    assert.equal(impl.stepAsOf(days, 9, -1, 'week'), 4, 'Fr 16.01. → Fr 09.01.');
    assert.equal(impl.stepAsOf(days, 2, -1, 'week'), 2, 'erste Woche: kein früheres Wochenende → bleibt');
  });
  it('Monat: vorwärts zum Monatsende bzw. Ende des nächsten Monats, rückwärts zum Ende des Vormonats', { skip: need }, () => {
    assert.equal(impl.stepAsOf(days, 3, 1, 'month'), 9);
    assert.equal(impl.stepAsOf(days, 9, 1, 'month'), 11);
    assert.equal(impl.stepAsOf(days, 10, -1, 'month'), 9);
  });
});

describe(`Geänderte Linien je Schritt (${impl.name})`, () => {
  const need = skipUnless(impl, 'decodeRows', 'changedLines');
  const key = l => `${l.s}${l.d}${l.t[0]}${l.m}`;
  // reference: valid at `to`, and (not valid at `from`, or — stepping forward — a touch or the break in (from, to])
  function refChanged(raw, from, to) {
    const out = [];
    for (const l of raw) {
      const now = refSnapshot(l, to);
      if (!now) continue;
      const before = refSnapshot(l, from);
      const lo = Math.min(from, to), hi = Math.max(from, to);
      const moved = to > from && (l.t.some(j => j > lo && j <= hi) || (l.b != null && l.b > lo && l.b <= hi));
      if (!before || moved) out.push(key(l));
    }
    return out.sort();
  }
  for (const sym of ['GC', 'NG', 'SYN']) {
    it(`${sym}: geänderte Linien = Regel für 40 Schritte (Tag, Woche, rückwärts)`, { skip: need }, () => {
      const fx = loadFixture(sym), dev = Object.keys(fx.sets)[0], tol = Object.keys(fx.sets[dev])[0];
      const raw = impl.decodeRows(fx.sets[dev][tol].l, { bars: fx.bars, tick: fx.tick }), N = fx.bars.length;
      for (let k = 0; k < 40; k++) {
        const from = Math.floor(N * (0.2 + 0.6 * k / 40)), to = from + [1, 5, -1, -5][k % 4];
        assert.deepEqual(impl.changedLines(raw, from, to).map(key).sort(), refChanged(raw, from, to), `${from} → ${to}`);
      }
    });
  }
  it('gleicher Tag: nichts geändert', { skip: need }, () => {
    const fx = loadFixture('GC'), dev = Object.keys(fx.sets)[0], tol = Object.keys(fx.sets[dev])[0];
    const raw = impl.decodeRows(fx.sets[dev][tol].l, { bars: fx.bars, tick: fx.tick });
    assert.deepEqual(impl.changedLines(raw, 1000, 1000), []);
  });
});
