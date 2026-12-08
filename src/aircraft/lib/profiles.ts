// 2D cross-section generators for lofting. Profiles live in the XY plane of the
// section (X right, Y up). Closed profiles are counter-clockwise (seen from +Z,
// i.e. looking forward from behind the aircraft... note -Z is the nose) and START AT
// THE TOP CENTRE (x = 0, max y), so different generators correspond point-by-point.
import type { V2 } from './xform';

export type Profile = V2[];

/** Signed area (positive = counter-clockwise). */
export function profileArea(p: Profile): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i], r = p[(i + 1) % p.length];
    a += q[0] * r[1] - r[0] * q[1];
  }
  return a / 2;
}

/** Perimeter of a closed (default) or open polyline. */
export function profileLength(p: Profile, closed = true): number {
  let l = 0;
  const n = closed ? p.length : p.length - 1;
  for (let i = 0; i < n; i++) {
    const q = p[i], r = p[(i + 1) % p.length];
    l += Math.hypot(r[0] - q[0], r[1] - q[1]);
  }
  return l;
}

/**
 * Resample a closed polyline to `n` points equally spaced by arc length. The result is made CCW and starts at the
 * crossing of the upper side with x = `startX` (default 0) – i.e. the top centre for symmetric profiles.
 */
export function resampleClosed(src: Profile, n: number, startX = 0): Profile {
  let p = src.slice();
  if (profileArea(p) < 0) p.reverse();
  // find start: highest crossing of x = startX
  let best = -Infinity, bi = 0, bt = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const da = a[0] - startX, db = b[0] - startX;
    if ((da <= 0 && db > 0) || (da >= 0 && db < 0) || da === 0) {
      const t = da === db ? 0 : da / (da - db);
      const y = a[1] + (b[1] - a[1]) * t;
      if (y > best) { best = y; bi = i; bt = t; }
    }
  }
  if (best === -Infinity) {
    // no crossing: start at highest point
    for (let i = 0; i < p.length; i++) if (p[i][1] > best) { best = p[i][1]; bi = i; bt = 0; }
  }
  const a = p[bi], b = p[(bi + 1) % p.length];
  const start: V2 = [a[0] + (b[0] - a[0]) * bt, a[1] + (b[1] - a[1]) * bt];
  const rot: Profile = [start];
  for (let k = 1; k <= p.length; k++) rot.push(p[(bi + k) % p.length]);
  rot.push(start); // closed polyline
  return resampleOpen(rot, n + 1).slice(0, n);
}

/** Resample an open polyline to `n` points equally spaced by arc length (endpoints kept). */
export function resampleOpen(p: Profile, n: number): Profile {
  const cum = [0];
  for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  const L = cum[cum.length - 1];
  const out: Profile = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const s = (L * k) / (n - 1);
    while (j < p.length - 2 && cum[j + 1] < s) j++;
    const seg = cum[j + 1] - cum[j];
    const t = seg > 0 ? Math.min(1, Math.max(0, (s - cum[j]) / seg)) : 0;
    out.push([p[j][0] + (p[j + 1][0] - p[j][0]) * t, p[j][1] + (p[j + 1][1] - p[j][1]) * t]);
  }
  return out;
}

export interface SuperellipseOptions {
  /** Full width (m). */
  width: number;
  /** Full height (m) if symmetric; or use heightTop / heightBottom measured from the centre. */
  height?: number;
  heightTop?: number;
  heightBottom?: number;
  /** Exponents: 2 = ellipse, >2 boxier, <2 pointier (1 = diamond). */
  nTop?: number;
  nBottom?: number;
  /** Width of the upper half relative to `width` (tumblehome), default 1. */
  topWidthScale?: number;
  xOffset?: number;
  yOffset?: number;
  /** Number of output points (default 64). */
  n?: number;
}

const DENSE = 720;

/** Superellipse section with independent upper/lower shape. */
export function superellipse(o: SuperellipseOptions): Profile {
  const a = o.width / 2;
  const ht = o.heightTop ?? (o.height ?? o.width) / 2;
  const hb = o.heightBottom ?? (o.height ?? o.width) / 2;
  const nt = o.nTop ?? 2, nb = o.nBottom ?? 2;
  const ts = o.topWidthScale ?? 1;
  const xo = o.xOffset ?? 0, yo = o.yOffset ?? 0;
  const dense: Profile = [];
  for (let i = 0; i < DENSE; i++) {
    const th = Math.PI / 2 + (i / DENSE) * Math.PI * 2;
    const c = Math.cos(th), s = Math.sin(th);
    const e = s >= 0 ? nt : nb;
    const x = a * (s >= 0 ? ts : 1) * Math.sign(c) * Math.pow(Math.abs(c), 2 / e);
    const y = (s >= 0 ? ht : hb) * Math.sign(s) * Math.pow(Math.abs(s), 2 / e);
    dense.push([x + xo, y + yo]);
  }
  return resampleClosed(dense, o.n ?? 64, xo);
}

/** Circle / ellipse convenience. */
export function ellipse(width: number, height: number, n = 48, xOffset = 0, yOffset = 0): Profile {
  return superellipse({ width, height, n, xOffset, yOffset });
}

/** Closed polyline profile (any orientation), optionally smoothed with Chaikin corner cutting, resampled to n. */
export function polylineProfile(points: Profile, n = 64, chaikin = 0): Profile {
  let p = points.slice();
  for (let it = 0; it < chaikin; it++) {
    const q: Profile = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      q.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    p = q;
  }
  // densify so arc-length resampling keeps corners reasonably
  const dense: Profile = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    for (let k = 0; k < 8; k++) dense.push([a[0] + ((b[0] - a[0]) * k) / 8, a[1] + ((b[1] - a[1]) * k) / 8]);
  }
  return resampleClosed(dense, n);
}

/** Point-wise blend of two profiles with equal point counts. */
export function blendProfiles(a: Profile, b: Profile, t: number): Profile {
  if (a.length !== b.length) throw new Error('blendProfiles: point counts differ');
  return a.map((p, i) => [p[0] + (b[i][0] - p[0]) * t, p[1] + (b[i][1] - p[1]) * t] as V2);
}

/** Apply a per-point function (e.g. deformations) and re-resample to keep spacing even. */
export function mapProfile(p: Profile, f: (x: number, y: number) => V2, resample = true): Profile {
  const dense: Profile = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    for (let k = 0; k < 6; k++) {
      const t = k / 6;
      dense.push(f(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
    }
  }
  return resample ? resampleClosed(dense, p.length) : p.map((q) => f(q[0], q[1]));
}

export interface ChineOptions extends SuperellipseOptions {
  /** Y (relative to centre) of the chine / LEX edge. */
  chineY?: number;
  /** Additional half-width the chine sticks out (m). */
  chineExtent: number;
  /** Vertical sharpness (m): smaller = sharper chine edge. */
  chineSharpness?: number;
}

/** Superellipse with a sharp lateral chine (F/A-18 nose chines, LEX). */
export function chineProfile(o: ChineOptions): Profile {
  const base = superellipse({ ...o, n: DENSE });
  const cy = (o.chineY ?? 0) + (o.yOffset ?? 0);
  const s = o.chineSharpness ?? 0.04;
  const xo = o.xOffset ?? 0;
  const pts = base.map(([x, y]) => {
    const w = Math.exp(-Math.abs(y - cy) / s);
    const dx = x - xo;
    return [xo + dx + Math.sign(dx) * o.chineExtent * w, y] as V2;
  });
  return resampleClosed(pts, o.n ?? 64, xo);
}

/**
 * Superellipse with a recessed "tub" in the top (open cockpit opening under a canopy). depth 0 = no tub.
 * The tub walls are at |x| = tubHalfWidth, its floor at y = floorY (absolute).
 */
export function tubProfile(o: SuperellipseOptions & { tubHalfWidth: number; floorY: number; depth: number; wall?: number }): Profile {
  const base = superellipse({ ...o, n: DENSE });
  const wall = o.wall ?? 0.025;
  const xo = o.xOffset ?? 0;
  const pts = base.map(([x, y]) => {
    if (y <= o.floorY) return [x, y] as V2;
    const dx = Math.abs(x - xo);
    const w = 1 - smooth01((dx - o.tubHalfWidth + wall) / (2 * wall));
    return [x, y - (y - o.floorY) * w * o.depth] as V2;
  });
  return resampleClosed(pts, o.n ?? 64, xo);
}

function smooth01(t: number) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

/** Open arc profile (e.g. canopy glass): superellipse upper half from (+w/2, 0) over the top to (−w/2, 0). */
export function arcProfile(width: number, height: number, exponent = 2, n = 32, yOffset = 0, sideDrop = 0): Profile {
  const dense: Profile = [];
  for (let i = 0; i <= DENSE / 2; i++) {
    const th = (i / (DENSE / 2)) * Math.PI;
    const c = Math.cos(th), s = Math.sin(th);
    const x = (width / 2) * Math.sign(c) * Math.pow(Math.abs(c), 2 / exponent);
    const y = height * Math.pow(Math.abs(s), 2 / exponent);
    dense.push([x, y + yOffset - sideDrop * (1 - s)]);
  }
  return resampleOpen(dense, n);
}
