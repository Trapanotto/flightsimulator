// Tiny procedural mesh builder for the skinned character: ring sweeps (lathes along arbitrary axes), ellipsoids,
// capsules, rounded boxes and tubes, each vertex carrying two bone indices + blend weight (linear blend skinning),
// colour / roughness / metallic / AO / material kind and a visibility flag (rig, head).
// Deterministic, no GL dependency.

export type V3 = [number, number, number];
export type RGB = [number, number, number];

/** Interleaved float layout: pos3 nrm3 col3 skin4(boneA, boneB, weightB, flags) mat4(rough, metal, ao, kind). */
export const VERTEX_FLOATS = 17;

/** Material kinds (see characterShaders.ts): selects the procedural surface detail. */
export const KIND = { cloth: 0, leather: 1, shell: 2, metal: 3, visor: 4, skin: 5, webbing: 6, hair: 7, rubber: 8, glass: 9 } as const;
/** Visibility flags. */
export const FLAG = { body: 0, rig: 1, head: 2 } as const;

export interface Mat { col: RGB; rough: number; metal: number; ao: number; kind: number }
export const mat = (col: RGB, rough = 0.8, kind: number = KIND.cloth, metal = 0, ao = 1): Mat => ({ col, rough, metal, ao, kind });

/** Skin function: writes (boneA, boneB, weightOfB) for a rest-pose point. */
export type SkinFn = (x: number, y: number, z: number, out: V3) => void;

export const rigid = (bone: number): SkinFn => (_x, _y, _z, out) => { out[0] = bone; out[1] = bone; out[2] = 0; };

/**
 * Chain skinning by rest-pose height. `bones` are listed from the TOP of the chain to the bottom, `bounds[i]` is
 * [y, halfWidth] of the joint between bones[i] and bones[i+1] (descending y). Inside a joint's band the two bones
 * are blended with a smoothstep -> soft transitions at elbows, knees, hips, neck.
 */
export function chainY(bones: number[], bounds: [number, number][]): SkinFn {
  return (_x, y, _z, out) => {
    for (let i = 0; i < bounds.length; i++) {
      const [by, hw] = bounds[i];
      if (y > by + hw) { out[0] = bones[i]; out[1] = bones[i]; out[2] = 0; return; }
      if (y > by - hw) {
        const t = (by + hw - y) / (2 * hw);
        out[0] = bones[i]; out[1] = bones[i + 1]; out[2] = t * t * (3 - 2 * t);
        return;
      }
    }
    const last = bones[bones.length - 1];
    out[0] = last; out[1] = last; out[2] = 0;
  };
}

export interface Ring {
  c: V3;
  rx: number;
  rz: number;
  /** Ring plane axes (unit); default u = +X, v = +Z (sweep along Y). */
  u?: V3;
  v?: V3;
  /** Superellipse exponent (2 = ellipse). */
  n?: number;
  col?: RGB;
  /** Arc start / end angle (rad) for open shells; default full circle. */
  a0?: number;
  a1?: number;
  ao?: number;
}

export interface SweepOpts {
  n?: number;
  /** Colour of the first / last vertex of every ring of an open arc (rubber seal edges). */
  edgeCol?: RGB;
  /** Per-vertex colour hook (position is the rest-pose point). */
  paint?: (p: V3, col: RGB) => void;
  /** Ring plane axes for all rings (overrides defaults). */
  axes?: [V3, V3];
}

const U_Y: V3 = [1, 0, 0], V_Y: V3 = [0, 0, 1];

function sgnPow(x: number, e: number) { return Math.sign(x) * Math.pow(Math.abs(x), e); }
export function norm3(a: V3): V3 { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
export function cross3(a: V3, b: V3): V3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
export const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const mul3 = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Orthonormal basis (u, v) perpendicular to dir (stable for any direction). */
export function basisOf(dir: V3, upHint: V3 = [0, 0, 1]): [V3, V3] {
  const d = norm3(dir);
  let h = upHint;
  if (Math.abs(d[0] * h[0] + d[1] * h[1] + d[2] * h[2]) > 0.95) h = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm3(cross3(h, d));
  const v = norm3(cross3(d, u));
  return [u, v];
}

export class SkinBuilder {
  readonly v: number[] = [];
  readonly idx: number[] = [];
  /** Current material / skin / flags. */
  m: Mat = mat([0.5, 0.5, 0.5]);
  skin: SkinFn = rigid(0);
  flags: number = FLAG.body;
  /** Radial segments for round cross sections. */
  constructor(public seg = 14, public detail = true) {}

  get vertexCount() { return this.v.length / VERTEX_FLOATS; }

  /** Lathe through a list of rings. */
  sweep(rings: Ring[], o: SweepOpts = {}) {
    const seg = this.seg;
    const R = rings.length;
    if (R < 2) return;
    const stride = seg + 1;
    const P = new Float64Array(R * stride * 3);
    const C = new Float64Array(R * 3);
    const N = new Float64Array(R * stride * 3);
    const cols: RGB[] = [];
    const tmp: V3 = [0, 0, 0];
    const sk: V3 = [0, 0, 0];
    for (let i = 0; i < R; i++) {
      const r = rings[i];
      const u = r.u ?? o.axes?.[0] ?? U_Y, w = r.v ?? o.axes?.[1] ?? V_Y;
      const n = r.n ?? o.n ?? 2.2;
      const a0 = r.a0 ?? 0, a1 = r.a1 ?? Math.PI * 2;
      C[i * 3] = r.c[0]; C[i * 3 + 1] = r.c[1]; C[i * 3 + 2] = r.c[2];
      for (let j = 0; j <= seg; j++) {
        const th = a0 + ((a1 - a0) * j) / seg;
        const cx = sgnPow(Math.cos(th), 2 / n) * r.rx, sz = sgnPow(Math.sin(th), 2 / n) * r.rz;
        const o3 = (i * stride + j) * 3;
        P[o3] = r.c[0] + u[0] * cx + w[0] * sz;
        P[o3 + 1] = r.c[1] + u[1] * cx + w[1] * sz;
        P[o3 + 2] = r.c[2] + u[2] * cx + w[2] * sz;
        const col: RGB = r.col ? [r.col[0], r.col[1], r.col[2]] : [this.m.col[0], this.m.col[1], this.m.col[2]];
        if (o.edgeCol && (r.a1 !== undefined) && (j === 0 || j === seg)) { col[0] = o.edgeCol[0]; col[1] = o.edgeCol[1]; col[2] = o.edgeCol[2]; }
        if (o.paint) { tmp[0] = P[o3]; tmp[1] = P[o3 + 1]; tmp[2] = P[o3 + 2]; o.paint(tmp, col); }
        cols.push(col);
      }
    }
    // faces + smooth normals (welded over the seam of closed rings)
    const tris: number[] = [];
    const radialSign = { v: 0 };
    for (let i = 0; i < R - 1; i++) {
      for (let j = 0; j < seg; j++) {
        const a = i * stride + j, b = a + 1, c = a + stride, d = c + 1;
        tris.push(a, c, b, b, c, d);
      }
    }
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t], b = tris[t + 1], c = tris[t + 2];
      const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
      const e1x = P[b * 3] - ax, e1y = P[b * 3 + 1] - ay, e1z = P[b * 3 + 2] - az;
      const e2x = P[c * 3] - ax, e2y = P[c * 3 + 1] - ay, e2z = P[c * 3 + 2] - az;
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      for (const k of [a, b, c]) { N[k * 3] += nx; N[k * 3 + 1] += ny; N[k * 3 + 2] += nz; }
      // outward test against the ring centre
      const ri = Math.floor(a / stride);
      const rx = ax - C[ri * 3], ry = ay - C[ri * 3 + 1], rz = az - C[ri * 3 + 2];
      radialSign.v += nx * rx + ny * ry + nz * rz;
    }
    const flip = radialSign.v < 0;
    for (let i = 0; i < R; i++) {
      if (!(rings[i].a1 !== undefined)) {
        // weld the seam of closed rings
        const a = (i * stride) * 3, b = (i * stride + seg) * 3;
        const sx = N[a] + N[b], sy = N[a + 1] + N[b + 1], sz = N[a + 2] + N[b + 2];
        N[a] = N[b] = sx; N[a + 1] = N[b + 1] = sy; N[a + 2] = N[b + 2] = sz;
      }
    }
    const base = this.vertexCount;
    const m = this.m;
    for (let i = 0; i < R; i++) {
      const ao = rings[i].ao ?? m.ao;
      for (let j = 0; j <= seg; j++) {
        const k = i * stride + j;
        let nx = N[k * 3], ny = N[k * 3 + 1], nz = N[k * 3 + 2];
        let l = Math.hypot(nx, ny, nz);
        if (l < 1e-12) {
          // degenerate (pole): use the radial direction
          nx = P[k * 3] - C[i * 3]; ny = P[k * 3 + 1] - C[i * 3 + 1]; nz = P[k * 3 + 2] - C[i * 3 + 2];
          l = Math.hypot(nx, ny, nz) || 1;
        }
        const s = (flip ? -1 : 1) / l;
        this.skin(P[k * 3], P[k * 3 + 1], P[k * 3 + 2], sk);
        const col = cols[k];
        this.v.push(P[k * 3], P[k * 3 + 1], P[k * 3 + 2], nx * s, ny * s, nz * s, col[0], col[1], col[2], sk[0], sk[1], sk[2], this.flags, m.rough, m.metal, ao, m.kind);
      }
    }
    for (let t = 0; t < tris.length; t += 3) {
      if (flip) this.idx.push(base + tris[t], base + tris[t + 2], base + tris[t + 1]);
      else this.idx.push(base + tris[t], base + tris[t + 1], base + tris[t + 2]);
    }
  }

  /** Ellipsoid with local axes (default Y-up). */
  ellipsoid(c: V3, r: V3, o: SweepOpts & { axes?: [V3, V3]; lat?: number; cut?: [number, number] } = {}) {
    const lat = o.lat ?? Math.max(4, Math.round(this.seg * 0.55));
    const u = o.axes?.[0] ?? U_Y, w = o.axes?.[1] ?? V_Y;
    const ax = norm3(cross3(w, u)); // sweep axis (= u × w direction chosen so default is +Y)
    const rings: Ring[] = [];
    const [c0, c1] = o.cut ?? [-1, 1];
    for (let k = 0; k <= lat; k++) {
      const t = c0 + ((c1 - c0) * k) / lat;
      const phi = (t * Math.PI) / 2;
      const s = Math.max(Math.cos(phi), 0.001);
      const yy = Math.sin(phi) * r[1];
      rings.push({ c: [c[0] + ax[0] * yy, c[1] + ax[1] * yy, c[2] + ax[2] * yy], rx: r[0] * s, rz: r[2] * s, u, v: w });
    }
    this.sweep(rings, o);
  }

  /** Capsule / tapered tube from a to b with hemispherical caps. */
  capsule(a: V3, b: V3, ra: number, rb = ra, o: SweepOpts & { up?: V3; flat?: number } = {}) {
    const dir = norm3(sub3(b, a));
    const [u, v] = basisOf(dir, o.up);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const flat = o.flat ?? 1; // cross-section aspect (rz / rx)
    const rings: Ring[] = [];
    const cap = Math.max(2, Math.round(this.seg * 0.25));
    for (let k = 0; k < cap; k++) {
      const phi = ((k / cap) * Math.PI) / 2; // 0..90 deg from the pole
      const s = Math.sin(phi);
      const off = ra * (1 - Math.cos(phi));
      rings.push({ c: add3(a, mul3(dir, -ra + off)), rx: Math.max(ra * s, 0.0005), rz: Math.max(ra * s, 0.0005) * flat, u, v });
    }
    const body = 3;
    for (let k = 0; k <= body; k++) {
      const t = k / body;
      const r = ra + (rb - ra) * t;
      rings.push({ c: lerp3(a, b, t), rx: r, rz: r * flat, u, v });
    }
    for (let k = cap - 1; k >= 0; k--) {
      const phi = ((k / cap) * Math.PI) / 2;
      const s = Math.sin(phi);
      const off = rb * (1 - Math.cos(phi));
      rings.push({ c: add3(b, mul3(dir, rb - off)), rx: Math.max(rb * s, 0.0005), rz: Math.max(rb * s, 0.0005) * flat, u, v });
    }
    void len;
    this.sweep(rings, o);
  }

  /** Rounded box ("pillow") with half extents h, optional local axes (u, v; sweep axis = u × v... y by default). */
  pillow(c: V3, h: V3, o: SweepOpts & { round?: number; axes?: [V3, V3] } = {}) {
    const u = o.axes?.[0] ?? U_Y, w = o.axes?.[1] ?? V_Y;
    const ax = norm3(cross3(w, u));
    const rings: Ring[] = [];
    const steps = 6;
    const p = o.round ?? 4;
    for (let k = 0; k <= steps; k++) {
      const t = (k / steps) * 2 - 1;
      const s = Math.max(Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t), p)), 1 / p), 0.001);
      const yy = t * h[1];
      rings.push({ c: [c[0] + ax[0] * yy, c[1] + ax[1] * yy, c[2] + ax[2] * yy], rx: h[0] * s, rz: h[2] * s, u, v: w, n: p });
    }
    this.sweep(rings, { ...o, n: p });
  }

  /** Tube along a polyline with per-point radii (parallel-transport-free: fixed up hint). */
  tube(points: V3[], radii: number | number[], o: SweepOpts & { up?: V3; flat?: number; capped?: boolean } = {}) {
    const rings: Ring[] = [];
    const n = points.length;
    const rad = (i: number) => (typeof radii === 'number' ? radii : radii[Math.min(i, radii.length - 1)]);
    const flat = o.flat ?? 1;
    let prevU: V3 | null = null;
    const pushRing = (c: V3, r: number, dir: V3) => {
      const [u0, v0] = basisOf(dir, o.up);
      let u = u0, v = v0;
      if (prevU && prevU[0] * u[0] + prevU[1] * u[1] + prevU[2] * u[2] < 0) { u = mul3(u, -1); v = mul3(v, -1); }
      prevU = u;
      rings.push({ c, rx: r, rz: r * flat, u, v });
    };
    if (o.capped !== false) {
      const d0 = norm3(sub3(points[1], points[0]));
      pushRing(add3(points[0], mul3(d0, -rad(0) * 0.5)), rad(0) * 0.35, d0);
    }
    for (let i = 0; i < n; i++) {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
      pushRing(points[i], rad(i), norm3(sub3(b, a)));
    }
    if (o.capped !== false) {
      const d1 = norm3(sub3(points[n - 1], points[n - 2]));
      pushRing(add3(points[n - 1], mul3(d1, rad(n - 1) * 0.5)), rad(n - 1) * 0.35, d1);
    }
    this.sweep(rings, o);
  }

  build(): { vertices: Float32Array; indices: Uint16Array | Uint32Array; vertexCount: number; triCount: number } {
    const vc = this.vertexCount;
    const vertices = new Float32Array(this.v);
    const indices = vc > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx);
    return { vertices, indices, vertexCount: vc, triCount: this.idx.length / 3 };
  }
}
