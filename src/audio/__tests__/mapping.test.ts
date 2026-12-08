import { describe, expect, it } from 'vitest';
import * as M from '../mapping';
import { ActuatorTracker, CrossDetector, EdgeDetector, SwitchTracker, TouchdownDetector } from '../events';
import { defaultControls } from '../../sim/types';

describe('engine frequencies', () => {
  it('blade pass', () => {
    expect(M.bladePassHz(2000, 5)).toBeCloseTo(166.67, 1);
    expect(M.bladePassHz(2400, 2)).toBeCloseTo(80, 5);
  });
  it('piston firing = rpm/60*2', () => {
    expect(M.pistonFiringHz(2700)).toBeCloseTo(90, 5);
    expect(M.pistonFiringHz(700)).toBeCloseTo(23.33, 1);
  });
  it('lumpiness drops with rpm', () => {
    expect(M.pistonLumpiness(700)).toBe(1);
    expect(M.pistonLumpiness(2400)).toBe(0);
  });
  it('engine kinds', () => {
    expect(M.engineKindFor('pc21')).toBe('turboprop');
    expect(M.engineKindFor('fa18')).toBe('jet');
    expect(M.engineKindFor('c172f')).toBe('piston');
  });
});

describe('propagation', () => {
  it('doppler: approaching raises pitch, receding lowers', () => {
    expect(M.dopplerFactor(0, -100)).toBeGreaterThan(1);
    expect(M.dopplerFactor(0, 100)).toBeLessThan(1);
    expect(M.dopplerFactor(0, -100)).toBeCloseTo(340 / 240, 5);
    expect(M.dopplerFactor(0, 0)).toBe(1);
    expect(M.dopplerFactor(50, 50)).toBeCloseTo(390 / 390, 5);
  });
  it('doppler is bounded for supersonic approach', () => {
    const f = M.dopplerFactor(0, -600);
    expect(f).toBeLessThanOrEqual(2);
    expect(Number.isFinite(f)).toBe(true);
  });
  it('doppler from vectors', () => {
    const [f, d] = M.dopplerFromVectors([0, 0, 0], [0, 0, 0], [0, 0, -1000], [0, 0, 100]); // coming towards the listener
    expect(f).toBeGreaterThan(1);
    expect(d).toBeCloseTo(1000);
    const [g] = M.dopplerFromVectors([0, 0, 0], [0, 0, 0], [0, 0, -1000], [0, 0, -100]);
    expect(g).toBeLessThan(1);
    const [h] = M.dopplerFromVectors([0, 0, 0], [0, 0, -50], [0, 0, -100], [0, 0, -50]); // chase: no shift
    expect(h).toBeCloseTo(1, 5);
  });
  it('distance gain / absorption', () => {
    expect(M.distanceGain(10)).toBe(1);
    expect(M.distanceGain(120)).toBeLessThan(0.6);
    expect(M.distanceGain(1000)).toBeLessThan(M.distanceGain(500));
    expect(M.absorptionCutoff(0)).toBe(20000);
    expect(M.absorptionCutoff(3000)).toBeLessThan(M.absorptionCutoff(300));
    expect(M.absorptionCutoff(1e6)).toBe(350);
    expect(M.propagationDelay(3400)).toBeCloseTo(10);
    expect(M.propagationDelay(1e6)).toBe(20);
  });
  it('interior/exterior mix is equal power', () => {
    for (const i of [0, 0.3, 0.5, 1]) {
      const m = M.interiorExteriorMix(i);
      expect(m.int ** 2 + m.ext ** 2).toBeCloseTo(1, 6);
    }
    expect(M.interiorExteriorMix(1).ext).toBeCloseTo(0);
    expect(M.isInterior('cockpit', true, 'aircraft')).toBe(true);
    expect(M.isInterior('cockpit', false, 'aircraft')).toBe(false);
    expect(M.isInterior('chase', true, undefined)).toBe(false);
    expect(M.isInterior('cockpit', true, 'freefall')).toBe(false);
  });
  it('nozzle directivity: behind louder than front', () => {
    const back = M.nozzleDirectivity(1), front = M.nozzleDirectivity(-1);
    expect(back.gain).toBeCloseTo(1);
    expect(front.gain).toBeCloseTo(0.3);
    expect(back.cut).toBeGreaterThan(front.cut);
  });
});

describe('airframe', () => {
  it('wind roar grows with q', () => {
    expect(M.windRoar(100, 20).gain).toBeLessThan(M.windRoar(10000, 130).gain);
    expect(M.windRoar(10000, 130).cutoff).toBeGreaterThan(M.windRoar(100, 20).cutoff);
  });
  it('rumble needs flow', () => {
    expect(M.airframeRumble(1, 0, 0, 0)).toBe(0);
    expect(M.airframeRumble(1, 1, 1, 20000)).toBe(1);
  });
  it('transonic peak near mach 1', () => {
    expect(M.transonicRumble(0.99)).toBeCloseTo(1);
    expect(M.transonicRumble(0.5)).toBeLessThan(0.01);
  });
  it('g strain thresholds', () => {
    expect(M.gStrain(4)).toBe(0);
    expect(M.gStrain(5.5)).toBeGreaterThan(0);
    expect(M.gStrain(9)).toBe(1);
    expect(M.gBreathInterval(1)).toBeLessThan(M.gBreathInterval(0));
  });
});

describe('warnings', () => {
  const base: M.WarnInput = { id: 'fa18', onGround: false, stalled: false, buffet: 0, gear: 0, flaps: 0, throttle: 0.1, agl: 100, verticalSpeed: -3, overspeed: false, engineRunning: true, occupied: true };
  it('stall warning with hysteresis', () => {
    expect(M.stallWarning({ onGround: false, stalled: false, buffet: 0.1, occupied: true }, false)).toBe(false);
    expect(M.stallWarning({ onGround: false, stalled: false, buffet: 0.2, occupied: true }, false)).toBe(true);
    expect(M.stallWarning({ onGround: false, stalled: false, buffet: 0.08, occupied: true }, true)).toBe(true);
    expect(M.stallWarning({ onGround: false, stalled: false, buffet: 0.03, occupied: true }, true)).toBe(false);
    expect(M.stallWarning({ onGround: true, stalled: true, buffet: 1, occupied: true }, false)).toBe(false);
  });
  it('gear warning', () => {
    expect(M.gearWarning(base)).toBe(true);
    expect(M.gearWarning({ ...base, gear: 1 })).toBe(false);
    expect(M.gearWarning({ ...base, agl: 2000 })).toBe(false);
    expect(M.gearWarning({ ...base, id: 'c172' })).toBe(false);
    expect(M.gearWarning({ ...base, onGround: true })).toBe(false);
    expect(M.gearWarning({ ...base, throttle: 0.9, flaps: 0 })).toBe(false);
  });
  it('overspeed / fuel', () => {
    expect(M.overspeedWarning({ overspeed: true, occupied: true })).toBe(true);
    expect(M.lowFuel(50, 1000)).toBe(true);
    expect(M.lowFuel(500, 1000)).toBe(false);
    expect(M.lowFuel(0, 1000)).toBe(false);
  });
  it('stall horn rises with buffet', () => { expect(M.stallHornFreq(1)).toBeGreaterThan(M.stallHornFreq(0)); });
});

describe('ground & ambience', () => {
  it('surface guess', () => {
    expect(M.guessSurface(2500, 2000, 0.8)).toBe('snow');
    expect(M.guessSurface(1000, 2000, 0.8)).toBe('grass');
    expect(M.guessSurface(2500, 2000, 0.1, 'asphalt')).toBe('asphalt');
  });
  it('touchdown screech scales with sink', () => {
    expect(M.touchdownScreech(3, 0.5)).toBeGreaterThan(M.touchdownScreech(0.5, 0));
    expect(M.touchdownScreech(0.05, 0)).toBe(0);
  });
  it('float water regimes', () => {
    expect(M.floatWater(3, 1, true).gurgle).toBeGreaterThan(M.floatWater(25, 0.2, true).gurgle);
    expect(M.floatWater(25, 0.2, true).hiss).toBeGreaterThan(M.floatWater(3, 1, true).hiss);
    expect(M.floatWater(25, 0.2, false).hiss).toBe(0);
  });
  it('seasonal ambience', () => {
    expect(M.birdActivity(0.5, 150, 600, 0, 2)).toBeGreaterThan(0.5);
    expect(M.birdActivity(-0.2, 150, 600, 0, 2)).toBe(0);
    expect(M.birdActivity(0.5, 10, 600, 0, 2)).toBe(0);
    expect(M.birdActivity(0.5, 150, 3000, 0, 2)).toBe(0);
    expect(M.cowbellActivity(0.5, 200, 1500, 0)).toBeGreaterThan(0.9);
    expect(M.cowbellActivity(0.5, 200, 500, 0)).toBe(0);
    expect(M.cowbellActivity(0.5, 20, 1500, 0)).toBe(0);
    expect(M.cricketActivity(0.0, 200, 500, 0)).toBeGreaterThan(0.5);
    expect(M.cricketActivity(0.8, 200, 500, 0)).toBe(0);
  });
  it('thunder / bells', () => {
    expect(M.thunderPossible(0.7, 0.9)).toBe(true);
    expect(M.thunderPossible(0.7, 0.5)).toBe(false);
    expect(M.thunderInterval(1)).toBeLessThan(M.thunderInterval(0.65));
    expect(M.churchStrikes(0)).toBe(12);
    expect(M.churchStrikes(15)).toBe(3);
  });
  it('ambience ducked while engine runs', () => {
    expect(M.ambienceLevel(0, 0, false)).toBe(1);
    expect(M.ambienceLevel(1, 0, false)).toBeLessThan(0.2);
    expect(M.ambienceLevel(1, 1, true)).toBe(1);
  });
  it('freefall wind and crash', () => {
    expect(M.freefallWind(60).gain).toBeCloseTo(1);
    expect(M.freefallWind(5).gain).toBeLessThan(0.15);
    expect(M.crashSound(60, 100, false).fire).toBe(true);
    expect(M.crashSound(60, 100, true).fireball).toBe(0);
    expect(M.fireGain(10, 0)).toBe(1);
    expect(M.fireGain(10, 600)).toBeLessThan(0.05);
  });
});

describe('event state machines', () => {
  it('actuator emits start, mark, end and stop', () => {
    const t = new ActuatorTracker(0.1);
    const ev: string[] = [];
    const push = (e: string[]) => ev.push(...e);
    push(t.update(0, 0.016));
    for (let i = 1; i <= 100; i++) push(t.update(i / 100, 0.016));
    for (let i = 0; i < 10; i++) push(t.update(1, 0.016));
    expect(ev).toEqual(['start', 'mark-out', 'at-1', 'stop']);
    ev.length = 0;
    for (let i = 99; i >= 0; i--) push(t.update(i / 100, 0.016));
    for (let i = 0; i < 10; i++) push(t.update(0, 0.016));
    expect(ev).toEqual(['start', 'mark-in', 'at-0', 'stop']);
  });
  it('edge + cross detectors', () => {
    const e = new EdgeDetector();
    expect([e.update(false), e.update(true), e.update(true), e.update(false)]).toEqual([0, 1, 0, -1]);
    const c = new CrossDetector(1.02, 0.98);
    expect([c.update(0.9), c.update(1.0), c.update(1.05), c.update(1.0), c.update(0.97)]).toEqual([0, 0, 1, 0, -1]);
  });
  it('switch tracker', () => {
    const s = new SwitchTracker();
    const c = defaultControls();
    expect(s.update(c)).toEqual([]);
    c.gearDown = false; c.landingLights = true;
    expect(s.update(c)).toEqual(['gear', 'landingLights']);
    expect(s.update(c)).toEqual([]);
    c.flaps = 0.5;
    expect(s.update(c)).toEqual(['flaps']);
  });
  it('touchdown detector', () => {
    const d = new TouchdownDetector();
    expect(d.update(true, 0)).toBeNull();
    d.update(false, -2.5);
    d.update(false, -3);
    expect(d.update(true, 0)?.sink).toBe(3);
    expect(d.update(true, 0)).toBeNull();
  });
});

describe('a320 / traffic', () => {
  it('kinds', () => {
    expect(M.engineKindFor('a320')).toBe('turbofan');
    expect(M.hasRetractableGear('a320')).toBe(true);
    expect(M.trafficKind('airliner')).toBe('jet');
    expect(M.trafficKind('helicopter')).toBe('heli');
    expect(M.trafficKind('balloon')).toBeNull();
    expect(M.trafficKind('c172')).toBe('prop');
    expect(M.trafficGain(20000, 'jet')).toBe(0);
  });
  it('reverser / fuselage / buzzsaw', () => {
    expect(M.reverserActive(true, 0, 0.8, 50)).toBe(true);
    expect(M.reverserActive(true, 0.5, 0.8, 50)).toBe(false);
    expect(M.insideFuselage(0.5, 0, -3)).toBe(true);
    expect(M.insideFuselage(6, 0, -3)).toBe(false);
    expect(M.cabinDrone(8)).toBeGreaterThan(M.cabinDrone(-10));
    expect(M.buzzSaw(0.5)).toBe(0);
    expect(M.buzzSaw(1)).toBe(1);
    expect(M.fanBladePassHz(1)).toBeCloseTo(3228, 0);
    expect(M.spoolHowl(-1)).toBe(0);
    expect(M.apuActive('a320', true, 0, false)).toBe(true);
  });
});
