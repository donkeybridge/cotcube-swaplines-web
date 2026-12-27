// 11. Logarithmic lines (decided 2026-12-25): v3 files carry a space ("lin" | "log"). Log rows store the slope in ln
// units × 1e6 per day; the anchor is the ln of the high/low at the last touch; prices are exp of the line. Everything
// that evaluates a line (price at a day, snapshot, lines in view, signal days) must do so in the line's space.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { decodeRows, priceAt, snapshot, linesInView, signalDays, readHeader, encodeTolerances, decodeTolerance } from '../core.mjs';

// prices grow by 0.2 % per day; lows touch the curve 100·e^(0.002 t) at days 20, 90, 170, otherwise lie 3 % above
const RATE = 0.002, TOUCH = [20, 90, 170];
const bars = Array.from({ length: 260 }, (_, t) => {
  const c = 100 * Math.exp(RATE * t), l = TOUCH.includes(t) ? c : c * 1.03;
  return { d: `d${t}`, o: l * 1.01, h: l * 1.04, l, c: l * 1.02 };
});
const row = ['lr', [20, 70, 80], RATE * 1e6, null]; // rising lower line through the three touches, never broken
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));

describe('Logarithmische Linien', () => {
  it('Dekodierung: Steigung = Rate pro Tag, Anker = ln(Tief) am letzten Punkt, als logarithmisch markiert', () => {
    const [l] = decodeRows([row], { bars, tick: 0.1, space: 'log' });
    assert.equal(l.log, true);
    assert.ok(near(l.m, RATE));
    assert.equal(l.e, 170);
    assert.ok(near(l.p, Math.log(bars[170].l)));
  });
  it('Kurs der Linie an einem Tag = e hoch Linie: trifft die Kurve an allen Berührungen und dazwischen', () => {
    const [l] = decodeRows([row], { bars, tick: 0.1, space: 'log' });
    for (const t of [0, 20, 55, 90, 170, 250]) assert.ok(near(priceAt(l, t), 100 * Math.exp(RATE * t), 1e-9), `Tag ${t}`);
  });
  it('linear bleibt wie bisher (Steigung in Ticks, Anker = Tief)', () => {
    const [l] = decodeRows([['lr', [20, 70, 80], 3.5, null]], { bars, tick: 0.1 });
    assert.equal(l.log, false);
    assert.ok(near(priceAt(l, 160), bars[170].l - 0.35 * 10));
  });
  it('Stichtag: Anker wandert auf den letzten bekannten Punkt, Kurs bleibt auf der Kurve', () => {
    // touches 20, 60, 90, 170: at day 120 three are known, the anchor moves back to day 90
    const [l] = decodeRows([['lr', [20, 40, 30, 80], RATE * 1e6, null]], { bars, tick: 0.1, space: 'log' });
    const s = snapshot(l, 120);
    assert.equal(s.e, 90);
    assert.ok(near(priceAt(s, 120), 100 * Math.exp(RATE * 120), 1e-9));
  });
  it('Linien im Ausschnitt: senkrechtes Aussortieren rechnet mit den Kursen der Kurve', () => {
    const raw = decodeRows([row], { bars, tick: 0.1, space: 'log' });
    const sel = { l: new Set(['q', '1', '5', 's']), s: new Set(['l']), ratio: 0 };
    const lo = 100 * Math.exp(RATE * 200), hi = 100 * Math.exp(RATE * 240);
    assert.equal(linesInView(raw, { N: bars.length, sel, view: { a: 200, b: 240 }, y0: lo * 0.99, y1: hi * 1.01 }).length, 1);
    assert.equal(linesInView(raw, { N: bars.length, sel, view: { a: 200, b: 240 }, y0: hi * 1.2, y1: hi * 1.5 }).length, 0);
  });
  it('Signaltage: Nähe zur logarithmischen Linie (Abstand in Kursen der Kurve)', () => {
    // a dip close to the line after the third touch: day 200 low just 0.1 % above the curve
    const b2 = bars.map(b => ({ ...b }));
    const c200 = 100 * Math.exp(RATE * 200);
    Object.assign(b2[200], { l: c200 * 1.001, o: c200 * 1.01, c: c200 * 1.02, h: c200 * 1.03 });
    const set = { n: 1, l: [['lr', [20, 70, 80], RATE * 1e6, null]] };
    const days = signalDays(set, { bars: b2, tick: 0.1, ratio: 0, space: 'log', from: 'd0', to: 'd999' });
    assert.ok(days.has(200), [...days.keys()].join(','));
  });
  it('v3-Kopfzeile mit Preisraum; eine Toleranz dekodiert für sich', async () => {
    const text = (await encodeTolerances({ 0.031: { n: 1, l: [row] }, 0.061: { n: 0, l: [] } })).replace('{"v":2', '{"v":3,"space":"log"');
    assert.deepEqual(readHeader(text).space, 'log');
    assert.deepEqual((await decodeTolerance(text, 0.031)).l, [row]);
  });
});
