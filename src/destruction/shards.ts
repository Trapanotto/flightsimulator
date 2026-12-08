// Small generic fragments (metal / composite shards): pooled point-mass physics with tumbling, bounce,
// settling and sinking, rendered as instanced procedural meshes into the G-buffer (+ shadow casters).
import { Program, type GL } from '../core/gl';
import type { FrameState, ShadowCascade } from '../engine/types';
import { Rng } from './math';
import type { Ground } from './rigid';
import { SHARD_FS, SHARD_SHADOW_FS, SHARD_SHADOW_VS, SHARD_VS } from './shaders';

export const SHARD_CAPACITY = 600;
export const SHARD_KINDS = 8;
const INST = 12;

/** Procedural shard meshes: jagged extruded polygons (some bent), unit diameter, flat-shaded. pos+normal interleaved. */
export function buildShardMeshes(seed = 7): { data: Float32Array; start: number[]; count: number[] } {
  const rng = new Rng(seed);
  const out: number[] = [];
  const start: number[] = [], count: number[] = [];
  const tri = (a: number[], b: number[], c: number[], n?: number[]) => {
    let nx: number, ny: number, nz: number;
    if (n) { nx = n[0]; ny = n[1]; nz = n[2]; }
    else {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx;
    }
    const l = Math.hypot(nx, ny, nz) || 1;
    for (const p of [a, b, c]) out.push(p[0], p[1], p[2], nx / l, ny / l, nz / l);
  };
  for (let k = 0; k < SHARD_KINDS; k++) {
    start.push(out.length / 6);
    const m = 4 + Math.floor(rng.next() * 4);
    const thick = k < 5 ? 0.035 : 0.09; // thin skin panels vs chunky bits
    const bend = k % 3 === 1 ? rng.range(0.3, 0.7) : 0;
    const stretch = rng.range(0.6, 1.5);
    const ring: number[][] = [];
    for (let i = 0; i < m; i++) {
      const a = (i / m) * Math.PI * 2 + rng.sgn() * 0.35;
      const r = 0.5 * rng.range(0.45, 1);
      const x = Math.cos(a) * r * stretch, z = Math.sin(a) * r / stretch;
      ring.push([x, bend * x * x, z]);
    }
    const cTop = [0, thick / 2, 0], cBot = [0, -thick / 2, 0];
    for (let i = 0; i < m; i++) {
      const p = ring[i], q = ring[(i + 1) % m];
      const pt = [p[0], p[1] + thick / 2, p[2]], qt = [q[0], q[1] + thick / 2, q[2]];
      const pb = [p[0], p[1] - thick / 2, p[2]], qb = [q[0], q[1] - thick / 2, q[2]];
      tri(cTop, qt, pt, [0, 1, 0]);
      tri(cBot, pb, qb, [0, -1, 0]);
      // side face: outward normal from the edge
      let ex = q[0] - p[0], ez = q[2] - p[2];
      const el = Math.hypot(ex, ez) || 1; ex /= el; ez /= el;
      const sn = [ez, 0, -ex];
      if (sn[0] * (p[0] + q[0]) + sn[2] * (p[2] + q[2]) < 0) { sn[0] = -sn[0]; sn[2] = -sn[2]; }
      tri(pt, qt, qb, sn);
      tri(pt, qb, pb, sn);
    }
    count.push(out.length / 6 - start[k]);
  }
  return { data: new Float32Array(out), start, count };
}

export class ShardField {
  readonly cap = SHARD_CAPACITY;
  readonly pos = new Float64Array(SHARD_CAPACITY * 3);
  readonly vel = new Float32Array(SHARD_CAPACITY * 3);
  readonly q = new Float32Array(SHARD_CAPACITY * 4);
  readonly w = new Float32Array(SHARD_CAPACITY * 3);
  readonly scale = new Float32Array(SHARD_CAPACITY);
  readonly kind = new Uint8Array(SHARD_CAPACITY);
  readonly color = new Float32Array(SHARD_CAPACITY * 3);
  readonly hot = new Float32Array(SHARD_CAPACITY);
  /** 0 = free, 1 = moving, 2 = resting, 3 = sunk. */
  readonly stateArr = new Uint8Array(SHARD_CAPACITY);
  private readonly gy = new Float32Array(SHARD_CAPACITY);
  private next = 0;
  private tick = 0;
  /** Live shard count (moving + resting). */
  count = 0;
  readonly rng = new Rng(99);

  // GPU
  private gl: GL | null = null;
  private prog: Program | null = null;
  private progShadow: Program | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private ibo: WebGLBuffer | null = null;
  private meshStart: number[] = [];
  private meshCount: number[] = [];
  private readonly inst = new Float32Array(SHARD_CAPACITY * INST);
  private readonly kindCount = new Int32Array(SHARD_KINDS);
  private readonly kindOff = new Int32Array(SHARD_KINDS);
  private instN = 0;
  private builtFrame = -1;

  constructor(public ground: Ground) {}

  clear() { this.stateArr.fill(0); this.count = 0; this.next = 0; }

  /**
   * Scatter `n` shards from `p` with base velocity `v` (world), random spread speed, biased away from
   * `normal`. `palette` = up to 4 linear RGB colours; `hot` = fraction glowing.
   */
  spawn(n: number, p: ArrayLike<number>, v: ArrayLike<number>, spread: number, hot: number, normal: ArrayLike<number>, palette: Float32Array, sizeScale: number, rng: Rng) {
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % this.cap;
      if (this.stateArr[i] === 0) this.count++;
      this.stateArr[i] = 1;
      const r = 0.6 * sizeScale;
      this.pos[i * 3] = p[0] + rng.sgn() * r; this.pos[i * 3 + 1] = p[1] + Math.abs(rng.sgn()) * r + 0.2; this.pos[i * 3 + 2] = p[2] + rng.sgn() * r;
      let dx = rng.sgn(), dy = rng.sgn(), dz = rng.sgn();
      const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
      const up = 0.6 + rng.next() * 0.8;
      const s = spread * (0.25 + rng.next());
      this.vel[i * 3] = v[0] * (0.4 + 0.5 * rng.next()) + (dx + normal[0] * up) * s;
      this.vel[i * 3 + 1] = v[1] * 0.3 + (Math.abs(dy) + normal[1] * up) * s;
      this.vel[i * 3 + 2] = v[2] * (0.4 + 0.5 * rng.next()) + (dz + normal[2] * up) * s;
      // random orientation
      let qx = rng.sgn(), qy = rng.sgn(), qz = rng.sgn(), qw = rng.sgn();
      const ql = Math.hypot(qx, qy, qz, qw) || 1; qx /= ql; qy /= ql; qz /= ql; qw /= ql;
      this.q[i * 4] = qx; this.q[i * 4 + 1] = qy; this.q[i * 4 + 2] = qz; this.q[i * 4 + 3] = qw;
      const spin = 6 + rng.next() * 20;
      this.w[i * 3] = rng.sgn() * spin; this.w[i * 3 + 1] = rng.sgn() * spin; this.w[i * 3 + 2] = rng.sgn() * spin;
      // size distribution: many small, few large
      const u = rng.next();
      this.scale[i] = sizeScale * (0.06 + 0.5 * u * u * u + 0.04 * rng.next());
      this.kind[i] = Math.floor(rng.next() * SHARD_KINDS) % SHARD_KINDS;
      const c = Math.floor(rng.next() * 4) % 4;
      const dim = 0.75 + 0.25 * rng.next();
      this.color[i * 3] = palette[c * 3] * dim; this.color[i * 3 + 1] = palette[c * 3 + 1] * dim; this.color[i * 3 + 2] = palette[c * 3 + 2] * dim;
      this.hot[i] = rng.next() < hot ? 0.6 + 0.4 * rng.next() : 0;
      this.gy[i] = -1e9;
    }
  }

  /** Integrate moving shards. */
  update(dt: number) {
    if (dt <= 0 || this.count === 0) return;
    this.tick++;
    const G = this.ground;
    for (let i = 0; i < this.cap; i++) {
      const st = this.stateArr[i];
      if (st === 0) continue;
      if (this.hot[i] > 0) this.hot[i] = Math.max(0, this.hot[i] - dt * 0.05);
      if (st !== 1) continue;
      const o = i * 3;
      const sc = this.scale[i];
      let vx = this.vel[o], vy = this.vel[o + 1], vz = this.vel[o + 2];
      const sp = Math.hypot(vx, vy, vz);
      // thin plates: strong drag relative to their mass
      const k = 0.012 / Math.max(sc, 0.03);
      const d = 1 / (1 + k * sp * dt);
      vx *= d; vy = vy * d - 9.81 * dt; vz *= d;
      const x = this.pos[o] + vx * dt, z = this.pos[o + 2] + vz * dt;
      let y = this.pos[o + 1] + vy * dt;
      // ground cache: query near the ground or every 4th frame
      if (y < this.gy[i] + 3 + sp * 0.1 || ((this.tick + i) & 3) === 0) {
        const wl = G.water(x, z);
        if (wl !== null) {
          if (y < wl) {
            vx *= 0.85; vz *= 0.85; vy = Math.max(vy * 0.85, -0.6);
            this.w[o] *= 0.9; this.w[o + 1] *= 0.9; this.w[o + 2] *= 0.9;
            this.hot[i] = 0;
            if (y < wl - 4) { this.stateArr[i] = 3; }
          }
          this.gy[i] = wl - 50;
        } else {
          const h = G.height(x, z);
          this.gy[i] = h ?? -1e9;
          const r = sc * 0.05;
          if (h !== null && y < h + r) {
            y = h + r;
            if (vy < 0) vy = -vy * 0.22;
            vx *= 0.5; vz *= 0.5;
            this.w[o] *= 0.4; this.w[o + 1] *= 0.4; this.w[o + 2] *= 0.4;
            if (Math.hypot(vx, vy, vz) < 0.8) {
              this.stateArr[i] = 2;
              vx = vy = vz = 0;
              // lie flat with a random yaw
              const a = this.rng.next() * Math.PI;
              this.q[i * 4] = 0; this.q[i * 4 + 1] = Math.sin(a); this.q[i * 4 + 2] = 0; this.q[i * 4 + 3] = Math.cos(a);
            }
          }
        }
      }
      this.pos[o] = x; this.pos[o + 1] = y; this.pos[o + 2] = z;
      this.vel[o] = vx; this.vel[o + 1] = vy; this.vel[o + 2] = vz;
      if (this.stateArr[i] === 1) this.spin(i, dt);
    }
  }

  private spin(i: number, dt: number) {
    const o = i * 3, q = this.q, j = i * 4;
    const wx = this.w[o], wy = this.w[o + 1], wz = this.w[o + 2];
    const hx = wx * dt * 0.5, hy = wy * dt * 0.5, hz = wz * dt * 0.5;
    const x = q[j], y = q[j + 1], z = q[j + 2], w = q[j + 3];
    q[j] = x + hx * w + hy * z - hz * y;
    q[j + 1] = y - hx * z + hy * w + hz * x;
    q[j + 2] = z + hx * y - hy * x + hz * w;
    q[j + 3] = w - hx * x - hy * y - hz * z;
    const l = Math.hypot(q[j], q[j + 1], q[j + 2], q[j + 3]) || 1;
    q[j] /= l; q[j + 1] /= l; q[j + 2] /= l; q[j + 3] /= l;
  }

  get moving() { let n = 0; for (let i = 0; i < this.cap; i++) if (this.stateArr[i] === 1) n++; return n; }

  /** Lowest point any live shard reached below the terrain (for tests): max penetration (m). */
  maxPenetration(): number {
    let m = 0;
    for (let i = 0; i < this.cap; i++) {
      if (this.stateArr[i] !== 1 && this.stateArr[i] !== 2) continue;
      const h = this.ground.height(this.pos[i * 3], this.pos[i * 3 + 2]);
      if (h !== null && this.ground.water(this.pos[i * 3], this.pos[i * 3 + 2]) === null) m = Math.max(m, h - this.pos[i * 3 + 1]);
    }
    return m;
  }

  // ---------------------------------------------------------------- rendering
  private ensureGpu(gl: GL) {
    if (this.gl === gl && this.prog) return;
    this.gl = gl;
    this.prog = new Program(gl, SHARD_VS, SHARD_FS, { label: 'destruction-shards' });
    this.progShadow = new Program(gl, SHARD_SHADOW_VS, SHARD_SHADOW_FS, { label: 'destruction-shards-shadow' });
    const m = buildShardMeshes();
    this.meshStart = m.start; this.meshCount = m.count;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    this.ibo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ARRAY_BUFFER, this.inst.byteLength, gl.DYNAMIC_DRAW);
    for (let k = 0; k < 3; k++) {
      gl.enableVertexAttribArray(4 + k);
      gl.vertexAttribPointer(4 + k, 4, gl.FLOAT, false, INST * 4, k * 16);
      gl.vertexAttribDivisor(4 + k, 1);
    }
    gl.bindVertexArray(null);
  }

  /** Fill the instance buffer (camera-relative), grouped by mesh kind. Once per frame. */
  private build(frame: FrameState) {
    if (this.builtFrame === frame.frameIndex) return;
    this.builtFrame = frame.frameIndex;
    const cam = frame.camera.position;
    this.kindCount.fill(0);
    for (let i = 0; i < this.cap; i++) { const s = this.stateArr[i]; if (s === 1 || s === 2) this.kindCount[this.kind[i]]++; }
    let acc = 0;
    for (let k = 0; k < SHARD_KINDS; k++) { this.kindOff[k] = acc; acc += this.kindCount[k]; }
    this.instN = acc;
    const fill = this.kindCount; fill.fill(0);
    const I = this.inst;
    for (let i = 0; i < this.cap; i++) {
      const s = this.stateArr[i];
      if (s !== 1 && s !== 2) continue;
      const k = this.kind[i];
      const o = (this.kindOff[k] + fill[k]++) * INST;
      I[o] = this.pos[i * 3] - cam[0]; I[o + 1] = this.pos[i * 3 + 1] - cam[1]; I[o + 2] = this.pos[i * 3 + 2] - cam[2]; I[o + 3] = this.scale[i];
      I[o + 4] = this.q[i * 4]; I[o + 5] = this.q[i * 4 + 1]; I[o + 6] = this.q[i * 4 + 2]; I[o + 7] = this.q[i * 4 + 3];
      I[o + 8] = this.color[i * 3]; I[o + 9] = this.color[i * 3 + 1]; I[o + 10] = this.color[i * 3 + 2]; I[o + 11] = this.hot[i];
    }
    const gl = frame.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ibo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, I.subarray(0, acc * INST));
  }

  private drawAll(gl: GL) {
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ibo);
    // counts were reset into fill counters in build(): recompute from offsets
    for (let k = 0; k < SHARD_KINDS; k++) {
      const n = (k + 1 < SHARD_KINDS ? this.kindOff[k + 1] : this.instN) - this.kindOff[k];
      if (n <= 0) continue;
      const base = this.kindOff[k] * INST * 4;
      for (let a = 0; a < 3; a++) gl.vertexAttribPointer(4 + a, 4, gl.FLOAT, false, INST * 4, base + a * 16);
      gl.drawArraysInstanced(gl.TRIANGLES, this.meshStart[k], this.meshCount[k], n);
    }
    gl.bindVertexArray(null);
  }

  renderGBuffer(frame: FrameState) {
    if (this.count === 0) return;
    const gl = frame.gl;
    this.ensureGpu(gl);
    this.build(frame);
    if (!this.instN) return;
    this.prog!.use();
    gl.disable(gl.CULL_FACE);
    this.drawAll(gl);
    gl.enable(gl.CULL_FACE);
  }

  renderShadow(frame: FrameState, cascade: ShadowCascade) {
    if (this.count === 0 || cascade.index > 1) return;
    const gl = frame.gl;
    this.ensureGpu(gl);
    this.build(frame);
    if (!this.instN) return;
    this.progShadow!.use().setMat4('u_shadowViewProj', cascade.viewProj);
    this.drawAll(gl);
  }

  dispose() {
    const gl = this.gl;
    if (!gl) return;
    this.prog?.dispose(); this.progShadow?.dispose();
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.vbo) gl.deleteBuffer(this.vbo);
    if (this.ibo) gl.deleteBuffer(this.ibo);
    this.prog = this.progShadow = null; this.vao = null; this.gl = null;
  }
}
