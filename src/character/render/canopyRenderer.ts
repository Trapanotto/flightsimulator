// Draws the parachute (canopy + lines + slider) into the G-buffer and the shadow cascades.
import { Mesh, Program, type GL } from '../../core/gl';
import { sphereInFrustum } from '../../core/math';
import type { FrameState, ShadowCascade } from '../../engine/types';
import { buildCanopyMesh, CANOPY_HEIGHT, CANOPY_VERTEX_FLOATS } from './canopyMesh';
import { CANOPY_FS, CANOPY_SHADOW_FS, CANOPY_SHADOW_VS, CANOPY_VS } from './canopyShaders';

/** Visual state written by the character system each frame. */
export interface CanopyVisual {
  visible: boolean;
  /** World position of the frame origin (between the shoulders) and orientation (canopy frame → world). */
  position: Float64Array;
  orientation: Float64Array;
  inflation: number;
  stretch: number;
  collapse: number;
  brakeL: number;
  brakeR: number;
  /** Ground height relative to the frame origin (m, negative) and sink depth (water). */
  groundOffset: number;
  sink: number;
}

export function createCanopyVisual(): CanopyVisual {
  return { visible: false, position: new Float64Array(3), orientation: new Float64Array([0, 0, 0, 1]), inflation: 0, stretch: 0, collapse: 0, brakeL: 0, brakeR: 0, groundOffset: -1.4, sink: 0 };
}

export class CanopyRenderer {
  private prog: Program;
  private shadow: Program;
  private mesh: Mesh;
  private model = new Float32Array(16);
  private svp = new Float32Array(16);

  constructor(readonly gl: GL) {
    this.prog = new Program(gl, CANOPY_VS, CANOPY_FS, { label: 'canopy-gbuffer' });
    this.shadow = new Program(gl, CANOPY_SHADOW_VS, CANOPY_SHADOW_FS, { label: 'canopy-shadow' });
    const d = buildCanopyMesh();
    const B = CANOPY_VERTEX_FLOATS * 4;
    this.mesh = new Mesh(gl, [{
      data: d.vertices, stride: B,
      attribs: [
        { loc: 0, size: 3, offset: 0 }, { loc: 1, size: 3, offset: 12 }, { loc: 2, size: 4, offset: 24 }, { loc: 3, size: 3, offset: 40 },
        { loc: 4, size: 3, offset: 52 }, { loc: 5, size: 3, offset: 64 }, { loc: 6, size: 3, offset: 76 },
      ],
    }], d.indices);
  }

  private setModel(cam: ArrayLike<number>, v: CanopyVisual) {
    const q = v.orientation, m = this.model;
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    m[0] = 1 - (yy + zz); m[1] = xy + wz; m[2] = xz - wy; m[3] = 0;
    m[4] = xy - wz; m[5] = 1 - (xx + zz); m[6] = yz + wx; m[7] = 0;
    m[8] = xz + wy; m[9] = yz - wx; m[10] = 1 - (xx + yy); m[11] = 0;
    m[12] = v.position[0] - cam[0]; m[13] = v.position[1] - cam[1]; m[14] = v.position[2] - cam[2]; m[15] = 1;
  }

  private uniforms(p: Program, v: CanopyVisual, time: number) {
    p.setMat4('u_model', this.model);
    p.set4f('u_state', v.inflation, v.stretch, v.collapse, time);
    p.set4f('u_brake', v.brakeL, v.brakeR, v.groundOffset, v.sink);
  }

  renderShadow(frame: FrameState, cascade: ShadowCascade, v: CanopyVisual) {
    if (!v.visible) return;
    const cam = frame.camera.position;
    const dx = v.position[0] - cam[0], dy = v.position[1] - cam[1], dz = v.position[2] - cam[2];
    if (Math.hypot(dx, dy, dz) > cascade.radius + 12) return;
    this.setModel(cam, v);
    const p = this.shadow.use();
    this.svp.set(cascade.viewProj);
    p.setMat4('u_shadowViewProj', this.svp);
    this.uniforms(p, v, frame.time);
    this.mesh.draw();
  }

  renderGBuffer(frame: FrameState, v: CanopyVisual) {
    if (!v.visible) return;
    const cam = frame.camera.position;
    // cull around the canopy centre
    const up = qUp(v.orientation);
    const h = CANOPY_HEIGHT * 0.5 * v.stretch;
    const cx = v.position[0] + up[0] * h - cam[0], cy = v.position[1] + up[1] * h - cam[1], cz = v.position[2] + up[2] * h - cam[2];
    if (!sphereInFrustum(frame.camera.planes, cx, cy, cz, 9)) return;
    const gl = this.gl;
    const cull = gl.isEnabled(gl.CULL_FACE);
    gl.disable(gl.CULL_FACE);
    this.setModel(cam, v);
    const p = this.prog.use();
    this.uniforms(p, v, frame.time);
    this.mesh.draw();
    if (cull) gl.enable(gl.CULL_FACE);
  }

  dispose() { this.prog.dispose(); this.shadow.dispose(); this.mesh.dispose(); }
}

function qUp(q: ArrayLike<number>): [number, number, number] {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  return [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
}
