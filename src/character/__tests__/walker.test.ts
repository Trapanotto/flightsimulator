import { describe, expect, it } from 'vitest';
import { PlaneSurface } from '../../sim/env';
import type { WalkSurface } from '../../aircraft/lib/model';
import { RUN_SPEED, WALK_SPEED, Walker, toLocal, type WalkPlatform } from '../walker';

const DT = 1 / 60;
const fwd = { dirX: 0, dirZ: -1, run: false, jump: false };
const none = { dirX: 0, dirZ: 0, run: false, jump: false };

function deck(name: string, x0: number, x1: number, z0: number, z1: number, y: number): WalkSurface {
  return { name, part: 0, corners: [[x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0]], normal: [0, 1, 0], grip: 0.8 };
}
function platform(surfaces: WalkSurface[], boxes: WalkPlatform['boxes'] = [], pos = [0, 0, 0]) {
  return { key: 'p', frame: { position: Float64Array.from(pos), orientation: new Float64Array([0, 0, 0, 1]) }, surfaces, boxes, radius: 10 };
}

describe('walker on terrain', () => {
  it('walks at 1.6 m/s and runs at 4.5 m/s on flat ground', () => {
    const w = new Walker();
    const g = new PlaneSurface(100);
    w.place([0, 100, 0], 0);
    for (let i = 0; i < 120; i++) w.step(DT, fwd, g, []);
    expect(w.speed).toBeCloseTo(WALK_SPEED, 2);
    expect(w.position[1]).toBeCloseTo(100, 6);
    expect(w.grounded).toBe(true);
    for (let i = 0; i < 120; i++) w.step(DT, { ...fwd, run: true }, g, []);
    expect(w.speed).toBeCloseTo(RUN_SPEED, 2);
  });
  it('follows a walkable 30° slope uphill', () => {
    const w = new Walker();
    const g = new PlaneSurface(0, false, 0, Math.tan((30 * Math.PI) / 180)); // rises towards +Z
    w.place([0, 0, 0], Math.PI);
    for (let i = 0; i < 120; i++) w.step(DT, { dirX: 0, dirZ: 1, run: false, jump: false }, g, []);
    expect(w.position[2]).toBeGreaterThan(2.5);
    expect(w.position[1]).toBeCloseTo(w.position[2] * Math.tan((30 * Math.PI) / 180), 3);
    expect(w.sliding).toBe(false);
  });
  it('slides down faces steeper than 45° and cannot walk up them', () => {
    const w = new Walker();
    const g = new PlaneSurface(0, false, 0, Math.tan((55 * Math.PI) / 180));
    w.place([0, 0, 0], Math.PI);
    for (let i = 0; i < 120; i++) w.step(DT, { dirX: 0, dirZ: 1, run: true, jump: false }, g, []);
    expect(w.sliding).toBe(true);
    expect(w.position[2]).toBeLessThan(-0.5);
  });
  it('jumps and lands with an impact event', () => {
    const w = new Walker();
    const g = new PlaneSurface(10);
    let impact = -1;
    w.onLand = (s) => { impact = s; };
    w.place([0, 10, 0], 0);
    w.step(DT, none, g, []);
    w.step(DT, { ...none, jump: true }, g, []);
    let maxY = 0;
    for (let i = 0; i < 120; i++) { w.step(DT, none, g, []); maxY = Math.max(maxY, w.position[1]); }
    expect(maxY - 10).toBeGreaterThan(0.7);
    expect(w.grounded).toBe(true);
    expect(impact).toBeGreaterThan(3);
  });
  it('emits footsteps while walking', () => {
    const w = new Walker();
    let steps = 0;
    w.onFootstep = () => steps++;
    w.place([0, 0, 0], 0);
    for (let i = 0; i < 300; i++) w.step(DT, fwd, new PlaneSurface(0), []);
    expect(steps).toBeGreaterThan(5);
  });
  it('swims on lakes', () => {
    const w = new Walker();
    const lake = new PlaneSurface(372, true);
    w.place([0, 380, 0], 0, [0, -5, 0]);
    for (let i = 0; i < 240; i++) w.step(DT, fwd, lake, []);
    expect(w.swimming).toBe(true);
    expect(w.position[1]).toBeLessThan(372);
    expect(w.speed).toBeLessThan(1.4);
  });
});

describe('walker on aircraft platforms', () => {
  it('steps up ≤ 0.6 m onto a deck but not onto a 1.3 m wing', () => {
    const g = new PlaneSurface(0);
    const low = platform([deck('float', -1, 1, -6, -3, 0.4)]);
    const w = new Walker();
    w.place([0, 0, 0], 0);
    for (let i = 0; i < 180; i++) w.step(DT, fwd, g, [low]);
    expect(w.support).toBe('platform');
    expect(w.position[1]).toBeCloseTo(0.4, 6);
    const high = platform([deck('wing', -1, 1, -6, -3, 1.3)], [{ min: [-1, 1.0, -6], max: [1, 1.3, -3] }]);
    const w2 = new Walker();
    w2.place([0, 0, 0], 0);
    for (let i = 0; i < 180; i++) w2.step(DT, fwd, g, [high]);
    expect(w2.support).toBe('terrain');
    expect(w2.position[2]).toBeGreaterThan(-3 + 0.29);
  });
  it('hull boxes block walking through the fuselage', () => {
    const g = new PlaneSurface(0);
    const pl = platform([], [{ min: [-0.6, 0.2, -4], max: [0.6, 2, -2] }]);
    const w = new Walker();
    w.place([0.1, 0, 0], 0);
    for (let i = 0; i < 300; i++) w.step(DT, fwd, g, [pl]);
    expect(w.position[2]).toBeGreaterThan(-2 + 0.29);
  });
  it('rides a translating + rotating platform without moving relative to it', () => {
    const g = new PlaneSurface(-50);
    const pl = platform([deck('deck', -3, 3, -3, 3, 0.5)]);
    const w = new Walker();
    w.place([1, 0.5, 1], 0);
    w.step(DT, none, g, [pl]);
    expect(w.support).toBe('platform');
    const local0 = Array.from(toLocal([0, 0, 0], pl.frame, w.position));
    const h0 = w.heading;
    // platform moves 2 m/s east, climbs 0.5 m/s and yaws 30°/s
    for (let i = 1; i <= 180; i++) {
      const t = i * DT;
      pl.frame.position[0] = 2 * t; pl.frame.position[1] = 0.5 * t;
      const a = (30 * Math.PI / 180) * t;
      pl.frame.orientation[1] = Math.sin(a / 2); pl.frame.orientation[3] = Math.cos(a / 2);
      w.step(DT, none, g, [pl]);
    }
    const local1 = toLocal([0, 0, 0], pl.frame, w.position);
    expect(local1[0]).toBeCloseTo(local0[0], 4);
    expect(local1[1]).toBeCloseTo(local0[1], 4);
    expect(local1[2]).toBeCloseTo(local0[2], 4);
    // heading turned with the platform (+Y rotation = turning left = heading decreases)
    expect(w.heading - h0).toBeCloseTo(-Math.PI / 2, 3);
    // world velocity includes the platform motion
    expect(w.worldVelocity[1]).toBeCloseTo(0.5, 1);
  });
  it('walks off the edge of a platform and falls to the ground', () => {
    const g = new PlaneSurface(0);
    const pl = platform([deck('wing', -1, 1, -1, 1, 1.0)]);
    const w = new Walker();
    w.place([0, 1.0, 0], 0);
    for (let i = 0; i < 240; i++) w.step(DT, fwd, g, [pl]);
    expect(w.support).toBe('terrain');
    expect(w.position[1]).toBeCloseTo(0, 6);
  });
  it('stays inside a cabin floor unless near an exit', () => {
    const g = new PlaneSurface(0);
    const pl = { ...platform([deck('cabinFloor', -0.5, 0.5, -1, 1, 0.5)], [{ min: [-0.6, 0.3, -1.2], max: [0.6, 1.8, 1.2], hollow: true }]), exits: [[-1.0, 0, 0.8]] };
    const w = new Walker();
    w.place([0, 0.5, 0], 0);
    for (let i = 0; i < 240; i++) w.step(DT, fwd, g, [pl]);
    expect(w.support).toBe('platform');
    expect(w.position[2]).toBeGreaterThan(-1.05);
  });
});
