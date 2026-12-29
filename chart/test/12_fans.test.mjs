// 12. Fans (decided 2026-12-28): lines of the same side through the same separate touch points form one fan.
// Touches on adjacent days are one point. The fan's edges are the members with the smallest and largest slope;
// between them lies its range. A line alone is a fan of one.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { touchClusters, sameClusters, groupFans } from '../core.mjs';

const L = (s, t, m) => ({ s, t, m });

describe('Fächer', () => {
  it('Berührungen an Nachbartagen sind ein Punkt', () => {
    assert.deepEqual(touchClusters([3, 4, 5, 9, 20, 21]), [[3, 5], [9, 9], [20, 21]]);
    assert.deepEqual(touchClusters([7]), [[7, 7]]);
    assert.deepEqual(touchClusters([]), []);
  });
  it('gleiche Punkte: gleich viele, jeweils überlappend oder direkt daneben', () => {
    assert.ok(sameClusters([[3, 3], [9, 9], [20, 20]], [[4, 4], [9, 10], [19, 19]]));
    assert.ok(!sameClusters([[3, 3], [9, 9], [20, 20]], [[3, 3], [11, 11], [20, 20]]), 'zwei Tage daneben ist ein anderer Punkt');
    assert.ok(!sameClusters([[3, 3], [9, 9]], [[3, 3], [9, 9], [20, 20]]), 'ungleich viele Punkte');
  });
  it('zwei Linien durch dieselben Punkte = ein Fächer, Ränder = kleinste und größte Steigung', () => {
    const a = L('uf', [10, 40, 80], -0.002), b = L('uf', [11, 40, 81], -0.0025), c = L('uf', [10, 41, 80], -0.0015);
    const f = groupFans([a, b, c]);
    assert.equal(f.length, 1);
    assert.deepEqual(f[0].lines, [a, b, c], 'Reihenfolge bleibt');
    assert.equal(f[0].lo, b);
    assert.equal(f[0].hi, c);
    assert.equal(f[0].s, 'uf');
    assert.equal(f[0].key, 'uf11-81');
  });
  it('Einzellinie = Fächer aus einer Linie (lo === hi)', () => {
    const a = L('lr', [5, 30, 70], 0.001);
    const [f] = groupFans([a]);
    assert.equal(f.lo, a);
    assert.equal(f.hi, a);
    assert.equal(f.key, 'lr5-70');
  });
  it('verschiedene Seiten oder Punkte bilden keinen Fächer', () => {
    const f = groupFans([
      L('uf', [10, 40, 80], -0.002), L('lr', [10, 40, 80], 0.002), // andere Seite
      L('uf', [10, 40, 120], -0.001), // anderer dritter Punkt
      L('uf', [10, 40, 80, 100], -0.002), // ein Punkt mehr
    ]);
    assert.equal(f.length, 4);
  });
  it('transitiv: a~b und b~c landen zusammen, auch wenn a und c nicht direkt passen', () => {
    const a = L('uf', [10, 40, 80], -0.002), b = L('uf', [11, 41, 81], -0.002), c = L('uf', [12, 42, 82], -0.002);
    assert.ok(!sameClusters(touchClusters(a.t), touchClusters(c.t)));
    assert.equal(groupFans([c, a, b]).length, 1);
  });
  it('Eingabereihenfolge ändert das Ergebnis nicht', () => {
    const ls = [L('uf', [10, 40, 80], -0.002), L('lr', [5, 30, 70], 0.001), L('uf', [11, 40, 80], -0.003), L('lr', [6, 31, 70], 0.0012), L('uf', [50, 90, 130], -0.001)];
    const sig = fs => fs.map(f => `${f.key}:${f.lines.length}`).sort().join(' ');
    assert.equal(sig(groupFans(ls)), sig(groupFans([...ls].reverse())));
    assert.equal(sig(groupFans(ls)), 'lr5-70:2 uf11-80:2 uf50-130:1');
  });
});
