import { describe, expect, it } from 'vitest';
import { wgs84ToWorld, worldToWgs84, LV95_E0, LV95_N0 } from '../geo';
import { qfromHPR, qtoHPR, quat, qrotate, v3 } from '../math';

describe('geo', () => {
  it('matches the swisstopo reference point', () => {
    // 46 02 38.87 N, 8 43 49.79 E  ->  E 2 700 000, N 1 100 000
    const w = wgs84ToWorld(8 + 43 / 60 + 49.79 / 3600, 46 + 2 / 60 + 38.87 / 3600, 650);
    expect(Math.abs(w[0] + LV95_E0 - 2_700_000)).toBeLessThan(2);
    expect(Math.abs(-w[2] + LV95_N0 - 1_100_000)).toBeLessThan(2);
    expect(w[1]).toBe(650);
  });
  it('round trips', () => {
    const w = wgs84ToWorld(7.85, 46.68, 1234);
    const g = worldToWgs84(w[0], w[1], w[2]);
    expect(Math.abs(g[0] - 7.85)).toBeLessThan(1e-6);
    expect(Math.abs(g[1] - 46.68)).toBeLessThan(1e-6);
  });
});
describe('math', () => {
  it('HPR convention', () => {
    const q = qfromHPR(quat(), Math.PI / 2, 0.2, 0.3);
    const nose = qrotate(v3(), q, [0, 0, -1]);
    expect(nose[0]).toBeGreaterThan(0.9); // heading 90 = east = +X
    expect(nose[1]).toBeGreaterThan(0.1);
    const [h, p, r] = qtoHPR(q);
    expect(h).toBeCloseTo(Math.PI / 2, 6); expect(p).toBeCloseTo(0.2, 6); expect(r).toBeCloseTo(0.3, 6);
  });
});
