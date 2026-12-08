// Parts shared by several cockpits: control stick, rudder pedals, mirrors, lever helpers, smoothing.
import { capsule, cylinder, sphere, tube } from '../../lib/primitives';
import type { Material, RGB } from '../../lib/meshBuilder';
import { mHinge, mIdentity, mMul, mTranslation, type M4, type V3 } from '../../lib/xform';
import type { AtlasRect } from '../atlas';
import { addNeedle, box, mat, needleBone, rbox, roundGauge, type CockpitBuilder, type Panel } from '../geom';
import type { CockpitAnimCtx } from '../model';

export const DEG = Math.PI / 180;
const tA = mIdentity(), tB = mIdentity();

/** Exponential smoothing of a named value kept in the animation context. */
export function smoothed(c: CockpitAnimCtx, key: string, target: number, tau: number): number {
  const t = Number.isFinite(target) ? target : 0;
  const cur = c.smooth[key];
  if (cur === undefined || !Number.isFinite(cur)) { c.smooth[key] = t; return t; }
  const v = cur + (t - cur) * (1 - Math.exp(-Math.max(0, c.dt) / tau));
  c.smooth[key] = v;
  return v;
}
export const clamp = (x: number, lo: number, hi: number) => (Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : lo);

/** Centre stick with a fighter-style grip. Returns the bone index. */
export function stick(cb: CockpitBuilder, name: string, base: V3, height: number, o: { pitchDeg?: number; rollDeg?: number; boot?: number; grip?: RGB } = {}) {
  const pMax = (o.pitchDeg ?? 14) * DEG, rMax = (o.rollDeg ?? 12) * DEG;
  const bone = cb.bone(name, (c, out) => {
    const p = smoothed(c, name + '.p', clamp(c.s.controls?.pitch ?? 0, -1, 1), 0.06);
    const r = smoothed(c, name + '.r', clamp(c.s.controls?.roll ?? 0, -1, 1), 0.06);
    mHinge(tA, base, [0, 0, 1], -r * rMax);
    mHinge(tB, base, [1, 0, 0], p * pMax);
    mMul(out, tA, tB);
  });
  const b = cb.full;
  b.push().setPart(bone);
  const top: V3 = [base[0], base[1] + height * 0.72, base[2] + 0.03];
  b.setMaterial(mat.metal([0.25, 0.25, 0.26], 0.4));
  cylinder(b, base, top, 0.0125, { segments: 10 });
  // grip: slanted capsule with finger grooves, trigger, hat switch, pinky lever
  const g0: V3 = [top[0], top[1] - 0.01, top[2]], g1: V3 = [base[0], base[1] + height, base[2] + 0.055];
  b.setMaterial(mat.plastic(o.grip ?? [0.03, 0.03, 0.032], 0.6));
  capsule(b, g0, g1, 0.019, 12, 0.022);
  for (let i = 0; i < 3; i++) {
    const t = 0.2 + i * 0.22;
    const p: V3 = [g0[0], g0[1] + (g1[1] - g0[1]) * t, g0[2] + (g1[2] - g0[2]) * t - 0.017];
    sphere(b, p, [0.017, 0.007, 0.008], 8);
  }
  b.setMaterial(mat.plastic([0.08, 0.08, 0.085], 0.4));
  box(b, g1[0] - 0.006, g1[1] - 0.05, g1[2] - 0.03, g1[0] + 0.006, g1[1] - 0.02, g1[2] - 0.018); // trigger
  b.setMaterial(mat.metal([0.5, 0.5, 0.52], 0.3));
  cylinder(b, [g1[0], g1[1] + 0.015, g1[2] + 0.005], [g1[0], g1[1] + 0.026, g1[2] + 0.012], 0.006, { segments: 8 }); // trim hat
  b.setMaterial(mat.paint([0.5, 0.04, 0.03], 0.5));
  cylinder(b, [g1[0] + 0.012, g1[1] + 0.006, g1[2] + 0.012], [g1[0] + 0.016, g1[1] + 0.014, g1[2] + 0.02], 0.005, { segments: 8 }); // weapon release
  b.setMaterial(mat.plastic([0.05, 0.05, 0.05], 0.5));
  box(b, g0[0] - 0.004, g0[1] + 0.005, g0[2] - 0.028, g0[0] + 0.004, g0[1] + 0.03, g0[2] - 0.019); // pinky lever
  b.pop();
  // rubber boot (static)
  const r0 = o.boot ?? 0.06;
  cb.both((bb, low) => {
    bb.setMaterial(mat.rubber());
    const prof: [number, number][] = [];
    for (let i = 0; i <= (low ? 2 : 5); i++) { const t = i / (low ? 2 : 5); prof.push([r0 * (1 - t * 0.7) * (1 + 0.08 * Math.sin(t * Math.PI * 4)), t * 0.07]); }
    bb.push().translate(base[0], base[1] - 0.02, base[2]).rotate([1, 0, 0], -Math.PI / 2);
    // lathe along local z (rotated to body +y)
    tube(bb, prof.map(([, h]) => [0, 0, h] as V3), prof.map(([r]) => r), { segments: low ? 8 : 16, caps: 'flat' });
    bb.pop();
  });
  return bone;
}

/** Pair of rudder pedals (translating fore/aft with yaw input). */
export function pedals(cb: CockpitBuilder, name: string, xs: [number, number], y: number, z: number, o: { travel?: number; color?: RGB; w?: number; h?: number; arm?: number } = {}) {
  const travel = o.travel ?? 0.045, w = o.w ?? 0.075, h = o.h ?? 0.11, arm = o.arm ?? 0.08;
  for (const [k, x] of xs.entries()) {
    const sign = k === 0 ? 1 : -1; // left pedal goes aft (+z) with right rudder
    const bone = cb.bone(`${name}.${k}`, (c, out) => {
      const yv = smoothed(c, name + '.yaw', clamp(c.s.controls?.yaw ?? 0, -1, 1), 0.08);
      mTranslation(out, 0, 0, sign * yv * travel);
    });
    cb.full.push().setPart(bone);
    const b = cb.full;
    b.setMaterial(mat.metal(o.color ?? [0.3, 0.3, 0.31], 0.45));
    b.push().translate(x, y, z).rotate([1, 0, 0], -0.35);
    rbox(b, 0, 0, w, h, -0.006, 0.006, 0.01, 0.002, 2);
    b.setMaterial(mat.rubber());
    for (let i = 0; i < 4; i++) box(b, -w / 2 + 0.008, -h / 2 + 0.015 + i * 0.025, 0.006, w / 2 - 0.008, -h / 2 + 0.022 + i * 0.025, 0.009);
    b.pop();
    b.setMaterial(mat.metal([0.35, 0.35, 0.36], 0.4));
    cylinder(b, [x, y - h * 0.3, z - 0.025], [x, y - h * 0.3 - arm * 0.6, z - 0.025 - arm * 0.8], 0.01, { segments: 8 });
    b.pop();
  }
}

/** Rear-view mirror: housing + reflective face (normal towards the pilot). */
export function mirror(cb: CockpitBuilder, c: V3, normal: V3, w: number, h: number, bracketTo?: V3) {
  const b = cb.full;
  const n = normal, up: V3 = [0, 1, 0];
  const x: V3 = [up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]];
  const xl = Math.hypot(...x) || 1;
  const X: V3 = [x[0] / xl, x[1] / xl, x[2] / xl];
  const Y: V3 = [n[1] * X[2] - n[2] * X[1], n[2] * X[0] - n[0] * X[2], n[0] * X[1] - n[1] * X[0]];
  b.push().basis(c, X, Y, n);
  b.setMaterial(mat.plastic([0.03, 0.03, 0.033], 0.5));
  rbox(b, 0, 0, w + 0.01, h + 0.01, -0.018, 0, 0.008, 0.002, 3);
  // silvered glass: ≈ 60 % reflectance, slightly blue-grey (no pure-white blob)
  b.setMaterial({ color: [0.56, 0.58, 0.6], roughness: 0.05, metallic: 1, emissive: 0, livery: 0 });
  rbox(b, 0, 0, w, h, 0, 0.0015, Math.min(0.006, h * 0.3), 0.0005, 3);
  b.pop();
  if (bracketTo) {
    b.push().setMaterial(mat.metal([0.2, 0.2, 0.21], 0.4));
    cylinder(b, c, bracketTo, 0.005, { segments: 6 });
    b.pop();
  }
}

/** Lever bone hinged about `axis` through `pivot`, angle(c) in radians. */
export function leverBone(cb: CockpitBuilder, name: string, pivot: V3, axis: V3, angle: (c: CockpitAnimCtx) => number) {
  return cb.bone(name, (c, out) => { mHinge(out, pivot, axis, angle(c)); });
}
/** Bone translating along `dir` by dist(c) metres. */
export function slideBone(cb: CockpitBuilder, name: string, dir: V3, dist: (c: CockpitAnimCtx) => number) {
  return cb.bone(name, (c, out) => { const d = dist(c); mTranslation(out, dir[0] * d, dir[1] * d, dir[2] * d); });
}

/** Yellow/black striped ejection handle loop between the knees. */
export function ejectionHandle(cb: CockpitBuilder, c: V3, width = 0.12) {
  const b = cb.full;
  const path: V3[] = [];
  for (let i = 0; i <= 10; i++) { const a = Math.PI * (i / 10); path.push([c[0] - Math.cos(a) * width / 2, c[1] + Math.sin(a) * 0.05, c[2]]); }
  for (let s = 0; s < 10; s++) {
    b.push().setMaterial(s % 2 === 0 ? mat.paint([0.6, 0.45, 0.02], 0.5) : mat.paint([0.02, 0.02, 0.02], 0.5));
    tube(b, [path[s], path[s + 1]], 0.008, { segments: 8, caps: s === 0 || s === 9 ? 'round' : 'none' });
    b.pop();
  }
}

export type { Material, M4 };

/**
 * Attitude indicator: fixed bank-scale ring (static atlas, cut centre), drum card (pitch) inside a roll bone,
 * sky pointer on the roll bone, fixed orange aircraft symbol, cover glass. Returns [rollBone, pitchBone].
 */
export function attitudeIndicator(p: Panel, name: string, u: number, v: number, r: number, card: AtlasRect, ring: AtlasRect, o: { symbol?: RGB } = {}) {
  const cb = p.cb;
  const g = roundGauge(p, u, v, r, ring, { depth: 0.005, glass: true });
  const axis = p.normal, ctr = p.point(u, v, 0);
  const rollBone = cb.bone(name + '.roll', (c, out) => { mHinge(out, ctr, axis, c.inst.att.roll); });
  const Rd = (0.72 * r) / Math.sin(28 * DEG);
  const zc = -0.008 - Rd;
  const piv = p.point(u, v, zc);
  const pitchBone = cb.bone(name + '.pitch', (c, out) => {
    const pitch = clamp(c.inst.att.pitch, -1.45, 1.45);
    mHinge(out, piv, p.right, pitch);
  }, rollBone);
  const b = cb.full;
  p.push(b);
  // drum card
  b.setPart(pitchBone).setMaterial(mat.tex(false, 0.5));
  b.push().translate(u, v, zc);
  const hw = 0.8 * r, n = 28;
  const ids: number[][] = [];
  for (let i = 0; i <= n; i++) {
    const ph = (-62 + (124 * i) / n) * DEG; // card printed over ±60°; keeps the drum ≤ 0.53·Rd deep
    const t = Math.min(1, Math.max(0, (60 - ph / DEG) / 120));
    const vv = card.v0 + (card.v1 - card.v0) * (0.002 + t * 0.996);
    const row: number[] = [];
    for (let j = 0; j <= 2; j++) {
      const x = -hw + j * hw;
      row.push(b.vertex(x, Rd * Math.sin(ph), Rd * Math.cos(ph), 0, Math.sin(ph), Math.cos(ph), card.u0 + ((card.u1 - card.u0) * j) / 2, vv));
    }
    ids.push(row);
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) b.quad(ids[i][j], ids[i][j + 1], ids[i + 1][j + 1], ids[i + 1][j]);
  b.pop();
  // sky pointer (white triangle) on the roll bone
  b.setPart(rollBone).setMaterial(mat.paint([0.9, 0.9, 0.88], 0.5));
  b.push().translate(u, v + 0.6 * r, -0.0065);
  b.vertex(0, 0.09 * r, 0, 0, 0, 1); b.vertex(-0.07 * r, -0.03 * r, 0, 0, 0, 1); b.vertex(0.07 * r, -0.03 * r, 0, 0, 0, 1);
  const k = b.vertexCount; b.tri(k - 2, k - 1, k - 3);
  b.pop();
  // fixed aircraft symbol
  b.setPart(0).setMaterial(mat.paint(o.symbol ?? [0.9, 0.38, 0.02], 0.45));
  b.push().translate(u, v, -0.0045);
  box(b, -0.55 * r, -0.025 * r, 0, -0.2 * r, 0.025 * r, 0.0015);
  box(b, 0.2 * r, -0.025 * r, 0, 0.55 * r, 0.025 * r, 0.0015);
  box(b, -0.2 * r, -0.12 * r, 0, -0.16 * r, 0.025 * r, 0.0015);
  box(b, 0.16 * r, -0.12 * r, 0, 0.2 * r, 0.025 * r, 0.0015);
  sphere(b, [0, 0, 0.001], 0.04 * r, 8);
  box(b, -0.012 * r, -0.72 * r, -0.002, 0.012 * r, -0.12 * r, 0.0005);
  b.pop();
  b.pop();
  void g;
  return [rollBone, pitchBone] as const;
}

/** Dial with needles: face texture, needle bones. `needles`: [angle(c) rad clockwise from 12 o'clock, length, width, colour?]. */
export function dialGauge(p: Panel, name: string, u: number, v: number, r: number, face: AtlasRect, needles: [(c: CockpitAnimCtx) => number, number, number, RGB?][], o: { depth?: number; tail?: number; pivot?: [number, number] } = {}) {
  const g = roundGauge(p, u, v, r, face, { depth: o.depth ?? 0.012 });
  const [pu, pv] = o.pivot ?? [u, v];
  const ctr = p.point(pu, pv, 0);
  needles.forEach(([ang, len, wid, col], i) => {
    const bone = needleBone(p.cb, `${name}.n${i}`, ctr, p.normal, ang);
    addNeedle(p, bone, pu, pv, g.faceZ + 0.0015 + i * 0.0012, len * r, wid * r, (o.tail ?? 0.18) * r, col, i === needles.length - 1);
  });
  return g;
}
