// Capsule character controller: terrain (slope limit + sliding), aircraft walk surfaces in moving
// body frames (parenting while standing on them), hull-box collision, step-up, jumping, falling,
// swimming at lake surfaces, footstep events. Pure logic (terrain via the sim's SurfaceQuery).
import { clamp, quat, v3, type Quat, type Vec3 } from '../core/math';
import { G0 } from '../sim/atmosphere';
import { createSurfaceSample, type SurfaceQuery } from '../sim/env';
import type { WalkSurface } from '../aircraft/lib/model';
import { qHeading, wrapAngle } from './mathx';

export const WALK_SPEED = 1.6;
export const RUN_SPEED = 4.5;
export const SWIM_SPEED = 0.8;
export const SWIM_FAST = 1.3;
export const STEP_HEIGHT = 0.6;
export const RADIUS = 0.3;
export const HEIGHT = 1.8;
export const JUMP_SPEED = 4.2;
export const SLOPE_LIMIT = (45 * Math.PI) / 180;
/** Feet below the water surface while swimming. */
export const SWIM_DEPTH = 1.35;
const SNAP_DOWN = 0.35;

/** Axis-aligned obstacle box in a platform's body frame. hollow = cabin you can stand inside. */
export interface HullBox { min: ArrayLike<number>; max: ArrayLike<number>; hollow?: boolean }
export interface PlatformFrame { position: ArrayLike<number>; orientation: ArrayLike<number> }

/** Something the character can stand on / bump into (an aircraft). All geometry in its body frame. */
export interface WalkPlatform {
  readonly key: unknown;
  readonly frame: PlatformFrame;
  readonly surfaces: readonly WalkSurface[];
  readonly boxes: readonly HullBox[];
  /** Exit standing points (body frame): contained (cabin) surfaces may only be left near these. */
  readonly exits?: readonly ArrayLike<number>[];
  /** Exits may be walked through right now (aircraft parked on the ground). False in flight: invisible wall. */
  exitsOpen?: boolean;
  /** Bounding radius around the frame origin (m) for culling. */
  readonly radius: number;
}

export interface WalkInput {
  /** Desired horizontal move direction in WORLD space (x, z), magnitude 0..1. */
  dirX: number;
  dirZ: number;
  run: boolean;
  /** Jump request (edge). */
  jump: boolean;
}

export type SupportKind = 'none' | 'terrain' | 'platform' | 'water';

// ---------------------------------------------------------------- frame helpers
export function toLocal(out: Vec3 | number[], f: PlatformFrame, w: ArrayLike<number>): Vec3 | number[] {
  const q = f.orientation, p = f.position;
  const x = w[0] - p[0], y = w[1] - p[1], z = w[2] - p[2];
  // rotate by conj(q)
  const qx = -q[0], qy = -q[1], qz = -q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + (qy * tz - qz * ty);
  out[1] = y + qw * ty + (qz * tx - qx * tz);
  out[2] = z + qw * tz + (qx * ty - qy * tx);
  return out;
}
export function toWorld(out: Vec3 | number[], f: PlatformFrame, l: ArrayLike<number>): Vec3 | number[] {
  const q = f.orientation, p = f.position;
  const x = l[0], y = l[1], z = l[2], qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + (qy * tz - qz * ty) + p[0];
  out[1] = y + qw * ty + (qz * tx - qx * tz) + p[1];
  out[2] = z + qw * tz + (qx * ty - qy * tx) + p[2];
  return out;
}
/** Height (body frame) of a walk surface at local (x, z), or null when outside it. Quads are split 0-1-2 / 0-2-3. */
export function surfaceHeightAt(s: WalkSurface, x: number, z: number): number | null {
  const c = s.corners;
  const h = triHeight(c[0], c[1], c[2], x, z);
  if (h !== null) return h;
  return triHeight(c[0], c[2], c[3], x, z);
}
function triHeight(a: ArrayLike<number>, b: ArrayLike<number>, c: ArrayLike<number>, x: number, z: number): number | null {
  const v0x = b[0] - a[0], v0z = b[2] - a[2], v1x = c[0] - a[0], v1z = c[2] - a[2], v2x = x - a[0], v2z = z - a[2];
  const den = v0x * v1z - v1x * v0z;
  if (Math.abs(den) < 1e-12) return null;
  const u = (v2x * v1z - v1x * v2z) / den;
  const v = (v0x * v2z - v2x * v0z) / den;
  const e = 1e-6;
  if (u < -e || v < -e || u + v > 1 + e) return null;
  return a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]);
}
const isContained = (s: WalkSurface) => /cabin|floor|deck_in|interior/i.test(s.name);

/** Stairs and landings only exist while the exits are usable (aircraft stopped on the ground / water). */
const surfaceUsable = (pl: WalkPlatform, s: WalkSurface) => pl.exitsOpen !== false || !/landing|stair|ladder/i.test(s.name);

const _s1 = [0, 0, 0], _s2 = [0, 0, 0], _s3 = [0, 0, 0];
const _l = [0, 0, 0], _w = [0, 0, 0], _d = [0, 0, 0], _e = [0, 0, 0];

/** Character controller. `position` is the feet point (world). */
export class Walker {
  readonly position: Vec3 = v3();
  /** Velocity relative to the support (platform/terrain), world axes. */
  readonly velocity: Vec3 = v3();
  /** World velocity including the platform's motion (output). */
  readonly worldVelocity: Vec3 = v3();
  /** Body heading (rad, 0 = north, clockwise). */
  heading = 0;
  grounded = false;
  sliding = false;
  swimming = false;
  support: SupportKind = 'none';
  platform: WalkPlatform | null = null;
  surface: WalkSurface | null = null;
  /** Feet position in the platform's body frame while standing on it. */
  readonly local: Vec3 = v3();
  private readonly frameQ: Quat = quat();
  /** Distance accumulator for footsteps / stride phase (m). */
  stride = 0;
  /** Horizontal speed (relative) for animation. */
  speed = 0;
  /** Seconds since the last landing; impact speed of that landing. */
  sinceLanding = 99;
  lastImpact = 0;
  airTime = 0;
  /** Water surface height while swimming. */
  waterLevel = 0;
  // callbacks
  onFootstep: ((kind: SupportKind) => void) | null = null;
  onLand: ((impactSpeed: number) => void) | null = null;
  private readonly sample = createSurfaceSample();

  /** Teleport (e.g. after climbing out). Snaps to the best support near the point next step. */
  place(pos: ArrayLike<number>, heading: number, vel?: ArrayLike<number>) {
    this.position[0] = pos[0]; this.position[1] = pos[1]; this.position[2] = pos[2];
    this.heading = heading;
    this.velocity[0] = vel ? vel[0] : 0; this.velocity[1] = vel ? vel[1] : 0; this.velocity[2] = vel ? vel[2] : 0;
    this.grounded = !vel || Math.abs(vel[1]) < 0.5;
    this.platform = null; this.surface = null; this.support = 'none';
    this.swimming = false; this.sliding = false; this.airTime = 0;
  }

  step(dt: number, inp: WalkInput, ground: SurfaceQuery | null, platforms: readonly WalkPlatform[]) {
    if (dt <= 0) return;
    const p = this.position, v = this.velocity;
    // 1. carried by the platform we stand on (moving reference frame)
    let carryX = 0, carryY = 0, carryZ = 0;
    if (this.platform && this.grounded) {
      const f = this.platform.frame;
      toWorld(_w, f, this.local);
      carryX = _w[0] - p[0]; carryY = _w[1] - p[1]; carryZ = _w[2] - p[2];
      p[0] = _w[0]; p[1] = _w[1]; p[2] = _w[2];
      const dh = wrapAngle(qHeading(f.orientation as Quat) - qHeading(this.frameQ));
      this.heading = wrapAngle(this.heading + dh);
    }

    // 2. desired horizontal velocity
    const mag = Math.min(1, Math.hypot(inp.dirX, inp.dirZ));
    let speed = this.swimming ? (inp.run ? SWIM_FAST : SWIM_SPEED) : inp.run ? RUN_SPEED : WALK_SPEED;
    let tx = mag > 1e-3 ? (inp.dirX / Math.hypot(inp.dirX, inp.dirZ)) * mag * speed : 0;
    let tz = mag > 1e-3 ? (inp.dirZ / Math.hypot(inp.dirX, inp.dirZ)) * mag * speed : 0;
    // slope: sample terrain normal under the feet
    let nX = 0, nY = 1, nZ = 0;
    if (this.support === 'terrain' && ground && ground.sample(p[0], p[2], this.sample, true)) {
      nX = this.sample.normal[0]; nY = this.sample.normal[1]; nZ = this.sample.normal[2];
    }
    this.sliding = this.grounded && this.support === 'terrain' && nY < Math.cos(SLOPE_LIMIT);
    if (this.sliding) {
      // no walking uphill on steep faces
      const hl = Math.hypot(nX, nZ) || 1, dx = nX / hl, dz = nZ / hl; // downhill direction
      const up = -(tx * dx + tz * dz);
      if (up > 0) { tx += up * dx; tz += up * dz; }
    }
    const accel = this.swimming ? 2.5 : this.sliding ? 1.0 : this.grounded ? 12 : 1.5;
    const k = Math.min(1, accel * dt / Math.max(0.2, Math.hypot(tx - v[0], tz - v[2])));
    v[0] += (tx - v[0]) * k; v[2] += (tz - v[2]) * k;
    if (this.sliding) {
      const sinT = Math.sqrt(Math.max(0, 1 - nY * nY));
      const a = G0 * Math.max(0, sinT - 0.35 * nY);
      const hl = Math.hypot(nX, nZ) || 1;
      v[0] += (nX / hl) * a * dt; v[2] += (nZ / hl) * a * dt;
    }

    // 3. jump
    if (inp.jump && this.grounded && !this.swimming && !this.sliding) {
      v[1] = JUMP_SPEED;
      this.grounded = false;
      // inherit the platform's motion
      if (this.platform) { v[0] += carryX / dt; v[2] += carryZ / dt; v[1] += carryY / dt; }
      this.platform = null; this.surface = null;
    }
    if (!this.grounded && !this.swimming) { v[1] -= G0 * dt; this.airTime += dt; } else this.airTime = 0;
    if (this.swimming) v[1] = 0;

    // 4. integrate
    const ox = p[0], oz = p[2], oy = p[1];
    p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;

    // 5. hull boxes
    for (const pl of platforms) this.collideBoxes(pl);
    // cabins / stair landings: the feet must stay over a walkable surface. The only way off is a continuous one
    // (cabin floor -> door strip -> landing -> stairs) or, at an exit, onto ground that is within one step height.
    // Anything else (door opening without stairs, walls, diagonal / sideways steps) is a hard wall; sliding along it is allowed.
    if (this.platform && this.surface && this.grounded && (isContained(this.surface) || /landing|stair/i.test(this.surface.name))) {
      const pl = this.platform;
      if (!this.walkableAt(pl, p, ground)) {
        // slide along the boundary in the platform's own axes (not world axes): try each local axis alone
        toLocal(_s1, pl.frame, p);
        const lx = _s1[0], lz = _s1[2], px0 = this.local[0], pz0 = this.local[2];
        let ok = false;
        for (const [cx, cz] of [[lx, pz0], [px0, lz]]) {
          _s2[0] = cx; _s2[1] = _s1[1]; _s2[2] = cz;
          toWorld(_s3, pl.frame, _s2);
          p[0] = _s3[0]; p[2] = _s3[2];
          if (this.walkableAt(pl, p, ground)) { ok = true; break; }
        }
        if (!ok) { p[0] = ox; p[2] = oz; v[0] = 0; v[2] = 0; }
        else {
          // keep only the velocity component along the free axis
          const fx = Math.abs(p[0] - ox) + Math.abs(p[2] - oz) < 1e-9 ? 0 : 1;
          if (!fx) { v[0] = 0; v[2] = 0; }
        }
      }
    }

    // 6. supports
    const wasGrounded = this.grounded;
    const reachUp = this.swimming ? SWIM_DEPTH + STEP_HEIGHT : wasGrounded ? STEP_HEIGHT : 0.05 + Math.max(0, -v[1]) * dt * 1.5; // airborne: reach down by this frame's fall distance (no tunnelling)
    let best = -Infinity, bestKind: SupportKind = 'none', bestPl: WalkPlatform | null = null, bestS: WalkSurface | null = null;
    let water = false, terrainH = -Infinity;
    if (ground && ground.sample(p[0], p[2], this.sample, false)) {
      terrainH = this.sample.height;
      water = this.sample.water;
      if (terrainH <= p[1] + reachUp || water) { best = terrainH; bestKind = water ? 'water' : 'terrain'; }
      else if (wasGrounded || this.swimming) {
        // cliff higher than a step: block the horizontal move
        p[0] = ox; p[2] = oz; v[0] = 0; v[2] = 0;
        if (ground.sample(p[0], p[2], this.sample, false)) { terrainH = this.sample.height; water = this.sample.water; best = terrainH; bestKind = water ? 'water' : 'terrain'; }
      }
    }
    for (const pl of platforms) {
      const f = pl.frame;
      const dx = p[0] - f.position[0], dy = p[1] - f.position[1], dz = p[2] - f.position[2];
      if (dx * dx + dy * dy + dz * dz > (pl.radius + 3) ** 2) continue;
      toLocal(_l, f, p);
      for (const s of pl.surfaces) {
        if (!surfaceUsable(pl, s)) continue;
        const hs = surfaceHeightAt(s, _l[0], _l[2]);
        if (hs === null) continue;
        if (hs > _l[1] + reachUp) continue;
        _d[0] = _l[0]; _d[1] = hs; _d[2] = _l[2];
        toWorld(_w, f, _d);
        if (_w[1] > best) { best = _w[1]; bestKind = 'platform'; bestPl = pl; bestS = s; }
      }
    }

    // 7. resolve vertical
    if (bestKind === 'water' && best >= p[1] - 0.05 - (this.swimming ? SWIM_DEPTH + 0.5 : 0)) {
      // in the lake: float at the surface
      if (!this.swimming && v[1] < -0.5) this.onLand?.(-v[1]);
      this.swimming = true; this.grounded = false; this.waterLevel = best;
      p[1] += (best - SWIM_DEPTH - p[1]) * Math.min(1, dt * 3);
      v[1] = 0;
      this.support = 'water'; this.platform = null; this.surface = null;
    } else {
      if (this.swimming && bestKind !== 'water' && bestKind !== 'none') { this.swimming = false; p[1] = Math.max(p[1], best); this.grounded = true; }
      const snap = wasGrounded && v[1] <= 0.01 ? SNAP_DOWN : 0;
      if (bestKind !== 'none' && p[1] <= best + snap) {
        if (!wasGrounded) { this.lastImpact = Math.max(0, -v[1]); this.sinceLanding = 0; this.onLand?.(this.lastImpact); }
        p[1] = best;
        if (v[1] < 0) v[1] = 0;
        this.grounded = true;
        this.support = bestKind;
        if (bestKind === 'platform') { this.platform = bestPl; this.surface = bestS; } else { this.platform = null; this.surface = null; }
      } else if (wasGrounded && this.platform && this.surface && this.keepOn(this.surface)) {
        // edge of a cabin floor / landing (the support test is strict, the containment test above is inclusive):
        // never step into the void, stay where we were
        p[0] = ox; p[2] = oz; p[1] = oy; v[0] = 0; v[2] = 0; if (v[1] < 0) v[1] = 0;
        this.grounded = true;
      } else {
        if (wasGrounded && this.platform) {
          // walked off an edge of a moving platform: inherit its velocity
          v[0] += carryX / dt; v[1] += carryY / dt; v[2] += carryZ / dt;
        }
        this.grounded = false; this.support = 'none'; this.platform = null; this.surface = null;
      }
    }

    // 8. remember the platform frame
    if (this.platform) {
      const f = this.platform.frame;
      toLocal(this.local, f, p);
      for (let i = 0; i < 4; i++) this.frameQ[i] = f.orientation[i];
    }
    this.worldVelocity[0] = v[0] + carryX / dt; this.worldVelocity[1] = v[1] + carryY / dt; this.worldVelocity[2] = v[2] + carryZ / dt;

    // 9. animation bookkeeping + footsteps
    this.sinceLanding += dt;
    const hs = Math.hypot(v[0], v[2]);
    this.speed = hs;
    if ((this.grounded || this.swimming) && hs > 0.2) {
      const strideLen = this.swimming ? 1.6 : hs > 3 ? 1.15 : 0.72;
      const before = Math.floor(this.stride / strideLen);
      this.stride += hs * dt;
      if (Math.floor(this.stride / strideLen) !== before) this.onFootstep?.(this.support);
    }
  }

  private onAnySurface(pl: WalkPlatform, p: ArrayLike<number>): boolean {
    toLocal(_e, pl.frame, p);
    for (const s of pl.surfaces) {
      if (!surfaceUsable(pl, s)) continue;
      const h = surfaceHeightAt(s, _e[0], _e[2]);
      if (h !== null && Math.abs(h - _e[1]) < STEP_HEIGHT) return true;
    }
    return false;
  }
  /** Feet over a platform surface, or (next to an open exit) over ground at about the same level. */
  private walkableAt(pl: WalkPlatform, p: ArrayLike<number>, ground: SurfaceQuery | null): boolean {
    if (this.onAnySurface(pl, p)) return true;
    if (!ground || !this.nearExit(pl, p, 1.4)) return false;
    if (!ground.sample(p[0], p[2], this.sample, true)) return false;
    return Math.abs(this.sample.height - p[1]) < STEP_HEIGHT;
  }
  private keepOn(s: WalkSurface): boolean { return isContained(s) || /landing|stair/i.test(s.name); }
  private nearExit(pl: WalkPlatform, p: ArrayLike<number>, r: number): boolean {
    if (!pl.exits) return true;
    if (pl.exitsOpen === false) return false;
    toLocal(_e, pl.frame, p);
    for (const e of pl.exits) if (Math.hypot(e[0] - _e[0], e[2] - _e[2]) < r) return true;
    return false;
  }

  /** Push the capsule horizontally (in the platform's body frame) out of blocking hull boxes. */
  private collideBoxes(pl: WalkPlatform) {
    const f = pl.frame, p = this.position;
    const dx = p[0] - f.position[0], dy = p[1] - f.position[1], dz = p[2] - f.position[2];
    if (dx * dx + dy * dy + dz * dz > (pl.radius + 2) ** 2) return;
    toLocal(_l, f, p);
    let moved = false;
    let nearDoor = -1;
    for (const b of pl.boxes) {
      if (b.hollow) {
        // cabins: walls only block from outside, and not at the door
        if (_l[0] > b.min[0] && _l[0] < b.max[0] && _l[2] > b.min[2] && _l[2] < b.max[2]) continue;
        if (nearDoor < 0) nearDoor = this.nearExit(pl, p, 1.2) ? 1 : 0;
        if (nearDoor === 1) continue;
      }
      if (b.max[1] <= _l[1] + STEP_HEIGHT || b.min[1] >= _l[1] + HEIGHT) continue;
      const cx = clamp(_l[0], b.min[0], b.max[0]), cz = clamp(_l[2], b.min[2], b.max[2]);
      const ex = _l[0] - cx, ez = _l[2] - cz;
      const d2 = ex * ex + ez * ez;
      if (d2 >= RADIUS * RADIUS) continue;
      if (d2 > 1e-10) {
        const d = Math.sqrt(d2), push = RADIUS - d;
        _l[0] += (ex / d) * push; _l[2] += (ez / d) * push;
      } else {
        // centre inside the box: leave by the nearest side
        const px0 = _l[0] - b.min[0], px1 = b.max[0] - _l[0], pz0 = _l[2] - b.min[2], pz1 = b.max[2] - _l[2];
        const m = Math.min(px0, px1, pz0, pz1);
        if (m === px0) _l[0] = b.min[0] - RADIUS; else if (m === px1) _l[0] = b.max[0] + RADIUS;
        else if (m === pz0) _l[2] = b.min[2] - RADIUS; else _l[2] = b.max[2] + RADIUS;
      }
      moved = true;
    }
    if (moved) {
      const ox = p[0], oz = p[2];
      toWorld(_w, f, _l);
      p[0] = _w[0]; p[2] = _w[2];
      // remove the velocity component into the obstacle
      const nx = p[0] - ox, nz = p[2] - oz, nl = Math.hypot(nx, nz);
      if (nl > 1e-6) {
        const vn = (this.velocity[0] * nx + this.velocity[2] * nz) / nl;
        if (vn < 0) { this.velocity[0] -= (vn * nx) / nl; this.velocity[2] -= (vn * nz) / nl; }
      }
    }
  }
}
