// MeshBuilder: CPU-side indexed triangle mesh accumulation with a transform stack,
// per-vertex material data and part (bone) ids. Deterministic, no GL dependency.
//
// Vertex layout produced by build() — interleaved Float32, VERTEX_FLOATS per vertex:
//   loc 0  a_pos   vec3   model space (rest pose)
//   loc 1  a_nrm   vec3   unit normal
//   loc 2  a_uv    vec2   surface coordinates in METRES (arc length / station) – used for panel lines
//   loc 3  a_col   vec3   linear RGB base colour
//   loc 4  a_mat   vec4   roughness, metallic, emissive 0..1, livery group (see Material.livery)
//   loc 5  a_part  float  part / bone index
import { mCopy, mIdentity, mMul, mNormalMatrix, mRotation, mScaling, mTranslation, type M4, type V3 } from './xform';

export const VERTEX_FLOATS = 16;
export const VERTEX_BYTES = VERTEX_FLOATS * 4;

export type RGB = [number, number, number];

export interface Material {
  /** Linear RGB albedo. For livery-painted skin use white: the livery replaces it. */
  color: RGB;
  roughness: number;
  metallic: number;
  /** 0..1 emissive (radiance = albedo * emissive * EMISSIVE_SCALE); scaled at runtime by the lights switch. */
  emissive: number;
  /**
   * Livery group: >= 1 → painted skin (clear-coat, livery paint regions with matching group or group 0 apply,
   * panel lines, decals). 0 → plain material (rubber, metal, cockpit, pilot). -1 → clear-coat paint without livery.
   * -2 → torn structure at break cuts, -3 → seat fabric, -4 → carpet (plain materials with a shader pattern).
   */
  livery: number;
}

/** Material.livery codes with special meaning. */
export const LIVERY_PLAIN = 0;
export const LIVERY_CLEARCOAT = -1;
/** Break-cut cap: dark metal with procedural ribs/stringers (see aircraft shader). */
export const LIVERY_TORN = -2;
/** Cabin seat upholstery: woven moquette pattern + mottling (shader), plain otherwise. */
export const LIVERY_FABRIC = -3;
/** Cabin carpet: fibre noise + repeating pattern (shader), plain otherwise. */
export const LIVERY_CARPET = -4;

export const DEFAULT_MATERIAL: Material = { color: [0.8, 0.8, 0.8], roughness: 0.5, metallic: 0, emissive: 0, livery: 0 };

/** Common material presets (linear RGB). */
/** Emissive factor of glowing nav-light lenses (also marks them for the mirrored recolouring). */
export const LENS_GLOW = 0.3;

export const MATERIALS = {
  paint: (group = 1): Material => ({ color: [0.82, 0.82, 0.82], roughness: 0.32, metallic: 0, emissive: 0, livery: group }),
  rubber: (): Material => ({ color: [0.025, 0.025, 0.027], roughness: 0.85, metallic: 0, emissive: 0, livery: 0 }),
  chrome: (): Material => ({ color: [0.9, 0.9, 0.92], roughness: 0.12, metallic: 1, emissive: 0, livery: 0 }),
  aluminium: (): Material => ({ color: [0.75, 0.76, 0.78], roughness: 0.35, metallic: 1, emissive: 0, livery: 0 }),
  steelDark: (): Material => ({ color: [0.25, 0.24, 0.23], roughness: 0.45, metallic: 1, emissive: 0, livery: 0 }),
  blackMatte: (): Material => ({ color: [0.02, 0.02, 0.022], roughness: 0.75, metallic: 0, emissive: 0, livery: 0 }),
  greyPaint: (v = 0.35): Material => ({ color: [v, v, v * 1.02], roughness: 0.45, metallic: 0, emissive: 0, livery: -1 }),
  /**
   * Light lens. `glow` = steady emission while the nav lights are on (position-light lenses only); strobe, beacon,
   * landing and logo lenses must not glow permanently (their light comes from the flashing sprites / beams).
   */
  lens: (c: RGB, glow = true): Material => ({ color: c, roughness: 0.08, metallic: 0, emissive: glow ? LENS_GLOW : 0, livery: 0 }),
  /** Seat upholstery (shader adds a woven motif); colour = mean fabric colour. */
  fabric: (c: RGB): Material => ({ color: c, roughness: 0.9, metallic: 0, emissive: 0, livery: LIVERY_FABRIC }),
  /** Cabin carpet (shader adds fibre + pattern). */
  carpet: (c: RGB): Material => ({ color: c, roughness: 0.95, metallic: 0, emissive: 0, livery: LIVERY_CARPET }),
  /** Interior structure exposed at break cuts (shader draws ribs/spars/soot). */
  torn: (): Material => ({ color: [0.18, 0.17, 0.16], roughness: 0.6, metallic: 0.6, emissive: 0, livery: LIVERY_TORN }),
} as const;

export interface Bounds { min: V3; max: V3 }

/** Index range of triangles that forms one logical component. `closed` = should be a watertight solid. */
export interface Chunk { name: string; triStart: number; triEnd: number; closed: boolean }

/** GPU-ready mesh data. */
export interface MeshData {
  vertices: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  triangleCount: number;
  bounds: Bounds;
}

const WELD = 1e5; // position quantisation for welding (10 µm)

export class MeshBuilder {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  mat: number[] = [];
  part: number[] = [];
  idx: number[] = [];
  chunks: Chunk[] = [];

  material: Material = { ...DEFAULT_MATERIAL, color: [...DEFAULT_MATERIAL.color] as RGB };
  partIndex = 0;
  /** Triangles with twice-area below this (m²) are dropped by tri(). */
  degenerateEps = 1e-12;

  private matrix: M4 = mIdentity();
  private normalM = new Float64Array(9);
  private flip = false;
  private stack: { m: M4; mat: Material; part: number }[] = [];
  private tmp = new Float64Array(16);

  constructor() { this.updateNormalMatrix(); }

  get vertexCount() { return this.pos.length / 3; }
  get triangleCount() { return this.idx.length / 3; }

  // ---------------------------------------------------------------- state
  setMaterial(m: Partial<Material>): this {
    this.material = { ...this.material, ...m, color: (m.color ? [...m.color] : [...this.material.color]) as RGB };
    return this;
  }
  setPart(i: number): this { this.partIndex = i; return this; }

  /** Save transform, material and part. */
  push(): this {
    this.stack.push({ m: mCopy(new Float64Array(16), this.matrix), mat: { ...this.material, color: [...this.material.color] as RGB }, part: this.partIndex });
    return this;
  }
  pop(): this {
    const s = this.stack.pop();
    if (!s) throw new Error('MeshBuilder.pop: stack underflow');
    this.matrix = s.m; this.material = s.mat; this.partIndex = s.part;
    this.updateNormalMatrix();
    return this;
  }
  /** Run `fn` with saved/restored transform+material+part. */
  scope(fn: (b: this) => void): this { this.push(); try { fn(this); } finally { this.pop(); } return this; }

  /** Post-multiply the current matrix (the new transform applies to geometry first). */
  transform(m: M4): this { mMul(this.matrix, this.matrix, m); this.updateNormalMatrix(); return this; }
  translate(x: number, y: number, z: number): this { return this.transform(mTranslation(this.tmp, x, y, z)); }
  rotate(axis: ArrayLike<number>, angle: number): this { return this.transform(mRotation(this.tmp, axis, angle)); }
  rotateX(a: number) { return this.rotate([1, 0, 0], a); }
  rotateY(a: number) { return this.rotate([0, 1, 0], a); }
  rotateZ(a: number) { return this.rotate([0, 0, 1], a); }
  scale(x: number, y = x, z = x): this { return this.transform(mScaling(this.tmp, x, y, z)); }
  /** Orient local axes: local X→right, Y→up, Z→fwd (columns), origin → o. */
  basis(o: ArrayLike<number>, right: ArrayLike<number>, up: ArrayLike<number>, fwd: ArrayLike<number>): this {
    const m = mIdentity(this.tmp);
    m[0] = right[0]; m[1] = right[1]; m[2] = right[2];
    m[4] = up[0]; m[5] = up[1]; m[6] = up[2];
    m[8] = fwd[0]; m[9] = fwd[1]; m[10] = fwd[2];
    m[12] = o[0]; m[13] = o[1]; m[14] = o[2];
    return this.transform(m);
  }
  getMatrix(): M4 { return mCopy(new Float64Array(16), this.matrix); }

  private updateNormalMatrix() {
    const { det } = mNormalMatrix(this.matrix, this.normalM);
    this.flip = det < 0;
  }

  // ---------------------------------------------------------------- geometry
  /** Add a vertex (local coordinates, transformed by the current matrix). Returns its index. */
  vertex(x: number, y: number, z: number, nx = 0, ny = 1, nz = 0, u = 0, v = 0): number {
    const m = this.matrix, n = this.normalM;
    this.pos.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
    let ox = n[0] * nx + n[1] * ny + n[2] * nz, oy = n[3] * nx + n[4] * ny + n[5] * nz, oz = n[6] * nx + n[7] * ny + n[8] * nz;
    const l = Math.hypot(ox, oy, oz);
    if (l > 1e-20) { ox /= l; oy /= l; oz /= l; } else { ox = 0; oy = 1; oz = 0; }
    this.nrm.push(ox, oy, oz);
    this.uv.push(u, v);
    const c = this.material.color;
    this.col.push(c[0], c[1], c[2]);
    const mt = this.material;
    this.mat.push(mt.roughness, mt.metallic, mt.emissive, mt.livery);
    this.part.push(this.partIndex);
    return this.pos.length / 3 - 1;
  }

  /** Add a triangle (counter-clockwise = front, in LOCAL space; mirrored transforms are auto-corrected). */
  tri(a: number, b: number, c: number): this {
    if (this.flip) { const t = b; b = c; c = t; }
    const p = this.pos;
    const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2];
    const ux = p[b * 3] - ax, uy = p[b * 3 + 1] - ay, uz = p[b * 3 + 2] - az;
    const vx = p[c * 3] - ax, vy = p[c * 3 + 1] - ay, vz = p[c * 3 + 2] - az;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz <= this.degenerateEps * this.degenerateEps) return this;
    this.idx.push(a, b, c);
    return this;
  }
  /** Quad a-b-c-d (CCW). Split along the shorter diagonal for nicer shading. */
  quad(a: number, b: number, c: number, d: number): this {
    const p = this.pos;
    const d1 = (p[a * 3] - p[c * 3]) ** 2 + (p[a * 3 + 1] - p[c * 3 + 1]) ** 2 + (p[a * 3 + 2] - p[c * 3 + 2]) ** 2;
    const d2 = (p[b * 3] - p[d * 3]) ** 2 + (p[b * 3 + 1] - p[d * 3 + 1]) ** 2 + (p[b * 3 + 2] - p[d * 3 + 2]) ** 2;
    if (d1 <= d2) { this.tri(a, b, c); this.tri(a, c, d); } else { this.tri(a, b, d); this.tri(b, c, d); }
    return this;
  }

  /**
   * Grid of vertices from a parametric function; rows × cols quads.
   * `f(i, j)` returns [x,y,z, u,v] in local space; normals are computed afterwards (smoothAngle).
   * wrapCols: last column connects to the first (closed ring) — a seam column is still emitted for UVs.
   */
  grid(rows: number, cols: number, f: (i: number, j: number) => [number, number, number, number, number]): number[][] {
    const ids: number[][] = [];
    for (let i = 0; i <= rows; i++) {
      const row: number[] = [];
      for (let j = 0; j <= cols; j++) {
        const r = f(i, j);
        row.push(this.vertex(r[0], r[1], r[2], 0, 1, 0, r[3], r[4]));
      }
      ids.push(row);
    }
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) this.quad(ids[i][j], ids[i][j + 1], ids[i + 1][j + 1], ids[i + 1][j]);
    return ids;
  }

  /** Register a chunk (triangles from triStart to now). Closed chunks are re-oriented to positive volume. */
  markChunk(name: string, triStart: number, closed: boolean, orient = closed): Chunk {
    const c: Chunk = { name, triStart, triEnd: this.triangleCount, closed };
    if (orient && closed) this.orientOutward(triStart, c.triEnd);
    this.chunks.push(c);
    return c;
  }

  /** Signed volume of triangles [t0,t1) (positive = outward winding for a closed solid). */
  signedVolume(t0 = 0, t1 = this.triangleCount): number {
    const p = this.pos, ix = this.idx;
    let v = 0;
    for (let t = t0; t < t1; t++) {
      const a = ix[t * 3] * 3, b = ix[t * 3 + 1] * 3, c = ix[t * 3 + 2] * 3;
      v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    }
    return v / 6;
  }

  /** Flip winding (and the normals of the involved vertices) if the closed range has negative volume. */
  orientOutward(t0 = 0, t1 = this.triangleCount) {
    if (this.signedVolume(t0, t1) >= 0) return false;
    this.flipRange(t0, t1);
    return true;
  }

  /** Reverse winding of triangles [t0,t1) and negate the normals of their vertices. */
  flipRange(t0 = 0, t1 = this.triangleCount) {
    const ix = this.idx, seen = new Set<number>();
    for (let t = t0; t < t1; t++) {
      const b = ix[t * 3 + 1]; ix[t * 3 + 1] = ix[t * 3 + 2]; ix[t * 3 + 2] = b;
      for (let k = 0; k < 3; k++) {
        const v = ix[t * 3 + k];
        if (seen.has(v)) continue;
        seen.add(v);
        this.nrm[v * 3] *= -1; this.nrm[v * 3 + 1] *= -1; this.nrm[v * 3 + 2] *= -1;
      }
    }
  }

  /** Append another builder's geometry, transformed by this builder's current matrix (parts/materials kept). */
  merge(o: MeshBuilder, opts: { part?: number; partMap?: (p: number) => number } = {}): this {
    const base = this.vertexCount, triBase = this.triangleCount;
    const m = this.matrix, n = this.normalM;
    for (let i = 0; i < o.vertexCount; i++) {
      const x = o.pos[i * 3], y = o.pos[i * 3 + 1], z = o.pos[i * 3 + 2];
      this.pos.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
      const nx = o.nrm[i * 3], ny = o.nrm[i * 3 + 1], nz = o.nrm[i * 3 + 2];
      let ox = n[0] * nx + n[1] * ny + n[2] * nz, oy = n[3] * nx + n[4] * ny + n[5] * nz, oz = n[6] * nx + n[7] * ny + n[8] * nz;
      const l = Math.hypot(ox, oy, oz) || 1; ox /= l; oy /= l; oz /= l;
      this.nrm.push(ox, oy, oz);
      this.uv.push(o.uv[i * 2], o.uv[i * 2 + 1]);
      this.col.push(o.col[i * 3], o.col[i * 3 + 1], o.col[i * 3 + 2]);
      this.mat.push(o.mat[i * 4], o.mat[i * 4 + 1], o.mat[i * 4 + 2], o.mat[i * 4 + 3]);
      const p = o.part[i];
      this.part.push(opts.part ?? (opts.partMap ? opts.partMap(p) : p));
    }
    for (let t = 0; t < o.triangleCount; t++) {
      const a = o.idx[t * 3] + base, b = o.idx[t * 3 + 1] + base, c = o.idx[t * 3 + 2] + base;
      if (this.flip) this.idx.push(a, c, b); else this.idx.push(a, b, c);
    }
    for (const c of o.chunks) this.chunks.push({ name: c.name, triStart: c.triStart + triBase, triEnd: c.triEnd + triBase, closed: c.closed });
    return this;
  }

  /**
   * Append a copy mirrored across X = 0 (x → −x, winding fixed). Range: vertices ≥ fromVertex / triangles ≥ fromTri
   * (both default to everything). partMap renames part ids of the copy (e.g. right aileron → left aileron).
   */
  mirrorX(opts: { fromVertex?: number; fromTri?: number; partMap?: Record<number, number> | ((p: number) => number); suffix?: string } = {}): this {
    const v0 = opts.fromVertex ?? 0, t0 = opts.fromTri ?? 0;
    const vEnd = this.vertexCount, tEnd = this.triangleCount;
    const map = opts.partMap;
    const pm = (p: number) => (typeof map === 'function' ? map(p) : map && map[p] !== undefined ? map[p] : p);
    const base = vEnd - v0;
    for (let i = v0; i < vEnd; i++) {
      this.pos.push(-this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
      this.nrm.push(-this.nrm[i * 3], this.nrm[i * 3 + 1], this.nrm[i * 3 + 2]);
      this.uv.push(this.uv[i * 2], this.uv[i * 2 + 1]);
      this.col.push(this.col[i * 3], this.col[i * 3 + 1], this.col[i * 3 + 2]);
      this.mat.push(this.mat[i * 4], this.mat[i * 4 + 1], this.mat[i * 4 + 2], this.mat[i * 4 + 3]);
      this.part.push(pm(this.part[i]));
    }
    const triBase = tEnd;
    for (let t = t0; t < tEnd; t++) {
      const a = this.idx[t * 3], b = this.idx[t * 3 + 1], c = this.idx[t * 3 + 2];
      if (a < v0 || b < v0 || c < v0) throw new Error('mirrorX: triangle references vertex outside the mirrored range');
      this.idx.push(a + base, c + base, b + base);
    }
    const nChunks = this.chunks.length;
    for (let i = 0; i < nChunks; i++) {
      const c = this.chunks[i];
      if (c.triStart >= t0 && c.triEnd <= tEnd) this.chunks.push({ name: c.name + (opts.suffix ?? '.mirror'), triStart: c.triStart - t0 + triBase, triEnd: c.triEnd - t0 + triBase, closed: c.closed });
    }
    return this;
  }

  // ---------------------------------------------------------------- normals
  /**
   * Smooth normals by crease angle over triangles [fromTri, end). Positions are welded (10 µm, same part) so
   * UV seams and duplicated seam vertices shade smoothly; corners whose faces differ by more than `angleDeg`
   * get split vertices (hard edge). Vertices referenced by the range must not be shared with earlier triangles.
   * weldAcrossParts: also smooth across vertices of different parts (seamless breakable pieces).
   */
  computeNormals(angleDeg = 40, fromTri = 0, weldAcrossParts = false): this {
    const p = this.pos, ix = this.idx;
    const t0 = fromTri, t1 = this.triangleCount;
    const nt = t1 - t0;
    if (nt <= 0) return this;
    const cosA = Math.cos((angleDeg * Math.PI) / 180);
    const fu = new Float64Array(nt * 3); // unit face normals
    // corner angles: normals are ANGLE-weighted, so the split diagonal of a quad does not bias the vertex normal
    // (area weighting gives the two diagonal-end vertices twice the weight of the others → zig-zag faceting on
    // long, curved lofts)
    const ang = new Float64Array(nt * 3);
    const angleAt = (o: number, q: number, r: number) => {
      const ax = p[q] - p[o], ay = p[q + 1] - p[o + 1], az = p[q + 2] - p[o + 2];
      const bx = p[r] - p[o], by = p[r + 1] - p[o + 1], bz = p[r + 2] - p[o + 2];
      const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz);
      if (la < 1e-15 || lb < 1e-15) return 0;
      return Math.acos(Math.min(1, Math.max(-1, (ax * bx + ay * by + az * bz) / (la * lb))));
    };
    for (let t = 0; t < nt; t++) {
      const a = ix[(t0 + t) * 3] * 3, b = ix[(t0 + t) * 3 + 1] * 3, c = ix[(t0 + t) * 3 + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      const l = Math.hypot(x, y, z) || 1;
      fu[t * 3] = x / l; fu[t * 3 + 1] = y / l; fu[t * 3 + 2] = z / l;
      ang[t * 3] = angleAt(a, b, c); ang[t * 3 + 1] = angleAt(b, c, a); ang[t * 3 + 2] = angleAt(c, a, b);
    }
    // weld groups
    const groupOf = new Map<number, number>();
    const keyMap = new Map<string, number>();
    const groups: number[][] = []; // corner ids (t*3+k)
    for (let t = 0; t < nt; t++) {
      for (let k = 0; k < 3; k++) {
        const v = ix[(t0 + t) * 3 + k];
        let g = groupOf.get(v);
        if (g === undefined) {
          const key = `${Math.round(p[v * 3] * WELD)},${Math.round(p[v * 3 + 1] * WELD)},${Math.round(p[v * 3 + 2] * WELD)},${weldAcrossParts ? 0 : this.part[v]}`;
          g = keyMap.get(key);
          if (g === undefined) { g = groups.length; groups.push([]); keyMap.set(key, g); }
          groupOf.set(v, g);
        }
        groups[g].push(t * 3 + k);
      }
    }
    // corner normals
    const cn = new Float64Array(nt * 9);
    for (const corners of groups) {
      for (const c of corners) {
        const t = (c / 3) | 0;
        let sx = 0, sy = 0, sz = 0;
        for (const c2 of corners) {
          const t2 = (c2 / 3) | 0;
          if (fu[t * 3] * fu[t2 * 3] + fu[t * 3 + 1] * fu[t2 * 3 + 1] + fu[t * 3 + 2] * fu[t2 * 3 + 2] >= cosA) {
            const w = ang[c2];
            sx += fu[t2 * 3] * w; sy += fu[t2 * 3 + 1] * w; sz += fu[t2 * 3 + 2] * w;
          }
        }
        const l = Math.hypot(sx, sy, sz);
        if (l > 1e-30) { cn[c * 3] = sx / l; cn[c * 3 + 1] = sy / l; cn[c * 3 + 2] = sz / l; }
        else { cn[c * 3] = fu[t * 3]; cn[c * 3 + 1] = fu[t * 3 + 1]; cn[c * 3 + 2] = fu[t * 3 + 2]; }
      }
    }
    // assign, splitting vertices that need several normals
    const assigned = new Map<number, number[]>(); // original vertex -> list of [vertexId] variants
    for (let t = 0; t < nt; t++) {
      for (let k = 0; k < 3; k++) {
        const c = t * 3 + k;
        const v = ix[(t0 + t) * 3 + k];
        const nx = cn[c * 3], ny = cn[c * 3 + 1], nz = cn[c * 3 + 2];
        let vars = assigned.get(v);
        if (!vars) {
          vars = [v];
          assigned.set(v, vars);
          this.nrm[v * 3] = nx; this.nrm[v * 3 + 1] = ny; this.nrm[v * 3 + 2] = nz;
          continue;
        }
        let found = -1;
        for (const w of vars) {
          if (this.nrm[w * 3] * nx + this.nrm[w * 3 + 1] * ny + this.nrm[w * 3 + 2] * nz > 0.99999) { found = w; break; }
        }
        if (found < 0) { found = this.cloneVertex(v); this.nrm[found * 3] = nx; this.nrm[found * 3 + 1] = ny; this.nrm[found * 3 + 2] = nz; vars.push(found); }
        ix[(t0 + t) * 3 + k] = found;
      }
    }
    return this;
  }

  /** Give every triangle in the range its own vertices with the face normal. */
  flatShade(fromTri = 0): this {
    const ix = this.idx, p = this.pos;
    for (let t = fromTri; t < this.triangleCount; t++) {
      const ids = [ix[t * 3], ix[t * 3 + 1], ix[t * 3 + 2]];
      const a = ids[0] * 3, b = ids[1] * 3, c = ids[2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
      for (let k = 0; k < 3; k++) {
        const nv = this.cloneVertex(ids[k]);
        this.nrm[nv * 3] = x; this.nrm[nv * 3 + 1] = y; this.nrm[nv * 3 + 2] = z;
        ix[t * 3 + k] = nv;
      }
    }
    return this;
  }

  private cloneVertex(v: number): number {
    this.pos.push(this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2]);
    this.nrm.push(this.nrm[v * 3], this.nrm[v * 3 + 1], this.nrm[v * 3 + 2]);
    this.uv.push(this.uv[v * 2], this.uv[v * 2 + 1]);
    this.col.push(this.col[v * 3], this.col[v * 3 + 1], this.col[v * 3 + 2]);
    this.mat.push(this.mat[v * 4], this.mat[v * 4 + 1], this.mat[v * 4 + 2], this.mat[v * 4 + 3]);
    this.part.push(this.part[v]);
    return this.pos.length / 3 - 1;
  }

  // ---------------------------------------------------------------- output
  bounds(filter?: (vertex: number) => boolean): Bounds {
    const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
    const used = new Uint8Array(this.vertexCount);
    for (const i of this.idx) used[i] = 1;
    for (let i = 0; i < this.vertexCount; i++) {
      if (!used[i] || (filter && !filter(i))) continue;
      for (let k = 0; k < 3; k++) {
        const x = this.pos[i * 3 + k];
        if (x < min[k]) min[k] = x;
        if (x > max[k]) max[k] = x;
      }
    }
    return { min, max };
  }

  /** Remove vertices no triangle references (compacts arrays). */
  compact(): this {
    const n = this.vertexCount, remap = new Int32Array(n).fill(-1);
    let k = 0;
    for (const i of this.idx) if (remap[i] < 0) remap[i] = 0;
    for (let i = 0; i < n; i++) if (remap[i] === 0) remap[i] = k++;
    const take = <T extends number[]>(a: T, s: number) => {
      const o: number[] = [];
      for (let i = 0; i < n; i++) if (remap[i] >= 0) for (let j = 0; j < s; j++) o.push(a[i * s + j]);
      return o;
    };
    this.pos = take(this.pos, 3); this.nrm = take(this.nrm, 3); this.uv = take(this.uv, 2);
    this.col = take(this.col, 3); this.mat = take(this.mat, 4); this.part = take(this.part, 1);
    this.idx = this.idx.map((i) => remap[i]);
    return this;
  }

  build(): MeshData {
    this.compact();
    const n = this.vertexCount;
    const v = new Float32Array(n * VERTEX_FLOATS);
    for (let i = 0; i < n; i++) {
      const o = i * VERTEX_FLOATS;
      v[o] = this.pos[i * 3]; v[o + 1] = this.pos[i * 3 + 1]; v[o + 2] = this.pos[i * 3 + 2];
      v[o + 3] = this.nrm[i * 3]; v[o + 4] = this.nrm[i * 3 + 1]; v[o + 5] = this.nrm[i * 3 + 2];
      v[o + 6] = this.uv[i * 2]; v[o + 7] = this.uv[i * 2 + 1];
      v[o + 8] = this.col[i * 3]; v[o + 9] = this.col[i * 3 + 1]; v[o + 10] = this.col[i * 3 + 2];
      v[o + 11] = this.mat[i * 4]; v[o + 12] = this.mat[i * 4 + 1]; v[o + 13] = this.mat[i * 4 + 2]; v[o + 14] = this.mat[i * 4 + 3];
      v[o + 15] = this.part[i];
    }
    return { vertices: v, indices: new Uint32Array(this.idx), vertexCount: n, triangleCount: this.triangleCount, bounds: this.bounds() };
  }
}
