// Scale silhouettes of the aircraft: plan view (nose up) and side view (nose left) as closed SVG paths.
// Every outline is constructed from coordinates in METRES (x = distance aft of the nose, y = lateral offset from the
// centreline or, in the side view, height above the ground) and only then scaled to pixels. Plan view and side view of
// a type share one scale; each type is fitted to the card, the fleet comparison is the caption (dimsText) and the
// scale bar. Pure, DOM-free.
import type { AircraftId } from '../sim/types';

/** Vertex [x, y, cornerRadius] in metres. The corner radius rounds the vertex with a quadratic curve. */
export type Vtx = readonly [number, number, number?];
type Poly = readonly Vtx[];

/** Real overall dimensions (m) the outlines are constructed to: wingspan and overall length. */
export const SILHOUETTE_DIMS: Record<AircraftId, { span: number; length: number }> = {
  pc21: { span: 9.1, length: 11.2 },
  c172: { span: 11.0, length: 8.3 },
  c172f: { span: 11.0, length: 8.3 },
  fa18: { span: 12.3, length: 17.1 },
  a320: { span: 35.8, length: 37.6 },
};

// --------------------------------------------------------------------------- construction helpers (metres)
/** Full outline from the right half (nose to tail, all y > 0): mirrored about the centreline, so it is symmetric by construction. */
function sym(half: Poly): Vtx[] {
  return [...half, ...[...half].reverse().map(([x, y, r]) => [x, -y, r] as Vtx)];
}
/** Mirror image of a polygon about the centreline (for paired parts: fins, floats, nacelles). */
const mirror = (p: Poly): Vtx[] => p.map(([x, y, r]) => [x, -y, r] as Vtx);
/** Polygon moved by (dx, dy). */
const shift = (p: Poly, dx: number, dy: number): Vtx[] => p.map(([x, y, r]) => [x + dx, y + dy, r] as Vtx);
/** Circle as a fully rounded octagon; the curve touches the radius r exactly at the eight edge midpoints. */
function circle(cx: number, cy: number, r: number): Vtx[] {
  const R = r / Math.cos(Math.PI / 8), out: Vtx[] = [];
  for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + (i * Math.PI) / 4; out.push([cx + R * Math.cos(a), cy + R * Math.sin(a), Infinity]); }
  return out;
}
/** Aerofoil section seen from the side: chord from x0 to x1 at height y, greatest thickness t at 30 % chord. */
function section(x0: number, x1: number, y: number, t: number): Vtx[] {
  const xm = x0 + (x1 - x0) * 0.3;
  return [[x0, y, t * 0.3], [xm, y + t / 2, t * 2], [x1, y, 0], [xm, y - t / 2, t * 2]];
}
/** Straight member (strut, gear leg) of width w from (x0, y0) to (x1, y1). */
function bar(x0: number, y0: number, x1: number, y1: number, w: number): Vtx[] {
  const l = Math.hypot(x1 - x0, y1 - y0) || 1, nx = (-(y1 - y0) / l) * (w / 2), ny = ((x1 - x0) / l) * (w / 2);
  return [[x0 + nx, y0 + ny], [x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x0 - nx, y0 - ny]];
}
/** Propeller disc seen edge-on (plan and side view): a thin, rounded blade line of the full diameter. */
function propDisc(x: number, centre: number, diameter: number): Vtx[] {
  const t = 0.07, a = centre - diameter / 2, b = centre + diameter / 2;
  return [[x - t, a, t], [x + t, a, t], [x + t, b, t], [x - t, b, t]];
}

interface Model { top: Vtx[][]; side: Vtx[][] }

// --------------------------------------------------------------------------- Pilatus PC-21
// Low-wing tandem turboprop trainer. Span 9.1 m, length 11.2 m, height 3.75 m, propeller 2.39 m.
function pc21(): Model {
  const outline = sym([
    [0, 0.07, 0.05], [0.5, 0.3, 0.2], [1.6, 0.45, 0.4],           // spinner, long cowling
    [3.75, 0.5, 0.1],                                              // wing root, leading edge
    [4.72, 4.38, 0.25], [4.98, 4.55, 0.12],                        // tapered leading edge, tip
    [6.0, 4.55, 0.1], [5.86, 4.36, 0.05],                          // winglet reaching aft of the trailing edge
    [6.05, 0.5, 0.15],                                             // wing root, trailing edge
    [8.0, 0.3, 0.5], [9.45, 0.17, 0.1],                            // rear fuselage
    [9.95, 1.8, 0.2], [10.58, 1.8, 0.2], [10.66, 0.13, 0.08],      // tailplane
    [11.2, 0.05, 0.03],                                            // rudder trailing edge
  ]);
  const canopy = sym([[2.55, 0.08, 0.05], [3.0, 0.32, 0.25], [4.7, 0.36, 0.3], [5.45, 0.12, 0.1]]);
  const fuselage: Vtx[] = [
    [0, 1.38, 0.05], [0, 1.52, 0.05], [0.6, 1.82, 0.3], [2.5, 1.98, 0.2], [5.7, 2.05, 0.2], [8.6, 1.82, 0.5], [8.95, 1.86, 0.1],
    [10.3, 3.75, 0.2], [11.0, 3.75, 0.15], [11.2, 1.95, 0.1], [11.2, 1.5, 0.1],          // fin and rudder
    [10.4, 1.32, 0.3], [8.0, 1.08, 0.8], [6.0, 0.88, 0.5], [3.0, 0.86, 0.5], [0.9, 1.0, 0.4], [0.3, 1.16, 0.2],
  ];
  return {
    top: [outline, canopy, propDisc(0.45, 0, 2.39)],
    side: [
      fuselage,
      [[2.5, 1.99], [3.25, 2.5, 0.3], [4.05, 2.56, 0.1], [4.05, 2.02]],                  // front canopy (tandem)
      [[4.15, 2.02], [4.15, 2.56, 0.1], [4.95, 2.5, 0.3], [5.7, 2.05]],                  // rear canopy
      section(3.75, 6.05, 1.0, 0.2), section(9.45, 10.66, 1.78, 0.1),
      bar(1.9, 0.95, 1.9, 0.22, 0.08), circle(1.9, 0.2, 0.2),
      bar(4.9, 0.9, 4.9, 0.25, 0.1), circle(4.9, 0.24, 0.24),
      propDisc(0.45, 1.45, 2.39),
    ],
  };
}

// --------------------------------------------------------------------------- Cessna 172 (wheels / amphibious floats)
// Strut-braced high wing. Span 11.0 m, length 8.3 m, height 2.72 m, propeller 1.9 m, fixed tricycle gear.
function c172(floats: boolean): Model {
  const outline = sym([
    [0, 0.06, 0.05], [0.3, 0.26, 0.15], [0.6, 0.5, 0.2],           // spinner, cowling
    [1.75, 0.55, 0.05], [1.75, 2.6, 0.3],                          // straight inner leading edge
    [1.98, 5.5, 0.3], [3.18, 5.5, 0.3],                            // slightly tapered outer panel, rounded tip
    [3.32, 2.6, 0.3], [3.38, 0.52, 0.1],                           // trailing edge
    [5.2, 0.3, 0.6], [6.55, 0.14, 0.08],                           // tail cone
    [6.85, 1.72, 0.2], [7.85, 1.72, 0.2], [7.95, 0.1, 0.06],       // tailplane
    [8.3, 0.04, 0.02],
  ]);
  const dz = floats ? 0.78 : 0; // the floatplane sits higher
  const fuselage: Vtx[] = [
    [0, 1.18, 0.05], [0, 1.32, 0.05], [0.45, 1.62, 0.25], [1.4, 1.68, 0.1], [1.95, 2.24, 0.1], [3.4, 2.26, 0.15], [4.1, 1.85, 0.3],
    [6.6, 1.62, 0.3], [6.75, 1.66, 0.08], [7.75, 2.72, 0.2], [8.22, 2.72, 0.12], [8.3, 1.6, 0.1], [8.3, 1.36, 0.08], // fin and rudder
    [6.5, 1.26, 0.5], [4.2, 0.88, 0.6], [3.2, 0.64, 0.4], [1.3, 0.66, 0.4], [0.5, 0.86, 0.3], [0.15, 1.02, 0.15],
  ];
  const parts: Vtx[][] = [
    fuselage,
    [[1.55, 1.72, 0.06], [2.0, 2.16, 0.06], [3.3, 2.18, 0.06], [3.9, 1.86, 0.06], [3.0, 1.72, 0.06]], // cabin windows
    section(1.72, 3.42, 2.33, 0.2),          // wing on top of the cabin
    bar(2.5, 2.24, 2.05, 0.82, 0.07),        // wing strut
    section(6.55, 7.95, 1.6, 0.09),
    propDisc(0.28, 1.25, 1.9),
  ];
  const airframe = parts.map((p) => shift(p, 0, dz));
  if (!floats) {
    return {
      top: [outline, propDisc(0.28, 0, 1.9)],
      side: [...airframe, bar(0.85, 0.8, 0.8, 0.2, 0.07), circle(0.8, 0.17, 0.17), bar(2.45, 0.72, 2.6, 0.22, 0.09), circle(2.6, 0.2, 0.2)],
    };
  }
  const floatTop = sym([[0.1, 0.07, 0.05], [0.6, 0.3, 0.25], [1.8, 0.37, 0.3], [4.3, 0.34, 0.4], [6.2, 0.1, 0.08]]);
  const floatSide: Vtx[] = [
    [0.1, 0.5, 0.1], [0.7, 0.68, 0.3], [5.6, 0.64, 0.3], [6.3, 0.56, 0.05], [6.3, 0.42, 0.05],   // bow, deck, stern
    [3.34, 0.13], [3.3, 0],                                                                        // afterbody keel up to the step
    [1.5, 0, 0.6], [0.6, 0.2, 0.4],                                                                // forebody keel
  ];
  return {
    top: [outline, propDisc(0.28, 0, 1.9), shift(floatTop, 0, 1.2), shift(floatTop, 0, -1.2)],
    side: [
      ...airframe, floatSide,
      bar(1.6, 0.66, 1.4, 1.46, 0.07), bar(3.7, 0.65, 3.3, 1.44, 0.07), bar(1.75, 0.66, 3.1, 1.44, 0.05), // float struts and brace
      [[6.3, 0.52, 0.03], [6.6, 0.52, 0.03], [6.55, 0.2, 0.03], [6.36, 0.34, 0.03]],                      // water rudder
    ],
  };
}

// --------------------------------------------------------------------------- F/A-18C Hornet
// Span 12.3 m (with wingtip launch rails), length 17.1 m, height 4.66 m.
function fa18(): Model {
  const outline = sym([
    [0, 0.05, 0.03], [1.5, 0.36, 0.5], [3.2, 0.56, 0.5], [4.3, 0.62, 0.3],     // pointed radome, forward fuselage
    [5.6, 0.95, 0.8], [7.2, 1.4, 0.8], [8.3, 1.8, 0.15],                        // leading-edge extension (LEX)
    [10.3, 5.78, 0.1],                                                          // swept leading edge
    [9.9, 5.95, 0.05], [9.9, 6.15, 0.08], [12.8, 6.15, 0.08], [12.8, 5.95, 0.05], // wingtip rail with missile
    [12.1, 5.78, 0.05], [12.4, 1.3, 0.1],                                       // trailing edge
    [13.5, 1.22, 0.1], [15.95, 3.3, 0.15], [17.1, 3.3, 0.12], [16.3, 1.02, 0.08], // large stabilator
    [16.75, 0.95, 0.12], [16.75, 0.2, 0.12], [16.25, 0.08, 0.03],               // engine nozzle
  ]);
  const fin: Vtx[] = [[11.9, 0.95, 0.08], [13.75, 1.9, 0.08], [14.75, 1.9, 0.08], [14.5, 0.95, 0.08]]; // canted outwards
  const canopy = sym([[3.1, 0.06, 0.05], [3.6, 0.36, 0.3], [5.0, 0.4, 0.3], [5.9, 0.12, 0.1]]);
  const fuselage: Vtx[] = [
    [0, 1.72, 0.03], [0, 1.8, 0.03], [1.6, 2.12, 0.5], [3.1, 2.38, 0.2], [6.4, 2.62, 0.3], [11.5, 2.55, 1], [15.6, 2.32, 0.5],
    [16.75, 2.25, 0.1], [16.75, 1.5, 0.1],                                                      // nozzle
    [15.0, 1.36, 0.5], [11.0, 1.15, 1], [7.4, 1.12, 0.4], [6.9, 1.3, 0.2], [5.0, 1.32, 0.5], [2.0, 1.46, 0.8],
  ];
  return {
    top: [outline, fin, mirror(fin), canopy],
    side: [
      fuselage,
      [[3.1, 2.39], [4.2, 3.05, 0.4], [5.5, 2.98, 0.4], [6.4, 2.63]],                           // canopy
      [[11.7, 2.55, 0.05], [14.0, 4.66, 0.15], [14.95, 4.66, 0.12], [14.65, 2.4, 0.05]],        // fin
      section(4.3, 8.3, 2.15, 0.08), section(8.3, 12.4, 2.0, 0.16), section(13.5, 17.1, 1.85, 0.12),
      bar(5.5, 1.3, 5.5, 0.3, 0.1), circle(5.5, 0.28, 0.28),
      bar(10.8, 1.15, 10.9, 0.4, 0.14), circle(10.9, 0.38, 0.38),
    ],
  };
}

// --------------------------------------------------------------------------- Airbus A320
// Span 35.8 m (with sharklets), length 37.6 m, height 11.76 m, fuselage 3.95 m wide, leading-edge sweep 27.5°
// (25° at the quarter chord).
function a320(): Model {
  const LE0: [number, number] = [12.6, 1.975], LE1: [number, number] = [20.42, 17.0];
  /** x of the wing leading edge at the lateral position y. */
  const le = (y: number) => LE0[0] + ((y - LE0[1]) * (LE1[0] - LE0[0])) / (LE1[1] - LE0[1]);
  const outline = sym([
    [0, 0.5, 0.5], [1.3, 1.5, 1.2], [3.4, 1.92, 1.5], [5.5, 1.975, 1],          // round nose, constant section
    [LE0[0], LE0[1], 0.3], [LE1[0], LE1[1], 0.3],                               // swept leading edge
    [21.7, 17.9, 0.15], [22.7, 17.9, 0.15], [21.95, 17.0, 0.2],                 // sharklet
    [18.7, 6.4, 1], [18.7, 1.975, 0.4],                                         // trailing edge with the inboard kink
    [26.5, 1.975, 2], [31.0, 1.28, 0.3],                                        // tail cone
    [34.26, 6.22, 0.4], [35.6, 6.22, 0.4], [34.7, 0.7, 0.3],                    // swept tailplane
    [37.6, 0.22, 0.15],
  ]);
  // nacelle under the wing: only the part ahead of the leading edge is visible from above
  const nacelle: Vtx[] = [[11.6, 4.95, 0.4], [11.6, 6.55, 0.4], [12.7, 6.85, 0.5], [le(6.85), 6.85], [le(4.65), 4.65], [12.7, 4.65, 0.5]];
  const fuselage: Vtx[] = [
    [0, 3.1, 0.4], [0, 3.7, 0.4], [1.6, 4.95, 0.8], [4.2, 5.78, 1.5], [6.5, 5.9, 1], [27.5, 5.9, 1], [28.3, 5.95, 0.3],
    [34.7, 11.76, 0.4], [36.4, 11.76, 0.3], [35.7, 5.7, 0.3],                                    // swept fin
    [37.6, 4.95, 0.15], [37.6, 4.5, 0.15], [33.0, 3.35, 2], [27.0, 1.95, 2.5], [6.0, 1.76, 1.5], [2.6, 2.1, 1.2], [0.6, 2.7, 0.5],
  ];
  return {
    top: [outline, nacelle, mirror(nacelle)],
    side: [
      fuselage,
      [[12.6, 2.5, 0.1], [20.45, 3.85, 0.1], [22.1, 6.1, 0.1], [22.7, 6.1, 0.1], [21.95, 3.75, 0.1], [18.7, 2.2, 0.2], [13.5, 2.05, 0.3]], // wing with sharklet
      [[11.6, 0.85, 0.3], [11.6, 2.65, 0.3], [14.4, 2.8, 0.4], [16.3, 2.3, 0.2], [16.3, 1.5, 0.2], [14.4, 0.75, 0.4]],                     // engine nacelle
      [[31.0, 5.75, 0.1], [34.26, 6.35, 0.1], [35.6, 6.35, 0.1], [34.7, 5.6, 0.1]],                                                         // tailplane
      bar(5.1, 1.8, 5.1, 0.4, 0.15), circle(5.1, 0.38, 0.38),
      bar(17.7, 2.0, 17.7, 0.58, 0.22), circle(17.7, 0.57, 0.57),
    ],
  };
}

const MODELS: Record<AircraftId, () => Model> = { pc21, c172: () => c172(false), c172f: () => c172(true), fa18, a320 };

// --------------------------------------------------------------------------- metres -> SVG
const num = (n: number) => String(Math.round(n * 100) / 100);

/** Closed SVG path (M/L/Q … Z) through a polygon in pixel coordinates; r is the corner radius in pixels. */
export function roundedPath(pts: readonly (readonly [number, number, number])[]): string {
  const n = pts.length;
  let d = '';
  for (let i = 0; i < n; i++) {
    const [x, y, r0] = pts[i], [ax, ay] = pts[(i + n - 1) % n], [bx, by] = pts[(i + 1) % n];
    const la = Math.hypot(ax - x, ay - y), lb = Math.hypot(bx - x, by - y);
    const r = Math.min(r0, la / 2, lb / 2);
    const cmd = i ? 'L' : 'M';
    if (r > 1e-3) {
      d += `${cmd}${num(x + ((ax - x) / la) * r)} ${num(y + ((ay - y) / la) * r)}Q${num(x)} ${num(y)} ${num(x + ((bx - x) / lb) * r)} ${num(y + ((by - y) / lb) * r)}`;
    } else {
      d += `${cmd}${num(x)} ${num(y)}`;
    }
  }
  return `${d}Z`;
}

/** Bounding box of path data that uses absolute M/L/Q commands (control points included). */
export function pathBounds(paths: string | readonly string[]): { minX: number; minY: number; maxX: number; maxY: number } {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const d of typeof paths === 'string' ? [paths] : paths) {
    const nums = d.match(/-?\d+(?:\.\d+)?/g) ?? [];
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const x = +nums[i], y = +nums[i + 1];
      b.minX = Math.min(b.minX, x); b.maxX = Math.max(b.maxX, x);
      b.minY = Math.min(b.minY, y); b.maxY = Math.max(b.maxY, y);
    }
  }
  return b;
}

/** Drawing size (SVG user units, 1 unit = 1 px at 100 %): plan view left, side view and scale bar right. */
export const SIL_W = 240;
export const SIL_H = 96;
/** Target length of the fuselage in the drawing (plan-view height = side-view width), gap between the two views. */
const TARGET = 92, GAP = 12, MARGIN = 2;
const SIDE_BASE = 68, BAR_Y = 84;

export interface Silhouette {
  /** Constructed dimensions in metres. */
  span: number; length: number;
  /** Closed paths of the plan view (nose up) and of the side view (nose left). Both use the same scale. */
  top: string[]; side: string[];
  /** px per metre of this drawing (each type is fitted on its own; the fleet comparison is the text `dims`). */
  scale: number;
  /** Scale bar under the side view: closed path, its length in metres, label ("5 m") and the label anchor. */
  bar: string; barMetres: number; barLabel: string; barLabelX: number; barLabelY: number;
  /** Caption for the fleet comparison: "Spannweite 9,1 m · Länge 11,2 m". */
  dims: string;
}

const m1 = (n: number) => n.toFixed(1).replace('.', ',');
/** Caption with the real dimensions (the one source for cards, details and drawings: SILHOUETTE_DIMS). */
export function dimsText(id: AircraftId): string {
  const d = SILHOUETTE_DIMS[id];
  return `Spannweite ${m1(d.span)} m · Länge ${m1(d.length)} m`;
}

const cache = new Map<AircraftId, Silhouette>();

export function silhouette(id: AircraftId): Silhouette {
  const hit = cache.get(id);
  if (hit) return hit;
  const m = MODELS[id](), dims = SILHOUETTE_DIMS[id];
  // one scale for both views of a type: the fuselage is TARGET units long unless plan view + side view get too wide
  const S = Math.min(TARGET / dims.length, (SIL_W - 2 * MARGIN - GAP) / (dims.span + dims.length));
  const total = (dims.span + dims.length) * S + GAP, left = (SIL_W - total) / 2;
  const cx = left + (dims.span * S) / 2, y0 = (SIL_H - dims.length * S) / 2;
  const top = m.top.map((p) => roundedPath(p.map(([x, y, r]) => [cx + y * S, y0 + x * S, (r ?? 0) * S] as const)));
  let minX = Infinity, minZ = Infinity;
  for (const p of m.side) for (const [x, z] of p) { minX = Math.min(minX, x); minZ = Math.min(minZ, z); }
  const x0 = left + dims.span * S + GAP;
  const side = m.side.map((p) => roundedPath(p.map(([x, z, r]) => [x0 + (x - minX) * S, SIDE_BASE - (z - minZ) * S, (r ?? 0) * S] as const)));
  // scale bar: the longest round length that stays compact
  const barMetres = [20, 10, 5, 2, 1].find((v) => v * S <= 56) ?? 1;
  const bw = barMetres * S;
  const bar = roundedPath([[x0, BAR_Y - 3, 0], [x0 + 1, BAR_Y - 3, 0], [x0 + 1, BAR_Y - 0.5, 0], [x0 + bw - 1, BAR_Y - 0.5, 0], [x0 + bw - 1, BAR_Y - 3, 0], [x0 + bw, BAR_Y - 3, 0],
    [x0 + bw, BAR_Y + 3, 0], [x0 + bw - 1, BAR_Y + 3, 0], [x0 + bw - 1, BAR_Y + 0.5, 0], [x0 + 1, BAR_Y + 0.5, 0], [x0 + 1, BAR_Y + 3, 0], [x0, BAR_Y + 3, 0]]);
  const out: Silhouette = {
    span: dims.span, length: dims.length, top, side, scale: S,
    bar, barMetres, barLabel: `${barMetres} m`, barLabelX: Math.round((x0 + bw + 5) * 100) / 100, barLabelY: BAR_Y + 3,
    dims: dimsText(id),
  };
  cache.set(id, out);
  return out;
}
