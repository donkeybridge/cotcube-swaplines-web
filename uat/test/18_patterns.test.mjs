// 18. Chart figures as signals: every figure on a hand-made series (long and, upside down, short), near misses, the
// levels of turning points, and that a day's signals never depend on later candles.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { prepare, signalsAt, signalsIn, GROUPS } from '../core/patterns.mjs';
import { addRule, rulesFor } from '../core/rules.mjs';

const flip = b => ({ o: 1000 - b.o, h: 1000 - b.l, l: 1000 - b.h, c: 1000 - b.c });
const K = (o, h, l, c) => ({ o, h, l, c });
// 40 falling candles of range 4 (one point a day) ending with close `end`
const falling = end => Array.from({ length: 40 }, (_, k) => { const c = end + 39 - k; return K(c + 1, c + 2.5, c - 1.5, c); });
const rising = end => Array.from({ length: 40 }, (_, k) => { const c = end - 39 + k; return K(c - 1, c + 1.5, c - 2.5, c); });
const last = (bars, id) => signalsAt(prepare(bars), bars.length - 1, { tick: 0.1, specs: [{ id }] });
function both(id, bars, { trigger, invalid, names }) {
  const [a, ...ra] = last(bars, id), [b, ...rb] = last(bars.map(flip), id);
  assert.ok(a && b, `${id} nicht erkannt`); assert.deepEqual([ra.length, rb.length, a.dir, b.dir], [0, 0, 'long', 'short']);
  if (names) assert.deepEqual([a.name, b.name], names);
  for (const [x, y] of [[a.trigger, trigger], [a.invalid, invalid], [b.trigger, 1000 - trigger], [b.invalid, 1000 - invalid]]) assert.ok(Math.abs(x - y) < 1e-9, `${id}: ${x} statt ${y}`);
}
const none = (id, bars) => assert.deepEqual(last(bars, id), [], `${id} zu Unrecht`);

describe('Kerzenmuster', () => {
  const F = falling(500), R = rising(500);
  it('Hammer / Shooting Star; ohne Abwärts davor nicht', () => {
    const b = K(498, 499.2, 494, 499); both('hammer', [...F, b], { trigger: 499.3, invalid: 493.9, names: ['Hammer', 'Shooting Star'] }); none('hammer', [...R, b]); none('hammer', [...F, K(498, 501, 494, 499)]); });
  it('Inverted Hammer / Hanging Man', () => both('umhammer', [...F, K(498, 503, 497.8, 499)], { trigger: 503.1, invalid: 497.7, names: ['Inverted Hammer', 'Hanging Man'] }));
  it('Doji', () => { both('doji', [...F, K(499, 501, 497, 499.1)], { trigger: 501.1, invalid: 496.9 }); none('doji', [...F, K(498, 501, 497, 499)]); });
  it('Engulfing', () => { both('engulfing', [...F, K(499.8, 503, 499, 502.5)], { trigger: 503.1, invalid: 498.4 }); none('engulfing', [...F, K(500.5, 503, 499, 502.5)]); });
  it('Harami', () => both('harami', [...F, K(500, 500.5, 494, 495), K(496, 498, 495.5, 497.5)], { trigger: 500.6, invalid: 493.9 }));
  it('Piercing / Dark Cloud', () => both('piercing', [...F, K(500, 500.5, 494, 495), K(494.5, 498.5, 494.2, 498)], { trigger: 500.6, invalid: 493.9, names: ['Piercing Line', 'Dark Cloud Cover'] }));
  it('Morning / Evening Star', () => both('stern', [...F, K(500, 500.5, 494, 495), K(494.5, 495, 493, 494), K(494.5, 499, 494, 498.5)], { trigger: 500.6, invalid: 492.9, names: ['Morning Star', 'Evening Star'] }));
  it('Tweezer', () => both('tweezer', [...F, K(498.6, 501, 498.5, 500.5)], { trigger: 502.6, invalid: 498.4 }));
  it('Marubozu', () => { both('marubozu', [...F, K(500, 505, 499.9, 504.9)], { trigger: 505.1, invalid: 499.8 }); none('marubozu', [...F, K(500, 502, 499.9, 501.9)]); });
  it('Three White Soldiers / Black Crows', () => both('soldaten', [...F, K(500, 503.2, 499.5, 503), K(502, 506.2, 501.5, 506), K(505, 509.2, 504.5, 509)], { trigger: 509.3, invalid: 499.4, names: ['Three White Soldiers', 'Three Black Crows'] }));
});

describe('Spannen', () => {
  const R = rising(500);
  it('Innenstab folgt dem Trend', () => both('innenstab', [...R, K(500, 501, 498, 500)], { trigger: 501.6, invalid: 497.4 }));
  it('Außenstab braucht den Schluss jenseits', () => { both('aussenstab', [...R, K(499, 504, 497, 503)], { trigger: 504.1, invalid: 496.9 }); none('aussenstab', [...R, K(499, 504, 497, 501)]); });
  it('NR7', () => { both('nr7', [...R, K(500, 501.5, 499, 501)], { trigger: 501.6, invalid: 498.9 }); none('nr7', [...R, K(500, 503, 499, 501)]); });
  it('Kurslücke', () => both('luecke', [...R, K(504, 506, 503, 505)], { trigger: 506.1, invalid: 501.4 }));
});

// path through turning points, 1 point a day and candles of range 1 (high / low exactly at the corner), after a quiet start
function path(corners, step = 1) {
  const c = [];
  for (let k = 0; k < 30; k++) c.push(corners[0]);
  for (let q = 1; q < corners.length; q++) { const n = Math.max(1, Math.round(Math.abs(corners[q] - corners[q - 1]) / step)); for (let k = 1; k <= n; k++) c.push(corners[q - 1] + (corners[q] - corners[q - 1]) * k / n); }
  return c.map((x, j) => { const top = (c[j - 1] ?? x) <= x && (c[j + 1] ?? x) <= x, low = (c[j - 1] ?? x) >= x && (c[j + 1] ?? x) >= x; return top && !low ? K(x - 0.5, x, x - 1, x - 0.5) : low && !top ? K(x + 0.5, x + 1, x, x + 0.5) : K(x, x + 0.5, x - 0.5, x); });
}
const found = (bars, id) => [...signalsIn(prepare(bars), 0, bars.length - 1, { tick: 0.1, specs: [{ id }] }).values()].flat();
const figure = (id, corners, trigger, invalid, names) => {
  const bars = path(corners), a = found(bars, id).filter(x => x.dir === 'long'), b = found(bars.map(flip), id).filter(x => x.dir === 'short');
  const hit = a.find(x => Math.abs(x.trigger - trigger) < 0.35 && Math.abs(x.invalid - invalid) < 0.35), mir = b.find(x => Math.abs(1000 - x.trigger - trigger) < 0.35);
  assert.ok(hit, `${id} nicht erkannt: ${JSON.stringify(a.map(x => [x.trigger, x.invalid, x.level]))}`); assert.ok(mir, `${id} umgekehrt nicht erkannt`);
  if (names) assert.deepEqual([hit.name, mir.name], names);
};
describe('Figuren aus Wendepunkten', () => {
  it('1-2-3: höheres Tief, Einstieg über 2', () => { figure('123', [530, 500, 515, 507, 512], 515, 507); assert.equal(found(path([530, 500, 515, 497, 505]), '123').filter(x => x.dir === 'long').length, 0); });
  it('1-2-3 auf zwei Ebenen: nur mit höherem Tief der größeren Ebene', () => {
    figure('123e', [560, 500, 540, 515, 530, 523, 528], 530, 523);
    assert.equal(found(path([560, 520, 540, 500, 515, 507, 512]), '123e').filter(x => x.dir === 'long').length, 0);
  });
  it('Doppelboden / Doppeltop', () => { figure('doppel', [530, 500, 515, 501, 506], 515, 500, ['Doppelboden', 'Doppeltop']); assert.equal(found(path([530, 500, 515, 508, 513]), 'doppel').filter(x => x.dir === 'long').length, 0); });
  it('Dreifachboden', () => figure('dreifach', [530, 500, 515, 501, 514, 500, 505], 515, 500));
  it('Schulter-Kopf-Schulter', () => figure('sks', [540, 510, 522, 500, 522, 510, 515], 522, 510, ['Schulter-Kopf-Schulter unten', 'Schulter-Kopf-Schulter oben']));
  it('Dreieck, Keil, Rechteck', () => {
    figure('dreieck', [480, 500, 490, 500, 495, 498], 500, 495, ['Aufsteigendes Dreieck', 'Absteigendes Dreieck']);
    figure('rechteck', [460, 500, 490, 500, 490, 495], 500, 490);
    // neckline falls 10 points in 30 days, the entry day is 21 days after its last high: 510 - 21 / 3
    figure('keil', [470, 520, 500, 510, 493, 497], 503, 493, ['Fallender Keil', 'Steigender Keil']);
  });
  it('symmetrisches Dreieck in Richtung des Trends davor', () => figure('symdreieck', [450, 510, 490, 505, 495, 499], 503.2, 495));
  it('Flagge', () => { const bars = path([500, 501, 500, 512], 2).concat([K(511, 511.5, 510, 510.5), K(510.5, 511, 509.5, 510), K(510, 510.5, 509, 509.5), K(509.5, 510, 508.5, 509), K(509, 510.5, 508.8, 510)]);
    const [x] = found(bars, 'flagge').filter(q => q.day === bars.length - 1); assert.ok(x); assert.equal(x.dir, 'long'); assert.ok(Math.abs(x.invalid - 508.4) < 1e-9); });
  it('Cup and Handle', () => figure('tasse', [480, 520, 500, 520, 515, 518], 520, 515));
});

describe('Kein Blick in die Zukunft', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const bars = []; let p = 500;
  for (let j = 0; j < 900; j++) { const o = p + (rnd() - 0.5) * 2, c = o + (rnd() - 0.5) * 8; bars.push(K(o, Math.max(o, c) + rnd() * 3, Math.min(o, c) - rnd() * 3, c)); p = c; }
  it('Signale eines Tages sind gleich, ob spätere Kerzen da sind oder nicht', () => {
    const all = signalsIn(prepare(bars), 0, 899, { tick: 0.1 }), ids = new Set();
    for (let i = 200; i < 900; i += 7) { const cut = signalsAt(prepare(bars.slice(0, i + 1)), i, { tick: 0.1 }); assert.deepEqual(cut, all.get(i) ?? []); }
    for (const x of [...all.values()].flat()) { ids.add(x.id); assert.ok(x.points.every(([k]) => k <= x.day)); assert.ok(x.dir === 'long' ? x.trigger > x.invalid : x.trigger < x.invalid); }
    assert.ok(ids.size >= 18, `nur ${ids.size} Figuren kamen vor`);
  });
  it('jede Regel hat eine bekannte Gruppe; eigene Figur einsetzbar', () => {
    assert.ok(rulesFor('signal').every(r => GROUPS[r.group] && r.names.length === 2));
    addRule('signal', 't-eigen', { group: 'kerzen', label: 'Test', names: ['A', 'B'], short: ['A', 'B'], fn: c => c.bar(0).c > c.bar(1).h ? { trigger: c.bar(0).h, invalid: c.bar(0).l } : null });
    assert.equal(last([...falling(500), K(500, 510, 499, 509)], 't-eigen')[0].name, 'A');
  });
});
