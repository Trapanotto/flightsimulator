import { describe, expect, it } from 'vitest';
import { AIRCRAFT_INFO } from '../../sim/aircraft';
import { registerAircraftModel } from '../../aircraft/render/system';
import { buildPC21 } from '../../aircraft/models/pc21';
import { buildFA18 } from '../../aircraft/models/fa18';
import { buildC172, buildC172F } from '../../aircraft/models/c172';
import { buildA320 } from '../../aircraft/models/a320';
import { harness } from './helpers';
import { groundExitOf, walkDataFromModel } from '../aircraftLink';
import { toLocal, toWorld } from '../walker';

registerAircraftModel('pc21', buildPC21);
registerAircraftModel('fa18', buildFA18);
registerAircraftModel('c172', buildC172);
registerAircraftModel('c172f', buildC172F);
registerAircraftModel('a320', buildA320);

const data = (id: 'pc21' | 'fa18' | 'c172' | 'c172f' | 'a320') => {
  const f = { pc21: buildPC21, fa18: buildFA18, c172: buildC172, c172f: buildC172F, a320: buildA320 }[id];
  return walkDataFromModel(f(), id, AIRCRAFT_INFO[id]);
};

describe('exit data of all aircraft', () => {
  it('Cessna 172: door exits at ground level, no wing walk, no snapping onto the wing', () => {
    const d = data('c172');
    expect(d.surfaces.some((s) => /wing/i.test(s.name))).toBe(false);
    for (const e of d.exits) {
      expect(e.height).toBeLessThan(0.2);
      expect(e.walkOut).toBe(true);
      expect(e.position[1]).toBeLessThan(d.groundY + 0.2);
      expect(e.ground[1]).toBeLessThan(d.groundY + 0.2);
    }
    expect(d.wingClimb).toBe(false);
  });
  it('Cessna 172 floatplane: exit stands on the float deck', () => {
    const d = data('c172f');
    for (const e of d.exits) {
      expect(e.float).toBe(true);
      expect(e.ground[1]).toBeCloseTo(e.position[1], 3);
      expect(e.position[1]).toBeLessThan(d.groundY + 1.2);
    }
  });
  it('PC-21 / F/A-18: the ground exit ends beside the aircraft on the ground, clear of the hull', () => {
    for (const id of ['pc21', 'fa18'] as const) {
      const d = data(id);
      const seat = d.seats[0];
      const e = groundExitOf(d, seat);
      expect(e.ground[1]).toBeLessThan(d.groundY + 0.8);
      for (const b of d.boxes) {
        if (b.hollow) continue;
        if (b.max[1] <= d.groundY + 0.55 || b.min[1] >= d.groundY + 1.75) continue;
        const cx = Math.min(Math.max(e.ground[0], b.min[0]), b.max[0]), cz = Math.min(Math.max(e.ground[2], b.min[2]), b.max[2]);
        expect(Math.hypot(e.ground[0] - cx, e.ground[2] - cz)).toBeGreaterThan(0.3);
      }
    }
    // the Hornet uses its boarding ladder
    const f = data('fa18');
    expect(groundExitOf(f, f.seats[0]).name).toBe('ladderLeft');
  });
  it('A320: only door 1L (stairs) can be walked through; stairs get rails', () => {
    const d = data('a320');
    const byName = Object.fromEntries(d.exits.map((e) => [e.name, e]));
    expect(byName.door1L.stairs).toBe(true);
    expect(byName.door1L.walkOut).toBe(true);
    expect(byName.door4L.walkOut).toBe(false);
    expect(byName.overwingL.walkOut).toBe(false);
    expect(byName.overwingR.walkOut).toBe(false);
    const stairs = d.surfaces.find((s) => /stairs1L/.test(s.name))!;
    const zs = stairs.corners.map((c) => c[2]);
    const rails = d.boxes.filter((b) => !b.hollow && b.min[2] < Math.min(...zs) && b.max[2] <= Math.min(...zs) + 1e-6 && b.max[1] - b.min[1] > 2);
    expect(rails.length).toBeGreaterThan(0);
  });
});

describe('ground exit scenarios', () => {
  it('Cessna 172: climbing out ends on the ground, prompt is "Einsteigen" (never wing)', () => {
    const h = harness(500);
    h.flight.reset({ position: [0, 500, 0], heading: 0, speed: 0, onGround: true, aircraft: 'c172' });
    h.step(30);
    h.interact();
    h.step(60 * 4);
    expect(h.ch.mode).toBe('onfoot');
    expect(h.ch.position[1]).toBeCloseTo(500, 1);
    expect(h.ch.walker.platform).toBeNull();
    expect(h.ch.prompt).toMatch(/Einsteigen/);
    expect(h.ch.prompt).not.toMatch(/Tragfläche/);
    // eye height of a standing person
    const eyeH = h.ch.eye[1] - h.ch.position[1];
    expect(eyeH).toBeGreaterThan(1.55);
    expect(eyeH).toBeLessThan(1.8);
  });
  it('PC-21: exit onto the ground, re-enter from there', () => {
    const h = harness(500);
    h.flight.reset({ position: [0, 500, 0], heading: 0, speed: 0, onGround: true, aircraft: 'pc21' });
    h.step(30);
    h.interact();
    h.step(60 * 4);
    expect(h.ch.mode).toBe('onfoot');
    expect(h.ch.position[1]).toBeCloseTo(500, 1);
    expect(h.ch.prompt).toMatch(/Einsteigen/);
    h.interact();
    h.step(60 * 4);
    expect(h.ch.mode).toBe('aircraft');
  });
  it('F/A-18: exit via the ladder to the ground', () => {
    const h = harness(500);
    h.flight.reset({ position: [0, 500, 0], heading: 0, speed: 0, onGround: true, aircraft: 'fa18' });
    h.step(30);
    h.interact();
    h.step(60 * 4);
    expect(h.ch.mode).toBe('onfoot');
    expect(h.ch.position[1]).toBeCloseTo(500, 1);
    expect(h.ch.prompt).toMatch(/Einsteigen/);
  });
});

/** Put the character into an aircraft cabin (feet at body point p) as a walking person. */
function enterCabin(h: ReturnType<typeof harness>, p: [number, number, number], heading: number) {
  const s = h.flight.state;
  for (let i = 0; i < 600 && h.flight.placementPending; i++) h.step(1);
  h.flight.setOccupied(false);
  const c = h.ch as unknown as { flow: { reset(p: string): void }; setMode(m: string): void; activity: string };
  c.flow.reset('outside');
  c.setMode('onfoot');
  c.activity = 'idle';
  const w = [0, 0, 0];
  toWorld(w, s, p);
  h.ch.walker.place(w, heading);
}

describe('A320 cabin', () => {
  it('eye height 1.6–1.75 m above the cabin floor, cannot leave through a door in flight', () => {
    const h = harness(0);
    h.flight.reset({ position: [0, 3000, 0], heading: 0, speed: 90, onGround: false, aircraft: 'a320' });
    h.step(30);
    const d = data('a320');
    // floor level of the aisle next to door 1: walk towards the left door
    const floorY = d.surfaces.find((s) => s.name === 'cabinAisleFwd')!.corners[0][1];
    enterCabin(h, [-0.2, floorY + 0.015, -9.5], 0);
    h.step(120);
    expect(h.ch.mode).toBe('onfoot');
    const eyeH = h.ch.eye[1] - h.ch.position[1];
    expect(eyeH).toBeGreaterThan(1.6);
    expect(eyeH).toBeLessThan(1.75);
    // walk sideways (left) for several seconds: stays inside, on the floor
    h.ch.walker.heading = 0;
    h.intent.moveX = -1;
    h.step(60 * 6);
    h.intent.moveX = 0;
    const loc = [0, 0, 0];
    toLocal(loc, h.flight.state, h.ch.position);
    expect(h.ch.mode).toBe('onfoot');
    expect(Math.abs(loc[0])).toBeLessThan(1.95);
    expect(loc[1]).toBeGreaterThan(floorY - 0.1);
  });
  it('in flight Enter at a door jumps out (freefall, aircraft velocity), on the ground the overwing exit stays closed', () => {
    const h = harness(0);
    h.flight.reset({ position: [0, 3000, 0], heading: 0, speed: 90, onGround: false, aircraft: 'a320' });
    h.step(30);
    const d = data('a320');
    const door = d.exits.find((e) => e.name === 'door1L')!;
    // stand inside next to door 1L
    const floorY = d.surfaces.find((s) => s.name === 'cabinAisleFwd')!.corners[0][1];
    // attach to the aisle first (the walker only follows the aircraft once grounded), then walk to the door
    enterCabin(h, [-0.2, floorY + 0.015, -11.0], 0);
    h.step(10);
    expect(h.ch.walker.platform).toBeTruthy();
    const here = [0, 0, 0];
    const where = () => toLocal(here, h.flight.state, h.ch.position);
    h.intent.moveY = 1;
    for (let i = 0; i < 400 && where()[2] > door.position[2] + 0.1; i++) h.step(1);
    h.intent.moveY = 0;
    h.intent.moveX = -1;
    for (let i = 0; i < 400 && where()[0] > -1.3; i++) h.step(1);
    h.intent.moveX = 0;
    h.step(30);
    const at = [0, 0, 0];
    toLocal(at, h.flight.state, h.ch.position);
    expect(Math.hypot(at[0] - door.position[0], at[2] - door.position[2])).toBeLessThan(1.4);
    expect(h.ch.prompt).toMatch(/Abspringen/);
    h.interact();
    h.step(60 * 2);
    expect(h.ch.mode).toBe('freefall');
    expect(Math.hypot(h.ch.velocity[0], h.ch.velocity[2])).toBeGreaterThan(60);
  });
  it('on the ground an overwing exit does not let you out', () => {
    const h = harness(0);
    h.flight.reset({ position: [0, 0, 0], heading: 0, speed: 0, onGround: true, aircraft: 'a320' });
    h.step(30);
    const d = data('a320');
    const ex = d.exits.find((e) => e.name === 'overwingL')!;
    enterCabin(h, [-0.9, d.surfaces.find((s) => s.name === 'cabinExitRow1')!.corners[0][1] + 0.015, ex.position[2]], 0);
    h.step(60);
    h.ch.walker.heading = 0;
    h.intent.moveX = -1;
    h.step(60 * 6);
    h.intent.moveX = 0;
    const loc = [0, 0, 0];
    toLocal(loc, h.flight.state, h.ch.position);
    expect(loc[0]).toBeGreaterThan(-2.0);
    expect(h.ch.mode).toBe('onfoot');
  });
});

describe('A320 cabin walls and doors (stress)', () => {
  // deterministic pseudo random
  const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
  for (const [label, onGround] of [['on the ground', true], ['in flight', false]] as const) {
    it(`never leaves the cabin except over the stairs / never falls through the floor (${label})`, () => {
      const h = harness(0);
      h.flight.reset(onGround
        ? { position: [0, 0, 0], heading: 0, speed: 0, onGround: true, aircraft: 'a320' }
        : { position: [0, 3000, 0], heading: 0, speed: 90, onGround: false, aircraft: 'a320' });
      h.step(30);
      const d = data('a320');
      const floorY = d.surfaces.find((s) => s.name === 'cabinAisleFwd')!.corners[0][1];
      const R = rng(onGround ? 7 : 11);
      const loc = [0, 0, 0];
      let leftViaStairs = 0;
      let viaStairs = false;
      for (let run = 0; run < 14; run++) {
        viaStairs = false;
        h.flight.reset(onGround
          ? { position: [0, 0, 0], heading: 0, speed: 0, onGround: true, aircraft: 'a320' }
          : { position: [0, 3000, 0], heading: 0, speed: 90, onGround: false, aircraft: 'a320' });
        h.step(5);
        enterCabin(h, [-0.2, floorY + 0.015, -11.0 + R() * 0.3], 0);
        h.step(10);
        const dt = [1 / 60, 1 / 30, 1 / 15, 0.1][run % 4];
        for (let seg = 0; seg < 40; seg++) {
          // bias towards door 1L (forward / left) so the door region is hit often
          const dir = R() < 0.5 ? DIRS[[1, 2, 4, 5][Math.floor(R() * 4)]] : DIRS[Math.floor(R() * 8)];
          h.intent.moveX = dir[0]; h.intent.moveY = dir[1];
          h.intent.run = R() < 0.3;
          const n = Math.max(1, Math.round((0.15 + R() * 0.9) / dt));
          for (let k = 0; k < n; k++) {
            h.step(1, dt);
            toLocal(loc, h.flight.state, h.ch.position);
            if (!onGround && !h.ch.walker.grounded) throw new Error(`ungrounded dt=${dt} run=${run} seg=${seg} k=${k}/${n} at ${loc.map((v) => v.toFixed(2))}`);
            if (h.ch.mode !== 'onfoot') throw new Error(`mode ${h.ch.mode} at ${loc.map((v) => v.toFixed(2))} run ${run} seg ${seg} dt ${dt}`);
            // below the cabin floor is only legal on the stairs (beyond the door sill, in the door strip)
            if (loc[1] < floorY - 0.2) {
              const onStairs = loc[0] < -1.85 && loc[2] > -12.7 && loc[2] < -11.4;
              if (onStairs && onGround) viaStairs = true;
              if (!viaStairs) throw new Error(`fell to y=${loc[1].toFixed(2)} at ${loc.map((v) => v.toFixed(2))} run ${run} dt ${dt}`);
              leftViaStairs++;
            }
            // never outside the fuselage tube without being on the stairs
            if (Math.abs(loc[0]) > 2.1 && loc[1] > floorY - 0.2 && !(loc[0] < -1.85 && loc[2] > -12.7 && loc[2] < -11.4)) throw new Error(`outside the cabin at ${loc.map((v) => v.toFixed(2))} ${h.ch.walker.grounded} ${h.ch.walker.surface?.name} run ${run} dt ${dt}`);
          }
        }
        h.intent.moveX = 0; h.intent.moveY = 0; h.intent.run = false;
      }
      if (!onGround) expect(leftViaStairs).toBe(0);
    });
  }
  it('the stairs path cabin floor -> door strip -> landing -> stairs -> ground is continuous', () => {
    const h = harness(0);
    h.flight.reset({ position: [0, 0, 0], heading: 0, speed: 0, onGround: true, aircraft: 'a320' });
    h.step(30);
    const d = data('a320');
    const door = d.exits.find((e) => e.name === 'door1L')!;
    const floorY = d.surfaces.find((s) => s.name === 'cabinAisleFwd')!.corners[0][1];
    enterCabin(h, [-0.2, floorY + 0.015, -11.0], 0);
    h.step(10);
    const loc = [0, 0, 0];
    const where = () => toLocal(loc, h.flight.state, h.ch.position);
    h.intent.moveY = 1;
    for (let i = 0; i < 400 && where()[2] > door.position[2] + 0.05; i++) h.step(1);
    h.intent.moveY = 0; h.intent.moveX = -1;
    let minY = 0;
    for (let i = 0; i < 900 && where()[0] > -6.3; i++) { h.step(1); minY = Math.min(minY, loc[1]); }
    h.intent.moveX = 0;
    h.step(30);
    where();
    // walked all the way down the stairs to the ground, smoothly
    expect(loc[0]).toBeLessThan(-5);
    expect(loc[1]).toBeLessThan(floorY - 3);
    expect(h.ch.mode).toBe('onfoot');
  });
});

describe('pavement height', () => {
  it('stands on the higher of terrain and airport pavement (optional airports service)', () => {
    const h = harness(0);
    h.flight.reset({ position: [500, 0, 500], heading: 0, speed: 0, onGround: true, aircraft: 'c172' });
    h.step(30);
    h.services.set('airports', { surfaceHeightAt: (x: number) => (x < 100 ? 0.35 : null) });
    enterCabin(h, [0, 0, 0], 0); // detaches the pilot (the aircraft is far away at 500/500)
    h.ch.walker.place([0, 2, 0], 0);
    h.step(90);
    expect(h.ch.position[1]).toBeCloseTo(0.35, 2);
    h.ch.walker.place([300, 2, 0], 0);
    h.step(60);
    expect(h.ch.position[1]).toBeCloseTo(0, 2);
  });
});

describe('third-person camera vs aircraft hull', () => {
  it('cameraClearance stops a camera ray at the fuselage / wing, free rays are untouched', () => {
    for (const id of ['c172', 'a320'] as const) {
      const h = harness(0);
      h.flight.reset({ position: [0, 0, 0], heading: 0, speed: 0, onGround: true, aircraft: id });
      h.step(30);
      const d = data(id);
      const s = h.flight.state;
      const ch = h.ch as unknown as { cameraClearance(o: ArrayLike<number>, d: ArrayLike<number>, m: number): number };
      // a point beside the aircraft at the height of the fuselage, ray towards the centre line (local -X on the right side)
      const tall = d.boxes.reduce((m, b) => Math.max(m, b.max[0]), 0);
      const o = [0, 0, 0], dir = [0, 0, 0];
      toWorld(o, s, [tall + 6, 0.5, 0]);
      toWorld(dir, s, [tall + 5, 0.5, 0]);
      dir[0] -= o[0]; dir[1] -= o[1]; dir[2] -= o[2];
      const hit = ch.cameraClearance(o, dir, 40);
      expect(hit).toBeLessThan(40);
      expect(hit).toBeGreaterThan(0.5);
      // same ray pointing away
      expect(ch.cameraClearance(o, [-dir[0], -dir[1], -dir[2]], 40)).toBe(40);
    }
  });
});

import { halfWidthAt, SKIN_T } from '../../aircraft/models/a320Cabin';

describe('walk surfaces stay inside the hull', () => {
  const sampleSurface = (cs: number[][]) => {
    const pts: number[][] = [];
    for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
      const u = i / 6, v = j / 6;
      const a = [cs[0][0] + (cs[3][0] - cs[0][0]) * u, cs[0][1] + (cs[3][1] - cs[0][1]) * u, cs[0][2] + (cs[3][2] - cs[0][2]) * u];
      const b = [cs[1][0] + (cs[2][0] - cs[1][0]) * u, cs[1][1] + (cs[2][1] - cs[1][1]) * u, cs[1][2] + (cs[2][2] - cs[1][2]) * u];
      pts.push([a[0] + (b[0] - a[0]) * v, a[1] + (b[1] - a[1]) * v, a[2] + (b[2] - a[2]) * v]);
    }
    return pts;
  };
  it('A320: every cabin floor point has 0.25 m to the lining at foot and head height (door sills / stairs / hatch sills excepted)', () => {
    const d = data('a320');
    let n = 0;
    for (const s of d.surfaces) {
      if (!/^cabin/.test(s.name) || /Door1L|Door4L|ExitSill/.test(s.name)) continue;
      for (const p of sampleSurface(s.corners as number[][])) {
        for (const h of [0.05, 1.78]) {
          const hw = halfWidthAt(p[2], p[1] + h, SKIN_T);
          if (Math.abs(p[0]) > hw - 0.25 + 1e-6) throw new Error(`${s.name} at x=${p[0].toFixed(2)} z=${p[2].toFixed(2)}: wall at ${hw.toFixed(2)} (height +${h})`);
        }
        n++;
      }
    }
    expect(n).toBeGreaterThan(200);
  });
  it('every walkable aircraft: contained floor points lie inside a hollow hull box with 0.15 m margin', () => {
    for (const id of ['c172', 'c172f', 'pc21', 'fa18', 'a320'] as const) {
      const d = data(id);
      const hollow = d.boxes.filter((b) => b.hollow);
      if (!hollow.length) continue;
      for (const s of d.surfaces) {
        if (!/^cabin/.test(s.name) || /Door|ExitSill/.test(s.name)) continue;
        for (const p of sampleSurface(s.corners as number[][])) {
          const inside = hollow.some((b) => p[0] >= b.min[0] + 0.15 && p[0] <= b.max[0] - 0.15 && p[2] > b.min[2] + 0.2 - 0.3 && p[2] < b.max[2] - 0.2 + 0.3);
          if (!inside) throw new Error(`${id} ${s.name} point ${p.map((v) => v.toFixed(2))} outside the hull box`);
        }
      }
    }
  });
});

import { CameraSystem } from '../../camera/cameraSystem';
import { Camera } from '../../engine/camera';

describe('third-person camera in tight spots', () => {
  it('stair landing next to the fuselage: shoulder camera on the open side (or ego), never inside the hull or at the back of the head', () => {
    const h = harness(0);
    h.flight.reset({ position: [0, 0, 0], heading: 0, speed: 0, onGround: true, aircraft: 'a320' });
    h.step(30);
    const cam = new CameraSystem();
    h.services.set('camera', cam);
    const d = data('a320');
    const door = d.exits.find((e) => e.name === 'door1L')!;
    const floorY = d.surfaces.find((s) => s.name === 'cabinAisleFwd')!.corners[0][1];
    enterCabin(h, [-0.2, floorY + 0.015, -11.0], 0);
    h.step(10);
    const loc = [0, 0, 0];
    const where = () => toLocal(loc, h.flight.state, h.ch.position);
    h.intent.moveY = 1;
    for (let i = 0; i < 400 && where()[2] > door.position[2] + 0.05; i++) h.step(1);
    h.intent.moveY = 0; h.intent.moveX = -1;
    for (let i = 0; i < 400 && where()[0] > -2.15; i++) h.step(1);
    h.intent.moveX = 0;
    h.step(20);
    expect(h.ch.walker.surface?.name).toMatch(/landing/i);
    // view yaw = facing the hull direction (camera "behind" the player is inside the fuselage)
    cam.characterViewYaw = h.ch.heading;
    const frame = { dt: 1 / 60, camera: new Camera(), engine: { services: h.services, terrain: { heightAt: () => 0 }, fps: 60 } };
    for (let i = 0; i < 90; i++) { h.step(1); cam.update(frame as never); }
    const head = [h.ch.pelvis[0], h.ch.pelvis[1] + 0.8, h.ch.pelvis[2]];
    const cp = frame.camera.position;
    const dist = Math.hypot(cp[0] - head[0], cp[1] - head[1], cp[2] - head[2]);
    const local = [0, 0, 0];
    toLocal(local, h.flight.state, cp);
    const inHull = d.boxes.some((b) => local[0] > b.min[0] && local[0] < b.max[0] && local[1] > b.min[1] && local[1] < b.max[1] && local[2] > b.min[2] && local[2] < b.max[2]);
    expect(inHull).toBe(false);
    const ego = dist < 0.5; // ego view sits at the eye
    if (!ego) { expect(dist).toBeGreaterThan(2); expect(dist).toBeLessThan(3.4); expect(cp[1]).toBeGreaterThan(head[1] + 0.3); }
    // tight spot facing the hull directly: never the 0.5 m back-of-the-head view
    expect(dist < 0.5 || dist > 2).toBe(true);
  });
});

describe('exit with one key press (A320)', () => {
  it('while the aircraft is still being placed Enter explains why; once placed ONE press leaves the aircraft for good', () => {
    const h = harness(0);
    h.flight.reset({ position: [0, 0, 0], heading: 0, speed: 0, onGround: true, aircraft: 'a320' });
    h.step(2);
    const c = h.ch as unknown as { flow: { phase: string } };
    expect(h.flight.placementPending).toBe(true);
    h.interactNow();
    h.step(2);
    expect(c.flow.phase).toBe('seated');
    expect(h.ch.prompt).toMatch(/platziert/);
    for (let i = 0; i < 900 && h.flight.placementPending; i++) h.step(1);
    h.step(200); // message expires
    h.interact();
    h.step(60 * 6);
    expect(h.ch.mode).toBe('onfoot');
    expect(c.flow.phase).toBe('outside');
    expect(h.ch.prompt).toMatch(/Einsteigen/);
  });
  it('too fast on the ground: clear German reason, stays seated', () => {
    const h = harness(0);
    h.flight.reset({ position: [0, 0, 0], heading: 0, speed: 20, onGround: true, aircraft: 'a320' });
    for (let i = 0; i < 900 && h.flight.placementPending; i++) h.step(1);
    h.step(5);
    expect(h.flight.state.groundSpeed).toBeGreaterThan(5);
    h.interact();
    h.step(1);
    expect(h.ch.prompt).toMatch(/anhalten/);
    expect((h.ch as unknown as { flow: { phase: string } }).flow.phase).toBe('seated');
  });
});
