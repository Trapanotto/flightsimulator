// Night photometry of the life system. Engine radiance = luminance (cd/m²) × CD_TO_RAD (same as CANDELA_TO_INTENSITY in
// render/lighting/localLights.ts and NIGHT_EMIT.candelaToRad in world/buildings/shaders.ts). Reference points of the
// auto-exposed night scene: lit building window 20–100 cd/m² (≈ 0.02–0.1), moonless floor ≈ 5e-4, full-moon ground ≈ 0.003.
export const CD_TO_RAD = 1.1e-3;

/** Luminance of linear RGB (Rec.709). */
export const luminance = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Colour scaled to luminance 1 (so `× cd/m² × CD_TO_RAD` gives a radiance of exactly that luminance). */
export function unitLuminance(c: readonly [number, number, number]): [number, number, number] {
  const y = luminance(c[0], c[1], c[2]) || 1;
  return [c[0] / y, c[1] / y, c[2] / y];
}

/** Calibration targets (cd/m²). */
export const LIFE_CD = {
  /** street lamp ground spot at its centre (bright / wet asphalt under a lamp; reads clearly at the night exposure) */
  roadSpot: 5.0,
  /** luminous head of a street lamp (small, ~0.05 m² → ≈ 300 cd) */
  lampHead: 6.0e3,
  /** car low-beam lens, tail light, spot of a headlight beam on the road */
  headLens: 2.0e5, tailLens: 2.7e3, headSpot: 3.0,
  /** locomotive headlight */
  trainHead: 1.4e5,
  /** navigation light of a ship / aircraft, white anti-collision strobe, red beacon, helicopter searchlight */
  navLight: 550, strobe: 1.4e4, beacon: 5.5e3, searchlight: 2.7e5,
  /** burner flame */
  burner: 9e4,
};
