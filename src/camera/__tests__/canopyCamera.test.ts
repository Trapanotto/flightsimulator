import { describe, expect, it } from 'vitest';
import { CameraSystem } from '../cameraSystem';
import { Camera } from '../../engine/camera';
import { quat, v3 } from '../../core/math';

function setup(activity: string, mode = 'canopy') {
  const cam = new CameraSystem();
  const ch = { mode, activity, inAircraft: false, inCabin: false, eye: v3(), pelvis: v3(), heading: 0, viewHeading: 0, bodyOrientation: quat(), setFirstPerson() {} };
  ch.pelvis[1] = 1500; ch.eye[1] = 1500.8;
  const services = new Map<string, unknown>([['character', ch]]);
  const frame = { dt: 1 / 60, camera: new Camera(), engine: { services, terrain: { heightAt: () => 0 }, fps: 60 } };
  return { cam, ch, frame };
}

describe('canopy camera while the parachute opens', () => {
  it('swings out and away from the canopy axis (not behind the jumper where the canopy trails), eased', () => {
    const a = setup('canopy');
    for (let i = 0; i < 90; i++) a.cam.update(a.frame as never);
    const open = setup('inflating');
    // start from the normal canopy pose, then switch to inflating
    const pos0 = [...a.frame.camera.position];
    const d0 = Math.hypot(pos0[0], pos0[2]);
    for (let i = 0; i < 90; i++) { a.ch.activity = 'inflating'; a.cam.update(a.frame as never); }
    const p = a.frame.camera.position;
    const lateral = Math.abs(p[0]);
    expect(lateral).toBeGreaterThan(5);                    // moved to the side
    expect(Math.hypot(p[0], p[2])).toBeGreaterThan(d0);    // and further out
    expect(p[1]).toBeLessThan(a.ch.pelvis[1] + 2.6);       // lower than the normal canopy view (below the canopy)
    void open;
  });
});
