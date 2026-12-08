// Geodesy. The simulator world is a flat map in the Swiss LV95 projection:
//
//   world X = LV95 East  - 2 600 000   (metres, +X = east)
//   world Y = height above sea level   (metres, +Y = up)
//   world Z = -(LV95 North - 1 200 000) (metres, +Z = south, north = -Z)
//
// Origin = old observatory in Bern. Earth curvature is applied only visually in
// shaders (see shader chunk <frame>, applyCurvature).

export const LV95_E0 = 2_600_000;
export const LV95_N0 = 1_200_000;
export const EARTH_RADIUS = 6_371_000;
const D2R = Math.PI / 180;

// GRS80 / Bessel constants for the rigorous Swiss oblique Mercator.
const BESSEL_A = 6377397.155;
const BESSEL_E2 = 0.006674372230614;
const BESSEL_E = Math.sqrt(BESSEL_E2);
const PHI0 = 46.95240555555556 * D2R; // Bern
const LAM0 = 7.439583333333333 * D2R;
const R_SPH = (BESSEL_A * Math.sqrt(1 - BESSEL_E2)) / (1 - BESSEL_E2 * Math.sin(PHI0) ** 2);
const ALPHA = Math.sqrt(1 + (BESSEL_E2 / (1 - BESSEL_E2)) * Math.cos(PHI0) ** 4);
const B0 = Math.asin(Math.sin(PHI0) / ALPHA);
const K0 =
  Math.log(Math.tan(Math.PI / 4 + B0 / 2)) -
  ALPHA * Math.log(Math.tan(Math.PI / 4 + PHI0 / 2)) +
  ((ALPHA * BESSEL_E) / 2) * Math.log((1 + BESSEL_E * Math.sin(PHI0)) / (1 - BESSEL_E * Math.sin(PHI0)));

// WGS84 <-> CH1903+ (Bessel) datum shift: 3-parameter translation (swisstopo), accuracy ~1 m.
const WGS_A = 6378137.0;
const WGS_E2 = 0.00669438002290;
const DX = -674.374, DY = -15.056, DZ = -405.346; // WGS84 -> CH1903+

function geodeticToEcef(a: number, e2: number, lon: number, lat: number, h: number): [number, number, number] {
  const s = Math.sin(lat), c = Math.cos(lat);
  const n = a / Math.sqrt(1 - e2 * s * s);
  return [(n + h) * c * Math.cos(lon), (n + h) * c * Math.sin(lon), (n * (1 - e2) + h) * s];
}
function ecefToGeodetic(a: number, e2: number, x: number, y: number, z: number): [number, number, number] {
  const lon = Math.atan2(y, x);
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - e2));
  let h = 0;
  for (let i = 0; i < 6; i++) {
    const s = Math.sin(lat);
    const n = a / Math.sqrt(1 - e2 * s * s);
    h = p / Math.cos(lat) - n;
    lat = Math.atan2(z, p * (1 - (e2 * n) / (n + h)));
  }
  return [lon, lat, h];
}

/** Bessel lon/lat (radians) -> LV95 E/N (rigorous oblique Mercator). */
function besselToLV95(lon: number, lat: number): [number, number] {
  const S = ALPHA * Math.log(Math.tan(Math.PI / 4 + lat / 2)) - ((ALPHA * BESSEL_E) / 2) * Math.log((1 + BESSEL_E * Math.sin(lat)) / (1 - BESSEL_E * Math.sin(lat))) + K0;
  const b = 2 * (Math.atan(Math.exp(S)) - Math.PI / 4);
  const l = ALPHA * (lon - LAM0);
  const lBar = Math.atan2(Math.sin(l), Math.sin(B0) * Math.tan(b) + Math.cos(B0) * Math.cos(l));
  const bBar = Math.asin(Math.cos(B0) * Math.sin(b) - Math.sin(B0) * Math.cos(b) * Math.cos(l));
  const y = R_SPH * lBar;
  const x = (R_SPH / 2) * Math.log((1 + Math.sin(bBar)) / (1 - Math.sin(bBar)));
  return [y + LV95_E0, x + LV95_N0];
}
function lv95ToBessel(E: number, N: number): [number, number] {
  const y = E - LV95_E0, x = N - LV95_N0;
  const lBar = y / R_SPH;
  const bBar = 2 * (Math.atan(Math.exp(x / R_SPH)) - Math.PI / 4);
  const b = Math.asin(Math.cos(B0) * Math.sin(bBar) + Math.sin(B0) * Math.cos(bBar) * Math.cos(lBar));
  const l = Math.atan2(Math.sin(lBar), Math.cos(B0) * Math.cos(lBar) - Math.sin(B0) * Math.tan(bBar));
  const lon = LAM0 + l / ALPHA;
  let lat = b;
  for (let i = 0; i < 6; i++) {
    const S = (Math.log(Math.tan(Math.PI / 4 + b / 2)) - K0) / ALPHA + BESSEL_E * Math.atanh(BESSEL_E * Math.sin(lat));
    lat = 2 * Math.atan(Math.exp(S)) - Math.PI / 2;
  }
  return [lon, lat];
}

/**
 * WGS84 lon/lat (DEGREES) + height -> world [x, y, z].
 * swisstopo's 3D services (terrain, 3D Tiles) store the Swiss ORTHOMETRIC height
 * (m above sea level) in the "ellipsoidal height" slot, so `h` is passed through
 * unchanged as world Y; only the horizontal position gets the datum shift.
 * Deterministic: identical inputs give bit-identical outputs (tile edges match).
 */
export function wgs84ToWorld(lonDeg: number, latDeg: number, h = 0, out: Float64Array | number[] = [0, 0, 0]) {
  const [X, Y, Z] = geodeticToEcef(WGS_A, WGS_E2, lonDeg * D2R, latDeg * D2R, 0);
  const [lon, lat] = ecefToGeodetic(BESSEL_A, BESSEL_E2, X + DX, Y + DY, Z + DZ);
  const [E, N] = besselToLV95(lon, lat);
  out[0] = E - LV95_E0; out[1] = h; out[2] = -(N - LV95_N0);
  return out;
}
/** World -> WGS84 [lonDeg, latDeg, height AMSL (= world y)]. */
export function worldToWgs84(x: number, y: number, z: number): [number, number, number] {
  const [lon, lat] = lv95ToBessel(x + LV95_E0, -z + LV95_N0);
  // Bessel height of the WGS84 ellipsoid surface is ~ -49 m in CH; iterate once for accuracy.
  let h = -49;
  let lo = 0, la = 0;
  for (let i = 0; i < 2; i++) {
    const [X, Y, Z] = geodeticToEcef(BESSEL_A, BESSEL_E2, lon, lat, h);
    const r = ecefToGeodetic(WGS_A, WGS_E2, X - DX, Y - DY, Z - DZ);
    lo = r[0]; la = r[1]; h -= r[2];
  }
  return [lo / D2R, la / D2R, y];
}
/** "WGS84 ECEF" as used by swisstopo 3D Tiles (height slot = orthometric height) -> world. */
export function ecefToWorld(X: number, Y: number, Z: number, out: Float64Array | number[] = [0, 0, 0]) {
  const [lon, lat, h] = ecefToGeodetic(WGS_A, WGS_E2, X, Y, Z);
  return wgs84ToWorld(lon / D2R, lat / D2R, h, out);
}
export const lv95ToWorld = (E: number, N: number, h = 0): [number, number, number] => [E - LV95_E0, h, -(N - LV95_N0)];
export const worldToLV95 = (x: number, z: number): [number, number] => [x + LV95_E0, -z + LV95_N0];

// ---------------------------------------------------------------- Web Mercator (EPSG:3857) XYZ tiles
export const lonToMercX = (lonDeg: number) => (lonDeg + 180) / 360; // 0..1
export const latToMercY = (latDeg: number) => {
  const s = Math.sin(latDeg * D2R);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); // 0 (north) .. 1 (south)
};
export const mercXToLon = (x: number) => x * 360 - 180;
export const mercYToLat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / D2R);
export const lonLatToTile = (lonDeg: number, latDeg: number, z: number): [number, number] => {
  const n = 2 ** z;
  return [Math.floor(lonToMercX(lonDeg) * n), Math.floor(latToMercY(latDeg) * n)];
};

/** Approximate bounding box of Switzerland in world coordinates (metres). */
export const SWISS_BOUNDS = { minX: -120_000, maxX: 240_000, minZ: -100_000, maxZ: 130_000 };

/** Convergence-free helper: true-north heading equals grid heading to within ~2 deg in CH; we treat them as equal. */
export const WORLD_UP: readonly [number, number, number] = [0, 1, 0];
