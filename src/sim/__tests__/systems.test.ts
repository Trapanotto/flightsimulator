// Systems: autopilot, engine start/stop, fuel, atmosphere, air model, FlightSimSystem service.
import { describe, expect, it } from 'vitest';
import { v3, wrapPi } from '../../core/math';
import { wgs84ToWorld } from '../../core/geo';
import { casFromTas, createAtmosphere, isa, tasFromCas } from '../atmosphere';
import { AirModel, createAirSample, HeightSurface, PlaneSurface } from '../env';
import { FlightModel } from '../model';
import { FlightSimSystem } from '../system';
import { AIRCRAFT_INFO } from '../aircraft';
import { PLAYER_SERVICE, type PlayerService } from '../types';
import { climbRate, KT, maxLevelSpeed, run, stallSpeed, trimmedModel } from './helpers';

describe('atmosphere', () => {
  it('ISA reference values', () => {
    const a = isa(0, createAtmosphere());
    expect(a.density).toBeCloseTo(1.225, 3);
    expect(a.speedOfSound).toBeCloseTo(340.3, 0);
    const b = isa(11000, createAtmosphere());
    expect(b.temperature).toBeCloseTo(216.65, 1);
    expect(b.pressure).toBeCloseTo(22632, -1);
    expect(b.density).toBeCloseTo(0.3639, 3);
  });
  it('CAS/TAS round trip and CAS = TAS at SL', () => {
    expect(casFromTas(100, isa(0, createAtmosphere()))).toBeCloseTo(100, 3);
    const tas = tasFromCas(150, 6000);
    expect(casFromTas(tas, isa(6000, createAtmosphere()))).toBeCloseTo(150, 3);
    expect(tas).toBeGreaterThan(190);
  });
});

describe('autopilot', () => {
  for (const id of ['c172', 'pc21', 'fa18'] as const) {
    it(`${id} holds heading and altitude captured at engagement`, () => {
      const { m, c } = trimmedModel(id, id === 'c172' ? 55 : id === 'pc21' ? 130 : 200, 3000);
      // disturb: bank and climb a bit, then engage
      c.roll = 0.4; run(m, c, 1.5, null); c.roll = 0;
      c.autopilot = true;
      run(m, c, 0.1, null);
      const h0 = m.ap.hdg, y0 = m.ap.alt;
      let late = 0;
      run(m, c, 90, null, (t) => { if (t > 60) late = Math.max(late, Math.abs(m.state.position[1] - y0)); });
      expect(Math.abs(wrapPi(m.state.heading - h0))).toBeLessThan(0.05);
      expect(late).toBeLessThan(30);
      expect(Math.abs(m.state.roll)).toBeLessThan(0.05);
      // large stick input disengages
      c.pitch = 0.8;
      run(m, c, 0.1, null);
      expect(c.autopilot).toBe(false);
    });
  }
});

describe('engine and fuel', () => {
  it('engine stops and restarts; fuel burn lowers mass', () => {
    const { m, c } = trimmedModel('pc21', 130, 3000);
    const m0 = m.mass, f0 = m.state.fuel;
    run(m, c, 60, null);
    expect(m.state.fuel).toBeLessThan(f0);
    expect(m.mass).toBeLessThan(m0);
    expect(m.state.fuelFlow).toBeGreaterThan(0.03);
    c.engineOn = false;
    run(m, c, 15, null);
    expect(m.state.engineRunning).toBe(false);
    expect(m.state.thrust).toBeLessThan(500);
    c.engineOn = true;
    run(m, c, 25, null);
    expect(m.state.engineRunning).toBe(true);
  });
  it('jet afterburner engages above 90 % lever with spool lag', () => {
    const { m, c } = trimmedModel('fa18', 200, 3000);
    c.throttle = 1;
    run(m, c, 0.3, null);
    expect(m.state.afterburner).toBeLessThan(0.9);
    run(m, c, 4, null);
    expect(m.state.afterburner).toBeGreaterThan(0.95);
    c.throttle = 0.85;
    run(m, c, 2, null);
    expect(m.state.afterburner).toBe(0);
  });
  it('piston power lapses with density altitude', () => {
    const lo = trimmedModel('c172', 50, 0, { throttle: 1 }).t.gamma;
    const hi = trimmedModel('c172', 50, 3000, { throttle: 1 }).t.gamma;
    expect(hi).toBeLessThan(lo * 0.6);
  });
});

describe('seaplane performance vs landplane', () => {
  it('c172f is slower and climbs less, stalls a little faster', () => {
    const v = maxLevelSpeed('c172f', 0, 40, 90) / KT;
    const vs = climbRate('c172f', 72 * KT).vs;
    const st = stallSpeed('c172f', 0, false) / KT;
    console.log(`[c172f] vmax ${v.toFixed(1)} KTAS, climb ${vs.toFixed(2)} m/s, stall ${st.toFixed(1)} KCAS`);
    expect(v).toBeGreaterThan(100); expect(v).toBeLessThan(120);
    expect(vs).toBeGreaterThan(2.2); expect(vs).toBeLessThan(3.7);
    const { m, c } = trimmedModel('c172f', 52, 1500);
    const y0 = m.state.position[1];
    run(m, c, 60, null);
    expect(Math.abs(m.state.position[1] - y0)).toBeLessThan(15);
  });
});

describe('air model', () => {
  it('ridge produces windward lift, turbulence stays bounded, still air stays still', () => {
    const ridge = new HeightSurface({ heightAt: (x: number) => 1500 * Math.exp(-((x / 1500) ** 2)) });
    const air = new AirModel();
    air.setWeather({ wind: [15, 0, 0], turbulence: 0.3, gustiness: 0.5 }, ridge);
    const out = createAirSample();
    // windward slope (upwind side x < 0) 300 m above terrain
    const p = v3(-1200, 1500 * Math.exp(-((1200 / 1500) ** 2)) + 300, 0);
    let wy = 0, maxW = 0;
    for (let i = 0; i < 240 * 30; i++) {
      air.sample(p, 1 / 240, 60, 10, out);
      if (i > 240 * 5) wy += out.wind[1] / (240 * 25);
      maxW = Math.max(maxW, Math.hypot(out.wind[0], out.wind[1], out.wind[2]));
      for (const v of out.wind) expect(Number.isFinite(v)).toBe(true);
    }
    expect(wy).toBeGreaterThan(1);
    expect(maxW).toBeLessThan(60);
    const calm = new AirModel();
    calm.setWeather({ wind: [0, 0, 0], turbulence: 0, gustiness: 0 }, null);
    calm.sample(v3(0, 1000, 0), 1 / 240, 60, 10, out);
    expect(Math.hypot(out.wind[0], out.wind[1], out.wind[2])).toBe(0);
  });
  it('flies through moderate turbulence near terrain without blowing up', () => {
    const { m, c } = trimmedModel('c172', 55, 600);
    const air = new AirModel();
    const ground = new PlaneSurface(0);
    air.setWeather({ wind: [8, 0, 3], turbulence: 0.5, gustiness: 0.5 }, ground);
    for (let i = 0; i < 240 * 60; i++) m.step(1 / 240, c, air, ground);
    expect(m.state.crashed).toBe(false);
    for (const v of m.state.velocity) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('FlightSimSystem', () => {
  const fakeEngine = (terrain: unknown) => ({ services: new Map<string, unknown>(), terrain }) as never;
  const frame = (engine: unknown, dt = 1 / 60) => ({ engine, dt, env: { wind: v3(), turbulence: 0, gustiness: 0 } }) as never;

  it('starts trimmed above Interlaken and registers the player service', () => {
    const sys = new FlightSimSystem();
    const eng = fakeEngine(null);
    sys.init(eng);
    expect((eng as { services: Map<string, unknown> }).services.get(PLAYER_SERVICE)).toBe(sys);
    const svc: PlayerService = sys;
    const start = wgs84ToWorld(7.86, 46.7, 3200);
    expect(svc.state.id).toBe('pc21');
    expect(svc.state.tas).toBeCloseTo(150, 0);
    expect(svc.state.position[1]).toBeCloseTo(3200, 0);
    expect(Math.abs(svc.state.position[0] - start[0])).toBeLessThan(1);
    expect(svc.state.heading * 57.2958).toBeCloseTo(160, 0);
    for (let i = 0; i < 600; i++) sys.update(frame(eng));
    expect(Math.abs(svc.state.position[1] - 3200)).toBeLessThan(15);
    expect(svc.info).toBe(AIRCRAFT_INFO.pc21);
  });
  it('holds an on-ground spawn until terrain is available, then places the wheels', () => {
    const sys = new FlightSimSystem();
    const eng = fakeEngine(null);
    sys.init(eng);
    sys.reset({ position: [100, 500, 100], heading: 1, speed: 0, onGround: true, aircraft: 'fa18' });
    expect(sys.state.id).toBe('fa18');
    for (let i = 0; i < 60; i++) sys.update(frame(eng));
    expect(sys.state.position[1]).toBe(500); // held
    (eng as { terrain: unknown }).terrain = { heightAt: () => 420, loadProgress: 1 };
    for (let i = 0; i < 120; i++) sys.update(frame(eng));
    expect(sys.state.onGround).toBe(true);
    expect(sys.state.agl).toBeLessThan(0.05);
    expect(sys.state.crashed).toBe(false);
  });
  it('airborne with no terrain loaded keeps flying; switching aircraft at runtime works', () => {
    const sys = new FlightSimSystem();
    const eng = fakeEngine({ heightAt: () => null, loadProgress: 0 });
    sys.init(eng);
    for (const id of ['c172', 'fa18', 'c172f', 'pc21'] as const) {
      sys.reset({ position: [0, 2000, 0], heading: 0, speed: id === 'c172' || id === 'c172f' ? 55 : 150, onGround: false, aircraft: id });
      for (let i = 0; i < 300; i++) sys.update(frame(eng));
      expect(sys.state.id).toBe(id);
      expect(sys.info.id).toBe(id);
      expect(Math.abs(sys.state.position[1] - 2000)).toBeLessThan(15);
    }
  });
  it('seaplane spawn on a lake floats with the gear up', () => {
    const sys = new FlightSimSystem();
    const eng = fakeEngine({ heightAt: () => 372, isWater: () => true, loadProgress: 1 });
    sys.init(eng);
    sys.reset({ position: [0, 372, 0], heading: 0, speed: 0, onGround: true, aircraft: 'c172f' });
    for (let i = 0; i < 600; i++) sys.update(frame(eng));
    expect(sys.state.onWater).toBe(true);
    expect(sys.controls.gearDown).toBe(false);
    expect(sys.state.crashed).toBe(false);
  });
  // Regression (browser, Lake Thun): water flag only true once finer tiles load, lake level
  // shifting by metres as tiles refine, terrain missing at reset time.
  it('seaplane reset over a lake whose water flag / level change as terrain refines ends up floating, gear up', () => {
    const lake = { level: 558.4, water: false };
    const terrain = { heightAt: () => lake.level, isWater: () => lake.water, loadProgress: 0.3 };
    const eng = fakeEngine(terrain);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 560, 0], heading: 1, speed: 0, onGround: true, aircraft: 'c172f' });
    for (let i = 0; i < 60; i++) sys.update(frame(eng));
    expect(sys.state.onGround).toBe(true); // coarse tile: looks like land, sits on its wheels
    lake.water = true; // finer tile: it is the lake
    for (let i = 0; i < 60 * 15; i++) sys.update(frame(eng));
    expect(sys.state.onWater).toBe(true);
    expect(sys.state.onGround).toBe(false);
    expect(sys.controls.gearDown).toBe(false);
    expect(sys.state.gear).toBeLessThan(0.05);
    expect(sys.state.engineRunning).toBe(true);
    // lake level moves by metres between tiles: re-seated smoothly, no crash, no launch
    for (const level of [561.2, 557.0, 559.5]) {
      lake.level = level;
      let maxVy = 0;
      for (let i = 0; i < 60 * 10; i++) { sys.update(frame(eng)); maxVy = Math.max(maxVy, Math.abs(sys.state.velocity[1])); }
      expect(sys.state.crashed).toBe(false);
      expect(sys.state.onWater).toBe(true);
      expect(maxVy).toBeLessThan(0.5);
      expect(Math.abs(sys.state.position[1] - level - 1.3)).toBeLessThan(1);
    }
  });
  it('seaplane spawn held until terrain loads, then floats with the gear lever up', () => {
    const eng = fakeEngine(null);
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 600, 0], heading: 0, speed: 0, onGround: true, aircraft: 'c172f' });
    for (let i = 0; i < 30; i++) sys.update(frame(eng));
    (eng as { terrain: unknown }).terrain = { heightAt: () => 558.4, isWater: () => true, loadProgress: 1 };
    for (let i = 0; i < 60 * 15; i++) sys.update(frame(eng));
    expect(sys.state.onWater).toBe(true);
    expect(sys.controls.gearDown).toBe(false);
    expect(sys.state.gear).toBeLessThan(0.05);
    expect(sys.state.crashed).toBe(false);
  });
  it('landplane on-ground spawn over water becomes a trimmed air start', () => {
    const eng = fakeEngine({ heightAt: () => 558.4, isWater: () => true, loadProgress: 1 });
    const sys = new FlightSimSystem();
    sys.init(eng);
    sys.reset({ position: [0, 560, 0], heading: 0, speed: 0, onGround: true, aircraft: 'c172' });
    expect(sys.placementPending).toBe(true); // frozen until the surface data is stable, then the air start follows
    for (let i = 0; i < 60 * 20; i++) sys.update(frame(eng));
    expect(sys.state.crashed).toBe(false);
    expect(sys.state.altitude).toBeGreaterThan(558.4 + 200);
  });
});
