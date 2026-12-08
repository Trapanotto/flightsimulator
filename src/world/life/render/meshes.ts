// Procedural low-poly meshes for everything the life system draws, built with the aircraft MeshBuilder.
// Model space: +X right, +Y up, -Z forward. Vehicles/boats: origin at the ground/waterline centre.
// Material tint codes (Material.livery): 0 plain, 1 tinted clear-coat paint (instance colour), 2 tinted matte,
// 3 glass. Material.emissive is multiplied in the shader by the instance "lights" factor (part 3: flicker).
import { MeshBuilder, type MeshData, type RGB } from '../../../aircraft/lib/meshBuilder';
import { cylinder, sphere } from '../../../aircraft/lib/primitives';
import type { V3 } from '../../../aircraft/lib/xform';

export const MeshId = {
  CAR_SEDAN: 0, CAR_HATCH: 1, CAR_ESTATE: 2, VAN: 3, TRUCK: 4, SEMI: 5, BUS: 6, COACH: 7,
  LOCO: 8, IC_COACH: 9, EMU_HEAD: 10, EMU_MID: 11, NG_HEAD: 12, NG_COACH: 13,
  GONDOLA: 14, AERIAL_TRAM: 15,
  STEAMER: 16, SAILBOAT: 17, MOTORBOAT: 18,
  AIRLINER: 19, HELI: 20, GLIDER: 21, PARAGLIDER: 22, BALLOON: 23,
  BIRD: 24, COW: 25,
} as const;
export const MESH_COUNT = 26;

// ---------------------------------------------------------------- materials
type Mat = { color: RGB; roughness: number; metallic: number; emissive: number; livery: number };
const paint = (): Mat => ({ color: [1, 1, 1], roughness: 0.35, metallic: 0, emissive: 0, livery: 1 });
const matte = (): Mat => ({ color: [1, 1, 1], roughness: 0.8, metallic: 0, emissive: 0, livery: 2 });
const plain = (c: RGB, rough = 0.6, metal = 0): Mat => ({ color: c, roughness: rough, metallic: metal, emissive: 0, livery: 0 });
const glass = (): Mat => ({ color: [0.06, 0.07, 0.08], roughness: 0.08, metallic: 0, emissive: 0, livery: 3 });
/** Glazing that lights up warm at night (passenger windows). */
const litGlass = (): Mat => ({ color: [0.32, 0.26, 0.17], roughness: 0.1, metallic: 0, emissive: 0.28, livery: 3 });
const lamp = (c: RGB, e = 0.6): Mat => ({ color: c, roughness: 0.2, metallic: 0, emissive: e, livery: 0 });
const RUBBER: RGB = [0.03, 0.03, 0.032];
const DARK: RGB = [0.08, 0.08, 0.085];
const GREY: RGB = [0.35, 0.35, 0.36];
const WHITE: RGB = [0.82, 0.82, 0.8];

// ---------------------------------------------------------------- helpers
/** Flat-shaded polygon face; orientation fixed so the normal points away from `center`. */
function face(b: MeshBuilder, pts: V3[], center: V3, twoSided = false) {
  let nx = 0, ny = 0, nz = 0, cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    nx += (p[1] - q[1]) * (p[2] + q[2]); ny += (p[2] - q[2]) * (p[0] + q[0]); nz += (p[0] - q[0]) * (p[1] + q[1]);
    cx += p[0]; cy += p[1]; cz += p[2];
  }
  const l = Math.hypot(nx, ny, nz);
  if (l < 1e-12) return;
  nx /= l; ny /= l; nz /= l;
  cx /= pts.length; cy /= pts.length; cz /= pts.length;
  let order = pts;
  if (!twoSided && (cx - center[0]) * nx + (cy - center[1]) * ny + (cz - center[2]) * nz < 0) { order = [...pts].reverse(); nx = -nx; ny = -ny; nz = -nz; }
  const emit = (o: V3[], sx: number) => {
    const ids = o.map((p) => b.vertex(p[0], p[1], p[2], nx * sx, ny * sx, nz * sx));
    for (let i = 1; i < ids.length - 1; i++) b.tri(ids[0], ids[i], ids[i + 1]);
  };
  emit(order, 1);
  if (twoSided) emit([...order].reverse(), -1);
}

/** Convex prism between a bottom and a top quad (same vertex order). Flat shaded. */
function prism(b: MeshBuilder, bot: V3[], top: V3[], skipBottom = false) {
  const c: V3 = [0, 0, 0];
  for (const p of [...bot, ...top]) { c[0] += p[0] / 8; c[1] += p[1] / 8; c[2] += p[2] / 8; }
  if (!skipBottom) face(b, bot, c);
  face(b, top, c);
  for (let i = 0; i < bot.length; i++) {
    const j = (i + 1) % bot.length;
    face(b, [bot[i], bot[j], top[j], top[i]], c);
  }
}

/** Axis-aligned box. */
function box(b: MeshBuilder, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skipBottom = false) {
  prism(b, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], skipBottom);
}

/** Box whose top is inset (front/back z and sides x) – car cabins, noses. */
function taper(b: MeshBuilder, x0: number, x1: number, y0: number, y1: number, zb0: number, zb1: number, zt0: number, zt1: number, inset = 0) {
  prism(b,
    [[x0, y0, zb0], [x1, y0, zb0], [x1, y0, zb1], [x0, y0, zb1]],
    [[x0 + inset, y1, zt0], [x1 - inset, y1, zt0], [x1 - inset, y1, zt1], [x0 + inset, y1, zt1]], true);
}

function wheels(b: MeshBuilder, xs: number, zs: number[], r: number, w: number) {
  b.setMaterial(plain(RUBBER, 0.9));
  for (const z of zs) for (const s of [-1, 1]) cylinder(b, [s * (xs - w / 2), r, z], [s * (xs + w / 2), r, z], r, { segments: 8 });
}

function lights(b: MeshBuilder, halfW: number, y: number, zFront: number, zBack: number, w = 0.22, h = 0.12) {
  b.setMaterial(lamp([1, 0.95, 0.85], 0.5));
  for (const s of [-1, 1]) face(b, [[s * halfW - w / 2, y - h / 2, zFront], [s * halfW + w / 2, y - h / 2, zFront], [s * halfW + w / 2, y + h / 2, zFront], [s * halfW - w / 2, y + h / 2, zFront]], [s * halfW, y, 0]);
  b.setMaterial(lamp([0.9, 0.05, 0.03], 0.35));
  for (const s of [-1, 1]) face(b, [[s * halfW - w / 2, y - h / 2, zBack], [s * halfW + w / 2, y - h / 2, zBack], [s * halfW + w / 2, y + h / 2, zBack], [s * halfW - w / 2, y + h / 2, zBack]], [s * halfW, y, 0]);
}

// ---------------------------------------------------------------- road vehicles
function car(kind: 'sedan' | 'hatch' | 'estate'): MeshData {
  const b = new MeshBuilder();
  const L = kind === 'hatch' ? 4.0 : kind === 'estate' ? 4.75 : 4.65;
  const W = kind === 'estate' ? 1.86 : 1.8, hw = W / 2;
  const H = kind === 'estate' ? 1.62 : kind === 'hatch' ? 1.48 : 1.44;
  const zf = -L / 2, zr = L / 2;
  b.setMaterial(paint());
  // lower body with sloped bonnet front
  prism(b,
    [[-hw, 0.28, zf + 0.15], [hw, 0.28, zf + 0.15], [hw, 0.28, zr], [-hw, 0.28, zr]],
    [[-hw + 0.05, 0.82, zf + 0.05], [hw - 0.05, 0.82, zf + 0.05], [hw - 0.05, 0.86, zr - 0.05], [-hw + 0.05, 0.86, zr - 0.05]]);
  // cabin glass
  const cf = kind === 'hatch' ? -0.75 : -0.95, cr = kind === 'sedan' ? 1.15 : zr - 0.12;
  const tf = cf + 0.55, tr = kind === 'sedan' ? cr - 0.45 : cr - 0.15;
  b.setMaterial(glass());
  taper(b, -hw + 0.08, hw - 0.08, 0.84, H - 0.05, cf, cr, tf, tr, 0.12);
  b.setMaterial(paint());
  box(b, -hw + 0.22, H - 0.06, tf + 0.05, hw - 0.22, H, tr - 0.05, true);
  if (kind === 'sedan') { b.setMaterial(paint()); box(b, -hw + 0.05, 0.84, cr - 0.02, hw - 0.05, 1.0, zr - 0.05, true); }
  wheels(b, hw - 0.12, [zf + 0.95, zr - 0.95], 0.32, 0.22);
  lights(b, hw - 0.25, 0.68, zf + 0.12, zr + 0.002);
  return b.build();
}

function van(): MeshData {
  const b = new MeshBuilder();
  const hw = 1.0, L = 5.4, zf = -L / 2, zr = L / 2;
  b.setMaterial(paint());
  prism(b,
    [[-hw, 0.35, zf + 0.1], [hw, 0.35, zf + 0.1], [hw, 0.35, zr], [-hw, 0.35, zr]],
    [[-hw + 0.06, 2.45, zf + 1.25], [hw - 0.06, 2.45, zf + 1.25], [hw - 0.06, 2.45, zr], [-hw + 0.06, 2.45, zr]]);
  b.setMaterial(glass());
  face(b, [[-hw + 0.1, 1.25, zf + 0.62], [hw - 0.1, 1.25, zf + 0.62], [hw - 0.1, 2.3, zf + 1.13], [-hw + 0.1, 2.3, zf + 1.13]], [0, 1.2, 0.5]);
  for (const s of [-1, 1]) face(b, [[s * (hw + 0.005), 1.35, zf + 0.9], [s * (hw + 0.005), 1.35, zf + 1.9], [s * (hw - 0.03), 2.15, zf + 1.9], [s * (hw - 0.03), 2.15, zf + 1.4]], [0, 1.4, zf + 1.4]);
  wheels(b, hw - 0.14, [zf + 1.05, zr - 1.1], 0.35, 0.24);
  lights(b, hw - 0.25, 0.85, zf + 0.12, zr + 0.002);
  return b.build();
}

function truck(semi: boolean): MeshData {
  const b = new MeshBuilder();
  const hw = 1.25;
  const L = semi ? 16.5 : 9.5;
  const zf = -L / 2;
  // cab
  b.setMaterial(paint());
  box(b, -hw, 0.9, zf, hw, 3.6, zf + 2.3);
  b.setMaterial(glass());
  face(b, [[-hw + 0.12, 2.0, zf - 0.005], [hw - 0.12, 2.0, zf - 0.005], [hw - 0.12, 3.1, zf - 0.005], [-hw + 0.12, 3.1, zf - 0.005]], [0, 2, 0]);
  b.setMaterial(plain(DARK, 0.7));
  box(b, -hw + 0.1, 0.45, zf + 0.1, hw - 0.1, 0.95, zf + 2.2);
  // cargo box / trailer (white-ish fixed)
  b.setMaterial(plain([0.7, 0.7, 0.68], 0.5));
  box(b, -hw - 0.02, 1.15, zf + 2.6, hw + 0.02, 4.0, L / 2);
  b.setMaterial(plain(DARK, 0.7));
  box(b, -hw + 0.2, 0.55, zf + 2.4, hw - 0.2, 1.15, L / 2 - 0.3, true);
  const axles = semi ? [zf + 1.2, zf + 3.9, L / 2 - 3.2, L / 2 - 2.0, L / 2 - 0.8] : [zf + 1.2, L / 2 - 2.0, L / 2 - 0.8];
  wheels(b, hw - 0.2, axles, 0.5, 0.35);
  lights(b, hw - 0.3, 0.75, zf - 0.005, L / 2 + 0.005, 0.25, 0.15);
  return b.build();
}

function bus(coach: boolean): MeshData {
  const b = new MeshBuilder();
  const hw = 1.27, L = coach ? 12.2 : 12.0, zf = -L / 2, zr = L / 2;
  const H = coach ? 3.3 : 3.05;
  b.setMaterial(paint());
  prism(b,
    [[-hw, 0.35, zf], [hw, 0.35, zf], [hw, 0.35, zr], [-hw, 0.35, zr]],
    [[-hw + 0.06, H, zf + (coach ? 0.35 : 0.08)], [hw - 0.06, H, zf + (coach ? 0.35 : 0.08)], [hw - 0.06, H, zr - 0.08], [-hw + 0.06, H, zr - 0.08]]);
  // window band (lit at night) and windscreen
  b.setMaterial(litGlass());
  for (const s of [-1, 1]) face(b, [[s * (hw + 0.01), 1.35, zf + 1.4], [s * (hw + 0.01), 1.35, zr - 0.6], [s * (hw - 0.03), H - 0.35, zr - 0.6], [s * (hw - 0.03), H - 0.35, zf + 1.4]], [0, 1.5, 0]);
  b.setMaterial(glass());
  face(b, [[-hw + 0.1, 1.1, zf - 0.01], [hw - 0.1, 1.1, zf - 0.01], [hw - 0.16, H - 0.2, zf + (coach ? 0.33 : 0.07)], [-hw + 0.16, H - 0.2, zf + (coach ? 0.33 : 0.07)]], [0, 1.5, 0]);
  wheels(b, hw - 0.18, [zf + 2.6, zr - 3.0], 0.5, 0.32);
  lights(b, hw - 0.3, 0.75, zf - 0.015, zr + 0.005, 0.28, 0.15);
  return b.build();
}

// ---------------------------------------------------------------- rail
/** Rail car body centred at the origin; y = 0 is the rail top. nose: 0 none, 1 front cab (-Z), 2 loco both ends. */
function railCar(L: number, W: number, H: number, nose: number, opts: { windows?: boolean; band?: RGB; roofC?: RGB } = {}): MeshData {
  const b = new MeshBuilder();
  const hw = W / 2, zf = -L / 2, zr = L / 2, y0 = 1.0;
  b.setMaterial(paint());
  const nf = nose >= 1 ? 1.4 : 0.05, nr = nose === 2 ? 1.4 : 0.05;
  prism(b,
    [[-hw, y0, zf], [hw, y0, zf], [hw, y0, zr], [-hw, y0, zr]],
    [[-hw + 0.15, H, zf + nf], [hw - 0.15, H, zf + nf], [hw - 0.15, H, zr - nr], [-hw + 0.15, H, zr - nr]]);
  if (opts.band) { b.setMaterial(plain(opts.band, 0.45)); box(b, -hw - 0.01, y0, zf + nf * 0.3, hw + 0.01, y0 + 0.45, zr - nr * 0.3, true); }
  if (opts.windows !== false) {
    b.setMaterial(litGlass());
    for (const s of [-1, 1]) face(b, [[s * (hw + 0.012), y0 + 0.95, zf + nf + 0.8], [s * (hw + 0.012), y0 + 0.95, zr - nr - 0.8], [s * (hw - 0.02), H - 0.55, zr - nr - 0.8], [s * (hw - 0.02), H - 0.55, zf + nf + 0.8]], [0, 2, 0]);
  }
  b.setMaterial(glass());
  if (nose >= 1) face(b, [[-hw + 0.25, H - 1.25, zf + nf * 0.35], [hw - 0.25, H - 1.25, zf + nf * 0.35], [hw - 0.3, H - 0.15, zf + nf - 0.05], [-hw + 0.3, H - 0.15, zf + nf - 0.05]], [0, H / 2, 0]);
  if (nose === 2) face(b, [[-hw + 0.25, H - 1.25, zr - nr * 0.35], [hw - 0.25, H - 1.25, zr - nr * 0.35], [hw - 0.3, H - 0.15, zr - nr + 0.05], [-hw + 0.3, H - 0.15, zr - nr + 0.05]], [0, H / 2, 0]);
  b.setMaterial(plain(opts.roofC ?? GREY, 0.6));
  box(b, -hw + 0.4, H, zf + nf + 0.5, hw - 0.4, H + 0.25, zr - nr - 0.5, true);
  // bogies
  b.setMaterial(plain(DARK, 0.8, 0.3));
  const bz = L / 2 - Math.min(3.2, L * 0.17);
  for (const z of [-bz, bz]) box(b, -hw + 0.3, 0.15, z - 1.3, hw - 0.3, y0, z + 1.3, true);
  return b.build();
}

// ---------------------------------------------------------------- cable cars
function cabin(big: boolean): MeshData {
  const b = new MeshBuilder();
  const hw = big ? 2.0 : 1.05, hd = big ? 3.0 : 1.1, h = big ? 3.0 : 2.1, hang = big ? 6.0 : 3.8;
  const yb = -hang - h;
  b.setMaterial(paint());
  box(b, -hw, yb, -hd, hw, yb + 0.7, hd);
  box(b, -hw, yb + h - 0.35, -hd, hw, yb + h, hd);
  b.setMaterial(litGlass());
  box(b, -hw + 0.04, yb + 0.7, -hd + 0.04, hw - 0.04, yb + h - 0.35, hd - 0.04, true);
  b.setMaterial(plain(GREY, 0.5, 0.8));
  box(b, -0.08, yb + h, -0.08, 0.08, -0.2, 0.08, true);
  box(b, -0.25, -0.35, -(big ? 1.5 : 0.4), 0.25, 0.1, big ? 1.5 : 0.4);
  return b.build();
}

// ---------------------------------------------------------------- boats
function hullPrism(b: MeshBuilder, L: number, W: number, dTop: number, dBot: number, bowLen: number) {
  const hw = W / 2, zf = -L / 2, zr = L / 2;
  const top: V3[] = [[0, dTop, zf], [hw, dTop, zf + bowLen], [hw, dTop, zr], [-hw, dTop, zr], [-hw, dTop, zf + bowLen]];
  const bot: V3[] = [[0, dBot, zf + bowLen * 0.4], [hw * 0.6, dBot, zf + bowLen], [hw * 0.6, dBot, zr - 0.3], [-hw * 0.6, dBot, zr - 0.3], [-hw * 0.6, dBot, zf + bowLen]];
  const c: V3 = [0, (dTop + dBot) / 2, 0];
  face(b, top, c); face(b, bot, c);
  for (let i = 0; i < 5; i++) { const j = (i + 1) % 5; face(b, [bot[i], bot[j], top[j], top[i]], c); }
}

function steamer(): MeshData {
  const b = new MeshBuilder();
  b.setMaterial(paint());
  hullPrism(b, 62, 8.5, 2.2, -1.6, 12);
  // paddle boxes
  b.setMaterial(paint());
  for (const s of [-1, 1]) box(b, s * 4.2 - 1.1, 0.4, -3.5, s * 4.2 + 1.1, 3.4, 3.5);
  // superstructure with lit windows
  b.setMaterial(paint());
  box(b, -3.6, 2.2, -14, 3.6, 2.5, 22, true);
  b.setMaterial(litGlass());
  box(b, -3.55, 2.5, -13, 3.55, 4.3, 21, true);
  b.setMaterial(paint());
  box(b, -3.8, 4.3, -14, 3.8, 4.6, 22.5, true);
  b.setMaterial(litGlass());
  box(b, -3.0, 4.6, -6, 3.0, 6.0, 10, true);
  b.setMaterial(paint());
  box(b, -3.4, 6.0, -7, 3.4, 6.25, 11, true);
  // wheelhouse + funnel
  b.setMaterial(glass());
  box(b, -1.8, 6.25, -6, 1.8, 7.8, -3, true);
  b.setMaterial(plain([0.85, 0.65, 0.12], 0.4));
  cylinder(b, [0, 6.2, 1.5], [0, 10.5, 2.2], 0.9, { segments: 10 });
  b.setMaterial(plain(DARK, 0.5));
  cylinder(b, [0, 10.5, 2.2], [0, 11.3, 2.35], 0.92, { segments: 10 });
  // flag pole
  b.setMaterial(plain(WHITE));
  cylinder(b, [0, 4.6, 26], [0, 8.5, 26.5], 0.06, { segments: 4, caps: false });
  b.setMaterial(plain([0.8, 0.05, 0.04], 0.7));
  face(b, [[0, 7.6, 26.5], [0, 7.6, 28], [0, 8.5, 28], [0, 8.5, 26.5]], [0, 8, 27], true);
  return b.build();
}

function sailboat(): MeshData {
  const b = new MeshBuilder();
  b.setMaterial(paint());
  hullPrism(b, 8.5, 2.8, 0.7, -0.5, 2.6);
  b.setMaterial(plain(DARK, 0.8));
  box(b, -0.05, -1.6, -0.5, 0.05, -0.4, 0.6, true);
  b.setMaterial(plain([0.75, 0.75, 0.77], 0.35, 0.9));
  cylinder(b, [0, 0.7, -1.0], [0, 11.5, -1.0], 0.07, { segments: 5, caps: false });
  // main sail + jib (two sided canvas)
  b.setMaterial(plain([0.9, 0.9, 0.88], 0.85));
  face(b, [[0, 1.4, -0.95], [0, 1.4, 2.8], [0, 11.2, -0.95]], [0.5, 4, 0], true);
  face(b, [[0, 0.8, -1.1], [0, 9.8, -1.1], [0, 0.8, -4.1]], [0.5, 4, -2], true);
  return b.build();
}

function motorboat(): MeshData {
  const b = new MeshBuilder();
  b.setMaterial(paint());
  hullPrism(b, 6.2, 2.3, 0.75, -0.35, 2.2);
  b.setMaterial(glass());
  taper(b, -0.9, 0.9, 0.75, 1.3, -0.9, -0.3, -0.6, -0.4, 0.1);
  b.setMaterial(plain([0.5, 0.35, 0.22], 0.7));
  box(b, -0.95, 0.75, 0.2, 0.95, 0.95, 2.6, true);
  return b.build();
}

// ---------------------------------------------------------------- aircraft
function airliner(): MeshData {
  const b = new MeshBuilder();
  const L = 38, r = 2.0;
  b.setMaterial(paint());
  // fuselage: cylinder + nose cone + tail cone
  cylinder(b, [0, 0, -L / 2 + 5], [0, 0, L / 2 - 8], r, { segments: 12, caps: false });
  cylinder(b, [0, 0, -L / 2 + 5], [0, -0.3, -L / 2], r, { r2: 0.25, segments: 12 });
  cylinder(b, [0, 0, L / 2 - 8], [0, 1.2, L / 2], r, { r2: 0.3, segments: 12 });
  // wings (swept, slight dihedral): two-sided thin plates via prisms
  const sweep = 0.55;
  for (const s of [-1, 1]) {
    const root: V3[] = [[s * r * 0.8, -0.8, -3.5], [s * r * 0.8, -0.8, 3.5]];
    const tipZ = 17 * sweep;
    const tip: V3[] = [[s * 17.5, 0.9, -3.5 + tipZ + 2.5], [s * 17.5, 0.9, -3.5 + tipZ + 4.2]];
    prism(b, [[root[0][0], -0.95, root[0][2]], [root[1][0], -0.95, root[1][2]], [tip[1][0], 0.82, tip[1][2]], [tip[0][0], 0.82, tip[0][2]]],
      [[root[0][0], -0.55, root[0][2]], [root[1][0], -0.55, root[1][2]], [tip[1][0], 0.92, tip[1][2]], [tip[0][0], 0.92, tip[0][2]]]);
    // horizontal stabiliser
    prism(b, [[s * 0.5, 0.6, 14], [s * 0.5, 0.6, 18.5], [s * 6.2, 1.2, 20.5], [s * 6.2, 1.2, 18.6]],
      [[s * 0.5, 0.85, 14], [s * 0.5, 0.85, 18.5], [s * 6.2, 1.35, 20.5], [s * 6.2, 1.35, 18.6]]);
    // engine nacelle under the wing
    b.setMaterial(plain([0.6, 0.6, 0.62], 0.4, 0.6));
    cylinder(b, [s * 5.8, -1.7, -4.5], [s * 5.8, -1.7, 0.2], 1.05, { r2: 0.8, segments: 10 });
    b.setMaterial(paint());
  }
  // fin
  prism(b, [[-0.2, 1.5, 12.5], [-0.2, 1.5, 19], [-0.2, 8.5, 20.5], [-0.2, 8.5, 17.2]], [[0.2, 1.5, 12.5], [0.2, 1.5, 19], [0.2, 8.5, 20.5], [0.2, 8.5, 17.2]]);
  b.setMaterial(litGlass());
  for (const s of [-1, 1]) face(b, [[s * (r + 0.02), 0.35, -13], [s * (r + 0.02), 0.35, 11], [s * (r + 0.02), 0.65, 11], [s * (r + 0.02), 0.65, -13]], [0, 0.5, 0]);
  return b.build();
}

function heli(): MeshData {
  const b = new MeshBuilder();
  b.setMaterial(paint());
  sphere(b, [0, 1.75, -0.6], [1.0, 1.05, 2.4], 10);
  cylinder(b, [0, 2.1, 1.2], [0, 2.3, 7.2], 0.42, { r2: 0.2, segments: 8 });
  // fin + stabiliser
  prism(b, [[-0.06, 2.0, 6.6], [-0.06, 2.0, 7.6], [-0.06, 3.6, 7.8], [-0.06, 3.6, 7.2]], [[0.06, 2.0, 6.6], [0.06, 2.0, 7.6], [0.06, 3.6, 7.8], [0.06, 3.6, 7.2]]);
  b.setMaterial(plain(WHITE, 0.4));
  box(b, -1.2, 2.25, 6.2, 1.2, 2.35, 6.8);
  b.setMaterial(glass());
  sphere(b, [0, 1.95, -2.0], [0.88, 0.8, 1.15], 8);
  // engine housing + mast
  b.setMaterial(paint());
  box(b, -0.65, 2.55, -0.9, 0.65, 3.05, 1.2);
  b.setMaterial(plain(DARK, 0.5, 0.7));
  cylinder(b, [0, 3.0, 0], [0, 3.5, 0], 0.15, { segments: 6 });
  // skids
  for (const s of [-1, 1]) {
    cylinder(b, [s * 1.05, 0.08, -2.2], [s * 1.05, 0.08, 1.6], 0.06, { segments: 5 });
    cylinder(b, [s * 1.05, 0.08, -1.2], [s * 0.6, 0.9, -1.0], 0.05, { segments: 4, caps: false });
    cylinder(b, [s * 1.05, 0.08, 0.9], [s * 0.6, 0.9, 0.9], 0.05, { segments: 4, caps: false });
  }
  return b.build();
}

function glider(): MeshData {
  const b = new MeshBuilder();
  b.setMaterial(paint());
  cylinder(b, [0, 0, -3.4], [0, 0.1, 0.5], 0.42, { r2: 0.38, segments: 10 });
  cylinder(b, [0, 0.1, 0.5], [0, 0.35, 4.0], 0.38, { r2: 0.12, segments: 8 });
  cylinder(b, [0, 0, -3.4], [0, -0.05, -3.9], 0.42, { r2: 0.05, segments: 10 });
  for (const s of [-1, 1]) {
    prism(b, [[s * 0.3, 0.25, -1.4], [s * 0.3, 0.25, -0.4], [s * 9, 0.75, -0.75], [s * 9, 0.75, -1.25]],
      [[s * 0.3, 0.38, -1.4], [s * 0.3, 0.38, -0.4], [s * 9, 0.8, -0.75], [s * 9, 0.8, -1.25]]);
  }
  prism(b, [[-0.05, 0.3, 3.2], [-0.05, 0.3, 4.1], [-0.05, 1.5, 4.2], [-0.05, 1.5, 3.7]], [[0.05, 0.3, 3.2], [0.05, 0.3, 4.1], [0.05, 1.5, 4.2], [0.05, 1.5, 3.7]]);
  box(b, -1.4, 1.5, 3.7, 1.4, 1.56, 4.25);
  b.setMaterial(glass());
  sphere(b, [0, 0.35, -2.0], [0.36, 0.3, 0.95], 8);
  return b.build();
}

function paraglider(): MeshData {
  const b = new MeshBuilder();
  b.setMaterial(matte());
  // arched canopy: 9 cells, span 11 m, chord 2.6 m, lines 7 m; pilot at the origin
  const cells = 10, span = 11, R = 7.5;
  const th = span / R; // total arc angle
  for (let i = 0; i < cells; i++) {
    const a0 = -th / 2 + (th * i) / cells, a1 = -th / 2 + (th * (i + 1)) / cells;
    const p = (a: number, z: number, t: number): V3 => [Math.sin(a) * (R + t), Math.cos(a) * (R + t) - 0.5, z];
    const chord0 = 2.7 * (1 - 0.35 * Math.abs(a0 / (th / 2))), chord1 = 2.7 * (1 - 0.35 * Math.abs(a1 / (th / 2)));
    prism(b, [p(a0, -chord0 * 0.4, 0), p(a1, -chord1 * 0.4, 0), p(a1, chord1 * 0.6, 0), p(a0, chord0 * 0.6, 0)],
      [p(a0, -chord0 * 0.4, 0.28), p(a1, -chord1 * 0.4, 0.22), p(a1, chord1 * 0.6, 0.12), p(a0, chord0 * 0.6, 0.12)]);
  }
  b.setMaterial(plain([0.12, 0.12, 0.14], 0.8));
  box(b, -0.25, -0.5, -0.4, 0.25, 0.4, 0.5);
  b.setMaterial(plain([0.8, 0.2, 0.1], 0.7));
  box(b, -0.15, 0.4, -0.15, 0.15, 0.75, 0.15);
  return b.build();
}

function balloon(): MeshData {
  const b = new MeshBuilder();
  // envelope: 12 gores alternating tint / white, profile radius(h) from a teardrop
  const gores = 12, rings = 10;
  const prof: [number, number][] = [];
  for (let k = 0; k <= rings; k++) {
    const t = k / rings; // 0 bottom (throat) .. 1 crown
    const ang = t * Math.PI;
    const r = k === rings ? 0 : 2.2 + 7.2 * Math.sin(ang * 0.82 + 0.25) * (t < 0.15 ? 0.4 + t * 4 : 1);
    prof.push([Math.max(0, Math.min(9.2, r)), 4 + 18.5 * (1 - Math.cos(t * Math.PI * 0.62)) / (1 - Math.cos(Math.PI * 0.62))]);
  }
  for (let g = 0; g < gores; g++) {
    b.setMaterial(g % 2 ? matte() : plain([0.85, 0.85, 0.82], 0.8));
    const a0 = (g / gores) * Math.PI * 2, a1 = ((g + 1) / gores) * Math.PI * 2;
    const ids: number[][] = [];
    for (let k = 0; k <= rings; k++) {
      const [r, y] = prof[k];
      const row: number[] = [];
      for (const a of [a0, a1]) {
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        const nx = Math.cos(a), nz = Math.sin(a);
        const ny = (k / rings - 0.45) * 1.6;
        const l = Math.hypot(nx, ny, nz);
        row.push(b.vertex(x, y, z, nx / l, ny / l, nz / l));
      }
      ids.push(row);
    }
    for (let k = 0; k < rings; k++) { b.tri(ids[k][0], ids[k + 1][1], ids[k][1]); b.tri(ids[k][0], ids[k + 1][0], ids[k + 1][1]); }
  }
  // basket, burner frame and flame (part 3 = flicker emissive)
  b.setMaterial(plain([0.35, 0.24, 0.12], 0.9));
  box(b, -0.7, 0, -0.7, 0.7, 1.1, 0.7);
  b.setMaterial(plain(GREY, 0.4, 0.9));
  box(b, -0.35, 2.4, -0.35, 0.35, 2.8, 0.35);
  b.setPart(3);
  b.setMaterial(lamp([1, 0.55, 0.15], 0.9));
  cylinder(b, [0, 2.85, 0], [0, 4.6, 0], 0.32, { r2: 0.05, segments: 6 });
  b.setPart(0);
  return b.build();
}

// ---------------------------------------------------------------- animals
function bird(): MeshData {
  const b = new MeshBuilder();
  b.setMaterial(matte());
  sphere(b, [0, 0, 0], [0.06, 0.06, 0.2], 6);
  b.setPart(1);
  for (const s of [-1, 1]) face(b, [[s * 0.04, 0, -0.08], [s * 0.5, 0.02, 0.02], [s * 0.5, 0.02, 0.1], [s * 0.04, 0, 0.12]], [0, -1, 0], true);
  b.setPart(0);
  face(b, [[0, 0, 0.15], [-0.08, 0, 0.3], [0.08, 0, 0.3]], [0, -1, 0], true);
  return b.build();
}

function cow(): MeshData {
  const b = new MeshBuilder();
  b.setMaterial(matte());
  box(b, -0.36, 0.75, -0.9, 0.36, 1.4, 0.95);
  box(b, -0.18, 0.95, -1.45, 0.18, 1.35, -0.9);
  b.setMaterial(plain([0.85, 0.83, 0.8], 0.8));
  for (const sx of [-1, 1]) for (const z of [-0.7, 0.75]) box(b, sx * 0.25 - 0.07, 0, z - 0.07, sx * 0.25 + 0.07, 0.78, z + 0.07, true);
  return b.build();
}

/** Build every mesh (index = MeshId). */
export function buildLifeMeshes(): MeshData[] {
  const out: MeshData[] = new Array(MESH_COUNT);
  out[MeshId.CAR_SEDAN] = car('sedan');
  out[MeshId.CAR_HATCH] = car('hatch');
  out[MeshId.CAR_ESTATE] = car('estate');
  out[MeshId.VAN] = van();
  out[MeshId.TRUCK] = truck(false);
  out[MeshId.SEMI] = truck(true);
  out[MeshId.BUS] = bus(false);
  out[MeshId.COACH] = bus(true);
  out[MeshId.LOCO] = railCar(18.5, 2.95, 4.3, 2, { windows: false, band: [0.85, 0.85, 0.83] });
  out[MeshId.IC_COACH] = railCar(26.4, 2.85, 4.05, 0, { band: [0.08, 0.08, 0.09] });
  out[MeshId.EMU_HEAD] = railCar(17.5, 2.9, 4.1, 1, { band: [0.15, 0.15, 0.16] });
  out[MeshId.EMU_MID] = railCar(15.5, 2.9, 4.1, 0, { band: [0.15, 0.15, 0.16] });
  out[MeshId.NG_HEAD] = railCar(15.5, 2.65, 3.6, 1, { band: [0.9, 0.9, 0.88] });
  out[MeshId.NG_COACH] = railCar(15.0, 2.65, 3.6, 0, { band: [0.9, 0.9, 0.88] });
  out[MeshId.GONDOLA] = cabin(false);
  out[MeshId.AERIAL_TRAM] = cabin(true);
  out[MeshId.STEAMER] = steamer();
  out[MeshId.SAILBOAT] = sailboat();
  out[MeshId.MOTORBOAT] = motorboat();
  out[MeshId.AIRLINER] = airliner();
  out[MeshId.HELI] = heli();
  out[MeshId.GLIDER] = glider();
  out[MeshId.PARAGLIDER] = paraglider();
  out[MeshId.BALLOON] = balloon();
  out[MeshId.BIRD] = bird();
  out[MeshId.COW] = cow();
  return out;
}

/** Bounding radius per mesh (for culling), computed from the built data. */
export function meshRadius(m: MeshData): number {
  const b = m.bounds;
  return Math.hypot(Math.max(-b.min[0], b.max[0]), Math.max(-b.min[1], b.max[1]), Math.max(-b.min[2], b.max[2]));
}
