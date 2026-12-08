// Artificial skyglow (light pollution) of Swiss and nearby cities – pure CPU model, unit-tested.
//
// Walker's law: the sky brightness added by a town of population P at distance d (km), measured
// 45° above the horizon towards it, is  ΔL / L_natural ≈ K · P · d^-2.5.  The glow is a dome: it
// rises steeply towards the horizon in the direction of the town (exp elevation profile), spreads
// in azimuth with the town's angular size, and a part is spread over the whole sky (zenith glow),
// which dominates inside a town. Colour: mixed sodium / warm-white LED street lighting (~2700 K).
//
// The engine night is radiometrically boosted AND compressed (NIGHT_FLOOR ≫ real starlight, the
// full moon only ~10× the floor instead of ~270×), so the glow is first computed RELATIVE to the
// natural floor radiance (real Walker ratios), then the ratio is compressed with the same power
// law as the moon (SKYGLOW_COMPRESSION): a city night sky ends up a few times the natural sky, not
// brighter than dusk. Lamps / windows are physical (cd/m²) and stay clear accents above it.
import { wgs84ToWorld } from '../../core/geo';
import { MOON_E0, NIGHT_FLOOR } from './atmosphereModel';

/** Walker coefficient (0.01 in the literature for the 45° sky; reduced: modern full-cut-off lighting). */
export const SKYGLOW_K = 0.006;
/** Per-town cap of the 45° ratio (you are inside it). */
export const SKYGLOW_MAX_RATIO = 60;
/** Elevation e-folding angle of the dome (rad): horizon / 45° ≈ exp(π/4 / θ0) ≈ 3.7. */
export const SKYGLOW_THETA0 = 0.6;
const lumF = (c: ArrayLike<number>) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const GLOW_RAW = [1.3, 0.95, 0.66];
/** Luminance-normalised glow colour (sodium / warm LED mix ≈ 3000 K, scattered: dull orange-grey). */
export const SKYGLOW_RGB: readonly [number, number, number] = [GLOW_RAW[0] / lumF(GLOW_RAW), GLOW_RAW[1] / lumF(GLOW_RAW), GLOW_RAW[2] / lumF(GLOW_RAW)];
/**
 * Exponent of the night brightness compression: engine/real ratios follow (ratio)^γ, with γ fixed by
 * the moon: full moon at zenith ≈ 270 × the moonless sky in reality, lum(MOON_E0)/lum(NIGHT_FLOOR)
 * in the engine (γ ≈ 0.42). Real city skyglow (ground 0.02–0.1 lx = 20–100 × natural) → 3.5–7 ×.
 */
export const SKYGLOW_COMPRESSION = Math.log(lumF(MOON_E0) / lumF(NIGHT_FLOOR)) / Math.log(270);
/** Airglow horizon brightening (van Rhijn): radiance ∝ 1 + a·(1 − sin elev)³, normalised (SKYVIEW_FS). */
export const AIRGLOW_HORIZON = 1.6;
/** Number of towns rendered as individual directional lobes (the rest join the isotropic part). */
export const SKYGLOW_LOBES = 4;

/** Natural (airglow + starlight) zenith radiance luminance the ratios refer to (= SKYVIEW u_skyFloor). */
export const NATURAL_SKY_LUM = (lumF(NIGHT_FLOOR) / Math.PI) * 0.5;

/** [name, lon°, lat°, effective population (lighting-weighted, agglomeration)] */
const TOWNS: [string, number, number, number][] = [
  ['Zürich', 8.5417, 47.3769, 1_000_000], ['Genève', 6.1432, 46.2044, 600_000], ['Basel', 7.5886, 47.5596, 550_000],
  ['Bern', 7.4474, 46.948, 400_000], ['Lausanne', 6.6323, 46.5197, 400_000], ['Luzern', 8.3093, 47.0502, 220_000],
  ['St. Gallen', 9.3767, 47.4245, 160_000], ['Lugano', 8.9511, 46.0037, 150_000], ['Winterthur', 8.7237, 47.4988, 120_000],
  ['Biel', 7.2468, 47.1368, 100_000], ['Thun', 7.628, 46.758, 90_000], ['Zug', 8.5155, 47.1662, 100_000],
  ['Fribourg', 7.1619, 46.8065, 100_000], ['Baden', 8.3059, 47.4733, 90_000], ['Aarau', 8.0444, 47.3925, 80_000],
  ['Olten', 7.9078, 47.35, 50_000], ['Neuchâtel', 6.9293, 46.99, 80_000], ['Schaffhausen', 8.6349, 47.6973, 60_000],
  ['Chur', 9.5329, 46.8499, 55_000], ['Sion', 7.3606, 46.2331, 50_000], ['Milano', 9.19, 45.4642, 3_000_000],
  ['Como', 9.085, 45.81, 150_000], ['Varese', 8.825, 45.82, 100_000], ['Konstanz', 9.175, 47.66, 120_000],
  ['Mulhouse', 7.335, 47.75, 250_000], ['Freiburg i. Br.', 7.842, 47.999, 230_000], ['Annecy', 6.129, 45.899, 130_000],
];

interface Town { x: number; z: number; pop: number; rc: number }
let towns: Town[] | null = null;
function getTowns(): Town[] {
  if (towns) return towns;
  towns = TOWNS.map(([, lon, lat, pop]) => {
    const w = wgs84ToWorld(lon, lat, 0);
    return { x: w[0], z: w[2], pop, rc: 1.5 * Math.sqrt(pop / 1e5) };
  });
  return towns;
}

export interface GlowLobe {
  /** Horizontal unit direction towards the town (world x, z). */
  dx: number; dz: number;
  /** 1 / (2σ²) of the azimuthal Gaussian (σ in rad). */
  invTwoSigma2: number;
  /** Luminance radiance of the directional part 45° above the horizon towards the town. */
  amp: number;
}

export interface SkyglowResult {
  lobes: GlowLobe[];
  /** Luminance radiance of the direction-independent part (zenith glow). */
  iso: number;
  /** Physical (uncompressed, Walker) ratio of the glow irradiance to the natural night irradiance (NIGHT_FLOOR). */
  ratio: number;
  /** Horizontal (upward-facing) irradiance from the glow, rgb (compressed). */
  irradiance: [number, number, number];
  /** 0..1 street lighting switched on (from the sun elevation). */
  lightsOn: number;
}

export function createSkyglow(): SkyglowResult {
  const lobes: GlowLobe[] = [];
  for (let i = 0; i < SKYGLOW_LOBES; i++) lobes.push({ dx: 1, dz: 0, invTwoSigma2: 1, amp: 0 });
  return { lobes, iso: 0, ratio: 0, irradiance: [0, 0, 0], lightsOn: 0 };
}

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Street lighting: switches on from ~7° sun elevation, fully on just below the horizon. */
export const cityLightsOn = (sunY: number) => 1 - smooth(-0.02, 0.12, sunY);

/**
 * Glow seen from world position (x, y, z) for sun elevation sine `sunY`. Writes `out` and returns it.
 * Altitude: the glow is scattered in the lowest ~2 km; from far above, the sky above holds less of it.
 */
export function computeSkyglow(out: SkyglowResult, x: number, y: number, z: number, sunY: number): SkyglowResult {
  const on = cityLightsOn(sunY);
  out.lightsOn = on;
  const alt = Math.exp(-Math.max(0, y - 1500) / 4000);
  const cand: { dx: number; dz: number; s2: number; lobe: number; iso: number }[] = [];
  let iso = 0;
  if (on > 0) {
    for (const t of getTowns()) {
      const ex = t.x - x, ez = t.z - z;
      const dkm = Math.hypot(ex, ez) / 1000;
      if (dkm > 250) continue;
      const deff = Math.sqrt(dkm * dkm + t.rc * t.rc);
      const W = Math.min(SKYGLOW_MAX_RATIO, SKYGLOW_K * t.pop * Math.pow(deff, -2.5)) * NATURAL_SKY_LUM * on * alt;
      if (W < 1e-9) continue;
      // zenith share: ~25 % far away, ~100 % inside the town
      const inside = (t.rc * t.rc) / (t.rc * t.rc + dkm * dkm);
      const zf = 0.25 + 0.75 * inside;
      const sigma = 0.3 + 1.2 * Math.atan2(t.rc, Math.max(dkm, 1e-3));
      const hl = Math.hypot(ex, ez);
      cand.push({ dx: hl > 1 ? ex / hl : 1, dz: hl > 1 ? ez / hl : 0, s2: 1 / (2 * sigma * sigma), lobe: W * (1 - zf), iso: W * zf });
    }
  }
  cand.sort((a, b) => b.lobe - a.lobe);
  for (let i = 0; i < cand.length; i++) {
    const c = cand[i];
    iso += c.iso;
    if (i < SKYGLOW_LOBES) continue;
    // merged into the isotropic part: azimuth average of the Gaussian, mean elevation profile ≈ 1.5
    const sigma = Math.sqrt(1 / (2 * c.s2));
    iso += c.lobe * Math.min(1, sigma / Math.sqrt(2 * Math.PI)) * 1.5;
  }
  for (let i = 0; i < SKYGLOW_LOBES; i++) {
    const L = out.lobes[i], c = cand[i];
    if (c) { L.dx = c.dx; L.dz = c.dz; L.invTwoSigma2 = c.s2; L.amp = c.lobe; } else { L.dx = 1; L.dz = 0; L.invTwoSigma2 = 1; L.amp = 0; }
  }
  out.iso = iso;
  // horizontal irradiance: ∫ L cos(zenith) dω (16 × 48 mid-point quadrature)
  let E = 0;
  const NT = 16, NP = 48, dT = Math.PI / 2 / NT, dP = (2 * Math.PI) / NP;
  for (let a = 0; a < NT; a++) {
    const th = (a + 0.5) * dT, st = Math.sin(th), ct = Math.cos(th);
    for (let b = 0; b < NP; b++) {
      const ph = (b + 0.5) * dP;
      E += skyglowRadiance(out, st * Math.cos(ph), ct, st * Math.sin(ph)) * ct * st * dT * dP;
    }
  }
  // night compression (see SKYGLOW_COMPRESSION): ΔE' = E_nat·((1 + r)^γ − 1), shape kept
  const Enat = lumF(NIGHT_FLOOR); // natural night ambient irradiance (stars + airglow)
  const ratio = E / Enat;
  const k = ratio > 1e-9 ? (Math.pow(1 + ratio, SKYGLOW_COMPRESSION) - 1) / ratio : SKYGLOW_COMPRESSION;
  out.ratio = ratio;
  out.iso *= k;
  for (const lb of out.lobes) lb.amp *= k;
  for (let c = 0; c < 3; c++) out.irradiance[c] = E * k * SKYGLOW_RGB[c];
  return out;
}

/** Luminance radiance of the glow for a unit world direction (mirrors skyglow() in SKYVIEW_FS). */
export function skyglowRadiance(g: SkyglowResult, dx: number, dy: number, dz: number): number {
  const el = Math.asin(Math.min(1, Math.max(0, dy)));
  const prof = Math.exp((Math.PI / 4 - el) / SKYGLOW_THETA0);
  const hl = Math.hypot(dx, dz);
  let L = g.iso;
  for (const lb of g.lobes) {
    if (lb.amp <= 0) continue;
    const c = hl > 1e-4 ? (dx * lb.dx + dz * lb.dz) / hl : 1;
    const phi = Math.acos(Math.min(1, Math.max(-1, c)));
    // towards the zenith the azimuth loses meaning: blend to the Gaussian's azimuth average
    const gAvg = Math.min(1, Math.sqrt(1 / (2 * lb.invTwoSigma2)) / Math.sqrt(2 * Math.PI));
    const g = gAvg + (Math.exp(-phi * phi * lb.invTwoSigma2) - gAvg) * hl;
    L += lb.amp * prof * g;
  }
  return L;
}
