// Builds breakfast.json (all markets on their last candle) from a finished site folder. Usage: node pipeline/breakfast.mjs <Ordner>
import { readFileSync, writeFileSync } from 'node:fs';
import { decodeTolerance } from '../chart/core.mjs';
import { breakfastOf } from '../chart/breakfast.mjs';

const dir = process.argv[2], json = f => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')), LEVEL = 1; // middle tolerance, as the chart starts with
const cot = json('cot_net.json'), events = json('events.json'), markets = [];
for (const { sym } of json('markets.json')) {
  const mk = json(`market_${sym}.json`), tol = mk.tol.log[LEVEL], set = await decodeTolerance(readFileSync(`${dir}/v3/lines_${sym}_log.txt`, 'utf8'), tol);
  markets.push(breakfastOf({ mk, set, tol, cot: cot[sym]?.['26'], events }));
}
const day = markets.map(m => m.day).sort().at(-1);
writeFileSync(`${dir}/breakfast.json`, JSON.stringify({ day, built: new Date().toISOString(), cotTo: Object.values(cot).flatMap(v => (v['26'] ?? []).map(r => r[0])).sort().at(-1), markets }));
console.log(`Frühstück: ${markets.length} Märkte, ${markets.filter(m => m.broken.length).length} gebrochen, ${markets.filter(m => !m.broken.length && Math.min(m.long?.dist ?? 9, m.short?.dist ?? 9) <= 1).length} an der Linie`);
