// Background thread: fetch a v2 lines file and inflate only the requested tolerance, so the page stays responsive.
import { decodeTolerance } from './core.mjs';

self.onmessage = async ({ data: { id, url, tol } }) => {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    self.postMessage({ id, set: await decodeTolerance(await res.text(), tol) });
  } catch (e) {
    self.postMessage({ id, error: String(e.message || e) });
  }
};
