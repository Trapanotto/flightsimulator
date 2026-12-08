// Procedural skinned pilot meshes (no external assets). One body for all styles (proportioned 1.78 m figure with
// shaped torso, tapered limbs, hands with fingers, feet in boots) plus style specific clothing and headgear:
//
//   trainer  – PC-21: olive flight suit, white hard-shell helmet with visor, oxygen mask, harness
//   fighter  – F/A-18: darker flight suit with anti-g trousers, grey helmet with mirrored visor, mask + hoses, harness
//   ga       – Cessna: light-blue shirt with epaulettes, dark trousers, headset with boom microphone, sunglasses
//   airline  – A320: navy jacket with gold stripes, white shirt, tie, peaked cap
//
// plus an optional rescue rig (flag FLAG.rig: container, risers, chest and leg straps) shown when jumping.
// Vertices are skinned to the 15 skeleton bones with two-bone blends at all joints (soft transitions).
import { JOINT_INDEX as J } from '../skeleton';
import {
  FLAG, KIND, SkinBuilder, VERTEX_FLOATS, chainY, mat, rigid,
  type Mat, type RGB, type Ring, type V3,
} from './skinBuilder';

export type PilotStyle = 'trainer' | 'fighter' | 'ga' | 'airline';
export const PILOT_STYLES: PilotStyle[] = ['trainer', 'fighter', 'ga', 'airline'];
export const STYLE_FOR_AIRCRAFT: Record<string, PilotStyle> = { pc21: 'trainer', fa18: 'fighter', c172: 'ga', c172f: 'ga', a320: 'airline' };
export { VERTEX_FLOATS };

const SKIN: RGB = [0.5, 0.3, 0.215];
const SKIN_DARK: RGB = [0.4, 0.22, 0.15];
const HAIR: RGB = [0.045, 0.03, 0.022];
const BLACK: RGB = [0.018, 0.018, 0.02];
const WEB: RGB = [0.03, 0.03, 0.032];
const GOLD: RGB = [0.62, 0.42, 0.08];
const STEEL: RGB = [0.62, 0.63, 0.66];

interface Palette { suit: RGB; suit2: RGB; trousers: RGB; boot: RGB; glove: RGB; helmet: RGB; visor: RGB; accent: RGB }
const PALETTES: Record<PilotStyle, Palette> = {
  trainer: { suit: [0.075, 0.095, 0.055], suit2: [0.06, 0.075, 0.045], trousers: [0.075, 0.095, 0.055], boot: [0.03, 0.022, 0.018], glove: [0.2, 0.15, 0.09], helmet: [0.6, 0.61, 0.6], visor: [0.09, 0.075, 0.04], accent: [0.55, 0.03, 0.03] },
  fighter: { suit: [0.05, 0.065, 0.045], suit2: [0.04, 0.05, 0.035], trousers: [0.05, 0.065, 0.045], boot: [0.02, 0.018, 0.016], glove: [0.14, 0.15, 0.1], helmet: [0.45, 0.47, 0.48], visor: [0.1, 0.07, 0.025], accent: [0.55, 0.03, 0.03] },
  ga: { suit: [0.3, 0.42, 0.56], suit2: [0.22, 0.33, 0.47], trousers: [0.035, 0.04, 0.055], boot: [0.07, 0.04, 0.025], glove: SKIN, helmet: [0.02, 0.02, 0.022], visor: [0.03, 0.03, 0.035], accent: [0.04, 0.05, 0.08] },
  airline: { suit: [0.012, 0.02, 0.05], suit2: [0.8, 0.8, 0.78], trousers: [0.012, 0.02, 0.05], boot: [0.012, 0.012, 0.014], glove: SKIN, helmet: [0.012, 0.02, 0.05], visor: [0.03, 0.03, 0.035], accent: GOLD },
};

/** Point on the front surface of the torso at height y and lateral offset x (off = outward offset). */
function torsoFront(y: number, x = 0, off = 0.002): V3 {
  const p = prof(TORSO, y);
  const k = Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs(x) / p.rx), 2.2)), 1 / 2.2);
  return [x, y, p.cz - p.rz * k - off];
}

/** Piecewise-linear profile table helper: rows [y, rx, rz, cx, cz]. */
type Row = [number, number, number, number, number];
function prof(t: Row[], y: number): { rx: number; rz: number; cx: number; cz: number } {
  if (y >= t[0][0]) return { rx: t[0][1], rz: t[0][2], cx: t[0][3], cz: t[0][4] };
  for (let i = 1; i < t.length; i++) {
    if (y >= t[i][0]) {
      const a = t[i - 1], b = t[i], k = (a[0] - y) / (a[0] - b[0]);
      return { rx: a[1] + (b[1] - a[1]) * k, rz: a[2] + (b[2] - a[2]) * k, cx: a[3] + (b[3] - a[3]) * k, cz: a[4] + (b[4] - a[4]) * k };
    }
  }
  const l = t[t.length - 1];
  return { rx: l[1], rz: l[2], cx: l[3], cz: l[4] };
}
/** Point on a superellipse cross-section of a profile row at height y, angle th (0 = +X, -90 deg = front), offset outward. */
function onProf(t: Row[], y: number, th: number, off = 0, n = 2.2, mirror = 1): V3 {
  const p = prof(t, y);
  const c = Math.cos(th), s = Math.sin(th);
  const x = Math.sign(c) * Math.pow(Math.abs(c), 2 / n) * (p.rx + off);
  const z = Math.sign(s) * Math.pow(Math.abs(s), 2 / n) * (p.rz + off);
  return [mirror * (p.cx + x), y, p.cz + z];
}

// ---------------------------------------------------------------- body profiles (rest pose)
const TORSO: Row[] = [
  [0.585, 0.06, 0.058, 0, 0],
  [0.56, 0.088, 0.072, 0, 0],
  [0.535, 0.15, 0.092, 0, 0],
  [0.48, 0.2, 0.112, 0, -0.004],
  [0.4, 0.196, 0.122, 0, -0.012],
  [0.28, 0.182, 0.115, 0, -0.006],
  [0.16, 0.166, 0.108, 0, 0],
  [0.06, 0.16, 0.105, 0, 0.002],
  [-0.04, 0.176, 0.115, 0, 0.004],
  [-0.12, 0.172, 0.112, 0, 0.004],
  [-0.2, 0.15, 0.1, 0, 0.004],
];
/** Leg profile centred on x = 0 (mirror by side * 0.1). */
const LEG: Row[] = [
  [0.02, 0.088, 0.092, 0, 0],
  [-0.08, 0.092, 0.096, 0, 0],
  [-0.22, 0.082, 0.086, 0, -0.002],
  [-0.36, 0.068, 0.072, 0, -0.004],
  [-0.46, 0.06, 0.066, 0, -0.004],
  [-0.52, 0.06, 0.068, 0, 0],
  [-0.62, 0.056, 0.063, 0, 0.012],
  [-0.74, 0.043, 0.047, 0, 0.01],
  [-0.84, 0.037, 0.041, 0, 0.01],
];
/** Arm profile, cx relative to the arm axis (axis x is a function of y, see armX). */
const ARM: Row[] = [
  [0.565, 0.045, 0.05, 0, 0],
  [0.53, 0.062, 0.066, 0, 0],
  [0.46, 0.061, 0.063, 0, 0],
  [0.36, 0.054, 0.056, 0, 0],
  [0.26, 0.05, 0.052, 0, 0],
  [0.22, 0.047, 0.05, 0, 0],
  [0.12, 0.043, 0.045, 0, 0],
  [0.0, 0.036, 0.038, 0, 0],
  [-0.035, 0.034, 0.036, 0, 0],
];
const armX = (y: number) => (y >= 0.22 ? 0.205 + 0.03 * Math.min(1, (0.5 - y) / 0.28) * (y < 0.5 ? 1 : 0) : 0.235 + 0.01 * (0.22 - y) / 0.25);
const ARM_Z = 0.01;
const HEAD: Row[] = [
  [0.865, 0.012, 0.02, 0, 0.012],
  [0.855, 0.038, 0.056, 0, 0.012],
  [0.835, 0.062, 0.082, 0, 0.012],
  [0.805, 0.075, 0.094, 0, 0.01],
  [0.765, 0.078, 0.096, 0, 0.008],
  [0.72, 0.076, 0.092, 0, 0.005],
  [0.68, 0.07, 0.085, 0, -0.005],
  [0.65, 0.058, 0.072, 0, -0.015],
  [0.625, 0.035, 0.05, 0, -0.03],
];

const D = Math.PI / 180;
const FRONT = -Math.PI / 2; // angle of the -Z direction in ring space (u = +X, v = +Z)

export interface PilotMeshData { vertices: Float32Array; indices: Uint16Array | Uint32Array; vertexCount: number; triCount: number }

/** Build a pilot mesh. seg = radial segments (14 high, 8 low); detail = small items (fingers, pockets, buckles). */
export function buildPilotMesh(style: PilotStyle, seg = 14, detail = true): PilotMeshData {
  const b = new SkinBuilder(seg, detail);
  const P = PALETTES[style];
  const civ = style === 'ga' || style === 'airline';
  const pel = J.pelvis, tor = J.torso, hd = J.head;
  const sideBones = (s: -1 | 1) => s < 0
    ? { ua: J.upperArmL, la: J.lowerArmL, hand: J.handL, ul: J.upperLegL, ll: J.lowerLegL, ft: J.footL }
    : { ua: J.upperArmR, la: J.lowerArmR, hand: J.handR, ul: J.upperLegR, ll: J.lowerLegR, ft: J.footR };
  const torsoChain = chainY([hd, tor, pel], [[0.625, 0.04], [0.05, 0.075]]);
  const legChain = (s: -1 | 1) => { const k = sideBones(s); return chainY([pel, k.ul, k.ll, k.ft], [[0.0, 0.05], [-0.46, 0.06], [-0.84, 0.035]]); };
  const armChain = (s: -1 | 1) => { const k = sideBones(s); return chainY([tor, k.ua, k.la, k.hand], [[0.5, 0.07], [0.22, 0.05], [-0.03, 0.022]]); };

  const suitCloth = (col: RGB): Mat => mat(col, 0.88, KIND.cloth, 0, 0.95);
  const set = (m: Mat, skin = b.skin, flags: number = FLAG.body) => { b.m = m; b.skin = skin; b.flags = flags; };

  // ================================================================== torso + neck
  {
    const upperCol = civ ? P.suit : P.suit;
    const lowerCol = civ ? P.trousers : P.suit;
    const rings: Ring[] = [];
    const ys = [-0.215, -0.2, -0.12, -0.04, 0.057, 0.063, 0.16, 0.28, 0.4, 0.48, 0.535, 0.56, 0.585];
    for (const y of ys) {
      const p = prof(TORSO, y);
      const closing = y < -0.21;
      rings.push({ c: [p.cx, y, p.cz], rx: closing ? 0.01 : p.rx, rz: closing ? 0.01 : p.rz, col: y < 0.06 ? lowerCol : upperCol, ao: y < -0.1 ? 0.8 : 1 });
    }
    // sharp shirt / trousers (or suit) transition at the belt line for civil styles
    set(suitCloth(upperCol), torsoChain);
    b.sweep(rings);
    // neck (skin) + collar
    set(mat(SKIN, 0.55, KIND.skin, 0, 0.92), torsoChain);
    const neck: Ring[] = [];
    for (const [y, rx, rz, cz] of [[0.575, 0.06, 0.058, 0], [0.6, 0.054, 0.055, 0.003], [0.635, 0.05, 0.053, 0.006], [0.665, 0.049, 0.052, 0.008]] as [number, number, number, number][]) neck.push({ c: [0, y, cz], rx, rz });
    b.sweep(neck);
    // collar band
    set(suitCloth(civ && style === 'airline' ? P.suit2 : P.suit2 === P.suit ? P.suit : P.suit), torsoChain);
    if (style === 'airline') set(mat([0.8, 0.8, 0.78], 0.8, KIND.cloth), torsoChain);
    else if (style === 'ga') set(mat(P.suit, 0.85, KIND.cloth), torsoChain);
    else set(mat(P.suit2, 0.88, KIND.cloth), torsoChain);
    b.sweep([
      { c: [0, 0.572, 0.003], rx: 0.07, rz: 0.066 }, { c: [0, 0.595, 0.004], rx: 0.064, rz: 0.062 }, { c: [0, 0.62, 0.006], rx: 0.062, rz: 0.06 }, { c: [0, 0.628, 0.006], rx: 0.058, rz: 0.057 },
    ]);
  }

  // ================================================================== legs, boots
  for (const s of [-1, 1] as const) {
    const k = sideBones(s);
    const lx = 0.1 * s;
    set(suitCloth(P.trousers), legChain(s));
    const rings: Ring[] = [];
    for (const r of LEG) rings.push({ c: [lx + r[3], r[0], r[4]], rx: r[1], rz: r[2], ao: r[0] < -0.4 && r[0] > -0.55 ? 0.92 : 1 });
    b.sweep(rings);
    // boot / shoe shaft + foot
    const bootMat: Mat = civ ? mat(P.boot, 0.45, KIND.leather, 0, 0.95) : mat(P.boot, 0.5, KIND.leather, 0, 0.95);
    set(bootMat, legChain(s));
    const shaftTop = civ ? -0.8 : -0.69;
    const shaft: Ring[] = [];
    for (const y of [shaftTop + 0.012, shaftTop, shaftTop - 0.06, -0.8, -0.84, -0.87]) {
      const q = prof(LEG, Math.max(y, -0.84));
      const top = y > shaftTop;
      shaft.push({ c: [lx, y, q.cz + 0.002], rx: q.rx + (top ? 0.004 : 0.008), rz: q.rz + (top ? 0.004 : 0.008) });
    }
    b.sweep(shaft);
    // foot (sweep along -Z), sole painted dark
    const sole: RGB = civ ? [0.02, 0.018, 0.016] : [0.012, 0.012, 0.012];
    const fz: [number, number, number, number][] = [[0.088, -0.866, 0.04, 0.056], [0.05, -0.862, 0.047, 0.06], [0.0, -0.862, 0.05, 0.062], [-0.06, -0.876, 0.054, 0.05], [-0.12, -0.89, 0.056, 0.037], [-0.18, -0.9, 0.047, 0.027], [-0.218, -0.906, 0.03, 0.017]];
    const fr: Ring[] = fz.map(([z, y, rx, ry]) => ({ c: [lx, y, z], rx, rz: ry, u: [1, 0, 0], v: [0, 1, 0], n: 2.6 }));
    b.sweep(fr, { paint: (p, c) => { if (p[1] < -0.903 || (p[1] < -0.895 && p[2] > -0.12 && p[2] < 0.07)) { c[0] = sole[0]; c[1] = sole[1]; c[2] = sole[2]; } } });
    void k;
  }

  // ================================================================== arms, hands
  for (const s of [-1, 1] as const) {
    const k = sideBones(s);
    const armRings = (y0: number, y1: number): Ring[] => {
      // rings of the arm profile between y1 (top) and y0 (bottom), with interpolated ends
      const ys = [y1, ...ARM.map((r) => r[0]).filter((y) => y < y1 - 1e-6 && y > y0 + 1e-6), y0];
      return ys.map((y) => { const p = prof(ARM, y); return { c: [s * armX(y), y, ARM_Z] as V3, rx: p.rx, rz: p.rz, ao: y > 0.5 ? 0.85 : 1 }; });
    };
    if (style === 'ga') {
      // short sleeves: shirt down to above the elbow, bare skin below
      set(suitCloth(P.suit), armChain(s));
      b.sweep(armRings(0.3, 0.565));
      const hem = prof(ARM, 0.3);
      b.sweep([{ c: [s * armX(0.31), 0.31, ARM_Z], rx: hem.rx + 0.003, rz: hem.rz + 0.003 }, { c: [s * armX(0.295), 0.295, ARM_Z], rx: hem.rx + 0.003, rz: hem.rz + 0.003 }]);
      set(mat(SKIN, 0.55, KIND.skin, 0, 0.95), armChain(s));
      b.sweep(armRings(-0.035, 0.31));
    } else {
      set(suitCloth(P.suit), armChain(s));
      b.sweep(armRings(-0.035, 0.565));
    }
    // cuffs
    if (style === 'airline') {
      set(mat([0.8, 0.8, 0.78], 0.8, KIND.cloth), armChain(s));
      b.sweep([{ c: [s * armX(0.02), 0.04, ARM_Z], rx: 0.04, rz: 0.042 }, { c: [s * armX(-0.0), 0.0, ARM_Z], rx: 0.04, rz: 0.042 }, { c: [s * armX(-0.04), -0.04, ARM_Z], rx: 0.037, rz: 0.04 }]);
      // gold sleeve stripes
      set(mat(GOLD, 0.35, KIND.metal, 0.8, 0.95), armChain(s));
      for (const y of [0.17, 0.14, 0.11, 0.08]) { const q = prof(ARM, y); b.sweep([{ c: [s * armX(y + 0.007), y + 0.007, ARM_Z], rx: q.rx + 0.0018, rz: q.rz + 0.0018 }, { c: [s * armX(y - 0.007), y - 0.007, ARM_Z], rx: q.rx + 0.0018, rz: q.rz + 0.0018 }]); }
    } else if (!civ) {
      // flight suit cuff
      set(mat(P.suit2, 0.9, KIND.webbing), armChain(s));
      const yy = 0.03, q = prof(ARM, yy);
      b.sweep([{ c: [s * armX(yy + 0.012), yy + 0.012, ARM_Z], rx: q.rx + 0.003, rz: q.rz + 0.003 }, { c: [s * armX(yy - 0.012), yy - 0.012, ARM_Z], rx: q.rx + 0.003, rz: q.rz + 0.003 }]);
    } else if (style === 'ga' && s < 0) {
      // wrist watch
      set(mat([0.05, 0.05, 0.055], 0.4, KIND.rubber), armChain(s));
      b.sweep([{ c: [s * armX(0.04), 0.04, ARM_Z], rx: 0.038, rz: 0.04 }, { c: [s * armX(0.02), 0.02, ARM_Z], rx: 0.038, rz: 0.04 }]);
      if (detail) { set(mat(STEEL, 0.25, KIND.metal, 0.9), armChain(s)); b.pillow([s * armX(0.03), 0.03, ARM_Z - 0.04], [0.02, 0.012, 0.006]); }
    }
    // ---- hand (glove for flight styles, bare for civil styles)
    const gloveMat: Mat = civ ? mat(SKIN, 0.55, KIND.skin, 0, 0.95) : mat(P.glove, 0.62, KIND.leather, 0, 0.95);
    set(gloveMat, rigid(k.hand));
    b.skin = armChain(s); // wrist blends with the forearm
    const hx = s * 0.245;
    const palm: Ring[] = [
      { c: [hx, -0.03, 0], rx: 0.034, rz: 0.03 }, { c: [hx, -0.05, 0.0], rx: 0.039, rz: 0.024 }, { c: [hx, -0.085, -0.004], rx: 0.043, rz: 0.02 },
      { c: [hx, -0.115, -0.008], rx: 0.041, rz: 0.018 }, { c: [hx, -0.135, -0.012], rx: 0.034, rz: 0.014 }, { c: [hx, -0.14, -0.014], rx: 0.005, rz: 0.005 },
    ];
    b.sweep(palm);
    b.skin = rigid(k.hand);
    if (detail) {
      // four curled fingers
      const fl = [0.062, 0.075, 0.07, 0.056];
      for (let f = 0; f < 4; f++) {
        const fx = hx + s * (-0.0285 + f * 0.019) * -1;
        const len = fl[f];
        const pts: V3[] = [[fx, -0.125, -0.012], [fx, -0.125 - len * 0.45, -0.02], [fx + 0, -0.125 - len * 0.8, -0.04], [fx, -0.125 - len * 0.78, -0.062]];
        b.tube(pts, [0.0092, 0.0088, 0.0082, 0.0075], { flat: 1 });
      }
      // thumb (towards the body)
      const tx = hx - s * 0.036;
      b.tube([[tx, -0.06, -0.012], [tx - s * 0.008, -0.085, -0.03], [tx - s * 0.006, -0.105, -0.05]], [0.011, 0.0105, 0.0095]);
      if (!civ) {
        // glove cuff
        set(mat(P.glove, 0.7, KIND.leather), armChain(s));
        b.sweep([{ c: [s * armX(0.0), 0.0, ARM_Z], rx: 0.04, rz: 0.042 }, { c: [s * armX(-0.045), -0.045, ARM_Z], rx: 0.04, rz: 0.042 }]);
      }
    } else {
      b.pillow([hx, -0.125, -0.025], [0.03, 0.03, 0.02]);
    }
  }

  // ================================================================== head
  {
    set(mat(SKIN, 0.52, KIND.skin, 0, 0.95), rigid(hd), FLAG.head);
    const rings: Ring[] = HEAD.map((r) => ({ c: [r[3], r[0], r[4]], rx: r[1], rz: r[2] }));
    b.sweep(rings.slice().reverse(), { n: 2.4 });
    // face
    b.ellipsoid([0, 0.738, -0.093], [0.013, 0.027, 0.02]); // nose
    b.ellipsoid([0, 0.703, -0.082], [0.011, 0.009, 0.009]); // nose tip
    b.pillow([0, 0.782, -0.088], [0.062, 0.007, 0.011], { round: 3 }); // brow
    for (const s of [-1, 1]) {
      b.ellipsoid([s * 0.081, 0.745, 0.012], [0.008, 0.027, 0.018]); // ears
      set(mat([0.75, 0.74, 0.72], 0.2, KIND.glass), rigid(hd), FLAG.head);
      b.ellipsoid([s * 0.032, 0.762, -0.082], [0.0105, 0.0085, 0.008]); // eyeball
      set(mat([0.03, 0.02, 0.015], 0.15, KIND.glass), rigid(hd), FLAG.head);
      b.ellipsoid([s * 0.032, 0.762, -0.0895], [0.0058, 0.0058, 0.003]); // iris
      set(mat(SKIN_DARK, 0.5, KIND.skin), rigid(hd), FLAG.head);
    }
    set(mat([0.34, 0.12, 0.1], 0.45, KIND.skin), rigid(hd), FLAG.head);
    b.pillow([0, 0.677, -0.086], [0.021, 0.0035, 0.004], { round: 3 }); // mouth
    set(mat(SKIN, 0.52, KIND.skin, 0, 0.95), rigid(hd), FLAG.head);
    b.ellipsoid([0, 0.652, -0.055], [0.034, 0.02, 0.03]); // chin
  }
  // eyebrows / hair
  const hairCol = HAIR;
  const hairOn = style === 'ga' || style === 'airline';
  set(mat(hairCol, 0.75, KIND.hair, 0, 0.9), rigid(hd), FLAG.head);
  for (const s of [-1, 1]) b.pillow([s * 0.032, 0.782, -0.09], [0.019, 0.004, 0.006], { round: 3 }); // eyebrows
  void hairOn;
  if (style === 'ga') {
    // short hair: open shell over the skull (front hairline above the brow)
    const hr: Ring[] = [];
    for (const y of [0.86, 0.845, 0.82, 0.79, 0.75, 0.715, 0.69]) {
      const p = prof(HEAD, y);
      const gap = y > 0.8 ? 0.25 : y > 0.76 ? 1.1 : 1.3;
      hr.push({ c: [p.cx, y + 0.002, p.cz + 0.001], rx: p.rx + 0.004, rz: p.rz + 0.004, a0: FRONT + gap, a1: FRONT + 2 * Math.PI - gap });
    }
    b.sweep(hr.slice().reverse(), { n: 2.4 });
  }

  // ================================================================== style specific clothing
  if (style === 'trainer' || style === 'fighter') flightSuit(b, style, P, torsoChain, legChain, armChain, sideBones);
  else if (style === 'ga') gaShirt(b, P, torsoChain, legChain, armChain);
  else airlineUniform(b, P, torsoChain, legChain, armChain);

  // ================================================================== headgear
  if (style === 'trainer' || style === 'fighter') flightHelmet(b, style, P);
  else if (style === 'ga') headset(b, P);
  else peakedCap(b, P);

  // ================================================================== rescue rig (visible while jumping)
  rescueRig(b, style, P, torsoChain, legChain, sideBones);
  return b.build();
}

// ---------------------------------------------------------------------------------------------------------------
type Chain = ReturnType<typeof chainY>;
type SideBones = (s: -1 | 1) => { ua: number; la: number; hand: number; ul: number; ll: number; ft: number };

function flightSuit(b: SkinBuilder, style: PilotStyle, P: Palette, torsoChain: Chain, legChain: (s: -1 | 1) => Chain, armChain: (s: -1 | 1) => Chain, sideBones: SideBones) {
  const cloth = (c: RGB) => mat(c, 0.9, KIND.cloth, 0, 0.95);
  const web = mat(WEB, 0.85, KIND.webbing, 0, 0.95);
  const metal = mat(STEEL, 0.28, KIND.metal, 0.9, 1);
  const front = torsoFront;
  const set = (m: Mat, sk: Chain, fl: number = FLAG.body) => { b.m = m; b.skin = sk; b.flags = fl; };
  // front zipper + collar stand
  set(mat(P.suit2, 0.7, KIND.metal, 0.6), torsoChain);
  if (b.detail) {
    const pts: V3[] = []; for (let y = 0.54; y >= -0.06; y -= 0.1) pts.push(front(y, 0, 0.001));
    b.tube(pts, 0.0035, { capped: false });
  }
  // chest pockets with flaps (left + right), name tag, Swiss shoulder patch
  if (b.detail) {
    for (const s of [-1, 1]) {
      set(cloth(P.suit), torsoChain);
      const f = front(0.31, s * 0.092, 0.006);
      b.pillow([f[0], f[1], f[2] + 0.003], [0.052, 0.037, 0.0085], { round: 3 });
      set(cloth(P.suit2), torsoChain);
      const f2 = front(0.352, s * 0.092, 0.009);
      b.pillow([f2[0], f2[1], f2[2] + 0.002], [0.056, 0.013, 0.006], { round: 3 });
      // upper-arm pocket (left) + patch (right)
    }
    set(mat([0.2, 0.2, 0.2], 0.8, KIND.cloth), torsoChain);
    { const f = front(0.375, 0.084, 0.012); b.pillow([f[0], f[1], f[2]], [0.03, 0.009, 0.003], {}); }
    // Swiss flag patch on the right upper arm
    const k = sideBones(1);
    set(mat(P.accent, 0.8, KIND.cloth), armChain(1));
    b.pillow([armX0(0.4) + 0.056, 0.4, ARM_Z0], [0.003, 0.02, 0.016], {});
    void k;
    // belt (webbing) with buckle
    set(web, torsoChain);
    b.sweep([{ c: [0, 0.075, 0.002], rx: 0.166, rz: 0.108 }, { c: [0, 0.045, 0.002], rx: 0.166, rz: 0.108 }]);
    set(metal, torsoChain);
    b.pillow([0, 0.06, -0.112], [0.022, 0.016, 0.004], { round: 3 });
  }
  // thigh cargo pockets, knee pads, ankle zippers
  for (const s of [-1, 1] as const) {
    if (b.detail) {
      set(cloth(P.suit), legChain(s));
      const rr = prof(LEG, -0.2);
      b.pillow([s * (0.1 + rr.rx) + s * 0.004, -0.2, rr.rz * 0 + 0.0], [0.012, 0.075, 0.062], { round: 3 });
      set(cloth(P.suit2), legChain(s));
      b.pillow([s * (0.1 + rr.rx) + s * 0.01, -0.145, 0.0], [0.006, 0.017, 0.058], { round: 3 });
    }
    if (style === 'fighter') {
      // anti-g trousers: close fitting darker panels over the thighs and abdomen, lacing strips, hoses
      set(mat([0.035, 0.045, 0.032], 0.8, KIND.cloth, 0, 0.9), legChain(s));
      const rr: Ring[] = [];
      for (const y of [-0.05, -0.14, -0.26, -0.38, -0.45]) { const p = prof(LEG, y); rr.push({ c: [s * 0.1, y, p.cz], rx: p.rx + 0.006, rz: p.rz + 0.006, a0: FRONT - 1.9, a1: FRONT + 1.9 }); }
      b.sweep(rr, { edgeCol: [0.02, 0.02, 0.02] });
      set(web, legChain(s));
      for (const y of [-0.12, -0.2, -0.28, -0.36]) { const p = prof(LEG, y); b.pillow([s * (0.1 - 0.0), y, p.cz - p.rz - 0.008], [0.02, 0.004, 0.003], {}); }
    }
    // knee pad
    if (b.detail) {
      set(cloth(P.suit2), legChain(s));
      const p = prof(LEG, -0.46);
      b.pillow([s * 0.1, -0.47, -p.rz - 0.002], [0.045, 0.045, 0.012], { round: 3 });
    }
  }
  if (style === 'fighter' && b.detail) {
    // G-suit hose from the left hip to the helmet-side connector, survival vest pockets on the chest
    set(mat([0.03, 0.03, 0.03], 0.5, KIND.rubber), torsoChain);
    b.tube([[-0.17, 0.0, -0.08], [-0.2, 0.08, -0.095], [-0.205, 0.2, -0.1], [-0.19, 0.34, -0.12]], 0.0085, { capped: true });
    set(mat([0.12, 0.13, 0.1], 0.8, KIND.cloth), torsoChain);
    for (const s of [-1, 1]) { const f = front(0.2, s * 0.1, 0.007); b.pillow([f[0], f[1], f[2]], [0.06, 0.05, 0.012], { round: 3 }); }
  }
  // harness webbing: shoulder straps, chest strap, lap belts (all cloth over the suit)
  set(web, torsoChain);
  for (const s of [-1, 1]) {
    const pts: V3[] = [];
    for (const [y, x] of [[0.54, 0.075], [0.48, 0.1], [0.38, 0.09], [0.26, 0.075], [0.1, 0.06]] as [number, number][]) {
      const p = prof(TORSO, y);
      pts.push([s * x, y, p.cz - p.rz * Math.sqrt(Math.max(0.05, 1 - (x / p.rx) ** 2)) - 0.004]);
    }
    b.tube(pts, 0.0175, { flat: 0.45, capped: true });
  }
  set(metal, torsoChain);
  if (b.detail) {
    const p = prof(TORSO, 0.1);
    b.pillow([0, 0.09, p.cz - p.rz - 0.012], [0.032, 0.026, 0.008], { round: 3 });
    for (const s of [-1, 1]) { const q = prof(TORSO, 0.5); b.ellipsoid([s * 0.095, 0.5, q.cz - q.rz * 0.7 - 0.01], [0.012, 0.015, 0.006], {}); }
  }
  void sideBones;
}
const armX0 = (y: number) => armX(y);
const ARM_Z0 = ARM_Z;

function gaShirt(b: SkinBuilder, P: Palette, torsoChain: Chain, legChain: (s: -1 | 1) => Chain, armChain: (s: -1 | 1) => Chain) {
  const front = torsoFront;
  const cloth = (c: RGB) => mat(c, 0.86, KIND.cloth, 0, 0.95);
  b.skin = torsoChain; b.flags = FLAG.body;
  // collar flaps + button placket + buttons
  b.m = cloth(P.suit);
  for (const s of [-1, 1]) {
    const f = front(0.56, s * 0.032, 0.0);
    b.pillow([f[0], f[1] - 0.012, f[2] - 0.004], [0.026, 0.026, 0.004], { axes: [[Math.cos(s * 0.5), Math.sin(s * 0.5), 0], [0, 0, 1]], round: 3 });
  }
  b.m = cloth(P.suit2);
  { const f = front(0.28, 0, 0.003); b.pillow([f[0], f[1], f[2]], [0.017, 0.29, 0.004], { round: 3 }); }
  if (b.detail) {
    b.m = mat([0.9, 0.9, 0.88], 0.4, KIND.shell);
    for (let y = 0.5; y > -0.0; y -= 0.1) { const f = front(y, 0, 0.007); b.ellipsoid([f[0], f[1], f[2]], [0.005, 0.005, 0.0025], {}); }
    // chest pocket + epaulettes with stripes + belt + buckle
    b.m = cloth(P.suit);
    { const f = front(0.31, -0.095, 0.004); b.pillow([f[0], f[1], f[2]], [0.05, 0.04, 0.006], { round: 3 }); }
    for (const s of [-1, 1]) {
      b.m = mat(P.accent, 0.8, KIND.cloth, 0, 0.95);
      const q = prof(TORSO, 0.5);
      b.pillow([s * 0.14, 0.505, q.cz + 0.0], [0.03, 0.004, 0.05], { axes: [[Math.cos(s * 0.35), Math.sin(s * 0.35), 0], [0, 0, 1]], round: 3 });
      b.m = mat(GOLD, 0.3, KIND.metal, 0.8);
      for (const dz of [-0.028, -0.01, 0.008]) b.pillow([s * 0.14, 0.511, q.cz + dz], [0.026, 0.0012, 0.004], { axes: [[Math.cos(s * 0.35), Math.sin(s * 0.35), 0], [0, 0, 1]], round: 3 });
    }
    b.m = mat([0.04, 0.035, 0.03], 0.55, KIND.leather);
    b.sweep([{ c: [0, 0.08, 0.002], rx: 0.164, rz: 0.107 }, { c: [0, 0.052, 0.002], rx: 0.164, rz: 0.107 }]);
    b.m = mat(STEEL, 0.28, KIND.metal, 0.9);
    { const f = front(0.066, 0, 0.012); b.pillow([f[0], f[1], f[2]], [0.019, 0.015, 0.004], { round: 3 }); }
  }
  void legChain; void armChain;
}

function airlineUniform(b: SkinBuilder, P: Palette, torsoChain: Chain, legChain: (s: -1 | 1) => Chain, armChain: (s: -1 | 1) => Chain) {
  const front = torsoFront;
  b.skin = torsoChain; b.flags = FLAG.body;
  // jacket over the hips (hem), lapels, white shirt V, tie, buttons
  b.m = mat(P.suit, 0.82, KIND.cloth, 0, 0.95);
  b.sweep([{ c: [0, -0.02, 0.004], rx: 0.184, rz: 0.122 }, { c: [0, -0.1, 0.004], rx: 0.18, rz: 0.12 }, { c: [0, -0.14, 0.004], rx: 0.17, rz: 0.115 }]);
  b.m = mat([0.82, 0.82, 0.8], 0.8, KIND.cloth, 0, 0.95);
  { const f = front(0.46, 0, 0.0); b.pillow([f[0], f[1] + 0.03, f[2] + 0.004], [0.032, 0.11, 0.006], { round: 3 }); }
  b.m = mat([0.015, 0.02, 0.06], 0.6, KIND.cloth);
  { const f = front(0.5, 0, 0.0); b.pillow([f[0], f[1] - 0.05, f[2] - 0.004], [0.013, 0.1, 0.004], { round: 3 }); b.ellipsoid([f[0], 0.545, f[2] - 0.003], [0.016, 0.016, 0.01], {}); }
  b.m = mat(P.suit, 0.82, KIND.cloth, 0, 0.95);
  for (const s of [-1, 1]) {
    const f = front(0.43, s * 0.03, 0.0);
    b.pillow([f[0] + s * 0.03, f[1] + 0.03, f[2] - 0.003], [0.026, 0.1, 0.004], { round: 3 });
  }
  if (b.detail) {
    b.m = mat(GOLD, 0.3, KIND.metal, 0.8);
    for (const y of [0.3, 0.16, 0.02]) for (const s of [-1, 1]) { const f = front(y, s * 0.028, 0.006); b.ellipsoid([f[0], f[1], f[2]], [0.0065, 0.0065, 0.003], {}); }
    // epaulettes: four gold stripes on navy
    for (const s of [-1, 1]) {
      b.m = mat([0.01, 0.015, 0.04], 0.7, KIND.cloth);
      const q = prof(TORSO, 0.5);
      b.pillow([s * 0.14, 0.507, q.cz], [0.03, 0.004, 0.05], { axes: [[Math.cos(s * 0.35), Math.sin(s * 0.35), 0], [0, 0, 1]], round: 3 });
      b.m = mat(GOLD, 0.3, KIND.metal, 0.8);
      for (const dz of [-0.032, -0.016, 0.0, 0.016]) b.pillow([s * 0.14, 0.513, q.cz + dz], [0.026, 0.0012, 0.004], { axes: [[Math.cos(s * 0.35), Math.sin(s * 0.35), 0], [0, 0, 1]], round: 3 });
    }
    // wing badge on the left chest
    b.m = mat(GOLD, 0.3, KIND.metal, 0.8);
    { const f = front(0.37, -0.095, 0.006); b.pillow([f[0], f[1], f[2]], [0.034, 0.008, 0.003], { round: 3 }); b.ellipsoid([f[0], f[1] - 0.004, f[2]], [0.009, 0.014, 0.004], {}); }
  }
  void legChain; void armChain;
}

// ---------------------------------------------------------------------------------------------------------------
function flightHelmet(b: SkinBuilder, style: PilotStyle, P: Palette) {
  const hd = J.head;
  const fighter = style === 'fighter';
  b.skin = rigid(hd); b.flags = FLAG.head;
  // hard shell: open at the face, closed over skull and nape
  b.m = mat(P.helmet, 0.28, KIND.shell, 0, 0.95);
  const shell: Ring[] = [];
  const ex = 0.02;
  const rows: [number, number, number, number][] = [[0.895, 0.012, 0.02, 0], [0.886, 0.058, 0.078, 0], [0.866, 0.091, 0.111, 0], [0.83, 0.1, 0.124, 0], [0.8, 0.103, 0.128, 0.4], [0.78, 0.104, 0.129, 1.0], [0.75, 0.104, 0.128, 1.1], [0.71, 0.101, 0.124, 1.15], [0.67, 0.094, 0.115, 1.35], [0.635, 0.075, 0.1, 2.0]];
  const shellAt = (y: number) => {
    for (let i = 1; i < rows.length; i++) if (y >= rows[i][0]) { const a0 = rows[i - 1], b0 = rows[i], k = (a0[0] - y) / (a0[0] - b0[0]); return { rx: a0[1] + (b0[1] - a0[1]) * k, rz: a0[2] + (b0[2] - a0[2]) * k }; }
    return { rx: rows[rows.length - 1][1], rz: rows[rows.length - 1][2] };
  };
  for (const [y, rx, rz, gap] of rows) {
    const p = prof(HEAD, Math.min(y, 0.86));
    shell.push({ c: [0, y, p.cz + 0.012], rx: rx + ex * 0.2, rz: rz + ex * 0.2, a0: FRONT + gap, a1: FRONT + 2 * Math.PI - gap, n: 2.4 });
  }
  b.sweep(shell.slice().reverse(), { edgeCol: [0.02, 0.02, 0.02], n: 2.4 });
  // ear cups bulge
  for (const s of [-1, 1]) b.ellipsoid([s * 0.099, 0.742, 0.02], [0.02, 0.05, 0.048], {});
  // visor housing + visor (down)
  b.m = mat(P.visor, 0.07, KIND.visor, 0.55, 1);
  const vis: Ring[] = [];
  for (const y of [0.815, 0.795, 0.77, 0.745, 0.72, 0.7]) {
    const sh = shellAt(y), p = prof(HEAD, Math.min(y, 0.86));
    vis.push({ c: [0, y, p.cz + 0.012], rx: sh.rx + 0.006, rz: sh.rz + 0.007, a0: FRONT - 1.05, a1: FRONT + 1.05, n: 2.4 });
  }
  b.sweep(vis.slice().reverse(), { edgeCol: [0.03, 0.03, 0.03], n: 2.4 });
  b.m = mat([0.04, 0.04, 0.045], 0.5, KIND.rubber);
  b.pillow([0, 0.826, -0.115], [0.085, 0.008, 0.02], { round: 3 });
  if (b.detail) {
    // visor hinges
    b.m = mat(STEEL, 0.3, KIND.metal, 0.9);
    for (const s of [-1, 1]) b.ellipsoid([s * 0.108, 0.79, -0.02], [0.007, 0.014, 0.014], {});
    // chin strap
    b.m = mat(WEB, 0.8, KIND.webbing);
    for (const s of [-1, 1]) b.tube([[s * 0.088, 0.67, 0.02], [s * 0.07, 0.635, -0.03], [s * 0.04, 0.62, -0.06]], 0.0055, { flat: 0.5 });
    b.tube([[-0.04, 0.62, -0.06], [0, 0.617, -0.07], [0.04, 0.62, -0.06]], 0.0055, { flat: 0.5 });
    // Swiss cross / stripe on the helmet
    b.m = mat(P.accent, 0.5, KIND.shell);
    b.pillow([0, 0.862, 0.0], [0.012, 0.004, 0.09], { round: 3 });
    if (fighter) {
      b.m = mat([0.1, 0.1, 0.11], 0.5, KIND.metal, 0.5);
      b.pillow([0, 0.83, -0.12], [0.02, 0.014, 0.012], { round: 3 }); // NVG mount
    }
  }
  // oxygen mask + hose (rubber, skinned head -> torso)
  b.m = mat([0.035, 0.04, 0.035], 0.55, KIND.rubber, 0, 0.95);
  b.skin = rigid(hd);
  b.ellipsoid([0, 0.682, -0.106], [0.04, 0.042, 0.024], {});
  b.m = mat(STEEL, 0.3, KIND.metal, 0.9);
  b.ellipsoid([0, 0.664, -0.128], [0.017, 0.017, 0.012], {}); // regulator
  if (b.detail) for (const s of [-1, 1]) b.ellipsoid([s * 0.058, 0.69, -0.075], [0.012, 0.014, 0.01], {}); // bayonet
  b.m = mat([0.03, 0.035, 0.03], 0.5, KIND.rubber);
  b.skin = chainY([hd, J.torso], [[0.6, 0.06]]);
  b.tube([[0, 0.655, -0.14], [0.03, 0.62, -0.15], [0.07, 0.55, -0.16], [0.1, 0.46, -0.155], [0.115, 0.36, -0.14]], 0.0105, {});
  b.flags = FLAG.body;
  void P;
}

function headset(b: SkinBuilder, P: Palette) {
  const hd = J.head;
  b.skin = rigid(hd); b.flags = FLAG.head;
  // band over the head
  b.m = mat([0.02, 0.02, 0.022], 0.45, KIND.rubber);
  const pts: V3[] = [];
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * Math.PI;
    pts.push([-Math.cos(a) * 0.1, 0.752 + Math.sin(a) * 0.123, 0.016 - Math.sin(a) * 0.002]);
  }
  b.tube(pts, 0.0065, { flat: 0.55, up: [0, 0, 1] });
  // ear cups + seals
  for (const s of [-1, 1]) {
    b.m = mat([0.025, 0.025, 0.028], 0.4, KIND.shell);
    b.ellipsoid([s * 0.098, 0.742, 0.014], [0.021, 0.047, 0.042], {});
    b.m = mat([0.06, 0.07, 0.09], 0.7, KIND.rubber);
    b.ellipsoid([s * 0.085, 0.742, 0.014], [0.012, 0.043, 0.038], {});
    if (b.detail) { b.m = mat(P.accent, 0.5, KIND.shell); b.ellipsoid([s * 0.119, 0.742, 0.014], [0.003, 0.025, 0.022], {}); }
  }
  if (b.detail) {
    // boom microphone
    b.m = mat([0.02, 0.02, 0.022], 0.5, KIND.rubber);
    b.tube([[-0.118, 0.725, 0.0], [-0.112, 0.69, -0.04], [-0.085, 0.668, -0.085], [-0.045, 0.664, -0.105]], 0.0032, {});
    b.m = mat([0.015, 0.015, 0.018], 0.6, KIND.rubber);
    b.ellipsoid([-0.038, 0.664, -0.108], [0.009, 0.009, 0.009]);
    // aviator sunglasses
    b.m = mat([0.015, 0.015, 0.018], 0.15, KIND.glass, 0.6);
    for (const s of [-1, 1]) b.ellipsoid([s * 0.034, 0.759, -0.099], [0.027, 0.021, 0.006], {});
    b.m = mat(GOLD, 0.25, KIND.metal, 0.9);
    b.tube([[-0.006, 0.768, -0.101], [0, 0.771, -0.103], [0.006, 0.768, -0.101]], 0.0016, {});
    for (const s of [-1, 1]) b.tube([[s * 0.058, 0.768, -0.098], [s * 0.075, 0.766, -0.06], [s * 0.081, 0.763, -0.0], [s * 0.083, 0.752, 0.01]], 0.0016, {});
  }
  b.flags = FLAG.body;
}

function peakedCap(b: SkinBuilder, P: Palette) {
  const hd = J.head;
  b.skin = rigid(hd); b.flags = FLAG.head;
  // hair at the sides below the cap
  b.m = mat(HAIR, 0.75, KIND.hair, 0, 0.9);
  const hr: Ring[] = [];
  for (const y of [0.8, 0.77, 0.74, 0.71]) { const p = prof(HEAD, y); hr.push({ c: [p.cx, y, p.cz + 0.001], rx: p.rx + 0.004, rz: p.rz + 0.004, a0: FRONT + 1.5, a1: FRONT + 2 * Math.PI - 1.5 }); }
  b.sweep(hr.slice().reverse(), { n: 2.4 });
  // cap: band, crown (flaring), top, peak, badge
  b.m = mat(P.suit, 0.8, KIND.cloth, 0, 0.95);
  const cap: Ring[] = [
    { c: [0, 0.795, 0.01], rx: 0.089, rz: 0.104 }, { c: [0, 0.82, 0.01], rx: 0.09, rz: 0.106 }, { c: [0, 0.845, 0.008], rx: 0.101, rz: 0.118 },
    { c: [0, 0.862, 0.008], rx: 0.103, rz: 0.12 }, { c: [0, 0.876, 0.01], rx: 0.085, rz: 0.1 }, { c: [0, 0.882, 0.01], rx: 0.04, rz: 0.05 }, { c: [0, 0.884, 0.01], rx: 0.004, rz: 0.004 },
  ];
  b.sweep(cap, { n: 2.2 });
  b.m = mat([0.01, 0.01, 0.012], 0.45, KIND.leather);
  b.sweep([{ c: [0, 0.8, 0.01], rx: 0.091, rz: 0.106 }, { c: [0, 0.826, 0.01], rx: 0.092, rz: 0.108 }]);
  // peak (visor) – flattened, slightly drooping
  b.m = mat([0.008, 0.008, 0.01], 0.35, KIND.leather);
  b.pillow([0, 0.8, -0.138], [0.075, 0.004, 0.056], { round: 3 });
  if (b.detail) {
    b.m = mat(GOLD, 0.3, KIND.metal, 0.8);
    b.pillow([0, 0.806, -0.14], [0.06, 0.0015, 0.016], { round: 3 });
    b.ellipsoid([0, 0.826, -0.115], [0.02, 0.018, 0.005], {});
    b.m = mat([0.015, 0.02, 0.05], 0.5, KIND.cloth);
    b.ellipsoid([0, 0.826, -0.12], [0.013, 0.011, 0.003], {});
    b.m = mat(GOLD, 0.3, KIND.metal, 0.8);
    b.tube([[-0.09, 0.805, -0.03], [-0.093, 0.805, -0.0], [-0.09, 0.805, 0.03]], 0.0022, {});
  }
  b.flags = FLAG.body;
  void P;
}

// ---------------------------------------------------------------------------------------------------------------
/** Container on the back, risers, chest and leg straps. Everything has FLAG.rig (hidden unless jumping). */
function rescueRig(b: SkinBuilder, style: PilotStyle, P: Palette, torsoChain: Chain, legChain: (s: -1 | 1) => Chain, sideBones: SideBones) {
  b.flags = FLAG.rig;
  const container: RGB = style === 'airline' ? [0.02, 0.025, 0.05] : style === 'ga' ? [0.04, 0.12, 0.3] : [0.45, 0.03, 0.03];
  b.skin = torsoChain;
  b.m = mat(container, 0.82, KIND.cloth, 0, 0.9);
  // main container (back, +Z) with rounded corners and a reserve flap on top
  b.pillow([0, 0.28, 0.168], [0.17, 0.25, 0.065], { round: 3.5 });
  b.m = mat([container[0] * 0.8, container[1] * 0.8, container[2] * 0.8], 0.85, KIND.cloth, 0, 0.9);
  b.pillow([0, 0.44, 0.188], [0.15, 0.06, 0.05], { round: 3 });
  b.m = mat(WEB, 0.8, KIND.webbing);
  if (b.detail) {
    // closing loops / cutaway pad
    for (const y of [0.18, 0.3]) b.pillow([0, y, 0.236], [0.1, 0.008, 0.004], { round: 3 });
    b.m = mat([0.7, 0.05, 0.03], 0.6, KIND.cloth);
    b.pillow([-0.1, 0.12, -0.05], [0.025, 0.012, 0.01], { round: 3 }); // ripcord handle (low on the hip)
  }
  // risers: from the container top over the shoulders down to the chest, and from the hips to the legs
  b.m = mat(WEB, 0.85, KIND.webbing);
  for (const s of [-1, 1]) {
    const p = prof(TORSO, 0.5);
    b.tube([[s * 0.1, 0.46, 0.2], [s * 0.115, 0.55, 0.09], [s * 0.1, 0.55, -0.02], [s * 0.1, 0.5, p.cz - p.rz - 0.006], [s * 0.1, 0.34, -0.136], [s * 0.095, 0.16, -0.125]], 0.0185, { flat: 0.4, capped: true });
    // hip strap to the leg loop
    b.tube([[s * 0.168, 0.06, 0.04], [s * 0.176, -0.03, -0.02], [s * 0.17, -0.14, -0.06]], 0.017, { flat: 0.45, capped: true });
  }
  // chest strap + buckle, leg loops
  b.tube([[-0.11, 0.38, -0.136], [0, 0.38, -0.145], [0.11, 0.38, -0.136]], 0.0125, { flat: 0.4, capped: true });
  b.m = mat(STEEL, 0.3, KIND.metal, 0.9);
  b.pillow([0, 0.38, -0.15], [0.02, 0.016, 0.005], { round: 3 });
  for (const s of [-1, 1] as const) {
    b.skin = legChain(s);
    b.m = mat(WEB, 0.85, KIND.webbing);
    const p = prof(LEG, -0.13);
    b.sweep([{ c: [s * 0.1, -0.1, 0], rx: p.rx + 0.007, rz: p.rz + 0.007 }, { c: [s * 0.1, -0.155, 0], rx: p.rx + 0.007, rz: p.rz + 0.007 }]);
    b.m = mat(STEEL, 0.3, KIND.metal, 0.9);
    b.pillow([s * 0.1 + s * 0.082, -0.128, -0.02], [0.012, 0.014, 0.012], { round: 3 });
  }
  b.flags = FLAG.body;
  void sideBones; void P;
}
