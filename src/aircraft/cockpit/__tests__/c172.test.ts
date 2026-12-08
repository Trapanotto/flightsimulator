// C172 cockpit layout: six-pack + horizon visible together at the default head pitch, slim glare shield, yoke in
// view, exterior flight-deck blocks hidden, light switches / parking brake following the aircraft state.
import { describe, expect, it } from 'vitest';
import { createState } from '../../../sim/model';
import { VERTEX_FLOATS } from '../../lib/meshBuilder';
import { buildC172 } from '../../models/c172';
import { C172_EYE, C172_HEAD_PITCH } from '../cockpits/c172';
import { InstrumentModel } from '../instruments';
import { BonePose } from '../runtime';
import { buildCockpit } from '../system';

const def = buildCockpit('c172')!;
const full = def.full.build();
const DEG = 180 / Math.PI;
/** Elevation (deg) of a body point seen from the eye. */
const elev = (p: number[]) => Math.atan2(p[1] - C172_EYE[1], Math.hypot(p[0] - C172_EYE[0], p[2] - C172_EYE[2])) * DEG;

describe('C172 cockpit view geometry', () => {
  it('default head pitch shows the horizon and the whole six-pack with a 60° vertical field of view', () => {
    const pitch = (def.defaultHeadPitch ?? 0) * DEG;
    expect(def.defaultHeadPitch).toBe(C172_HEAD_PITCH);
    const half = 30;
    // horizon
    expect(0).toBeLessThan(pitch + half);
    expect(0).toBeGreaterThan(pitch - half);
    // six-pack centres and the lower edge of the bottom row
    for (const n of ['asi', 'ai', 'alt', 'vsi']) {
      const p = def.viewPoints.find(([k]) => k === n)![1];
      expect(elev(p), n).toBeGreaterThan(pitch - half + 4);
    }
    const vsi = def.viewPoints.find(([k]) => k === 'vsi')![1];
    expect(elev([vsi[0], vsi[1] - 0.041, vsi[2]])).toBeGreaterThan(pitch - half);
    // even at head pitch 0 with a 70° field of view
    expect(elev([vsi[0], vsi[1] - 0.041, vsi[2]])).toBeGreaterThan(-35);
  });

  it('glare shield is a slim lip: over-the-nose view within 18°, lip ≤ 3.5 cm thick', () => {
    let topY = -1, minY = 1, aftZ = -2;
    const v = full.vertices;
    // glare-shield vertices: above the panel top, ahead of the eye, inside |x| < 0.41
    for (let i = 0; i < full.vertexCount; i++) {
      const o = i * VERTEX_FLOATS, x = v[o], y = v[o + 1], z = v[o + 2];
      if (y < 0.385 || y > 0.43 || z > -0.92 || z < -1.01 || Math.abs(x) > 0.41 || Math.abs(x) < 0.06) continue;
      topY = Math.max(topY, y); minY = Math.min(minY, y); aftZ = Math.max(aftZ, z);
    }
    expect(topY - minY).toBeLessThan(0.035);
    expect(elev([C172_EYE[0], topY, aftZ])).toBeGreaterThan(-18);
  });

  it('yoke horns are visible at the bottom of the default view', () => {
    let best = -90;
    const yokeL = def.bones.findIndex((b) => b.name === 'yokeL');
    const v = full.vertices;
    for (let i = 0; i < full.vertexCount; i++) {
      const o = i * VERTEX_FLOATS;
      if (v[o + 15] !== yokeL) continue;
      best = Math.max(best, elev([v[o], v[o + 1], v[o + 2]]));
    }
    expect(best).toBeGreaterThan((def.defaultHeadPitch ?? 0) * DEG - 40);
  });

  it('exterior flight-deck blocks are hidden in first person and exist in the model', () => {
    expect(def.hideExteriorParts).toContain('flightDeck');
    expect(def.exteriorSolids ?? []).toEqual([]);
    const m = buildC172();
    for (const n of def.hideExteriorParts) expect(m.parts.some((p) => p.name === n), n).toBe(true);
  });

  it('light switches and the parking brake follow the aircraft state', () => {
    const pose = new BonePose(def);
    const s = createState('c172');
    const inst = new InstrumentModel('c172');
    const idx = (n: string) => def.bones.findIndex((b) => b.name === n);
    for (const n of ['switch.NAV', 'switch.STROBE', 'switch.LAND', 'switch.TAXI', 'switch.BCN', 'parkBrake']) expect(idx(n), n).toBeGreaterThan(0);
    const ctx = { s, inst, dt: 1, time: 0, smooth: {} as Record<string, number> };
    const snap = () => { pose.evaluate(ctx); pose.evaluate(ctx); return Float32Array.from(pose.packed); };
    s.controls.navLights = false; s.controls.parkingBrake = false;
    const off = snap();
    s.controls.navLights = true; s.controls.parkingBrake = true;
    const on = snap();
    const nav = idx('switch.NAV'), pb = idx('parkBrake'), strobe = idx('switch.STROBE');
    const diff = (b: number) => { let d = 0; for (let k = 0; k < 12; k++) d += Math.abs(on[b * 12 + k] - off[b * 12 + k]); return d; };
    expect(diff(nav)).toBeGreaterThan(0.1);
    expect(diff(pb)).toBeGreaterThan(0.01);
    expect(diff(strobe)).toBe(0);
    // ON = rest geometry (identity bone)
    expect(on[nav * 12]).toBeCloseTo(1, 5);
    expect(on[nav * 12 + 5]).toBeCloseTo(1, 5);
  });
});
