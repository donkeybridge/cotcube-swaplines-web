// 13. Swaplines upgraded by a chart figure (user, 2026-12-29): the figure is the reason, the break of the line the entry.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { upgradedLines, beforeBreaks, recentFigures } from '../figures.mjs';

// flat candles at 105; rising support through 100 (day 10), 101 (20), 103 (40): 0.1 a day; closes below it on day 60
const N = 80, bars = Array.from({ length: N }, (_, j) => j >= 60 ? { o: 104, h: 104.5, l: 103, c: 103.5 } : { o: 105, h: 106, l: 104, c: 105 });
const L = (more = {}) => ({ s: 'l', d: 'r', t: [10, 20, 40], e: 40, p: 103, m: 0.1, b: 61, log: false, ...more });
const F = (day, more = {}) => ({ name: 'SKS', short: 'SKS', group: 'figuren', dir: 'short', day, from: day - 15, trigger: 104.5, invalid: 107, open: false, ...more });
const opt = { bars, range: 2, ratio: 0.15 };

describe('Linien mit Figur', () => {
  it('Unterstützung unter einer Top-Figur, mit Linienpreis für morgen', () => {
    const [u, ...rest] = upgradedLines([L()], 50, [F(45)], opt);
    assert.equal(rest.length, 0); assert.equal(u.dir, 'short'); assert.ok(Math.abs(u.next - 104.1) < 1e-9); assert.deepEqual(u.figs.map(x => x.name), ['SKS']);
  });
  it('nicht: falsche Richtung, gebrochen, noch nicht bekannt, zu weit weg', () => {
    assert.equal(upgradedLines([L()], 50, [F(45, { dir: 'long', trigger: 107, invalid: 104.5 })], opt).length, 0);
    assert.equal(upgradedLines([L({ d: 'f' })], 50, [F(45)], opt).length, 0);
    assert.equal(upgradedLines([L({ b: 50 })], 50, [F(45)], opt).length, 0);
    assert.equal(upgradedLines([L()], 39, [F(38)], opt).length, 0);
    assert.equal(upgradedLines([L({ p: 100 })], 50, [F(45)], opt).length, 0);
  });
  it('dicht beieinander nur die längste, höchstens zwei je Richtung', () => {
    const near = L({ t: [15, 25, 40], p: 103.1 }), far = L({ p: 102.2 }), third = L({ p: 101.4 });
    assert.deepEqual(upgradedLines([near, L(), far, third], 50, [F(45, { trigger: 104, invalid: 107 })], opt).map(u => u.line.p), [103, 102.2]);
  });
  it('Figuren zählen 20 Tage, wartende Linien und andere Gruppen nicht', () => {
    const at = d => d === 30 ? [F(30), F(30, { group: '123' }), F(30, { open: true })] : [];
    assert.equal(recentFigures(at, 49).length, 1); assert.equal(recentFigures(at, 50).length, 0); assert.equal(recentFigures(at, 29).length, 0);
  });
  it('Sprung auf den Abend vor dem ersten Schluss jenseits der Linie', () => {
    const at = d => d === 50 ? [F(50)] : [];
    assert.deepEqual([...beforeBreaks([L()], at, 30, N - 1, { ...opt, range: () => 2 }).keys()], [59]);
  });
});
