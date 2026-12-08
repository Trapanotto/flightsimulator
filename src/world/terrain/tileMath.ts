// Geographic (EPSG:4326, TMS) tile math for the swisstopo quantized-mesh pyramid and
// its relation to the Web-Mercator (EPSG:3857, XYZ) imagery pyramid. Pure functions.
import { latToMercY, lonToMercX } from '../../core/geo';

/** Tile span in degrees (both axes) at level z. z0 = 2 x 1 tiles. */
export const tileSpanDeg = (z: number) => 180 / 2 ** z;

export interface GeoRect { west: number; south: number; east: number; north: number }

/** Geographic bounds (degrees) of TMS tile z/x/y (y counted from the south). */
export function tileBounds(z: number, x: number, y: number, out: GeoRect = { west: 0, south: 0, east: 0, north: 0 }): GeoRect {
  const s = tileSpanDeg(z);
  out.west = x * s - 180;
  out.east = (x + 1) * s - 180;
  out.south = y * s - 90;
  out.north = (y + 1) * s - 90;
  return out;
}

/** TMS tile containing lon/lat at level z. */
export function tileAt(lonDeg: number, latDeg: number, z: number): [number, number] {
  const n = 2 ** z;
  const x = Math.floor(((lonDeg + 180) / 360) * 2 * n);
  const y = Math.floor(((latDeg + 90) / 180) * n);
  return [Math.min(2 * n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, y))];
}

/** Unique numeric key for a tile (z <= 20; exact in a double). */
export const tileKey = (z: number, x: number, y: number) => (z * 2 ** 21 + y) * 2 ** 22 + x;

/**
 * Nominal geometric error (m) of a swisstopo terrain tile at level z when the
 * metadata extension has not been read yet (doc table: ~77830 m at z0, halving per level).
 */
export const nominalGeometricError = (z: number) => 77830 / 2 ** z;

/** Child index (0..3) ordering: dx + 2*dy, dy = 1 is the NORTHERN half (TMS y grows north). */
export function childCoords(z: number, x: number, y: number, i: number): [number, number, number] {
  return [z + 1, x * 2 + (i & 1), y * 2 + (i >> 1)];
}

/** True when tile rect intersects [w,s,e,n]. */
export const rectsIntersect = (a: GeoRect, w: number, s: number, e: number, n: number) => a.west < e && a.east > w && a.south < n && a.north > s;

/** Availability rectangle as delivered by the quantized-mesh metadata extension. */
export interface AvailRect { startX: number; startY: number; endX: number; endY: number }
export const inAvail = (rects: AvailRect[] | undefined, x: number, y: number) => {
  if (!rects) return false;
  for (const r of rects) if (x >= r.startX && x <= r.endX && y >= r.startY && y <= r.endY) return true;
  return false;
};

// ---------------------------------------------------------------- imagery reprojection
/** Description of the Web-Mercator source tiles that cover one geographic terrain tile. */
export interface ImageryPlan {
  zoom: number;
  /** First source tile column/row (XYZ, row from the north). */
  tx0: number;
  ty0: number;
  cols: number;
  rows: number;
  /** Source tile x (relative to tx0, in tiles) = xA + xB * texU. */
  xA: number;
  xB: number;
  /** Source tile y (relative to ty0, in tiles) sampled at texV = i / (LUT_N - 1), texV 0 = SOUTH edge. */
  yLut: Float32Array;
  /** Suggested composed texture size. */
  texW: number;
  texH: number;
}
export const IMAGERY_LUT_N = 33;
export const IMAGERY_MAX_LAYERS = 16;

/**
 * Plan the mercator sources for terrain tile z/x/y. `zoomOffset` = mercator zoom - terrain level
 * (2 = "one deeper than the matching zoom": 2 columns x ~3-4 rows of 256 px tiles).
 */
export function planImagery(z: number, x: number, y: number, zoomOffset = 2, maxZoom = 20, texW = 512): ImageryPlan {
  const b = tileBounds(z, x, y);
  let zoom = Math.min(maxZoom, z + zoomOffset);
  for (;;) {
    const n = 2 ** zoom;
    const fx0 = lonToMercX(b.west) * n, fx1 = lonToMercX(b.east) * n;
    const fyN = latToMercY(Math.min(85.05, b.north)) * n, fyS = latToMercY(Math.max(-85.05, b.south)) * n;
    const tx0 = Math.floor(fx0 + 1e-9), tx1 = Math.ceil(fx1 - 1e-9) - 1;
    const ty0 = Math.floor(fyN + 1e-9), ty1 = Math.ceil(fyS - 1e-9) - 1;
    const cols = tx1 - tx0 + 1, rows = ty1 - ty0 + 1;
    if (cols * rows > IMAGERY_MAX_LAYERS && zoom > 0) { zoom--; continue; }
    const yLut = new Float32Array(IMAGERY_LUT_N);
    for (let i = 0; i < IMAGERY_LUT_N; i++) {
      const v = i / (IMAGERY_LUT_N - 1);
      const lat = b.south + v * (b.north - b.south);
      yLut[i] = latToMercY(Math.max(-85.05, Math.min(85.05, lat))) * n - ty0;
    }
    // texel aspect: rows of source pixels actually covered
    const srcPxH = (fyS - fyN) * 256, srcPxW = (fx1 - fx0) * 256;
    const texH = Math.max(128, Math.min(1024, Math.round((texW * srcPxH) / srcPxW / 64) * 64));
    return { zoom, tx0, ty0, cols, rows, xA: fx0 - tx0, xB: fx1 - fx0, yLut, texW, texH };
  }
}

// ---------------------------------------------------------------- tile URL schemes (shared with the hotspot prefetcher)
export const TERRAIN_LAYER_URL = 'https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/layer.json';
export const DEFAULT_TERRAIN_TEMPLATE = '20250101/{z}/{x}/{y}.terrain?v=1.43646.0';
export const SWISSIMAGE_URL = 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg';

/** Quantized-mesh tile URL (TMS z/x/y, y from the south). `template` may be relative to `baseUrl`. */
export function terrainTileUrl(template: string, baseUrl: string, z: number, x: number, y: number): string {
  const t = template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  return /^https?:/.test(t) ? t : baseUrl + t;
}

/** SWISSIMAGE WMTS tile URL (XYZ, EPSG:3857, y from the north). */
export function imageryTileUrl(template: string, z: number, x: number, y: number): string {
  return template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

// ---------------------------------------------------------------- coverage (avoid 403 probing)
/** Older publication whose layer.json carries the full `available` array z0..z16 (the coverage footprint). */
export const TERRAIN_COVERAGE_URL = 'https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/20201203/layer.json';
/** Generous box around the swisstopo terrain coverage (CH + the coarse buffer region). Degrees. */
export const TERRAIN_REGION = { west: 4.3, south: 44.6, east: 12.4, north: 49.2 } as const;
/**
 * The current publication (20250101) is smaller than the 20201203 manifest along its rim: observed 403s are the
 * whole z9 rows y = 384 (lat 45.00..45.35) and y = 393 (lat 48.16..48.52) and the z10 column x = 1054
 * (lon 5.27..5.45). From z9 on a tile must therefore intersect this box (its edges are those tile boundaries).
 */
export const TERRAIN_FINE_REGION = { west: 1055 * (180 / 1024) - 180, south: 385 * (180 / 512) - 90, east: 12.4, north: 393 * (180 / 512) - 90 } as const;
export const FINE_REGION_MIN_LEVEL = 9;
/** Levels whose existence is decided by the coverage manifest (z0..z4 are global, z11+ come from z10 metadata). */
export const COVERAGE_MIN_LEVEL = 5;
export const COVERAGE_MAX_LEVEL = 10;

/** `available` array of a layer.json (index = level), or null when absent / malformed. */
export function parseLayerAvailability(json: unknown): AvailRect[][] | null {
  const av = (json as { available?: unknown } | null)?.available;
  if (!Array.isArray(av) || !av.length) return null;
  const out: AvailRect[][] = [];
  for (const level of av) {
    if (!Array.isArray(level)) return null;
    const rects: AvailRect[] = [];
    for (const r of level) {
      const q = r as Partial<AvailRect>;
      if (typeof q?.startX !== 'number' || typeof q.startY !== 'number' || typeof q.endX !== 'number' || typeof q.endY !== 'number') return null;
      rects.push({ startX: q.startX, startY: q.startY, endX: q.endX, endY: q.endY });
    }
    out.push(rects);
  }
  return out;
}

/**
 * Whether tile z/x/y may exist, judged without any request: false outside the coverage region (z >= 5) or
 * outside the manifest's rectangles (z 5..10, when a manifest is known); undefined = cannot tell.
 */
export function coverageAvailability(z: number, x: number, y: number, manifest: AvailRect[][] | null): boolean | undefined {
  if (z < COVERAGE_MIN_LEVEL) return undefined;
  const b = tileBounds(z, x, y);
  if (!rectsIntersect(b, TERRAIN_REGION.west, TERRAIN_REGION.south, TERRAIN_REGION.east, TERRAIN_REGION.north)) return false;
  const f = TERRAIN_FINE_REGION;
  if (z >= FINE_REGION_MIN_LEVEL && !rectsIntersect(b, f.west, f.south, f.east, f.north)) return false;
  if (manifest && z <= COVERAGE_MAX_LEVEL && z < manifest.length) return inAvail(manifest[z], x, y);
  return undefined;
}
