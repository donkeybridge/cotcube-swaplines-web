// 18. A line is shown from the day it was found: the finder lays it exactly through its last touch (user, 2026-12-30).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decodeRows, snapshot, linesInView, signalDays, changedLines } from '../core.mjs';
import { beforeBreaks } from '../figures.mjs';

const N = 260, bars = Array.from({ length: N }, (_, i) => ({ d: new Date(Date.UTC(2015, 0, 1 + i)).toISOString().slice(0, 10), o: 100, h: 101, l: 99, c: 100 }));
const row = (sd, t, m, b = null) => [sd, t.map((x, k) => k ? x - t[k - 1] : x), m, b];
const T = [20, 60, 100, 150], sel = { l: new Set(['s', 'q', '1', '5']), s: new Set(['u', 'l']), ratio: 0 };

describe('Linie erst ab ihrer Entdeckung', () => {
  const [l] = decodeRows([row('uf', T, -0.01)], { bars, tick: 1 }), [old] = decodeRows([row('uf', T, -0.01)], { bars, tick: 1, early: true });
  it('am Tag vor der letzten Berührung unsichtbar, an ihr sichtbar', () => {
    assert.equal(l.known, 150); assert.equal(snapshot(l, 149), null); assert.deepEqual(snapshot(l, 150).t, T);
  });
  it('alte Regel für alte Konten: ab der dritten Berührung', () => {
    assert.equal(old.known, undefined); assert.deepEqual(snapshot(old, 100).t, [20, 60, 100]);
  });
  it('waagerechte Linie: ab der zweiten Berührung auf genau ihrem Preis, frühestens mit drei Punkten', () => {
    const b2 = bars.map((b, i) => i === 60 ? { ...b, h: 100.9 } : b), [f] = decodeRows([row('uf', T, 0)], { bars: b2, tick: 1 });
    assert.equal(f.known, 100); assert.equal(snapshot(f, 99), null); assert.deepEqual(snapshot(f, 120).t, [20, 60, 100]);
  });
  it('Ansicht, Schritt und Signale folgen derselben Regel', () => {
    const at = asOf => linesInView([l], { asOf, N, sel, view: { a: 0, b: asOf }, lastBar: asOf }).length;
    assert.deepEqual([at(149), at(150), at(200)], [0, 1, 1]);
    assert.equal(changedLines([l], 148, 149).length, 0); assert.equal(changedLines([l], 149, 150).length, 1);
    const days = o => [...signalDays({ l: [row('uf', T, -0.001)] }, { bars, tick: 1, ratio: 0, from: '2015-01-01', to: '2015-12-31', ...o }).keys()];
    assert.ok(Math.min(...days({})) === 150, String(days({}))); assert.ok(Math.min(...days({ early: true })) < 150);
  });
  it('Sprung vor den Bruch nie vor die Entdeckung', () => {
    const b2 = bars.map((b, i) => i >= 120 && i < 140 ? { ...b, h: 104, c: 103 } : b), [x] = decodeRows([row('uf', T, -0.001)], { bars: b2, tick: 1 });
    const fig = d => d === 118 ? [{ name: 'W', group: 'figuren', dir: 'long', day: 118, trigger: 101, invalid: 97, open: false }] : [];
    assert.equal([...beforeBreaks([x], fig, 0, N - 1, { bars: b2, range: () => 2, ratio: 0 }).keys()].filter(d => d < 150).length, 0);
  });
});
