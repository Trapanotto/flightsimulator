// Spawn robustness: pending placement, late / changing terrain, late water flag, reset hygiene, idle fuel flow.
import { describe, expect, it } from 'vitest';
import { v3 } from '../../core/math';
import { FlightModel } from '../model';
import { FlightSimSystem } from '../system';
import { StillAir, type SurfaceQuery, type SurfaceSample } from '../env';
import { AIRCRAFT_INFO } from '../aircraft';
import { PlaneSurface } from '../env';
import { resetTrimmed } from '../trim';
import { defaultControls, type AircraftId } from '../types';
import { KT, lowestOffset, run } from './helpers';

const fakeEngine = (terrain: unknown) => ({ services: new Map<string, unknown>(), terrain }) as never;
const frame = (engine: unknown, dt = 1 / 60) => ({ engine, dt, env: { wind: v3(), turbulence: 0, gustiness: 0 } }) as never;

/** Terrain mock: scripted by frame number, height / water / stats can change over time. */
function scripted(f: { h: (n: number) => number | null; water?: (n: number) => boolean; progress?: number; busy?: (n: number) => boolean }) {
  const t = {
    n: 0,
    heightAt: () => f.h(t.n),
    isWater: () => f.water?.(t.n) ?? false,
    get loadProgress() { return f.progress ?? 1; },
    stats: { get pendingRequests() { return f.busy?.(t.n) ? 3 : 0; }, pendingDecodes: 0, pendingUploads: 0 },
    focus: [0, 0, 0],
    setFocus(x: number, y: number, z: number) { t.focus = [x, y, z]; },
  };
  return t;
}

function drive(sys: FlightSimSystem, eng: unknown, t: ReturnType<typeof scripted>, frames: number, each?: (i: number) => void) {
  for (let i = 0; i < frames; i++) { t.n++; sys.update(frame(eng)); each?.(i); }
}

describe('pending placement (ground start)', () => {
  it('stays frozen, crash-immune and plausible until terrain delivers heights, then seats the wheels', () => {
    const t = scripted({ h: (n) => (n < 120 ? null : 432) });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [1000, 700, 2000], heading: 1, speed: 0, onGround: true, aircraft: 'c172' });
    expect(sys.placementPending).toBe(true);
    expect(sys.state.onGround).toBe(true);
    expect(sys.state.crashed).toBe(false);
    drive(sys, eng, t, 100, () => {
      expect(sys.state.position[1]).toBe(700);
      expect(sys.state.velocity[1]).toBe(0);
      expect(sys.state.crashed).toBe(false);
      expect(sys.state.onGround).toBe(true);
    });
    expect(t.focus[0]).toBe(1000); // terrain is told where detail is needed
    drive(sys, eng, t, 240);
    expect(sys.placementPending).toBe(false);
    expect(sys.state.onGround).toBe(true);
    expect(sys.state.crashed).toBe(false);
    expect(sys.state.agl).toBeLessThan(0.05);
    expect(Math.abs(sys.state.position[1] - 432)).toBeLessThan(2.5);
    drive(sys, eng, t, 300);
    expect(sys.state.crashed).toBe(false);
    expect(sys.state.groundSpeed).toBeLessThan(0.1);
  });

  it('waits for the finest height when the surface jumps while loading (coarse -> fine), never crashes', () => {
    // Bern-like: coarse tile 60 m below the runway, refined twice
    const t = scripted({ h: (n) => (n < 30 ? 372 : n < 150 ? 399.5 : 510 - 4 * Math.min(n - 150, 15)) , progress: 0.4 });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 500, 0], heading: 0, speed: 0, onGround: true, aircraft: 'c172' });
    let placedAt = -1;
    drive(sys, eng, t, 900, (i) => {
      expect(sys.state.crashed).toBe(false);
      if (placedAt < 0 && !sys.placementPending) placedAt = i;
    });
    expect(placedAt).toBeGreaterThan(160); // not on the coarse tile, not mid-ramp
    expect(sys.state.onGround).toBe(true);
    expect(sys.state.agl).toBeLessThan(0.1);
    expect(Math.abs(sys.state.position[1] - 450)).toBeLessThan(2.5);
  });

  it('heights that keep creeping delay the release; terrain stats "busy" extends the wait', () => {
    const t = scripted({ h: (n) => 400 + (n < 200 ? n * 0.3 : 60) });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 420, 0], heading: 0, speed: 0, onGround: true, aircraft: 'pc21' });
    drive(sys, eng, t, 190);
    expect(sys.placementPending).toBe(true);
    drive(sys, eng, t, 200);
    expect(sys.placementPending).toBe(false);
    expect(sys.state.crashed).toBe(false);
    const t2 = scripted({ h: () => 400, busy: (n) => n < 300 });  // 5 s busy (cap 6 s)
    const eng2 = fakeEngine(t2);
    const sys2 = new FlightSimSystem();
    sys2.init(eng2);
    sys2.reset({ position: [0, 420, 0], heading: 0, speed: 0, onGround: true, aircraft: 'pc21' });
    drive(sys2, eng2, t2, 200);
    expect(sys2.placementPending).toBe(true);
    drive(sys2, eng2, t2, 200);
    expect(sys2.placementPending).toBe(false);
  });

  it('times out on endlessly changing data and places on the latest height without crashing', () => {
    const t = scripted({ h: (n) => 400 + 3 * Math.sin(n * 0.5) });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 420, 0], heading: 0, speed: 0, onGround: true, aircraft: 'c172' });
    drive(sys, eng, t, 60 * 11);
    expect(sys.placementPending).toBe(true);
    drive(sys, eng, t, 60 * 3);
    expect(sys.placementPending).toBe(false);
    expect(sys.state.crashed).toBe(false);
  });

  it('never any data: falls back to a flying air start instead of hanging', () => {
    const t = scripted({ h: () => null });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 500, 0], heading: 0, speed: 0, onGround: true, aircraft: 'c172' });
    drive(sys, eng, t, 60 * 29);
    expect(sys.placementPending).toBe(true);
    drive(sys, eng, t, 60 * 3);
    expect(sys.placementPending).toBe(false);
    expect(sys.state.onGround).toBe(false);
    expect(sys.state.tas).toBeGreaterThan(25);
    expect(sys.state.engineRunning).toBe(true);
    expect(sys.state.crashed).toBe(false);
  });

  it('applies a requested rolling speed only at release', () => {
    const t = scripted({ h: () => 300 });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 310, 0], heading: 0, speed: 20, onGround: true, aircraft: 'c172' });
    expect(sys.state.groundSpeed).toBe(0);
    drive(sys, eng, t, 90);
    expect(sys.placementPending).toBe(false);
    expect(sys.state.groundSpeed).toBeGreaterThan(5);
    expect(sys.state.crashed).toBe(false);
  });
});

describe('water flag arriving late', () => {
  it('seaplane waits for the lake, then floats (no 40 m drop, no crash)', () => {
    let lowest = 1e9;
    const t = scripted({ h: (n) => (n < 100 ? null : 406), water: (n) => n >= 100 });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 446, 0], heading: 0, speed: 0, onGround: true, aircraft: 'c172f' });
    drive(sys, eng, t, 60 * 14, () => { lowest = Math.min(lowest, sys.state.position[1]); expect(sys.state.crashed).toBe(false); });
    expect(lowest).toBeGreaterThan(404);
    expect(sys.state.onWater).toBe(true);
    expect(sys.controls.gearDown).toBe(false);
    expect(Math.abs(sys.state.position[1] - 407.5)).toBeLessThan(2);
  });

  it('landplane: water flag that flickers on a coarse tile does not cause an air start', () => {
    const t = scripted({ h: () => 432, water: (n) => n >= 20 && n < 50 });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 440, 0], heading: 0, speed: 0, onGround: true, aircraft: 'c172' });
    drive(sys, eng, t, 60 * 10);
    expect(sys.state.onGround).toBe(true);
    expect(sys.state.altitude).toBeLessThan(440);
    expect(sys.state.crashed).toBe(false);
  });

  it('landplane: water flag that arrives briefly after placement is ignored, persistent water leads to an air start', () => {
    const t = scripted({ h: () => 432, water: (n) => n >= 120 && n < 150 });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 440, 0], heading: 0, speed: 0, onGround: true, aircraft: 'c172' });
    drive(sys, eng, t, 60 * 8);
    expect(sys.state.onGround).toBe(true); // 0.5 s of water < confirmation time
    const t2 = scripted({ h: () => 432, water: (n) => n >= 120 });
    const eng2 = fakeEngine(t2);
    const sys2 = new FlightSimSystem();
    sys2.init(eng2);
    sys2.reset({ position: [0, 440, 0], heading: 0, speed: 0, onGround: true, aircraft: 'c172' });
    drive(sys2, eng2, t2, 60 * 12);
    expect(sys2.state.onGround).toBe(false);
    expect(sys2.state.altitude).toBeGreaterThan(432 + 150);
    expect(sys2.state.engineRunning).toBe(true);
    expect(sys2.state.crashed).toBe(false);
  });
});

describe('airborne reset with late / jumping terrain', () => {
  it('terrain appearing 40 m above the aircraft after the reset lifts it instead of crashing', () => {
    const t = scripted({ h: (n) => (n < 60 ? null : 1540) });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 1500, 0], heading: 0, speed: 55, onGround: false, aircraft: 'c172' });
    drive(sys, eng, t, 60 * 20, () => expect(sys.state.crashed).toBe(false));
    expect(sys.state.altitude).toBeGreaterThan(1540);
  });

  it('a coarse -> fine jump of +45 m under a low aircraft is held, then accepted without a crash or catapult', () => {
    const sys = new FlightSimSystem();
    sys.reset({ position: [0, 30, 0], heading: 0, speed: 55, onGround: false, aircraft: 'c172' });
    const m = sys.model;
    const still = new StillAir();
    const ground: SurfaceQuery = {
      sample(_x: number, _z: number, out: SurfaceSample, wantNormal: boolean) {
        out.height = m.time < 1 ? 0 : 45; out.water = false;
        if (wantNormal) { out.normal[0] = 0; out.normal[1] = 1; out.normal[2] = 0; }
        return true;
      },
    };
    let maxVy = 0;
    for (let i = 0; i < 240 * 8 && !m.state.crashed; i++) {
      m.step(1 / 240, sys.controls, still, ground);
      maxVy = Math.max(maxVy, Math.abs(m.state.velocity[1]));
      // during the 3 s hold the jump is ignored: no contact forces, no lift yet
      if (m.time > 1.5 && m.time < 3.5) { expect(m.state.crashed).toBe(false); expect(m.state.position[1]).toBeLessThan(45); }
    }
    expect(m.state.crashed).toBe(false);
    expect(m.state.position[1]).toBeGreaterThan(45);
    expect(maxVy).toBeLessThan(25);
  });
});

describe('reset hygiene', () => {
  it('reset after a crash clears crash state, damage, autopilot and bumps resetCount', () => {
    const t = scripted({ h: () => 0 });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    const n0 = sys.resetCount;
    sys.reset({ position: [0, 40, 0], heading: 0, speed: 60, onGround: false, aircraft: 'pc21' });
    sys.controls.pitch = -1;
    drive(sys, eng, t, 60 * 20);
    expect(sys.state.crashed).toBe(true);
    expect(sys.state.crash).not.toBeNull();
    sys.controls.autopilot = true;
    sys.reset({ position: [0, 2000, 0], heading: 0, speed: 120, onGround: false, aircraft: 'pc21' });
    expect(sys.resetCount).toBe(n0 + 2);
    expect(sys.state.crashed).toBe(false);
    expect(sys.state.crash).toBeNull();
    expect(sys.controls.autopilot).toBe(false);
    expect(sys.damage.gearCollapsed).toEqual([false, false, false]);
    expect(sys.damage.propStrike || sys.damage.engineDamaged || sys.damage.sinking).toBe(false);
    sys.controls.pitch = 0;
    drive(sys, eng, t, 120);
    expect(sys.state.crashed).toBe(false);
    // ground reset clears it as well (already while pending)
    sys.model.state.crashed = true;
    sys.reset({ position: [0, 100, 0], heading: 0, speed: 0, onGround: true, aircraft: 'pc21' });
    expect(sys.state.crashed).toBe(false);
    expect(sys.state.crash).toBeNull();
    expect(sys.resetCount).toBe(n0 + 3);
    expect(sys.placementPending).toBe(true);
  });

  it('a second reset while one is pending replaces it', () => {
    const t = scripted({ h: () => 100 });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 110, 0], heading: 0, speed: 0, onGround: true, aircraft: 'c172' });
    drive(sys, eng, t, 10);
    sys.reset({ position: [5000, 3000, 0], heading: 0, speed: 60, onGround: false, aircraft: 'c172' });
    expect(sys.placementPending).toBe(false);
    drive(sys, eng, t, 120);
    expect(Math.abs(sys.state.altitude - 3000)).toBeLessThan(40);
  });
});

describe('idle fuel flow', () => {
  const ranges: Record<string, [number, number]> = { c172: [4, 6], c172f: [4, 6], pc21: [90, 110], fa18: [600, 700], a320: [600, 700] };
  for (const id of Object.keys(ranges) as AircraftId[]) {
    it(`${id} burns a realistic amount at idle (endurance well below 40 h)`, () => {
      const sys = new FlightSimSystem();
      sys.reset({ position: [0, 0, 0], heading: 0, speed: 0, onGround: false, aircraft: id });
      const mm = sys.model;
      mm.placeOnGround([0, 0, 0], 0, { sample(_x, _z, o) { o.height = 0; o.water = false; o.normal[0] = 0; o.normal[1] = 1; o.normal[2] = 0; return true; } });
      sys.controls.throttle = 0;
      for (let i = 0; i < 240 * 5; i++) mm.step(1 / 240, sys.controls, new StillAir(), { sample(_x, _z, o) { o.height = 0; o.water = false; o.normal[0] = 0; o.normal[1] = 1; o.normal[2] = 0; return true; } });
      const kgh = mm.state.fuelFlow * 3600;
      expect(kgh).toBeGreaterThan(ranges[id][0]);
      expect(kgh).toBeLessThan(ranges[id][1]);
      expect(mm.state.fuel / mm.state.fuelFlow / 3600).toBeLessThan(40);
    });
  }
});

describe('air start configuration', () => {
  const air = (id: AircraftId, tas: number) => {
    const sys = new FlightSimSystem();
    sys.reset({ position: [0, 3000, 0], heading: 0, speed: tas, onGround: false, aircraft: id });
    return sys;
  };
  const eng = fakeEngine(null);
  for (const id of ['pc21', 'fa18', 'a320', 'c172f'] as const) {
    const i = AIRCRAFT_INFO[id];
    it(`${id}: gear retracted at cruise speed, extended in approach configuration with flaps`, () => {
      const cruise = air(id, id === 'c172f' ? 55 : i.vle * 1.25);
      expect(cruise.controls.gearDown).toBe(false);
      expect(cruise.state.gear).toBe(0);
      expect(cruise.controls.flaps).toBe(0);
      for (let n = 0; n < 300; n++) cruise.update(frame(eng));
      expect(cruise.state.gear).toBe(0);
      expect(cruise.state.stalled).toBe(false);
      expect(Math.abs(cruise.state.altitude - 3000)).toBeLessThan(40);
      const app = air(id, i.vapp * 1.1);
      expect(app.controls.gearDown).toBe(true);
      expect(app.state.gear).toBe(1);
      expect(app.controls.flaps).toBeGreaterThan(0);
      for (let n = 0; n < 300; n++) app.update(frame(eng));
      expect(app.state.gear).toBe(1);
      expect(app.state.stalled).toBe(false);
      expect(app.state.crashed).toBe(false);
      expect(Math.abs(app.state.altitude - 3000)).toBeLessThan(80);
    });
  }
  it('fixed-gear c172 keeps its gear', () => {
    const s = air('c172', 55);
    expect(s.state.gear).toBe(1);
  });
});

describe('amphibian gear handling', () => {
  it('c172f water start after the pending placement has the gear retracted', () => {
    const t = scripted({ h: (n) => (n < 80 ? null : 406), water: (n) => n >= 80 });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 420, 0], heading: 0, speed: 0, onGround: true, aircraft: 'c172f' });
    drive(sys, eng, t, 60 * 10);
    expect(sys.placementPending).toBe(false);
    expect(sys.state.onWater).toBe(true);
    expect(sys.controls.gearDown).toBe(false);
    expect(sys.state.gear).toBe(0);
  });

  it('water landing with the gear down is a flip-over with its own cause; gear up is fine', () => {
    const lake = new PlaneSurface(400, true);
    const land = (gearDown: boolean) => {
      const m = new FlightModel('c172f');
      const c = defaultControls();
      const V = 62 * KT, gamma = -Math.asin(1 / V);
      resetTrimmed(m, { position: [0, 450, 0], heading: 0, tas: V, flaps: 1, gearDown, gamma }, c);
      resetTrimmed(m, { position: [0, 400 + 1.0 - lowestOffset(m, gearDown), 0], heading: 0, tas: V, flaps: 1, gearDown, gamma }, c);
      let touched = false;
      run(m, c, 40, lake, () => {
        if (m.state.onWater && !touched) { touched = true; c.throttle = 0; }
        if (touched) c.pitch = Math.max(-1, Math.min(1, 6 * (0.1 - m.state.pitch)));
      });
      return m;
    };
    const down = land(true);
    expect(down.state.crashed).toBe(true);
    expect(down.state.crash?.water).toBe(true);
    expect(down.state.crash?.cause).toBe('gearDownWaterLanding');
    expect(down.damage.gearDownWaterLanding).toBe(true);
    const up = land(false);
    expect(up.state.crashed).toBe(false);
    expect(up.damage.gearDownWaterLanding).toBe(false);
  });

  it('ground impact reports cause "terrain"; reset clears the damage flag', () => {
    const t = scripted({ h: () => 0 });
    const eng = fakeEngine(t);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 40, 0], heading: 0, speed: 60, onGround: false, aircraft: 'pc21' });
    sys.controls.pitch = -1;
    drive(sys, eng, t, 60 * 20);
    expect(sys.state.crash?.cause).toBe('terrain');
    sys.model.damage.gearDownWaterLanding = true;
    sys.reset({ position: [0, 2000, 0], heading: 0, speed: 120, onGround: false, aircraft: 'pc21' });
    expect(sys.damage.gearDownWaterLanding).toBe(false);
  });
});

describe('far teleport with aircraft change (H1 repro)', () => {
  const NEW = [84500, 520, -44000] as const;
  /** old region: valid 800 m; new region: coarse/bad data for `bad` frames, then the real 406 m */
  function world(bad: number, badHeight: number | null) {
    const t = scripted({ h: () => 0 });
    (t as { heightAt: (x: number, z: number) => number | null }).heightAt = (x) => (x < 0 ? 800 : t.n < bad ? badHeight : 406);
    return t;
  }
  for (const [name, badH] of [['coarse tile far above the aircraft', 1500], ['coarse tile just above the aircraft', 560], ['no data then real height', null]] as const) {
    it(`A320 -> C172 repeated teleports survive ${name}`, () => {
      const t = world(90, badH);
      const eng = fakeEngine(t);
      const sys = new FlightSimSystem();
      sys.init(eng);
      for (let k = 0; k < 6; k++) {
        t.n = 0;
        sys.reset({ position: [-99500, 900, 80500], heading: 0.3, speed: 200, onGround: false, aircraft: 'a320' });
        for (let i = 0; i < 240; i++) { t.n = 1000; sys.update(frame(eng)); }
        expect(sys.state.crashed).toBe(false);
        t.n = 0;
        sys.reset({ position: [...NEW], heading: 1.1 * k, speed: 55, onGround: false, aircraft: 'c172' });
        let maxV = 0, maxW = 0;
        // first frame may be a big hitch
        sys.update(frame(eng, 0.4));
        for (let i = 0; i < 60 * 12; i++) {
          t.n++; sys.update(frame(eng));
          maxV = Math.max(maxV, Math.hypot(...(sys.state.velocity as unknown as [number, number, number])));
          maxW = Math.max(maxW, Math.hypot(...(sys.state.angularVelocity as unknown as [number, number, number])));
          expect(sys.state.crashed).toBe(false);
        }
        expect(maxV).toBeLessThan(120);
        expect(maxW).toBeLessThan(3);
        expect(sys.state.altitude).toBeGreaterThan(406);
      }
    });
  }
});

describe('outlier guard', () => {
  it('NaN or impossible speed restores the last healthy state instead of crashing', () => {
    const sys = new FlightSimSystem();
    sys.reset({ position: [0, 3000, 0], heading: 0, speed: 120, onGround: false, aircraft: 'pc21' });
    const eng = fakeEngine(null);
    for (let i = 0; i < 120; i++) sys.update(frame(eng));
    const m = sys.model;
    m.state.velocity[1] = 5000;
    sys.update(frame(eng));
    expect(m.guardTrips).toBe(1);
    expect(m.state.crashed).toBe(false);
    expect(Math.hypot(m.state.velocity[0], m.state.velocity[1], m.state.velocity[2])).toBeLessThan(300);
    m.state.position[0] = NaN;
    sys.update(frame(eng));
    expect(m.guardTrips).toBe(2);
    for (let i = 0; i < 120; i++) sys.update(frame(eng));
    expect(Number.isFinite(m.state.position[0] + m.state.position[1] + m.state.position[2])).toBe(true);
    expect(m.state.crashed).toBe(false);
    expect(Math.abs(m.state.altitude - 3000)).toBeLessThan(200);
  });
});

describe('c172f water take-off speed', () => {
  for (const flaps of [0, 2 / 3, 1]) {
    it(`does not leave the water below ~46 kt IAS even with full back stick from 35 kt (flaps ${flaps.toFixed(2)})`, () => {
      const sl = new PlaneSurface(0, true);
      const m = new FlightModel('c172f');
      const c = defaultControls();
      c.gearDown = false; c.flaps = flaps; c.throttle = 1;
      m.placeOnGround([0, 0, 0], 0, sl);
      let dryIas = NaN;
      run(m, c, 90, sl, (t) => {
        const s = m.state;
        c.yaw = Math.max(-1, Math.min(1, -3 * (((s.heading + Math.PI) % (2 * Math.PI)) - Math.PI) + 0.8 * s.angularVelocity[1]));
        c.roll = Math.max(-1, Math.min(1, -2 * s.roll));
        const target = s.ias < 12 ? 0.2 : s.ias < 23 ? 6 / 57.3 : 11 / 57.3;
        c.pitch = s.ias < 12 || s.ias > 35 * KT ? 1 : Math.max(-1, Math.min(1, 8 * (target - s.pitch) - 2 * s.angularVelocity[0]));
        if (Number.isNaN(dryIas) && t > 3 && s.floatImmersion === 0) dryIas = s.ias / KT;
        return !Number.isNaN(dryIas);
      });
      expect(m.state.crashed).toBe(false);
      expect(dryIas).toBeGreaterThan(46);
      expect(dryIas).toBeLessThan(75);
    });
  }
});
