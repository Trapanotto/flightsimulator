// Species table and altitude-dependent species mix / density (pure logic, no GL).
import { smoothstep } from '../../core/math';

export const SPECIES_COUNT = 10;
/**
 * BROADLEAF (3) is the beech and also the generic "broadleaf" slot of the altitude mix; `pickBroadleaf` refines it into
 * beech / maple / oak / birch (forest) or linden / maple / ... (settlements, avenues, mapped single trees).
 */
export const SP = { SPRUCE: 0, FIR: 1, LARCH: 2, BROADLEAF: 3, SCRUB: 4, ARVE: 5, MAPLE: 6, LINDEN: 7, OAK: 8, BIRCH: 9 } as const;
export const BEECH = SP.BROADLEAF;
/** Species indices that are deciduous broadleaf trees (not scrub). */
export const BROADLEAF_SPECIES: readonly number[] = [SP.BROADLEAF, SP.MAPLE, SP.LINDEN, SP.OAK, SP.BIRCH];

/** Seasonal behaviour in the shader: 0 evergreen conifer, 1 larch (deciduous conifer), 2 broadleaf, 3 scrub. */
export interface SpeciesInfo {
  name: string;
  /** Model height at scale 1 (m). */
  height: number;
  /** Crown radius at scale 1 (m). */
  crownRadius: number;
  kind: number;
  /** Summer albedo (linear RGB, matched to the dark Swiss forest tones of the orthophoto). */
  albedo: [number, number, number];
}

export const SPECIES: readonly SpeciesInfo[] = [
  { name: 'spruce', height: 24, crownRadius: 2.9, kind: 0, albedo: [0.022, 0.044, 0.025] },
  { name: 'fir', height: 21, crownRadius: 3.5, kind: 0, albedo: [0.026, 0.048, 0.031] },
  { name: 'larch', height: 22, crownRadius: 2.7, kind: 1, albedo: [0.048, 0.082, 0.028] },
  { name: 'beech', height: 22, crownRadius: 6.4, kind: 2, albedo: [0.038, 0.072, 0.021] },
  { name: 'scrub', height: 3.2, crownRadius: 1.9, kind: 3, albedo: [0.046, 0.070, 0.028] },
  { name: 'arve', height: 19, crownRadius: 2.6, kind: 0, albedo: [0.020, 0.040, 0.030] },
  { name: 'maple', height: 20, crownRadius: 5.8, kind: 2, albedo: [0.040, 0.074, 0.020] },
  { name: 'linden', height: 17, crownRadius: 6.0, kind: 2, albedo: [0.036, 0.068, 0.020] },
  { name: 'oak', height: 19, crownRadius: 7.4, kind: 2, albedo: [0.032, 0.060, 0.018] },
  { name: 'birch', height: 18, crownRadius: 3.6, kind: 2, albedo: [0.052, 0.085, 0.027] },
];

/** Forest line / tree line (m AMSL): density thins from FOREST_LINE and is zero at TREE_LINE. */
export const FOREST_LINE = 1900;
export const TREE_LINE = 2300;
export const SHRUB_LINE = 2450;

/** Probability multiplier 0..1 for a tree at altitude `alt` (m). */
export function altitudeDensity(alt: number, shrub = false): number {
  if (shrub) return 1 - smoothstep(2100, SHRUB_LINE, alt);
  return alt >= TREE_LINE ? 0 : 1 - smoothstep(FOREST_LINE, TREE_LINE, alt);
}

/** Species probabilities at an (effective) altitude; fills `out[0..5]`, sums to 1. */
export function speciesWeights(alt: number, out: number[] | Float32Array | Float64Array): void {
  const broad = 1 - smoothstep(850, 1450, alt);
  const w4 = smoothstep(1900, 2300, alt) * 0.6;
  const rem = 1 - w4;
  const w3 = broad * 0.9 * rem;
  const conif = rem - w3;
  const w2 = conif * (0.02 + 0.4 * smoothstep(1300, 2100, alt));
  // Swiss stone pine: subalpine, mostly together with larch (1500..2400 m)
  const arveF = 0.3 * smoothstep(1500, 1900, alt) * (1 - smoothstep(2200, 2450, alt));
  const rest = conif - w2;
  const w5 = rest * arveF;
  const w1 = (rest - w5) * 0.3;
  const w0 = rest - w5 - w1;
  out[0] = w0; out[1] = w1; out[2] = w2; out[3] = w3; out[4] = w4; out[5] = w5;
}

const _w = new Float64Array(SPECIES_COUNT);
/** Pick a species index from altitude and a uniform random number u in [0,1). */
export function pickSpecies(alt: number, u: number): number {
  speciesWeights(alt, _w);
  let acc = 0;
  for (let i = 0; i < SPECIES_COUNT; i++) {
    acc += _w[i];
    if (u < acc) return i;
  }
  return SP.SPRUCE;
}

/**
 * Broadleaf crown envelope shared by the mesh generator and the impostor shader (so the LODs show the same silhouette):
 * half width / R at crown parameter t (0 = crown bottom, 1 = top) = sin(PI * t^e)^p.
 */
export interface CrownShape {
  /** Crown bottom as fraction of the tree height (clear trunk below). */
  bottom: number;
  /** Egg skew: widest point at t = 0.5^(1/e). */
  e: number;
  /** Fullness: < 1 rounder / fuller, > 1 pointier. */
  p: number;
  /** Trunk radius at the base (m, scale 1). */
  trunkR: number;
  /** Bark colour (linear) and smoothness 0 furrowed .. 1 smooth. */
  bark: [number, number, number, number];
}
export const CROWNS: Record<number, CrownShape> = {
  [SP.BROADLEAF]: { bottom: 0.3, e: 0.82, p: 0.55, trunkR: 0.46, bark: [0.080, 0.074, 0.068, 1] },
  [SP.MAPLE]: { bottom: 0.3, e: 0.86, p: 0.55, trunkR: 0.4, bark: [0.062, 0.052, 0.044, 0.3] },
  [SP.LINDEN]: { bottom: 0.22, e: 0.8, p: 0.5, trunkR: 0.42, bark: [0.050, 0.042, 0.036, 0.15] },
  [SP.OAK]: { bottom: 0.24, e: 0.9, p: 0.45, trunkR: 0.62, bark: [0.045, 0.036, 0.028, 0.0] },
  [SP.BIRCH]: { bottom: 0.34, e: 0.74, p: 0.75, trunkR: 0.2, bark: [0.30, 0.29, 0.27, 0.85] },
};
export const crownWidth = (t: number, c: CrownShape): number => {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(x, c.e))), c.p);
};

/** Pick the broadleaf species: forest stands (beech/maple/oak/birch by altitude) or settlement / avenue trees. */
export function pickBroadleaf(alt: number, urban: boolean, u: number): number {
  let wBeech: number, wMaple: number, wOak: number, wBirch: number, wLinden: number;
  if (urban) {
    wBeech = 0.1; wMaple = 0.22; wOak = 0.1; wBirch = 0.14; wLinden = 0.44;
  } else {
    wOak = 0.1 * (1 - smoothstep(450, 800, alt));
    wBirch = 0.05 + 0.2 * smoothstep(900, 1500, alt);
    wMaple = 0.2;
    wLinden = 0.015;
    wBeech = Math.max(0.05, 1 - wOak - wBirch - wMaple - wLinden);
  }
  const sum = wBeech + wMaple + wOak + wBirch + wLinden;
  let t = u * sum;
  if ((t -= wBeech) < 0) return SP.BROADLEAF;
  if ((t -= wMaple) < 0) return SP.MAPLE;
  if ((t -= wOak) < 0) return SP.OAK;
  if ((t -= wBirch) < 0) return SP.BIRCH;
  return SP.LINDEN;
}

/** Bark colour (rgb linear) + smoothness (0 furrowed .. 1 smooth) per species. */
export function barkOf(sp: number): [number, number, number, number] {
  const c = CROWNS[sp];
  if (c) return c.bark;
  switch (sp) {
    case SP.SPRUCE: return [0.052, 0.033, 0.023, 0];
    case SP.FIR: return [0.062, 0.052, 0.046, 0.35];
    case SP.LARCH: return [0.062, 0.040, 0.028, 0];
    case SP.ARVE: return [0.050, 0.036, 0.026, 0.1];
    default: return [0.05, 0.04, 0.03, 0.2];
  }
}
