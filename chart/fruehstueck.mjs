// "#fruehstueck": the morning overview. Reads the finished breakfast.json (pipeline/breakfast.mjs); a click opens the market in the chart.
import { closest, groupOf, daysBehind } from './breakfast.mjs';
import { esc } from './events.mjs';
import { loadSettings } from './core.mjs';

const root = document.getElementById('bf-root');
const num = (v, d) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const dmy = d => d.split('-').reverse().join('.');
const favs = new Set(loadSettings((() => { try { return localStorage; } catch { return null; } })(), { favorites: [] }).favorites);
const GROUPS = [
  ['Gerade gebrochen', 'Die letzte Kerze hat den Bruch einer Swapline vollendet.'],
  ['An der Linie', 'Höchstens eine Tagesspanne bis zur Linie: Der Bruch kann mit der nächsten Kerze kommen.'],
  ['In Reichweite', 'Ein bis zwei Tagesspannen entfernt.'],
];
let newest = '';
const state = { dir: 'all', fav: false };
const word = d => d === 'long' ? '<b class="bull">▲ long</b>' : '<b class="bear">▼ short</b>';
const months = n => n > 375 ? `${num(n / 250, 1)} Jahre` : n > 41 ? `${Math.round(n / 21)} Monate` : `${n} Handelstage`;

// the last candles with the lines that matter, line drawn on to tomorrow
function picture(m, list) {
  const W = 300, H = 120, R = 6, n = m.bars.length + 2, x = i => 4 + (i + .5) * (W - 4 - R) / n;
  let lo = Math.min(...m.bars.map(b => b[2])), hi = Math.max(...m.bars.map(b => b[1]));
  for (const l of list) { lo = Math.min(lo, l.next); hi = Math.max(hi, l.next); }
  const y = p => 6 + (hi - p) / (hi - lo || 1) * (H - 12), w = Math.max(1, (W / n) * .6);
  const f = v => v.toFixed(1);
  const candles = m.bars.map(([o, h, l, c], i) => `<path d="M${f(x(i))} ${f(y(h))}V${f(y(l))}" stroke="var(--candle)"/><rect x="${f(x(i) - w / 2)}" y="${f(y(Math.max(o, c)))}" width="${f(w)}" height="${f(Math.max(.8, Math.abs(y(o) - y(c))))}" fill="${c >= o ? 'var(--surface)' : 'var(--candle)'}" stroke="var(--candle)" stroke-width=".8"/>`).join('');
  const lines = list.map(l => { const [[i, p], [j, q]] = l.path; return `<path d="M${f(x(i))} ${f(y(p))}L${f(x(j))} ${f(y(q))}" stroke="var(--${l.dir === 'long' ? 'supply' : 'demand'})" stroke-width="1.8"/>`; }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(m.name)}, letzte ${m.bars.length} Kerzen mit Swapline"><g fill="none">${candles}${lines}</g></svg>`;
}
function hints(m, dir) {
  const out = [], sign = dir === 'long' ? 1 : -1, tick = ok => ok ? '<span class="bull">✓</span>' : '<span class="bear">✗</span>';
  if (m.trend) out.push(`${tick(m.trend === sign)} ${m.trend > 0 ? 'über' : 'unter'} dem 200-Tage-Schnitt`);
  if (m.cot) out.push(`${tick(Math.sign(m.cot.n) === sign)} COT ${m.cot.n > 0 ? 'bullish' : 'bearish'} (Stand ${dmy(m.cot.date)})`);
  if (m.storm) out.push(`${tick(m.storm.dir === dir)} Hurrikan: ${esc(m.storm.text)}`);
  return out;
}
const lineText = (m, l, broken) => `${word(l.dir)} ${broken ? 'Linie gebrochen bei' : l.dir === 'long' ? 'über' : 'unter'} <b>${num(l.next, m.dec)}</b>${broken ? '' : `, noch ${num(l.dist, 1)} Tagesspannen`}
  <small>Linie seit ${months(l.days)}, ${l.touches} Berührungen${l.figs.length ? `, mit ${esc([...new Set(l.figs)].join(', '))}` : ''}</small>`;
function card(m, g) {
  const near = [m.long, m.short].filter(l => l && l.dist <= (g === 1 ? 1 : 2) && (state.dir === 'all' || l.dir === state.dir)).sort((a, b) => a.dist - b.dist);
  const broken = m.broken.filter(l => state.dir === 'all' || l.dir === state.dir), list = g ? near : broken, more = g ? [] : near.filter(l => l.dist <= 1);
  const dir = list[0].dir, small = m.small ? `, ${esc(m.small[0])} ${num(m.risk * m.small[1], 0)} $` : '';
  return `<button class="bf-card" data-sym="${m.sym}"><span class="bf-head"><b>${favs.has(m.sym) ? '★ ' : ''}${m.sym}</b> <span>${esc(m.name)}</span><span class="bf-px">${num(m.close, m.dec)}${m.day < newest ? ` <small>${dmy(m.day).slice(0, 6)}</small>` : ''}</span></span>
    ${picture(m, [...list, ...more])}
    ${list.map(l => `<span class="bf-line">${lineText(m, l, !g)}</span>`).join('')}${more.map(l => `<span class="bf-line">${lineText(m, l, false)}</span>`).join('')}
    <span class="bf-hints">${list.some(l => l.dir !== dir) ? `<span>für ${dir}:</span>` : ''}${hints(m, dir).map(h => `<span>${h}</span>`).join('')}<span>1 R bei Stop 2 ATR: ${num(m.risk, 0)} $${small}</span>${m.released.length ? `<span>Zahlen am ${dmy(m.day)}: ${esc(m.released.join(', '))}</span>` : ''}</span></button>`;
}
function render(d) {
  newest = d.day;
  const today = new Date().toLocaleDateString('sv-SE'), late = daysBehind(d.day, today), cotOld = daysBehind(d.cotTo, d.day);
  const chip = (key, val, text) => `<button class="chip" data-k="${key}" data-v="${val}" aria-pressed="${state[key] === val}">${text}</button>`;
  const shown = d.markets.filter(m => !state.fav || favs.has(m.sym)), fits = l => state.dir === 'all' || l.dir === state.dir;
  const view = shown.map(m => ({ ...m, broken: m.broken.filter(fits), long: m.long && fits(m.long) ? m.long : null, short: m.short && fits(m.short) ? m.short : null }));
  const parts = [[], [], [], []]; view.forEach(m => parts[groupOf(m)].push(m));
  parts.forEach(p => p.sort((a, b) => closest(a) - closest(b)));
  const older = d.markets.map(m => m.day).filter(x => x < d.day).sort()[0], nNew = d.markets.filter(m => m.day === d.day).length;
  const cell = (m, l) => l ? `${num(l.next, m.dec)} <small>${num(l.dist, 1)}</small>` : '–';
  root.innerHTML = `<div class="wrap"><header><span class="eyebrow">Frühstück</span><h1>Schlusskurse vom ${dmy(d.day)}</h1>
    <p class="lede">${parts[0].length} gebrochen, ${parts[1].length} an der Linie, ${parts[2].length} in Reichweite, ${parts[3].length} ohne Anlass. Klick öffnet den Chart.</p>
    ${late > 0 ? `<p class="bf-warn">Kurse ${late === 1 ? 'einen Handelstag' : `${late} Handelstage`} alt.</p>` : ''}
    ${older ? `<p class="note">${nNew} Märkte stehen schon auf dem ${dmy(d.day)}, die übrigen noch auf einem früheren Schlusskurs (ab ${dmy(older)}, steht dabei).</p>` : ''}</header>
    <div class="controls"><span class="group">${chip('dir', 'all', 'beide')}${chip('dir', 'long', '▲ long')}${chip('dir', 'short', '▼ short')}</span>
      <span class="group">${chip('fav', true, '★ nur Favoriten')}</span><span class="group"><button class="chip" data-go="chart">Zum Chart</button><button class="chip" data-go="uat">Zum UAT</button></span></div>
    ${GROUPS.map(([t, s], g) => `<section><h2>${t} <small>${parts[g].length}</small></h2><p class="note">${s}</p>${parts[g].length ? `<div class="bf-grid">${parts[g].map(m => card(m, g)).join('')}</div>` : '<p class="note">Keiner.</p>'}</section>`).join('')}
    <section><h2>Alle übrigen <small>${parts[3].length}</small></h2><div class="table-wrap"><table><thead><tr><th>Markt</th><th class="num">Kurs</th><th class="num">▲ long über</th><th class="num">▼ short unter</th><th>200 Tage</th><th>COT</th><th>1-2-3 / Figur</th></tr></thead>
      <tbody>${parts[3].map(m => `<tr tabindex="0" data-sym="${m.sym}"><td><b>${m.sym}</b> ${esc(m.name)}</td><td class="num">${num(m.close, m.dec)}</td><td class="num">${cell(m, m.long)}</td><td class="num">${cell(m, m.short)}</td><td>${m.trend > 0 ? 'darüber' : m.trend < 0 ? 'darunter' : '–'}</td><td>${m.cot ? m.cot.n > 0 ? 'bullish' : 'bearish' : '–'}</td><td>${esc([...new Set(m.figures.filter(x => x.group === '123' || x.group === 'figuren').map(x => x.name.split(',')[0]))].join(', ') || '–')}</td></tr>`).join('')}</tbody></table></div>
      <p class="note">Kleine Zahl: Abstand in Tagesspannen (Schnitt der letzten 20 Tage).</p></section>
    <p class="note">Die Linie ist der Einstieg, nicht der Grund. Häkchen und Kreuze sind Hinweise, keine Regel. COT-Daten bis ${dmy(d.cotTo)}${cotOld > 8 ? ' (alt)' : ''}. Termine nach dem letzten Kurs fehlen noch.</p></div>`;
}
const res = await fetch('breakfast.json', { cache: 'no-cache' }).catch(() => null);
if (!res?.ok) root.innerHTML = '<div class="wrap"><h1>Frühstück</h1><p class="lede">Es gibt noch keine Übersicht (breakfast.json fehlt).</p></div>';
else {
  const d = await res.json();
  render(d);
  const go = sym => { location.hash = `markt=${sym}`; location.reload(); };
  root.addEventListener('click', e => {
    const c = e.target.closest('[data-k]'), s = e.target.closest('[data-sym]'), to = e.target.closest('[data-go]')?.dataset.go;
    if (c) { state[c.dataset.k] = c.dataset.k === 'fav' ? !state.fav : c.dataset.v; render(d); }
    else if (to) { location.hash = to === 'uat' ? 'uat' : ''; location.reload(); }
    else if (s) go(s.dataset.sym);
  });
  root.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('tr[data-sym]')) go(e.target.dataset.sym); });
}
