// Articulated human figure: pilots baked into aircraft (exterior view / cockpits) and cabin passengers.
//
// Rest pose: standing, arms down, facing −Z (same convention as aircraft), +Y up, origin at the hip
// centre (pelvis). Height ≈ 1.78 m (head top at +0.87, soles at −0.92) at scale 1.
//
// Styles follow the skinned character pilots of the figure system (src/character/render/pilotMesh.ts, palettes kept
// in sync by hand – the aircraft package must not depend on the character package):
//   trainer   – PC-21: olive flight suit, white hard-shell helmet, tinted visor, oxygen mask + hose, harness
//   fighter   – F/A-18: darker suit with anti-g trousers, grey helmet, gold mirrored visor, mask + hose, harness
//   ga        – Cessna: light-blue shirt with epaulettes, dark trousers, headset with boom microphone, sunglasses
//   airline   – A320: navy jacket with gold cuff stripes, white shirt, tie, peaked cap
//   passenger – civilian: face, hair (several cuts), shirt / trousers / shoes; see passengerFigure(seed)
//
// Usage (character system, one bone per joint):
//   const b = new MeshBuilder();
//   const rig = buildFigure(b, { partBase: 0 });            // part index = partBase + joint index
//   const mats = figureMatrices(SEATED_POSE);               // per-joint model-space transforms (M4[])
// Usage (baked into a vehicle, e.g. pilot in a cockpit):
//   bakeFigure(b, SEATED_POSE, { ...PILOT_FIGURE.fighter, bodyPart, headPart });   // body one part, head separate
import { MATERIALS, type Material, type MeshBuilder, type RGB } from './meshBuilder';
import { loft } from './loft';
import { capsule, sphere, cylinder, tube } from './primitives';
import { superellipse } from './profiles';
import { mHinge, mIdentity, mMul, mRotation, mTranslation, mPoint, type M4, type V3 } from './xform';

export type JointName =
  | 'pelvis' | 'torso' | 'head'
  | 'upperArmL' | 'lowerArmL' | 'upperArmR' | 'lowerArmR'
  | 'upperLegL' | 'lowerLegL' | 'upperLegR' | 'lowerLegR';

export interface Joint { name: JointName; parent: number; pivot: V3 }

/** Joint table (index = order). Pivots are rest-pose model-space points; children come after parents. */
export const FIGURE_JOINTS: Joint[] = [
  { name: 'pelvis', parent: -1, pivot: [0, 0, 0] },
  { name: 'torso', parent: 0, pivot: [0, 0.08, 0] },
  { name: 'head', parent: 1, pivot: [0, 0.6, 0.01] },
  { name: 'upperArmL', parent: 1, pivot: [-0.205, 0.5, 0.01] },
  { name: 'lowerArmL', parent: 3, pivot: [-0.235, 0.22, 0.01] },
  { name: 'upperArmR', parent: 1, pivot: [0.205, 0.5, 0.01] },
  { name: 'lowerArmR', parent: 5, pivot: [0.235, 0.22, 0.01] },
  { name: 'upperLegL', parent: 0, pivot: [-0.1, -0.02, 0] },
  { name: 'lowerLegL', parent: 7, pivot: [-0.1, -0.46, 0] },
  { name: 'upperLegR', parent: 0, pivot: [0.1, -0.02, 0] },
  { name: 'lowerLegR', parent: 9, pivot: [0.1, -0.46, 0] },
];
export const JOINT_INDEX: Record<JointName, number> = Object.fromEntries(FIGURE_JOINTS.map((j, i) => [j.name, i])) as Record<JointName, number>;

/**
 * Pose: per joint Euler angles [x, y, z] (rad) applied about the joint pivot in its parent's frame, order Z·Y·X
 * (X applied first). +X swings a hanging limb forward (−Z); +Y turns left; +Z rolls towards −X... i.e. right-hand rule.
 * `root` optionally offsets/rotates the whole figure (translation in metres, Euler like joints).
 */
export interface FigurePose {
  joints: Partial<Record<JointName, [number, number, number]>>;
  root?: { position?: V3; rotation?: [number, number, number] };
}

const D = Math.PI / 180;
export const STANDING_POSE: FigurePose = { joints: { upperArmL: [0, 0, -6 * D], upperArmR: [0, 0, 6 * D], lowerArmL: [12 * D, 0, 0], lowerArmR: [12 * D, 0, 0] } };
/** Seated in an ejection seat: right hand on the stick, left hand on the throttle. */
export const SEATED_POSE: FigurePose = {
  joints: {
    torso: [-8 * D, 0, 0],
    upperLegL: [84 * D, 0, 4 * D], upperLegR: [84 * D, 0, -4 * D],
    lowerLegL: [-78 * D, 0, 0], lowerLegR: [-78 * D, 0, 0],
    upperArmR: [28 * D, 0, 6 * D], lowerArmR: [62 * D, 0, 0],
    upperArmL: [22 * D, 0, -16 * D], lowerArmL: [70 * D, -10 * D, 0],
  },
};
/** Seated passenger: leaning back slightly, forearms on the armrests / lap. */
export const PASSENGER_POSE: FigurePose = {
  joints: {
    torso: [-12 * D, 0, 0],
    upperLegL: [86 * D, 0, 3 * D], upperLegR: [86 * D, 0, -3 * D],
    lowerLegL: [-82 * D, 0, 0], lowerLegR: [-82 * D, 0, 0],
    upperArmL: [14 * D, 0, -10 * D], upperArmR: [14 * D, 0, 10 * D],
    lowerArmL: [62 * D, 8 * D, 0], lowerArmR: [62 * D, -8 * D, 0],
  },
};
/** Free-fall (belly to earth): arms and legs spread. Combine with root rotation [-90°,0,0]. */
export const SKYDIVE_POSE: FigurePose = {
  joints: {
    upperArmL: [0, 0, -100 * D], upperArmR: [0, 0, 100 * D], lowerArmL: [0, 0, -40 * D], lowerArmR: [0, 0, 40 * D],
    upperLegL: [-20 * D, 0, 18 * D], upperLegR: [-20 * D, 0, -18 * D], lowerLegL: [-45 * D, 0, 0], lowerLegR: [-45 * D, 0, 0],
    head: [-35 * D, 0, 0],
  },
  root: { rotation: [-90 * D, 0, 0] },
};

export type FigureStyle = 'trainer' | 'fighter' | 'ga' | 'airline' | 'passenger';
export type HairStyle = 'short' | 'long' | 'bun' | 'bald' | 'curly';

export interface FigureOptions {
  /** Clothing / headgear style (default 'trainer'). */
  style?: FigureStyle;
  /** Flight suit / shirt / jacket colour (linear RGB). */
  suit?: RGB;
  /** Trousers (flight styles: the suit colour). */
  trousers?: RGB;
  /** Helmet shell (flight styles) / cap (airline). */
  helmet?: RGB;
  visor?: RGB;
  /** Harness / survival vest (flight styles), collar / shirt (civil styles). */
  vest?: RGB;
  glove?: RGB;
  shoes?: RGB;
  skin?: RGB;
  hair?: RGB;
  hairStyle?: HairStyle;
  /** Accent: flag patch / helmet stripe (flight), epaulettes / tie (civil). */
  accent?: RGB;
  /** Uniform scale (default 1). */
  scale?: number;
  segments?: number;
}

type Full = Required<Omit<FigureOptions, 'scale'>>;

// palettes of src/character/render/pilotMesh.ts (PALETTES), linear RGB
const SKIN: RGB = [0.5, 0.3, 0.215];
const HAIR: RGB = [0.045, 0.03, 0.022];
const WEB: RGB = [0.03, 0.03, 0.032];
const GOLD: RGB = [0.62, 0.42, 0.08];

/** Pilot presets per aircraft style (colours match the character system's pilots). */
export const PILOT_FIGURE: Record<'trainer' | 'fighter' | 'ga' | 'airline', FigureOptions> = {
  trainer: { style: 'trainer', suit: [0.075, 0.095, 0.055], trousers: [0.075, 0.095, 0.055], helmet: [0.6, 0.61, 0.6], visor: [0.09, 0.075, 0.04], vest: WEB, glove: [0.2, 0.15, 0.09], shoes: [0.03, 0.022, 0.018], accent: [0.55, 0.03, 0.03] },
  fighter: { style: 'fighter', suit: [0.05, 0.065, 0.045], trousers: [0.035, 0.045, 0.032], helmet: [0.45, 0.47, 0.48], visor: [0.1, 0.07, 0.025], vest: [0.12, 0.13, 0.1], glove: [0.14, 0.15, 0.1], shoes: [0.02, 0.018, 0.016], accent: [0.55, 0.03, 0.03] },
  ga: { style: 'ga', suit: [0.3, 0.42, 0.56], trousers: [0.035, 0.04, 0.055], helmet: [0.02, 0.02, 0.022], visor: [0.015, 0.015, 0.018], vest: [0.22, 0.33, 0.47], glove: SKIN, shoes: [0.07, 0.04, 0.025], hair: HAIR, hairStyle: 'short', accent: [0.04, 0.05, 0.08] },
  airline: { style: 'airline', suit: [0.012, 0.02, 0.05], trousers: [0.012, 0.02, 0.05], helmet: [0.012, 0.02, 0.05], visor: [0.008, 0.008, 0.01], vest: [0.8, 0.8, 0.78], glove: SKIN, shoes: [0.012, 0.012, 0.014], hair: HAIR, hairStyle: 'short', accent: GOLD },
};

/** Deterministic pseudo-random 0..1 from an integer seed and a salt. */
function rnd(seed: number, salt: number): number {
  const x = Math.sin(seed * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

const SKIN_TONES: RGB[] = [[0.62, 0.42, 0.33], [0.5, 0.3, 0.215], [0.36, 0.2, 0.13], [0.2, 0.1, 0.06], [0.56, 0.38, 0.25], [0.68, 0.48, 0.38]];
const HAIR_COLOURS: RGB[] = [[0.03, 0.02, 0.015], [0.12, 0.06, 0.025], [0.25, 0.14, 0.05], [0.5, 0.36, 0.15], [0.35, 0.34, 0.33], [0.6, 0.58, 0.55], [0.22, 0.04, 0.02]];
const TOPS: RGB[] = [[0.08, 0.1, 0.2], [0.4, 0.05, 0.05], [0.25, 0.25, 0.26], [0.06, 0.2, 0.1], [0.55, 0.45, 0.3], [0.05, 0.05, 0.06], [0.7, 0.7, 0.68], [0.45, 0.25, 0.4], [0.1, 0.3, 0.45], [0.6, 0.35, 0.1]];
const BOTTOMS: RGB[] = [[0.03, 0.04, 0.08], [0.02, 0.02, 0.022], [0.25, 0.2, 0.13], [0.1, 0.12, 0.2], [0.18, 0.18, 0.19], [0.35, 0.3, 0.22]];
const HAIR_STYLES: HairStyle[] = ['short', 'long', 'bun', 'short', 'bald', 'curly', 'long'];

/** Varied, deterministic civilian passenger (skin tone, hair colour / cut, clothing). */
export function passengerFigure(seed: number): FigureOptions {
  const pick = <T>(a: T[], salt: number) => a[Math.floor(rnd(seed, salt) * a.length) % a.length];
  const hairStyle = pick(HAIR_STYLES, 3);
  const old = rnd(seed, 4) < 0.25;
  const top = pick(TOPS, 5);
  const collar = rnd(seed, 6) < 0.5 ? ([0.75, 0.75, 0.72] as RGB) : top;
  return {
    style: 'passenger', skin: pick(SKIN_TONES, 1), hair: old ? pick(HAIR_COLOURS.slice(4, 6), 2) : pick(HAIR_COLOURS, 2), hairStyle,
    suit: top, vest: collar, trousers: pick(BOTTOMS, 7), shoes: rnd(seed, 8) < 0.5 ? [0.02, 0.018, 0.016] : [0.25, 0.22, 0.2], glove: pick(SKIN_TONES, 1),
    accent: pick(TOPS, 9),
  };
}

function fill(o: FigureOptions): Full {
  const style = o.style ?? 'trainer';
  const base: FigureOptions = style === 'passenger' ? {} : PILOT_FIGURE[style];
  const g = <K extends keyof FigureOptions>(k: K, d: NonNullable<FigureOptions[K]>) => (o[k] ?? base[k] ?? d) as NonNullable<FigureOptions[K]>;
  const suit = g('suit', [0.16, 0.17, 0.12]);
  return {
    style, suit, trousers: g('trousers', suit), helmet: g('helmet', [0.6, 0.61, 0.6]), visor: g('visor', [0.02, 0.025, 0.03]),
    vest: g('vest', WEB), glove: g('glove', [0.02, 0.02, 0.02]), shoes: g('shoes', [0.02, 0.02, 0.02]), skin: g('skin', SKIN),
    hair: g('hair', HAIR), hairStyle: g('hairStyle', 'short'), accent: g('accent', [0.55, 0.03, 0.03]), segments: o.segments ?? 16,
  };
}

const m = (color: RGB, roughness: number, metallic = 0, livery = 0): Partial<Material> => ({ color, roughness, metallic, emissive: 0, livery });

/** Face, ears, eyes, brows, mouth, neck (skin) – shared by all styles; the helmet styles hide most of it. */
function buildFace(b: MeshBuilder, o: Full, seg: number) {
  const s2 = Math.max(6, seg >> 1);
  b.setMaterial(m(o.skin, 0.55));
  cylinder(b, [0, 0.55, 0.012], [0, 0.67, 0.008], 0.05, { segments: Math.max(8, seg >> 1), name: 'figure.neck' });
  sphere(b, [0, 0.745, 0.012], [0.077, 0.105, 0.094], Math.max(10, seg), 'figure.head');
  sphere(b, [0, 0.675, -0.028], [0.056, 0.046, 0.062], Math.max(8, seg >> 1), 'figure.jaw');
  sphere(b, [0, 0.733, -0.084], [0.0135, 0.026, 0.02], s2, 'figure.nose');
  for (const sx of [-1, 1]) sphere(b, [sx * 0.077, 0.743, 0.014], [0.011, 0.026, 0.017], s2, 'figure.ear');
  // eyes: white + dark iris, brows in the hair colour, lips
  for (const sx of [-1, 1]) {
    b.setMaterial(m([0.7, 0.68, 0.65], 0.25));
    sphere(b, [sx * 0.031, 0.765, -0.077], [0.012, 0.0085, 0.006], s2, 'figure.eye');
    b.setMaterial(m([0.025, 0.018, 0.012], 0.2));
    sphere(b, [sx * 0.031, 0.765, -0.0815], [0.0056, 0.0056, 0.0028], s2, 'figure.iris');
    b.setMaterial(m(o.hair, 0.8));
    sphere(b, [sx * 0.032, 0.7815, -0.0815], [0.018, 0.0042, 0.006], s2, 'figure.brow');
  }
  b.setMaterial(m([o.skin[0] * 0.75, o.skin[1] * 0.45, o.skin[2] * 0.45], 0.45));
  sphere(b, [0, 0.694, -0.08], [0.019, 0.0045, 0.006], s2, 'figure.mouth');
}

function buildHair(b: MeshBuilder, o: Full, seg: number) {
  b.setMaterial(m(o.hair, 0.78));
  const s = Math.max(10, seg);
  switch (o.hairStyle) {
    case 'bald':
      sphere(b, [0, 0.728, 0.034], [0.08, 0.045, 0.09], s, 'figure.hair');
      break;
    case 'curly':
      sphere(b, [0, 0.79, 0.028], [0.087, 0.092, 0.1], s, 'figure.hair');
      break;
    default:
      sphere(b, [0, 0.78, 0.03], [0.081, 0.088, 0.095], s, 'figure.hair');
  }
  if (o.hairStyle === 'long') sphere(b, [0, 0.68, 0.05], [0.085, 0.1, 0.06], s, 'figure.hair.long');
  if (o.hairStyle === 'bun') sphere(b, [0, 0.805, 0.1], [0.034, 0.034, 0.032], Math.max(8, seg >> 1), 'figure.hair.bun');
}

/** Hard-shell flight helmet with visor (down), visor housing, ear cups, oxygen mask and hose. */
function buildHelmet(b: MeshBuilder, o: Full, seg: number) {
  const fighter = o.style === 'fighter';
  const s = Math.max(12, seg);
  b.setMaterial({ ...m(o.helmet, 0.3), livery: -1 });
  sphere(b, [0, 0.77, 0.025], [0.106, 0.122, 0.13], s, 'figure.helmet');
  // visor housing (slightly darker band over the brow) + ear cup bulges
  b.setMaterial({ ...m([o.helmet[0] * 0.8, o.helmet[1] * 0.8, o.helmet[2] * 0.8], 0.35), livery: -1 });
  sphere(b, [0, 0.808, -0.03], [0.104, 0.018, 0.1], s, 'figure.visorHousing');
  for (const sx of [-1, 1]) sphere(b, [sx * 0.1, 0.742, 0.02], [0.022, 0.05, 0.05], Math.max(8, seg >> 1), 'figure.earCup');
  // visor (down): tinted (trainer) / gold mirrored (fighter)
  b.setMaterial({ color: o.visor, roughness: 0.06, metallic: fighter ? 0.7 : 0.3, emissive: 0, livery: -1 });
  sphere(b, [0, 0.748, -0.025], [0.1, 0.058, 0.098], s, 'figure.visor');
  // oxygen mask, regulator, bayonet fittings, hose to the chest connector
  b.setMaterial(m([0.035, 0.04, 0.035], 0.55));
  sphere(b, [0, 0.683, -0.092], [0.042, 0.046, 0.034], Math.max(10, seg >> 1 << 1), 'figure.mask');
  b.setMaterial(m([0.62, 0.63, 0.66], 0.3, 0.9));
  sphere(b, [0, 0.665, -0.121], [0.017, 0.017, 0.012], 8, 'figure.regulator');
  for (const sx of [-1, 1]) sphere(b, [sx * 0.058, 0.69, -0.068], [0.011, 0.013, 0.01], 6, 'figure.bayonet');
  b.setMaterial(m([0.03, 0.035, 0.03], 0.5));
  tube(b, [[0, 0.656, -0.13], [0.03, 0.62, -0.14], [0.07, 0.55, -0.15], [0.1, 0.46, -0.145], [0.112, 0.38, -0.13]], 0.0105, { segments: 6, caps: 'round', name: 'figure.hose' });
  // stripe / Swiss cross accent on top, NVG mount (fighter)
  b.setMaterial({ ...m(o.accent, 0.45), livery: -1 });
  sphere(b, [0, 0.885, 0.02], [0.014, 0.012, 0.1], 8, 'figure.helmetStripe');
  if (fighter) { b.setMaterial(m([0.1, 0.1, 0.11], 0.5, 0.5)); sphere(b, [0, 0.83, -0.118], [0.022, 0.016, 0.014], 8, 'figure.nvgMount'); }
}

/** GA headset (band, ear cups, boom microphone) + aviator sunglasses. */
function buildHeadset(b: MeshBuilder, o: Full, seg: number) {
  b.setMaterial(m([0.02, 0.02, 0.022], 0.45));
  const pts: V3[] = [];
  for (let i = 0; i <= 8; i++) { const a = (i / 8) * Math.PI; pts.push([-Math.cos(a) * 0.098, 0.752 + Math.sin(a) * 0.124, 0.018]); }
  tube(b, pts, 0.008, { segments: 6, caps: 'round', name: 'figure.headsetBand' });
  for (const sx of [-1, 1]) {
    b.setMaterial(m([0.025, 0.025, 0.028], 0.4));
    sphere(b, [sx * 0.097, 0.742, 0.014], [0.022, 0.047, 0.043], Math.max(8, seg >> 1), 'figure.earCup');
    b.setMaterial(m(o.accent, 0.5));
    sphere(b, [sx * 0.118, 0.742, 0.014], [0.004, 0.026, 0.023], 6, 'figure.earCupBadge');
  }
  b.setMaterial(m([0.02, 0.02, 0.022], 0.5));
  tube(b, [[-0.117, 0.725, 0.0], [-0.11, 0.69, -0.04], [-0.084, 0.668, -0.083], [-0.046, 0.664, -0.1]], 0.0035, { segments: 5, caps: 'round', name: 'figure.boomMic' });
  sphere(b, [-0.038, 0.664, -0.104], [0.01, 0.01, 0.01], 6, 'figure.mic');
  b.setMaterial({ color: o.visor, roughness: 0.12, metallic: 0.6, emissive: 0, livery: 0 });
  for (const sx of [-1, 1]) sphere(b, [sx * 0.033, 0.761, -0.093], [0.026, 0.02, 0.006], 8, 'figure.sunglasses');
  b.setMaterial(m(GOLD, 0.25, 0.9));
  cylinder(b, [-0.008, 0.768, -0.095], [0.008, 0.768, -0.095], 0.0018, { segments: 5, name: 'figure.sunglassesBridge' });
}

/** Airline peaked cap (crown, band, peak, badge). */
function buildCap(b: MeshBuilder, o: Full, seg: number) {
  const s = Math.max(12, seg);
  b.setMaterial(m(o.helmet, 0.8));
  cylinder(b, [0, 0.79, 0.012], [0, 0.845, 0.01], 0.094, { r2: 0.104, segments: s, name: 'figure.capBand' });
  sphere(b, [0, 0.855, 0.006], [0.108, 0.03, 0.122], s, 'figure.capCrown');
  b.setMaterial(m([0.01, 0.01, 0.012], 0.4));
  sphere(b, [0, 0.796, -0.1], [0.078, 0.008, 0.06], s, 'figure.capPeak');
  b.setMaterial(m(GOLD, 0.3, 0.8));
  sphere(b, [0, 0.826, -0.09], [0.02, 0.016, 0.008], 8, 'figure.capBadge');
  sphere(b, [0, 0.806, -0.105], [0.06, 0.003, 0.012], 8, 'figure.capBraid');
}

/** Build one joint's geometry (rest pose, model space) into b. */
function buildSegment(b: MeshBuilder, j: JointName, o: Full) {
  const seg = o.segments;
  const flight = o.style === 'trainer' || o.style === 'fighter';
  const civil = !flight;
  const suit: Partial<Material> = m(o.suit, 0.85);
  const trousers: Partial<Material> = m(o.trousers, 0.85);
  const vest: Partial<Material> = m(o.vest, 0.75);
  const hand: Partial<Material> = civil ? m(o.skin, 0.55) : { ...MATERIALS.blackMatte(), color: o.glove, roughness: 0.6 };
  const vlo = (pts: { y: number; w: number; d: number; dz?: number }[], name: string) => {
    // vertical loft: local z → world +y, local y → world −z
    b.push().rotateX(-Math.PI / 2);
    loft(b, pts.map((p) => ({ z: p.y, profile: superellipse({ width: p.w, height: p.d, nTop: 2.4, nBottom: 2.4, n: seg, yOffset: -(p.dz ?? 0) }) })), { segments: 2, start: { type: 'round', length: 0.03, segments: 3 }, end: { type: 'round', length: 0.03, segments: 3 }, name, smoothAngle: 70 });
    b.pop();
  };
  const L = j.endsWith('L') ? -1 : 1;
  switch (j) {
    case 'pelvis':
      b.setMaterial(trousers);
      vlo([{ y: -0.12, w: 0.3, d: 0.2 }, { y: -0.02, w: 0.35, d: 0.23 }, { y: 0.1, w: 0.32, d: 0.21 }], 'figure.pelvis');
      // belt
      b.setMaterial(o.style === 'airline' || o.style === 'passenger' ? m([0.03, 0.025, 0.02], 0.5) : m(WEB, 0.85));
      vlo([{ y: 0.065, w: 0.33, d: 0.218 }, { y: 0.1, w: 0.325, d: 0.216 }], 'figure.belt');
      break;
    case 'torso':
      b.setMaterial(suit);
      vlo([{ y: 0.06, w: 0.31, d: 0.2 }, { y: 0.24, w: 0.36, d: 0.23 }, { y: 0.42, w: 0.42, d: 0.24 }, { y: 0.53, w: 0.4, d: 0.19 }], 'figure.torso');
      if (flight) {
        // survival vest / harness: shoulder straps, chest strap, buckle; life-preserver collar
        b.setMaterial(vest);
        vlo([{ y: 0.2, w: 0.375, d: 0.248, dz: 0.004 }, { y: 0.32, w: 0.425, d: 0.265, dz: 0.004 }, { y: 0.45, w: 0.435, d: 0.25, dz: 0.004 }], 'figure.vest');
        b.setMaterial(m(WEB, 0.85));
        for (const sx of [-1, 1]) tube(b, [[sx * 0.08, 0.55, -0.04], [sx * 0.095, 0.46, -0.13], [sx * 0.085, 0.3, -0.136], [sx * 0.065, 0.12, -0.112]], 0.016, { segments: 6, caps: 'round', name: 'figure.harness' });
        cylinder(b, [-0.12, 0.38, -0.138], [0.12, 0.38, -0.138], 0.011, { segments: 6, name: 'figure.chestStrap' });
        b.setMaterial(m([0.62, 0.63, 0.66], 0.3, 0.9));
        sphere(b, [0, 0.38, -0.146], [0.022, 0.016, 0.006], 8, 'figure.buckle');
        b.setMaterial(m(o.accent, 0.8));
        sphere(b, [0.215, 0.43, 0.0], [0.006, 0.022, 0.018], 6, 'figure.flagPatch');
      } else {
        // collar (shirt / blouse), placket; airline: white shirt V, tie, lapels; GA: epaulettes
        b.setMaterial(vest);
        cylinder(b, [0, 0.53, 0.01], [0, 0.585, 0.008], 0.064, { r2: 0.06, segments: Math.max(8, seg), name: 'figure.collar' });
        if (o.style === 'airline') {
          b.setMaterial(m([0.82, 0.82, 0.8], 0.8));
          sphere(b, [0, 0.47, -0.105], [0.04, 0.09, 0.012], 8, 'figure.shirtV');
          b.setMaterial(m([0.015, 0.02, 0.06], 0.6));
          sphere(b, [0, 0.45, -0.115], [0.014, 0.085, 0.006], 8, 'figure.tie');
          b.setMaterial(m(GOLD, 0.3, 0.8));
          for (const y of [0.3, 0.18]) sphere(b, [0.03, y, -0.118], [0.006, 0.006, 0.004], 6, 'figure.button');
          sphere(b, [-0.095, 0.37, -0.112], [0.032, 0.007, 0.004], 6, 'figure.wings');
        }
        if (o.style === 'ga' || o.style === 'airline') {
          for (const sx of [-1, 1]) {
            b.setMaterial(m(o.style === 'ga' ? o.accent : [0.01, 0.015, 0.04], 0.8));
            sphere(b, [sx * 0.14, 0.53, 0.0], [0.05, 0.006, 0.034], 8, 'figure.epaulette');
            b.setMaterial(m(GOLD, 0.3, 0.8));
            sphere(b, [sx * 0.14, 0.536, -0.006], [0.042, 0.002, 0.026], 6, 'figure.epauletteStripes');
          }
        }
        if (o.style === 'passenger') {
          b.setMaterial(m(o.accent, 0.85));
          sphere(b, [0, 0.33, -0.112], [0.1, 0.06, 0.01], 8, 'figure.print');
        }
      }
      break;
    case 'head':
      buildFace(b, o, seg);
      if (flight) buildHelmet(b, o, seg);
      else {
        buildHair(b, o, seg);
        if (o.style === 'ga') buildHeadset(b, o, seg);
        if (o.style === 'airline') buildCap(b, o, seg);
      }
      break;
    case 'upperArmL': case 'upperArmR':
      b.setMaterial(suit);
      capsule(b, [L * 0.205, 0.5, 0.01], [L * 0.235, 0.22, 0.01], 0.058, 12, 0.048);
      break;
    case 'lowerArmL': case 'lowerArmR': {
      const shortSleeve = o.style === 'ga';
      b.setMaterial(shortSleeve ? m(o.skin, 0.55) : suit);
      capsule(b, [L * 0.235, 0.22, 0.01], [L * 0.245, -0.03, 0.0], shortSleeve ? 0.042 : 0.046, 12, 0.036);
      if (o.style === 'airline') {
        // gold cuff stripes (captain: four)
        b.setMaterial(m(GOLD, 0.3, 0.8));
        for (const y of [0.11, 0.085, 0.06, 0.035]) cylinder(b, [L * 0.2405, y + 0.006, 0.006], [L * 0.2415, y - 0.006, 0.006], 0.0405, { segments: 10, name: 'figure.cuffStripe' });
      }
      if (flight) {
        b.setMaterial({ ...MATERIALS.blackMatte(), color: o.glove, roughness: 0.65 });
        cylinder(b, [L * 0.243, 0.0, 0.003], [L * 0.245, -0.04, 0.0], 0.042, { segments: 10, name: 'figure.gloveCuff' });
      }
      b.setMaterial(hand);
      sphere(b, [L * 0.247, -0.078, 0.0], [0.038, 0.055, 0.028], 10, 'figure.hand');
      sphere(b, [L * 0.226, -0.065, -0.026], [0.012, 0.03, 0.012], 6, 'figure.thumb');
      break;
    }
    case 'upperLegL': case 'upperLegR':
      b.setMaterial(trousers);
      capsule(b, [L * 0.1, -0.02, 0], [L * 0.1, -0.46, 0], 0.08, 12, 0.06);
      if (o.style === 'fighter') {
        // anti-g trousers: darker bladder panel over the thigh with lacing
        b.setMaterial(m([o.trousers[0] * 0.7, o.trousers[1] * 0.7, o.trousers[2] * 0.7], 0.8));
        capsule(b, [L * 0.1, -0.07, -0.012], [L * 0.1, -0.4, -0.012], 0.074, 10, 0.058);
      }
      if (flight) {
        b.setMaterial(suit);
        sphere(b, [L * 0.178, -0.22, 0.0], [0.014, 0.08, 0.065], 8, 'figure.cargoPocket');
      }
      break;
    case 'lowerLegL': case 'lowerLegR':
      b.setMaterial(trousers);
      capsule(b, [L * 0.1, -0.46, 0], [L * 0.1, -0.84, 0.01], 0.058, 12, 0.045);
      b.setMaterial({ ...m(o.shoes, flight ? 0.5 : 0.45) });
      if (flight) cylinder(b, [L * 0.1, -0.66, 0.006], [L * 0.1, -0.86, 0.01], 0.056, { r2: 0.058, segments: 10, name: 'figure.bootShaft' });
      sphere(b, [L * 0.1, -0.88, -0.04], [0.05, 0.045, 0.13], 12, 'figure.boot');
      break;
  }
}

/** Build the articulated figure (rest pose), one part per joint: part = partBase + joint index. */
export function buildFigure(b: MeshBuilder, opts: FigureOptions & { partBase?: number } = {}) {
  const o = fill(opts);
  const base = opts.partBase ?? 0;
  const s = opts.scale ?? 1;
  b.push().scale(s);
  FIGURE_JOINTS.forEach((j, i) => { b.setPart(base + i); buildSegment(b, j.name, o); });
  b.pop();
  return { joints: FIGURE_JOINTS, parts: FIGURE_JOINTS.map((_, i) => base + i), scale: s };
}

const _r = new Float64Array(16), _t = new Float64Array(16);
function euler(out: M4, e: [number, number, number]) {
  mRotation(out, [0, 0, 1], e[2]);
  mMul(out, out, mRotation(_r, [0, 1, 0], e[1]));
  mMul(out, out, mRotation(_r, [1, 0, 0], e[0]));
  return out;
}

/**
 * Per-joint model-space matrices for a pose (index = FIGURE_JOINTS order). Multiply by your own world/model matrix.
 * `scale` must match the scale used in buildFigure.
 */
export function figureMatrices(pose: FigurePose, scale = 1, out: M4[] = FIGURE_JOINTS.map(() => mIdentity())): M4[] {
  const root = mIdentity();
  if (pose.root?.rotation) euler(root, pose.root.rotation);
  if (pose.root?.position) { const p = pose.root.position; root[12] = p[0]; root[13] = p[1]; root[14] = p[2]; }
  FIGURE_JOINTS.forEach((j, i) => {
    const e = pose.joints[j.name];
    const local = mIdentity();
    if (e) {
      const R = euler(new Float64Array(16), e);
      const p: V3 = [j.pivot[0] * scale, j.pivot[1] * scale, j.pivot[2] * scale];
      // T(p) R T(-p)
      mMul(local, mTranslation(_t, p[0], p[1], p[2]), R);
      mMul(local, local, mTranslation(_t, -p[0], -p[1], -p[2]));
    }
    mMul(out[i], j.parent < 0 ? root : out[j.parent], local);
  });
  return out;
}

/** World position of a joint pivot under a pose (e.g. head pivot for look animation, hand for stick). */
export function figureJointPosition(pose: FigurePose, joint: JointName, scale = 1): V3 {
  const mm = figureMatrices(pose, scale)[JOINT_INDEX[joint]];
  const p = FIGURE_JOINTS[JOINT_INDEX[joint]].pivot;
  return mPoint(mm, p[0] * scale, p[1] * scale, p[2] * scale) as V3;
}

/**
 * Bake a posed figure into `b` (current transform applies). All joints go to `bodyPart` except the head which goes to
 * `headPart` (if given). Returns the model-space head pivot (for a look-around hinge).
 */
export function bakeFigure(b: MeshBuilder, pose: FigurePose, opts: FigureOptions & { bodyPart: number; headPart?: number }): { headPivot: V3 } {
  const o = fill(opts);
  const s = opts.scale ?? 1;
  const mats = figureMatrices(pose, s);
  FIGURE_JOINTS.forEach((j, i) => {
    b.push().transform(mats[i]).scale(s);
    b.setPart(j.name === 'head' && opts.headPart !== undefined ? opts.headPart : opts.bodyPart);
    buildSegment(b, j.name, o);
    b.pop();
  });
  const hp = FIGURE_JOINTS[JOINT_INDEX.head].pivot;
  const local = mPoint(mats[JOINT_INDEX.head], hp[0] * s, hp[1] * s, hp[2] * s);
  const mm = b.getMatrix();
  return { headPivot: mPoint(mm, local[0], local[1], local[2]) as V3 };
}

/** Hinge helper re-export for convenience (rotate about pivot). */
export const jointHinge = mHinge;
