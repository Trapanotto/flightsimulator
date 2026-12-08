// Default head pitch: horizon and the primary displays together in view at the default camera field of view.
import { describe, expect, it } from 'vitest';
import { buildCockpit } from '../system';

const RAD = 180 / Math.PI;

describe('default head pitch', () => {
  const cases: [string, string[]][] = [['a320', ['pfd1', 'nd1', 'efis1']], ['fa18', ['hud', 'ddiL', 'ddiR', 'ufc']], ['pc21', ['pfd', 'hud']]];
  for (const [id, names] of cases) {
    it(`${id}: horizon and primary displays inside a 70° vertical FOV`, () => {
      const def = buildCockpit(id)!;
      const pitch = def.defaultHeadPitch! * RAD;
      expect(pitch).toBeLessThan(-3);
      expect(pitch).toBeGreaterThan(-15);
      const half = 35;
      expect(0).toBeLessThan(pitch + half - 5);
      const e = def.eye;
      for (const n of names) {
        const p = def.viewPoints.find(([k]) => k === n)![1];
        const el = Math.atan2(p[1] - e[1], Math.hypot(p[0] - e[0], p[2] - e[2])) * RAD;
        expect(el, `${id}.${n}`).toBeGreaterThan(pitch - half + 3);
        expect(el, `${id}.${n}`).toBeLessThan(pitch + half);
      }
    });
  }
});
