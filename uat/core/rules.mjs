// Exchangeable rules ("lambdas") for three questions: when is a line broken (kind "break"), where does the automatic
// exit put the stop (kind "stop"), and is there a chart figure today (kind "signal", patterns.mjs). A rule is a small function plus its parameters with defaults; a setting or account
// only stores the spec { id, ...parameters }. addRule injects a new one, the pages build their fields from `params`.
// A rule sees the current day and the past only: its helpers take k = candles back (0 = today), never the future.
// Accounts pin their specs: once a rule is in use do not change what its function does, add a new id instead.
//
//   addRule('break', 'mein', { label: 'Meine Regel', params: { n: { label: 'Tage', value: 3, min: 1, step: 1 } },
//     fn: ({ close, wick, tol, range }, { n }) => ... })
//
// break: fn(ctx, params) -> true when the line is broken with today's close
//   close(k) / wick(k)  how far the close / the high (support: low) lies beyond the line, in price, negative = not beyond
//   tol(k)              the line's tolerance in price; range = average daily range of the 20 days before today
//   A break day is always one whose wick goes beyond line + tolerance; other days are not asked. Days up to the last
//   touch of the line count as not beyond.
// stop: fn(ctx, params) -> stop price, or null for "leave it"
//   bar(k) candle { o, h, l, c } or undefined, side 'long' | 'short', tick, range (20 days up to today)
//   The caller only ever moves the stop towards the price.
// signal: chart figures, see patterns.mjs. Extra fields of a rule (group, names …) are kept as they are.
// entry / pstop: entries and stops of the strategies played through in the chart, see play.mjs.
const REG = { break: new Map(), stop: new Map(), signal: new Map(), entry: new Map(), pstop: new Map() };

export function addRule(kind, id, { label, params = {}, fn, ...more }) {
  if (!REG[kind]) throw new Error(`unbekannte Regelart ${kind}`);
  if (REG[kind].has(id)) throw new Error(`Regel ${id} gibt es schon`);
  if (typeof fn !== 'function') throw new Error(`Regel ${id} ohne Funktion`);
  REG[kind].set(id, { ...more, id, label: label ?? id, params, fn });
}
export const rulesFor = kind => [...REG[kind].values()];
export const ruleOf = (kind, id) => { const r = REG[kind].get(id); if (!r) throw new Error(`Regel ${id} ist hier nicht bekannt`); return r; };
// complete spec: only the rule's own parameters, missing or wrong ones take the default, values below min are raised
export function ruleSpec(kind, spec) {
  const r = ruleOf(kind, spec?.id), out = { id: r.id };
  for (const [k, p] of Object.entries(r.params)) out[k] = Number.isFinite(spec[k]) ? Math.max(p.min ?? -Infinity, spec[k]) : p.value;
  return out;
}
const de = x => String(x).replace('.', ',');
export function ruleText(kind, spec) {
  const r = ruleOf(kind, spec.id), s = ruleSpec(kind, spec), ps = Object.entries(r.params).map(([k, p]) => `${p.label} ${de(s[k])}`);
  return r.label + (ps.length ? ` (${ps.join(', ')})` : '');
}

// --- built-in rules ----------------------------------------------------------------------------------------------
addRule('break', 'schluss', { label: 'Schlusskurse',
  params: { n: { label: 'Schlüsse in Folge', value: 2, min: 1, step: 1 },
            sprung: { label: 'Sprung ab Tagesspannen', value: 0.75, min: 0, step: 0.05 } },
  fn: ({ close, tol, range }, { n, sprung }) => {
    if (!(close(0) > tol(0))) return false;
    if (sprung > 0 && range > 0 && close(0) >= sprung * range * (1 - 1e-9)) return true;
    for (let k = 1; k < n; k++) if (!(close(k) > tol(k))) return false;
    return true;
  } });
addRule('break', 'docht', { label: 'Docht (alte Regel)', fn: () => true }); // the day's wick beyond line + tolerance is enough

addRule('stop', 'stab', { label: 'Stab für Stab',
  params: { ticks: { label: 'Abstand in Ticks', value: 1, min: 0, step: 1 }, innen: { label: 'Innenstäbe (1 = zählen)', value: 0, min: 0, step: 1 } },
  fn: ({ bar, side, tick }, { ticks, innen }) => {
    let k = innen ? 0 : 60;
    while (!bar(k)) k--;
    let ref = bar(k); // the last candle that is not an inside bar
    for (k--; k >= 0; k--) { const b = bar(k); if (!(b.h <= ref.h && b.l >= ref.l)) ref = b; }
    return side === 'long' ? ref.l - ticks * tick : ref.h + ticks * tick;
  } });

export const BREAK_DEFAULT = ruleSpec('break', { id: 'schluss' }), BREAK_OLD = { id: 'docht' };
export const STOP_DEFAULT = ruleSpec('stop', { id: 'stab' });

// --- applying them -----------------------------------------------------------------------------------------------
const avgRange = (bars, from, to) => { let s = 0, n = 0; for (let j = Math.max(0, from); j <= to; j++) { s += bars[j].h - bars[j].l; n++; } return n ? s / n : 0; };

export function stopFrom(spec, bars, i, side, tick = 0) {
  const s = ruleSpec('stop', spec);
  const px = ruleOf('stop', s.id).fn({ bar: k => k >= 0 ? bars[i - k] : undefined, side, tick, range: avgRange(bars, i - 19, i) }, s);
  return Number.isFinite(px) ? px : null;
}

// set: { n, l: rows [side+dir, touches, slope, break − last touch] } of a lines file, whose break is the first day with a
// wick beyond line + tolerance. Returns the set with the breaks of the rule; the rows themselves stay untouched.
// tol: as in the file (lin ticks, log percent).
export function applyBreaks(set, spec, { bars, tick, space = 'lin', tol }) {
  const s = ruleSpec('break', spec), fn = ruleOf('break', s.id).fn, N = bars.length, log = space === 'log';
  if (s.id === 'docht') return set; // what the file holds
  const conv = log ? Math.log : x => x, floor = log ? Math.log(1 + tol / 100) : tol * tick, unit = log ? 1e-6 : tick;
  const H = new Float64Array(N), L = new Float64Array(N), sum = new Float64Array(N + 1);
  bars.forEach((b, j) => { H[j] = conv(b.h); L[j] = conv(b.l); sum[j + 1] = sum[j] + b.h - b.l; });
  // state of the line being checked; one set of helpers for all lines
  let up = true, e = 0, p = 0, m = 0, j = 0;
  const at = q => { const v = p - m * (e - q); return log ? Math.exp(v) : v; };
  const beyond = (q, px) => q <= e ? -Infinity : up ? px - at(q) : at(q) - px;
  const ctx = { range: 0,
    close: k => k < 0 ? NaN : beyond(j - k, bars[j - k]?.c), wick: k => k < 0 ? NaN : beyond(j - k, up ? bars[j - k]?.h : bars[j - k]?.l),
    // a price exactly on line + tolerance is not beyond it: the tiny extra keeps rounding from deciding
    tol: k => (log ? at(j - k) * (up ? Math.exp(floor) - 1 : 1 - Math.exp(-floor)) : floor) + 1e-9 * Math.abs(at(j - k)) };
  const l = set.l.map(row => {
    if (row[3] == null) return row;
    up = row[0][0] === 'u'; m = row[2] * unit; e = 0; for (const d of row[1]) e += d;
    p = up ? H[e] : L[e];
    const first = e + row[3];
    for (j = first; j < N; j++) {
      const v = p - m * (e - j);
      if (j > first && !(up ? H[j] > v + floor : L[j] < v - floor)) continue;
      const a = Math.max(0, j - 20); const r = j > a ? (sum[j] - sum[a]) / (j - a) : 0;
      ctx.range = r > 1e-9 * bars[j].c ? r : 0; // candles without any range (early data): no jump
      if (fn(ctx, s)) return j === first ? row : [row[0], row[1], row[2], j - e];
    }
    return [row[0], row[1], row[2], null];
  });
  return { ...set, l };
}
