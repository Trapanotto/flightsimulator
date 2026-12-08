// Automatic wreck camera after a crash: a slow orbit around the debris field at a safe distance.
//
//  * distance never below MIN_DISTANCE (40 m) and grows with the size of the debris field (up to MAX_DISTANCE)
//  * the camera stays above the terrain (and above tree height) and is lifted until the line of sight to the
//    wreck is free of terrain
//  * the user can still look around (yaw/pitch offsets) and zoom; the orbit keeps turning slowly
//  * the effect is weighted (0..1): it fades in after the crash and fades out again on a reset, so the caller
//    simply blends its normal pose with the wreck pose by `weight`
import { clamp, qfromHPR, v3, type Quat, type Vec3 } from '../core/math';

export const MIN_DISTANCE = 40;
export const MAX_DISTANCE = 70;
/** Orbit speed (rad/s) – one revolution in about 52 s. */
export const ORBIT_RATE = 0.12;
/** Minimum camera height above the ground (clears typical forest canopy near the wreck). */
export const MIN_CLEARANCE = 9;
const FADE_IN = 1.6;
const FADE_OUT = 0.8;

export interface WreckTerrain { heightAt(x: number, z: number): number | null | undefined }

export interface WreckPose { pos: Vec3; q: Quat; fov: number; near: number }

export class WreckOrbit {
  /** 0 = normal camera, 1 = wreck camera. */
  weight = 0;
  azimuth = 0;
  elevation = 0.36;
  /** User look offsets and zoom (multiplies the distance, never below the minimum). */
  lookYaw = 0;
  lookPitch = 0;
  zoom = 1;
  readonly pos: Vec3 = v3();
  private started = false;
  private lift = 0;
  private dist = MIN_DISTANCE;

  reset() { this.started = false; this.weight = 0; this.lookYaw = 0; this.lookPitch = 0; this.zoom = 1; this.lift = 0; }

  /** Is the wreck camera in effect (fully or partly)? */
  get engaged(): boolean { return this.weight > 0.001; }

  /** Distance for a debris field of the given radius. */
  static distanceFor(radius: number, zoom = 1): number {
    return clamp(Math.max(MIN_DISTANCE, 28 + radius * 2.2) * zoom, MIN_DISTANCE, MAX_DISTANCE * 1.6);
  }

  /**
   * Advance the orbit. `from` is the camera position of the normal view (the orbit starts from there so there is
   * no jump). Writes the wreck pose to `out`; returns the blend weight.
   */
  update(dt: number, active: boolean, center: ArrayLike<number>, radius: number, terrain: WreckTerrain | null | undefined,
    lookX: number, lookY: number, zoom: number, from: ArrayLike<number>, out: WreckPose): number {
    const target = active ? 1 : 0;
    const rate = target > this.weight ? 1 / FADE_IN : 1 / FADE_OUT;
    this.weight = target > this.weight ? Math.min(1, this.weight + dt * rate) : Math.max(0, this.weight - dt * rate);
    if (!active && this.weight <= 0) { this.started = false; return 0; }
    if (!this.started) {
      // start on the side the normal camera is on, so the transition is smooth
      this.azimuth = Math.atan2(from[0] - center[0], from[2] - center[2]);
      this.elevation = 0.36; this.lookYaw = 0; this.lookPitch = 0; this.zoom = 1; this.lift = 0;
      this.dist = Math.max(MIN_DISTANCE, Math.hypot(from[0] - center[0], from[2] - center[2]));
      for (let i = 0; i < 3; i++) this.pos[i] = from[i];
      this.started = true;
    }
    this.lookYaw += lookX; this.lookPitch = clamp(this.lookPitch - lookY, -0.5, 0.7);
    this.zoom = clamp(this.zoom * (1 - zoom * 0.08), 1, 1.6);
    this.azimuth += ORBIT_RATE * dt;
    const az = this.azimuth + this.lookYaw;
    const wantD = WreckOrbit.distanceFor(radius, this.zoom);
    this.dist += (wantD - this.dist) * (1 - Math.exp(-dt * 1.2));
    const d = Math.max(MIN_DISTANCE, this.dist);
    const baseEl = clamp(this.elevation + this.lookPitch, 0.12, 1.2);

    // find the lowest elevation that keeps the camera above the terrain and gives a clear line of sight
    const cx = center[0], cy = center[1] + Math.max(1.5, radius * 0.15), cz = center[2];
    let el = baseEl;
    let px = 0, py = 0, pz = 0;
    for (let i = 0; i < 9; i++) {
      const ce = Math.cos(el);
      px = cx + Math.sin(az) * ce * d; py = cy + Math.sin(el) * d; pz = cz + Math.cos(az) * ce * d;
      if (WreckOrbit.clear(terrain, cx, cy, cz, px, py, pz)) break;
      el = Math.min(1.35, el + 0.1);
    }
    // wanted lift above the baseline: smoothed so the camera glides up over a ridge instead of snapping
    this.lift += (el - baseEl - this.lift) * (1 - Math.exp(-dt * (el - baseEl > this.lift ? 4 : 0.8)));
    el = clamp(baseEl + Math.max(this.lift, el - baseEl), 0.08, 1.35);
    const ce = Math.cos(el);
    let tx = cx + Math.sin(az) * ce * d, ty = cy + Math.sin(el) * d, tz = cz + Math.cos(az) * ce * d;
    const g = terrain?.heightAt(tx, tz);
    if (g != null && ty < g + MIN_CLEARANCE) ty = g + MIN_CLEARANCE;
    // smooth follow (the debris centre moves while the pieces slide / burn)
    const k = 1 - Math.exp(-dt * 2.2);
    this.pos[0] += (tx - this.pos[0]) * k; this.pos[1] += (ty - this.pos[1]) * k; this.pos[2] += (tz - this.pos[2]) * k;
    const g2 = terrain?.heightAt(this.pos[0], this.pos[2]);
    if (g2 != null && this.pos[1] < g2 + MIN_CLEARANCE) this.pos[1] = g2 + MIN_CLEARANCE;
    // never closer than the minimum distance to the debris centre (the smoothing could cut a corner)
    const hx = this.pos[0] - cx, hy = this.pos[1] - cy, hz = this.pos[2] - cz;
    const hl = Math.hypot(hx, hy, hz);
    if (hl < MIN_DISTANCE && hl > 1e-6) { const s = MIN_DISTANCE / hl; this.pos[0] = cx + hx * s; this.pos[1] = cy + hy * s; this.pos[2] = cz + hz * s; }

    for (let i = 0; i < 3; i++) out.pos[i] = this.pos[i];
    const dx = cx - out.pos[0], dy = cy - out.pos[1], dz = cz - out.pos[2];
    qfromHPR(out.q, Math.atan2(dx, -dz), Math.atan2(dy, Math.hypot(dx, dz)), 0);
    out.fov = 50;
    out.near = 0.5;
    return this.weight;
  }

  /** True when no terrain sample along the segment from the wreck to the camera rises above the line of sight. */
  static clear(terrain: WreckTerrain | null | undefined, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    if (!terrain) return true;
    for (let i = 1; i <= 12; i++) {
      const t = i / 12;
      const x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t;
      const h = terrain.heightAt(x, z);
      if (h != null && h + 2.5 > y) return false;
    }
    return true;
  }
}
