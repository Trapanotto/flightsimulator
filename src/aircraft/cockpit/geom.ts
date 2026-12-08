// Cockpit construction kit: builder (meshes, bones, atlases, displays), textured panels with painted
// legends/cut-outs, and small procedural parts (bezels, knobs, toggles, needles, levers, gauges).
import { cylinder, extrudeOutline, lathe, sphere, tube } from '../lib/primitives';
import { MeshBuilder, type Material, type RGB } from '../lib/meshBuilder';
import { mHinge, mMul, mTranslation, vAdd, vCross, vNorm, vScale, type M4, type V2, type V3 } from '../lib/xform';
import { Atlas, type AtlasRect, type Painter } from './atlas';
import type { Ctx2D } from './ctx';
import type { DisplayPainter } from './data';
import { base, cut, unlit, wear } from './dials';
import { font, rng } from './draw';
import { MODE, type CockpitAnimCtx, type CockpitBone, type DisplayDef } from './model';

// ---------------------------------------------------------------- materials
export const mat = {
  crackle: (c: RGB = [0.028, 0.028, 0.03]): Partial<Material> => ({ color: c, roughness: 0.7, metallic: 0, emissive: 0, livery: MODE.CRACKLE }),
  plastic: (c: RGB = [0.035, 0.035, 0.038], r = 0.55): Partial<Material> => ({ color: c, roughness: r, metallic: 0, emissive: 0, livery: MODE.PLAIN }),
  metal: (c: RGB = [0.6, 0.6, 0.62], r = 0.35): Partial<Material> => ({ color: c, roughness: r, metallic: 1, emissive: 0, livery: MODE.PLAIN }),
  rubber: (): Partial<Material> => ({ color: [0.02, 0.02, 0.021], roughness: 0.9, metallic: 0, emissive: 0, livery: MODE.PLAIN }),
  paint: (c: RGB, r = 0.5): Partial<Material> => ({ color: c, roughness: r, metallic: 0, emissive: 0, livery: MODE.PLAIN }),
  fabric: (c: RGB): Partial<Material> => ({ color: c, roughness: 0.95, metallic: 0, emissive: 0, livery: MODE.CRACKLE }),
  tex: (crackle = false, rough = 0.6): Partial<Material> => ({ color: [1, 1, 1], roughness: rough, metallic: 0, emissive: 0, livery: crackle ? MODE.STATIC_CRACKLE : MODE.STATIC }),
  display: (): Partial<Material> => ({ color: [1, 1, 1], roughness: 0.15, metallic: 0, emissive: 0, livery: MODE.DISPLAY }),
  displayLit: (): Partial<Material> => ({ color: [1, 1, 1], roughness: 0.5, metallic: 0, emissive: 0, livery: MODE.DISPLAY_LIT }),
  lamp: (): Partial<Material> => ({ color: [1, 1, 1], roughness: 0.25, metallic: 0, emissive: 0, livery: MODE.LAMP }),
  glass: (): Partial<Material> => ({ color: [0.05, 0.06, 0.06], roughness: 0.05, metallic: 0, emissive: 0, livery: 0 }),
};

// ---------------------------------------------------------------- builder
export class CockpitBuilder {
  readonly full = new MeshBuilder();
  readonly low = new MeshBuilder();
  readonly glass = new MeshBuilder();
  hudMesh: MeshBuilder | null = null;
  readonly bones: CockpitBone[] = [{ name: 'root', parent: -1 }];
  readonly stat: Atlas;
  readonly disp: Atlas;
  readonly displays: DisplayDef[] = [];
  constructor(statW = 4096, statH = 4096, dispW = 2048, dispH = 2048) {
    this.stat = new Atlas('static', statW, statH, 6);
    this.disp = new Atlas('display', dispW, dispH, 4);
    for (const b of [this.full, this.low, this.glass]) b.degenerateEps = 1e-14;
  }
  /** Add a bone; returns its index (use with MeshBuilder.setPart). */
  bone(name: string, animate?: CockpitBone['animate'], parent = 0): number {
    if (this.bones.length >= 64) throw new Error('cockpit: too many bones');
    this.bones.push({ name, parent, animate });
    return this.bones.length - 1;
  }
  /** Run `fn` on the full and the low-detail mesh (low detail: all parts static). */
  both(fn: (b: MeshBuilder, low: boolean) => void) {
    this.full.push(); fn(this.full, false); this.full.pop();
    this.low.push(); this.low.setPart(0); fn(this.low, true); this.low.pop();
  }
  display(name: string, w: number, h: number, paint: DisplayPainter, hz = 20): AtlasRect {
    const rect = this.disp.alloc(name, w, h);
    this.displays.push({ name, rect, paint, hz });
    return rect;
  }
  staticRect(name: string, w: number, h: number, paint: Painter): AtlasRect {
    return this.stat.alloc(name, w, h, paint);
  }
}

// ---------------------------------------------------------------- frames
export interface Frame { o: V3; x: V3; y: V3; z: V3 }
/** Frame with right `x`, up `y` (orthogonalised), normal z = x × y (towards the pilot for a panel facing aft). */
export function frame(o: V3, x: V3, y: V3): Frame {
  const X = vNorm(x);
  const Z = vNorm(vCross(X, y));
  const Y = vCross(Z, X);
  return { o, x: X, y: Y, z: Z };
}
export const fpoint = (f: Frame, u: number, v: number, w = 0): V3 => vAdd(f.o, vAdd(vScale(f.x, u), vAdd(vScale(f.y, v), vScale(f.z, w))));
export const pushFrame = (b: MeshBuilder, f: Frame) => b.push().basis(f.o, f.x, f.y, f.z);
/** Panel frame tilted back by `tiltDeg` (top away from the pilot) around a horizontal axis, facing +Z (aft). */
export function panelFrame(o: V3, tiltDeg = 0, yawDeg = 0, rollDeg = 0): Frame {
  // tilt (top away from the pilot), then roll about the face normal, then yaw about body +Y
  // (positive yaw turns the face normal towards +X; a right-hand side panel facing inboard uses negative yaw).
  const t = (tiltDeg * Math.PI) / 180, yw = (yawDeg * Math.PI) / 180, r = (rollDeg * Math.PI) / 180;
  let x: V3 = [1, 0, 0];
  let y: V3 = [0, Math.cos(t), -Math.sin(t)];
  if (r !== 0) {
    const c = Math.cos(r), s = Math.sin(r);
    const nx: V3 = vAdd(vScale(x, c), vScale(y, s));
    const ny: V3 = vAdd(vScale(y, c), vScale(x, -s));
    x = nx; y = ny;
  }
  if (yw !== 0) {
    const c = Math.cos(yw), s = Math.sin(yw);
    const rot = (v: V3): V3 => [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
    x = rot(x); y = rot(y);
  }
  return frame(o, x, y);
}

// ---------------------------------------------------------------- basic shapes (local coordinates)
/** Axis-aligned box, flat shaded, closed. */
export function box(b: MeshBuilder, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
  const t0 = b.triangleCount;
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const faces: [number, number, number, number, V3][] = [
    [4, 5, 6, 7, [0, 0, 1]], [1, 0, 3, 2, [0, 0, -1]], [5, 1, 2, 6, [1, 0, 0]], [0, 4, 7, 3, [-1, 0, 0]], [7, 6, 2, 3, [0, 1, 0]], [0, 1, 5, 4, [0, -1, 0]],
  ];
  for (const [a, c, d, e, n] of faces) {
    const ids = [a, c, d, e].map((i) => b.vertex(v[i][0], v[i][1], v[i][2], n[0], n[1], n[2], v[i][0] + v[i][2], v[i][1] + v[i][2]));
    b.quad(ids[0], ids[1], ids[2], ids[3]);
  }
  b.markChunk('box', t0, true);
}

/** Rounded-rectangle outline (CCW) centred at (cx,cy). */
export function rrect(cx: number, cy: number, w: number, h: number, r: number, seg = 3): V2[] {
  r = Math.max(0, Math.min(r, w / 2 - 1e-5, h / 2 - 1e-5));
  const out: V2[] = [];
  const corners: [number, number, number][] = [[cx + w / 2 - r, cy - h / 2 + r, -Math.PI / 2], [cx + w / 2 - r, cy + h / 2 - r, 0], [cx - w / 2 + r, cy + h / 2 - r, Math.PI / 2], [cx - w / 2 + r, cy - h / 2 + r, Math.PI]];
  for (const [x, y, a0] of corners) {
    if (r <= 0) { out.push([x, y]); continue; }
    for (let i = 0; i <= seg; i++) { const a = a0 + (i / seg) * (Math.PI / 2); out.push([x + Math.cos(a) * r, y + Math.sin(a) * r]); }
  }
  return out;
}

/** Rounded, bevelled block: outline in XY centred at (cx,cy), from z0 to z1. */
export function rbox(b: MeshBuilder, cx: number, cy: number, w: number, h: number, z0: number, z1: number, r = 0.004, bevel = 0.0015, seg = 3) {
  b.push().translate(0, 0, (z0 + z1) / 2);
  extrudeOutline(b, rrect(cx, cy, w, h, r, seg), Math.abs(z1 - z0), { bevel, name: 'rbox', smoothAngle: 50 });
  b.pop();
}

/** Textured rectangle facing +Z (u0/v0 at the top-left). */
export function texQuad(b: MeshBuilder, x0: number, y0: number, x1: number, y1: number, z: number, r: AtlasRect, sub?: [number, number, number, number]) {
  let u0 = r.u0, v0 = r.v0, u1 = r.u1, v1 = r.v1;
  if (sub) { const du = u1 - u0, dv = v1 - v0; u0 = r.u0 + du * sub[0]; u1 = r.u0 + du * sub[2]; v0 = r.v0 + dv * sub[1]; v1 = r.v0 + dv * sub[3]; }
  const a = b.vertex(x0, y0, z, 0, 0, 1, u0, v1);
  const c = b.vertex(x1, y0, z, 0, 0, 1, u1, v1);
  const d = b.vertex(x1, y1, z, 0, 0, 1, u1, v0);
  const e = b.vertex(x0, y1, z, 0, 0, 1, u0, v0);
  b.tri(a, c, d); b.tri(a, d, e);
}

/** Textured disc facing +Z; the square atlas rect maps onto the circle's bounding square. */
export function texDisc(b: MeshBuilder, cx: number, cy: number, z: number, r: number, rect: AtlasRect, seg = 32) {
  const uc = (rect.u0 + rect.u1) / 2, vc = (rect.v0 + rect.v1) / 2, ur = (rect.u1 - rect.u0) / 2, vr = (rect.v1 - rect.v0) / 2;
  const c = b.vertex(cx, cy, z, 0, 0, 1, uc, vc);
  const ids: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    ids.push(b.vertex(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z, 0, 0, 1, uc + Math.cos(a) * ur, vc - Math.sin(a) * vr));
  }
  for (let i = 0; i < seg; i++) b.tri(c, ids[i], ids[i + 1]);
}

/** Open cylinder wall around the local Z axis at (cx,cy) from z0 (front) to z1 (back), normals facing inwards. */
export function can(b: MeshBuilder, cx: number, cy: number, r: number, z0: number, z1: number, seg = 28) {
  b.push().translate(cx, cy, 0);
  // lathe faces outward when z increases along the profile → go from front (higher z) to back for inward faces
  const zf = Math.max(z0, z1), zb = Math.min(z0, z1);
  lathe(b, [[r, zf], [r, zb]], { segments: seg, closed: false, name: 'can', smoothAngle: 80 });
  b.pop();
  // flip to face inward: lathe with decreasing z faces inward already for an open profile
}

/** Cylinder along local Z at (cx,cy). */
export function cylZ(b: MeshBuilder, cx: number, cy: number, z0: number, z1: number, r: number, seg = 16, r2?: number) {
  cylinder(b, [cx, cy, z0], [cx, cy, z1], r, { segments: seg, r2 });
}

/** Knurled knob protruding along +Z from z0 with a white index line. */
export function knob(b: MeshBuilder, cx: number, cy: number, z0: number, r: number, h: number, ridges = 18, index = true) {
  const sec: V2[] = [];
  const n = ridges * 2;
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; const rr = i % 2 === 0 ? 1 : 0.9; sec.push([Math.cos(a) * r * rr, Math.sin(a) * r * rr]); }
  b.push().setMaterial(mat.plastic([0.025, 0.025, 0.027], 0.5));
  tube(b, [[cx, cy, z0], [cx, cy, z0 + h]], 1, { section: sec, caps: 'flat', normal: [1, 0, 0], name: 'knob', smoothAngle: 30 });
  if (index) {
    b.setMaterial(mat.paint([0.85, 0.85, 0.82], 0.5));
    box(b, cx - r * 0.08, cy + r * 0.2, z0 + h, cx + r * 0.08, cy + r * 0.92, z0 + h + 0.0006);
  }
  b.pop();
}

/** Bat tilt of a toggle switch (rad) in each position. */
export const TOGGLE_TILT = 0.38;

/**
 * Toggle switch: hex bushing (with locking nut ring) + chrome bat tilted up (state true) or down. With `batPart`
 * the bat is put on that bone (animated switches are built in the up position, see switchRow).
 */
export function toggle(b: MeshBuilder, cx: number, cy: number, z0: number, up = true, size = 1, batPart?: number) {
  b.push().setMaterial(mat.metal([0.55, 0.55, 0.57], 0.3));
  cylinder(b, [cx, cy, z0], [cx, cy, z0 + 0.0015 * size], 0.0068 * size, { segments: 12 });
  cylinder(b, [cx, cy, z0], [cx, cy, z0 + 0.004 * size], 0.0055 * size, { segments: 6 });
  if (batPart !== undefined) b.setPart(batPart);
  const a = (up ? 1 : -1) * TOGGLE_TILT;
  const tip: V3 = [cx, cy + Math.sin(a) * 0.02 * size, z0 + 0.004 * size + Math.cos(a) * 0.02 * size];
  b.setMaterial(mat.metal([0.8, 0.8, 0.82], 0.18));
  cylinder(b, [cx, cy, z0 + 0.003 * size], tip, 0.0022 * size, { r2: 0.0032 * size, segments: 8 });
  sphere(b, tip, 0.0034 * size, 8);
  b.pop();
}

/** Square push-button cap with a lit legend region (lamp) or plain. */
export function button(b: MeshBuilder, cx: number, cy: number, z0: number, w: number, h: number, depth = 0.005, col: RGB = [0.04, 0.04, 0.045]) {
  b.push().setMaterial(mat.plastic(col, 0.5));
  rbox(b, cx, cy, w, h, z0, z0 + depth, Math.min(w, h) * 0.15, Math.min(w, h) * 0.08, 2);
  b.pop();
}

/** Flat needle (pointing +Y from the pivot), extruded `thick`, lying at z. */
export function needle(b: MeshBuilder, len: number, width: number, tail: number, z: number, thick = 0.0008, col: RGB = [0.92, 0.92, 0.9], hub = true) {
  b.push().setMaterial({ color: col, roughness: 0.45, metallic: 0, emissive: 0, livery: MODE.PLAIN });
  b.push().translate(0, 0, z);
  extrudeOutline(b, [[-width / 2, -tail], [width / 2, -tail], [width * 0.35, len * 0.82], [0, len], [-width * 0.35, len * 0.82]], thick, { name: 'needle' });
  b.pop();
  if (hub) {
    b.setMaterial(mat.plastic([0.03, 0.03, 0.03], 0.4));
    cylinder(b, [0, 0, z - thick], [0, 0, z + thick * 2.5], width * 1.6, { segments: 12 });
  }
  b.pop();
}

/** Lever with a ball/cylinder knob: from base point along dir (local), knob at the end. */
export function lever(b: MeshBuilder, base: V3, tip: V3, r: number, knobR: number, knobMat: Partial<Material>, shaftMat: Partial<Material> = mat.metal([0.5, 0.5, 0.52], 0.3)) {
  b.push().setMaterial(shaftMat);
  cylinder(b, base, tip, r, { segments: 10 });
  b.setMaterial(knobMat);
  sphere(b, tip, knobR, 14);
  b.pop();
}

/** Glass disc (gauge cover) facing +Z into the glass builder. */
export function glassDisc(g: MeshBuilder, cx: number, cy: number, z: number, r: number, seg = 28) {
  const c = g.vertex(cx, cy, z, 0, 0, 1, 0.5, 0.5);
  const ids: number[] = [];
  for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2; ids.push(g.vertex(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z, 0, 0, 1, 0.5 + Math.cos(a) * 0.5, 0.5 - Math.sin(a) * 0.5)); }
  for (let i = 0; i < seg; i++) g.tri(c, ids[i], ids[i + 1]);
}
export function glassRect(g: MeshBuilder, x0: number, y0: number, x1: number, y1: number, z: number) {
  const a = g.vertex(x0, y0, z, 0, 0, 1, 0, 1), c = g.vertex(x1, y0, z, 0, 0, 1, 1, 1), d = g.vertex(x1, y1, z, 0, 0, 1, 1, 0), e = g.vertex(x0, y1, z, 0, 0, 1, 0, 0);
  g.tri(a, c, d); g.tri(a, d, e);
}

// ---------------------------------------------------------------- textured panels
export interface PanelOptions {
  /** Texture resolution (px per metre). */
  ppm?: number;
  /** Base colour 0..255. */
  color?: [number, number, number];
  crackle?: boolean;
  /** Edge wall depth behind the face (m). 0 = none. */
  thick?: number;
  seed?: number;
  /** Also emit into the low-detail mesh. */
  low?: boolean;
  wear?: number;
  /**
   * Convex outline (local metres, CCW) to clip the face to – e.g. chamfered top corners that follow the
   * windshield. Edge walls are omitted when an outline is given.
   */
  outline?: V2[];
}

type PanelOp = (ctx: Ctx2D, X: (u: number) => number, Y: (v: number) => number, S: (m: number) => number) => void;

/**
 * A flat instrument/console panel: one textured quad (static atlas) with painted legends, screws, outlines
 * and alpha cut-outs, plus thin edge walls. Local coordinates: u right, v up from the centre, w towards the pilot.
 */
export class Panel {
  readonly rect: AtlasRect;
  readonly f: Frame;
  private ops: PanelOp[] = [];
  readonly ppm: number;
  constructor(readonly cb: CockpitBuilder, readonly name: string, f: Frame, readonly w: number, readonly h: number, readonly o: PanelOptions = {}) {
    this.f = f;
    this.ppm = o.ppm ?? 1400;
    const [r, g, bb] = o.color ?? [16, 16, 17];
    this.rect = cb.staticRect('panel.' + name, w * this.ppm, h * this.ppm, (ctx, pw, ph) => {
      base(ctx, pw, ph, r, g, bb);
      wear(ctx, pw, ph, o.seed ?? name.length * 7919, o.wear ?? 1);
      const X = (u: number) => (u + this.w / 2) * this.ppm, Y = (v: number) => (this.h / 2 - v) * this.ppm, S = (m: number) => m * this.ppm;
      for (const op of this.ops) { ctx.save(); op(ctx, X, Y, S); ctx.restore(); }
    });
  }
  point(u: number, v: number, w = 0): V3 { return fpoint(this.f, u, v, w); }
  get normal(): V3 { return this.f.z; }
  get up(): V3 { return this.f.y; }
  get right(): V3 { return this.f.x; }
  /** Push the panel frame on a builder (remember to pop). */
  push(b: MeshBuilder) { return pushFrame(b, this.f); }
  /** Emit the face and edge walls. */
  emit() {
    const crackle = this.o.crackle ?? true;
    const t = this.o.thick ?? 0.01;
    const fn = (b: MeshBuilder) => {
      this.push(b);
      b.setMaterial(mat.tex(crackle, 0.7));
      const ol = this.o.outline;
      if (ol && ol.length >= 3) {
        const r = this.rect;
        const uvx = (x: number) => r.u0 + ((x + this.w / 2) / this.w) * (r.u1 - r.u0);
        const uvy = (y: number) => r.v0 + ((this.h / 2 - y) / this.h) * (r.v1 - r.v0);
        let cx = 0, cy = 0;
        for (const [x, y] of ol) { cx += x / ol.length; cy += y / ol.length; }
        const c = b.vertex(cx, cy, 0, 0, 0, 1, uvx(cx), uvy(cy));
        const ids = ol.map(([x, y]) => b.vertex(x, y, 0, 0, 0, 1, uvx(x), uvy(y)));
        for (let i = 0; i < ids.length; i++) b.tri(c, ids[i], ids[(i + 1) % ids.length]);
      } else texQuad(b, -this.w / 2, -this.h / 2, this.w / 2, this.h / 2, 0, this.rect);
      if (t > 0 && !ol) {
        b.setMaterial(mat.crackle());
        const hw = this.w / 2, hh = this.h / 2, e = 0.0005;
        box(b, -hw - e, -hh, -t, -hw, hh, 0);
        box(b, hw, -hh, -t, hw + e, hh, 0);
        box(b, -hw - e, hh, -t, hw + e, hh + e, 0);
        box(b, -hw - e, -hh - e, -t, hw + e, -hh, 0);
      }
      b.pop();
    };
    if (this.o.low ?? true) this.cb.both((b) => fn(b)); else { this.cb.full.push(); fn(this.cb.full); this.cb.full.pop(); }
    return this;
  }
  // ---- paint ops (local metres)
  paint(op: PanelOp) { this.ops.push(op); return this; }
  label(u: number, v: number, s: string, size: number, o: { align?: CanvasTextAlign; color?: string; backlit?: boolean; kind?: 'sans' | 'cond' | 'mono'; rot?: number } = {}) {
    return this.paint((ctx, X, Y, S) => {
      const draw = () => {
        ctx.font = font(S(size), o.kind ?? 'cond');
        ctx.fillStyle = o.color ?? '#ecece6';
        ctx.textAlign = o.align ?? 'center'; ctx.textBaseline = 'middle';
        if (o.rot) { ctx.translate(X(u), Y(v)); ctx.rotate(o.rot); ctx.fillText(s, 0, 0); } else ctx.fillText(s, X(u), Y(v));
      };
      if (o.backlit === false) unlit(ctx, draw); else draw();
    });
  }
  /** Multi-line placard (non-backlit print by default). */
  placard(u: number, v: number, w: number, h: number, lines: string[], size: number, o: { bg?: string; color?: string; backlit?: boolean; align?: CanvasTextAlign } = {}) {
    return this.paint((ctx, X, Y, S) => {
      const draw = () => {
        if (o.bg) { ctx.fillStyle = o.bg; ctx.fillRect(X(u - w / 2), Y(v + h / 2), S(w), S(h)); }
        ctx.font = font(S(size), 'cond', 'bold');
        ctx.fillStyle = o.color ?? '#e8e8e0';
        ctx.textAlign = o.align ?? 'center'; ctx.textBaseline = 'middle';
        const lh = size * 1.25;
        const x = o.align === 'left' ? X(u - w / 2 + size * 0.4) : X(u);
        lines.forEach((l, i) => ctx.fillText(l, x, Y(v + h / 2 - size * 0.9 - i * lh)));
      };
      if (o.backlit) draw(); else unlit(ctx, draw);
    });
  }
  hole(u: number, v: number, r: number) { return this.paint((ctx, X, Y, S) => cut(ctx, () => { ctx.beginPath(); ctx.arc(X(u), Y(v), S(r), 0, Math.PI * 2); ctx.fill(); })); }
  rectHole(u: number, v: number, w: number, h: number) { return this.paint((ctx, X, Y, S) => cut(ctx, () => ctx.fillRect(X(u - w / 2), Y(v + h / 2), S(w), S(h)))); }
  screw(u: number, v: number, r = 0.0024) {
    return this.paint((ctx, X, Y, S) => unlit(ctx, () => {
      const g = ctx.createRadialGradient(X(u) - S(r) * 0.3, Y(v) - S(r) * 0.3, 0, X(u), Y(v), S(r));
      g.addColorStop(0, '#5a5a5c'); g.addColorStop(1, '#1a1a1b');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(X(u), Y(v), S(r), 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#0a0a0a'; ctx.lineWidth = Math.max(1, S(r) * 0.25);
      const a = (u * 917 + v * 331) % Math.PI;
      ctx.beginPath(); ctx.moveTo(X(u) - Math.cos(a) * S(r) * 0.8, Y(v) - Math.sin(a) * S(r) * 0.8); ctx.lineTo(X(u) + Math.cos(a) * S(r) * 0.8, Y(v) + Math.sin(a) * S(r) * 0.8); ctx.stroke();
    }));
  }
  /** Screws in the four corners (inset). */
  cornerScrews(inset = 0.008, r = 0.0024) {
    const hw = this.w / 2 - inset, hh = this.h / 2 - inset;
    for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) this.screw(a * hw, c * hh, r);
    return this;
  }
  outline(u: number, v: number, w: number, h: number, lw = 0.0007, color = '#d8d8d0', backlit = true) {
    return this.paint((ctx, X, Y, S) => {
      const draw = () => { ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, S(lw)); ctx.strokeRect(X(u - w / 2), Y(v + h / 2), S(w), S(h)); };
      if (backlit) draw(); else unlit(ctx, draw);
    });
  }
  hline(u0: number, u1: number, v: number, lw = 0.0007, color = '#d8d8d0') {
    return this.paint((ctx, X, Y, S) => { ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, S(lw)); ctx.beginPath(); ctx.moveTo(X(u0), Y(v)); ctx.lineTo(X(u1), Y(v)); ctx.stroke(); });
  }
  /** Filled non-backlit rectangle (e.g. stripes, warning bands). */
  fillRect(u: number, v: number, w: number, h: number, color: string) {
    return this.paint((ctx, X, Y, S) => unlit(ctx, () => { ctx.fillStyle = color; ctx.fillRect(X(u - w / 2), Y(v + h / 2), S(w), S(h)); }));
  }
  /** Yellow/black hazard stripes (non-backlit). */
  hazard(u: number, v: number, w: number, h: number) {
    return this.paint((ctx, X, Y, S) => unlit(ctx, () => {
      ctx.save(); ctx.beginPath(); ctx.rect(X(u - w / 2), Y(v + h / 2), S(w), S(h)); ctx.clip();
      ctx.fillStyle = '#d8b000'; ctx.fillRect(X(u - w / 2), Y(v + h / 2), S(w), S(h));
      ctx.fillStyle = '#111';
      const st = S(0.008);
      for (let x = X(u - w / 2) - S(h); x < X(u + w / 2) + S(h); x += st * 2) {
        ctx.beginPath(); ctx.moveTo(x, Y(v + h / 2)); ctx.lineTo(x + st, Y(v + h / 2)); ctx.lineTo(x + st - S(h), Y(v - h / 2)); ctx.lineTo(x - S(h), Y(v - h / 2)); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }));
  }
}

// ---------------------------------------------------------------- composite parts
/**
 * Switch row on a panel: toggles at u positions with labels above and ON/OFF legends. Geometry into the full
 * mesh only (low detail shows the painted legends).
 */
export type SwitchState = (c: CockpitAnimCtx) => boolean;

/** Light switches that follow the aircraft state automatically (by label). */
export const LIGHT_SWITCHES: Record<string, SwitchState> = {
  NAV: (c) => !!c.s.controls?.navLights,
  'NAV LT': (c) => !!c.s.controls?.navLights,
  POS: (c) => !!c.s.controls?.navLights,
  STROBE: (c) => !!c.s.controls?.strobes,
  STROBES: (c) => !!c.s.controls?.strobes,
  STRB: (c) => !!c.s.controls?.strobes,
  BCN: (c) => !!c.s.controls?.strobes || !!c.s.engineRunning,
  BEACON: (c) => !!c.s.controls?.strobes || !!c.s.engineRunning,
  LAND: (c) => !!c.s.controls?.landingLights,
  LDG: (c) => !!c.s.controls?.landingLights,
  'LDG/TAXI': (c) => !!c.s.controls?.landingLights,
  TAXI: (c) => !!c.s.controls?.landingLights,
};

const smoothSw = (c: CockpitAnimCtx, key: string, target: number, tau: number) => {
  const cur = c.smooth[key];
  if (cur === undefined || !Number.isFinite(cur)) { c.smooth[key] = target; return target; }
  const v = cur + (target - cur) * (1 - Math.exp(-Math.max(0, c.dt) / tau));
  c.smooth[key] = v;
  return v;
};

/**
 * Switch row on a panel: toggles at u positions with labels above and ON/OFF legends. Geometry into the full
 * mesh only (low detail shows the painted legends). Toggles with a `state` (or a light-switch label from
 * LIGHT_SWITCHES, unless `state: null`) get their own bone and snap between ON and OFF with the aircraft state.
 */
export function switchRow(p: Panel, v: number, items: { u: number; label: string; up?: boolean; kind?: 'toggle' | 'knob' | 'button' | 'guard'; state?: SwitchState | null }[], labelSize = 0.0042) {
  const b = p.cb.full;
  p.push(b);
  for (const it of items) {
    const k = it.kind ?? 'toggle';
    p.label(it.u, v + 0.017, it.label, labelSize);
    if (k === 'toggle' || k === 'guard') {
      p.label(it.u, v + 0.0085, 'ON', labelSize * 0.75); p.label(it.u, v - 0.0095, 'OFF', labelSize * 0.75);
      const st = it.state === null ? undefined : it.state ?? LIGHT_SWITCHES[it.label];
      if (st) {
        const piv = p.point(it.u, v, 0.003), axis = p.right, key = `sw.${p.name}.${it.label}.${it.u.toFixed(3)}`;
        // rest geometry is the ON (up) position; OFF rotates the bat down about the panel's right axis
        const bone = p.cb.bone('switch.' + it.label, (c, out) => { mHinge(out, piv, axis, 2 * TOGGLE_TILT * (1 - smoothSw(c, key, st(c) ? 1 : 0, 0.035))); });
        toggle(b, it.u, v, 0, true, 0.85, bone);
      } else toggle(b, it.u, v, 0, it.up ?? false, 0.85);
      if (k === 'guard') {
        b.push().setMaterial(mat.paint([0.45, 0.02, 0.02], 0.45));
        box(b, it.u - 0.008, v - 0.012, 0.0, it.u - 0.0065, v + 0.008, 0.016);
        box(b, it.u + 0.0065, v - 0.012, 0.0, it.u + 0.008, v + 0.008, 0.016);
        box(b, it.u - 0.008, v + 0.008, 0.0, it.u + 0.008, v + 0.0095, 0.016);
        b.pop();
      }
    } else if (k === 'knob') {
      knob(b, it.u, v, 0, 0.007, 0.012);
      for (let i = -2; i <= 2; i++) p.paint((ctx, X, Y, S) => { const a = i * 0.5; ctx.fillStyle = '#e8e8e0'; ctx.fillRect(X(it.u + Math.sin(a) * 0.011) - 1, Y(v + Math.cos(a) * 0.011) - 1, S(0.0012), S(0.0012)); });
    } else {
      button(b, it.u, v, 0, 0.011, 0.009, 0.005);
    }
  }
  b.pop();
}

/** Round gauge on a panel: cut-out, case wall, dial face (static atlas), glass cover, bezel ring. Returns the dial centre & axis (body). */
export function roundGauge(p: Panel, u: number, v: number, r: number, face: AtlasRect | null, o: { depth?: number; faceScale?: number; glass?: boolean; bezel?: boolean; screws?: boolean } = {}) {
  const cb = p.cb, depth = o.depth ?? 0.014;
  p.hole(u, v, r);
  if (o.screws ?? true) for (const a of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) p.screw(u + Math.cos(a) * r * 1.22, v + Math.sin(a) * r * 1.22, r * 0.07);
  cb.both((b, low) => {
    p.push(b);
    b.setMaterial(mat.plastic([0.02, 0.02, 0.022], 0.6));
    can(b, u, v, r * 1.001, 0, -depth, low ? 12 : 28);
    if (face) { b.setMaterial(mat.tex(false, 0.55)); texDisc(b, u, v, -depth, r * (o.faceScale ?? 1.0), face, low ? 16 : 40); }
    b.pop();
  });
  if (o.glass ?? true) {
    p.push(cb.glass);
    cb.glass.setMaterial(mat.glass());
    glassDisc(cb.glass, u, v, -0.0025, r);
    cb.glass.pop();
  }
  if (o.bezel ?? true) {
    p.push(cb.full);
    cb.full.setMaterial(mat.plastic([0.03, 0.03, 0.032], 0.5));
    // thin lip ring around the cut-out
    const sec: V2[] = [[-0.0012, -0.0012], [0.0012, -0.0012], [0.0012, 0.0012], [-0.0012, 0.0012]];
    const ring: V3[] = [];
    for (let i = 0; i <= 32; i++) { const a = (i / 32) * Math.PI * 2; ring.push([u + Math.cos(a) * (r + 0.0012), v + Math.sin(a) * (r + 0.0012), 0.0012]); }
    tube(cb.full, ring, 1, { section: sec, caps: 'none', normal: [0, 0, 1], name: 'bezelRing' });
    cb.full.pop();
  }
  return { center: p.point(u, v, -depth), axis: p.normal, faceZ: -depth };
}

/** Needle bone on a gauge: rotates clockwise (seen by the pilot) by angle(c) about the dial axis. */
export function needleBone(cb: CockpitBuilder, name: string, center: V3, axis: V3, angle: (c: CockpitAnimCtx) => number, parent = 0): number {
  return cb.bone(name, (c, out) => { mHinge(out, center, axis, -angle(c)); }, parent);
}

/** Add needle geometry for a bone at panel (u,v) at local depth z (in front of the face). */
export function addNeedle(p: Panel, bone: number, u: number, v: number, z: number, len: number, width: number, tail: number, col?: RGB, hub = true) {
  const b = p.cb.full;
  p.push(b);
  b.setPart(bone);
  b.push().translate(u, v, 0);
  needle(b, len, width, tail, z, 0.0007, col, hub);
  b.pop();
  b.setPart(0);
  b.pop();
}

/** Rectangular display bezel in front of a panel (or free-standing): frame with soft-key buttons, display quad recessed. */
export function displayUnit(cb: CockpitBuilder, f: Frame, w: number, h: number, active: [number, number], rect: AtlasRect, o: { depth?: number; keys?: [number, number, number, number]; keyColor?: RGB; color?: RGB; lit?: 'display' | 'lamp' | 'counter'; glass?: boolean } = {}) {
  const depth = o.depth ?? 0.03;
  const [aw, ah] = active;
  const col = o.color ?? [0.035, 0.035, 0.038];
  cb.both((b, low) => {
    pushFrame(b, f);
    b.setMaterial(mat.crackle(col));
    // frame bars (around the active area)
    const ix = aw / 2 + 0.002, iy = ah / 2 + 0.002;
    box(b, -w / 2, -h / 2, -depth, w / 2, -iy, 0);
    box(b, -w / 2, iy, -depth, w / 2, h / 2, 0);
    box(b, -w / 2, -iy, -depth, -ix, iy, 0);
    box(b, ix, -iy, -depth, w / 2, iy, 0);
    // recessed display
    b.setMaterial(o.lit === 'lamp' ? mat.lamp() : o.lit === 'counter' ? mat.displayLit() : mat.display());
    texQuad(b, -aw / 2, -ah / 2, aw / 2, ah / 2, -0.004, rect);
    b.setMaterial(mat.plastic([0.01, 0.01, 0.01], 0.8));
    // inner reveal walls
    box(b, -ix, -iy, -0.0045, ix, -iy + 0.0004, 0);
    box(b, -ix, iy - 0.0004, -0.0045, ix, iy, 0);
    if (!low && o.keys) {
      const [top, right, bottom, left] = o.keys;
      const kc = o.keyColor ?? [0.06, 0.06, 0.065];
      const kw = 0.016, kh = 0.011;
      const place = (n: number, fn: (i: number) => [number, number], ww: number, hh: number) => { for (let i = 0; i < n; i++) { const [x, y] = fn(i); button(b, x, y, 0, ww, hh, 0.004, kc); } };
      place(top, (i) => [-aw / 2 + (aw * (i + 0.5)) / top, iy + (h / 2 - iy) / 2], kw, kh);
      place(bottom, (i) => [-aw / 2 + (aw * (i + 0.5)) / bottom, -iy - (h / 2 - iy) / 2], kw, kh);
      place(left, (i) => [-ix - (w / 2 - ix) / 2, ah / 2 - (ah * (i + 0.5)) / left], kh, kw);
      place(right, (i) => [ix + (w / 2 - ix) / 2, ah / 2 - (ah * (i + 0.5)) / right], kh, kw);
    }
    b.pop();
  });
  if (o.glass ?? true) {
    pushFrame(cb.glass, f);
    cb.glass.setMaterial(mat.glass());
    glassRect(cb.glass, -aw / 2, -ah / 2, aw / 2, ah / 2, -0.0015);
    cb.glass.pop();
  }
}

/** Seeded deterministic random for layout jitter. */
export { rng };

/** Compose bone transforms helper: out = A * B. */
export function compose(out: M4, a: M4, b: M4) { return mMul(out, a, b); }
export function translation(out: M4, v: V3) { return mTranslation(out, v[0], v[1], v[2]); }
