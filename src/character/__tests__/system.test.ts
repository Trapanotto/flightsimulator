import { describe, expect, it, vi } from 'vitest';
import { createEnvironment } from '../../engine/environment';
import { Camera } from '../../engine/camera';
import type { FrameState } from '../../engine/types';
import { FlightSimSystem } from '../../sim/system';
import { buildPC21 } from '../../aircraft/models/pc21';
import { CharacterSystem } from '../index';
import { walkDataFromModel } from '../aircraftLink';
import { buildCanopyMesh, CANOPY_VERTEX_FLOATS } from '../render/canopyMesh';
import * as SH from '../render/canopyShaders';
import { AIRCRAFT_INFO } from '../../sim/aircraft';

function harness(groundH = 500) {
  const services = new Map<string, unknown>();
  const listeners = new Map<string, () => void>();
  const intent = { moveX: 0, moveY: 0, turn: 0, run: false, jump: false };
  let ctx = 'aircraft';
  services.set('input', { on: (a: string, cb: () => void) => { listeners.set(a, cb); return () => {}; }, character: intent, setContext: (c: string) => { ctx = c; } });
  const terrain = { heightAt: () => groundH, loadProgress: 1, isWater: () => false };
  const engine = { services, terrain, env: createEnvironment(), gl: null, fps: 60 } as never;
  const flight = new FlightSimSystem();
  flight.init(engine);
  const ch = new CharacterSystem();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  ch.init(engine);
  const frame = { dt: 1 / 60, time: 0, frameIndex: 0, engine, env: (engine as { env: unknown }).env, camera: new Camera(), width: 100, height: 100, gl: null } as unknown as FrameState;
  const step = (n: number) => { for (let i = 0; i < n; i++) { flight.update(frame); ch.update(frame); (frame as { frameIndex: number }).frameIndex++; } };
  return { flight, ch, step, interact: () => { for (let i = 0; i < 900 && flight.placementPending; i++) step(1); listeners.get('character.interact')!(); }, intent, ctx: () => ctx };
}

describe('CharacterSystem (headless)', () => {
  it('ground exit, walk, re-enter the PC-21', () => {
    const h = harness();
    h.flight.reset({ position: [0, 500, 0], heading: 0, speed: 0, onGround: true, aircraft: 'pc21' });
    h.step(30);
    expect(h.ch.mode).toBe('aircraft');
    expect(h.ctx()).toBe('aircraft');
    h.interact();
    h.step(1);
    expect(h.ctx()).toBe('character');
    h.step(60 * 3);
    expect(h.ch.mode).toBe('onfoot');
    expect(h.flight.state.occupied).toBe(false);
    expect(h.flight.controls.parkingBrake).toBe(true);
    // standing on the wing root, next to the exit → prompt to get in
    expect(h.ch.prompt).toMatch(/Einsteigen/i);
    h.interact();
    h.step(60 * 3.2);
    expect(h.ch.mode).toBe('aircraft');
    expect(h.flight.state.occupied).toBe(true);
    expect(h.ctx()).toBe('aircraft');
  });
  it('in-flight ejection → freefall → AAD/ripcord → canopy → landing', () => {
    const h = harness(500);
    h.flight.reset({ position: [0, 2000, 0], heading: 0, speed: 120, onGround: false, aircraft: 'pc21' });
    h.step(5);
    h.interact();
    h.step(30);
    expect(h.ch.mode).toBe('freefall');
    expect(h.flight.state.occupied).toBe(false);
    // rocket gave the jumper an upward kick
    let maxG = 0;
    h.step(10 * 60);
    h.interact(); // pull
    for (let i = 0; i < 60 * 6; i++) { h.step(1); maxG = Math.max(maxG, h.ch.gLoad); }
    expect(h.ch.mode).toBe('canopy');
    expect(maxG).toBeGreaterThan(1.8);
    let landed = '';
    h.ch.onLanding((k) => { landed = k; });
    for (let i = 0; i < 60 * 400 && h.ch.mode === 'canopy'; i++) h.step(1);
    expect(h.ch.mode).toBe('onfoot');
    expect(landed).not.toBe('');
    expect(h.ch.position[1]).toBeCloseTo(500, 0);
  });
});

describe('door aircraft bail-out', () => {
  it('C172 in flight: door opens, the jumper leaves with the aircraft velocity', () => {
    const h = harness(400);
    h.flight.reset({ position: [0, 1500, 0], heading: 0, speed: 50, onGround: false, aircraft: 'c172' });
    h.step(5);
    h.interact();
    h.step(20);
    expect(h.ch.mode).toBe('aircraft');
    h.step(30);
    expect(h.ch.mode).toBe('freefall');
    expect(Math.hypot(h.ch.velocity[0], h.ch.velocity[2])).toBeGreaterThan(30);
  });
});

describe('render data', () => {
  it('canopy mesh is well-formed', () => {
    const m = buildCanopyMesh();
    expect(m.vertices.length).toBe(m.vertexCount * CANOPY_VERTEX_FLOATS);
    for (const i of m.indices) expect(i).toBeLessThan(m.vertexCount);
    expect(m.lineCount).toBeGreaterThan(40 * 6);
    for (const v of m.vertices) expect(Number.isFinite(v)).toBe(true);
  });
  it('canopy shaders follow the contract', () => {
    expect(SH.CANOPY_VS).toMatch(/applyCurvature\(/);
    expect(SH.CANOPY_VS).toMatch(/logDepthVarying\(/);
    expect(SH.CANOPY_FS).toMatch(/gl_FragDepth = logDepth\(v_logz\)/);
    expect(SH.CANOPY_FS).toMatch(/writeGBuffer\(/);
    expect(SH.CANOPY_SHADOW_VS).not.toMatch(/applyCurvature|logDepth/);
    for (const src of Object.values(SH)) expect(src).not.toMatch(/\bfloat\s+\w+\s*=\s*-?\d+\s*;/);
  });
  it('PC-21 walk data: exits snapped onto the wing root, solid hull boxes', () => {
    const d = walkDataFromModel(buildPC21(), 'pc21', AIRCRAFT_INFO.pc21);
    expect(d.ejection).toBe(true);
    expect(d.seats[0].pilot).toBe(true);
    expect(d.exits[0].position[1]).toBeGreaterThan(-0.5);
    expect(d.boxes.some((b) => b.hollow)).toBe(false);
    expect(d.boxes.length).toBeGreaterThan(10);
  });
});
