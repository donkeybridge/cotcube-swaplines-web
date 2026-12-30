// Do big days in one market foreshadow moves in another? All pairs, plus the groups as a whole.
// Shock: daily return >= TH times its own volatility of the 60 days before. Reaction: from the OPEN of the next day (markets close
// at different hours, the next close alone would show effects that are only a time lag), in units of B's own volatility, minus B's average.
// Search until 2018, check from 2019. Chance level: the same search with all shock days shifted by a common random offset.
// Usage: node folgen.mjs <pub-Ordner> <Ausgabe.json> [Zufallsläufe]
import fs from 'fs';
const [P, OUT, NP = '200'] = process.argv.slice(2), SPLIT = '2019-01-01', TH = [2.5, 3.5], GAP = 5;
const W = [['Tag 1', 0, 1], ['Tag 1-2', 0, 2], ['Tag 1-3', 0, 3], ['Tag 1-5', 0, 5], ['Tag 1-10', 0, 10], ['nur Tag 2', 1, 2], ['nur Tag 3', 2, 3]];
const M = JSON.parse(fs.readFileSync(`${P}/markets.json`)).map(({ sym }) => JSON.parse(fs.readFileSync(`${P}/market_${sym}.json`)));
const cal = [...new Set(M.flatMap(m => m.bars.map(b => b[0])))].sort(), at = new Map(cal.map((d, i) => [d, i])), N = cal.length, S = cal.findIndex(d => d >= SPLIT);
const clip = x => Math.max(-4, Math.min(4, x)), nan = () => new Float64Array(N).fill(NaN);
const X = M.map(m => { // z[t]: size of day t; r[w][t]: reaction after calendar day t
  const b = m.bars, n = b.length, z = nan(), r = W.map(nan), ret = b.map((x, i) => i ? Math.log(x[4] / b[i - 1][4]) : 0), vol = new Float64Array(n);
  for (let i = 61; i < n; i++) { let s = 0; for (let k = i - 60; k < i; k++) s += ret[k] ** 2; vol[i] = Math.sqrt(s / 60); if (vol[i] > 0) z[at.get(b[i][0])] = ret[i] / vol[i]; }
  let i = 0;
  for (let t = 0; t < N; t++) { while (i < n && b[i][0] <= cal[t]) i++; // b[i]: first bar after day t
    if (i < 62 || !(vol[i] > 0)) continue;
    W.forEach(([, a, e], w) => { if (i + e - 1 >= n) return; const p0 = a ? b[i + a - 1][4] : b[i][1], v = Math.log(b[i + e - 1][4] / p0) / vol[i] / Math.sqrt(e - a); if (isFinite(v)) r[w][t] = clip(v); }); }
  return { id: m.sym, cat: m.cat, z, r };
});
for (const cat of [...new Set(M.map(m => m.cat))]) { // groups: mean of the members
  const mem = X.filter(x => x.cat === cat && x.id.length === 2), z = nan(), raw = nan(), avg = f => { let s = 0, n = 0; for (const x of mem) { const v = f(x); if (!isNaN(v)) { s += v; n++; } } return n >= 2 ? s / n : NaN; };
  for (let t = 0; t < N; t++) raw[t] = avg(x => x.z[t]);
  for (let t = 61; t < N; t++) { let s = 0, n = 0; for (let k = t - 60; k < t; k++) if (!isNaN(raw[k])) { s += raw[k] ** 2; n++; } if (n > 40) z[t] = raw[t] / Math.sqrt(s / n); }
  X.push({ id: `Gruppe ${cat}`, cat, z, r: W.map((_, w) => { const o = nan(); for (let t = 0; t < N; t++) o[t] = avg(x => x.r[w][t]); return o; }) });
}
const mean = (a, lo, hi) => { let s = 0, n = 0; for (let t = lo; t < hi; t++) if (!isNaN(a[t])) { s += a[t]; n++; } return s / n; };
for (const x of X) x.mu = x.r.map(a => [mean(a, 0, S), mean(a, S, N)]);
const A = X.flatMap(x => TH.flatMap(th => [1, -1].map(g => { const ev = [[], []]; let last = -99; for (let t = 0; t < N; t++) if (g * x.z[t] >= th && t - last > GAP) { ev[+(t >= S)].push(t); last = t; } return { x, th, g, ev }; }))).filter(a => a.ev[0].length >= 15 && a.ev[1].length >= 6);
const stat = (ev, a, mu, half, off) => { const lo = half ? S : 0, len = half ? N - S : S; let n = 0, s = 0, q = 0; for (const t of ev) { const v = a[lo + (t - lo + off) % len] - mu; if (v === v) { n++; s += v; q += v * v; } } if (n < 6) return null; const m = s / n, sd = Math.sqrt((q - n * m * m) / (n - 1)); return { n, m, t: m / (sd / Math.sqrt(n)) }; };
const CUT = [3, 3.5, 4];
function run(o0, o1, keep) {
  let tests = 0, best = 0; const hit = CUT.map(() => 0), same = CUT.map(() => 0), conf = CUT.map(() => 0), list = [];
  for (const a of A) for (const b of X) { if (a.x === b || b.id === `Gruppe ${a.x.cat}` || a.x.id === `Gruppe ${b.cat}`) continue;
    for (let w = 0; w < W.length; w++) { const s = stat(a.ev[0], b.r[w], b.mu[w][0], 0, o0); if (!s || s.n < 15) continue; tests++; const u = Math.abs(s.t); if (u > best) best = u; if (u < CUT[0]) continue;
      const c = stat(a.ev[1], b.r[w], b.mu[w][1], 1, o1), ok = c && c.t * s.t > 0;
      CUT.forEach((k, i) => { if (u >= k) { hit[i]++; if (ok) same[i]++; if (ok && Math.abs(c.t) >= 2) conf[i]++; } });
      if (keep) list.push({ a: a.x.id, g: a.g, th: a.th, b: b.id, w: W[w][0], cross: a.x.cat !== b.cat, s, c }); } }
  return { tests, best, hit, same, conf, list };
}
const real = run(0, 0, true), rnd = []; let seed = 7; const R = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
for (let k = 0; k < +NP; k++) { const { tests, best, hit, same, conf } = run(60 + Math.floor(R() * (S - 120)), 60 + Math.floor(R() * (N - S - 120)), false); rnd.push({ tests, best, hit, same, conf }); }
fs.writeFileSync(OUT, JSON.stringify({ from: cal[0], to: cal.at(-1), split: SPLIT, cut: CUT, real, rnd }));
console.log(`${X.length} Reihen, ${A.length} Auslöser, ${real.tests} Tests, ${NP} Zufallsläufe -> ${OUT}`);
