import { frustumPlanes, m4, m4copy, m4fromQuatPos, m4invert, m4mul, m4perspective, qconj, quat, v3, v3copy, type Mat4, type Quat, type Vec3 } from '../core/math';

/**
 * The render camera. Set `position` (world, double precision), `orientation`
 * (camera -> world; camera looks down its local -Z, +Y up) and `fovY`, then the
 * engine calls updateMatrices() once per frame after all systems updated.
 * All matrices are CAMERA-RELATIVE: they contain no translation.
 */
export class Camera {
  position: Vec3 = v3(0, 3000, 0);
  orientation: Quat = quat();
  /** Vertical field of view (rad). */
  fovY = (60 * Math.PI) / 180;
  near = 0.1;
  far = 1_200_000;
  aspect = 1;
  /** Height above terrain (m), maintained by the engine when terrain is available. */
  heightAboveGround = 1000;

  readonly view: Mat4 = m4();
  readonly proj: Mat4 = m4();
  readonly viewProj: Mat4 = m4();
  readonly invViewProj: Mat4 = m4();
  readonly prevViewProj: Mat4 = m4();
  readonly prevPosition: Vec3 = v3(0, 3000, 0);
  /** Frustum planes of viewProj in rel space (6 x [a,b,c,d]). */
  readonly planes = new Float32Array(24);
  private _q = quat();
  private first = true;

  updateMatrices() {
    if (this.first) { v3copy(this.prevPosition, this.position); }
    m4copy(this.prevViewProj, this.viewProj);
    m4fromQuatPos(this.view, qconj(this._q, this.orientation));
    m4perspective(this.proj, this.fovY, this.aspect, this.near, this.far);
    m4mul(this.viewProj, this.proj, this.view);
    m4invert(this.invViewProj, this.viewProj);
    frustumPlanes(this.planes, this.viewProj);
    if (this.first) { m4copy(this.prevViewProj, this.viewProj); this.first = false; }
  }
  /** Call at the very end of a frame. */
  endFrame() { v3copy(this.prevPosition, this.position); }

  /** World position -> camera-relative float coordinates. */
  toRel(out: Float32Array | number[] | Vec3, world: ArrayLike<number>) {
    out[0] = world[0] - this.position[0];
    out[1] = world[1] - this.position[1];
    out[2] = world[2] - this.position[2];
    return out;
  }
  /**
   * Model matrix for an object at double-precision world position `pos` with
   * rotation `q` and uniform scale: maps model space -> rel space.
   */
  modelMatrix(out: Mat4, pos: ArrayLike<number>, q: Quat, scale = 1) {
    return m4fromQuatPos(out, q, pos[0] - this.position[0], pos[1] - this.position[1], pos[2] - this.position[2], scale);
  }
}
