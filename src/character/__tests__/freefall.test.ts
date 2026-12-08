import { describe, expect, it } from 'vitest';
import { isa, createAtmosphere } from '../../sim/atmosphere';
import { StillAir } from '../../sim/env';
import { FreefallBody, createFreefallControls, VT_BELLY } from '../freefall';

function fall(alt: number, ctl = createFreefallControls(), seconds = 25, wind?: [number, number, number]) {
  const b = new FreefallBody();
  b.start([0, alt, 0], [0, 0, 0], 0, null, null, 0);
  const air = new StillAir(0, wind);
  for (let t = 0; t < seconds; t += 1 / 60) {
    b.step(1 / 60, ctl, air);
    b.position[1] = alt; // hold altitude: measure the terminal velocity at that density
  }
  return b;
}

describe('freefall terminal velocity', () => {
  it('belly-to-earth ≈ 55 m/s at sea level (±10 %)', () => {
    const b = fall(0);
    expect(-b.velocity[1]).toBeGreaterThan(55 * 0.9);
    expect(-b.velocity[1]).toBeLessThan(55 * 1.1);
  });
  it('head-down ≈ 80–90 m/s at sea level', () => {
    const c = createFreefallControls(); c.headDown = true;
    const b = fall(0, c);
    expect(-b.velocity[1]).toBeGreaterThan(80 * 0.95);
    expect(-b.velocity[1]).toBeLessThan(90 * 1.05);
  });
  it('is faster in thin air: 6000 m ≈ sqrt(rho0/rho) × 55', () => {
    const rho = isa(6000, createAtmosphere()).density;
    const expected = VT_BELLY * Math.sqrt(1.225 / rho);
    const b = fall(6000);
    expect(expected).toBeGreaterThan(70);
    expect(Math.abs(-b.velocity[1] - expected) / expected).toBeLessThan(0.1);
  });
  it('tracking glides about 1:1 and sinks slower than belly', () => {
    const c = createFreefallControls(); c.pitch = -1;
    const b = fall(1000, c);
    const vh = Math.hypot(b.velocity[0], b.velocity[2]);
    const vs = -b.velocity[1];
    expect(vh / vs).toBeGreaterThan(0.8);
    expect(vh / vs).toBeLessThan(1.25);
    // heading 0 = north = −Z
    expect(b.velocity[2]).toBeLessThan(-20);
  });
  it('drifts with the wind', () => {
    const b = fall(2000, createFreefallControls(), 20, [8, 0, 0]);
    expect(b.velocity[0]).toBeGreaterThan(7);
  });
});

describe('freefall attitude', () => {
  it('stabilises belly-to-earth within ~3 s after a tumbling exit', () => {
    const b = new FreefallBody();
    const q = new Float64Array([Math.sin(1.2), 0, 0, Math.cos(1.2)]);
    b.start([0, 4000, 0], [60, 0, 0], 0, q, [4, -3, 2], 1);
    const air = new StillAir();
    const c = createFreefallControls();
    expect(b.attitudeError()).toBeGreaterThan(0.5);
    for (let t = 0; t < 4; t += 1 / 60) b.step(1 / 60, c, air);
    expect(b.attitudeError()).toBeLessThan(0.25);
    expect(b.stability).toBe(1);
    // face (−Z of the figure) points roughly along the motion through the air
    for (let t = 0; t < 15; t += 1 / 60) b.step(1 / 60, c, air);
    const x = b.orientation[0], y = b.orientation[1], z = b.orientation[2], w = b.orientation[3];
    const faceY = -(2 * (y * z - w * x));
    expect(faceY).toBeLessThan(-0.9);
  });
  it('turns with the turn input', () => {
    const b = fall(3000);
    const c = createFreefallControls(); c.turn = 1;
    const h0 = b.heading;
    b.step(0.5, c, new StillAir());
    expect(b.heading - h0).toBeGreaterThan(0.5);
  });
});
