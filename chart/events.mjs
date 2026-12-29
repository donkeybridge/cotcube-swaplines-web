// Scheduled releases (jobs, CPI, Fed, WASDE, EIA …) on a price chart, shared by the chart page and the UAT page.
// events.json (pipeline/build_events.py): { types: { id: { name, short, levels: { market: 1..3 }, fields: [{ l, u, d, s, m }], note } },
// events: [[date, type, [[value, before] | null, …], flags]] }, sorted by date. Values are those published on that day.
// flags: 1 = came without announcement (never shown ahead), 2 = day estimated from the usual weekday and US holidays,
// 4 = never shown ahead either, but by nature (hurricane forecasts), so without the word "überraschend".
// field p: what the second value is ("Vorjahr", "geplant"), default "zuvor".
export const UNSCHEDULED = 1, ESTIMATED = 2, QUIET = 4;
export const EV_LEVELS = [[0, 'aus'], [3, 'wichtig'], [2, '+ mittel'], [1, 'alle']];
export const EV_AHEAD = 5; // trading days a release is announced ahead
export const cleanLevel = x => [0, 1, 2, 3].includes(x) ? x : 3;

const plain = (v, d) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const one = (f, v) => v == null ? '–' : `${f.s && v > 0 ? '+' : ''}${plain(v, f.d ?? 0)}${f.u ? ` ${f.u}` : ''}`;
const HTML = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const esc = s => String(s).replace(/[&<>"]/g, c => HTML[c]);

// Hurricane signals (study of 2026-12-29, FEATURES.md): orange juice long on the first warning for Florida after a week
// without one; natural gas long / crude oil short once no new warning for the Gulf has come for `quiet` days. Known at
// the close of the candle they stand on, entry is the next open.
export const STORM = { OJ: { type: 'hurrfla', dir: 'long' }, NG: { type: 'hurrgulf', dir: 'long', quiet: 2 }, CL: { type: 'hurrgulf', dir: 'short', quiet: 1 } };
export function stormDays(data, sym, bars) {
  const s = STORM[sym], out = new Map();
  if (!s) return out;
  const T = d => Date.parse(`${d}T12:00:00Z`) / 864e5, w = (data?.events ?? []).filter(e => e[1] === s.type).map(e => T(e[0]));
  const at = t => t < T(bars[0].d) ? -1 : bars.findIndex(b => T(b.d) >= t);
  w.forEach((t, k) => {
    if (!s.quiet && k && t - w[k - 1] <= 6) return;
    const i = at(t + (s.quiet ?? 0));
    if (i < 0 || (s.quiet && w[k + 1] <= T(bars[i].d))) return;
    out.set(i, { dir: s.dir, text: s.quiet ? `Golf: ${s.quiet === 1 ? 'einen Tag' : `${s.quiet} Tage`} ohne neue Hurrikan-Warnung` : 'Florida: erste Hurrikan-Warnung' });
  });
  return out;
}

// releases of one market on its candles. A release on a day without a candle counts for the next one; after the last
// candle there is nothing to attach it to.
export function eventLayer(data, sym, bars) {
  const days = new Map();
  let i = 0;
  for (const [date, type, values, flags = 0] of data?.events ?? []) {
    const t = data.types[type], level = t?.levels[sym];
    if (!level || date < bars[0].d) continue;
    while (i < bars.length && bars[i].d < date) i++;
    if (i === bars.length) break;
    const e = { date, type, name: t.name, short: t.short, level, note: t.note ?? null, unscheduled: !!(flags & UNSCHEDULED), quiet: !!(flags & QUIET), estimated: !!(flags & ESTIMATED),
      values: t.fields.map((f, k) => ({ ...f, v: values?.[k] ?? null })).filter(f => f.v && (!f.m || f.m.includes(sym))) };
    if (!days.has(i)) days.set(i, []);
    days.get(i).push(e);
  }
  const storm = stormDays(data, sym, bars);
  for (const [j, x] of storm) days.set(j, [...(days.get(j) ?? []), { date: bars[j].d, type: 'storm', name: `Hurrikan-Signal ${x.dir === 'long' ? '▲ long' : '▼ short'} – ${x.text}`, short: x.dir, level: 3, note: null, quiet: true, values: [] }]);
  for (const l of days.values()) l.sort((a, b) => b.level - a.level);
  const from = (list, min) => min ? (list ?? []).filter(e => e.level >= min) : [];
  return {
    storm,
    // releases known at the close of candle i, with their values
    day: (i, min) => from(days.get(i), min),
    // announced releases after candle i: [{ in, name, … }] without values
    ahead(i, min, n = EV_AHEAD) {
      const out = [];
      for (let k = 1; k <= n; k++) for (const e of from(days.get(i + k), min)) if (!e.unscheduled && !e.quiet) out.push({ in: k, type: e.type, name: e.name, short: e.short, level: e.level });
      return out;
    },
  };
}

// buttons as [level, label, pressed]
export const evChips = min => EV_LEVELS.map(([n, t]) => [n, t, n === min]);
export const whenText = n => n === 1 ? 'morgen' : `in ${n} Handelstagen`;
export const eventTitle = e => e.name + (e.unscheduled ? ' (überraschend)' : '');
export const eventValues = e => e.values.map(f => `${f.l} ${one(f, f.v[0])}${f.v[1] == null ? '' : `, ${f.p ?? 'zuvor'} ${one(f, f.v[1])}`}`);
// lines for the tooltip: [title, one line per value …]
export function eventLines(e) {
  return [eventTitle(e), ...eventValues(e),
    ...(e.values.length && e.note ? [e.note] : []), ...(e.estimated ? ['Tag geschätzt'] : [])];
}
export const eventHtml = e => { const [t, ...rest] = eventLines(e); return [`<b>${esc(t)}</b>`, ...rest.map(esc)].join('<br>'); };

// arrows of the hurricane signals below (long) or above (short) their candle
export function drawStorm(g, layer, bars, { a, b, X, Y, min, col, font }) {
  if (!min) return;
  g.save(); g.font = `600 11px ${font}`; g.textAlign = 'center'; g.setLineDash([]);
  for (const [i, { dir }] of layer.storm) {
    if (i < a || i > b) continue;
    const s = dir === 'long' ? 1 : -1, x = X(i), y = Y(s > 0 ? bars[i].l : bars[i].h) + s * 26;
    g.fillStyle = col(s > 0 ? '--bull' : '--bear'); g.beginPath(); g.moveTo(x, y); g.lineTo(x - 7, y + s * 11); g.lineTo(x + 7, y + s * 11); g.closePath(); g.fill();
    g.fillText('Sturm', x, y + (s > 0 ? 23 : -15));
  }
  g.restore();
}

// marks at the bottom of the plot for candles a..b, hollow for announced ones after candle `last`; bottom: y of the axis
export function drawEvents(g, layer, { a, b, last, X, xw, bottom, min, col, font, focus = null }) {
  if (!min || xw < 1.2) return;
  g.save(); g.font = `600 10px ${font}`; g.textAlign = 'center'; g.setLineDash([]);
  let right = -1e9;
  const mark = (i, list, open) => {
    const x = X(i), top = Math.max(...list.map(e => e.level)), h = [0, 4, 6, 9][top], w = Math.max(3, Math.min(6, xw * 0.6)), on = focus === i;
    g.globalAlpha = on ? 1 : [0, 0.45, 0.65, 0.95][top];
    g.fillStyle = g.strokeStyle = col('--ink-2'); g.lineWidth = 1;
    if (open) g.strokeRect(x - w / 2 + 0.5, bottom - h + 0.5, w - 1, h - 1); else g.fillRect(x - w / 2, bottom - h, w, h);
    const text = list.filter(e => e.level === top).map(e => e.short).join('+'), tw = g.measureText(text).width / 2 + 3;
    if (on || (xw >= 3 && x - tw > right)) { g.fillText(text, x, bottom - h - 4); right = x + tw; }
  };
  for (let i = Math.max(0, Math.ceil(a)); i <= Math.min(last, Math.floor(b)); i++) { const l = layer.day(i, min); if (l.length) mark(i, l, false); }
  const next = Map.groupBy ? Map.groupBy(layer.ahead(last, min), e => e.in) : layer.ahead(last, min).reduce((m, e) => m.set(e.in, [...(m.get(e.in) ?? []), e]), new Map());
  for (const [n, l] of next) if (last + n <= b) mark(last + n, l, true);
  g.restore();
}
