// Backup: "SWB<format>:" + base64(gzip(JSON { format, events })). Import checks format, chain and anchor: the
// last hash must be the current anchor, or an earlier anchor (older backup, accepted with a notice).
import { verifyChain } from './log.mjs';
import { anchors } from './store.mjs';

export const FORMAT = 1;
const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const gzip = async t => new Uint8Array(await new Response(new Blob([t]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
const gunzip = async b => new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text();

export async function exportBackup(events) {
  return `SWB${FORMAT}:` + b64(await gzip(JSON.stringify({ format: FORMAT, events })));
}

export async function importBackup(text, anchorStore) {
  const m = /^SWB(\d+):(.+)$/s.exec(text?.trim() ?? '');
  if (!m || +m[1] !== FORMAT) throw new Error('Format der Sicherung unbekannt');
  let body;
  try { body = JSON.parse(await gunzip(unb64(m[2]))); } catch { throw new Error('Format der Sicherung beschädigt'); }
  if (body?.format !== FORMAT || !Array.isArray(body.events) || !body.events.length) throw new Error('Format der Sicherung unvollständig');
  const ev = body.events, check = await verifyChain(ev);
  if (!check.ok) throw new Error(`Kette beschädigt bei Ereignis ${check.at}: ${check.reason}`);
  const list = await anchors(anchorStore, ev[0].session), last = ev.at(-1).hash;
  if (!list.length) throw new Error('kein Anker für diese Sitzung bekannt');
  if (list.at(-1) === last) return { events: ev, notice: null };
  if (list.includes(last)) return { events: ev, notice: `Sicherung ist älter als der letzte Stand (${list.length - 1 - list.indexOf(last)} Schritte zurück)` };
  throw new Error('letzter Hash der Sicherung war nie ein Anker');
}
