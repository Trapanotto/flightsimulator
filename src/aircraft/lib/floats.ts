// Seaplane float (pontoon) generator: lofted hull with V-bottom (deadrise), hard chines, a
// transverse step, raised bow and stern, crowned deck; water rudder; strut / spreader-bar helper.
//
// Local frame: bow at z = 0, stern at z = +length (aft), deck at y = 0, keel at y = −depth, centred on x = 0.
// Position it with the builder transform, e.g. b.push().translate(±1.2, gearY, bowZ); floatHull(b, …); b.pop();
import { loft } from './loft';
import { MATERIALS, type MeshBuilder } from './meshBuilder';
import { extrudeOutline, tube } from './primitives';
import type { Profile } from './profiles';
import type { V2, V3 } from './xform';

export interface FloatHullOptions {
  length: number;
  /** Maximum beam (width) at the chines. */
  beam: number;
  /** Depth from deck to keel at the step. */
  depth: number;
  /** Step position as a fraction of length from the bow (default 0.56). */
  stepPosition?: number;
  /** Step height (m, default 0.05 * depth / 0.5). */
  stepHeight?: number;
  /** Bottom deadrise angle (deg, default 22). */
  deadrise?: number;
  /** Bow keel rise as a fraction of depth (default 0.65) and stern keel rise (default 0.6). */
  bowRise?: number;
  sternRise?: number;
  /** Deck crown height (m, default 0.04). */
  deckCrown?: number;
  /** Longitudinal stations (default 28) and points per edge group (default 5). */
  stations?: number;
  edgePoints?: number;
  /** Add a retractable water rudder at the stern (separate part `rudderPart`, hinge returned). */
  waterRudder?: boolean;
  rudderPart?: number;
  name?: string;
}

export interface FloatHullResult {
  /** Keel / chine heights and half beam at a fraction of length (0 bow … 1 stern). */
  keelY(f: number): number;
  chineY(f: number): number;
  halfBeam(f: number): number;
  /** Step z and a good pair of strut attachment points on the deck centreline. */
  stepZ: number;
  strutPoints: { front: V3; rear: V3 };
  /** Water rudder hinge (pivot + axis), when built. */
  rudder?: { pivot: V3; axis: V3 };
}

const smooth = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };

export function floatHull(b: MeshBuilder, o: FloatHullOptions): FloatHullResult {
  const L = o.length, B = o.beam, Dp = o.depth;
  const fs = o.stepPosition ?? 0.56;
  const stepH = o.stepHeight ?? 0.1 * Dp;
  const dr = ((o.deadrise ?? 22) * Math.PI) / 180;
  const bowRise = o.bowRise ?? 0.65, sternRise = o.sternRise ?? 0.6;
  const crown = o.deckCrown ?? 0.04;
  const NS = Math.max(8, o.stations ?? 28);
  const ep = Math.max(2, o.edgePoints ?? 5);

  const halfBeam = (f: number) => {
    const bow = Math.sqrt(Math.max(0, 1 - Math.pow(1 - Math.min(1, f / 0.3), 2)));
    const stern = 1 - 0.62 * smooth((f - 0.62) / 0.38);
    return Math.max(0.02 * B, (B / 2) * Math.min(bow, stern));
  };
  const keelY = (f: number) => {
    if (f < fs) return -Dp * (1 - bowRise * Math.pow(1 - smooth(f / 0.28), 1.5));
    const t = (f - fs) / (1 - fs);
    return -Dp + stepH + (Dp * sternRise - stepH) * t;
  };
  const chineY = (f: number) => Math.min(-0.02 * Dp, keelY(f) + halfBeam(f) * Math.tan(dr) * 0.85);
  const deckY = (f: number) => {
    const bowDrop = 0.12 * Dp * Math.pow(1 - smooth(f / 0.15), 2);
    const sternDrop = 0.08 * Dp * smooth((f - 0.8) / 0.2);
    return -bowDrop - sternDrop;
  };

  // explicit polygon with fixed point counts per edge so chines and keel stay crisp: CCW from top centre
  const section = (f: number): Profile => {
    const w = halfBeam(f), k = keelY(f), c = chineY(f), d = deckY(f);
    const pts: V2[] = [];
    // deck: top centre → left deck edge (crowned)
    for (let i = 0; i < ep; i++) { const t = i / ep; pts.push([-w * 0.96 * t, d + crown * (1 - t * t)]); }
    // deck edge rounding + left side down to the chine (slight flare)
    for (let i = 0; i < ep; i++) { const t = i / ep; pts.push([-w * (0.96 + 0.04 * Math.sin((t * Math.PI) / 2)), d + (c - d) * t]); }
    // left chine → keel
    for (let i = 0; i < ep; i++) { const t = i / ep; pts.push([-w * (1 - t), c + (k - c) * t]); }
    // keel → right chine
    for (let i = 0; i < ep; i++) { const t = i / ep; pts.push([w * t, k + (c - k) * t]); }
    // right side up
    for (let i = 0; i < ep; i++) { const t = i / ep; pts.push([w * (1 - 0.04 * (1 - Math.cos((t * Math.PI) / 2))), c + (d - c) * t]); }
    // right deck back to (exclusive) top centre
    for (let i = 0; i < ep; i++) { const t = i / ep; pts.push([w * 0.96 * (1 - t), d + crown * (1 - (1 - t) * (1 - t))]); }
    return pts;
  };

  const fsList: number[] = [];
  for (let i = 0; i <= NS; i++) fsList.push(0.02 + 0.97 * (i / NS));
  const eps = 0.0025;
  const fl = fsList.filter((f) => Math.abs(f - fs) > 0.02);
  fl.push(fs - eps, fs + eps);
  fl.sort((a, c) => a - c);
  const stations = fl.map((f) => ({ z: f * L, profile: section(f) }));
  loft(b, stations, { tension: 1, segments: 1, start: { type: 'point', length: 0.02 * L, segments: 3, power: 1.4 }, end: { type: 'flat' }, name: o.name ?? 'float.hull', smoothAngle: 28 });

  const res: FloatHullResult = {
    keelY, chineY, halfBeam, stepZ: fs * L,
    strutPoints: { front: [0, deckY(0.3), 0.3 * L], rear: [0, deckY(fs), fs * L] },
  };

  if (o.waterRudder) {
    const part0 = b.partIndex;
    if (o.rudderPart !== undefined) b.setPart(o.rudderPart);
    const zt = 0.995 * L, yt = keelY(0.99);
    b.push().setMaterial(MATERIALS.greyPaint(0.3)).translate(0, yt, zt).rotateY(Math.PI / 2);
    // blade outline in local (x = aft, y = up) — extruded thin along local z (which maps to model X)
    extrudeOutline(b, [[0.0, 0.06], [0.05, 0.08], [0.22, -0.02], [0.2, -0.24], [0.06, -0.26], [0.0, -0.05]].map(([x, y]) => [-x, y] as V2), 0.012, { bevel: 0.003, name: 'float.rudder' });
    b.pop();
    b.setPart(part0);
    res.rudder = { pivot: [0, yt, zt], axis: [0, 1, 0] };
  }
  return res;
}

/**
 * Streamlined struts / spreader bars between point pairs (elliptic section, chord along the flow −Z).
 * Use for float struts, wire bracing (small chord) and spreader bars between floats.
 */
export function floatStruts(b: MeshBuilder, pairs: [V3, V3][], chord = 0.08, thickness = 0.03) {
  const sec: V2[] = [];
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; sec.push([Math.cos(a) * thickness / 2, Math.sin(a) * chord / 2]); }
  for (const [p, q] of pairs) {
    const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    // keep the long axis of the section along the flow (z): pick a reference normal not parallel to the strut
    const normal: V3 = Math.abs(d[0] / l) > 0.7 ? [0, 1, 0] : [1, 0, 0];
    tube(b, [p, q], 1, { section: sec, normal, name: 'float.strut' });
  }
}
