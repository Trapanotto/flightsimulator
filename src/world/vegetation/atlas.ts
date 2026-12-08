// Procedural foliage atlas (pure CPU, no GL, deterministic): needle sprays, larch tufts, stone-pine brushes,
// beech / maple leaf clusters and scrub leaves, painted into a 4x4 grid of 128 px tiles (only 7 used).
//
// Texel layout (RGBA8, row 0 = v 0 = bottom of every sprite):
//   R = shade 0..1 (1 = lit leaf surface, dark = twig / vein / shadowed needle)
//   G = per-leaf random 0..1 (autumn colour variation, hue jitter)
//   B = thickness 0..1 (translucency hint, unused by the G-buffer today)
//   A = coverage (alpha-tested in the shaders with ALPHA_CUT)
// The mip chain keeps the alpha-tested coverage constant per tile (otherwise crowns thin out with distance)
// and is limited to MAX_LEVEL so that tiles never bleed into their neighbours.

export const ATLAS_SIZE = 512;
export const TILE = 128;
export const TILES_PER_ROW = 4;
export const MAX_LEVEL = 4;
export const ALPHA_CUT = 0.45;
export const TILE_ID = { SPRUCE: 0, FIR: 1, LARCH: 2, BEECH: 3, MAPLE: 4, ARVE: 5, SCRUB: 6, LINDEN: 7, OAK: 8, BIRCH: 9 } as const;
export const TILE_COUNT = 10;
/** Painting margin inside each tile (keeps borders transparent, no bleeding between tiles at the mip levels). */
const PAD = 3;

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

class Painter {
  readonly a = new Float32Array(TILE * TILE);
  readonly sh = new Float32Array(TILE * TILE);
  readonly rv = new Float32Array(TILE * TILE);
  /** Tapered capsule from (x0,y0) to (x1,y1) with radii r0 -> r1 (pixels). */
  capsule(x0: number, y0: number, x1: number, y1: number, r0: number, r1: number, shade: number, rnd: number) {
    const R = Math.max(r0, r1) + 1.5;
    const minx = Math.max(PAD, Math.floor(Math.min(x0, x1) - R)), maxx = Math.min(TILE - 1 - PAD, Math.ceil(Math.max(x0, x1) + R));
    const miny = Math.max(PAD, Math.floor(Math.min(y0, y1) - R)), maxy = Math.min(TILE - 1 - PAD, Math.ceil(Math.max(y0, y1) + R));
    const dx = x1 - x0, dy = y1 - y0, l2 = dx * dx + dy * dy || 1;
    for (let y = miny; y <= maxy; y++) {
      for (let x = minx; x <= maxx; x++) {
        let t = ((x + 0.5 - x0) * dx + (y + 0.5 - y0) * dy) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const px = x0 + dx * t - (x + 0.5), py = y0 + dy * t - (y + 0.5);
        const r = r0 + (r1 - r0) * t;
        const cov = r + 0.5 - Math.sqrt(px * px + py * py);
        if (cov <= 0) continue;
        const c = cov > 1 ? 1 : cov, i = y * TILE + x;
        if (c >= this.a[i] || c > 0.6) { this.sh[i] = shade; this.rv[i] = rnd; }
        if (c > this.a[i]) this.a[i] = c;
      }
    }
  }
  /**
   * Generic leaf in its own frame: `along` 0..len, `across` -wid/2..wid/2. `outline(t)` gives the half width factor
   * (0..1) at t = along / len. `shadeFn(t, s)` returns the shade with s = across / halfWidth (-1..1).
   */
  leaf(cx: number, cy: number, ang: number, len: number, wid: number, outline: (t: number) => number, shadeFn: (t: number, s: number) => number, rnd: number) {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const R = Math.max(len, wid) + 2;
    const minx = Math.max(PAD, Math.floor(cx - R)), maxx = Math.min(TILE - 1 - PAD, Math.ceil(cx + R));
    const miny = Math.max(PAD, Math.floor(cy - R)), maxy = Math.min(TILE - 1 - PAD, Math.ceil(cy + R));
    for (let y = miny; y <= maxy; y++) {
      for (let x = minx; x <= maxx; x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        const al = dx * ca + dy * sa, ac = -dx * sa + dy * ca;
        if (al < -0.5 || al > len + 0.5) continue;
        const t = Math.min(1, Math.max(0, al / len));
        const hw = outline(t) * wid * 0.5;
        const cov = hw + 0.5 - Math.abs(ac);
        if (cov <= 0) continue;
        const c = cov > 1 ? 1 : cov, i = y * TILE + x;
        if (c >= this.a[i] || c > 0.6) { this.sh[i] = shadeFn(t, hw > 1e-3 ? ac / hw : 0); this.rv[i] = rnd; }
        if (c > this.a[i]) this.a[i] = c;
      }
    }
  }
}

/** Needle spray: a curved stem with alternating side twigs that carry short needles. */
function spray(p: Painter, rnd: () => number, o: { pairs: number; spread: number; angle: number; needle: number; needleW: number; step: number; curve: number; pitch: number }) {
  const baseX = TILE / 2;
  const stemAt = (s: number) => [baseX + o.curve * s * s * 18, 3 + s * (TILE - 8)] as const;
  let px = baseX, py = 3;
  for (let k = 1; k <= 24; k++) {
    const [x, y] = stemAt(k / 24);
    p.capsule(px, py, x, y, 1.6 - 0.9 * (k / 24), 1.6 - 0.9 * ((k + 1) / 24), 0.32, 0.5);
    px = x; py = y;
  }
  for (let k = 0; k < o.pairs; k++) {
    const s = 0.06 + 0.9 * (k + 0.5) / o.pairs;
    const [sx, sy] = stemAt(s);
    const L = o.spread * (1 - 0.72 * s) * (0.88 + 0.24 * rnd());
    for (let side = -1; side <= 1; side += 2) {
      const a = o.angle * (1 - 0.35 * s) + (rnd() - 0.5) * 0.25;
      const dx = Math.sin(a) * side, dy = Math.cos(a);
      const ex = sx + dx * L, ey = sy + dy * L * 0.55 - o.pitch * L * 0.4;
      p.capsule(sx, sy, ex, ey, 1.1, 0.5, 0.3, 0.5);
      const n = Math.max(3, Math.floor(L / o.step));
      for (let j = 1; j <= n; j++) {
        const t = j / n;
        const tx = sx + (ex - sx) * t, ty = sy + (ey - sy) * t;
        for (let nd = -1; nd <= 1; nd += 2) {
          // needles sweep forward (towards the twig tip) and slightly outwards
          const na = Math.atan2(ey - sy, ex - sx) + nd * (0.95 + (rnd() - 0.5) * 0.4);
          const nl = o.needle * (0.7 + 0.5 * rnd()) * (1 - 0.35 * t);
          p.capsule(tx, ty, tx + Math.cos(na) * nl, ty + Math.sin(na) * nl, o.needleW, o.needleW * 0.35, 0.62 + 0.38 * rnd(), rnd());
        }
      }
    }
  }
  // leader needles
  for (let j = 0; j < 12; j++) {
    const a = Math.PI / 2 + (rnd() - 0.5) * 1.6;
    const [tx, ty] = stemAt(0.93 + 0.07 * rnd());
    const nl = o.needle * (0.8 + 0.3 * rnd());
    p.capsule(tx, ty, tx + Math.cos(a) * nl, ty + Math.sin(a) * nl, o.needleW, o.needleW * 0.35, 0.7 + 0.3 * rnd(), rnd());
  }
}

/** Fan of long needles (larch rosettes / stone-pine brushes) along a few twigs. */
function brush(p: Painter, rnd: () => number, o: { twigs: number; nodes: number; needles: number; len: number; width: number; cone: number; shadeLo: number }) {
  for (let tw = 0; tw < o.twigs; tw++) {
    const a0 = Math.PI / 2 + (tw - (o.twigs - 1) / 2) * 0.42 + (rnd() - 0.5) * 0.15;
    const x0 = TILE / 2 + (tw - (o.twigs - 1) / 2) * 6, y0 = 3;
    const Ltw = TILE * (0.55 + 0.4 * rnd() * (tw === (o.twigs >> 1) ? 1 : 0.8));
    const bend = (rnd() - 0.5) * 0.5;
    let x = x0, y = y0, a = a0;
    const n = o.nodes;
    for (let k = 0; k < n; k++) {
      const seg = Ltw / n;
      a += bend / n;
      const nx = x + Math.cos(a) * seg, ny = y + Math.sin(a) * seg;
      p.capsule(x, y, nx, ny, 1.5 - 0.8 * (k / n), 1.5 - 0.8 * ((k + 1) / n), 0.3, 0.5);
      x = nx; y = ny;
      if (k >= 1) {
        for (let q = 0; q < o.needles; q++) {
          const na = a + (rnd() - 0.5) * o.cone * 2;
          const nl = o.len * (0.65 + 0.45 * rnd());
          p.capsule(x, y, x + Math.cos(na) * nl, y + Math.sin(na) * nl, o.width, o.width * 0.3, o.shadeLo + (1 - o.shadeLo) * rnd(), rnd());
        }
      }
    }
    for (let q = 0; q < o.needles * 2; q++) {
      const na = a + (rnd() - 0.5) * o.cone * 2.2;
      const nl = o.len * (0.8 + 0.4 * rnd());
      p.capsule(x, y, x + Math.cos(na) * nl, y + Math.sin(na) * nl, o.width, o.width * 0.3, o.shadeLo + (1 - o.shadeLo) * rnd(), rnd());
    }
  }
}

interface TwigSpec {
  len: number;
  wid: number;
  spacing: number;
  angle: number;
  baseLen: number;
  depth: number;
  twigShade: number;
  outline: (t: number) => number;
  shade: (t: number, s: number) => number;
  palmate?: boolean;
}

/** Palmate (maple) leaf with 5 pointed lobes, radius R px, pointing along `ang`. */
function palmate(p: Painter, cx: number, cy: number, ang: number, R: number, rnd1: number) {
  const ca = Math.cos(ang), sa = Math.sin(ang);
  const lobeR = (phi: number) => 0.46 + 0.54 * Math.pow(Math.abs(Math.cos(2.5 * phi)), 0.55);
  const minx = Math.max(PAD, Math.floor(cx - R - 1)), maxx = Math.min(TILE - 1 - PAD, Math.ceil(cx + R + 1));
  const miny = Math.max(PAD, Math.floor(cy - R - 1)), maxy = Math.min(TILE - 1 - PAD, Math.ceil(cy + R + 1));
  for (let y = miny; y <= maxy; y++) {
    for (let x = minx; x <= maxx; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      const al = dx * ca + dy * sa, ac = -dx * sa + dy * ca;
      const r = Math.sqrt(al * al + ac * ac);
      if (r > R + 1) continue;
      const phi = Math.atan2(ac, al);
      const cov = lobeR(phi) * R + 0.5 - r;
      if (cov <= 0) continue;
      const c = cov > 1 ? 1 : cov, i = y * TILE + x;
      if (c >= p.a[i] || c > 0.6) {
        const ray = Math.abs(((phi / (Math.PI / 5)) % 1 + 1) % 1 - 0.5);
        p.sh[i] = (0.85 - 0.25 * (r / R)) * (ray < 0.06 ? 0.6 : 1);
        p.rv[i] = rnd1;
      }
      if (c > p.a[i]) p.a[i] = c;
    }
  }
}

/**
 * Branched twig with many SMALL leaves (a card shows a twig, not one giant leaf): a curved main axis with alternating
 * leaf pairs and side twigs that carry leaves again.
 */
function leafyTwig(p: Painter, rnd: () => number, o: TwigSpec) {
  const leafAt = (x: number, y: number, ang: number, scale: number) => {
    const l = o.len * scale * (0.8 + 0.4 * rnd());
    const rv = rnd();
    if (o.palmate) palmate(p, x, y, ang, l, rv);
    else p.leaf(x, y, ang, l, l * o.wid, o.outline, o.shade, rv);
  };
  const draw = (x: number, y: number, ang: number, len: number, depth: number, w: number) => {
    const n = Math.max(2, Math.round(len / o.spacing));
    const bend = (rnd() - 0.5) * 0.55;
    let cx = x, cy = y, a = ang;
    const seg = len / n;
    for (let k = 0; k < n; k++) {
      a += bend / n;
      const nx = cx + Math.cos(a) * seg, ny = cy + Math.sin(a) * seg;
      p.capsule(cx, cy, nx, ny, w, w * 0.85, o.twigShade, 0.5);
      cx = nx; cy = ny;
      if (k >= 1) {
        const side = k % 2 === 0 ? -1 : 1;
        leafAt(cx, cy, a + side * (o.angle + (rnd() - 0.5) * 0.6), 0.75 + 0.25 * (1 - k / n));
        if (rnd() < 0.7) leafAt(cx, cy, a - side * (o.angle + (rnd() - 0.5) * 0.6), 0.7);
        if (depth > 0 && k < n - 1 && rnd() < 0.6) draw(cx, cy, a + side * (0.65 + 0.35 * rnd()), len * (0.45 + 0.2 * rnd()), depth - 1, w * 0.72);
      }
    }
    leafAt(cx, cy, a, 1);
  };
  draw(TILE / 2, PAD + 1, Math.PI / 2 + (rnd() - 0.5) * 0.3, o.baseLen, o.depth, 1.3);
}

const veined = (t: number, s: number) => {
  let v = 0.84 - 0.2 * Math.abs(s) * Math.abs(s);
  if (Math.abs(s) < 0.12) v *= 0.55;
  else if (Math.abs(((t * 6 + Math.abs(s) * 2.0) % 1) - 0.5) < 0.08) v *= 0.8;
  return v;
};

/** Small rounded leaves (alder / willow / alpine rose) on a branched twig. */
function scrubCluster(p: Painter, rnd: () => number) {
  const outline = (t: number) => Math.sin(Math.PI * Math.pow(t, 0.8));
  const shadeFn = (_t: number, s: number) => (Math.abs(s) < 0.12 ? 0.55 : 0.85 - 0.2 * Math.abs(s));
  const branches = 3;
  for (let b = 0; b < branches; b++) {
    const a0 = Math.PI / 2 + (b - 1) * 0.5, L = 70 + 30 * rnd();
    let x = TILE / 2, y = 3;
    const ex = x + Math.cos(a0) * L, ey = y + Math.sin(a0) * L;
    p.capsule(x, y, ex, ey, 1.2, 0.7, 0.3, 0.5);
    const n = 9;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      x = TILE / 2 + (ex - TILE / 2) * t; y = 3 + (ey - 3) * t;
      for (let side = -1; side <= 1; side += 2) {
        const la = a0 + side * (0.9 + 0.4 * rnd());
        const len = 22 + 8 * rnd();
        p.leaf(x, y, la, len, len * 0.62, outline, shadeFn, rnd());
      }
    }
    p.leaf(ex, ey, a0, 24, 15, outline, shadeFn, rnd());
  }
}

export interface Atlas {
  size: number;
  /** Mip levels 0..MAX_LEVEL, RGBA8, level L has (size >> L)^2 texels. */
  levels: Uint8Array[];
}

function paintTile(id: number): Painter {
  const p = new Painter();
  const rnd = mulberry32(0x1234 + id * 7919);
  switch (id) {
    case TILE_ID.SPRUCE:
      spray(p, rnd, { pairs: 17, spread: 56, angle: 1.05, needle: 11, needleW: 1.5, step: 3.6, curve: 0.15, pitch: 0.55 });
      break;
    case TILE_ID.FIR:
      spray(p, rnd, { pairs: 14, spread: 58, angle: 1.3, needle: 10, needleW: 1.9, step: 3.0, curve: -0.1, pitch: 0.1 });
      break;
    case TILE_ID.LARCH:
      brush(p, rnd, { twigs: 4, nodes: 9, needles: 7, len: 15, width: 1.0, cone: 1.25, shadeLo: 0.55 });
      break;
    case TILE_ID.BEECH:
      leafyTwig(p, rnd, { len: 17, wid: 0.55, spacing: 8, angle: 0.95, baseLen: 104, depth: 2, twigShade: 0.3, outline: (t) => Math.sin(Math.PI * Math.pow(t, 0.72)), shade: veined });
      break;
    case TILE_ID.MAPLE:
      leafyTwig(p, rnd, { len: 12, wid: 1, spacing: 12, angle: 0.8, baseLen: 100, depth: 2, twigShade: 0.3, outline: () => 1, shade: veined, palmate: true });
      break;
    case TILE_ID.ARVE:
      brush(p, rnd, { twigs: 5, nodes: 6, needles: 10, len: 30, width: 1.15, cone: 0.9, shadeLo: 0.5 });
      break;
    case TILE_ID.LINDEN:
      leafyTwig(p, rnd, { len: 21, wid: 0.88, spacing: 11, angle: 1.0, baseLen: 100, depth: 2, twigShade: 0.3, outline: (t) => Math.sin(Math.PI * Math.pow(t, 0.62)) * (t < 0.12 ? 1.0 : 1.08), shade: veined });
      break;
    case TILE_ID.OAK:
      leafyTwig(p, rnd, { len: 21, wid: 0.5, spacing: 9, angle: 0.9, baseLen: 104, depth: 2, twigShade: 0.28, outline: (t) => Math.sin(Math.PI * Math.pow(t, 0.85)) * (0.74 + 0.26 * Math.cos(t * Math.PI * 6)), shade: (t, s) => veined(t, s) * 0.95 });
      break;
    case TILE_ID.BIRCH:
      leafyTwig(p, rnd, { len: 13, wid: 0.78, spacing: 7, angle: 0.85, baseLen: 106, depth: 3, twigShade: 0.5, outline: (t) => Math.sin(Math.PI * Math.pow(t, 0.55)) * (0.9 + 0.1 * Math.sin(t * 60)), shade: veined });
      break;
    default:
      scrubCluster(p, rnd);
  }
  return p;
}

/** Number of texels of `a` (0..1 floats) with coverage at/above the alpha cut after scaling. */
function coverage(a: ArrayLike<number>, scale: number): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] * scale >= ALPHA_CUT) n++;
  return n;
}

/** Build the atlas + mip chain. Deterministic; takes a few ten milliseconds. */
export function buildAtlas(): Atlas {
  const S = ATLAS_SIZE;
  const base = new Uint8Array(S * S * 4);
  const target: number[] = [];
  for (let id = 0; id < TILE_COUNT; id++) {
    const p = paintTile(id);
    // bleed colour into transparent neighbours so bilinear filtering does not darken the silhouette
    const sh = p.sh.slice(), rv = p.rv.slice(), cov = new Float32Array(p.a);
    for (let it = 0; it < 3; it++) {
      const nsh = sh.slice(), nrv = rv.slice(), nco = cov.slice();
      for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
        const i = y * TILE + x;
        if (cov[i] > 0) continue;
        let s = 0, r = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= TILE || yy >= TILE) continue;
          const j = yy * TILE + xx;
          if (cov[j] > 0) { s += sh[j]; r += rv[j]; n++; }
        }
        if (n) { nsh[i] = s / n; nrv[i] = r / n; nco[i] = 1e-4; }
      }
      sh.set(nsh); rv.set(nrv); cov.set(nco);
    }
    const tx = (id % TILES_PER_ROW) * TILE, ty = Math.floor(id / TILES_PER_ROW) * TILE;
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
      const i = y * TILE + x, o = ((ty + y) * S + tx + x) * 4;
      base[o] = Math.round(Math.min(1, sh[i]) * 255);
      base[o + 1] = Math.round(Math.min(1, rv[i]) * 255);
      base[o + 2] = Math.round(Math.min(1, 0.35 + 0.65 * (1 - sh[i])) * 255);
      base[o + 3] = Math.round(p.a[i] * 255);
    }
    target.push(coverage(p.a, 1) / (TILE * TILE));
  }
  const levels: Uint8Array[] = [base];
  for (let L = 1; L <= MAX_LEVEL; L++) {
    const prev = levels[L - 1], ps = S >> (L - 1), sz = S >> L;
    const cur = new Uint8Array(sz * sz * 4);
    for (let y = 0; y < sz; y++) for (let x = 0; x < sz; x++) {
      let r = 0, g = 0, b = 0, a = 0, w = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const o = ((2 * y + dy) * ps + 2 * x + dx) * 4, al = prev[o + 3] + 1;
        r += prev[o] * al; g += prev[o + 1] * al; b += prev[o + 2] * al; a += prev[o + 3]; w += al;
      }
      const o = (y * sz + x) * 4;
      cur[o] = r / w; cur[o + 1] = g / w; cur[o + 2] = b / w; cur[o + 3] = a / 4;
    }
    // keep the alpha-tested coverage of every tile constant
    const ts = TILE >> L;
    for (let id = 0; id < TILE_COUNT; id++) {
      const tx = (id % TILES_PER_ROW) * ts, ty = Math.floor(id / TILES_PER_ROW) * ts;
      const a = new Float32Array(ts * ts);
      for (let y = 0; y < ts; y++) for (let x = 0; x < ts; x++) a[y * ts + x] = cur[((ty + y) * sz + tx + x) * 4 + 3] / 255;
      let lo = 0.5, hi = 4;
      for (let it = 0; it < 12; it++) {
        const mid = (lo + hi) / 2;
        if (coverage(a, mid) / (ts * ts) < target[id]) lo = mid; else hi = mid;
      }
      const sc = (lo + hi) / 2;
      for (let y = 0; y < ts; y++) for (let x = 0; x < ts; x++) {
        const o = ((ty + y) * sz + tx + x) * 4 + 3;
        cur[o] = Math.min(255, Math.round(cur[o] * sc));
      }
    }
    levels.push(cur);
  }
  return { size: S, levels };
}

/** Unused-in-GL helper for tests / tools: fraction of texels above the alpha cut in tile `id` at `level`. */
export function tileCoverage(atlas: Atlas, id: number, level = 0): number {
  const sz = atlas.size >> level, ts = TILE >> level;
  const tx = (id % TILES_PER_ROW) * ts, ty = Math.floor(id / TILES_PER_ROW) * ts;
  let n = 0;
  for (let y = 0; y < ts; y++) for (let x = 0; x < ts; x++) if (atlas.levels[level][((ty + y) * sz + tx + x) * 4 + 3] / 255 >= ALPHA_CUT) n++;
  return n / (ts * ts);
}
