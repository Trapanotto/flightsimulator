import { vi } from 'vitest';
import { createEnvironment } from '../../engine/environment';
import { Camera } from '../../engine/camera';
import type { FrameState } from '../../engine/types';
import { FlightSimSystem } from '../../sim/system';
import { CharacterSystem } from '../index';

/** Headless CharacterSystem + FlightSimSystem harness (flat terrain at groundH). */
export function harness(groundH = 500) {
  const services = new Map<string, unknown>();
  const listeners = new Map<string, () => void>();
  const intent = { moveX: 0, moveY: 0, turn: 0, run: false, jump: false };
  services.set('input', { on: (a: string, cb: () => void) => { listeners.set(a, cb); return () => {}; }, character: intent, setContext: () => {} });
  // fixed view yaw (north): without a camera the view-relative movement would follow the walker's own heading
  services.set('camera', { characterViewYaw: 0 });
  const terrain = { heightAt: () => groundH, loadProgress: 1, isWater: () => false };
  const env = createEnvironment();
  const engine = { services, terrain, env, gl: null, fps: 60 } as never;
  const flight = new FlightSimSystem();
  flight.init(engine);
  const ch = new CharacterSystem();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  ch.init(engine);
  const frame = { dt: 1 / 60, time: 0, frameIndex: 0, engine, env: (engine as { env: unknown }).env, camera: new Camera(), width: 100, height: 100, gl: null } as unknown as FrameState;
  const step = (n: number, dt = 1 / 60) => { (frame as { dt: number }).dt = dt; for (let i = 0; i < n; i++) { flight.update(frame); ch.update(frame); } (frame as { dt: number }).dt = 1 / 60; };
  return { services, flight, ch, step, interact: () => { for (let i = 0; i < 900 && flight.placementPending; i++) step(1); listeners.get('character.interact')!(); }, interactNow: () => listeners.get('character.interact')!(), intent, env };
}

