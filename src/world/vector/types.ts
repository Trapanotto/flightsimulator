// Output data model of the vector tile service. Everything is typed arrays so tiles can be
// transferred from the worker without copying.
//
// Coordinates: every x/z pair in `coords` is stored RELATIVE TO THE TILE ORIGIN (`tile.originX/originZ`,
// doubles, world metres; = tile centre). World position = origin + coord. Axes follow the engine world:
// x east, z south (north = -z), metres (LV95-based).
//
// Rings/lines are vertex-indexed (not float-indexed): vertex v occupies coords[2v], coords[2v+1].

/** Polygons with holes. Rings do NOT repeat the first vertex at the end. */
export interface PolygonSet {
  coords: Float32Array;
  /** Length ringCount+1. Ring r covers vertices [ringOffsets[r], ringOffsets[r+1]). */
  ringOffsets: Uint32Array;
  /** Length polygonCount+1. Polygon p covers rings [polygonOffsets[p], polygonOffsets[p+1]); the first is the exterior, the rest are holes. */
  polygonOffsets: Uint32Array;
  /** One class code per polygon (see classes.ts). */
  classes: Uint8Array;
  /** Optional per-polygon value (buildings: render_height in m). */
  attrs?: Float32Array;
  /** Optional second per-polygon value (buildings: render_min_height in m). */
  attrs2?: Float32Array;
}
// Winding: exterior rings have POSITIVE shoelace area in (x,z), holes NEGATIVE (as in the MVT spec;
// seen from above with north up this is clockwise for exteriors).

export interface LineSet {
  coords: Float32Array;
  /** Length lineCount+1; line i covers vertices [lineOffsets[i], lineOffsets[i+1]). */
  lineOffsets: Uint32Array;
  classes: Uint8Array;
  /** Bit flags, see LineFlag. */
  flags: Uint8Array;
  /** Optional per-line value (waterways: width in m class). */
  attrs?: Float32Array;
}

export interface PointSet {
  coords: Float32Array;
  /** Per-point names; empty array (length 0) for nameless sets such as trees. */
  names: string[];
  classes: Uint8Array;
  /** places: population; peaks: elevation (m); aerodromes: elevation (m); trees: 0. */
  values: Float32Array;
  /** places: `rank` (lower = more important); otherwise 0. */
  ranks: Uint8Array;
}

export interface AerowaySet {
  runways: PolygonSet;
  /** Taxiways, aprons, helipads and other aeroway polygons (class AerowayClass). */
  areas: PolygonSet;
  lines: LineSet;
  /** Aerodrome labels: names, class AerodromeLabelClass, values = elevation. */
  aerodromes: PointSet;
}

export interface VectorTile {
  z: number;
  x: number;
  y: number;
  /** Tile origin in world metres (doubles). All coords are relative to this point. */
  originX: number;
  originZ: number;
  /** Axis-aligned bounds of the (rotated) tile footprint in world metres. */
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  /** The four tile corners in world metres, [NW, NE, SE, SW] x/z pairs (the footprint is a slightly rotated quad). */
  corners: Float64Array;
  water: PolygonSet;
  waterways: LineSet;
  forest: PolygonSet;
  landcover: PolygonSet;
  landuse: PolygonSet;
  roads: LineSet;
  rails: LineSet;
  buildings: PolygonSet;
  aeroways: AerowaySet;
  places: PointSet;
  peaks: PointSet;
  /** Individual trees/bushes (source layer landcover_pt). */
  trees: PointSet;
}

export const emptyPolygonSet = (): PolygonSet => ({ coords: new Float32Array(0), ringOffsets: new Uint32Array(1), polygonOffsets: new Uint32Array(1), classes: new Uint8Array(0) });
export const emptyLineSet = (): LineSet => ({ coords: new Float32Array(0), lineOffsets: new Uint32Array(1), classes: new Uint8Array(0), flags: new Uint8Array(0) });
export const emptyPointSet = (): PointSet => ({ coords: new Float32Array(0), names: [], classes: new Uint8Array(0), values: new Float32Array(0), ranks: new Uint8Array(0) });

export const polygonCount = (s: PolygonSet) => s.polygonOffsets.length - 1;
export const ringCount = (s: PolygonSet) => s.ringOffsets.length - 1;
export const lineCount = (s: LineSet) => s.lineOffsets.length - 1;
export const pointCount = (s: PointSet) => s.classes.length;

/** All ArrayBuffers of a tile (for postMessage transfer lists). */
export function collectTransferables(t: VectorTile): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>();
  const add = (a?: ArrayBufferView) => { if (a && a.buffer instanceof ArrayBuffer && a.byteLength > 0) out.add(a.buffer); };
  const poly = (s: PolygonSet) => { add(s.coords); add(s.ringOffsets); add(s.polygonOffsets); add(s.classes); add(s.attrs); add(s.attrs2); };
  const line = (s: LineSet) => { add(s.coords); add(s.lineOffsets); add(s.classes); add(s.flags); add(s.attrs); };
  const pt = (s: PointSet) => { add(s.coords); add(s.classes); add(s.values); add(s.ranks); };
  add(t.corners);
  poly(t.water); line(t.waterways); poly(t.forest); poly(t.landcover); poly(t.landuse); line(t.roads); line(t.rails); poly(t.buildings);
  poly(t.aeroways.runways); poly(t.aeroways.areas); line(t.aeroways.lines); pt(t.aeroways.aerodromes);
  pt(t.places); pt(t.peaks); pt(t.trees);
  return [...out];
}
