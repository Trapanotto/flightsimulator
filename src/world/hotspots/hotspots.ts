// Hotspots: places where detail data is prefetched into the persistent tile cache
// so that they are sharp right at start. Nothing is stored in the repo.
import raw from '../../data/airports.json';

export interface Hotspot {
  id: string;
  name: string;
  kind: 'airport' | 'scenery';
  /** Centre, WGS84 degrees. */
  lon: number;
  lat: number;
  /** Radius (m) of the area that gets the detail tiles. */
  radiusM: number;
  /** Highest terrain (quantized-mesh, TMS) zoom wanted. The tile budget may stop earlier. */
  terrainMaxZoom: number;
  /** Highest SWISSIMAGE (WMTS 3857) zoom wanted. The tile budget may stop earlier. */
  imageryMaxZoom: number;
}

interface RawAirport { icao: string; name: string; arp: { lat: number; lon: number } }
const AIRPORT_DATA = (raw as unknown as { airports: RawAirport[] }).airports;

/** ICAO -> radius (m) around the ARP. */
const AIRPORT_RADIUS: Record<string, number> = {
  LSZH: 4500, LSGG: 4000, LSZB: 3000, LSGS: 3000, LSZS: 3000, LSZA: 3000, LSME: 3000, LSMM: 3000, LSMP: 3500,
};

function airportHotspots(): Hotspot[] {
  const out: Hotspot[] = [];
  for (const [icao, radiusM] of Object.entries(AIRPORT_RADIUS)) {
    const a = AIRPORT_DATA.find((x) => x.icao === icao);
    if (!a) continue; // data file without this airport: skip rather than crash
    out.push({ id: icao.toLowerCase(), name: `${a.name} (${icao})`, kind: 'airport', lon: a.arp.lon, lat: a.arp.lat, radiusM, terrainMaxZoom: 16, imageryMaxZoom: 18 });
  }
  return out;
}

const scenery = (id: string, name: string, lon: number, lat: number, radiusM: number): Hotspot =>
  ({ id, name, kind: 'scenery', lon, lat, radiusM, terrainMaxZoom: 16, imageryMaxZoom: 17 });

export const HOTSPOTS: readonly Hotspot[] = [
  ...airportHotspots(),
  scenery('eiger-jungfrau', 'Eiger / Jungfrau', 7.985, 46.56, 8000),
  scenery('matterhorn', 'Matterhorn / Zermatt', 7.70, 46.0, 7000),
  scenery('lauterbrunnen', 'Lauterbrunnental', 7.909, 46.594, 5500),
  scenery('aletsch', 'Aletschgletscher', 8.05, 46.46, 11000),
  scenery('luzern', 'Luzern / Vierwaldstättersee', 8.35, 47.02, 9000),
  scenery('thunersee', 'Thunersee / Interlaken', 7.78, 46.70, 10000),
  scenery('zuerich-stadt', 'Zürich Stadt', 8.5417, 47.3769, 6500),
];

export const getHotspot = (id: string): Hotspot | undefined => HOTSPOTS.find((h) => h.id === id);

/** Great-circle-ish (equirectangular) distance in metres; accurate enough at hotspot scale. */
export function distanceM(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const k = Math.PI / 180;
  const dy = (lat2 - lat1) * 111_320;
  const dx = (lon2 - lon1) * 111_320 * Math.cos(((lat1 + lat2) / 2) * k);
  return Math.hypot(dx, dy);
}

/**
 * Hotspot whose area is nearest to the point (distance to its rim, 0 inside).
 * Returns null if none is within `maxEdgeDistM`.
 */
export function nearestHotspot(lon: number, lat: number, maxEdgeDistM = 25_000, list: readonly Hotspot[] = HOTSPOTS): Hotspot | null {
  let best: Hotspot | null = null, bestD = Infinity;
  for (const h of list) {
    const d = Math.max(0, distanceM(lon, lat, h.lon, h.lat) - h.radiusM);
    if (d < bestD) { bestD = d; best = h; }
  }
  return bestD <= maxEdgeDistM ? best : null;
}
