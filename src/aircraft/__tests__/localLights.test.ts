// Exterior lights as deferred local lights: plan per model (≤ 10), world positions / directions under roll / pitch /
// heading, switch logic (switches, gear, electrics, crash, damage, cockpit view), strobe sync with the sprites, dispose.
import { describe, expect, it } from 'vitest';
import { localLightCount } from '../../render/lighting/localLights';
import { createState } from '../../sim/model';
import type { AircraftState } from '../../sim/types';
import type { AircraftModel, LightDef } from '../lib/model';
import { mIdentity, type M4 } from '../lib/xform';
import { buildA320 } from '../models/a320';
import { buildC172, buildC172F } from '../models/c172';
import { buildFA18 } from '../models/fa18';
import { buildPC21 } from '../models/pc21';
import { poseMatrix } from '../render/aircraftRenderer';
import { ExteriorLightRig, LANDING_TILT, lightPulse, LOCAL_LIGHT_SPECS, MAX_RIG_LIGHTS, planLocalLights, type LightRigHost } from '../render/exteriorLights';

const MODELS: [string, () => AircraftModel][] = [['pc21', buildPC21], ['c172', buildC172], ['c172f', buildC172F], ['fa18', () => buildFA18()], ['a320', buildA320]];
const built = new Map(MODELS.map(([id, b]) => [id, b()]));

type Q = [number, number, number, number];
const qAxis = (ax: number[], a: number): Q => { const s = Math.sin(a / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(a / 2)]; };
const qMul = (a: Q, b: Q): Q => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qRot = (q: Q, v: readonly number[]) => {
  const p: Q = [v[0], v[1], v[2], 0], c: Q = [-q[0], -q[1], -q[2], q[3]];
  const r = qMul(qMul(q, p), c);
  return [r[0], r[1], r[2]];
};
/** Body → world: heading about +Y, then pitch about +X (nose up), then roll about the nose (−Z, right wing down for > 0). */
const attitude = (hdg: number, pitch: number, roll: number): Q => qMul(qMul(qAxis([0, 1, 0], -hdg), qAxis([1, 0, 0], pitch)), qAxis([0, 0, -1], roll));

function host(model: AircraftModel, q: Q, pos: number[], o: Partial<{ interior: boolean; damage: Float32Array; visible: boolean }> = {}): LightRigHost {
  const pose = poseMatrix(new Float64Array(16), q, pos[0], pos[1], pos[2]);
  // rest pose (gear down): every part's world matrix is the aircraft pose
  const world: M4[] = model.parts.map(() => { const m = mIdentity(); m.set(pose); return m; });
  return { world, effectiveVisibility: new Float32Array(model.parts.length).fill(1), damage: o.damage ?? new Float32Array(model.parts.length), visible: o.visible ?? true, interior: o.interior ?? false };
}
function state(c: Partial<AircraftState['controls']> = {}, s: Partial<AircraftState> = {}): AircraftState {
  const st = createState('pc21');
  Object.assign(st.controls, { navLights: true, strobes: true, landingLights: true, engineOn: true }, c);
  st.engineRunning = true; st.gear = 1;
  return Object.assign(st, s);
}
const slotOf = (rig: ExteriorLightRig, name: string) => rig.slots.find((s) => s.defs.some((d) => d.name === name))!;
/** A time at which the def flashes / does not flash. */
const tOn = (d: LightDef) => { for (let t = 0; t < 3; t += 0.001) if (lightPulse(d, t) >= 0.999) return t; throw new Error('never on'); };

describe('local light plan', () => {
  it.each(MODELS)('%s: landing / taxi / nav / strobe / beacon within budget', (id) => {
    const m = built.get(id)!;
    const plan = planLocalLights(m);
    expect(plan.length).toBeLessThanOrEqual(MAX_RIG_LIGHTS);
    expect(plan.length).toBeGreaterThanOrEqual(8);
    const keys = plan.map((p) => p.key);
    expect(keys.filter((k) => k.startsWith('landing')).length).toBeGreaterThanOrEqual(1);
    expect(keys.filter((k) => k.startsWith('taxi')).length).toBe(1);
    expect(keys).toContain('navRed'); expect(keys).toContain('navGreen'); expect(keys).toContain('navWhite');
    expect(keys.filter((k) => k === 'strobe').length).toBeGreaterThanOrEqual(2);
    if (id !== 'fa18') expect(keys).toContain('beacon');
    // red on the left, green on the right
    for (const p of plan) {
      if (p.key === 'navRed') expect(p.defs[0].position[0]).toBeLessThan(-1);
      if (p.key === 'navGreen') expect(p.defs[0].position[0]).toBeGreaterThan(1);
    }
    // airliner: stronger landing lights
    if (id === 'a320') expect(keys.filter((k) => k === 'landingHeavy').length).toBe(2);
  });
  it('all five aircraft together stay far below the registry limits per aircraft', () => {
    const total = MODELS.reduce((n, [id]) => n + planLocalLights(built.get(id)!).length, 0);
    expect(total).toBeLessThanOrEqual(5 * MAX_RIG_LIGHTS);
  });
});

describe('world placement under roll / pitch / heading', () => {
  const attitudes: [number, number, number][] = [[0, 0, 0], [Math.PI / 2, 0, 0], [0.7, 0.3, 0], [-2.1, -0.15, 0.9], [1.2, 0.05, -1.4]];
  it.each(MODELS)('%s: positions and spot axes follow the airframe', (id) => {
    const m = built.get(id)!;
    const rig = new ExteriorLightRig(m);
    const T = [1000.5, 350.25, -2000.75];
    for (const [h, p, r] of attitudes) {
      const q = attitude(h, p, r);
      rig.update(host(m, q, T), state(), 0.01);
      for (const slot of rig.slots) {
        const L = slot.light;
        if (!L.enabled) continue;
        // the light sits on one of its lamps: world = R·p + T
        const i = slot.points.findIndex((pt) => {
          const w = qRot(q, pt); return Math.hypot(w[0] + T[0] - L.position[0], w[1] + T[1] - L.position[1], w[2] + T[2] - L.position[2]) < 1e-6;
        });
        expect(i, `${id} ${slot.defs[0].name}`).toBeGreaterThanOrEqual(0);
        // lamp point = model position pushed at most 6 cm off the skin
        const d0 = slot.defs[i].position, pt = slot.points[i];
        expect(Math.hypot(d0[0] - pt[0], d0[1] - pt[1], d0[2] - pt[2])).toBeLessThan(0.061);
        if (L.kind === 'spot') {
          const a = qRot(q, slot.axes[i]);
          expect(Math.hypot(a[0] - L.direction[0], a[1] - L.direction[1], a[2] - L.direction[2])).toBeLessThan(1e-9);
          expect(Math.hypot(L.direction[0], L.direction[1], L.direction[2])).toBeCloseTo(1, 12);
        }
      }
    }
    rig.dispose();
  });
  it('landing lights point forward, 7° nose-down; tilt adds pitch; heading turns the beam', () => {
    const m = built.get('a320')!, rig = new ExteriorLightRig(m);
    const land = slotOf(rig, 'landingLeft').light;
    rig.update(host(m, attitude(0, 0, 0), [0, 0, 0]), state(), 0);
    const el = (d: ArrayLike<number>) => Math.asin(d[1]);
    expect(land.direction[2]).toBeLessThan(-0.99);
    expect(el(land.direction)).toBeCloseTo(-LANDING_TILT, 6);
    rig.update(host(m, attitude(0, 0.1, 0), [0, 0, 0]), state(), 0);
    expect(el(land.direction)).toBeCloseTo(0.1 - LANDING_TILT, 6);
    rig.update(host(m, attitude(Math.PI / 2, 0, 0), [0, 0, 0]), state(), 0);
    // heading 90° (turned right): the beam is horizontal-ish along world +X
    expect(land.direction[0]).toBeGreaterThan(0.99);
    // left wing landing light sits left of the right one (body frame), i.e. on the −Z side after a right turn
    const right = slotOf(rig, 'landingRight').light;
    expect(land.position[2]).toBeLessThan(right.position[2]);
    rig.dispose();
  });
  it('rolling right raises the red (left) wing tip light above the green one', () => {
    const m = built.get('c172')!, rig = new ExteriorLightRig(m);
    rig.update(host(m, attitude(0.4, 0, 0.8), [0, 100, 0]), state(), 0);
    const red = slotOf(rig, 'navLeft').light, green = slotOf(rig, 'navRight').light;
    expect(red.enabled && green.enabled).toBe(true);
    expect(red.position[1] - green.position[1]).toBeGreaterThan(2 * 5 * Math.sin(0.8) - 0.5);
    expect(red.color[0]).toBe(1); expect(green.color[1]).toBe(1);
    rig.dispose();
  });
});

describe('switch logic', () => {
  const m = built.get('pc21')!;
  const H = (o = {}) => host(m, [0, 0, 0, 1], [0, 0, 0], o);
  const enabled = (rig: ExteriorLightRig, pred: (s: ExteriorLightRig['slots'][number]) => boolean) => rig.slots.filter(pred).map((s) => s.light.enabled);

  it('switches: nav / landing / strobes / taxi needs the gear down', () => {
    const rig = new ExteriorLightRig(m);
    const nav = (s: ExteriorLightRig['slots'][number]) => s.defs[0].type === 'nav';
    const land = (s: ExteriorLightRig['slots'][number]) => s.defs[0].type === 'landing';
    rig.update(H(), state(), 0.01);
    expect(enabled(rig, nav).every(Boolean)).toBe(true);
    expect(enabled(rig, land).every(Boolean)).toBe(true);
    expect(slotOf(rig, 'taxi').light.enabled).toBe(true);
    rig.update(H(), state({ navLights: false, landingLights: false }), 0.01);
    expect(enabled(rig, nav).some(Boolean)).toBe(false);
    expect(enabled(rig, land).some(Boolean)).toBe(false);
    expect(slotOf(rig, 'taxi').light.enabled).toBe(false);
    // gear in transit: taxi light (and gear-leg landing lights of the PC-21) off
    rig.update(H(), state({}, { gear: 0.5 }), 0.01);
    expect(slotOf(rig, 'taxi').light.enabled).toBe(false);
    expect(enabled(rig, land).some(Boolean)).toBe(false);
    rig.dispose();
  });
  it('strobes flash in sync with the sprite clock, beacon pulses', () => {
    const rig = new ExteriorLightRig(m);
    const st = slotOf(rig, 'strobeLeft'), d = st.defs[0];
    for (let t = 0; t < 2.4; t += 1 / 60) {
      rig.update(H(), state(), t);
      expect(st.light.enabled, `t=${t}`).toBe(lightPulse(d, t) > 0.002);
    }
    rig.update(H(), state(), tOn(d));
    expect(st.light.intensity).toBe(LOCAL_LIGHT_SPECS.strobe.intensity);
    rig.update(H(), state({ strobes: false }), tOn(d));
    expect(st.light.enabled).toBe(false);
    // beacon: one light alternating between top and bottom lamp, intensity follows the pulse
    const b = slotOf(rig, 'beaconTop');
    expect(b.defs.length).toBe(2);
    const seen = new Set<number>();
    let maxI = 0, minI = Infinity;
    for (let t = 0; t < 1; t += 0.01) {
      rig.update(H(), state(), t);
      if (b.light.enabled) { seen.add(Math.sign(b.light.position[1] - 0)); maxI = Math.max(maxI, b.light.intensity); minI = Math.min(minI, b.light.intensity); }
    }
    expect(seen.size).toBe(2);
    expect(maxI).toBeCloseTo(LOCAL_LIGHT_SPECS.beacon.intensity, 1);
    expect(minI).toBeLessThan(LOCAL_LIGHT_SPECS.beacon.intensity * 0.2);
    // beacon follows the engine master, not the strobe switch
    rig.update(H(), state({ strobes: false }), tOn(b.defs[0]));
    expect(b.light.enabled).toBe(true);
    rig.dispose();
  });
  it('crash, electrics off, destroyed part, hidden aircraft: dark', () => {
    const rig = new ExteriorLightRig(m);
    const any = () => rig.slots.some((s) => s.light.enabled);
    const t = tOn(slotOf(rig, 'strobeLeft').defs[0]);
    rig.update(H(), state(), t); expect(any()).toBe(true);
    rig.update(H(), state({}, { crashed: true }), t); expect(any()).toBe(false);
    rig.update(H(), state({ engineOn: false }, { engineRunning: false }), t); expect(any()).toBe(false);
    // engine still running with the master off (windmilling generator): lights stay on
    rig.update(H(), state({ engineOn: false }, { engineRunning: true }), t); expect(any()).toBe(true);
    rig.update(H({ visible: false }), state(), t); expect(any()).toBe(false);
    rig.update(H(), null, t); expect(any()).toBe(false);
    const dmg = new Float32Array(m.parts.length);
    const left = slotOf(rig, 'navLeft');
    dmg[left.defs[0].part] = 0.9;
    rig.update(H({ damage: dmg }), state(), t);
    expect(left.light.enabled).toBe(false);
    expect(slotOf(rig, 'navRight').light.enabled).toBe(true);
    rig.dispose();
  });
  it('cockpit view: spots stay, shadowless points (would light the interior) are off', () => {
    const rig = new ExteriorLightRig(m);
    const t = tOn(slotOf(rig, 'strobeLeft').defs[0]);
    rig.update(H({ interior: true }), state(), t);
    for (const s of rig.slots) expect(s.light.enabled, s.defs[0].name).toBe(s.light.kind === 'spot');
    rig.dispose();
  });
});

describe('registration', () => {
  it('registers once per rig; dispose unregisters (idempotent)', () => {
    const n0 = localLightCount();
    const a = new ExteriorLightRig(built.get('a320')!), c = new ExteriorLightRig(built.get('c172')!);
    expect(localLightCount()).toBe(n0 + a.slots.length + c.slots.length);
    a.dispose();
    expect(localLightCount()).toBe(n0 + c.slots.length);
    a.dispose();
    expect(localLightCount()).toBe(n0 + c.slots.length);
    // a disposed rig stays dark
    a.update(host(built.get('a320')!, [0, 0, 0, 1], [0, 0, 0]), state(), 0);
    expect(a.slots.some((s) => s.light.enabled)).toBe(false);
    c.dispose();
    expect(localLightCount()).toBe(n0);
  });
});
