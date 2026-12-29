// Chart figures as signals: Japanese candles, spans (inside / outside bar, NR7, gap), 1-2-3 and American figures.
// Every figure is an exchangeable rule of kind "signal" (rules.mjs) written for the long side only: for the short side
// it sees the same candles upside down, so hammer and shooting star are one definition. A figure is reported on the day
// it can be recognised (a turning point needs the candles after it), never earlier.
//
//   addRule('signal', id, { group, names: [long, short], short: [long, short], params, fn: (ctx, params) => hit | [hits] | null })
//   ctx: bar(k) candle k days back; range = average daily range of the 20 days before today; tick
//        body(k), up(k) / down(k) = short trend at that candle; piv(level, n) = nth last known turning point
//        { k days back, p price, hi, fresh: recognised today, since: recognised so many days ago }
//   hit: { trigger, invalid, points: [[k, price], …], level?, line?, open? }: entry beyond trigger, wrong beyond invalid;
//        line: [[k, price], [k, price]] = the line whose break is the entry; open: still waiting for the entry (trigger is
//        tomorrow's price), reported every day until it happens
//
// Turning points on three levels: a high counts once price has come back from it by 1.5 / 3 / 6 average daily ranges.
import { addRule, rulesFor, ruleSpec } from './rules.mjs';

export const LEVELS = [1.5, 3, 6], LEVEL_NAMES = ['klein', 'mittel', 'groß'];
export const GROUPS = { kerzen: 'Kerzen', spannen: 'Spannen', '123': '1-2-3', figuren: 'Figuren' };
const FAR = 90; // trading days a figure of the smallest level may span; larger levels × 3 and × 9

// --- preparation: ranges and turning points of a series -------------------------------------------------------------
function turningPoints(bars, R, factor) {
  const out = [], count = new Int32Array(bars.length);
  let dir = 0, hi = 0, lo = 0; // dir 1: leg up (looking for a high)
  for (let j = 1; j < bars.length; j++) {
    const b = bars[j], x = factor * R[j];
    if (R[j] > 0) {
      if (dir === 0) { // before the first turning point: both extremes are open
        if (b.h > bars[hi].h) hi = j;
        if (b.l < bars[lo].l) lo = j;
        if (bars[hi].h - bars[lo].l >= x && hi !== lo) {
          if (lo < hi) { out.push({ i: lo, p: bars[lo].l, hi: false, at: j }); dir = 1; }
          else { out.push({ i: hi, p: bars[hi].h, hi: true, at: j }); dir = -1; }
        }
      } else if (dir > 0) {
        if (b.h > bars[hi].h) hi = j;
        else if (b.l <= bars[hi].h - x) { out.push({ i: hi, p: bars[hi].h, hi: true, at: j }); dir = -1; lo = j; }
      } else if (b.l < bars[lo].l) lo = j;
      else if (b.h >= bars[lo].l + x) { out.push({ i: lo, p: bars[lo].l, hi: false, at: j }); dir = 1; hi = j; }
    } else { hi = lo = j; }
    count[j] = out.length;
  }
  return { out, count };
}
export function prepare(bars) {
  const N = bars.length, R = new Float64Array(N);
  let s = 0;
  for (let j = 0; j < N; j++) { // average of the 20 candles before j
    if (j >= 20) R[j] = Math.max(0, s / 20) > 1e-9 * bars[j].c ? s / 20 : 0;
    s += bars[j].h - bars[j].l; if (j >= 20) s -= bars[j - 20].h - bars[j - 20].l;
  }
  const flipped = bars.map(b => ({ o: -b.o, h: -b.l, l: -b.h, c: -b.c }));
  return { bars, flipped, R, turns: LEVELS.map(f => turningPoints(bars, R, f)) };
}

// what a rule sees on day i, for the long side (g = 1) or upside down (g = -1)
function contextOf(pre, i, g, tick) {
  const src = g > 0 ? pre.bars : pre.flipped, bar = k => k >= 0 ? src[i - k] : undefined;
  const mean = k => { let s = 0; for (let q = k; q < k + 10; q++) s += bar(q).c; return s / 10; };
  return { bar, tick, range: pre.R[i], body: k => bar(k).c - bar(k).o,
    down: k => i - k >= 10 && bar(k).c < mean(k) && bar(k).c < bar(k + 5).c,
    up: k => i - k >= 10 && bar(k).c > mean(k) && bar(k).c > bar(k + 5).c,
    piv: (level, n) => { const t = pre.turns[level], x = t.out[t.count[i] - 1 - n]; return x ? { k: i - x.i, p: g * x.p, hi: g > 0 ? x.hi : !x.hi, fresh: x.at === i, since: i - x.at } : undefined; } };
}

// points 1, 2, 3 as they stand on the evening of day i: the last high known (2), the low before it (1) and the lowest price
// since (3), prices of the long side (short: upside down). null when 3 is not above 1.
export function oneTwoThreeAt(pre, i, long, level = 0) {
  const g = long ? 1 : -1, c = contextOf(pre, i, g, 0), n = c.piv(level, 0)?.hi ? 0 : 1, two = c.piv(level, n), one = c.piv(level, n + 1);
  if (!two || !one || !two.k) return null;
  let k3 = 0; for (let k = 0; k < two.k; k++) if (c.bar(k).l < c.bar(k3).l) k3 = k;
  const p3 = c.bar(k3).l;
  return p3 > one.p && p3 < two.p ? [[i - one.k, g * one.p], [i - two.k, g * two.p], [i - k3, g * p3]] : null;
}

const cleanSpecs = specs => (specs ?? rulesFor('signal').map(r => ({ id: r.id }))).map(s => ruleSpec('signal', s));
// all signals of day i: [{ id, name, short, group, dir, day, from, trigger, invalid, points: [[bar index, price]], level }]
export function signalsAt(pre, i, { tick = 0, specs = null } = {}) {
  return at(pre, i, tick, cleanSpecs(specs), new Map(rulesFor('signal').map(r => [r.id, r])));
}
function at(pre, i, tick, specs, rules) {
  const out = [];
  if (i < 30 || !(pre.R[i] > 0)) return out;
  for (const g of [1, -1]) {
    const ctx = contextOf(pre, i, g, tick);
    for (const s of specs) {
      const r = rules.get(s.id), hits = [r.fn(ctx, s)].flat();
      for (const h of hits) {
        if (!h || !(h.trigger > h.invalid)) continue;
        const points = (h.points ?? [[0, h.trigger]]).map(([k, p]) => [i - k, g * p]), side = g > 0 ? 0 : 1;
        out.push({ id: r.id, group: r.group, name: r.names?.[side] ?? r.label, short: r.short?.[side] ?? r.id, dir: g > 0 ? 'long' : 'short', day: i,
          from: Math.min(...points.map(x => x[0])), trigger: g * h.trigger, invalid: g * h.invalid, points, level: h.level ?? null,
          line: h.line ? h.line.map(([k, p]) => [i - k, g * p]) : null, open: !!h.open });
      }
    }
  }
  return out;
}
export function signalsIn(pre, a, b, { tick = 0, specs = null } = {}) {
  const list = cleanSpecs(specs), rules = new Map(rulesFor('signal').map(r => [r.id, r])), out = new Map();
  for (let i = Math.max(0, a); i <= Math.min(b, pre.bars.length - 1); i++) { const x = at(pre, i, tick, list, rules); if (x.length) out.set(i, x); }
  return out;
}

// --- Japanese candles (1–3 days) --------------------------------------------------------------------------------------
const span = b => b.h - b.l, upper = b => b.h - Math.max(b.o, b.c), lower = b => Math.min(b.o, b.c) - b.l;
// entry above the high of the last n candles, wrong below their low
const candle = (c, n) => { let h = -Infinity, l = Infinity; for (let k = 0; k < n; k++) { h = Math.max(h, c.bar(k).h); l = Math.min(l, c.bar(k).l); } return { trigger: h + c.tick, invalid: l - c.tick, points: [[n - 1, l], [0, l]] }; };
const kerze = (id, names, short, params, n, test) => addRule('signal', id, { group: 'kerzen', label: names.join(' / '), names, short, params, fn: (c, p) => test(c, p) ? candle(c, n) : null });
const P = (label, value, step = 0.05, min = 0) => ({ label, value, step, min });

kerze('hammer', ['Hammer', 'Shooting Star'], ['Ha', 'SS'], { docht: P('Docht mindestens × Körper', 2, 0.5), rest: P('Gegendocht höchstens (Anteil)', 0.15) }, 1,
  (c, p) => { const b = c.bar(0); return c.down(1) && span(b) >= 0.7 * c.range && lower(b) >= p.docht * Math.abs(c.body(0)) && lower(b) >= 0.55 * span(b) && upper(b) <= p.rest * span(b); });
kerze('umhammer', ['Inverted Hammer', 'Hanging Man'], ['IH', 'HM'], { docht: P('Docht mindestens × Körper', 2, 0.5), rest: P('Gegendocht höchstens (Anteil)', 0.15) }, 1,
  (c, p) => { const b = c.bar(0); return c.down(1) && span(b) >= 0.7 * c.range && upper(b) >= p.docht * Math.abs(c.body(0)) && upper(b) >= 0.55 * span(b) && lower(b) <= p.rest * span(b); });
kerze('doji', ['Doji nach Abwärts', 'Doji nach Aufwärts'], ['Do', 'Do'], { koerper: P('Körper höchstens (Anteil)', 0.08, 0.01) }, 1,
  (c, p) => { const b = c.bar(0); return c.down(1) && span(b) >= 0.5 * c.range && Math.abs(c.body(0)) <= p.koerper * span(b); });
kerze('engulfing', ['Bullish Engulfing', 'Bearish Engulfing'], ['En', 'En'], { gross: P('Körper mindestens Tagesspannen', 0.5) }, 2,
  (c, p) => c.down(1) && c.body(1) < 0 && c.body(0) >= p.gross * c.range && c.bar(0).o <= c.bar(1).c && c.bar(0).c >= c.bar(1).o && c.body(0) > -c.body(1));
kerze('harami', ['Bullish Harami', 'Bearish Harami'], ['Hi', 'Hi'], { gross: P('erster Körper mindestens Tagesspannen', 0.6), klein: P('zweiter höchstens (Anteil)', 0.5) }, 2,
  (c, p) => c.down(1) && -c.body(1) >= p.gross * c.range && c.body(0) > 0 && c.body(0) <= -p.klein * c.body(1) && c.bar(0).o >= c.bar(1).c && c.bar(0).c <= c.bar(1).o);
kerze('piercing', ['Piercing Line', 'Dark Cloud Cover'], ['PL', 'DC'], { gross: P('erster Körper mindestens Tagesspannen', 0.5) }, 2,
  (c, p) => c.down(1) && -c.body(1) >= p.gross * c.range && c.bar(0).o <= c.bar(1).c && c.bar(0).c > (c.bar(1).o + c.bar(1).c) / 2 && c.bar(0).c < c.bar(1).o);
kerze('stern', ['Morning Star', 'Evening Star'], ['MS', 'ES'], { gross: P('erster Körper mindestens Tagesspannen', 0.5), klein: P('Stern höchstens (Anteil)', 0.35) }, 3,
  (c, p) => { const a = c.bar(2), m = c.bar(1), b = c.bar(0); return c.down(2) && -c.body(2) >= p.gross * c.range && Math.abs(c.body(1)) <= -p.klein * c.body(2) &&
    Math.max(m.o, m.c) <= a.c + 0.1 * c.range && c.body(0) > 0 && b.c > (a.o + a.c) / 2; });
kerze('tweezer', ['Tweezer Bottom', 'Tweezer Top'], ['TB', 'TT'], { gleich: P('Abstand höchstens Tagesspannen', 0.05, 0.01) }, 2,
  (c, p) => c.down(1) && c.body(1) < 0 && c.body(0) > 0 && Math.abs(c.bar(0).l - c.bar(1).l) <= p.gleich * c.range);
kerze('marubozu', ['Marubozu weiß', 'Marubozu schwarz'], ['Ma', 'Ma'], { koerper: P('Körper mindestens (Anteil)', 0.9) }, 1,
  (c, p) => c.body(0) >= p.koerper * span(c.bar(0)) && span(c.bar(0)) >= c.range);
kerze('soldaten', ['Three White Soldiers', 'Three Black Crows'], ['3S', '3C'], { gross: P('Körper mindestens Tagesspannen', 0.4) }, 3,
  (c, p) => [0, 1, 2].every(k => c.body(k) >= p.gross * c.range && upper(c.bar(k)) <= 0.25 * span(c.bar(k))) &&
    [0, 1].every(k => c.bar(k).c > c.bar(k + 1).c && c.bar(k).o >= c.bar(k + 1).o && c.bar(k).o <= c.bar(k + 1).c + 0.1 * c.range));

// --- spans; without a direction of their own they follow the short trend ----------------------------------------------
const spanne = (id, names, short, params, fn) => addRule('signal', id, { group: 'spannen', label: names[0].replace(/ (long|auf)$/, ''), names, short, params, fn });
spanne('innenstab', ['Innenstab long', 'Innenstab short'], ['In', 'In'], {}, c => c.up(0) && c.bar(0).h <= c.bar(1).h && c.bar(0).l >= c.bar(1).l ? candle(c, 2) : null);
spanne('aussenstab', ['Außenstab long', 'Außenstab short'], ['Au', 'Au'], {}, c => c.bar(0).h > c.bar(1).h && c.bar(0).l < c.bar(1).l && c.bar(0).c > c.bar(1).h ? candle(c, 1) : null);
spanne('nr7', ['NR7 long', 'NR7 short'], ['N7', 'N7'], { tage: P('engste Spanne aus Tagen', 7, 1, 2) }, (c, p) => {
  if (!c.up(0) || !(span(c.bar(0)) > 0)) return null;
  for (let k = 1; k < p.tage; k++) if (!c.bar(k) || span(c.bar(k)) <= span(c.bar(0))) return null;
  return candle(c, 1); });
spanne('luecke', ['Kurslücke auf', 'Kurslücke ab'], ['Lü', 'Lü'], { gross: P('Lücke mindestens Tagesspannen', 0.25) }, (c, p) => c.bar(0).l - c.bar(1).h >= p.gross * c.range
  ? { trigger: c.bar(0).h + c.tick, invalid: c.bar(1).h - c.tick, points: [[1, c.bar(1).h], [0, c.bar(0).l]] } : null);

// --- figures from turning points ------------------------------------------------------------------------------------
// the last n turning points of a level, oldest first, when the newest is a low recognised today (else null)
function legs(c, level, n) {
  const a = [];
  for (let k = n - 1; k >= 0; k--) { const x = c.piv(level, k); if (!x) return null; a.push(x); }
  const last = a[n - 1];
  return last.fresh && !last.hi && a[0].k <= FAR * 3 ** level ? a : null;
}
const pts = a => a.map(x => [x.k, x.p]);
const figur = (id, names, short, params, fn, group = 'figuren') => addRule('signal', id, { group, label: names.join(' / '), names, short, params,
  fn: (c, p) => LEVELS.map((_, level) => { const h = fn(c, p, level); return h && c.bar(0).h < h.trigger ? { ...h, level } : null; }) });
// line through two points at k days back (k = -1: tomorrow)
const lineAt = (a, b, k) => b.p + (b.p - a.p) / (a.k - b.k) * (b.k - k);

// 1 low, 2 high, then falling: entry at the break of the line from 2 over the later highs, wrong below the low since 2
// (= 3). The line needs a second touch, a lower high that price has turned away from. A horizontal line is the entry at 2 itself. Broken = close beyond the line; a wick through it is one more touch
// and the line moves with it (schluss 0: the first wick already counts). While the line holds, the figure is open with
// tomorrow's line price.
addRule('signal', '123l', { group: '123', label: '1-2-3 Linienbruch', names: ['1-2-3 long, Bruch der Linie ab 2', '1-2-3 short, Bruch der Linie ab 2'], short: ['123', '123'],
  params: { min: P('Rücklauf mindestens (Anteil)', 0.2), max: P('Rücklauf höchstens (Anteil)', 0.95), tage: P('Tage seit Punkt 2 mindestens', 4, 1, 2), schluss: P('Bruch per Schlusskurs (0 = schon Docht)', 1, 1) },
  fn: (c, p) => LEVELS.flatMap((_, level) => {
    // every high that has not been exceeded since may be point 2 (later, lower highs lie on or under its line);
    // of several broken (or several waiting) lines the oldest counts, it is the longest
    let broken = null, open = null, top = -Infinity;
    for (let n = c.piv(level, 0)?.hi ? 0 : 1; ; n += 2) {
      const two = c.piv(level, n), one = c.piv(level, n + 1);
      if (!two || !one || two.k > FAR * 3 ** level) return [broken, open];
      if (two.p < top) continue;
      top = two.p;
      const h = lineBreak(c, p, level, one, two);
      if (h?.open) open = h; else if (h) broken = h;
    }
  }) });
function lineBreak(c, p, level, one, two) {
  let low = Infinity, kl = 0, slope = -Infinity, kt = -1, armed = false; // kt: candle of the touch that sets the line
  const at = k => two.p + slope * (two.k - k), ready = () => { const back = (two.p - low) / (two.p - one.p); return low > one.p && back >= p.min && back <= p.max; };
  // armed once the setting touch was a high of its own, known before day k; later wicks only move the line
  const touched = k => armed ||= kt > k + 1 && two.k - kt >= 2 && c.bar(kt).h >= c.bar(kt + 1).h && c.bar(kt).h > c.bar(kt - 1).h;
  const hit = (k, more) => ({ trigger: at(k) + c.tick, invalid: low - c.tick, points: [[one.k, one.p], [two.k, two.p], [kl, low]], line: [[two.k, two.p], [k, at(k)]], level, ...more });
  const deeper = (b, k) => { if (b.l < low) { low = b.l; kl = k; } };
  for (let k = two.k - 1; k >= 0; k--) {
    const b = c.bar(k), old = k < two.since && two.k - k >= p.tage;
    if (p.schluss) { if (b.l <= one.p) return null; deeper(b, k); }
    if (old && touched(k) && ready() && (p.schluss ? b.c >= at(k) + c.tick : b.h >= at(k) + c.tick && c.bar(k + 1).c < at(k))) return k === 0 ? hit(0) : null; // first break counts
    if (b.l <= one.p || b.h >= two.p + c.tick) return null;
    deeper(b, k);
    const m = Math.min(0, (b.h - two.p) / (two.k - k));
    if (m >= slope) { slope = m; kt = k; }
  }
  return two.k + 1 >= p.tage && touched(-1) && ready() && c.bar(0).c < at(-1) ? hit(-1, { open: true }) : null;
}

// the same three points with the entry above 2 whatever the line does, reported once 3 is recognised
const oneTwoThree = (c, p, level) => {
  const a = legs(c, level, 3);
  if (!a || !(a[2].p > a[0].p)) return null;
  const back = (a[1].p - a[2].p) / (a[1].p - a[0].p);
  return back >= p.min && back <= p.max ? { trigger: a[1].p + c.tick, invalid: a[2].p - c.tick, points: pts(a) } : null;
};
const RET = { min: P('Rücklauf mindestens (Anteil)', 0.2), max: P('Rücklauf höchstens (Anteil)', 0.95) };
figur('123', ['1-2-3 long, waagerecht an 2', '1-2-3 short, waagerecht an 2'], ['123–', '123–'], RET, oneTwoThree, '123');
// the same while the next larger level also stands on a higher low that still holds
figur('123e', ['1-2-3 long, waagerecht an 2, zwei Ebenen', '1-2-3 short, waagerecht an 2, zwei Ebenen'], ['123²', '123²'], RET, (c, p, level) => {
  const h = level + 1 < LEVELS.length ? oneTwoThree(c, p, level) : null;
  if (!h) return null;
  const x = [0, 1, 2, 3].map(n => c.piv(level + 1, n)).filter(q => q && !q.hi); // the last two lows of the larger level
  if (x.length < 2 || !(x[0].p > x[1].p)) return null;
  for (let k = x[0].k - 1; k >= 0; k--) if (c.bar(k).l < x[0].p) return null;
  return h;
}, '123');

figur('doppel', ['Doppelboden', 'Doppeltop'], ['W', 'M'], { gleich: P('Abstand höchstens (Anteil der Höhe)', 0.15) }, (c, p, level) => {
  const a = legs(c, level, 4);
  if (!a) return null;
  const [h0, l1, h1, l2] = a, height = h1.p - Math.min(l1.p, l2.p);
  return h0.p > h1.p && Math.abs(l1.p - l2.p) <= p.gleich * height ? { trigger: h1.p + c.tick, invalid: Math.min(l1.p, l2.p) - c.tick, points: pts([l1, h1, l2]) } : null;
});
figur('dreifach', ['Dreifachboden', 'Dreifachtop'], ['3W', '3M'], { gleich: P('Abstand höchstens (Anteil der Höhe)', 0.2) }, (c, p, level) => {
  const a = legs(c, level, 6);
  if (!a) return null;
  const [h0, l1, h1, l2, h2, l3] = a, lows = [l1.p, l2.p, l3.p], top = Math.max(h1.p, h2.p), low = Math.min(...lows);
  return h0.p > top && Math.max(...lows) - low <= p.gleich * (top - low) ? { trigger: top + c.tick, invalid: low - c.tick, points: pts([l1, h1, l2, h2, l3]) } : null;
});
// left shoulder, head, right shoulder; entry above the neckline (its value tomorrow), wrong below the right shoulder
figur('sks', ['Schulter-Kopf-Schulter unten', 'Schulter-Kopf-Schulter oben'], ['iSKS', 'SKS'], { kopf: P('Kopf tiefer mindestens (Anteil)', 0.2), schulter: P('Schultern ungleich höchstens (Anteil)', 0.35) }, (c, p, level) => {
  const a = legs(c, level, 6);
  if (!a) return null;
  const [h0, s1, n1, head, n2, s2] = a, height = (n1.p + n2.p) / 2 - head.p, neck = lineAt(n1, n2, -1);
  return h0.p > n1.p && Math.min(s1.p, s2.p) - head.p >= p.kopf * height && Math.abs(s1.p - s2.p) <= p.schulter * height && Math.abs(n1.p - n2.p) <= 0.5 * height
    ? { trigger: neck + c.tick, invalid: s2.p - c.tick, points: pts([s1, n1, head, n2, s2]) } : null;
});
// two highs and two lows; flat = the two differ by less than `flach` of the figure's height
const FLAT = { flach: P('waagerecht bis (Anteil der Höhe)', 0.15) };
function frame(c, p, level) {
  const a = legs(c, level, 5);
  if (!a) return null;
  const [l0, h1, l1, h2, l2] = a, height = Math.max(h1.p, h2.p) - Math.min(l1.p, l2.p), kind = d => Math.abs(d) <= p.flach * height ? 0 : Math.sign(d);
  const top = lineAt(h1, h2, -1), bottom = lineAt(l1, l2, -1);
  if (!(top > bottom)) return null;
  return { hi: kind(h2.p - h1.p), lo: kind(l2.p - l1.p), narrow: top - bottom < 0.9 * (h1.p - lineAt(l1, l2, h1.k)), up: l0.p < Math.min(l1.p, l2.p) - p.flach * height,
    hit: { trigger: top + c.tick, invalid: l2.p - c.tick, points: pts([h1, l1, h2, l2]) } };
}
const rahmen = (id, names, short, test) => figur(id, names, short, FLAT, (c, p, level) => { const f = frame(c, p, level); return f && test(f) ? f.hit : null; });
rahmen('dreieck', ['Aufsteigendes Dreieck', 'Absteigendes Dreieck'], ['△', '▽'], f => f.hi === 0 && f.lo > 0);
rahmen('symdreieck', ['Symmetrisches Dreieck long', 'Symmetrisches Dreieck short'], ['▷', '▷'], f => f.hi < 0 && f.lo > 0 && f.up);
rahmen('keil', ['Fallender Keil', 'Steigender Keil'], ['Ke', 'Ke'], f => f.hi < 0 && f.lo < 0 && f.narrow);
rahmen('rechteck', ['Rechteck long', 'Rechteck short'], ['▭', '▭'], f => f.hi === 0 && f.lo === 0 && f.up);

// pole: a fast move; flag: a short rest near its end. Reported once, on the day the rest is `ruhe` days old
addRule('signal', 'flagge', { group: 'figuren', label: 'Flagge', names: ['Bullenflagge', 'Bärenflagge'], short: ['Fl', 'Fl'],
  params: { mast: P('Mast mindestens Tagesspannen', 4, 0.5), tage: P('Mast höchstens Tage', 10, 1, 2), ruhe: P('Flagge Tage', 5, 1, 2), tief: P('Rücklauf höchstens (Anteil)', 0.5) },
  fn: (c, p) => {
    const top = c.bar(p.ruhe);
    if (!top || !c.bar(p.ruhe + p.tage)) return null;
    let low = Infinity, base = null, k0 = 0;
    for (let k = 0; k < p.ruhe; k++) { if (c.bar(k).h > top.h) return null; low = Math.min(low, c.bar(k).l); }
    for (let k = p.ruhe; k <= p.ruhe + p.tage; k++) { if (c.bar(k).h > top.h) return null; if (base == null || c.bar(k).l < base) { base = c.bar(k).l; k0 = k; } }
    const pole = top.h - base;
    return pole >= p.mast * c.range && top.h - low <= p.tief * pole ? { trigger: top.h + c.tick, invalid: low - c.tick, points: [[k0, base], [p.ruhe, top.h], [0, c.bar(0).c]] } : null;
  } });
// rim, rounded low in the middle, rim at the same height, shallow handle
figur('tasse', ['Cup and Handle', 'Cup and Handle umgekehrt'], ['Cup', 'Cup'], { rand: P('Ränder ungleich höchstens (Anteil)', 0.15), henkel: P('Henkel höchstens (Anteil)', 0.4), tage: P('Tasse mindestens Tage', 30, 5, 5) }, (c, p, level) => {
  const last = c.piv(level, 0), right = c.piv(level, 1);
  if (!last?.fresh || last.hi || !right?.hi) return null;
  // the cup: back from the right rim to the last high of at least that height
  let k = right.k + 1, low = Infinity, kl = 0;
  for (; c.bar(k) && k <= FAR * 3 ** level; k++) { if (c.bar(k).l < low) { low = c.bar(k).l; kl = k; } if (k - right.k >= p.tage && c.bar(k).h >= right.p - p.rand * (right.p - low)) break; if (c.bar(k).h > right.p) return null; }
  if (!c.bar(k) || k > FAR * 3 ** level) return null;
  const rim = c.bar(k).h, depth = right.p - low, mid = (k - kl) / (k - right.k);
  return Math.abs(rim - right.p) <= p.rand * depth && mid >= 0.25 && mid <= 0.75 && depth >= 2 * LEVELS[level] * c.range && right.p - last.p <= p.henkel * depth
    ? { trigger: right.p + c.tick, invalid: last.p - c.tick, points: [[k, rim], [kl, low], [right.k, right.p], [last.k, last.p]] } : null;
});
