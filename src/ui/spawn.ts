// Start-position computation (pure): airports from JSON -> world, final approach points, scenic and lake starts.
import raw from '../data/airports.json';
import { wgs84ToWorld } from '../core/geo';
import type { AircraftId } from '../sim/types';

export interface RunwayEnd { id: string; /** threshold, world (x, elev, z) */ pos: [number, number, number]; /** true heading rad of landing direction */ heading: number }
export interface Runway { name: string; length: number; width: number; surface: string; ends: [RunwayEnd, RunwayEnd] }
export interface Airport { icao: string; name: string; municipality: string; elevation: number; pos: [number, number, number]; tier: string; runways: Runway[] }

interface RawEnd { lat: number; lon: number; elev_m: number | null }
interface RawRunway { le: string; he: string; le_threshold: RawEnd; he_threshold: RawEnd; length_m: number; width_m: number | null; surface: string | null }
interface RawAirport { icao: string; name: string; municipality: string; arp: { lat: number; lon: number }; elevation_m: number; tier: string; runways: RawRunway[] }

/** Heading (rad, 0 = N, clockwise) of the world-space direction from a to b. */
export const headingBetween = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  const h = Math.atan2(b[0] - a[0], -(b[2] - a[2]));
  return h < 0 ? h + 2 * Math.PI : h;
};

export function parseAirports(json: { airports: RawAirport[] }): Airport[] {
  const out: Airport[] = [];
  for (const a of json.airports) {
    const elev = a.elevation_m ?? 0;
    const runways: Runway[] = [];
    for (const r of a.runways) {
      if (!r.le_threshold || !r.he_threshold) continue;
      if (/H/.test(r.le) || /H/.test(r.he)) continue; // helipads
      if (!(r.length_m >= 250)) continue;
      const p0 = wgs84ToWorld(r.le_threshold.lon, r.le_threshold.lat, r.le_threshold.elev_m ?? elev) as unknown as [number, number, number];
      const p1 = wgs84ToWorld(r.he_threshold.lon, r.he_threshold.lat, r.he_threshold.elev_m ?? elev) as unknown as [number, number, number];
      const h = headingBetween(p0, p1);
      runways.push({
        name: `${r.le}/${r.he}`, length: r.length_m, width: r.width_m ?? 30, surface: r.surface ?? '',
        ends: [{ id: r.le, pos: p0, heading: h }, { id: r.he, pos: p1, heading: (h + Math.PI) % (2 * Math.PI) }],
      });
    }
    out.push({
      icao: a.icao, name: a.name, municipality: a.municipality, elevation: elev, tier: a.tier, runways,
      pos: wgs84ToWorld(a.arp.lon, a.arp.lat, elev) as unknown as [number, number, number],
    });
  }
  return out;
}

let cache: Airport[] | null = null;
export function getAirports(): Airport[] { return (cache ??= parseAirports(raw as unknown as { airports: RawAirport[] })); }

export type StartMode = 'ground' | 'approach' | 'air' | 'cruise';
export interface SpawnResult { position: [number, number, number]; heading: number; speed: number; onGround: boolean }

export const APPROACH_DISTANCE = 5000;
export const GLIDE_ANGLE = (3 * Math.PI) / 180;

/** Typical air-start speed (m/s) by aircraft. */
export const CRUISE_SPEED: Record<AircraftId, number> = { pc21: 105, fa18: 165, c172: 52, c172f: 50, a320: 130 };
export const APPROACH_SPEED: Record<AircraftId, number> = { pc21: 62, fa18: 75, c172: 33, c172f: 33, a320: 72 };

/** Compute the spawn for an airport runway end. */
export function airportSpawn(ap: Airport, rw: Runway, endIndex: 0 | 1, mode: StartMode, aircraft: AircraftId, approachSpeed?: number): SpawnResult {
  const end = rw.ends[endIndex];
  const h = end.heading;
  const dx = Math.sin(h), dz = -Math.cos(h);
  const elev = end.pos[1] || ap.elevation;
  if (mode === 'ground') {
    // 12 m behind the threshold marking onto the runway, centreline.
    return { position: [end.pos[0] + dx * 12, elev, end.pos[2] + dz * 12], heading: h, speed: 0, onGround: true };
  }
  if (mode === 'approach') {
    const d = APPROACH_DISTANCE;
    return {
      position: [end.pos[0] - dx * d, elev + Math.tan(GLIDE_ANGLE) * d, end.pos[2] - dz * d],
      heading: h, speed: approachSpeed ?? APPROACH_SPEED[aircraft], onGround: false,
    };
  }
  if (mode === 'cruise') {
    return { position: [end.pos[0], 10668, end.pos[2]], heading: h, speed: 230, onGround: false }; // FL350, ~M0.78
  }
  // in the air: 700 m above the field, over the threshold
  return { position: [end.pos[0], elev + 700, end.pos[2]], heading: h, speed: CRUISE_SPEED[aircraft], onGround: false };
}

// --------------------------------------------------------------------------- scenic + lake starts
export interface ScenicStart { id: string; name: string; blurb: string; lat: number; lon: number; alt: number; heading: number }

export const SCENIC_STARTS: ScenicStart[] = [
  { id: 'matterhorn', name: 'Matterhorn', blurb: '4478 m, Walliser Alpen', lat: 46.0000, lon: 7.7000, alt: 5000, heading: 230 },
  { id: 'eiger', name: 'Eiger Nordwand', blurb: '1800 m Wand über Grindelwald', lat: 46.6300, lon: 8.0200, alt: 3300, heading: 190 },
  { id: 'aletsch', name: 'Aletschgletscher', blurb: 'Längster Gletscher der Alpen', lat: 46.5200, lon: 8.0600, alt: 3700, heading: 205 },
  { id: 'vierwaldstaettersee', name: 'Vierwaldstättersee', blurb: 'Ab Luzern über den See', lat: 47.0450, lon: 8.3100, alt: 1300, heading: 110 },
  { id: 'lauterbrunnen', name: 'Lauterbrunnental', blurb: 'U-Tal mit Staubbach', lat: 46.6650, lon: 7.8700, alt: 1500, heading: 160 },
  { id: 'zuerich', name: 'Zürich City', blurb: 'Zürichsee, Altstadt, Üetliberg', lat: 47.3300, lon: 8.5400, alt: 1100, heading: 0 },
  { id: 'lavaux', name: 'Genfersee / Lavaux', blurb: 'Rebterrassen am Lac Léman', lat: 46.5050, lon: 6.6200, alt: 1100, heading: 95 },
  { id: 'saentis', name: 'Säntis', blurb: '2502 m, Alpstein', lat: 47.3000, lon: 9.2500, alt: 3000, heading: 129 },
  { id: 'bernina', name: 'Piz Bernina', blurb: '4049 m, Biancograt', lat: 46.4300, lon: 9.8500, alt: 4800, heading: 140 },
  { id: 'rheinfall', name: 'Rheinfall', blurb: 'Grösster Wasserfall Europas', lat: 47.6900, lon: 8.6400, alt: 700, heading: 235 },
];

export interface LakeStart { id: string; name: string; lat: number; lon: number; surface: number; heading: number }
/** German display names for the airports in the data file (keyed by ICAO). Military fields keep "Militärflugplatz". */
export const AIRPORT_NAMES_DE: Record<string, string> = {
  LSZH: 'Flughafen Zürich', LSGG: 'Flughafen Genf', LSZB: 'Flughafen Bern-Belp', LSZA: 'Flughafen Lugano-Agno',
  LSGS: 'Flughafen Sitten', LSZS: 'Flugplatz Samedan', LSMM: 'Militärflugplatz Meiringen', LSME: 'Militärflugplatz Emmen',
  LSMP: 'Militärflugplatz Payerne', LSZR: 'Flughafen St. Gallen-Altenrhein', LSZG: 'Flugplatz Grenchen',
  LSGC: 'Flugplatz La Chaux-de-Fonds', LSPV: 'Flugplatz Wangen-Lachen', LSMD: 'Militärflugplatz Dübendorf',
  LSMA: 'Militärflugplatz Alpnach', LSGL: 'Flugplatz Lausanne-Blécherette', LSGE: 'Flugplatz Ecuvillens',
  LSZL: 'Flugplatz Locarno', LSGK: 'Flugplatz Saanen',
};
/** German names of places that the airport data lists in English or French. */
export const PLACE_NAMES_DE: Record<string, string> = { Zurich: 'Zürich', Geneva: 'Genf', Sion: 'Sitten', Berne: 'Bern' };
/** Deutscher Ortsname (Gemeinde eines Flugplatzes); unbekannte Namen bleiben unverändert. */
export function placeNameDe(name: string): string {
  return PLACE_NAMES_DE[name] ?? name;
}
/** Deutscher Anzeigename eines Flugplatzes; unbekannte ICAO-Codes bleiben beim Namen aus den Daten. */
export function airportDisplayName(icao: string, name: string): string {
  return AIRPORT_NAMES_DE[icao] ?? name;
}

/**
 * Lake starts: point in the middle of each lake (largest distance to the shore, from the OSM lake outlines) and heading
 * along the longest free water run from there (>= 8 km to the shore in every case; see __tests__/lakes.test.ts).
 */
export const LAKE_STARTS: LakeStart[] = [
  { id: 'thunersee', name: 'Thunersee', lat: 46.6951, lon: 7.7143, surface: 558, heading: 312 },
  { id: 'vierwaldstaettersee', name: 'Vierwaldstättersee', lat: 47.0189, lon: 8.3756, surface: 434, heading: 102 },
  { id: 'zuerichsee', name: 'Zürichsee', lat: 47.2212, lon: 8.7235, surface: 406, heading: 306 },
  { id: 'maggiore', name: 'Lago Maggiore', lat: 45.9897, lon: 8.6822, surface: 193, heading: 228 },
];

export function scenicSpawn(s: ScenicStart, aircraft: AircraftId): SpawnResult {
  const p = wgs84ToWorld(s.lon, s.lat, s.alt) as unknown as [number, number, number];
  return { position: p, heading: (s.heading * Math.PI) / 180, speed: CRUISE_SPEED[aircraft], onGround: false };
}
/** On the water, engine running (floatplane), a few metres above the surface so the sim settles it. */
export function lakeSpawn(l: LakeStart): SpawnResult {
  const p = wgs84ToWorld(l.lon, l.lat, l.surface) as unknown as [number, number, number];
  return { position: p, heading: (l.heading * Math.PI) / 180, speed: 0, onGround: true };
}

/** Nearest airport to a world position: distance (m) and bearing (rad, true). */
export function nearestAirport(list: Airport[], x: number, z: number): { airport: Airport; distance: number; bearing: number } | null {
  let best: Airport | null = null, bd = Infinity;
  for (const a of list) {
    const d = Math.hypot(a.pos[0] - x, a.pos[2] - z);
    if (d < bd) { bd = d; best = a; }
  }
  return best ? { airport: best, distance: bd, bearing: headingBetween([x, 0, z], best.pos) } : null;
}

// --------------------------------------------------------------------------- start resolution
export interface StartChoiceLike { kind: 'airport' | 'scenic' | 'lake'; id: string; runway: number; end: 0 | 1; mode: StartMode }
export interface ResolvedStart { spawn: SpawnResult; label: string; aircraft: AircraftId; /** Aircraft was changed to fit (lake start). */ aircraftForced: boolean; /** Start on water: the floatplane starts with the gear retracted. */ onWater: boolean }

/** Distance (m) from a world position to the nearest runway end of any airport, or null if there is none. */
export function nearestRunwayEndDistance(list: Airport[], x: number, z: number): number | null {
  let best = Infinity;
  for (const a of list) for (const rw of a.runways) for (const end of rw.ends) {
    const d = Math.hypot(end.pos[0] - x, end.pos[2] - z);
    if (d < best) best = d;
  }
  return Number.isFinite(best) ? best : null;
}
export const MODE_LABEL: Record<StartMode, string> = { ground: 'am Boden', approach: 'im Anflug 5 km', air: 'in der Luft', cruise: 'Reiseflug FL350' };

/** A320 ground starts need a paved runway of at least 1800 m. */
export function runwayUsable(rw: Runway, aircraft: AircraftId, mode: StartMode): boolean {
  if (aircraft !== 'a320' || mode !== 'ground') return true;
  return rw.length >= 1800 && !/grass|gravel|dirt|turf|sand|unpaved/i.test(rw.surface);
}
export const airportUsable = (ap: Airport, aircraft: AircraftId, mode: StartMode) => ap.runways.some((r) => runwayUsable(r, aircraft, mode));

/** Resolve a persisted start choice into a spawn. Falls back to the first scenic start when the id is unknown. */
export function resolveStart(choice: StartChoiceLike, aircraft: AircraftId): ResolvedStart {
  if (choice.kind === 'airport') {
    const ap = getAirports().find((a) => a.icao === choice.id);
    if (ap && ap.runways.length) {
      let rw = ap.runways[Math.min(choice.runway, ap.runways.length - 1)];
      if (!runwayUsable(rw, aircraft, choice.mode)) rw = ap.runways.find((r) => runwayUsable(r, aircraft, choice.mode)) ?? rw;
      const e = choice.end === 1 ? 1 : 0;
      return { spawn: airportSpawn(ap, rw, e, choice.mode, aircraft), label: `${ap.icao} ${airportDisplayName(ap.icao, ap.name)} · Piste ${rw.ends[e].id} · ${MODE_LABEL[choice.mode]}`, aircraft, aircraftForced: false, onWater: false };
    }
  } else if (choice.kind === 'lake') {
    const l = LAKE_STARTS.find((x) => x.id === choice.id) ?? LAKE_STARTS[0];
    return { spawn: lakeSpawn(l), label: `${l.name} · auf dem Wasser`, aircraft: 'c172f', aircraftForced: aircraft !== 'c172f', onWater: true };
  } else {
    const s = SCENIC_STARTS.find((x) => x.id === choice.id);
    if (s) return { spawn: scenicSpawn(s, aircraft), label: s.name, aircraft, aircraftForced: false, onWater: false };
  }
  const s = SCENIC_STARTS[0];
  return { spawn: scenicSpawn(s, aircraft), label: s.name, aircraft, aircraftForced: false, onWater: false };
}
