import { describe, expect, it } from 'vitest';
import { AIRCRAFT_INFO, getAircraftDef } from '../../../sim/aircraft';
import { createState } from '../../../sim/model';
import { buildA320 } from '../../models/a320';
import { FLIGHT_DECK, halfWidthAt, section, SKIN_T } from '../../models/a320Cabin';
import { VERTEX_FLOATS } from '../../lib/meshBuilder';
import { A320_EYE, a320Contains, buildA320Cockpit } from '../cockpits/a320';
import { A320_FLAP_DETENTS, A320_LEVER_OF_CONF, a320Conf, a320Speeds } from '../displays/a320';
import { InstrumentModel } from '../instruments';
import { BonePose } from '../runtime';

const def = buildA320Cockpit();
const full = def.full.build();

function boneWorld(name: string, setup: (s: ReturnType<typeof createState>) => void) {
  const pose = new BonePose(def);
  const s = createState('a320');
  setup(s);
  const inst = new InstrumentModel('a320');
  const smooth: Record<string, number> = {};
  pose.evaluate({ s, inst, dt: 0.016, time: 0, smooth });
  const i = def.bones.findIndex((b) => b.name === name);
  expect(i, name).toBeGreaterThan(0);
  return Array.from(pose.world[i]);
}
/** Ray (unit dir) → nearest hit distance in the full mesh (or Infinity). */
function firstHit(o: number[], d: number[]) {
  const v = full.vertices, idx = full.indices;
  let best = Infinity;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * VERTEX_FLOATS, b = idx[t + 1] * VERTEX_FLOATS, c = idx[t + 2] * VERTEX_FLOATS;
    const e1 = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]], e2 = [v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]];
    const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
    if (Math.abs(det) < 1e-12) continue;
    const tv = [o[0] - v[a], o[1] - v[a + 1], o[2] - v[a + 2]];
    const u = (tv[0] * p[0] + tv[1] * p[1] + tv[2] * p[2]) / det;
    if (u < 0 || u > 1) continue;
    const q = [tv[1] * e1[2] - tv[2] * e1[1], tv[2] * e1[0] - tv[0] * e1[2], tv[0] * e1[1] - tv[1] * e1[0]];
    const w = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
    if (w < 0 || u + w > 1) continue;
    const s = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
    if (s > 1e-4 && s < best) best = s;
  }
  return best;
}

describe('A320 cockpit', () => {
  it('flap lever detents match the flight model (0/1/1+F/2/3/FULL → lever 0/1/1/2/3/FULL)', () => {
    expect(getAircraftDef('a320').flapDetents).toEqual([...A320_FLAP_DETENTS]);
    expect(A320_FLAP_DETENTS.map((f) => A320_LEVER_OF_CONF[a320Conf(f)])).toEqual([0, 1, 1, 2, 3, 4]);
    expect(a320Conf(0.39)).toBe(2);
    expect(a320Conf(NaN)).toBe(0);
  });

  it('physics eye point sits on the captain seat, inside the flight deck', () => {
    const eye = AIRCRAFT_INFO.a320.eyePoint;
    expect(eye).toEqual(A320_EYE);
    expect(a320Contains(eye)).toBe(true);
    expect(eye[1]).toBeLessThan(section(eye[2]).top - SKIN_T - 0.25);
    expect(Math.abs(eye[0])).toBeLessThan(halfWidthAt(eye[2], eye[1], SKIN_T) - 0.3);
    // seated eye ≈ 0.7–0.85 m above the hip, a little forward of it; within 10 cm of the exterior model's seat eye
    const hip = FLIGHT_DECK.captainHip;
    expect(eye[0]).toBeCloseTo(hip[0], 3);
    expect(eye[1] - hip[1]).toBeGreaterThan(0.7); expect(eye[1] - hip[1]).toBeLessThan(0.85);
    expect(eye[2]).toBeLessThan(hip[2]);
    const seat = buildA320().walk.seats[0].eye;
    expect(Math.hypot(seat[0] - eye[0], seat[1] - eye[1], seat[2] - eye[2])).toBeLessThan(0.1);
  });

  it('six main display units plus MCDUs / FCU windows are registered', () => {
    const names = def.displays.map((d) => d.name);
    for (const n of ['a320.pfd1', 'a320.nd1', 'a320.ewd', 'a320.sd', 'a320.nd2', 'a320.pfd2', 'a320.mcdu1', 'a320.mcdu2', 'a320.fcuSpd', 'a320.fcuHdg', 'a320.fcuAlt', 'a320.fcuVs', 'a320.isis', 'a320.clock']) expect(names).toContain(n);
  });

  it('view over the glareshield is clear down to ~17–19° and the PFD is fully visible', () => {
    const e = A320_EYE as number[];
    for (const az of [-10, 0, 10, 20]) for (const el of [az > 10 ? -17 : -19, -10, 0, 5]) {
      const a = (az * Math.PI) / 180, b = (el * Math.PI) / 180;
      expect(firstHit(e, [Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b)]), `az ${az} el ${el}`).toBe(Infinity);
    }
    // corners of the captain PFD active area
    for (const [x, y] of [[-0.72, 0.205], [-0.57, 0.205], [-0.72, 0.055], [-0.57, 0.055]]) {
      const p = [x, y, -15.522], d = [p[0] - e[0], p[1] - e[1], p[2] - e[2]], L = Math.hypot(d[0], d[1], d[2]);
      expect(firstHit(e, d.map((k) => k / L)), `PFD corner ${x},${y}`).toBeGreaterThan(L - 0.01);
    }
  });

  it('exterior flight-deck furniture is hidden; head-up view clear to > 20°; overhead and sidestick in view', () => {
    expect(def.hideExteriorParts).toContain('flightDeck');
    expect(buildA320().parts.some((p) => p.name === 'flightDeck')).toBe(true);
    expect(def.exteriorSolids ?? []).toEqual([]);
    const e = A320_EYE as number[];
    const dir = (az: number, el: number) => { const a = az * Math.PI / 180, b = el * Math.PI / 180; return [Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b)]; };
    for (const az of [-10, 0, 10]) for (const el of [12, 18, 22]) expect(firstHit(e, dir(az, el)), `up az ${az} el ${el}`).toBe(Infinity);
    // window trims are slim: both windscreens visible either side of the centre post
    const toPost = Math.atan2(0 - e[0], 0.95) * 180 / Math.PI;
    for (const da of [-4, 4]) expect(firstHit(e, dir(toPost + da, 8)), `centre post ${da}`).toBe(Infinity);
    // looking up/right: the overhead panel face is directly visible (first hit at the panel)
    const target = (p: number[]) => { const d = [p[0] - e[0], p[1] - e[1], p[2] - e[2]], L = Math.hypot(d[0], d[1], d[2]); return { d: d.map((k) => k / L), L }; };
    for (const [x, z] of [[-0.35, -14.85], [-0.2, -14.6], [0, -14.75], [-0.3, -14.4]]) {
      const y = 0.8 + (z + 15.0) * (0.35 / 0.75) - 0.016; // face ≈ 15 mm below the exterior underside line
      const { d, L } = target([x, y, z]);
      expect(Math.asin(d[1]) * 180 / Math.PI, 'overhead elevation').toBeGreaterThan(10);
      expect(firstHit(e, d), `overhead ${x},${z}`).toBeGreaterThan(L - 0.04);
    }
    // looking down-left: the captain sidestick grip top is unobstructed
    const grip = boneWorld('sidestickL', (s) => { s.controls.pitch = 0; s.controls.roll = 0; });
    expect(grip.length).toBe(16);
    const { d, L } = target([-1.16, 0.085 - 0.02 + 0.238 + 0.03, -14.95]);
    expect(Math.atan2(d[0], -d[2]) * 180 / Math.PI).toBeLessThan(-45);
    expect(firstHit(e, d), 'sidestick').toBeGreaterThan(L - 0.06);
  });

  it('levers follow the controls: thrust levers, sidestick, flap lever, gear lever', () => {
    const tl0 = boneWorld('thrustLever1', (s) => { s.throttle = 0; });
    const tl1 = boneWorld('thrustLever1', (s) => { s.throttle = 1; });
    // forward thrust tilts the lever top forward (−z): y-axis column gets a negative z component
    expect(tl1[6]).toBeLessThan(tl0[6] - 0.5);
    const st0 = boneWorld('sidestickL', (s) => { s.controls.pitch = 0; });
    const st1 = boneWorld('sidestickL', (s) => { s.controls.pitch = 1; });
    expect(st1[6]).toBeGreaterThan(st0[6] + 0.2); // pulled back: top moves aft (+z)
    const fl = [0, 0.2, 0.4, 0.6, 0.8, 1].map((f) => boneWorld('flapLever', (s) => { s.controls.flaps = f; })[6]);
    expect(fl[1]).toBeCloseTo(fl[2], 6);
    for (const [a, b] of [[0, 1], [2, 3], [3, 4], [4, 5]]) expect(fl[b]).toBeGreaterThan(fl[a] + 0.1);
    const gu = boneWorld('gearLever', (s) => { s.controls.gearDown = false; });
    const gd = boneWorld('gearLever', (s) => { s.controls.gearDown = true; });
    expect(gu[10]).toBeCloseTo(gd[10], 6); // same hinge axis
    expect(gu[9]).not.toBeCloseTo(gd[9], 2);
  });

  it('characteristic speeds are ordered and VMAX follows the configuration', () => {
    const s = createState('a320'), info = AIRCRAFT_INFO.a320;
    for (const f of [0, 0.2, 0.6, 1]) {
      s.flaps = f; s.gear = 0;
      const sp = { ...a320Speeds(s, info, 0.3, 200) };
      expect(sp.vls).toBeGreaterThan(sp.vaprot);
      expect(sp.vaprot).toBeGreaterThan(sp.vamax);
      expect(sp.vamax).toBeGreaterThan(sp.vs1g);
      expect(sp.vmax).toBeGreaterThan(sp.vls);
    }
    s.flaps = 1; expect(a320Speeds(s, info, 0.3, 200).vmax).toBeCloseTo(177, 0);
    s.flaps = 0; s.gear = 1; expect(a320Speeds(s, info, 0.3, 200).vmax).toBeCloseTo(280, 0);
  });
});
