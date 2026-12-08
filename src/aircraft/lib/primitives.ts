// Primitive generators: lathe-based solids, tubes along paths, extrusions with bevel, wheels,
// oleo struts, propellers, canopies, intake lips, fillets, plates. All write into a MeshBuilder
// using its current transform / material / part, register chunks (closed solids are watertight),
// and compute crease-angle normals for their own triangles.
import { airfoilEval, airfoilFrom, type Airfoil } from './airfoil';
import { loft, type LoftResult } from './loft';
import { MATERIALS, type Material, type MeshBuilder } from './meshBuilder';
import { arcProfile, superellipse } from './profiles';
import { earClip, insetPolygon, polygonArea } from './triangulate';
import { vAdd, vCross, vDot, vLen, vNorm, vPerp, vScale, vSub, type V2, type V3 } from './xform';

/** Push a frame whose local +Z runs from `a` towards `c` (local X/Y perpendicular). Pop afterwards. */
export function pushAlongZ(b: MeshBuilder, a: V3, c: V3, up?: V3): number {
  const f = vNorm(vSub(c, a));
  let r: V3;
  if (up) { r = vCross(up, f); if (vLen(r) < 1e-9) r = vPerp(f); else r = vNorm(r); }
  else r = vPerp(f);
  const u = vCross(f, r);
  b.push().basis(a, r, u, f);
  return vLen(vSub(c, a));
}

export interface LatheOptions {
  /** Radial segments (default 32). */
  segments?: number;
  /** Profile is a closed loop (torus-like solid). */
  loop?: boolean;
  smoothAngle?: number;
  name?: string;
  /** Force closed-chunk registration (default: loop, or both ends on the axis). */
  closed?: boolean;
}

/**
 * Revolve a profile of [r, z] points about the local Z axis. End points with r = 0 become apex vertices.
 * Open profiles face outward when z increases along the profile.
 */
export function lathe(b: MeshBuilder, profile: V2[], opts: LatheOptions = {}) {
  const seg = Math.max(3, opts.segments ?? 32);
  const t0 = b.triangleCount;
  const loop = !!opts.loop;
  const rmax = Math.max(...profile.map((p) => p[0]));
  const rows: (number[] | number)[] = [];
  let v = 0;
  profile.forEach((p, k) => {
    if (k > 0) v += Math.hypot(p[0] - profile[k - 1][0], p[1] - profile[k - 1][1]);
    const r = p[0];
    const endpoint = !loop && (k === 0 || k === profile.length - 1);
    if (endpoint && r < 1e-9) { rows.push(b.vertex(0, 0, p[1], 0, 0, k === 0 ? -1 : 1, 0, v)); return; }
    const row: number[] = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      row.push(b.vertex(r * Math.cos(a), r * Math.sin(a), p[1], Math.cos(a), Math.sin(a), 0, (i / seg) * Math.PI * 2 * rmax, v));
    }
    rows.push(row);
  });
  const link = (A: number[] | number, B: number[] | number) => {
    for (let i = 0; i < seg; i++) {
      if (typeof A === 'number' && typeof B !== 'number') b.tri(A, B[i + 1], B[i]);
      else if (typeof A !== 'number' && typeof B === 'number') b.tri(A[i], A[i + 1], B);
      else if (typeof A !== 'number' && typeof B !== 'number') b.quad(A[i], A[i + 1], B[i + 1], B[i]);
    }
  };
  for (let k = 0; k < rows.length - 1; k++) link(rows[k], rows[k + 1]);
  if (loop) link(rows[rows.length - 1], rows[0]);
  const closed = opts.closed ?? (loop || (profile[0][0] < 1e-9 && profile[profile.length - 1][0] < 1e-9));
  b.markChunk(opts.name ?? 'lathe', t0, closed);
  b.computeNormals(opts.smoothAngle ?? 45, t0);
}

export interface CylinderOptions { r2?: number; segments?: number; caps?: boolean; name?: string }
/** Cylinder / cone frustum between two points (closed with flat caps by default). */
export function cylinder(b: MeshBuilder, a: V3, c: V3, r: number, o: CylinderOptions = {}) {
  const L = pushAlongZ(b, a, c);
  const r2 = o.r2 ?? r;
  const caps = o.caps ?? true;
  const prof: V2[] = caps ? [[0, 0], [r, 0], [r2, L], [0, L]] : [[r, 0], [r2, L]];
  if (caps && r2 < 1e-9) prof.splice(2, 1);
  lathe(b, prof, { segments: o.segments ?? 16, name: o.name ?? 'cylinder' });
  b.pop();
}
/** Cone from base centre `a` (radius r) to apex `c`. */
export function cone(b: MeshBuilder, a: V3, c: V3, r: number, segments = 16) { cylinder(b, a, c, r, { r2: 0, segments, name: 'cone' }); }

/** Sphere / ellipsoid (radii) at centre. */
export function sphere(b: MeshBuilder, center: V3, radius: number | V3, segments = 24, name = 'sphere') {
  const R = typeof radius === 'number' ? [radius, radius, radius] : radius;
  b.push().translate(center[0], center[1], center[2]).scale(R[0], R[1], R[2]);
  const rings = Math.max(4, segments >> 1);
  const prof: V2[] = [];
  for (let k = 0; k <= rings; k++) { const a = -Math.PI / 2 + (Math.PI * k) / rings; prof.push([Math.cos(a), Math.sin(a)]); }
  prof[0][0] = 0; prof[rings][0] = 0;
  lathe(b, prof, { segments, name, smoothAngle: 80 });
  b.pop();
}

/** Capsule (cylinder with hemispherical ends) between a and c. */
export function capsule(b: MeshBuilder, a: V3, c: V3, r: number, segments = 16, r2 = r) {
  const L = pushAlongZ(b, a, c);
  const k = Math.max(3, segments >> 2);
  const prof: V2[] = [];
  for (let i = 0; i <= k; i++) { const t = (i / k) * (Math.PI / 2); prof.push([r * Math.sin(t), -r * Math.cos(t)]); }
  for (let i = 0; i <= k; i++) { const t = (i / k) * (Math.PI / 2); prof.push([r2 * Math.cos(t), L + r2 * Math.sin(t)]); }
  prof[0][0] = 0; prof[prof.length - 1][0] = 0;
  lathe(b, prof, { segments, name: 'capsule', smoothAngle: 70 });
  b.pop();
}

/** Torus around `axis` through `center`. */
export function torus(b: MeshBuilder, center: V3, axis: V3, R: number, r: number, segments = 32, tubeSegments = 12) {
  pushAlongZ(b, center, vAdd(center, axis));
  const prof: V2[] = [];
  for (let i = 0; i < tubeSegments; i++) { const a = (i / tubeSegments) * Math.PI * 2; prof.push([R + r * Math.cos(a), r * Math.sin(a)]); }
  lathe(b, prof, { segments, loop: true, name: 'torus', smoothAngle: 80 });
  b.pop();
}

export interface TubeOptions {
  /** Ring segments for the default circular section (default 12). */
  segments?: number;
  /** Custom cross-section (CCW, in the N/B plane, already scaled in metres; radius is ignored). */
  section?: V2[];
  caps?: 'flat' | 'round' | 'none';
  /** Keep this direction as the section's N axis (e.g. canopy frames: [0,0,1]); default parallel transport. */
  normal?: V3;
  smoothAngle?: number;
  name?: string;
}

/** Sweep a circle (radius per point) or custom section along a polyline path with parallel-transport frames. */
export function tube(b: MeshBuilder, path: V3[], radius: number | number[], o: TubeOptions = {}) {
  const n = path.length;
  if (n < 2) return;
  const t0 = b.triangleCount;
  const seg = o.segments ?? 12;
  const sec: V2[] = o.section ?? Array.from({ length: seg }, (_, i) => [Math.cos((i / seg) * Math.PI * 2), Math.sin((i / seg) * Math.PI * 2)] as V2);
  const custom = !!o.section;
  const m = sec.length;
  const rad = (k: number) => (custom ? 1 : typeof radius === 'number' ? radius : radius[k]);
  const T: V3[] = path.map((_, k) => vNorm(vSub(path[Math.min(n - 1, k + 1)], path[Math.max(0, k - 1)])));
  let N: V3 = o.normal ? vNorm(vSub(o.normal, vScale(T[0], vDot(o.normal, T[0])))) : vPerp(T[0]);
  const rings: { p: V3; N: V3; B: V3 }[] = [];
  for (let k = 0; k < n; k++) {
    if (o.normal) N = vNorm(vSub(o.normal, vScale(T[k], vDot(o.normal, T[k]))));
    else if (k > 0) N = vNorm(vSub(N, vScale(T[k], vDot(T[k], N))));
    rings.push({ p: path[k], N, B: vCross(T[k], N) });
  }
  let along = 0;
  const rows: number[][] = [];
  rings.forEach((rg, k) => {
    if (k > 0) along += vLen(vSub(path[k], path[k - 1]));
    const row: number[] = [];
    let u = 0;
    for (let i = 0; i <= m; i++) {
      const s = sec[i % m];
      if (i > 0) { const q = sec[(i - 1) % m]; u += Math.hypot(s[0] - q[0], s[1] - q[1]) * rad(k); }
      const r = rad(k);
      const P = vAdd(rg.p, vAdd(vScale(rg.N, s[0] * r), vScale(rg.B, s[1] * r)));
      row.push(b.vertex(P[0], P[1], P[2], 0, 1, 0, u, along));
    }
    rows.push(row);
  });
  for (let k = 0; k < n - 1; k++) for (let i = 0; i < m; i++) b.quad(rows[k][i], rows[k][i + 1], rows[k + 1][i + 1], rows[k + 1][i]);
  const caps = o.caps ?? 'flat';
  const capAt = (k: number, start: boolean) => {
    const rg = rings[k], r = rad(k);
    if (caps === 'flat') {
      const ids = sec.map((s) => { const P = vAdd(rg.p, vAdd(vScale(rg.N, s[0] * r), vScale(rg.B, s[1] * r))); return b.vertex(P[0], P[1], P[2], 0, 1, 0, s[0] * r, s[1] * r); });
      for (const [a, c, d] of earClip(sec)) { if (start) b.tri(ids[a], ids[d], ids[c]); else b.tri(ids[a], ids[c], ids[d]); }
    } else if (caps === 'round') {
      const dir = start ? -1 : 1;
      const K = 4;
      let prev = rows[k];
      for (let j = 1; j <= K; j++) {
        const a = (j / K) * (Math.PI / 2), sc = Math.cos(a), off = Math.sin(a) * r * dir;
        const c = vAdd(rg.p, vScale(T[k], off));
        if (j === K) {
          const apex = b.vertex(c[0], c[1], c[2]);
          for (let i = 0; i < m; i++) { if (start) b.tri(apex, prev[i + 1], prev[i]); else b.tri(prev[i], prev[i + 1], apex); }
        } else {
          const row: number[] = [];
          for (let i = 0; i <= m; i++) { const s = sec[i % m]; const P = vAdd(c, vAdd(vScale(rg.N, s[0] * r * sc), vScale(rg.B, s[1] * r * sc))); row.push(b.vertex(P[0], P[1], P[2])); }
          for (let i = 0; i < m; i++) { if (start) b.quad(row[i], row[i + 1], prev[i + 1], prev[i]); else b.quad(prev[i], prev[i + 1], row[i + 1], row[i]); }
          prev = row;
        }
      }
    }
  };
  if (caps !== 'none') { capAt(0, true); capAt(n - 1, false); }
  b.markChunk(o.name ?? 'tube', t0, caps !== 'none');
  b.computeNormals(o.smoothAngle ?? (custom ? 40 : 60), t0);
}

export interface ExtrudeOptions { bevel?: number; smoothAngle?: number; name?: string }
/** Extrude a 2D outline (local XY) along local Z from −depth/2 to +depth/2 with an optional chamfer bevel. */
export function extrudeOutline(b: MeshBuilder, outline: V2[], depth: number, o: ExtrudeOptions = {}) {
  const t0 = b.triangleCount;
  const P = polygonArea(outline) >= 0 ? outline.slice() : outline.slice().reverse();
  const bev = Math.min(o.bevel ?? 0, depth * 0.45);
  const h = depth / 2;
  const layers: { poly: V2[]; z: number }[] = bev > 0
    ? [{ poly: insetPolygon(P, bev), z: -h }, { poly: P, z: -h + bev }, { poly: P, z: h - bev }, { poly: insetPolygon(P, bev), z: h }]
    : [{ poly: P, z: -h }, { poly: P, z: h }];
  const n = P.length;
  const rows = layers.map((L) => {
    const row: number[] = [];
    let u = 0;
    for (let i = 0; i <= n; i++) {
      const q = L.poly[i % n];
      if (i > 0) { const q0 = L.poly[(i - 1) % n]; u += Math.hypot(q[0] - q0[0], q[1] - q0[1]); }
      row.push(b.vertex(q[0], q[1], L.z, 0, 1, 0, u, L.z));
    }
    return row;
  });
  for (let k = 0; k < rows.length - 1; k++) for (let i = 0; i < n; i++) b.quad(rows[k][i], rows[k][i + 1], rows[k + 1][i + 1], rows[k + 1][i]);
  const tris = earClip(P);
  const face = (L: { poly: V2[]; z: number }, front: boolean) => {
    const ids = L.poly.map((q) => b.vertex(q[0], q[1], L.z, 0, 0, front ? 1 : -1, q[0], q[1]));
    for (const [a, c, d] of tris) { if (front) b.tri(ids[a], ids[c], ids[d]); else b.tri(ids[a], ids[d], ids[c]); }
  };
  face(layers[0], false);
  face(layers[layers.length - 1], true);
  b.markChunk(o.name ?? 'extrude', t0, true);
  b.computeNormals(o.smoothAngle ?? 35, t0);
}

/** Thin closed slab on four 3D corners (CCW seen from the outside), extruded inwards by `thickness`. Gear doors, panels. */
export function plate(b: MeshBuilder, q: [V3, V3, V3, V3], thickness: number, name = 'plate') {
  const t0 = b.triangleCount;
  const nrm = vNorm(vCross(vSub(q[1], q[0]), vSub(q[3], q[0])));
  const inner = q.map((p) => vSub(p, vScale(nrm, thickness))) as V3[];
  const all = [...q, ...inner];
  const ids = all.map((p) => b.vertex(p[0], p[1], p[2]));
  const quadF = (a: number, c: number, d: number, e: number) => b.quad(ids[a], ids[c], ids[d], ids[e]);
  quadF(0, 1, 2, 3); quadF(7, 6, 5, 4);
  quadF(0, 4, 5, 1); quadF(1, 5, 6, 2); quadF(2, 6, 7, 3); quadF(3, 7, 4, 0);
  b.markChunk(name, t0, true);
  b.flatShade(t0);
}

export interface WheelOptions {
  radius: number;
  width: number;
  /** Rim (bead) radius, default 0.55 * radius. */
  rimRadius?: number;
  hubRadius?: number;
  segments?: number;
  /** Circumferential tread grooves (default 3). */
  grooves?: number;
  tyreMaterial?: Partial<Material>;
  rimMaterial?: Partial<Material>;
}
/** Wheel centred at the local origin with its axle along local X: tyre (closed torus with grooves), rim, hub + bolts. */
export function wheel(b: MeshBuilder, o: WheelOptions) {
  const R = o.radius, w = o.width, rim = o.rimRadius ?? R * 0.55, hub = o.hubRadius ?? rim * 0.35;
  const seg = o.segments ?? 40;
  b.push().rotateY(Math.PI / 2);
  // tyre: boxy superellipse cross-section in (r, z)
  b.push().setMaterial({ ...MATERIALS.rubber(), ...o.tyreMaterial });
  const rc = (R + rim) / 2, hr = (R - rim) / 2, hw = w / 2;
  const prof: V2[] = [];
  const NP = 28;
  const grooves = o.grooves ?? 3;
  for (let i = 0; i < NP; i++) {
    const a = (i / NP) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    let r = rc + hr * Math.sign(c) * Math.pow(Math.abs(c), 2 / 3.2);
    const z = hw * Math.sign(s) * Math.pow(Math.abs(s), 2 / 2.6);
    if (c > 0.5 && grooves > 0) {
      // grooves on the tread
      const zz = (z / hw + 1) * 0.5 * (grooves + 1);
      const f = zz - Math.round(zz);
      if (Math.round(zz) >= 1 && Math.round(zz) <= grooves && Math.abs(f) < 0.12) r -= hr * 0.12;
    }
    prof.push([r, z]);
  }
  lathe(b, prof, { segments: seg, loop: true, name: 'tyre', smoothAngle: 55 });
  b.pop();
  // rim + hub
  b.push().setMaterial({ ...MATERIALS.aluminium(), ...o.rimMaterial });
  const rimProf: V2[] = [[0, -0.36 * w], [hub, -0.36 * w], [hub * 1.1, -0.24 * w], [rim * 0.9, -0.2 * w], [rim * 1.01, -0.42 * w], [rim * 1.01, 0.42 * w], [rim * 0.9, 0.2 * w], [hub * 1.1, 0.24 * w], [hub, 0.36 * w], [0, 0.36 * w]];
  lathe(b, rimProf, { segments: Math.max(12, seg >> 1), name: 'rim', smoothAngle: 35 });
  for (const side of [-1, 1]) {
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      const x = Math.cos(a) * hub * 0.7, y = Math.sin(a) * hub * 0.7;
      cylinder(b, [x, y, side * 0.36 * w], [x, y, side * (0.36 * w + 0.012)], hub * 0.12, { segments: 6, name: 'bolt' });
    }
  }
  b.pop();
  b.pop();
}

export interface OleoOptions {
  /** Top of the outer cylinder and the axle point (fully extended). */
  top: V3;
  bottom: V3;
  rOuter: number;
  rInner: number;
  /** Compression travel (m). */
  travel: number;
  upperPart: number;
  lowerPart: number;
  /** Direction the torque-link knee points to (default: forward −Z). */
  linkDir?: V3;
  segments?: number;
  /** Paint of the outer cylinder and the torque links (default: mid grey). */
  material?: Partial<Material>;
}
/** Oleo-pneumatic strut: outer cylinder (upperPart), chrome piston (lowerPart, slides by `travel`), scissor torque links. */
export function oleo(b: MeshBuilder, o: OleoOptions) {
  const seg = o.segments ?? 16;
  const d = vNorm(vSub(o.bottom, o.top));
  const L = vLen(vSub(o.bottom, o.top));
  const outerEnd = vAdd(o.top, vScale(d, L * 0.58));
  const pistonTop = vSub(outerEnd, vScale(d, o.travel + 0.03));
  const part0 = b.partIndex;
  b.setPart(o.upperPart);
  b.push().setMaterial(o.material ?? MATERIALS.greyPaint(0.45));
  cylinder(b, o.top, outerEnd, o.rOuter, { segments: seg, name: 'oleo.outer' });
  cylinder(b, vSub(outerEnd, vScale(d, 0.03)), vAdd(outerEnd, vScale(d, 0.005)), o.rOuter * 1.15, { segments: seg, name: 'oleo.collar' });
  b.pop();
  b.setPart(o.lowerPart);
  b.push().setMaterial(MATERIALS.chrome());
  cylinder(b, pistonTop, o.bottom, o.rInner, { segments: seg, name: 'oleo.piston' });
  b.pop();
  // torque links
  const ld = vNorm(o.linkDir ?? [0, 0, -1]);
  const side = vNorm(vCross(d, ld));
  const knee = vAdd(vLerp3(outerEnd, o.bottom, 0.5), vScale(ld, o.rOuter * 2.6));
  const upperA = vAdd(vSub(outerEnd, vScale(d, 0.02)), vScale(ld, o.rOuter));
  const lowerA = vAdd(vSub(o.bottom, vScale(d, 0.04)), vScale(ld, o.rInner));
  // link section scales with the strut (airliner links are forgings ≈ 5 × 9 cm, light-aircraft ones 2.4 × 4 cm)
  const k = Math.max(1, o.rOuter / 0.06);
  const sec: V2[] = [[-0.012 * k, -0.02 * k], [0.012 * k, -0.02 * k], [0.012 * k, 0.02 * k], [-0.012 * k, 0.02 * k]];
  b.push().setMaterial(o.material ?? MATERIALS.greyPaint(0.4));
  b.setPart(o.upperPart);
  tube(b, [upperA, knee], 1, { section: sec, normal: side, name: 'oleo.link.upper' });
  if (k > 1.2) {
    // apex hinge pin and the lug on the outer cylinder
    cylinder(b, vAdd(knee, vScale(side, -0.022 * k)), vAdd(knee, vScale(side, 0.022 * k)), 0.016 * k, { segments: 10, name: 'oleo.link.pin' });
    cylinder(b, vAdd(upperA, vScale(side, -0.03 * k)), vAdd(upperA, vScale(side, 0.03 * k)), 0.018 * k, { segments: 10, name: 'oleo.link.lug' });
  }
  b.setPart(o.lowerPart);
  tube(b, [vAdd(knee, vScale(d, -0.01)), lowerA], 1, { section: sec, normal: side, name: 'oleo.link.lower' });
  if (k > 1.2) cylinder(b, vAdd(lowerA, vScale(side, -0.03 * k)), vAdd(lowerA, vScale(side, 0.03 * k)), 0.018 * k, { segments: 10, name: 'oleo.link.lugLower' });
  b.pop();
  b.setPart(part0);
  return { outerEnd, axis: d };
}
const vLerp3 = (a: V3, c: V3, t: number): V3 => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t];

export interface PropellerOptions {
  blades: number;
  /** Tip radius and blade root radius (m). */
  radius: number;
  rootRadius: number;
  /** Chord (m) as a function of t = 0 (root) .. 1 (tip). */
  chord: (t: number) => number;
  /** Blade angle to the rotation plane (deg) as a function of t. */
  pitch: (t: number) => number;
  /** In-plane sweep of the section (m, + = swept back against rotation – scimitar), function of t. */
  sweep?: (t: number) => number;
  /** Thickness/chord as a function of t. */
  thickness?: (t: number) => number;
  airfoil?: string | Airfoil;
  sections?: number;
  chordPoints?: number;
  /** +1 = clockwise seen from behind (looking forward along −Z), −1 = counter-clockwise. */
  rotation?: 1 | -1;
  /** One part index per blade (default: current part for all). */
  bladeParts?: number[];
}
/**
 * Propeller blades in the local XY plane around the local Z axis (thrust towards −Z, i.e. the nose). Each blade is a
 * closed solid (rounded tip). Position the hub with the builder transform.
 */
export function propeller(b: MeshBuilder, o: PropellerOptions) {
  const af = airfoilFrom(o.airfoil ?? '4412', 61);
  const baseT = Math.max(...af.x.map((x) => { const e = airfoilEval(af, x); return e.yu - e.yl; }));
  const S = Math.max(3, o.sections ?? 14), mm = Math.max(6, o.chordPoints ?? 14);
  const rot = o.rotation ?? 1;
  const part0 = b.partIndex;
  for (let k = 0; k < o.blades; k++) {
    const t0 = b.triangleCount;
    if (o.bladeParts) b.setPart(o.bladeParts[k]);
    const ang = (k / o.blades) * Math.PI * 2;
    b.push().rotateZ(-rot * ang);
    const xs: number[] = [];
    for (let i = 0; i < mm; i++) xs.push(0.5 * (1 - Math.cos((Math.PI * i) / (mm - 1))));
    const rings: V3[][] = [];
    for (let j = 0; j <= S; j++) {
      const t = j / S;
      const tt = Math.min(t, 0.995);
      const r = o.rootRadius + (o.radius - o.rootRadius) * t;
      const c = Math.max(0.01, o.chord(tt) * (j === S ? 0.35 : 1));
      const th = (o.thickness ? o.thickness(tt) : 0.1) / baseT * (j === S ? 0.5 : 1);
      const beta = (o.pitch(tt) * Math.PI) / 180;
      const sw = o.sweep ? o.sweep(tt) : 0;
      const e1: V3 = [rot, 0, 0], e2: V3 = [0, 0, -1];
      const dv: V3 = vAdd(vScale(e1, Math.cos(beta)), vScale(e2, Math.sin(beta)));
      const nv: V3 = vAdd(vScale(e1, -Math.sin(beta)), vScale(e2, Math.cos(beta)));
      const pts: V2[] = [];
      for (let i = mm - 1; i >= 0; i--) { const e = airfoilEval(af, xs[i]); const mid = (e.yu + e.yl) / 2; pts.push([xs[i], i === mm - 1 || i === 0 ? mid : mid + (e.yu - mid) * th]); }
      for (let i = 1; i < mm - 1; i++) { const e = airfoilEval(af, xs[i]); const mid = (e.yu + e.yl) / 2; pts.push([xs[i], mid + (e.yl - mid) * th]); }
      rings.push(pts.map(([x, y]) => vAdd(vAdd(vAdd([0, r, 0], vScale(dv, (0.3 - x) * c)), vScale(nv, y * c)), vScale(e1, -sw))));
    }
    const n = rings[0].length;
    const rows = rings.map((ring, j) => {
      const row: number[] = [];
      for (let i = 0; i <= n; i++) { const p = ring[i % n]; row.push(b.vertex(p[0], p[1], p[2], 0, 1, 0, i / n, j / S)); }
      return row;
    });
    for (let j = 0; j < S; j++) for (let i = 0; i < n; i++) b.quad(rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]);
    // root cap (flat) and tip cap (fan to centre point slightly outboard)
    const capRing = (j: number, start: boolean) => {
      const ring = rings[j];
      let cx = 0, cy = 0, cz = 0;
      for (const p of ring) { cx += p[0]; cy += p[1]; cz += p[2]; }
      const cId = b.vertex(cx / n, cy / n + (start ? 0 : 0.012), cz / n);
      const ids = ring.map((p) => b.vertex(p[0], p[1], p[2]));
      for (let i = 0; i < n; i++) { if (start) b.tri(cId, ids[(i + 1) % n], ids[i]); else b.tri(ids[i], ids[(i + 1) % n], cId); }
    };
    capRing(0, true);
    capRing(S, false);
    b.pop();
    b.markChunk('prop.blade' + k, t0, true);
    b.computeNormals(55, t0);
  }
  b.setPart(part0);
}

/** Ogive spinner along local −Z: base radius at z = 0, tip at z = −length (closed with a back plate). */
export function spinner(b: MeshBuilder, radius: number, length: number, segments = 32, bluntness = 0.12) {
  // bluntness: radius (fraction of `radius`) kept near the tip so the point is not needle-sharp
  const prof: V2[] = [[0, -length]];
  const K = 12;
  for (let k = 1; k <= K; k++) {
    const t = k / K; // 0 tip .. 1 base
    const r = radius * Math.pow(Math.sin((t * Math.PI) / 2), 0.85);
    prof.push([Math.max(r, bluntness * radius * 0.1), -length * (1 - t)]);
  }
  prof.push([0, 0]);
  lathe(b, prof, { segments, name: 'spinner', smoothAngle: 60 });
}

export interface CanopyStation { z: number; halfWidth: number; sillY: number; height: number; exponent?: number }
export interface CanopyOptions {
  stations: CanopyStation[];
  /** Points across the arc (default 28) and subdivisions between stations (default 4). */
  ring?: number;
  segments?: number;
  /** Frame bows at these z (width along z, thickness outward). */
  frames?: { z: number; width: number; thickness: number }[];
  /** Sill rails along both sides. */
  rails?: { width: number; thickness: number };
  frameMaterial?: Partial<Material>;
  glassPart?: number;
}
/**
 * Bubble canopy: open lofted glass sheet (into `glass`, normals outward) plus frame bows and sill rails (into `b`).
 * Returns the glass loft (ringAt(z) gives the arc for placing more hardware).
 */
export function canopy(b: MeshBuilder, glass: MeshBuilder, o: CanopyOptions): LoftResult {
  const ring = o.ring ?? 28;
  if (o.glassPart !== undefined) glass.setPart(o.glassPart);
  const res = loft(glass, o.stations.map((s) => ({ z: s.z, profile: arcProfile(s.halfWidth * 2, Math.max(0.004, s.height), s.exponent ?? 2.2, ring, s.sillY) })), { open: true, segments: o.segments ?? 4, name: 'canopy.glass', smoothAngle: 70 });
  b.push();
  if (o.frameMaterial) b.setMaterial(o.frameMaterial);
  for (const f of o.frames ?? []) {
    const arc = res.ringAt(f.z).map(([x, y]) => [x, y, f.z] as V3);
    // offset slightly outward so the frame sits on the glass
    const sec: V2[] = [[-f.width / 2, -f.thickness * 0.3], [f.width / 2, -f.thickness * 0.3], [f.width / 2, f.thickness * 0.7], [-f.width / 2, f.thickness * 0.7]];
    tube(b, arc, 1, { section: sec.map(([x, y]) => [x, -y] as V2), normal: [0, 0, 1], name: 'canopy.frame' });
  }
  if (o.rails) {
    for (const side of [1, -1]) {
      const path = o.stations.map((s) => [side * s.halfWidth, s.sillY, s.z] as V3);
      const w = o.rails.width, t = o.rails.thickness;
      tube(b, path, 1, { section: [[-w / 2, -t / 2], [w / 2, -t / 2], [w / 2, t / 2], [-w / 2, t / 2]], normal: [0, 1, 0], name: 'canopy.rail' });
    }
  }
  b.pop();
  return res;
}

export interface IntakeOptions {
  width: number;
  height: number;
  exponent?: number;
  /** Lip tube radius. */
  lip: number;
  /** Duct depth (m) behind the lip. */
  depth: number;
  segments?: number;
  ductMaterial?: Partial<Material>;
}
/** Intake: rounded lip ring around a superellipse opening facing local −Z, with a dark inward-facing duct. */
export function intakeLip(b: MeshBuilder, o: IntakeOptions) {
  const n = o.segments ?? 32;
  const rim = superellipse({ width: o.width, height: o.height, nTop: o.exponent ?? 2.5, nBottom: o.exponent ?? 2.5, n });
  // lip: torus-like sweep of a circle around the rim (closed)
  const t0 = b.triangleCount;
  const K = 10;
  const rows: number[][] = [];
  for (let i = 0; i <= n; i++) {
    const p = rim[i % n], q = rim[(i + 1) % n], pr = rim[(i + n - 1) % n];
    const tx = q[0] - pr[0], ty = q[1] - pr[1];
    const tl = Math.hypot(tx, ty) || 1;
    const ox = ty / tl, oy = -tx / tl; // outward for CCW rim
    const row: number[] = [];
    for (let k = 0; k <= K; k++) {
      const a = (k / K) * Math.PI * 2;
      const rr = Math.cos(a) * o.lip, zz = Math.sin(a) * o.lip;
      row.push(b.vertex(p[0] + ox * rr, p[1] + oy * rr, zz));
    }
    rows.push(row);
  }
  for (let i = 0; i < n; i++) for (let k = 0; k < K; k++) b.quad(rows[i][k], rows[i][k + 1], rows[i + 1][k + 1], rows[i + 1][k]);
  b.markChunk('intake.lip', t0, true);
  b.computeNormals(70, t0);
  // duct (inward facing open tube + dark back plate)
  b.push().setMaterial({ ...MATERIALS.blackMatte(), ...o.ductMaterial });
  const t1 = b.triangleCount;
  const inner = rim.map(([x, y]) => [x * 0.98, y * 0.98] as V2);
  loft(b, [{ z: 0, profile: inner }, { z: o.depth, profile: inner.map(([x, y]) => [x * 0.8, y * 0.8] as V2) }], { segments: 2, start: { type: 'none' }, end: { type: 'flat' }, name: 'intake.duct', smoothAngle: 60 });
  b.flipRange(t1, b.triangleCount);
  b.chunks[b.chunks.length - 1].closed = false;
  b.pop();
}

export interface FilletOptions {
  /** Junction line (where the two surfaces meet). */
  path: V3[];
  /** Direction along surface A away from the junction (e.g. up the fuselage side), per point or constant. */
  dirA: V3 | V3[];
  /** Direction along surface B away from the junction (e.g. outboard along the wing). */
  dirB: V3 | V3[];
  radius: number | number[];
  segments?: number;
}
/** Concave blending strip (quarter-circle saddle) between two surfaces – wing/fuselage and fin/fuselage fairings. Open surface. */
export function fillet(b: MeshBuilder, o: FilletOptions) {
  const t0 = b.triangleCount;
  const seg = o.segments ?? 6;
  const rows: number[][] = [];
  let along = 0;
  o.path.forEach((P, k) => {
    if (k > 0) along += vLen(vSub(P, o.path[k - 1]));
    const A = vNorm(Array.isArray(o.dirA[0]) ? (o.dirA as V3[])[k] : (o.dirA as V3));
    const B = vNorm(Array.isArray(o.dirB[0]) ? (o.dirB as V3[])[k] : (o.dirB as V3));
    const r = typeof o.radius === 'number' ? o.radius : o.radius[k];
    const C = vAdd(P, vAdd(vScale(A, r), vScale(B, r)));
    const row: number[] = [];
    for (let i = 0; i <= seg; i++) {
      const ph = (i / seg) * (Math.PI / 2);
      const Q = vSub(C, vAdd(vScale(B, r * Math.cos(ph)), vScale(A, r * Math.sin(ph))));
      const nn = vNorm(vSub(C, Q));
      row.push(b.vertex(Q[0], Q[1], Q[2], nn[0], nn[1], nn[2], (i / seg) * r * 1.57, along));
    }
    rows.push(row);
  });
  // orientation: face normal should point towards the fillet centre
  for (let k = 0; k < rows.length - 1; k++) for (let i = 0; i < seg; i++) b.quad(rows[k][i], rows[k][i + 1], rows[k + 1][i + 1], rows[k + 1][i]);
  // fix winding against the analytic normals
  const ix = b.idx, p = b.pos, nr = b.nrm;
  let agree = 0;
  for (let t = t0; t < b.triangleCount; t++) {
    const a = ix[t * 3], c = ix[t * 3 + 1], d = ix[t * 3 + 2];
    const fnv = vCross(vSub([p[c * 3], p[c * 3 + 1], p[c * 3 + 2]], [p[a * 3], p[a * 3 + 1], p[a * 3 + 2]]), vSub([p[d * 3], p[d * 3 + 1], p[d * 3 + 2]], [p[a * 3], p[a * 3 + 1], p[a * 3 + 2]]));
    agree += Math.sign(vDot(fnv, [nr[a * 3], nr[a * 3 + 1], nr[a * 3 + 2]]));
  }
  if (agree < 0) for (let t = t0; t < b.triangleCount; t++) { const q = ix[t * 3 + 1]; ix[t * 3 + 1] = ix[t * 3 + 2]; ix[t * 3 + 2] = q; }
  b.markChunk('fillet', t0, false);
}
