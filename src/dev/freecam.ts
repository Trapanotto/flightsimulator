// Debug fly camera: drag mouse to look, WASD + Q/E to move, Shift = fast, wheel = speed.
import { qfromHPR, qrotate, v3, v3addScaled } from '../core/math';
import type { Engine } from '../engine/engine';
import type { FrameState, System } from '../engine/types';

export class FreeCamera implements System {
  readonly name = 'freecam';
  enabled = true;
  heading = 2.4;
  pitch = -0.25;
  speed = 400;
  private keys = new Set<string>();
  private tmp = v3();
  init(engine: Engine) {
    const c = engine.canvas;
    window.addEventListener('keydown', (e) => this.keys.add(e.code));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    c.addEventListener('mousemove', (e) => {
      if (!this.enabled || !(e.buttons & 1)) return;
      this.heading += e.movementX * 0.003;
      this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - e.movementY * 0.003));
    });
    c.addEventListener('wheel', (e) => { if (this.enabled) this.speed = Math.max(5, Math.min(20000, this.speed * (e.deltaY < 0 ? 1.25 : 0.8))); }, { passive: true });
  }
  update(f: FrameState) {
    if (!this.enabled) return;
    const cam = f.camera, k = this.keys;
    qfromHPR(cam.orientation, this.heading, this.pitch, 0);
    const realDt = Math.min(0.1, 1 / Math.max(5, f.engine.fps));
    const s = this.speed * (k.has('ShiftLeft') ? 5 : 1) * realDt;
    const mv = (x: number, y: number, z: number) => v3addScaled(cam.position, cam.position, qrotate(this.tmp, cam.orientation, [x, y, z]), s);
    if (k.has('KeyW')) mv(0, 0, -1);
    if (k.has('KeyS')) mv(0, 0, 1);
    if (k.has('KeyA')) mv(-1, 0, 0);
    if (k.has('KeyD')) mv(1, 0, 0);
    if (k.has('KeyE')) cam.position[1] += s;
    if (k.has('KeyQ')) cam.position[1] -= s;
    const g = f.engine.terrain?.heightAt(cam.position[0], cam.position[2]);
    if (g != null && cam.position[1] < g + 2) cam.position[1] = g + 2;
  }
}
