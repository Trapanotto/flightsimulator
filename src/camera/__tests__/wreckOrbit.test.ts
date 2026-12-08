import { describe, expect, it } from 'vitest';
import { MAX_DISTANCE, MIN_CLEARANCE, MIN_DISTANCE, WreckOrbit, type WreckPose } from '../wreckOrbit';
import { CameraSystem } from '../cameraSystem';
import { Camera } from '../../engine/camera';
import { PLAYER_SERVICE } from '../../sim/types';
import { quat, v3 } from '../../core/math';

const pose = (): WreckPose => ({ pos: v3(), q: quat(), fov: 60, near: 0.1 });
const flat = (h: number) => ({ heightAt: () => h });
const dist = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('WreckOrbit', () => {
  it('never comes closer than 40 m, starts from the normal camera, orbits slowly', () => {
    const o = new WreckOrbit();
    const out = pose();
    const c = [100, 50, -200];
    const from = [110, 55, -190]; // normal chase camera only 14 m from the wreck
    let minD = Infinity, maxD = 0, a0 = 0, a1 = 0;
    for (let i = 0; i < 60 * 40; i++) {
      o.update(1 / 60, true, c, 6, flat(40), 0, 0, 0, from, out);
      const d = dist(out.pos, c);
      if (i > 0) { minD = Math.min(minD, d); maxD = Math.max(maxD, d); }
      if (i === 60 * 10) a0 = Math.atan2(out.pos[0] - c[0], out.pos[2] - c[2]);
      if (i === 60 * 20) a1 = Math.atan2(out.pos[0] - c[0], out.pos[2] - c[2]);
    }
    expect(minD).toBeGreaterThan(MIN_DISTANCE - 1);
    expect(maxD).toBeLessThan(MAX_DISTANCE * 1.7);
    const rate = Math.abs(a1 - a0) / 10;
    expect(rate).toBeGreaterThan(0.05);
    expect(rate).toBeLessThan(0.25);
  });
  it('large debris fields push the camera further out; zoom is limited', () => {
    expect(WreckOrbit.distanceFor(2)).toBe(MIN_DISTANCE);
    expect(WreckOrbit.distanceFor(20)).toBeGreaterThan(MIN_DISTANCE + 20);
    expect(WreckOrbit.distanceFor(2, 1.6)).toBeLessThan(MAX_DISTANCE * 1.7);
  });
  it('stays above the terrain and keeps a clear line of sight over a ridge', () => {
    const o = new WreckOrbit();
    const out = pose();
    // a 60 m ridge east of the wreck
    const ridge = { heightAt: (x: number) => (x > 120 && x < 200 ? 100 : 40) };
    const c = [100, 42, 0];
    let worst = Infinity;
    for (let i = 0; i < 60 * 70; i++) {
      o.update(1 / 60, true, c, 6, ridge, 0, 0, 0, [100, 60, 60], out);
      if (i > 60 * 3) worst = Math.min(worst, out.pos[1] - ridge.heightAt(out.pos[0]));
    }
    expect(worst).toBeGreaterThan(MIN_CLEARANCE - 0.5);
  });
  it('fades in after the crash and out again after a reset', () => {
    const o = new WreckOrbit();
    const out = pose();
    const c = [0, 10, 0];
    expect(o.update(1 / 60, true, c, 6, flat(0), 0, 0, 0, [0, 12, 30], out)).toBeGreaterThan(0);
    for (let i = 0; i < 60 * 3; i++) o.update(1 / 60, true, c, 6, flat(0), 0, 0, 0, [0, 12, 30], out);
    expect(o.weight).toBe(1);
    for (let i = 0; i < 60 * 2; i++) o.update(1 / 60, false, c, 6, flat(0), 0, 0, 0, [0, 12, 30], out);
    expect(o.weight).toBe(0);
    expect(o.engaged).toBe(false);
  });
  it('the camera looks at the wreck', () => {
    const o = new WreckOrbit();
    const out = pose();
    const c = [0, 10, 0];
    for (let i = 0; i < 120; i++) o.update(1 / 60, true, c, 6, flat(0), 0, 0, 0, [0, 12, 50], out);
    // forward vector (-Z rotated by q) points from the camera to the centre
    const q = out.q;
    const fx = -2 * (q[0] * q[2] + q[3] * q[1]), fy = -2 * (q[1] * q[2] - q[3] * q[0]), fz = -(1 - 2 * (q[0] * q[0] + q[1] * q[1]));
    const dx = c[0] - out.pos[0], dy = c[1] + 1.5 - out.pos[1], dz = c[2] - out.pos[2];
    const l = Math.hypot(dx, dy, dz);
    expect(fx * dx / l + fy * dy / l + fz * dz / l).toBeGreaterThan(0.99);
  });
});

describe('CameraSystem after a crash', () => {
  it('switches to the wreck orbit while the destruction service is active, and back after the reset', () => {
    const cam = new CameraSystem();
    const state = { position: v3(), orientation: quat(), velocity: v3(), gForce: [0, 1, 0], heading: 0, pitch: 0, roll: 0, tas: 50 };
    state.position[0] = 500; state.position[1] = 80; state.position[2] = 500;
    const info = { eyePoint: [0, 1, 0], length: 8, height: 2.5, span: 11 };
    const destruction = { active: false, debrisCenter: new Float64Array([500, 80, 500]), debrisRadius: 6 };
    const services = new Map<string, unknown>([[PLAYER_SERVICE, { state, info }], ['destruction', destruction]]);
    const engine = { services, terrain: flat(0), fps: 60 };
    const frame = { dt: 1 / 60, camera: new Camera(), engine } as never as { camera: Camera };
    cam.setMode('chase');
    const run = (n: number) => { for (let i = 0; i < n; i++) cam.update(frame as never); };
    run(60);
    const d0 = dist(frame.camera.position, destruction.debrisCenter);
    expect(d0).toBeLessThan(40);
    destruction.active = true;
    run(60 * 8);
    expect(dist(frame.camera.position, destruction.debrisCenter)).toBeGreaterThan(MIN_DISTANCE - 1);
    expect(frame.camera.near).toBeGreaterThan(0.4);
    destruction.active = false;
    run(60 * 4);
    expect(dist(frame.camera.position, destruction.debrisCenter)).toBeLessThan(40);
  });
});

describe('wreck orbit in a forest', () => {
  it('lifts the camera above the crowns when the vegetation service reports canopy height, and falls back to 28 m', () => {
    for (const veg of [{ canopyHeightAt: () => 22 }, { isForest: () => true }]) {
      const cam = new CameraSystem();
      const state = { position: v3(), orientation: quat(), velocity: v3(), gForce: [0, 1, 0], heading: 0, pitch: 0, roll: 0, tas: 50 };
      state.position[0] = 0; state.position[1] = 10; state.position[2] = 0;
      const destruction = { active: true, debrisCenter: new Float64Array([0, 10, 0]), debrisRadius: 6 };
      const services = new Map<string, unknown>([[PLAYER_SERVICE, { state, info: { eyePoint: [0, 1, 0], length: 8, height: 2.5, span: 11 } }], ['destruction', destruction], ['vegetation', veg]]);
      const frame = { dt: 1 / 60, camera: new Camera(), engine: { services, terrain: { heightAt: () => 0 }, fps: 60 } };
      for (let i = 0; i < 60 * 12; i++) cam.update(frame as never);
      expect(frame.camera.position[1]).toBeGreaterThan(27.5);
    }
  });
});
