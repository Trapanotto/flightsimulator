// MVT -> VectorTile (typed arrays, world-metre coordinates relative to a per-tile origin). Pure: runs in node, worker, main.
import {
  AEROWAY_CLASS, AERODROME_CLASS, BUILDING_CLASS, FOREST_SUBCLASS, LANDCOVER_CLASS, LANDUSE_CLASS, LineFlag, PEAK_CLASS, PLACE_CLASS,
  RailClass, ROAD_CLASS, RoadClass, WATERWAY_CLASS, WATER_CLASS,
} from './classes';
import { classifyRings, decodeGeometry, decodeMvt, GEOM_LINE, GEOM_POINT, GEOM_POLYGON, type MvtFeature, type MvtTile } from './mvt';
import { TileProjector } from './project';
import { emptyLineSet, emptyPointSet, emptyPolygonSet, type LineSet, type PointSet, type PolygonSet, type VectorTile } from './types';

/** Source layers the builder reads (all others are skipped while decoding). */
export const USED_LAYERS: ReadonlySet<string> = new Set([
  'water', 'waterway', 'landcover', 'landcover_pt', 'landuse', 'park', 'transportation', 'building', 'aeroway', 'aerodrome_label', 'place', 'mountain_peak',
]);

class PolyBuilder {
  coords: number[] = [];
  ringOff: number[] = [0];
  polyOff: number[] = [0];
  classes: number[] = [];
  attrs: number[] = [];
  attrs2: number[] = [];
  constructor(private readonly p: TileProjector, private readonly ox: number, private readonly oz: number, private readonly withAttrs = false) {}
  add(rings: Int32Array[], cls: number, a = 0, a2 = 0) {
    for (const ring of rings) {
      const n = ring.length / 2;
      for (let i = 0; i < n; i++) {
        this.p.apply(ring[2 * i], ring[2 * i + 1]);
        this.coords.push(this.p.wx - this.ox, this.p.wz - this.oz);
      }
      this.ringOff.push(this.coords.length / 2);
    }
    this.polyOff.push(this.ringOff.length - 1);
    this.classes.push(cls);
    if (this.withAttrs) { this.attrs.push(a); this.attrs2.push(a2); }
  }
  done(): PolygonSet {
    if (!this.classes.length) return emptyPolygonSet();
    const s: PolygonSet = {
      coords: Float32Array.from(this.coords), ringOffsets: Uint32Array.from(this.ringOff), polygonOffsets: Uint32Array.from(this.polyOff), classes: Uint8Array.from(this.classes),
    };
    if (this.withAttrs) { s.attrs = Float32Array.from(this.attrs); s.attrs2 = Float32Array.from(this.attrs2); }
    return s;
  }
}

class LineBuilder {
  coords: number[] = [];
  off: number[] = [0];
  classes: number[] = [];
  flags: number[] = [];
  attrs: number[] = [];
  constructor(private readonly p: TileProjector, private readonly ox: number, private readonly oz: number, private readonly withAttrs = false) {}
  /** `pts` interleaved tile-space x,y (floats allowed). */
  add(pts: ArrayLike<number>, cls: number, flags = 0, attr = 0) {
    const n = pts.length / 2;
    if (n < 2) return;
    for (let i = 0; i < n; i++) {
      this.p.apply(pts[2 * i], pts[2 * i + 1]);
      this.coords.push(this.p.wx - this.ox, this.p.wz - this.oz);
    }
    this.off.push(this.coords.length / 2);
    this.classes.push(cls);
    this.flags.push(flags);
    if (this.withAttrs) this.attrs.push(attr);
  }
  done(): LineSet {
    if (!this.classes.length) return emptyLineSet();
    const s: LineSet = { coords: Float32Array.from(this.coords), lineOffsets: Uint32Array.from(this.off), classes: Uint8Array.from(this.classes), flags: Uint8Array.from(this.flags) };
    if (this.withAttrs) s.attrs = Float32Array.from(this.attrs);
    return s;
  }
}

class PointBuilder {
  coords: number[] = [];
  names: string[] = [];
  classes: number[] = [];
  values: number[] = [];
  ranks: number[] = [];
  constructor(private readonly p: TileProjector, private readonly ox: number, private readonly oz: number, private readonly named = true) {}
  add(tx: number, ty: number, cls: number, name = '', value = 0, rank = 0) {
    this.p.apply(tx, ty);
    this.coords.push(this.p.wx - this.ox, this.p.wz - this.oz);
    if (this.named) this.names.push(name);
    this.classes.push(cls);
    this.values.push(value);
    this.ranks.push(rank > 255 ? 255 : rank);
  }
  done(): PointSet {
    if (!this.classes.length) return emptyPointSet();
    return { coords: Float32Array.from(this.coords), names: this.names, classes: Uint8Array.from(this.classes), values: Float32Array.from(this.values), ranks: Uint8Array.from(this.ranks) };
  }
}

/**
 * Clip a polyline (interleaved x,y) to the box [0,e]x[0,e] (Liang-Barsky per segment). Calls `emit`
 * once per resulting piece. Pieces touching the border end exactly on it, so neighbouring tiles meet
 * (within quantisation, <= ~0.5 m).
 */
export function clipLineToBox(pts: ArrayLike<number>, e: number, emit: (piece: number[]) => void): void {
  const n = pts.length / 2;
  let cur: number[] = [];
  for (let i = 0; i + 1 < n; i++) {
    const x0 = pts[2 * i], y0 = pts[2 * i + 1], x1 = pts[2 * i + 2], y1 = pts[2 * i + 3];
    const dx = x1 - x0, dy = y1 - y0;
    let t0 = 0, t1 = 1;
    const p = [-dx, dx, -dy, dy];
    const q = [x0, e - x0, y0, e - y0];
    let ok = true;
    for (let k = 0; k < 4; k++) {
      if (p[k] === 0) { if (q[k] < 0) { ok = false; break; } }
      else {
        const r = q[k] / p[k];
        if (p[k] < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; }
        else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
      }
    }
    if (!ok) { if (cur.length >= 4) emit(cur); cur = []; continue; }
    const sx = x0 + t0 * dx, sy = y0 + t0 * dy, ex = x0 + t1 * dx, ey = y0 + t1 * dy;
    if (cur.length === 0) cur.push(sx, sy);
    else if (t0 > 0) { if (cur.length >= 4) emit(cur); cur = [sx, sy]; } // re-entered
    cur.push(ex, ey);
    if (t1 < 1) { if (cur.length >= 4) emit(cur); cur = []; }
  }
  if (cur.length >= 4) emit(cur);
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const num = (v: unknown, d = 0): number => (typeof v === 'number' ? v : typeof v === 'string' && v !== '' && !isNaN(+v) ? +v : d);

function bboxCentreInside(rings: Int32Array[], e: number): boolean {
  const r = rings[0];
  let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
  for (let i = 0; i < r.length; i += 2) { if (r[i] < minx) minx = r[i]; if (r[i] > maxx) maxx = r[i]; if (r[i + 1] < miny) miny = r[i + 1]; if (r[i + 1] > maxy) maxy = r[i + 1]; }
  const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
  return cx >= 0 && cx < e && cy >= 0 && cy < e;
}

function rail(cls: string, sub: string): number {
  switch (cls) {
    case 'rail': return sub === 'narrow_gauge' ? RailClass.NARROW_GAUGE : sub === 'funicular' ? RailClass.FUNICULAR : sub === 'rack_rail' ? RailClass.RACK_RAIL : RailClass.RAIL;
    case 'transit': return sub === 'subway' ? RailClass.SUBWAY : RailClass.TRAM;
    case 'cable_car': case 'gondola': case 'aerialway_transportation': case 'chair_lift': case 'drag_lift': case 'mixed_lift': case 'zip_line': case 'goods':
      return RailClass.CABLE_CAR;
    default: return -1;
  }
}

/** Convert a decoded MVT into a VectorTile. */
export function buildVectorTile(mvt: MvtTile, z: number, x: number, y: number): VectorTile {
  const extent = [...mvt.layers.values()][0]?.extent ?? 4096;
  const proj = new TileProjector(z, x, y, extent);
  const corners = proj.corners();
  const ox = (corners[0] + corners[2] + corners[4] + corners[6]) / 4;
  const oz = (corners[1] + corners[3] + corners[5] + corners[7]) / 4;
  const bounds = {
    minX: Math.min(corners[0], corners[2], corners[4], corners[6]), maxX: Math.max(corners[0], corners[2], corners[4], corners[6]),
    minZ: Math.min(corners[1], corners[3], corners[5], corners[7]), maxZ: Math.max(corners[1], corners[3], corners[5], corners[7]),
  };

  const water = new PolyBuilder(proj, ox, oz);
  const forest = new PolyBuilder(proj, ox, oz);
  const landcover = new PolyBuilder(proj, ox, oz);
  const landuse = new PolyBuilder(proj, ox, oz);
  const buildings = new PolyBuilder(proj, ox, oz, true);
  const runways = new PolyBuilder(proj, ox, oz);
  const aeroAreas = new PolyBuilder(proj, ox, oz);
  const waterways = new LineBuilder(proj, ox, oz, true);
  const roads = new LineBuilder(proj, ox, oz);
  const rails = new LineBuilder(proj, ox, oz);
  const aeroLines = new LineBuilder(proj, ox, oz);
  const places = new PointBuilder(proj, ox, oz);
  const peaks = new PointBuilder(proj, ox, oz);
  const aerodromes = new PointBuilder(proj, ox, oz);
  const trees = new PointBuilder(proj, ox, oz, false);

  const polys = (f: MvtFeature) => (f.type === GEOM_POLYGON ? classifyRings(decodeGeometry(f)) : []);
  const eachPoint = (f: MvtFeature, cb: (tx: number, ty: number) => void) => {
    if (f.type !== GEOM_POINT) return;
    for (const part of decodeGeometry(f)) for (let i = 0; i < part.length; i += 2) if (part[i] >= 0 && part[i] < extent && part[i + 1] >= 0 && part[i + 1] < extent) cb(part[i], part[i + 1]);
  };
  const eachLine = (f: MvtFeature, cb: (piece: number[]) => void) => {
    if (f.type !== GEOM_LINE) return;
    for (const part of decodeGeometry(f)) clipLineToBox(part, extent, cb);
  };

  for (const [name, layer] of mvt.layers) {
    for (const f of layer.features) {
      const p = f.props;
      switch (name) {
        case 'water': {
          const c = WATER_CLASS[str(p.class)] ?? 0;
          for (const pg of polys(f)) water.add(pg, c);
          break;
        }
        case 'waterway': {
          const c = WATERWAY_CLASS[str(p.class)] ?? 0;
          const w = num(p.width);
          eachLine(f, (pc) => waterways.add(pc, c, 0, w));
          break;
        }
        case 'landcover': {
          const cls = str(p.class), sub = str(p.subclass);
          if (cls === 'wood') { const c = FOREST_SUBCLASS[sub] ?? 1; for (const pg of polys(f)) forest.add(pg, c); }
          else { const c = sub === 'glacier' ? LANDCOVER_CLASS.ice : (LANDCOVER_CLASS[cls] ?? 0); for (const pg of polys(f)) landcover.add(pg, c); }
          break;
        }
        case 'landcover_pt': {
          eachPoint(f, (tx, ty) => trees.add(tx, ty, 1));
          break;
        }
        case 'landuse': case 'park': {
          const c = name === 'park' ? LANDUSE_CLASS.park : (LANDUSE_CLASS[str(p.class)] ?? 0);
          for (const pg of polys(f)) landuse.add(pg, c);
          break;
        }
        case 'building': {
          const c = BUILDING_CLASS[str(p.class)] ?? 0;
          const h = num(p.render_height, 6), mh = num(p.render_min_height);
          for (const pg of polys(f)) if (bboxCentreInside(pg, extent)) buildings.add(pg, c, h, mh);
          break;
        }
        case 'transportation': {
          const cls = str(p.class), sub = str(p.subclass);
          if (cls.startsWith('mask') || sub.startsWith('mask') || cls === 'via_ferrata') break;
          let flags = 0;
          const br = str(p.brunnel);
          if (br === 'tunnel') flags |= LineFlag.TUNNEL; else if (br === 'bridge') flags |= LineFlag.BRIDGE; else if (br === 'ford') flags |= LineFlag.FORD;
          if (sub === 'covered_bridge') flags |= LineFlag.BRIDGE;
          const ow = num(p.oneway);
          if (ow === 1) flags |= LineFlag.ONEWAY; else if (ow === -1) flags |= LineFlag.ONEWAY | LineFlag.REVERSE;
          if (str(p.surface) === 'unpaved') flags |= LineFlag.UNPAVED;
          if (str(p.service) === 'siding') flags |= LineFlag.SIDING;
          const rc = rail(cls, sub);
          if (rc >= 0) eachLine(f, (pc) => rails.add(pc, rc, flags));
          else {
            let c = ROAD_CLASS[cls] ?? RoadClass.OTHER;
            if (sub === 'steps') c = RoadClass.STEPS;
            eachLine(f, (pc) => roads.add(pc, c, flags));
          }
          break;
        }
        case 'aeroway': {
          const c = AEROWAY_CLASS[str(p.class)] ?? 0;
          if (f.type === GEOM_POLYGON) for (const pg of polys(f)) (c === 1 ? runways : aeroAreas).add(pg, c);
          else eachLine(f, (pc) => aeroLines.add(pc, c));
          break;
        }
        case 'aerodrome_label': {
          const c = AERODROME_CLASS[str(p.class)] ?? 0;
          eachPoint(f, (tx, ty) => aerodromes.add(tx, ty, c, str(p.name), num(p.ele)));
          break;
        }
        case 'place': {
          const c = PLACE_CLASS[str(p.class)] ?? 0;
          eachPoint(f, (tx, ty) => places.add(tx, ty, c, str(p.name), num(p.population), num(p.rank)));
          break;
        }
        case 'mountain_peak': {
          const c = PEAK_CLASS[str(p.class)] ?? 0;
          eachPoint(f, (tx, ty) => peaks.add(tx, ty, c, str(p.name), num(p.ele), num(p.rank)));
          break;
        }
      }
    }
  }

  return {
    z, x, y, originX: ox, originZ: oz, bounds, corners,
    water: water.done(), waterways: waterways.done(), forest: forest.done(), landcover: landcover.done(), landuse: landuse.done(),
    roads: roads.done(), rails: rails.done(), buildings: buildings.done(),
    aeroways: { runways: runways.done(), areas: aeroAreas.done(), lines: aeroLines.done(), aerodromes: aerodromes.done() },
    places: places.done(), peaks: peaks.done(), trees: trees.done(),
  };
}

/** Decode raw (already gunzipped) protobuf bytes into a VectorTile. */
export function decodeVectorTile(raw: Uint8Array, z: number, x: number, y: number): VectorTile {
  return buildVectorTile(decodeMvt(raw, { layers: USED_LAYERS }), z, x, y);
}
