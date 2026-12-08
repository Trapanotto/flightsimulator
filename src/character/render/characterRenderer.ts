// Draws the skinned player character into the G-buffer and the shadow cascades.
import { Mesh, Program, type GL } from '../../core/gl';
import { sphereInFrustum } from '../../core/math';
import type { FrameState, ShadowCascade } from '../../engine/types';
import { JOINT_COUNT } from '../skeleton';
import { CHARACTER_FS, CHARACTER_SHADOW_FS, CHARACTER_SHADOW_VS, CHARACTER_VS } from './characterShaders';
import { buildPilotMesh, VERTEX_FLOATS, type PilotStyle } from './pilotMesh';

/** Visual state written by the character system each frame. */
export interface CharacterVisual {
  visible: boolean;
  style: PilotStyle;
  /** World position of the model origin (pelvis) and orientation (figure frame -> world). */
  position: Float64Array;
  orientation: Float64Array;
  /** Bone matrices (rest-pose model space -> posed model space), JOINT_COUNT * 16 floats. */
  bones: Float32Array;
  /** Rescue rig (container, risers, straps) visible. */
  rig: boolean;
  /** First person: hide the head geometry (helmet, face, headset...). */
  hideHead: boolean;
}

export function createCharacterVisual(): CharacterVisual {
  return { visible: false, style: 'trainer', position: new Float64Array(3), orientation: new Float64Array([0, 0, 0, 1]), bones: new Float32Array(JOINT_COUNT * 16), rig: false, hideHead: false };
}

const LOD_DIST = 22;

export class CharacterRenderer {
  private prog: Program;
  private shadow: Program;
  private readonly meshes = new Map<string, Mesh>();
  private model = new Float32Array(16);
  private svp = new Float32Array(16);

  constructor(readonly gl: GL) {
    this.prog = new Program(gl, CHARACTER_VS, CHARACTER_FS, { label: 'character-gbuffer' });
    this.shadow = new Program(gl, CHARACTER_SHADOW_VS, CHARACTER_SHADOW_FS, { label: 'character-shadow' });
  }

  private mesh(style: PilotStyle, lod: 0 | 1): Mesh {
    const key = style + lod;
    let m = this.meshes.get(key);
    if (!m) {
      const d = lod === 0 ? buildPilotMesh(style, 14, true) : buildPilotMesh(style, 8, false);
      const B = VERTEX_FLOATS * 4;
      m = new Mesh(this.gl, [{
        data: d.vertices, stride: B,
        attribs: [{ loc: 0, size: 3, offset: 0 }, { loc: 1, size: 3, offset: 12 }, { loc: 3, size: 3, offset: 24 }, { loc: 4, size: 4, offset: 36 }, { loc: 5, size: 4, offset: 52 }],
      }], d.indices);
      this.meshes.set(key, m);
    }
    return m;
  }

  private setModel(cam: ArrayLike<number>, v: CharacterVisual) {
    const q = v.orientation, m = this.model;
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    m[0] = 1 - (yy + zz); m[1] = xy + wz; m[2] = xz - wy; m[3] = 0;
    m[4] = xy - wz; m[5] = 1 - (xx + zz); m[6] = yz + wx; m[7] = 0;
    m[8] = xz + wy; m[9] = yz - wx; m[10] = 1 - (xx + yy); m[11] = 0;
    m[12] = v.position[0] - cam[0]; m[13] = v.position[1] - cam[1]; m[14] = v.position[2] - cam[2]; m[15] = 1;
  }

  private uniforms(p: Program, v: CharacterVisual) {
    p.setMat4('u_model', this.model);
    p.setMat4Array('u_bones', v.bones);
    p.set4f('u_opt', v.rig ? 1 : 0, v.hideHead ? 1 : 0, 0, 0);
  }

  renderShadow(frame: FrameState, cascade: ShadowCascade, v: CharacterVisual) {
    if (!v.visible) return;
    const cam = frame.camera.position;
    const dx = v.position[0] - cam[0], dy = v.position[1] - cam[1], dz = v.position[2] - cam[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist > cascade.radius + 3) return;
    this.setModel(cam, v);
    const p = this.shadow.use();
    this.svp.set(cascade.viewProj);
    p.setMat4('u_shadowViewProj', this.svp);
    this.uniforms(p, v);
    const gl = this.gl;
    const cull = gl.isEnabled(gl.CULL_FACE);
    gl.disable(gl.CULL_FACE);
    this.mesh(v.style, dist < 10 ? 0 : 1).draw();
    if (cull) gl.enable(gl.CULL_FACE);
  }

  renderGBuffer(frame: FrameState, v: CharacterVisual) {
    if (!v.visible) return;
    const cam = frame.camera.position;
    const dx = v.position[0] - cam[0], dy = v.position[1] - cam[1], dz = v.position[2] - cam[2];
    if (!sphereInFrustum(frame.camera.planes, dx, dy, dz, 1.7)) return;
    const gl = this.gl;
    const cull = gl.isEnabled(gl.CULL_FACE);
    gl.disable(gl.CULL_FACE);
    this.setModel(cam, v);
    const p = this.prog.use();
    this.uniforms(p, v);
    this.mesh(v.style, Math.hypot(dx, dy, dz) < LOD_DIST ? 0 : 1).draw();
    if (cull) gl.enable(gl.CULL_FACE);
  }

  dispose() {
    this.prog.dispose(); this.shadow.dispose();
    for (const m of this.meshes.values()) m.dispose();
    this.meshes.clear();
  }
}
