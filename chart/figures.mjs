// Chart figures on a price chart, shared by the chart page and the UAT page: which figures belong to a day (cached),
// marks at the candle, the shape of larger figures, and the text for the tooltip. The rules are in uat/core/patterns.mjs.
import { prepare, signalsAt, GROUPS, LEVEL_NAMES } from './uat/core/patterns.mjs';
import { snapshot, priceAt } from './core.mjs';

// shown figures: groups, levels of the figures made from turning points, only those at a swapline
export const FIG_DEFAULT = { groups: ['123', 'figuren'], levels: [0, 1, 2], line: false, up: true };
export const cleanFigs = f => ({ groups: Array.isArray(f?.groups) ? f.groups.filter(g => g in GROUPS) : FIG_DEFAULT.groups,
  levels: Array.isArray(f?.levels) ? f.levels.filter(l => l in LEVEL_NAMES) : FIG_DEFAULT.levels, line: !!f?.line, up: f?.up !== false });
// buttons as [key, label, pressed, next state, title]
export function figChips(f) {
  const flip = (a, x) => a.includes(x) ? a.filter(y => y !== x) : [...a, x];
  return [
    ...Object.entries(GROUPS).map(([g, t]) => [g, t, f.groups.includes(g), { ...f, groups: flip(f.groups, g) }, { kerzen: 'Hammer, Engulfing, Harami, Morning Star …; im Chart nur bei Tageskerzen', spannen: 'Innenstab, Außenstab, NR7, Kurslücke; im Chart nur bei Tageskerzen',
      123: '1-2-3, auch auf zwei Ebenen (123²)', figuren: 'Doppelboden, Schulter-Kopf-Schulter, Dreiecke, Flaggen, Cup and Handle …' }[g]]),
    ...LEVEL_NAMES.map((t, l) => [`e${l}`, t, f.levels.includes(l), { ...f, levels: flip(f.levels, l) }, `Größe der Schwünge bei 1-2-3 und Figuren: ab ${['1,5', '3', '6'][l]} Tagesspannen`]),
    ['up', 'Linien mit Figur', f.up, { ...f, up: !f.up }, 'Swaplines hervorheben, unter (short) oder über (long) denen in den letzten 20 Tagen eine Chartfigur entstanden ist: Die Figur ist der Grund, der Bruch der Linie der Einstieg. Am Ende stehen Figur und Linienpreis für morgen.'],
    ['linie', 'nur an Swapline', f.line, { ...f, line: !f.line }, 'Nur Figuren, deren letzte Kerze eine passende Linie berührt oder fast berührt: long eine Unterstützung oder den fallenden Widerstand, den sie brechen würde, short umgekehrt'],
  ];
}

// figures (not 1-2-3 or candles) of the last `days` days, newest first
export const FIG_DAYS = 20;
export function recentFigures(at, i, days = FIG_DAYS) {
  const out = [];
  for (let d = i; d > i - days && d >= 0; d--) for (const x of at(d)) if (x.group === 'figuren' && !x.open) out.push(x);
  return out;
}
// Swaplines upgraded by a figure: a rising support under a topping figure (short) or a falling resistance over a bottoming
// one (long), known and unbroken on day i, between the figure's wrong side and one figure height beyond its trigger. The
// entry is the break of the line; it does not matter whether the figure's own stop was passed meanwhile. Of lines
// closer together than a quarter of the daily range the longest is taken; at most `max` per direction, nearest first.
// → [{ line, dir, next: line price of the next day, figs: [figures, newest first, one per name] }]
export function upgradedLines(raw, i, figs, { bars, range, ratio, max = 2 }) {
  const out = [];
  for (const dir of ['long', 'short']) {
    const g = dir === 'long' ? 1 : -1, want = dir === 'long' ? 'uf' : 'lr', mine = figs.filter(x => x.dir === dir);
    if (!mine.length) continue;
    const found = [];
    for (const l of raw) {
      if (l.s + l.d !== want || l.t[0] > i || (l.b != null && l.b <= i)) continue;
      const p = priceAt(l, i), fit = mine.filter(x => g * (p - x.invalid) > 0 && g * (p - x.trigger) <= Math.abs(x.trigger - x.invalid));
      if (!fit.length) continue;
      const k = snapshot(l, i, 20);
      if (!k || ratioOf(k.t) < ratio) continue;
      found.push({ line: l, dir, next: priceAt(l, i + 1), p, len: k.e - k.t[0], figs: fit.filter((x, n) => fit.findIndex(y => y.name === x.name) === n) });
    }
    const taken = [];
    for (const c of found.sort((a, b) => b.len - a.len || a.line.m - b.line.m)) if (taken.every(t => Math.abs(t.p - c.p) > range / 4)) taken.push(c);
    out.push(...taken.sort((a, b) => Math.abs(a.p - bars[i].c) - Math.abs(b.p - bars[i].c)).slice(0, max));
  }
  return out;
}
// days on which such a line was about to break: the evening before the first close beyond it → Map(day → upgraded line)
export function beforeBreaks(raw, at, from, to, { bars, range, ratio }) {
  const out = new Map();
  for (const l of raw) {
    const g = l.s + l.d === 'uf' ? 1 : l.s + l.d === 'lr' ? -1 : 0;
    if (!g || l.t.length < 3) continue;
    let d = Math.max(from + 1, l.t[2] + 1, (l.known ?? 0) + 1);
    for (const z = Math.min(l.b ?? to, to); d <= z; d++) if (g * (bars[d].c - priceAt(l, d)) > 0) break;
    if (d > Math.min(l.b ?? to, to) || out.has(d - 1)) continue;
    const [hit] = upgradedLines([l], d - 1, recentFigures(at, d - 1), { bars, range: range(d - 1), ratio });
    if (hit) out.set(d - 1, hit);
  }
  return out;
}
export const upText = (u, num, day) => `Linie mit ${u.figs.map(x => `${x.name} (${day(x.day)})`).join(', ')}: Einstieg beim Bruch, morgen ${u.dir === 'long' ? 'über' : 'unter'} ${num(u.next)}`;
// upgraded lines on the chart at any zoom: halo, line up to the next day, label with the figures' marks and the price
export function drawUpgraded(g, list, { a, b, i, X, Y, col, font, num }) {
  g.save(); g.font = `600 11px ${font}`; g.textAlign = 'left';
  for (const u of list) {
    const l = u.line, s = Math.max(a, l.t[0]), e = Math.min(b, i + 1);
    if (e <= s) continue;
    const path = () => { const n = Math.max(1, Math.ceil(Math.abs(X(e) - X(s)) / 6)); g.beginPath(); for (let k = 0; k <= n; k++) { const j = s + (e - s) * k / n; g.lineTo(X(j), Y(priceAt(l, j))); } g.stroke(); };
    g.strokeStyle = col('--fresh'); g.globalAlpha = 0.4; g.lineWidth = 8; path();
    g.strokeStyle = col(u.dir === 'long' ? '--supply' : '--demand'); g.globalAlpha = 1; g.lineWidth = 2.2; path();
    g.fillStyle = col(u.dir === 'long' ? '--bull' : '--bear');
    g.fillText(`${u.figs.slice(0, 3).map(x => x.short).join('+')} ${num(u.next)}`, X(e) + 6, Y(priceAt(l, e)) + (u.dir === 'long' ? -5 : 13));
  }
  g.restore();
}

export function figureLayer(bars, tick) {
  const pre = prepare(bars), days = new Map();
  let raw = null, key = '', touch = new Map();
  const at = i => { let x = days.get(i); if (!x) days.set(i, x = signalsAt(pre, i, { tick })); return x; };
  // is the candle of day i within `near` daily ranges of a known line that fits the direction? Long: a support at its low
  // or a falling resistance at its high (the line it would break); short: the reverse
  const atLine = (i, dir, { ratio, near }) => {
    if (!raw) return false;
    const k = `${i}${dir}`;
    if (touch.has(k)) return touch.get(k);
    const own = dir === 'long' ? 'l' : 'u', facing = dir === 'long' ? 'uf' : 'lr', d = near * pre.R[i];
    const hit = raw.some(l => { if ((l.s !== own && l.s + l.d !== facing) || l.t[0] > i || (l.b != null && l.b < i) || Math.abs(priceAt(l, i) - (l.s === 'l' ? bars[i].l : bars[i].h)) > d) return false; const s = snapshot(l, i, 20); return !!s && ratioOf(s.t) >= ratio; });
    touch.set(k, hit);
    return hit;
  };
  let upKey = '', up = [];
  return {
    all: at, range: i => pre.R[i],
    // lines upgraded by a figure, as known on day i (see upgradedLines), cached for the last day asked
    upgraded(i, opt) {
      const k = `${i}|${key}`;
      if (!raw) return [];
      if (upKey !== k || up.raw !== raw) { up = upgradedLines(raw, i, recentFigures(at, i), { bars, range: pre.R[i], ratio: opt.ratio }); up.raw = raw; upKey = k; }
      return up;
    },
    // lines of the current view; opt { ratio, near }
    setLines(r, opt) { const n = `${opt.ratio}|${opt.near}`; if (r !== raw || n !== key) { raw = r; key = n; touch = new Map(); } },
    // figures of day i under the shown groups, each with onLine
    // open ones (waiting for their entry) only on the last shown day: opt.last
    day(i, f, opt) {
      if (!f.groups.length || i < 0 || i >= bars.length) return [];
      const all = at(i).filter(x => (!x.open || i === opt.last) && f.groups.includes(x.group) && (x.level == null || f.levels.includes(x.level)));
      // a 1-2-3 on two levels is also a plain one: show only the stronger name
      const out = all.filter(x => !(x.id === '123' && all.some(y => y.id === '123e' && y.dir === x.dir && y.level === x.level)));
      return out.map(x => ({ ...x, onLine: atLine(i, x.dir, opt) })).filter(x => !f.line || x.onLine);
    },
  };
}
// share of the shorter part when the best touch between the ends splits the line (as in core.mjs)
const ratioOf = t => { const e = t[t.length - 1], len = e - t[0]; let b = 0; for (const j of t) if (j - t[0] > 1 && e - j > 1) b = Math.max(b, Math.min(j - t[0], e - j)); return len ? b / len : 0; };

// word for the tooltip: [text, css class]
export const biasWord = dir => dir === 'long' ? ['▲ bullish', 'bull'] : ['▼ bearish', 'bear'];

export function figText(x, num) {
  const over = x.dir === 'long' ? 'über' : 'unter', px = num(x.trigger);
  return `${x.name}${x.level == null ? '' : ` (${LEVEL_NAMES[x.level]})`}${x.onLine ? ', an Swapline' : ''}: ` +
    (x.open ? `wartet auf einen Schluss ${over} ${px} (Linie morgen)` : x.line ? `Schluss ${over} der Linie (${px}), Einstieg zum nächsten Open` : `Einstieg ${over} ${px}`) +
    `, ungültig ${x.dir === 'long' ? 'unter' : 'über'} ${num(x.invalid)}`;
}

// marks for days a..b (long below, short above the candle). g: canvas context, X/Y: scales, xw: pixels per candle,
// skip(i, dir): pixels already taken at that candle, focus: day under the mouse
export function drawFigures(g, layer, bars, { a, b, X, Y, xw, f, opt, col, font, focus = null, skip = () => 0 }) {
  if (!f.groups.length || xw < 1.2) return;
  g.save(); g.textAlign = 'center'; g.font = `600 10px ${font}`; g.setLineDash([]);
  const right = { long: [], short: [] };
  for (let i = Math.max(0, a); i <= b; i++) {
    const row = { long: 0, short: 0 };
    for (const x of layer.day(i, f, opt)) {
      const c = col(x.dir === 'long' ? '--bull' : '--bear'), on = focus === i, px = X(i), text = x.open ? `${x.short}?` : x.short;
      if (x.level != null || x.id === 'flagge') { // shape through its points
        g.strokeStyle = c; g.globalAlpha = on ? 1 : 0.4; g.lineWidth = on ? 2 : 1.2; g.beginPath();
        x.points.forEach(([j, p], n) => n ? g.lineTo(X(j), Y(p)) : g.moveTo(X(j), Y(p))); g.stroke();
      }
      if (x.line) { // the line whose break is the entry
        g.strokeStyle = c; g.globalAlpha = on || x.open ? 1 : 0.5; g.lineWidth = on || x.open ? 2 : 1.2; g.setLineDash(x.open ? [5, 3] : []);
        g.beginPath(); g.moveTo(X(x.line[0][0]), Y(x.line[0][1])); g.lineTo(X(x.line[1][0]), Y(x.line[1][1])); g.stroke(); g.setLineDash([]);
      }
      if (on) { // entry (dashed) and the price where it is wrong (dotted)
        g.globalAlpha = 1; g.lineWidth = 1.2; g.strokeStyle = c;
        for (const [p, dash] of [[x.trigger, [6, 3]], [x.invalid, [1, 3]]]) { g.setLineDash(dash); g.beginPath(); g.moveTo(X(x.from), Y(p)); g.lineTo(px + Math.max(40, xw * 5), Y(p)); g.stroke(); }
        g.setLineDash([]);
      }
      const n = row[x.dir]++, w = g.measureText(text).width / 2 + 2, free = !(right[x.dir][n] > px - w), s = x.dir === 'long' ? 1 : -1;
      const y = Y(x.dir === 'long' ? bars[i].l : bars[i].h) + s * (10 + skip(i, x.dir) + n * 12);
      g.globalAlpha = 1; g.fillStyle = c;
      if (free || on) { g.fillText(text, px, y + 3.5); right[x.dir][n] = px + w; if (x.onLine) g.fillRect(px - w + 2, y + 5.5, 2 * w - 4, 1.5); }
      else { g.beginPath(); g.arc(px, y, 1.5, 0, 7); g.fill(); }
    }
  }
  g.restore();
}
