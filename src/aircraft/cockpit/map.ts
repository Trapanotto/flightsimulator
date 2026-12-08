// Moving-map data + drawing: airports from airports.json, optional lakes/roads/rails background rendered
// from the vector-tile service into a cached north-up canvas (time-sliced), heading-up map painter.
import raw from '../../data/airports.json';
import { wgs84ToWorld } from '../../core/geo';
import type { Ctx2D, CanvasLike } from './ctx';
import { createCanvas } from './ctx';
import { circle, font, line, ownship, text } from './draw';
import type { CockpitData } from './data';
import { wrap360 } from './instruments';

export interface MapRunway { x0: number; z0: number; x1: number; z1: number; width: number; le: string; he: string }
export interface MapAirport { icao: string; name: string; x: number; z: number; elev: number; major: boolean; runways: MapRunway[] }

export interface MapBackground { image: CanvasImageSource; cx: number; cz: number; mPerPx: number; size: number }

export interface MapSource {
  airports: MapAirport[];
  /** North-up background (lakes, rivers, roads, rails) covering at least ±range around (x,z); null if unavailable. */
  background(x: number, z: number, rangeM: number): MapBackground | null;
}

interface RawRunwayEnd { lat: number; lon: number; elev_m: number | null }
interface RawRunway { le: string; he: string; le_threshold: RawRunwayEnd | null; he_threshold: RawRunwayEnd | null; width_m: number | null; surface?: string }
interface RawAirport { icao: string; name: string; arp: { lat: number; lon: number }; elevation_m: number; tier?: string; oa_type?: string; runways: RawRunway[] }

let airportCache: MapAirport[] | null = null;
/** Airports in world coordinates (lazy, cached). */
export function loadAirports(): MapAirport[] {
  if (airportCache) return airportCache;
  const list = (raw as unknown as { airports: RawAirport[] }).airports ?? [];
  const tmp = [0, 0, 0];
  airportCache = list.map((a) => {
    wgs84ToWorld(a.arp.lon, a.arp.lat, a.elevation_m ?? 0, tmp);
    const ap: MapAirport = { icao: a.icao, name: a.name, x: tmp[0], z: tmp[2], elev: a.elevation_m ?? 0, major: a.oa_type === 'large_airport' || a.oa_type === 'medium_airport', runways: [] };
    for (const r of a.runways ?? []) {
      if (!r.le_threshold || !r.he_threshold) continue;
      if (r.surface === 'grass' && (a.runways?.length ?? 0) > 1 && ap.major) continue; // grass strips next to big runways clutter the map
      wgs84ToWorld(r.le_threshold.lon, r.le_threshold.lat, 0, tmp);
      const x0 = tmp[0], z0 = tmp[2];
      wgs84ToWorld(r.he_threshold.lon, r.he_threshold.lat, 0, tmp);
      ap.runways.push({ x0, z0, x1: tmp[0], z1: tmp[2], width: r.width_m ?? 30, le: r.le, he: r.he });
    }
    return ap;
  });
  return airportCache;
}

/** Nearest airport: [airport, distance (m), bearing (deg true)]. */
export function nearestAirport(airports: MapAirport[], x: number, z: number): [MapAirport | null, number, number] {
  let best: MapAirport | null = null, bd = Infinity;
  for (const a of airports) { const d = Math.hypot(a.x - x, a.z - z); if (d < bd) { bd = d; best = a; } }
  if (!best) return [null, 0, 0];
  return [best, bd, wrap360((Math.atan2(best.x - x, -(best.z - z)) * 180) / Math.PI)];
}

export interface MapStyle {
  /** 'color' = MFD/GPS colour map, 'green' = monochrome stroke (F/A-18 DDI). */
  palette: 'color' | 'green';
  rangeNm: number;
  /** Own-ship position as a fraction of the height from the top. */
  ownY: number;
  /** Show the vector background (lakes/roads). */
  background: boolean;
  labels: boolean;
  /** Font scale. */
  scale: number;
}

const NM = 1852;

/** Heading-up moving map into the rectangle (x,y,w,h). */
export function drawMovingMap(ctx: Ctx2D, x: number, y: number, w: number, h: number, d: CockpitData, st: MapStyle) {
  const s = d.s, inst = d.inst;
  const green = st.palette === 'green';
  const px = s.position[0], pz = s.position[2];
  const hdg = (inst.hdgTrue * Math.PI) / 180;
  const ox = x + w / 2, oy = y + h * st.ownY;
  const rangeM = st.rangeNm * NM;
  const ppm = (h * st.ownY * 0.92) / rangeM; // pixels per metre (range = distance to the top ring)
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.fillStyle = green ? '#000000' : '#07101a';
  ctx.fillRect(x, y, w, h);
  // world (dx east, dz south) -> screen: rotate so the heading points up
  const ch = Math.cos(hdg), sh = Math.sin(hdg);
  ctx.save();
  ctx.translate(ox, oy);
  ctx.rotate(-hdg);
  // background image (north-up)
  if (st.background && d.map) {
    const bg = d.map.background(px, pz, rangeM * 1.5);
    if (bg) {
      const sc = bg.mPerPx * ppm;
      ctx.globalAlpha = green ? 0.0 : 1;
      if (!green) ctx.drawImage(bg.image, (bg.cx - px) * ppm - (bg.size / 2) * sc, (bg.cz - pz) * ppm - (bg.size / 2) * sc, bg.size * sc, bg.size * sc);
      ctx.globalAlpha = 1;
    }
  }
  // runways + airport symbols (drawn in the rotated, north-up frame)
  const ap = d.map?.airports ?? [];
  const lim = rangeM * 1.6;
  for (const a of ap) {
    const ax = (a.x - px) * ppm, az = (a.z - pz) * ppm;
    if (Math.abs(a.x - px) > lim || Math.abs(a.z - pz) > lim) continue;
    ctx.strokeStyle = green ? '#38ff6a' : '#e8e8ff';
    ctx.lineCap = 'round';
    let drewRunway = false;
    for (const r of a.runways) {
      const lw = Math.max(2, r.width * ppm);
      ctx.lineWidth = lw;
      line(ctx, (r.x0 - px) * ppm, (r.z0 - pz) * ppm, (r.x1 - px) * ppm, (r.z1 - pz) * ppm);
      drewRunway = true;
    }
    const symR = 9 * st.scale;
    if (!drewRunway || symR > 0) {
      ctx.strokeStyle = green ? '#38ff6a' : a.major ? '#40b8ff' : '#c060ff';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(ax, az, symR + (drewRunway ? Math.min(60, a.runways.reduce((m, r) => Math.max(m, Math.hypot(r.x1 - r.x0, r.z1 - r.z0)), 0) * ppm * 0.5) : 0), 0, Math.PI * 2); ctx.stroke();
    }
  }
  ctx.restore();
  // labels upright (screen frame)
  if (st.labels) {
    for (const a of ap) {
      const dx = a.x - px, dz = a.z - pz;
      if (Math.abs(dx) > lim || Math.abs(dz) > lim) continue;
      // rotate world offset into heading-up screen offset
      const sx = (dx * ch + dz * sh) * ppm, sy = (-dx * sh + dz * ch) * ppm;
      const lx = ox + sx, ly = oy + sy;
      if (lx < x - 40 || lx > x + w + 40 || ly < y - 20 || ly > y + h + 20) continue;
      text(ctx, a.icao, lx + 14 * st.scale, ly - 12 * st.scale, 15 * st.scale, green ? '#38ff6a' : '#8fd8ff', 'left');
    }
  }
  // range rings
  ctx.strokeStyle = green ? 'rgba(56,255,106,0.6)' : 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 6]);
  for (const k of [0.5, 1]) { ctx.beginPath(); ctx.arc(ox, oy, rangeM * k * ppm, Math.PI, Math.PI * 2); ctx.stroke(); }
  ctx.setLineDash([]);
  text(ctx, (st.rangeNm / 2).toFixed(st.rangeNm < 4 ? 1 : 0), ox - rangeM * 0.5 * ppm * 0.71 - 4, oy - rangeM * 0.5 * ppm * 0.71 - 4, 14 * st.scale, green ? '#38ff6a' : '#ffffff', 'right');
  text(ctx, st.rangeNm.toFixed(0), ox - rangeM * ppm * 0.71 - 4, oy - rangeM * ppm * 0.71 - 4, 14 * st.scale, green ? '#38ff6a' : '#ffffff', 'right');
  // track line + own-ship
  const trk = (((inst.trackTrue - inst.hdgTrue) * Math.PI) / 180);
  ctx.strokeStyle = green ? '#38ff6a' : '#ffffff'; ctx.lineWidth = 1.5;
  line(ctx, ox, oy, ox + Math.sin(trk) * rangeM * ppm, oy - Math.cos(trk) * rangeM * ppm);
  ownship(ctx, ox, oy, 16 * st.scale, green ? '#38ff6a' : '#ffffff');
  ctx.restore();
}

// ---------------------------------------------------------------- vector background cache (browser)
interface VecPolys { coords: Float32Array; ringOffsets: Uint32Array; polygonOffsets: Uint32Array; classes: Uint8Array }
interface VecLines { coords: Float32Array; lineOffsets: Uint32Array; classes: Uint8Array }
interface VecTileLike { originX: number; originZ: number; water: VecPolys; waterways: VecLines; roads: VecLines; rails: VecLines; z: number }
/** Structural subset of VectorTileService used here (avoids a hard dependency). */
export interface VectorServiceLike {
  zoom: number;
  tilesInArea(minX: number, minZ: number, maxX: number, maxZ: number, zoom?: number): VecTileLike[];
}

/**
 * Renders lakes/rivers/major roads/rails north-up into an offscreen canvas centred on a point. Re-renders
 * (time-sliced, `tilesPerStep` tiles per call of step()) when the aircraft moved > 30 % of the covered radius
 * or every 8 s while tiles are still arriving. One cache per range bucket.
 */
export class VectorMapCache implements MapSource {
  readonly airports = loadAirports();
  private caches = new Map<number, { front: CanvasLike; back: CanvasLike; cx: number; cz: number; mPerPx: number; valid: boolean; job: { tiles: VecTileLike[]; i: number; cx: number; cz: number; mPerPx: number } | null; lastTiles: number; lastTime: number }>();
  private clock = 0;
  constructor(private svc: VectorServiceLike | null, readonly size = 768, readonly tilesPerStep = 6) {}

  setService(svc: VectorServiceLike | null) { this.svc = svc; }

  background(x: number, z: number, rangeM: number): MapBackground | null {
    if (!this.svc) return null;
    const bucket = Math.pow(2, Math.ceil(Math.log2(Math.max(2000, rangeM))));
    let c = this.caches.get(bucket);
    if (!c) {
      const front = createCanvas(this.size, this.size), back = createCanvas(this.size, this.size);
      if (!front || !back) return null;
      c = { front, back, cx: x, cz: z, mPerPx: (2 * bucket) / this.size, valid: false, job: null, lastTiles: -1, lastTime: -1e9 };
      this.caches.set(bucket, c);
    }
    const radius = bucket;
    const moved = Math.hypot(x - c.cx, z - c.cz) > radius * 0.3;
    if (!c.job && (moved || !c.valid || this.clock - c.lastTime > 8)) {
      const zoom = bucket > 20000 ? 12 : this.svc.zoom;
      let tiles = this.svc.tilesInArea(x - radius, z - radius, x + radius, z + radius, zoom);
      if (!tiles.length && zoom !== this.svc.zoom) tiles = this.svc.tilesInArea(x - radius, z - radius, x + radius, z + radius, this.svc.zoom);
      if (moved || !c.valid || tiles.length !== c.lastTiles) {
        tiles.sort((a, b) => Math.hypot(a.originX - x, a.originZ - z) - Math.hypot(b.originX - x, b.originZ - z));
        if (tiles.length > 96) tiles.length = 96;
        c.job = { tiles, i: 0, cx: x, cz: z, mPerPx: (2 * bucket) / this.size };
        const g = c.back.getContext('2d');
        if (g) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.size, this.size); }
        c.lastTiles = tiles.length;
      }
      c.lastTime = this.clock;
    }
    if (c.job) this.stepJob(c);
    return c.valid ? { image: c.front as unknown as CanvasImageSource, cx: c.cx, cz: c.cz, mPerPx: c.mPerPx, size: this.size } : null;
  }

  /** Advance the internal clock (s). */
  tick(dt: number) { this.clock += dt; }

  private stepJob(c: NonNullable<ReturnType<VectorMapCache['caches']['get']>>) {
    const job = c.job!;
    const g = c.back.getContext('2d');
    if (!g) { c.job = null; return; }
    const S = this.size, k = 1 / job.mPerPx;
    const end = Math.min(job.tiles.length, job.i + this.tilesPerStep);
    for (; job.i < end; job.i++) {
      const t = job.tiles[job.i];
      const ox = (t.originX - job.cx) * k + S / 2, oz = (t.originZ - job.cz) * k + S / 2;
      // lakes
      const W = t.water;
      g.fillStyle = '#123a66';
      for (let p = 0; p < W.polygonOffsets.length - 1; p++) {
        if (W.classes[p] === 3) continue;
        g.beginPath();
        for (let r = W.polygonOffsets[p]; r < W.polygonOffsets[p + 1]; r++) {
          const a = W.ringOffsets[r], b = W.ringOffsets[r + 1];
          for (let v = a; v < b; v++) {
            const X = ox + W.coords[v * 2] * k, Z = oz + W.coords[v * 2 + 1] * k;
            if (v === a) g.moveTo(X, Z); else g.lineTo(X, Z);
          }
          g.closePath();
        }
        g.fill('evenodd');
      }
      const lines = (L: VecLines, filter: (c: number) => [string, number] | null) => {
        for (let i = 0; i < L.lineOffsets.length - 1; i++) {
          const st = filter(L.classes[i]);
          if (!st) continue;
          g.strokeStyle = st[0]; g.lineWidth = st[1];
          g.beginPath();
          for (let v = L.lineOffsets[i]; v < L.lineOffsets[i + 1]; v++) {
            const X = ox + L.coords[v * 2] * k, Z = oz + L.coords[v * 2 + 1] * k;
            if (v === L.lineOffsets[i]) g.moveTo(X, Z); else g.lineTo(X, Z);
          }
          g.stroke();
        }
      };
      lines(t.waterways, (cl) => (cl === 1 || cl === 3 ? ['#1d5a95', 1.6] : null));
      lines(t.roads, (cl) => (cl === 1 ? ['#c89a3a', 2.2] : cl === 2 ? ['#b8923e', 1.6] : cl === 3 ? ['#7a6a4a', 1.1] : null));
      lines(t.rails, (cl) => (cl === 1 || cl === 2 || cl === 7 ? ['#8a8a96', 1] : null));
    }
    if (job.i >= job.tiles.length) {
      // swap
      const f = c.front; c.front = c.back; c.back = f;
      c.cx = job.cx; c.cz = job.cz; c.mPerPx = job.mPerPx; c.valid = true; c.job = null;
    }
  }
}

/** Airports-only map source (tests / no vector service). */
export function staticMapSource(): MapSource {
  const airports = loadAirports();
  return { airports, background: () => null };
}

export { font };
