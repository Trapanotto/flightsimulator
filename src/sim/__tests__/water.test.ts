// Seaplane (c172f) water operations, ditching, crash info, unoccupied flight.
import { describe, expect, it } from 'vitest';
import { PlaneSurface } from '../env';
import { FlightModel } from '../model';
import { resetTrimmed } from '../trim';
import { defaultControls, type AircraftId } from '../types';
import { KT, lowestOffset, run } from './helpers';

const lake = new PlaneSurface(400, true); // lake surface at 400 m AMSL

function stepKeelDepth(m: FlightModel) {
  const f = m.def.floats![0];
  const p = m.toWorld(new Float64Array(3), f.x, -1.75, f.stepZ - 0.1);
  return 400 - (m.state.position[1] + p[1]);
}

describe('c172f on water', () => {
  it('floats at rest with the right draught and does not drift', () => {
    const m = new FlightModel('c172f');
    const c = defaultControls();
    c.engineOn = false; c.gearDown = false;
    m.placeOnGround([0, 400, 0], 0.5, lake);
    run(m, c, 10, lake);
    const p0 = [...m.state.position];
    let maxVy = 0;
    run(m, c, 60, lake, () => { maxVy = Math.max(maxVy, Math.abs(m.state.velocity[1])); });
    const drift = Math.hypot(m.state.position[0] - p0[0], m.state.position[2] - p0[2]);
    const draught = stepKeelDepth(m);
    // hydrostatics: displaced volume = mass / rho_water
    console.log(`[water] rest: draught at step ${(draught * 100).toFixed(1)} cm, drift ${(drift * 100).toFixed(1)} cm, |vy| ${maxVy.toFixed(3)}, pitch ${(m.state.pitch * 57.3).toFixed(1)}°, immersion ${m.state.floatImmersion.toFixed(2)}`);
    expect(m.state.onWater).toBe(true);
    expect(m.state.crashed).toBe(false);
    expect(draught).toBeGreaterThan(0.15);
    expect(draught).toBeLessThan(0.45);
    expect(drift).toBeLessThan(0.2);
    expect(maxVy).toBeLessThan(0.02);
  });

  it('water take-off run 430–550 m at MTOW, ISA (lake at SL density)', () => {
    const sl = new PlaneSurface(0, true);
    const m = new FlightModel('c172f');
    const c = defaultControls();
    c.gearDown = false; c.flaps = 2 / 3; c.throttle = 1;
    m.placeOnGround([0, 0, 0], 0, sl);
    const z0 = m.state.position[2];
    let airborne = 0, dist = NaN, maxPitch = -1, minPitch = 1;
    run(m, c, 90, sl, (t) => {
      const s = m.state;
      c.yaw = Math.max(-1, Math.min(1, -3 * (((s.heading + Math.PI) % (2 * Math.PI)) - Math.PI) + 0.8 * s.angularVelocity[1]));
      c.roll = Math.max(-1, Math.min(1, -2 * s.roll));
      // seaplane technique: full aft stick to get on the step, then hold ~6° planing attitude, rotate at 50 KIAS
      const target = s.ias < 12 ? 0.2 : s.ias < 23 ? 6 / 57.3 : 11 / 57.3;
      c.pitch = Math.max(-1, Math.min(1, s.ias < 12 ? 1 : 8 * (target - s.pitch) - 2 * s.angularVelocity[0]));
      if (t > 3) { maxPitch = Math.max(maxPitch, s.pitch); minPitch = Math.min(minPitch, s.pitch); }
      if (!s.onWater) { if (airborne === 0) dist = -(s.position[2] - z0); airborne += 1 / 240; } else airborne = 0;
      return airborne > 1;
    });
    console.log(`[water] take-off run ${dist.toFixed(0)} m, pitch range ${(minPitch * 57.3).toFixed(1)}..${(maxPitch * 57.3).toFixed(1)}°`);
    expect(m.state.crashed).toBe(false);
    expect(dist).toBeGreaterThan(430);
    expect(dist).toBeLessThan(550);
  });

  function waterLanding(gearDown: boolean) {
    const m = new FlightModel('c172f');
    const c = defaultControls();
    const V = 62 * KT, gamma = -Math.asin(1 / V);
    resetTrimmed(m, { position: [0, 450, 0], heading: 0, tas: V, flaps: 1, gearDown, gamma }, c);
    // lowest float keel / wheel 1 m above the water
    resetTrimmed(m, { position: [0, 400 + 1.0 - lowestOffset(m, gearDown), 0], heading: 0, tas: V, flaps: 1, gearDown, gamma }, c);
    let touched = false;
    run(m, c, 40, lake, () => {
      if (m.state.onWater && !touched) { touched = true; c.throttle = 0; }
      if (touched) c.pitch = Math.max(-1, Math.min(1, 6 * (0.1 - m.state.pitch)));
    });
    return { m, touched };
  }

  it('water landing at 1 m/s sink, gear up, is stable', () => {
    const { m, touched } = waterLanding(false);
    console.log(`[water] landing gear up: crashed ${m.state.crashed}, speed ${m.state.groundSpeed.toFixed(1)} m/s, onWater ${m.state.onWater}`);
    expect(touched).toBe(true);
    expect(m.state.crashed).toBe(false);
    expect(m.state.onWater).toBe(true);
    expect(m.state.groundSpeed).toBeLessThan(8);
  });

  it('water landing with the gear DOWN flips / crashes', () => {
    const { m } = waterLanding(true);
    console.log(`[water] landing gear down: crashed ${m.state.crashed}`);
    expect(m.state.crashed).toBe(true);
    expect(m.state.crash?.water).toBe(true);
  });

  it('gear-up landing on a runway is a float scrape, not a crash', () => {
    const ground = new PlaneSurface(0, false);
    const m = new FlightModel('c172f');
    const c = defaultControls();
    const V = 62 * KT, gamma = -Math.asin(1 / V);
    resetTrimmed(m, { position: [0, 50, 0], heading: 0, tas: V, flaps: 1, gearDown: false, gamma }, c);
    resetTrimmed(m, { position: [0, 1.0 - lowestOffset(m, false), 0], heading: 0, tas: V, flaps: 1, gearDown: false, gamma }, c);
    let touched = false;
    run(m, c, 30, ground, () => { if (m.state.onGround && !touched) { touched = true; c.throttle = 0; } });
    expect(touched).toBe(true);
    expect(m.state.crashed).toBe(false);
    expect(m.state.groundSpeed).toBeLessThan(2);
  });
});

describe('ditching a landplane', () => {
  it('fast water impact crashes with water crash info', () => {
    const m = new FlightModel('pc21');
    const c = defaultControls();
    resetTrimmed(m, { position: [0, 405, 0], heading: 0, tas: 120 }, c);
    m.state.velocity[1] = -8;
    run(m, c, 10, lake);
    expect(m.state.crashed).toBe(true);
    expect(m.state.crash?.water).toBe(true);
    expect(m.state.crash?.fuel).toBeGreaterThan(0);
  });
  it('slow ditching settles and then counts as crashed (sinking)', () => {
    const m = new FlightModel('c172');
    const c = defaultControls();
    c.throttle = 0;
    // rolled into the lake at 5 m/s (an on-ground *start* over water would be an air start)
    m.placeAir([0, 400, 0], 0, 0, 5);
    m.state.position[1] = 400 - lowestOffset(m) - 0.02;
    let sinkingSeen = false, crashT = 0;
    run(m, c, 60, lake, (t) => { if (m.damage.sinking) sinkingSeen = true; crashT = t; });
    console.log(`[water] slow ditching: crashed after ${crashT.toFixed(1)} s`);
    expect(sinkingSeen).toBe(true);
    expect(m.state.crashed).toBe(true);
    expect(m.state.crash?.water).toBe(true);
  });
  it('crash info is filled exactly once and dynamics freeze', () => {
    const m = new FlightModel('fa18');
    const c = defaultControls();
    resetTrimmed(m, { position: [0, 300, 0], heading: 0, tas: 200 }, c);
    c.pitch = -1;
    run(m, c, 30, new PlaneSurface(0));
    expect(m.state.crashed).toBe(true);
    const info = m.state.crash!;
    expect(info.normalSpeed).toBeGreaterThan(5);
    const p = [...m.state.position];
    run(m, c, 2, new PlaneSurface(0));
    expect(m.state.crash).toBe(info);
    expect([...m.state.position]).toEqual(p);
  });
});

describe('unoccupied aircraft', () => {
  for (const id of ['pc21', 'c172', 'fa18'] as AircraftId[]) {
    it(`${id}: pilot bails out, trimmed aircraft keeps flying ≥ 60 s`, () => {
      const m = new FlightModel(id);
      const c = defaultControls();
      resetTrimmed(m, { position: [0, 3000, 0], heading: 0, tas: id === 'c172' ? 55 : id === 'pc21' ? 130 : 200 }, c);
      m.setOccupied(false);
      c.pitch = -1; c.roll = 1; c.throttle = 0; // ignored while unoccupied
      const y0 = m.state.position[1];
      run(m, c, 60, new PlaneSurface(0));
      expect(m.state.crashed).toBe(false);
      expect(Math.abs(m.state.position[1] - y0)).toBeLessThan(300);
      expect(m.state.controls.pitch).toBe(0);
      m.setOccupied(true);
      run(m, c, 0.1, new PlaneSurface(0));
      expect(m.state.controls.pitch).toBe(-1);
    });
  }
});
