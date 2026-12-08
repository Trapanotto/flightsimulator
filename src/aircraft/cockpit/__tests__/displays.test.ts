import { describe, expect, it } from 'vitest';
import { AIRCRAFT_INFO } from '../../../sim/aircraft';
import { createState } from '../../../sim/model';
import type { AircraftId, AircraftState } from '../../../sim/types';
import { createMockCtx, mockStats } from '../ctx';
import type { CockpitData } from '../data';
import { drawHUD } from '../displays/hud';
import { InstrumentModel } from '../instruments';
import { staticMapSource } from '../map';
import { buildCockpit } from '../system';

const IDS: AircraftId[] = ['pc21', 'fa18', 'c172', 'c172f', 'a320'];
const map = staticMapSource();

function states(id: AircraftId): [string, (s: AircraftState) => void][] {
  return [
    ['parked', (s) => { s.onGround = true; s.engineRunning = false; s.fuel = 0; }],
    ['cruise', (s) => { Object.assign(s, { ias: 120, tas: 130, groundSpeed: 130, altitude: 3000, agl: 2500, verticalSpeed: 2, engineRunning: true, engineN: 0.9, propRpm: 2300, fuel: 300, fuelCapacity: 600, fuelFlow: 0.05, throttle: 0.8 }); s.velocity[2] = -130; }],
    ['inverted dive', (s) => { Object.assign(s, { ias: 400, tas: 450, groundSpeed: 420, altitude: 500, agl: 5, verticalSpeed: -150, aoa: -0.3, stalled: true, buffet: 1, overspeed: true, mach: 1.4, afterburner: 1 }); s.orientation = new Float64Array([0, 0, 1, 0]); s.gForce = new Float64Array([0.5, -3, 0]) as never; s.velocity[1] = -150; s.angularVelocity = new Float64Array([2, -3, 5]) as never; }],
    ['extreme', (s) => { Object.assign(s, { ias: 1e5, tas: 1e5, altitude: 1e6, agl: -50, verticalSpeed: 1e5, fuel: -5, fuelCapacity: 0, engineN: 5, propRpm: 1e6, fuelFlow: 1e3, mach: 99, aoa: 3, sideslip: -3, gear: 0.5 }); s.controls.gearDown = false; s.controls.autopilot = true; }],
    ['nan', (s) => { Object.assign(s, { ias: NaN, tas: NaN, groundSpeed: NaN, altitude: NaN, agl: NaN, verticalSpeed: NaN, fuel: NaN, engineN: NaN, propRpm: NaN, aoa: NaN, flaps: NaN, gear: NaN, throttle: NaN, mach: NaN }); s.velocity = new Float64Array([NaN, NaN, NaN]) as never; s.windAtAircraft = new Float64Array([NaN, 0, NaN]) as never; void id; }],
  ];
}

describe.each(IDS)('display painters %s', (id) => {
  const def = buildCockpit(id)!;
  it.each(states(id))('%s: no throw, no non-finite canvas arguments', (_name, setup) => {
    const s = createState(id);
    setup(s);
    const inst = new InstrumentModel(id);
    for (let i = 0; i < 3; i++) inst.update(s, AIRCRAFT_INFO[id], 0.05, 21.5);
    for (const night of [0, 1]) {
      const d: CockpitData = { s, info: AIRCRAFT_INFO[id], inst, time: 12.3, map, night };
      mockStats.nonFinite = 0;
      for (const dd of def.displays) {
        const ctx = createMockCtx();
        expect(() => dd.paint(ctx, dd.rect.w, dd.rect.h, d), dd.name).not.toThrow();
      }
      if (def.hud) expect(() => drawHUD(createMockCtx(), def.hud!.size, def.hud!.size, d, def.hud!.style)).not.toThrow();
      expect(mockStats.nonFinite).toBe(0);
    }
  });
});
