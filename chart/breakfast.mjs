// "Frühstück": the state of one market on the evening of its last candle, for the morning overview of all markets.
// Pure functions (page fruehstueck.mjs, builder pipeline/breakfast.mjs, tests). Nothing here looks past `day`.
import { decodeRows, linesInView, priceAt, factorAt } from './core.mjs';
import { applyBreaks, BREAK_DEFAULT } from './uat/core/rules.mjs';
import { prepare, signalsAt } from './uat/core/patterns.mjs';
import { recentFigures, upgradedLines } from './figures.mjs';
import { eventLayer } from './events.mjs';

export const RATIO = 0.15, MIN_LEN = 20, LONG = 63, COT_WEEKS = 26, COT_DAYS = 21, SHOW = 90;
export const NEAR = 1, REACH = 2; // average daily ranges between close and tomorrow's line price
const ALL = new Set(['s', 'q', '1', '5']), SIDES = new Set(['u', 'l']);
const dayNo = d => Date.parse(`${d}T12:00:00Z`) / 864e5;
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;

// falling resistances above (long) and rising supports below (short) the close, over 3 months first, plus those whose
// break was completed by this very candle
export function setups(raw, bars, day, range) {
  const seen = linesInView(raw, { asOf: day, N: bars.length, sel: { l: ALL, s: SIDES, ratio: RATIO }, view: { a: day, b: day }, lastBar: day, minLength: MIN_LEN });
  const side = (dir, sd, g) => {
    const mine = seen.filter(l => l.s + l.d === sd).map(l => ({ l, next: priceAt(l, day + 1), len: l.e - l.t[0] }));
    const broken = mine.filter(x => x.l.b === day).sort((a, b) => b.len - a.len)[0];
    const open = mine.filter(x => x.l.b !== day && g * (x.next - bars[day].c) > 0).sort((a, b) => g * (a.next - b.next));
    const line = open.find(x => x.len > LONG) ?? open[0];
    const pack = x => x && { dir, next: x.next, dist: g * (x.next - bars[day].c) / range, days: x.len, from: bars[x.l.t[0]].d, touches: x.l.t.length,
      line: { t0: x.l.t[0], p: x.l.p, m: x.l.m, e: x.l.e, log: x.l.log } };
    return [pack(line), pack(broken)];
  };
  const [long, brokeUp] = side('long', 'uf', 1), [short, brokeDown] = side('short', 'lr', -1);
  return { long: long ?? null, short: short ?? null, broken: [brokeUp, brokeDown].filter(Boolean) };
}

// latest COT signal known on this day (report of Tuesday, published on Friday), at most COT_DAYS old
export function cotNow(rows, date) {
  for (let k = (rows?.length ?? 0) - 1; k >= 0; k--) { const [rd, n] = rows[k], age = dayNo(date) - dayNo(rd) - 3; if (age >= 0) return age <= COT_DAYS && n ? { n, date: rd } : null; }
  return null;
}

// mk: market file, set: decoded tolerance set of the log lines (middle or chosen tolerance `tol`)
export function breakfastOf({ mk, set, tol, cot = null, events = null, day = mk.bars.length - 1, brk = BREAK_DEFAULT }) {
  const bars = mk.bars.slice(0, day + 1).map(([d, o, h, l, c]) => ({ d, o, h, l, c })), f = factorAt(mk.rolls, bars, day), last = bars[day];
  const range = mean(bars.slice(-20).map(b => b.h - b.l)), avg = bars.length >= 200 ? mean(bars.slice(-200).map(b => b.c)) : null;
  const raw = decodeRows(applyBreaks(set, brk, { bars, tick: mk.tick, space: 'log', tol }).l, { bars, tick: mk.tick, space: 'log' });
  const s = setups(raw, bars, day, range), pre = prepare(bars), memo = new Map(), at = i => { if (!memo.has(i)) memo.set(i, signalsAt(pre, i, { tick: mk.tick })); return memo.get(i); };
  const up = upgradedLines(raw, day, recentFigures(at, day), { bars, range, ratio: RATIO, max: 1 });
  const layer = eventLayer(events, mk.sym, mk.bars.slice(0, day + 1).map(([d]) => ({ d }))), storm = layer.storm.get(day);
  const price = x => x / f, a = Math.max(0, day - SHOW + 1);
  const out = x => x && { dir: x.dir, next: price(x.next), dist: +x.dist.toFixed(2), days: x.days, from: x.from, touches: x.touches,
    figs: up.filter(u => u.dir === x.dir && Math.abs(u.next - x.next) <= range / 4).flatMap(u => u.figs.map(g => g.name)),
    path: [Math.max(a, x.line.t0), day + 1].map(j => [j - a, +price(priceAt(x.line, j)).toPrecision(8)]) };
  return {
    sym: mk.sym, name: mk.name, cat: mk.cat, dec: mk.dec, day: last.d, close: price(last.c), change: +((last.c - bars[day - 1].c) / range).toFixed(2), range: price(range),
    trend: avg == null ? 0 : Math.sign(last.c - avg), risk: Math.round(2 * price(range) * mk.multiplier), small: mk.small?.at(-1) ?? null,
    long: out(s.long), short: out(s.short), broken: s.broken.map(out),
    figures: at(day).filter(x => !x.open).map(x => ({ name: x.name, dir: x.dir, group: x.group })),
    cot: cotNow(cot, last.d), storm: storm ? { dir: storm.dir, text: storm.text } : null,
    released: layer.day(day, 2).filter(e => e.type !== 'storm').map(e => e.name),
    bars: bars.slice(a).map(b => [b.o, b.h, b.l, b.c].map(x => +price(x).toPrecision(8))),
  };
}

// which group a market belongs to: 0 broken today, 1 within one daily range, 2 within two, 3 the rest
export const closest = m => Math.min(m.long?.dist ?? Infinity, m.short?.dist ?? Infinity);
export const groupOf = m => m.broken.length ? 0 : closest(m) <= NEAR ? 1 : closest(m) <= REACH ? 2 : 3;
// trading days (Mon–Fri without Christmas and New Year) after `day` that are over by the evening before `today`: how old the prices are
export function daysBehind(day, today) {
  let n = 0;
  for (let t = dayNo(day) + 1; t < dayNo(today); t++) { const x = new Date(t * 864e5), w = x.getUTCDay(), md = x.toISOString().slice(5, 10); if (w > 0 && w < 6 && md !== '12-25' && md !== '01-01') n++; }
  return n;
}
