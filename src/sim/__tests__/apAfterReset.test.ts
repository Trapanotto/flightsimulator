import { describe, expect, it } from 'vitest';
import { FlightSimSystem } from '../system';
import { createEnvironment } from '../../engine/environment';

describe('autopilot engaged right after a teleport', () => {
  for (const hitch of [1 / 60, 0.1, 0.25, 0.5, 1, 3]) {
    it(`stays numerically sane with a ${hitch.toFixed(2)} s frame hitch`, () => {
      const sim = new FlightSimSystem();
      const env = createEnvironment();
      const frame = { dt: 1 / 60, env } as { dt: number; env: unknown } as never as { dt: number };
      for (let i = 0; i < 120; i++) sim.update(frame as never);
      sim.reset({ position: [83000, 950, -46000], heading: Math.PI, speed: 80, onGround: false });
      sim.controls.autopilot = true;
      let maxG = 0, maxTas = 0;
      for (let i = 0; i < 600; i++) {
        frame.dt = i % 30 === 5 ? hitch : 1 / 60;
        sim.update(frame as never);
        maxG = Math.max(maxG, Math.abs(sim.state.gForce[1]));
        maxTas = Math.max(maxTas, sim.state.tas);
      }
      expect(maxG).toBeLessThan(9);
      expect(maxTas).toBeLessThan(200);
      expect(Math.abs(sim.state.altitude - 950)).toBeLessThan(150);
    });
  }
});
