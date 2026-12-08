// Procedural tree mesh generators (pure; no GL). Model space: +Y up, base at y = 0, units = metres at scale 1.
//
// Vertex layout (12 floats): pos(3) normal(3) uv(2) aux(4)
//   aux.x = baked ambient occlusion 0..1 (dark inside / below, bright at crown tips)
//   aux.y = part id: 0 bark (uv = around, along), 1..11 alpha-tested foliage card using atlas tile (id - 1)
//           (uv = position inside the tile), 12 solid dark crown core (no alpha test)
//           LOD2 impostor mesh: 0 = vertical billboard corner, 1 = horizontal top-view disc corner
//   aux.z = wind sway weight (height / total height, 0..1)
//   aux.w = total model height (m)
// Foliage normals are blended towards a spherical "ball" normal for soft deferred lighting.
//
// LOD0 = trunk + branches + hundreds of leaf / needle cards, LOD1 = reduced card set, LOD2 = impostor billboards
// (analytic silhouette in the fragment shader, see shaders.ts).
import { CROWNS, crownWidth, SP, SPECIES, SPECIES_COUNT } from './species';
import { TILE_ID } from './atlas';

export const VERTEX_FLOATS = 12;
export const VERTEX_STRIDE = VERTEX_FLOATS * 4;
export const LOD_COUNT = 3;
/** Part ids. */
export const PART_BARK = 0;
export const PART_CORE = 12;
export const partOfTile = (tile: number) => 1 + tile;

export interface MeshData {
  vertices: Float32Array;
  indices: Uint16Array;
  triangles: number;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Builder {
  v: number[] = [];
  idx: number[] = [];
  constructor(readonly H: number) {}
  get count() { return this.v.length / VERTEX_FLOATS; }
  vert(px: number, py: number, pz: number, nx: number, ny: number, nz: number, u: number, vv: number, ao: number, part: number): number {
    const l = Math.hypot(nx, ny, nz) || 1;
    const hf = part >= 1 ? 0.6 + 0.4 * clamp01(py / this.H) : 1;
    this.v.push(px, py, pz, nx / l, ny / l, nz / l, u, vv, clamp01(ao * hf), part, clamp01(py / this.H), this.H);
    return this.count - 1;
  }
  /** Add a triangle, flipping the winding if its geometric normal opposes `expected`. */
  tri(a: number, b: number, c: number, ex: number, ey: number, ez: number) {
    const v = this.v, A = a * VERTEX_FLOATS, B = b * VERTEX_FLOATS, C = c * VERTEX_FLOATS;
    const e1x = v[B] - v[A], e1y = v[B + 1] - v[A + 1], e1z = v[B + 2] - v[A + 2];
    const e2x = v[C] - v[A], e2y = v[C + 1] - v[A + 1], e2z = v[C + 2] - v[A + 2];
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    if (nx * ex + ny * ey + nz * ez >= 0) this.idx.push(a, b, c); else this.idx.push(a, c, b);
  }
  build(): MeshData {
    return { vertices: new Float32Array(this.v), indices: new Uint16Array(this.idx), triangles: this.idx.length / 3 };
  }
}

/** Tapered cylinder (open ends) with radial normals; part = bark. */
function cylinder(b: Builder, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r0: number, r1: number, segs: number) {
  let ax = x1 - x0, ay = y1 - y0, az = z1 - z0;
  const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
  let px = ay, py = -ax, pz = 0;
  if (Math.abs(ay) > 0.9) { px = 0; py = az; pz = -ay; }
  const pl = Math.hypot(px, py, pz) || 1; px /= pl; py /= pl; pz /= pl;
  const qx = ay * pz - az * py, qy = az * px - ax * pz, qz = ax * py - ay * px;
  const base: number[] = [], top: number[] = [];
  const len = al;
  const vb = y0 * 0.5 + (x0 + z0) * 0.3;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    const nx = px * c + qx * s, ny = py * c + qy * s, nz = pz * c + qz * s;
    // uv: u around (0..1), v = metres along the axis (the bark shader tiles it)
    base.push(b.vert(x0 + nx * r0, y0 + ny * r0, z0 + nz * r0, nx, ny, nz, i / segs, vb, 0.55 + 0.35 * clamp01(y0 / b.H * 4), 0));
    top.push(b.vert(x1 + nx * r1, y1 + ny * r1, z1 + nz * r1, nx, ny, nz, i / segs, vb + len * 0.5, 0.55 + 0.35 * clamp01(y1 / b.H * 4), 0));
  }
  for (let i = 0; i < segs; i++) {
    const a = (i + 0.5) / segs * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    const ex = px * c + qx * s, ey = py * c + qy * s, ez = pz * c + qz * s;
    b.tri(base[i], base[i + 1], top[i], ex, ey, ez);
    b.tri(base[i + 1], top[i + 1], top[i], ex, ey, ez);
  }
}

/** Crown used for the soft ball normals / ambient occlusion of the cards (ellipsoid when `ry` is given). */
interface Crown { cy: number; rc: number; ry?: number; mix?: number }

/**
 * Alpha-tested leaf / needle card. O = middle of the base edge, W = full width vector, L = full length vector,
 * sag = displacement of the tip (quadratic droop). `rows` = subdivisions along the length.
 */
function card(b: Builder, o: readonly [number, number, number], w: readonly [number, number, number], l: readonly [number, number, number], sag: readonly [number, number, number], tile: number, crown: Crown, rows: number, lift?: readonly [number, number, number]) {
  const part = partOfTile(tile);
  const ids: number[][] = [];
  const nrm: number[] = [];
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const t3 = t * t * t;
    const cx = o[0] + l[0] * t + sag[0] * t * t + (lift ? lift[0] * t3 : 0), cy = o[1] + l[1] * t + sag[1] * t * t + (lift ? lift[1] * t3 : 0), cz = o[2] + l[2] * t + sag[2] * t * t + (lift ? lift[2] * t3 : 0);
    // geometric normal from W x dL/dt
    const dx = l[0] + 2 * sag[0] * t + (lift ? 3 * lift[0] * t * t : 0), dy = l[1] + 2 * sag[1] * t + (lift ? 3 * lift[1] * t * t : 0), dz = l[2] + 2 * sag[2] * t + (lift ? 3 * lift[2] * t * t : 0);
    let gx = w[1] * dz - w[2] * dy, gy = w[2] * dx - w[0] * dz, gz = w[0] * dy - w[1] * dx;
    const gl = Math.hypot(gx, gy, gz) || 1; gx /= gl; gy /= gl; gz /= gl;
    if (i === 0) nrm.push(gx, gy, gz);
    const row: number[] = [];
    for (let s = 0; s < 2; s++) {
      const k = s === 0 ? -0.5 : 0.5;
      const px = cx + w[0] * k, py = cy + w[1] * k, pz = cz + w[2] * k;
      let bx = px, by = py - crown.cy, bz = pz;
      if (crown.ry) { bx = px / (crown.rc * crown.rc); by = (py - crown.cy) / (crown.ry * crown.ry); bz = pz / (crown.rc * crown.rc); }
      const bl = Math.hypot(bx, by, bz) || 1; bx /= bl; by /= bl; bz /= bl;
      const sgn = gx * bx + gy * by + gz * bz >= 0 ? 1 : -1;
      const bm = crown.mix ?? 0.78;
      const nx = bx * bm + gx * sgn * (1 - bm), ny = by * bm + gy * sgn * (1 - bm), nz = bz * bm + gz * sgn * (1 - bm);
      const rr = Math.hypot(px, pz) / crown.rc;
      const ao = 0.26 + 0.74 * clamp01(rr * 0.9 + 0.1 * t);
      row.push(b.vert(px, py, pz, nx, ny, nz, s, t, ao, part));
    }
    ids.push(row);
  }
  for (let i = 0; i < rows; i++) {
    const a = ids[i][0], bb = ids[i][1], c = ids[i + 1][0], d = ids[i + 1][1];
    b.tri(a, bb, c, nrm[0], nrm[1], nrm[2]);
    b.tri(bb, d, c, nrm[0], nrm[1], nrm[2]);
  }
}

/** Lumpy ellipsoid ("leaf mass") used as dark crown core (part 9). */
function blob(b: Builder, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, segs: number, rings: number, seed: number, crownCy: number) {
  const rows: number[][] = [];
  const lump = (i: number, j: number) => 1 + 0.14 * Math.sin(seed * 12.9898 + i * 78.233 + j * 37.719 + Math.sin(j * 4.1 + seed) * 2.0);
  for (let i = 0; i <= rings; i++) {
    const phi = (i / rings) * Math.PI;
    const sp = Math.sin(phi), cp = Math.cos(phi);
    const row: number[] = [];
    const nCol = i === 0 || i === rings ? 1 : segs;
    for (let j = 0; j < nCol; j++) {
      const th = (j / segs) * Math.PI * 2 + seed;
      const l = i === 0 || i === rings ? 1 : lump(i, j);
      const dx = sp * Math.cos(th), dy = cp, dz = sp * Math.sin(th);
      const px = cx + dx * rx * l, py = cy + dy * ry * l, pz = cz + dz * rz * l;
      const ex = dx / rx, ey = dy / ry, ez = dz / rz;
      const el = Math.hypot(ex, ey, ez) || 1;
      const bx = px, by = py - crownCy, bz = pz; const bl = Math.hypot(bx, by, bz) || 1;
      const nx = (ex / el) * 0.5 + (bx / bl) * 0.5, ny = (ey / el) * 0.5 + (by / bl) * 0.5, nz = (ez / el) * 0.5 + (bz / bl) * 0.5;
      const ao = 0.12 + 0.2 * clamp01(dy * 0.5 + 0.5);
      row.push(b.vert(px, py, pz, nx, ny, nz, j / segs, i / rings, ao, PART_CORE));
    }
    rows.push(row);
  }
  const at = (i: number, j: number) => { const r = rows[i]; return r.length === 1 ? r[0] : r[((j % segs) + segs) % segs]; };
  const expect = (a: number, c: number, d: number) => {
    const v = b.v; let x = 0, y = 0, z = 0;
    for (const k of [a, c, d]) { x += v[k * VERTEX_FLOATS + 3]; y += v[k * VERTEX_FLOATS + 4]; z += v[k * VERTEX_FLOATS + 5]; }
    return [x, y, z] as const;
  };
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const a = at(i, j), c = at(i, j + 1), d = at(i + 1, j), e = at(i + 1, j + 1);
      if (i === 0) { const [x, y, z] = expect(a, d, e); b.tri(a, d, e, x, y, z); }
      else if (i === rings - 1) { const [x, y, z] = expect(a, c, d); b.tri(a, c, d, x, y, z); }
      else {
        const [x, y, z] = expect(a, c, d); b.tri(a, c, d, x, y, z);
        const [x2, y2, z2] = expect(c, d, e); b.tri(c, e, d, x2, y2, z2);
      }
    }
  }
}

/** Solid dark cone / ovoid inside a conifer crown (hides the sky between the cards). */
function crownCore(b: Builder, y0: number, y1: number, radius: (t: number) => number, segs: number, rings: number, crownCy: number) {
  const rowsIds: number[][] = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, y = lerp(y0, y1, t), r = Math.max(0.02, radius(t));
    const ids: number[] = [];
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * Math.PI * 2 + i * 0.4;
      const c = Math.cos(a), s = Math.sin(a);
      const slope = 0.35;
      const nx = c, ny = slope, nz = s;
      ids.push(b.vert(c * r, y, s * r, nx, ny, nz, j / segs, t, 0.14 + 0.16 * t, PART_CORE));
    }
    rowsIds.push(ids);
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const j2 = (j + 1) % segs;
      const am = ((j + 0.5) / segs) * Math.PI * 2 + i * 0.4;
      const ex = Math.cos(am), ez = Math.sin(am);
      b.tri(rowsIds[i][j], rowsIds[i][j2], rowsIds[i + 1][j], ex, 0.3, ez);
      b.tri(rowsIds[i][j2], rowsIds[i + 1][j2], rowsIds[i + 1][j], ex, 0.3, ez);
    }
  }
  const cap = b.vert(0, y1, 0, 0, 1, 0, 0.5, 1, 0.3, PART_CORE);
  for (let j = 0; j < segs; j++) b.tri(rowsIds[rings][j], rowsIds[rings][(j + 1) % segs], cap, 0, 1, 0);
  void crownCy;
}

// ---------------------------------------------------------------------------------------------- conifers

interface ConSpec {
  H: number; R: number;
  tile: number;
  crownStart: number;
  whorls: number;
  perWhorl: [number, number];
  profile: (t: number) => number;
  /** drop of the branch tip per metre of length at the crown bottom / top (negative = upswept). */
  droop: [number, number];
  cardWidth: number;
  cardMin: number;
  cardMul: number;
  hanging: number;
  rows: number;
  branchSegs: number;
  /** branches get a cylinder only below this crown parameter t (upper ones are hidden by the cards). */
  branchUntil: number;
  trunkSegs: number;
  trunkR: number;
  coreSegs: number;
  coreR: number;
  topCards: number;
  seed: number;
}

function conifer(s: ConSpec): MeshData {
  const b = new Builder(s.H);
  const rnd = mulberry32(s.seed);
  const span = s.H * 0.97 - s.crownStart;
  const crown: Crown = { cy: s.crownStart + span * 0.4, rc: s.R };
  if (s.trunkSegs > 0) {
    const mid = s.H * 0.45;
    cylinder(b, 0, 0, 0, 0, 1.2, 0, s.trunkR * 1.25, s.trunkR, s.trunkSegs);
    cylinder(b, 0, 1.2, 0, 0, mid, 0, s.trunkR, s.trunkR * 0.55, s.trunkSegs);
    cylinder(b, 0, mid, 0, 0, s.H * 0.95, 0, s.trunkR * 0.55, 0.035, Math.max(3, s.trunkSegs - 2));
  }
  if (s.coreSegs > 0) {
    crownCore(b, s.crownStart + span * 0.04, s.H * 0.93, (t) => s.R * s.coreR * s.profile(t * 0.95 + 0.02) * (1 - 0.15 * t), s.coreSegs, 3, crown.cy);
  }
  for (let k = 0; k < s.whorls; k++) {
    const t = (k + 0.5) / s.whorls;
    const y = s.crownStart + span * t;
    const Rt = s.R * s.profile(t);
    const n = Math.max(2, Math.round(lerp(s.perWhorl[0], s.perWhorl[1], t) + (rnd() - 0.5)));
    const a0 = k * 2.399 + rnd() * 0.6;
    for (let j = 0; j < n; j++) {
      const a = a0 + (j / n) * Math.PI * 2 + (rnd() - 0.5) * (1.1 / n);
      const Lb = Rt * (0.85 + 0.3 * rnd());
      if (Lb < 0.22) continue;
      const drp = lerp(s.droop[0], s.droop[1], t) + (rnd() - 0.5) * 0.1;
      const ca = Math.cos(a), sa = Math.sin(a);
      const ex = ca * Lb, ey = -drp * Lb, ez = sa * Lb; // branch vector (relative to the stem at height y)
      if (s.branchSegs > 0 && t < s.branchUntil) {
        cylinder(b, 0, y, 0, ex * 0.82, y + ey * 0.82, ez * 0.82, 0.05 + 0.035 * (Rt / s.R), 0.012, s.branchSegs);
      }
      const cw = Math.max(s.cardMin, s.cardWidth * Lb) * s.cardMul;
      // main spray along the branch: drooping towards its tip
      card(b, [ex * 0.1, y + ey * 0.1, ez * 0.1], [-sa * cw, 0, ca * cw], [ex * 0.98, ey * 0.98 + 0.05 * Lb, ez * 0.98],
        [0, -(0.34 + Math.max(0, drp) * 0.5) * Lb, 0], s.tile, crown, s.rows, [0, (0.2 + Math.max(0, drp) * 0.4) * Lb, 0]);
      // hanging branchlets (spruce / larch): vertical cards below the branch
      for (let h = 0; h < s.hanging; h++) {
        const f = s.hanging === 1 ? 0.62 : 0.4 + 0.4 * h;
        const hl = 0.5 * Lb + 0.45, hw = (0.55 * Lb + 0.5) * s.cardMul;
        card(b, [ex * f, y + ey * f - 0.04, ez * f], [ca * hw, 0, sa * hw], [ca * 0.12 * Lb, -hl, sa * 0.12 * Lb],
          [ca * 0.08 * Lb, -0.1 * hl, sa * 0.08 * Lb], s.tile, crown, s.rows);
      }
    }
  }
  for (let k = 0; k < s.topCards; k++) {
    const ph = (k / s.topCards) * Math.PI;
    const wv = s.R * 0.5 * s.cardMul;
    card(b, [0, s.H * 0.8, 0], [Math.cos(ph) * wv, 0, Math.sin(ph) * wv], [0, s.H * 0.2, 0], [0.12, -0.05, 0.05], s.tile, crown, 1);
  }
  // lowest sprays rest on the ground instead of sinking into it
  for (let i = 0; i < b.count; i++) if (b.v[i * VERTEX_FLOATS + 1] < 0) b.v[i * VERTEX_FLOATS + 1] = 0;
  return b.build();
}

type ConLod = { whorls: number; perWhorl: [number, number]; hanging: number; rows: number; branchSegs: number; trunkSegs: number; coreSegs: number; cardMul: number; topCards: number };

const CONIFER_LOD: Record<number, ConLod[]> = {
  [SP.SPRUCE]: [
    { whorls: 24, perWhorl: [8, 3], hanging: 1, rows: 2, branchSegs: 3, trunkSegs: 8, coreSegs: 7, cardMul: 1, topCards: 3 },
    { whorls: 11, perWhorl: [5, 3], hanging: 0, rows: 1, branchSegs: 0, trunkSegs: 4, coreSegs: 5, cardMul: 1.5, topCards: 2 },
  ],
  [SP.FIR]: [
    { whorls: 19, perWhorl: [8, 3], hanging: 0, rows: 2, branchSegs: 3, trunkSegs: 8, coreSegs: 7, cardMul: 1, topCards: 3 },
    { whorls: 9, perWhorl: [5, 3], hanging: 0, rows: 1, branchSegs: 0, trunkSegs: 4, coreSegs: 5, cardMul: 1.45, topCards: 2 },
  ],
  [SP.LARCH]: [
    { whorls: 14, perWhorl: [5, 3], hanging: 2, rows: 2, branchSegs: 4, trunkSegs: 7, coreSegs: 0, cardMul: 1, topCards: 3 },
    { whorls: 7, perWhorl: [4, 3], hanging: 1, rows: 1, branchSegs: 0, trunkSegs: 4, coreSegs: 0, cardMul: 1.45, topCards: 2 },
  ],
  [SP.ARVE]: [
    { whorls: 16, perWhorl: [8, 4], hanging: 0, rows: 2, branchSegs: 4, trunkSegs: 8, coreSegs: 8, cardMul: 1, topCards: 3 },
    { whorls: 8, perWhorl: [5, 3], hanging: 0, rows: 1, branchSegs: 0, trunkSegs: 4, coreSegs: 6, cardMul: 1.4, topCards: 2 },
  ],
};

/** Crown start (m) per conifer: branches reach down close to the ground (free standing trees). */
export const CONIFER_CROWN_START: Record<number, number> = { [SP.SPRUCE]: 1.0, [SP.FIR]: 1.2, [SP.LARCH]: 3.8, [SP.ARVE]: 1.3 };
/** Fraction of the height where the conifer crown ends (the leader tip above is thin). */
export const CONIFER_CROWN_TOP = 0.97;

function coniferMesh(species: number, lod: number): MeshData {
  const sp = SPECIES[species];
  const l = CONIFER_LOD[species][lod];
  const base = {
    H: sp.height, R: sp.crownRadius,
    whorls: l.whorls, perWhorl: l.perWhorl, hanging: l.hanging, rows: l.rows, branchSegs: l.branchSegs, branchUntil: 0.62,
    trunkSegs: l.trunkSegs, coreSegs: l.coreSegs, cardMul: l.cardMul, topCards: l.topCards, seed: 101 + species * 31 + lod,
  };
  switch (species) {
    case SP.SPRUCE:
      return conifer({ ...base, tile: TILE_ID.SPRUCE, crownStart: CONIFER_CROWN_START[SP.SPRUCE], profile: (t) => 0.03 + 0.97 * Math.pow(1 - t, 0.85), droop: [0.28, -0.04], cardWidth: 0.85, cardMin: 1.2, trunkR: 0.3, coreR: 0.5 });
    case SP.FIR:
      return conifer({ ...base, tile: TILE_ID.FIR, crownStart: CONIFER_CROWN_START[SP.FIR], profile: (t) => 0.05 + 0.95 * Math.pow(1 - t, 0.62), droop: [0.05, -0.2], cardWidth: 0.9, cardMin: 1.3, trunkR: 0.34, coreR: 0.55 });
    case SP.LARCH:
      return conifer({ ...base, tile: TILE_ID.LARCH, crownStart: CONIFER_CROWN_START[SP.LARCH], profile: (t) => 0.04 + 0.9 * (1 - t), droop: [0.4, 0.0], cardWidth: 0.95, cardMin: 1.1, trunkR: 0.26, coreR: 0.0 });
    default:
      return conifer({
        ...base, tile: TILE_ID.ARVE, crownStart: CONIFER_CROWN_START[SP.ARVE],
        profile: (t) => (t < 0.3 ? 0.62 + 0.38 * Math.sin((t / 0.3) * Math.PI / 2) : Math.pow(Math.cos(((t - 0.3) / 0.7) * Math.PI / 2), 0.85) * 0.98 + 0.02),
        droop: [-0.2, -0.38], cardWidth: 1.0, cardMin: 1.5, trunkR: 0.27, coreR: 0.62,
      });
  }
}

// ---------------------------------------------------------------------------------------------- broadleaf / scrub

type V3 = [number, number, number];

function cardAt(b: Builder, pos: V3, outward: V3, size: number, spin: number, tile: number, crown: Crown, rows: number, aspect = 1) {
  // L = outward (and slightly upward) direction, W perpendicular
  let lx = outward[0], ly = outward[1] + 0.3, lz = outward[2];
  const ll = Math.hypot(lx, ly, lz) || 1; lx /= ll; ly /= ll; lz /= ll;
  const vx = Math.cos(spin), vy = 0.35, vz = Math.sin(spin);
  let wx = ly * vz - lz * vy, wy = lz * vx - lx * vz, wz = lx * vy - ly * vx;
  let wl = Math.hypot(wx, wy, wz);
  if (wl < 1e-3) { wx = 1; wy = 0; wz = 0; wl = 1; }
  const ws = (size * aspect) / wl;
  card(b, [pos[0] - lx * size * 0.35, pos[1] - ly * size * 0.35, pos[2] - lz * size * 0.35], [wx * ws, wy * ws, wz * ws], [lx * size, ly * size, lz * size], [0, -0.14 * size, 0], tile, crown, rows);
}

/** Card at the cluster position `pos` with a random orientation (L = direction of the twig, W = across). */
function twigCard(b: Builder, pos: V3, dir: V3, size: number, aspect: number, tile: number, crown: Crown, rows: number, rnd: () => number) {
  let lx = dir[0], ly = dir[1], lz = dir[2];
  const ll = Math.hypot(lx, ly, lz) || 1; lx /= ll; ly /= ll; lz /= ll;
  // random vector for the width axis
  let rx = rnd() - 0.5, ry = rnd() - 0.5, rz = rnd() - 0.5;
  let wx = ly * rz - lz * ry, wy = lz * rx - lx * rz, wz = lx * ry - ly * rx;
  let wl = Math.hypot(wx, wy, wz);
  if (wl < 1e-3) { rx = 1; ry = 0; rz = 0; wx = ly * rz - lz * ry; wy = lz * rx - lx * rz; wz = lx * ry - ly * rx; wl = Math.hypot(wx, wy, wz) || 1; }
  const wsz = (size * aspect) / wl;
  card(b, [pos[0] - lx * size * 0.5, pos[1] - ly * size * 0.5, pos[2] - lz * size * 0.5], [wx * wsz, wy * wsz, wz * wsz], [lx * size, ly * size, lz * size], [0, -0.1 * size, 0], tile, crown, rows);
}

export const BROAD_TILE: Record<number, number> = {
  [SP.BROADLEAF]: TILE_ID.BEECH, [SP.MAPLE]: TILE_ID.MAPLE, [SP.LINDEN]: TILE_ID.LINDEN, [SP.OAK]: TILE_ID.OAK, [SP.BIRCH]: TILE_ID.BIRCH,
};

/**
 * Deciduous tree: short / medium clear trunk, crown from `bottom` to the top following the shared crownWidth() envelope,
 * visible limbs that fork into branches and twigs, hundreds of small twig cards densified towards the crown surface and a
 * dark core inside.
 */
function broadleaf(species: number, lod: number): MeshData {
  const sp = SPECIES[species], cr = CROWNS[species];
  const H = sp.height, R = sp.crownRadius;
  const hi = lod === 0;
  const b = new Builder(H);
  const rnd = mulberry32(900 + species * 17 + lod);
  const yb = H * cr.bottom, yt = H * 0.985, ch = yt - yb;
  const crownCy = yb + ch * 0.46;
  const crown: Crown = { cy: crownCy, rc: R, ry: ch * 0.55, mix: 0.92 };
  const yAt = (t: number) => yb + ch * t;
  const rAt = (t: number) => R * crownWidth(t, cr);
  const tile = BROAD_TILE[species];
  const tr = cr.trunkR, ts = hi ? 8 : 5;
  const oak = species === SP.OAK;
  // trunk: root flare, clear stem, stem continuing into the crown
  cylinder(b, 0, 0, 0, 0, 1.1, 0, tr * 1.45, tr, ts);
  cylinder(b, 0, 1.1, 0, 0, yb, 0, tr, tr * 0.8, ts);
  cylinder(b, 0, yb, 0, 0, yAt(0.6), 0, tr * 0.8, tr * 0.28, Math.max(3, ts - 3));
  // limbs -> branches -> twigs
  const nL = hi ? (oak ? 6 : 5) : 3;
  const anchors: V3[] = [];
  for (let i = 0; i < nL; i++) {
    const a = (i / nL) * Math.PI * 2 + rnd() * 0.7;
    const t0 = 0.03 + 0.12 * rnd(), te = 0.36 + 0.3 * rnd();
    const y0 = yAt(t0), ye = yAt(te), re = rAt(te) * (0.58 + 0.15 * rnd());
    const xm = Math.cos(a) * re * 0.42, zm = Math.sin(a) * re * 0.42, ym = y0 + (ye - y0) * (oak ? 0.3 : 0.5);
    const ex = Math.cos(a) * re, ez = Math.sin(a) * re;
    const limbR = tr * (oak ? 0.62 : 0.46);
    cylinder(b, 0, y0, 0, xm, ym, zm, limbR, limbR * 0.7, hi ? 5 : 4);
    cylinder(b, xm, ym, zm, ex, ye, ez, limbR * 0.7, limbR * 0.38, hi ? 5 : 3);
    if (hi) {
      for (let k = 0; k < 3; k++) {
        const a2 = a + (k - 1) * 0.55 + (rnd() - 0.5) * 0.3;
        const t2 = Math.min(0.9, Math.max(0.18, te + (k - 1) * 0.16 + 0.12 + (rnd() - 0.5) * 0.1));
        const r2 = rAt(t2) * (0.78 + 0.14 * rnd());
        const x2 = Math.cos(a2) * r2, y2 = yAt(t2), z2 = Math.sin(a2) * r2;
        cylinder(b, ex, ye, ez, x2, y2, z2, limbR * 0.3, limbR * 0.12, 4);
        for (let m = 0; m < 2; m++) {
          const a3 = a2 + (m === 0 ? -1 : 1) * (0.25 + 0.2 * rnd());
          const t3 = Math.min(0.95, Math.max(0.12, t2 + (rnd() - 0.35) * 0.22));
          const r3 = rAt(t3) * (0.88 + 0.08 * rnd());
          const x3 = Math.cos(a3) * r3, y3 = yAt(t3), z3 = Math.sin(a3) * r3;
          cylinder(b, x2, y2, z2, x3, y3, z3, limbR * 0.12, limbR * 0.05, 3);
          anchors.push([x3, y3, z3]);
        }
      }
    } else anchors.push([ex, ye, ez]);
  }
  // dark core: avoids see-through gaps and makes the crown interior shadowed
  const cr0 = R * 0.52;
  if (hi) {
    blob(b, 0, crownCy, 0, cr0, ch * 0.3, cr0, 8, 4, 0.3, crownCy);
    blob(b, cr0 * 0.6, crownCy - ch * 0.08, cr0 * 0.15, cr0 * 0.75, ch * 0.24, cr0 * 0.75, 7, 3, 1.7, crownCy);
    blob(b, -cr0 * 0.55, crownCy - ch * 0.1, -cr0 * 0.3, cr0 * 0.75, ch * 0.24, cr0 * 0.75, 7, 3, 2.9, crownCy);
  } else {
    blob(b, 0, crownCy, 0, cr0 * 1.1, ch * 0.32, cr0 * 1.1, 6, 3, 0.3, crownCy);
  }
  // twig cards: random orientation, denser near the crown surface
  const nC = hi ? 150 : 44;
  const ph = rnd() * 6.28;
  const base = (hi ? 1.9 : 3.5) * (R / 6);
  const putCluster = (p: V3, n: number, sizeMul: number) => {
    const ox = p[0], oy = p[1] - crownCy, oz = p[2];
    const ol = Math.hypot(ox, oy, oz) || 1;
    for (let c = 0; c < n; c++) {
      const dir: V3 = [ox / ol * 0.35 + (rnd() - 0.5) * 1.6, oy / ol * 0.35 + (rnd() - 0.5) * 1.6, oz / ol * 0.35 + (rnd() - 0.5) * 1.6];
      twigCard(b, p, dir, base * sizeMul * (0.75 + 0.5 * rnd()), 0.95, tile, crown, 1, rnd);
    }
  };
  for (const an of anchors) putCluster(an, hi ? 2 : 2, 1.1);
  for (let i = 0; i < nC; i++) {
    const t = 0.04 + 0.92 * Math.pow(rnd(), 0.9);
    const th = i * 2.39996 + rnd() * 0.5 + ph;
    const rf = 1 - 0.5 * Math.pow(rnd(), 2.0);
    const lump = 1 + 0.15 * Math.sin(3 * th + ph) + 0.1 * Math.sin(5 * th - 4 * t + ph * 2);
    const r = rAt(t) * rf * lump * (hi ? 1 : 0.84); // big LOD1 cards reach beyond their anchors: keep the same outline
    putCluster([Math.cos(th) * r, yAt(t), Math.sin(th) * r], 2, 1);
  }
  return b.build();
}

function scrub(lod: number): MeshData {
  const sp = SPECIES[SP.SCRUB];
  const H = sp.height, R = sp.crownRadius;
  const b = new Builder(H);
  const rnd = mulberry32(4242 + lod);
  const crown: Crown = { cy: H * 0.5, rc: R };
  const hi = lod === 0;
  blob(b, 0, H * 0.48, 0, R * 0.55, H * 0.32, R * 0.55, hi ? 7 : 5, hi ? 3 : 3, 0.5, H * 0.5);
  const n = hi ? 16 : 7;
  if (hi) for (let k = 0; k < 4; k++) {
    const a = k * 1.57 + rnd();
    cylinder(b, 0, 0, 0, Math.cos(a) * R * 0.4, H * 0.7, Math.sin(a) * R * 0.4, 0.05, 0.02, 3);
  }
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n, phi = Math.acos(1 - 2 * (0.1 + 0.8 * u)), th = i * 2.39996;
    const rf = 0.55 + 0.45 * rnd();
    const p: V3 = [R * 0.85 * Math.sin(phi) * Math.cos(th) * rf, H * 0.5 + H * 0.45 * Math.cos(phi) * rf, R * 0.85 * Math.sin(phi) * Math.sin(th) * rf];
    if (p[1] < H * 0.12) p[1] = H * 0.12 + rnd() * 0.3;
    for (let c = 0; c < 2; c++) cardAt(b, p, [p[0], p[1] - H * 0.5, p[2]], (hi ? 1.15 : 1.8) * (0.8 + 0.4 * rnd()), rnd() * 6.28 + c * 1.57, TILE_ID.SCRUB, crown, 1);
  }
  // nothing below the ground
  for (let i = 0; i < b.count; i++) if (b.v[i * VERTEX_FLOATS + 1] < 0) b.v[i * VERTEX_FLOATS + 1] = 0;
  return b.build();
}

// ---------------------------------------------------------------------------------------------- impostor

/**
 * LOD2: two quads per tree. Vertices 0-3 form the vertical billboard (a_pos.xy in -1..1, part 0), vertices 4-7 the
 * horizontal top-view disc (a_pos.xz in -1..1, part 1). The vertex shader scales/orients them; the fragment shader
 * cuts the silhouette analytically per species.
 */
function impostor(species: number): MeshData {
  const H = SPECIES[species].height;
  const b = new Builder(H);
  const c: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (const [x, y] of c) b.v.push(x, y, 0, 0, 0, 1, x * 0.5 + 0.5, y * 0.5 + 0.5, 1, 0, 0.5, H);
  for (const [x, z] of c) b.v.push(x, 0, z, 0, 1, 0, x * 0.5 + 0.5, z * 0.5 + 0.5, 1, 1, 0.5, H);
  b.idx.push(0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6);
  return b.build();
}

export function buildSpeciesMesh(species: number, lod: number): MeshData {
  if (lod >= 2) return impostor(species);
  if (CROWNS[species]) return broadleaf(species, lod);
  if (species === SP.SCRUB) return scrub(lod);
  return coniferMesh(species, lod);
}

/** All species x LOD meshes. */
export function buildAllMeshes(): MeshData[][] {
  const out: MeshData[][] = [];
  for (let s = 0; s < SPECIES_COUNT; s++) {
    const row: MeshData[] = [];
    for (let l = 0; l < LOD_COUNT; l++) row.push(buildSpeciesMesh(s, l));
    out.push(row);
  }
  return out;
}
