// Airport database in world coordinates + pure helper functions (no GL, node-testable).
// Conventions: world x east, y up, z south; heading 0 = north, clockwise positive,
// direction vector of heading h = (sin h, -cos h) in (x, z).
import raw from '../../data/airports.json';
import { wgs84ToWorld } from '../../core/geo';
import type { TerrainQuery } from '../../engine/types';

export type V3t = [number, number, number];
export type Surface = 'asphalt' | 'concrete' | 'grass' | 'gravel' | 'other';

export interface RunwayEnd {
  ident: string;
  /** World position of the threshold (OurAirports runway-end point). y = nominal elevation. */
  position: V3t;
  /** Radians: direction of landing / takeoff from this end (towards the other end). */
  heading: number;
  elevation: number;
}
export interface Runway {
  ends: [RunwayEnd, RunwayEnd];
  /** Metres, from the threshold coordinates (JSON lengths are unreliable). */
  length: number;
  width: number;
  surface: Surface;
  lighted: boolean;
}
export interface Airport {
  icao: string;
  name: string;
  /** Aerodrome reference point (world). */
  position: V3t;
  elevation: number;
  runways: Runway[];
  tier: string;
  size: 'large' | 'medium' | 'small';
  /** Radius (m) around `position` that contains all runways. */
  radius: number;
}

export interface SpawnPose { position: V3t; heading: number }
export interface FinalPose extends SpawnPose { speedHint: number }
export interface PatternWaypoint {
  name: string;
  position: V3t;
  /** Track (rad) to fly while heading to the next waypoint (last one: runway heading). */
  heading: number;
  /** Suggested speed (m/s). */
  speed: number;
}

export const FT = 0.3048;
export const GLIDE_ANGLE = (3 * Math.PI) / 180;

// ---------------------------------------------------------------- terrain access
let terrainProvider: (() => TerrainQuery | null) | null = null;
export function setTerrainProvider(p: (() => TerrainQuery | null) | null) { terrainProvider = p; }
/** Terrain height at x/z (m AMSL) or `fallback` when no terrain tile is loaded there. */
export function groundHeight(x: number, z: number, fallback: number): number {
  const t = terrainProvider?.();
  const h = t ? t.heightAt(x, z) : null;
  return h === null || h === undefined || !Number.isFinite(h) ? fallback : h;
}
let windX = 0, windZ = 0;
/** Wind (air-mass velocity, world m/s). Used to pick the into-wind runway end when none is requested. */
export function setWindHint(x: number, z: number) { windX = x; windZ = z; }

// ---------------------------------------------------------------- load + convert
interface RawEnd { lat: number; lon: number; elev_m: number | null }
interface RawRunway { le: string; he: string; le_threshold: RawEnd; he_threshold: RawEnd; width_m: number | null; surface: string; lighted: boolean }
interface RawAirport { icao: string; name: string; oa_type: string; arp: { lat: number; lon: number }; elevation_m: number; tier: string; runways: RawRunway[] }

const surfaceOf = (s: string): Surface => (s === 'asphalt' || s === 'concrete' || s === 'grass' || s === 'gravel' ? s : 'other');

export function headingBetween(ax: number, az: number, bx: number, bz: number): number {
  let h = Math.atan2(bx - ax, -(bz - az));
  if (h < 0) h += 2 * Math.PI;
  return h;
}

export function convertAirports(src: { airports: RawAirport[] }): Airport[] {
  return src.airports.map((a) => {
    const arp = wgs84ToWorld(a.arp.lon, a.arp.lat, a.elevation_m, [0, 0, 0]) as number[];
    const position: V3t = [arp[0], a.elevation_m, arp[2]];
    const runways: Runway[] = a.runways.map((r) => {
      const ea = r.le_threshold.elev_m ?? a.elevation_m, eb = r.he_threshold.elev_m ?? a.elevation_m;
      const pa = wgs84ToWorld(r.le_threshold.lon, r.le_threshold.lat, ea, [0, 0, 0]) as number[];
      const pb = wgs84ToWorld(r.he_threshold.lon, r.he_threshold.lat, eb, [0, 0, 0]) as number[];
      const hab = headingBetween(pa[0], pa[2], pb[0], pb[2]);
      const hba = headingBetween(pb[0], pb[2], pa[0], pa[2]);
      return {
        ends: [
          { ident: r.le, position: [pa[0], ea, pa[2]], heading: hab, elevation: ea },
          { ident: r.he, position: [pb[0], eb, pb[2]], heading: hba, elevation: eb },
        ],
        length: Math.hypot(pb[0] - pa[0], pb[2] - pa[2]),
        width: r.width_m ?? 30,
        surface: surfaceOf(r.surface),
        lighted: !!r.lighted,
      } satisfies Runway;
    });
    let radius = 500;
    for (const r of runways) for (const e of r.ends) radius = Math.max(radius, Math.hypot(e.position[0] - position[0], e.position[2] - position[2]) + 200);
    const size = a.oa_type === 'large_airport' ? 'large' : a.oa_type === 'medium_airport' ? 'medium' : 'small';
    return { icao: a.icao, name: a.name, position, elevation: a.elevation_m, runways, tier: a.tier, size, radius } satisfies Airport;
  });
}

export const AIRPORTS: Airport[] = convertAirports(raw as unknown as { airports: RawAirport[] });
const BY_ICAO = new Map(AIRPORTS.map((a) => [a.icao, a]));

export function getAirport(icao: string): Airport | undefined { return BY_ICAO.get(icao.toUpperCase()); }

export function nearestAirport(x: number, z: number): Airport {
  let best = AIRPORTS[0], bd = Infinity;
  for (const a of AIRPORTS) {
    const d = (a.position[0] - x) ** 2 + (a.position[2] - z) ** 2;
    if (d < bd) { bd = d; best = a; }
  }
  return best;
}

// ---------------------------------------------------------------- runway lookup
const normIdent = (s: string) => {
  let t = s.trim().toUpperCase().replace(/^(RWY|RUNWAY)\s*/, '');
  if (/^\d[LRCGH]?$/.test(t)) t = '0' + t;
  return t;
};
export interface RunwayRef { runway: Runway; /** index of the requested end (0/1) */ end: 0 | 1; thr: RunwayEnd; other: RunwayEnd }

/** Main runway: longest non-grass lighted one, else longest. */
export function mainRunway(ap: Airport): Runway {
  const score = (r: Runway) => r.length * (r.surface === 'grass' ? 0.3 : 1) * (r.lighted ? 1.2 : 1);
  return ap.runways.reduce((b, r) => (score(r) > score(b) ? r : b), ap.runways[0]);
}

export function findRunway(ap: Airport, ident?: string): RunwayRef {
  if (ident) {
    const id = normIdent(ident);
    for (const r of ap.runways) for (const e of [0, 1] as const) {
      if (normIdent(r.ends[e].ident) === id) return { runway: r, end: e, thr: r.ends[e], other: r.ends[1 - e] };
    }
    throw new Error(`Runway ${ident} not found at ${ap.icao}`);
  }
  const r = mainRunway(ap);
  let e: 0 | 1 = 0;
  if (Math.hypot(windX, windZ) > 2) {
    // headwind component of end 0 vs 1: wind blows towards (windX, windZ); landing heading h faces into the wind when dot < 0
    const d0 = Math.sin(r.ends[0].heading) * windX - Math.cos(r.ends[0].heading) * windZ;
    e = d0 <= 0 ? 0 : 1;
  }
  return { runway: r, end: e, thr: r.ends[e], other: r.ends[1 - e] };
}
function airportOrThrow(icao: string): Airport {
  const a = getAirport(icao);
  if (!a) throw new Error(`Unknown airport ${icao}`);
  return a;
}

// ---------------------------------------------------------------- spawn helpers
const dirOf = (h: number): [number, number] => [Math.sin(h), -Math.cos(h)];

/** Aircraft lined up on the centreline, 15 m behind the first metres of the runway (on the ground, y = terrain height). */
export function spawnOnRunway(icao: string, runwayIdent?: string): SpawnPose {
  const ap = airportOrThrow(icao);
  const { thr } = findRunway(ap, runwayIdent);
  const [dx, dz] = dirOf(thr.heading);
  const x = thr.position[0] + dx * 15, z = thr.position[2] + dz * 15;
  return { position: [x, groundHeight(x, z, thr.elevation), z], heading: thr.heading };
}

/** On a 3 degree glide path (crossing the threshold at 15 m), `distance` metres before the threshold. */
export function spawnOnFinal(icao: string, runwayIdent?: string, distance = 5000): FinalPose {
  const ap = airportOrThrow(icao);
  const { thr } = findRunway(ap, runwayIdent);
  const [dx, dz] = dirOf(thr.heading);
  const x = thr.position[0] - dx * distance, z = thr.position[2] - dz * distance;
  const y = thr.elevation + 15 + distance * Math.tan(GLIDE_ANGLE);
  return { position: [x, Math.max(y, groundHeight(x, z, -1e9) + 60), z], heading: thr.heading, speedHint: 60 };
}

/**
 * Standard left-hand circuit at 1000 ft AAL for takeoff/landing from `runwayIdent`.
 * Order: takeoff point, upwind, crosswind, downwind, base, final, touchdown.
 */
export function trafficPattern(icao: string, runwayIdent: string, side: 'left' | 'right' = 'left'): PatternWaypoint[] {
  const ap = airportOrThrow(icao);
  const { thr, runway } = findRunway(ap, runwayIdent);
  const h = thr.heading;
  const [ux, uz] = dirOf(h);
  const sgn = side === 'left' ? 1 : -1;
  const lx = uz * sgn, lz = -ux * sgn; // unit vector to the pattern side (left of heading: (hz, -hx))
  const L = runway.length, W = 1500, E = thr.elevation, PA = 1000 * FT;
  const wp = (name: string, s: number, l: number, aal: number, hdg: number, speed: number): PatternWaypoint => ({
    name, heading: hdg, speed,
    position: [thr.position[0] + ux * s + lx * l, E + aal, thr.position[2] + uz * s + lz * l],
  });
  const turn = (a: number) => (((h + a * sgn * -1) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  // left turn = heading decreases
  const cross = turn(Math.PI / 2), down = turn(Math.PI), base = turn(1.5 * Math.PI);
  const finalDist = 2400;
  return [
    wp('takeoff', 15, 0, 0, h, 0),
    wp('upwind', L + 400, 0, 200, h, 50),
    wp('crosswind', L + 1000, 0, PA * 0.9, cross, 55),
    wp('downwind-start', L + 1000, W, PA, down, 58),
    wp('downwind-abeam', 0, W, PA, down, 55),
    wp('base', -finalDist, W, PA * 0.55, base, 50),
    wp('final', -finalDist, 0, 15 + finalDist * Math.tan(GLIDE_ANGLE), h, 46),
    wp('touchdown', 150, 0, 0, h, 40),
  ];
}

// ---------------------------------------------------------------- windsocks
export interface WindsockSite { x: number; z: number; ground: number; runway: number }
/** One windsock per significant runway (max 3), beside the runway midpoint. */
export function windsockSites(ap: Airport): WindsockSite[] {
  const idx = ap.runways.map((r, i) => i).filter((i) => ap.runways[i].length >= 450).sort((a, b) => ap.runways[b].length - ap.runways[a].length).slice(0, 3);
  return idx.map((i, k) => {
    const r = ap.runways[i];
    const [a, b] = r.ends;
    const mx = (a.position[0] + b.position[0]) / 2, mz = (a.position[2] + b.position[2]) / 2;
    const ux = (b.position[0] - a.position[0]) / r.length, uz = (b.position[2] - a.position[2]) / r.length;
    const off = r.width / 2 + 40 + 12 * k;
    const side = k % 2 === 0 ? 1 : -1;
    return { x: mx + uz * off * side, z: mz - ux * off * side, ground: (a.elevation + b.elevation) / 2, runway: i };
  });
}
