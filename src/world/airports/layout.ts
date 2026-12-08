// Airport "kit" layout: aprons, taxiways, terminals, piers with jet bridges, towers, hangars, tank farms, parked aircraft,
// service vehicles, signs and floodlight masts. Pure data (world x/z + sizes); the GPU geometry is built in buildGeo.ts.
//
// airports.json has no stand / apron data (OurAirports gives runways only), so the layout is derived from the runway
// geometry: LSZH / LSGG / LSZB / LSGS / LSZS / LSZA have hand-curated plans (positions in runway-aligned frames,
// approximating the real terminal sides), all other airports get a generic plan next to their main hard runway.
import { findRunway, mainRunway, type Airport, type Runway } from './data';
import {
  RunwayFrame, dirOfHeading, headingOf, hashStr, obbOverlap, resamplePath, rnd, smoothPath,
  type OBB, type P2,
} from './geom';

export type StructType = 'terminal' | 'hangar' | 'concrete' | 'bridge' | 'tank' | 'vehicle' | 'cab' | 'office' | 'sign' | 'mast';
export const STRUCT_TYPE_ID: Record<StructType, number> = { terminal: 0, hangar: 1, concrete: 2, bridge: 3, tank: 4, vehicle: 5, cab: 6, office: 7, sign: 8, mast: 9 };
export type Template = 'box' | 'prism' | 'cyl';
type C3 = [number, number, number];

export interface Struct {
  type: StructType; tpl: Template;
  x: number; z: number;
  /** height of the base above the local ground (m) */
  y: number;
  heading: number;
  /** size across (local x), height, along (local z); the front face is -z */
  sx: number; sy: number; sz: number;
  col: C3; seed: number;
}
export interface Plane { x: number; z: number; heading: number; length: number; kind: 'airliner' | 'light'; col: C3; seed: number }
export interface TaxiPath { name: string; pts: P2[]; width: number; shoulder: number; edge: boolean; lighted: boolean; radius: number }
export interface ApronRect { cx: number; cz: number; heading: number; len: number; wid: number; concrete: boolean }
/** Aircraft stand: `x/z` = nose wheel stop point, `heading` = heading of a parked aircraft. */
export interface Stand { x: number; z: number; heading: number; len: number }
export interface HoldPoint {
  x: number; z: number;
  /** unit direction on the taxiway pointing towards the runway */
  dx: number; dz: number;
  width: number; runway: number; nums: [number, number];
}
export interface AirportLayout {
  icao: string;
  curated: boolean;
  taxiways: TaxiPath[];
  aprons: ApronRect[];
  structs: Struct[];
  planes: Plane[];
  stands: Stand[];
  holds: HoldPoint[];
  masts: P2[];
  /** footprints used by tests / placement conflict checks */
  obstacles: OBB[];
}

// ---------------------------------------------------------------- glyph text for the sign shader
const GLYPH_CODES: Record<string, number> = { '0': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, L: 10, C: 11, R: 12, A: 13, E: 14, F: 15, H: 16, P: 17, U: 18, Y: 19, J: 20, ' ': 31 };
/** Packs up to 4 glyphs (5 bit each) into a float-safe integer; `dash` (bit 20) draws a hyphen between glyph 2 and 3. */
export function encodeGlyphs(text: string, dash = false): number {
  let v = 0;
  for (let i = 0; i < 4; i++) {
    const ch = i < text.length ? text[i].toUpperCase() : ' ';
    v += (GLYPH_CODES[ch] ?? 31) * 32 ** i;
  }
  return v + (dash ? 1 << 20 : 0);
}
/** Runway number (1..36) from an ident like "10L". */
export function identNumber(id: string): number {
  const n = parseInt(id, 10);
  return Number.isFinite(n) ? n : 0;
}

// ---------------------------------------------------------------- builder
const WHITE_TAIL: C3 = [0.62, 0.62, 0.6];
const TAILS: C3[] = [
  [0.55, 0.015, 0.015],   // red / white
  [0.02, 0.05, 0.22],     // dark blue
  [0.72, 0.28, 0.02],     // orange
  [0.62, 0.62, 0.6],      // white
  [0.02, 0.2, 0.3],       // teal
  [0.45, 0.01, 0.1],      // crimson
  [0.08, 0.08, 0.09],     // charcoal
  [0.03, 0.22, 0.08],     // green
];
const VEH_COLS: C3[] = [[0.62, 0.35, 0.02], [0.55, 0.55, 0.52], [0.55, 0.06, 0.04], [0.5, 0.45, 0.05], [0.04, 0.12, 0.3]];

class Builder {
  taxiways: TaxiPath[] = [];
  aprons: ApronRect[] = [];
  structs: Struct[] = [];
  planes: Plane[] = [];
  stands: Stand[] = [];
  masts: P2[] = [];
  obstacles: OBB[] = [];
  private n = 0;
  constructor(readonly icao: string) {}
  private seed() { return hashStr(this.icao) + this.n++ * 7919; }

  struct(type: StructType, tpl: Template, x: number, z: number, heading: number, sx: number, sy: number, sz: number, col: C3, y = 0, obstacle = true) {
    this.structs.push({ type, tpl, x, z, y, heading, sx, sy, sz, col, seed: rnd(this.seed()) });
    if (obstacle && y === 0 && type !== 'sign' && type !== 'vehicle' && type !== 'cab' && type !== 'mast') this.obstacles.push({ cx: x, cz: z, heading, len: sz, wid: sx });
  }
  box(type: StructType, x: number, z: number, heading: number, sx: number, sy: number, sz: number, col: C3, y = 0, obstacle = true) {
    this.struct(type, 'box', x, z, heading, sx, sy, sz, col, y, obstacle);
  }
  apron(fr: RunwayFrame, s0: number, s1: number, l0: number, l1: number, concrete: boolean) {
    const c = fr.at((s0 + s1) / 2, (l0 + l1) / 2);
    this.aprons.push({ cx: c[0], cz: c[1], heading: fr.heading, len: Math.abs(s1 - s0), wid: Math.abs(l1 - l0), concrete });
  }
  taxi(fr: RunwayFrame, name: string, pts: [number, number][], width: number, opts: { shoulder?: number; edge?: boolean; lighted?: boolean; radius?: number } = {}) {
    this.taxiways.push({ name, pts: pts.map(([s, l]) => fr.at(s, l)), width, shoulder: opts.shoulder ?? 0, edge: opts.edge ?? false, lighted: opts.lighted ?? true, radius: opts.radius ?? Math.max(30, width * 2.2) });
  }
  plane(x: number, z: number, heading: number, length: number, kind: 'airliner' | 'light', col?: C3) {
    const sd = this.seed();
    this.planes.push({ x, z, heading, length, kind, col: col ?? TAILS[Math.floor(rnd(sd) * TAILS.length)], seed: rnd(sd + 1) });
  }
  mast(x: number, z: number) {
    this.masts.push([x, z]);
    this.box('mast', x, z, 0, 0.6, 24, 0.6, [0.35, 0.36, 0.37], 0, false);
    this.box('mast', x, z, 0, 2.6, 0.7, 1.4, [0.1, 0.1, 0.1], 24, false);
  }

  /** Control tower: shaft + glass cab + roof + antenna. */
  tower(x: number, z: number, heading: number, shaftH: number) {
    const sd = this.seed();
    this.box('concrete', x, z, heading, 6.5, shaftH, 6.5, [0.5, 0.5, 0.48], 0);
    this.box('cab', x, z, heading, 11, 4.4, 11, [0.4, 0.4, 0.4], shaftH, false);
    this.box('concrete', x, z, heading, 12, 0.7, 12, [0.45, 0.45, 0.45], shaftH + 4.4, false);
    this.box('mast', x, z, heading, 0.35, 9, 0.35, [0.5, 0.5, 0.5], shaftH + 5.1, false);
    this.box('concrete', x, z, heading, 9, 1.4, 9, [0.5, 0.5, 0.48], shaftH - 1.4, false);
    void sd;
  }

  hangar(x: number, z: number, faceHeading: number, width: number, depth: number, height: number, col?: C3) {
    this.struct('hangar', 'prism', x, z, faceHeading, width, height, depth, col ?? [0.5, 0.52, 0.55], 0);
  }

  tanks(x: number, z: number, heading: number, count: number, cols: number, dia: number, h: number) {
    const [fx, fz] = dirOfHeading(heading);
    const rx = -fz, rz = fx;
    for (let i = 0; i < count; i++) {
      const cx = i % cols, cy = Math.floor(i / cols);
      const px = x + rx * cx * (dia + 6) + fx * cy * (dia + 6);
      const pz = z + rz * cx * (dia + 6) + fz * cy * (dia + 6);
      this.struct('tank', 'cyl', px, pz, 0, dia, h, dia, [0.55, 0.56, 0.55], 0);
    }
    // low concrete bund around the farm
    const rows = Math.ceil(count / cols);
    const cw = cols * (dia + 6) + 4, cd = rows * (dia + 6) + 4;
    const mx = x + rx * ((cols - 1) * (dia + 6)) / 2 + fx * ((rows - 1) * (dia + 6)) / 2;
    const mz = z + rz * ((cols - 1) * (dia + 6)) / 2 + fz * ((rows - 1) * (dia + 6)) / 2;
    this.obstacles.push({ cx: mx, cz: mz, heading, len: cd, wid: cw });
    this.box('concrete', mx, mz, heading, cw, 0.5, cd, [0.4, 0.4, 0.38], 0, false);
  }

  vehicle(kind: 'tug' | 'bus' | 'fuel' | 'gpu' | 'cart' | 'van', x: number, z: number, heading: number, seed: number) {
    const c = VEH_COLS[Math.floor(rnd(seed) * VEH_COLS.length)];
    const [fx, fz] = dirOfHeading(heading);
    switch (kind) {
      case 'tug':
        this.box('vehicle', x, z, heading, 1.5, 1.2, 2.8, c, 0.25, false);
        this.box('cab', x - fx * 0.3, z - fz * 0.3, heading, 1.4, 1.0, 1.4, c, 1.45, false);
        break;
      case 'cart':
        this.box('vehicle', x, z, heading, 1.9, 0.35, 3.4, [0.3, 0.3, 0.3], 0.35, false);
        this.box('vehicle', x, z, heading, 1.7, 1.1, 3.0, [0.55, 0.55, 0.5], 0.7, false);
        break;
      case 'bus':
        this.box('vehicle', x, z, heading, 2.6, 1.5, 11.5, [0.55, 0.5, 0.06], 0.4, false);
        this.box('cab', x, z, heading, 2.55, 1.2, 11.2, [0.6, 0.6, 0.58], 1.9, false);
        break;
      case 'fuel':
        this.box('vehicle', x, z, heading, 2.5, 2.4, 8.5, [0.6, 0.6, 0.58], 0.6, false);
        this.box('cab', x + fx * 3.6, z + fz * 3.6, heading, 2.4, 1.6, 2.2, [0.55, 0.05, 0.04], 1.0, false);
        break;
      case 'gpu':
        this.box('vehicle', x, z, heading, 1.2, 1.1, 2.0, [0.5, 0.45, 0.04], 0.3, false);
        break;
      default:
        this.box('vehicle', x, z, heading, 1.8, 1.7, 4.4, [0.55, 0.55, 0.55], 0.3, false);
        this.box('cab', x, z, heading, 1.7, 0.7, 2.4, [0.5, 0.5, 0.5], 1.9, false);
    }
  }

  /**
   * Terminal pier (dock) with nose-in stands on both sides, jet bridges, parked airliners and service vehicles.
   * a/b = pier axis end points in frame coordinates (s, l).
   */
  pier(fr: RunwayFrame, a: [number, number], b: [number, number], width: number, height: number, opts: { spacing?: number; occupancy?: number; planeLen?: number; sides?: (-1 | 1)[]; glass?: boolean } = {}) {
    const pa = fr.at(a[0], a[1]), pb = fr.at(b[0], b[1]);
    const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
    const dx = (pb[0] - pa[0]) / len, dz = (pb[1] - pa[1]) / len;
    const axisH = headingOf(dx, dz);
    const cx = (pa[0] + pb[0]) / 2, cz = (pa[1] + pb[1]) / 2;
    this.box('terminal', cx, cz, axisH, width, height, len, [0.4, 0.42, 0.44]);
    const spacing = opts.spacing ?? 56, occ = opts.occupancy ?? 0.72, planeLen = opts.planeLen ?? 38;
    const nx0 = -dz, nz0 = dx;                         // one pier normal
    const nStands = Math.max(1, Math.floor(len / spacing));
    for (const side of opts.sides ?? [-1, 1]) {
      const nx = nx0 * side, nz = nz0 * side;
      const nose = dirOfHeading(headingOf(-nx, -nz));
      void nose;
      const acH = headingOf(-nx, -nz);
      for (let k = 0; k < nStands; k++) {
        const t = -len / 2 + spacing * (k + 0.5) + (len - nStands * spacing) / 2;
        const wx = cx + dx * t + nx * (width / 2), wz = cz + dz * t + nz * (width / 2);
        const noseX = wx + nx * 7.5, noseZ = wz + nz * 7.5;
        const sd = this.seed();
        this.stands.push({ x: noseX, z: noseZ, heading: acH, len: planeLen + 22 });
        if (rnd(sd) > occ) continue;
        const pcx = noseX + nx * planeLen / 2, pcz = noseZ + nz * planeLen / 2;
        this.plane(pcx, pcz, acH, planeLen, 'airliner');
        // jet bridge to the front-left door
        const [fx, fz] = dirOfHeading(acH);
        const lx = -Math.cos(acH), lz = -Math.sin(acH);          // left of the aircraft
        const doorX = pcx + fx * planeLen * 0.36 + lx * planeLen * 0.055;
        const doorZ = pcz + fz * planeLen * 0.36 + lz * planeLen * 0.055;
        const dwall = (doorX - wx) * nx + (doorZ - wz) * nz;     // distance of the door from the pier wall along the normal
        const bl = Math.max(4, dwall - 1.2);
        const bx = doorX - nx * (bl / 2 + 1.0), bz = doorZ - nz * (bl / 2 + 1.0);
        this.box('bridge', bx, bz, acH, 2.9, 2.7, bl, [0.6, 0.62, 0.63], 3.3, false);
        this.box('concrete', doorX - nx * 2.2, doorZ - nz * 2.2, acH, 0.7, 3.3, 0.7, [0.4, 0.4, 0.4], 0, false);
        // service vehicles
        this.vehicle('gpu', pcx + fx * planeLen * 0.3 - lx * 2.5, pcz + fz * planeLen * 0.3 - lz * 2.5, acH, sd + 1);
        if (rnd(sd + 2) < 0.6) {
          const tx = pcx - fx * planeLen * 0.45 - lx * 5, tz = pcz - fz * planeLen * 0.45 - lz * 5;
          this.vehicle('tug', tx, tz, acH + Math.PI / 2, sd + 3);
          this.vehicle('cart', tx - lx * 0 + dx * 3.6, tz + dz * 3.6, acH + Math.PI / 2, sd + 4);
          this.vehicle('cart', tx + dx * 7.2, tz + dz * 7.2, acH + Math.PI / 2, sd + 5);
        }
        if (rnd(sd + 6) < 0.35) this.vehicle('fuel', pcx + lx * (planeLen * 0.28) + fx * 2, pcz + lz * (planeLen * 0.28) + fz * 2, acH + Math.PI / 2, sd + 7);
      }
    }
  }

  /** Row of light aircraft on a tie-down line, nose towards `faceHeading`. */
  parkRow(fr: RunwayFrame, a: [number, number], b: [number, number], spacing: number, faceHeading: number, occupancy: number, planeLen = 8) {
    const pa = fr.at(a[0], a[1]), pb = fr.at(b[0], b[1]);
    const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
    const n = Math.max(1, Math.floor(len / spacing));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = pa[0] + (pb[0] - pa[0]) * t, z = pa[1] + (pb[1] - pa[1]) * t;
      const sd = this.seed();
      if (rnd(sd) > occupancy) continue;
      const wob = (rnd(sd + 1) - 0.5) * 0.12;
      this.plane(x, z, faceHeading + wob, planeLen * (0.9 + 0.3 * rnd(sd + 2)), 'light', [0.55 + 0.1 * rnd(sd + 3), 0.1 + 0.4 * rnd(sd + 4), 0.08 + 0.4 * rnd(sd + 5)]);
    }
  }
}

// ---------------------------------------------------------------- holding positions (runway holds)
function computeHolds(taxiways: TaxiPath[], ap: Airport): HoldPoint[] {
  const out: HoldPoint[] = [];
  ap.runways.forEach((rw, ri) => {
    if (rw.surface === 'grass' || rw.length < 800) return;
    const fr = new RunwayFrame(rw);
    const big = ap.size === 'large';
    const D = rw.width / 2 + (big ? 58 : 36);
    const nums: [number, number] = [identNumber(rw.ends[0].ident), identNumber(rw.ends[1].ident)];
    for (const tw of taxiways) {
      const path = resamplePath(smoothPath(tw.pts, tw.radius), 4);
      const P = path.p;
      const lat = P.map((p) => fr.to(p[0], p[1]));
      const inside = (i: number) => Math.abs(lat[i][1]) <= rw.width / 2 + 4 && lat[i][0] > -20 && lat[i][0] < rw.length + 20;
      const dirAt = (i: number): P2 => {
        const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      };
      for (let i = 1; i < P.length; i++) {
        const was = inside(i - 1), now = inside(i);
        if (!was && now) {
          // entering: walk back until the lateral distance reaches D
          let j = i - 1;
          while (j > 0 && Math.abs(lat[j][1]) < D) j--;
          if (Math.abs(lat[j][1]) >= D) { const d = dirAt(j); out.push({ x: P[j][0], z: P[j][1], dx: d[0], dz: d[1], width: tw.width, runway: ri, nums }); }
        } else if (was && !now) {
          let j = i;
          while (j < P.length - 1 && Math.abs(lat[j][1]) < D) j++;
          if (Math.abs(lat[j][1]) >= D) { const d = dirAt(j); out.push({ x: P[j][0], z: P[j][1], dx: -d[0], dz: -d[1], width: tw.width, runway: ri, nums }); }
        }
      }
    }
  });
  // drop duplicates
  const res: HoldPoint[] = [];
  for (const h of out) if (!res.some((r) => Math.hypot(r.x - h.x, r.z - h.z) < 25)) res.push(h);
  return res;
}

// ---------------------------------------------------------------- curated plans
type Plan = (b: Builder, ap: Airport, fr: RunwayFrame) => void;

function runwayFrameOf(ap: Airport, ident: string): RunwayFrame {
  return new RunwayFrame(findRunway(ap, ident).runway);
}

/** Zurich: main apron south-east of the runway cross, Dock A / midfield Dock E / Dock B, tower, hangars, cargo, tank farm.
 *  Frame: runway 10/28, s = metres east of threshold 10, l = metres north of the centreline. */
const planLSZH: Plan = (b, ap, fr) => {
  const T: C3 = [0.55, 0.55, 0.53];
  b.taxi(fr, 'A', [[120, -222], [2420, -222]], 23, { shoulder: 6, edge: true });
  b.taxi(fr, 'F', [[2300, -222], [2300, -30]], 23, { shoulder: 6, edge: true });
  b.taxi(fr, 'C', [[700, -222], [700, -34]], 23, { shoulder: 6, edge: true });
  b.taxi(fr, 'P', [[1560, -222], [1560, -415]], 23, { shoulder: 6, edge: true });
  b.taxi(fr, 'H', [[2260, -222], [2260, -415]], 23, { shoulder: 6, edge: true });
  b.taxi(fr, 'E', [[1560, -415], [2260, -415]], 23, { shoulder: 6, edge: true });
  b.apron(fr, 1530, 2270, -745, -432, true);
  // terminal core along the landside edge + three docks reaching into the apron
  b.box('terminal', ...fr.at(1900, -768), fr.heading, 56, 20, 430, [0.4, 0.42, 0.44]);
  b.box('office', ...fr.at(1900, -815), fr.heading, 40, 24, 300, [0.52, 0.5, 0.46]);
  b.pier(fr, [1620, -742], [1620, -470], 26, 14, { planeLen: 38 });
  b.pier(fr, [2180, -742], [2180, -470], 26, 14, { planeLen: 38 });
  b.pier(fr, [1900, -640], [1900, -470], 24, 13, { planeLen: 38 });
  b.tower(...fr.at(1395, -600), fr.heading, 34);
  b.hangar(...fr.at(2430, -520), fr.headingOfDir(-1, 0), 70, 55, 18, [0.55, 0.56, 0.58]);
  b.hangar(...fr.at(2430, -610), fr.headingOfDir(-1, 0), 70, 55, 18, [0.5, 0.52, 0.55]);
  b.box('office', ...fr.at(1500, -880), fr.heading, 45, 13, 170, [0.5, 0.48, 0.44]);   // cargo / logistics hall
  b.tanks(...fr.at(640, -790), fr.heading, 6, 3, 22, 14);
  // general aviation / business jets east of the apron
  b.parkRow(fr, [2360, -460], [2360, -700], 24, fr.headingOfDir(-1, 0), 0.7, 14);
  for (const [s, l] of [[1500, -420], [1500, -720], [2330, -420], [2330, -720], [1900, -420], [1700, -700], [2100, -700]] as [number, number][]) b.mast(...fr.at(s, l));
  void T; void ap;
};

/** Geneva: terminal complex on the south-east side. Frame: runway 04/22, s from the 04 threshold, l positive = north-west. */
const planLSGG: Plan = (b, ap, fr) => {
  b.taxi(fr, 'U', [[120, -200], [3780, -200]], 23, { shoulder: 6, edge: true });
  b.taxi(fr, 'A', [[1200, -200], [1200, -27]], 23, { shoulder: 6, edge: true });
  b.taxi(fr, 'F', [[2750, -200], [2750, -27]], 23, { shoulder: 6, edge: true });
  b.taxi(fr, 'C', [[3650, -200], [3650, -27]], 23, { shoulder: 6, edge: true });
  b.taxi(fr, 'P', [[1750, -200], [1750, -400]], 23, { shoulder: 6, edge: true });
  b.taxi(fr, 'H', [[2300, -200], [2300, -400]], 23, { shoulder: 6, edge: true });
  b.taxi(fr, 'E', [[1700, -400], [2350, -400]], 23, { shoulder: 6, edge: true });
  b.apron(fr, 1620, 2400, -690, -385, true);
  b.box('terminal', ...fr.at(1980, -720), fr.heading, 52, 18, 440, [0.4, 0.42, 0.44]);
  b.box('office', ...fr.at(1980, -775), fr.heading, 40, 20, 300, [0.52, 0.5, 0.46]);
  b.pier(fr, [1800, -695], [1800, -450], 24, 13, { planeLen: 37 });
  b.pier(fr, [2160, -695], [2160, -450], 24, 13, { planeLen: 37 });
  b.tower(...fr.at(2560, -560), fr.heading, 30);
  b.hangar(...fr.at(1380, -520), fr.headingOfDir(1, 0), 70, 55, 17, [0.55, 0.56, 0.58]);
  b.hangar(...fr.at(1380, -610), fr.headingOfDir(1, 0), 70, 55, 17, [0.5, 0.52, 0.55]);
  b.hangar(...fr.at(2720, -540), fr.headingOfDir(-1, 0), 60, 50, 16, [0.5, 0.5, 0.52]);
  b.tanks(...fr.at(2850, -760), fr.heading, 4, 2, 20, 13);
  b.parkRow(fr, [1250, -400], [1250, -690], 22, fr.headingOfDir(1, 0), 0.6, 12);
  for (const [s, l] of [[1650, -400], [1650, -680], [2380, -400], [2380, -680], [2000, -410]] as [number, number][]) b.mast(...fr.at(s, l));
  void ap;
};

/** Bern-Belp. Frame: runway 14/32, s from the 14 threshold (north-west), l positive = north-east. */
const planLSZB: Plan = (b, ap, fr) => {
  b.taxi(fr, 'A', [[200, 78], [1500, 78]], 15, { shoulder: 3, edge: false });
  b.taxi(fr, 'F', [[430, 78], [430, 18]], 15, { shoulder: 3 });
  b.taxi(fr, 'C', [[1330, 78], [1330, 18]], 15, { shoulder: 3 });
  b.apron(fr, 720, 1130, 90, 215, true);
  b.box('terminal', ...fr.at(925, 250), fr.heading, 28, 11, 100, [0.42, 0.44, 0.46]);
  b.box('concrete', ...fr.at(1010, 250), fr.heading, 9, 9, 9, [0.5, 0.5, 0.48]);
  b.tower(...fr.at(1050, 262), fr.heading, 15);
  b.hangar(...fr.at(580, 160), fr.headingOfDir(0, -1), 50, 40, 12, [0.52, 0.54, 0.57]);
  b.hangar(...fr.at(1270, 160), fr.headingOfDir(0, -1), 50, 40, 12, [0.5, 0.5, 0.52]);
  b.tanks(...fr.at(1380, 240), fr.heading, 2, 2, 9, 6);
  b.plane(...fr.at(840, 160), fr.headingOfDir(0, -1), 28, 'airliner');
  b.parkRow(fr, [760, 125], [1120, 125], 20, fr.headingOfDir(0, -1), 0.7, 9);
  b.mast(...fr.at(740, 100)); b.mast(...fr.at(1110, 100));
  void ap;
};

/** Sion. Frame: runway 07/25, s from the 07 threshold, l positive = north-north-west; terminal on the south side. */
const planLSGS: Plan = (b, ap, fr) => {
  b.taxi(fr, 'A', [[150, -105], [1850, -105]], 18, { shoulder: 4, edge: true });
  b.taxi(fr, 'F', [[500, -105], [500, -22]], 18, { shoulder: 4 });
  b.taxi(fr, 'C', [[1000, -105], [1000, -140]], 18, { shoulder: 4 });
  b.taxi(fr, 'J', [[1720, -105], [1720, -22]], 18, { shoulder: 4 });
  b.apron(fr, 800, 1250, -250, -125, true);
  b.box('terminal', ...fr.at(1025, -285), fr.heading, 22, 10, 90, [0.42, 0.44, 0.46]);
  b.tower(...fr.at(1130, -310), fr.heading, 18);
  b.hangar(...fr.at(1350, -230), fr.headingOfDir(0, 1), 70, 60, 14, [0.5, 0.52, 0.55]);
  b.hangar(...fr.at(1480, -230), fr.headingOfDir(0, 1), 70, 60, 14, [0.5, 0.5, 0.52]);
  b.hangar(...fr.at(640, -230), fr.headingOfDir(0, 1), 60, 50, 13, [0.52, 0.54, 0.57]);
  b.tanks(...fr.at(300, -300), fr.heading, 3, 3, 10, 7);
  b.plane(...fr.at(900, -190), fr.headingOfDir(0, 1), 33, 'airliner');
  b.parkRow(fr, [960, -165], [1230, -165], 19, fr.headingOfDir(0, 1), 0.7, 9);
  b.mast(...fr.at(820, -150)); b.mast(...fr.at(1230, -150));
  void ap;
};

/** Samedan. Frame: runway 03/21, s from the 03 threshold (south-west), l positive = west-north-west; apron on the east side. */
const planLSZS: Plan = (b, ap, fr) => {
  b.taxi(fr, 'A', [[200, -72], [1650, -72]], 15, { shoulder: 3 });
  b.taxi(fr, 'F', [[850, -72], [850, -21]], 15, { shoulder: 3 });
  b.taxi(fr, 'C', [[1500, -72], [1500, -21]], 15, { shoulder: 3 });
  b.apron(fr, 700, 1150, -80, -190, true);
  b.box('terminal', ...fr.at(925, -222), fr.heading, 20, 9, 80, [0.45, 0.43, 0.4]);
  b.tower(...fr.at(1010, -222), fr.heading, 12);
  b.hangar(...fr.at(1280, -150), fr.headingOfDir(0, 1), 55, 45, 12, [0.52, 0.5, 0.48]);
  b.hangar(...fr.at(540, -150), fr.headingOfDir(0, 1), 55, 45, 12, [0.5, 0.52, 0.55]);
  b.parkRow(fr, [740, -130], [1110, -130], 18, fr.headingOfDir(0, 1), 0.75, 9);
  b.tanks(...fr.at(400, -230), fr.heading, 2, 2, 7, 5);
  b.mast(...fr.at(720, -90)); b.mast(...fr.at(1130, -90));
  void ap;
};

/** Lugano-Agno. Frame: runway 01/19, s from the 01 threshold (south), l positive = west; terminal on the west side. */
const planLSZA: Plan = (b, ap, fr) => {
  b.taxi(fr, 'A', [[150, 85], [1300, 85]], 18, { shoulder: 4, edge: true });
  b.taxi(fr, 'F', [[380, 85], [380, 17]], 18, { shoulder: 4 });
  b.taxi(fr, 'C', [[1180, 85], [1180, 17]], 18, { shoulder: 4 });
  b.apron(fr, 520, 960, 95, 240, true);
  b.box('terminal', ...fr.at(740, 285), fr.heading, 26, 12, 140, [0.42, 0.44, 0.46]);
  b.pier(fr, [740, 262], [740, 170], 14, 9, { planeLen: 30, sides: [-1, 1], spacing: 44, occupancy: 0.8 });
  b.tower(...fr.at(880, 290), fr.heading, 18);
  b.hangar(...fr.at(430, 190), fr.headingOfDir(0, -1), 55, 45, 13, [0.5, 0.52, 0.55]);
  b.hangar(...fr.at(1030, 190), fr.headingOfDir(0, -1), 55, 45, 13, [0.5, 0.5, 0.52]);
  b.tanks(...fr.at(1100, 290), fr.heading, 3, 3, 9, 6);
  b.parkRow(fr, [800, 140], [930, 140], 20, fr.headingOfDir(0, -1), 0.7, 9);
  b.mast(...fr.at(540, 110)); b.mast(...fr.at(950, 110));
  void ap;
};

const CURATED: Record<string, { rw: string; plan: Plan }> = {
  LSZH: { rw: '10', plan: planLSZH },
  LSGG: { rw: '04', plan: planLSGG },
  LSZB: { rw: '14', plan: planLSZB },
  LSGS: { rw: '07', plan: planLSGS },
  LSZS: { rw: '03', plan: planLSZS },
  LSZA: { rw: '01', plan: planLSZA },
};

// ---------------------------------------------------------------- generic plan
function runwayObbs(ap: Airport, margin: number): OBB[] {
  return ap.runways.map((rw) => {
    const fr = new RunwayFrame(rw);
    const c = fr.at(rw.length / 2, 0);
    return { cx: c[0], cz: c[1], heading: fr.heading, len: rw.length + margin * 2, wid: rw.width + margin * 2 };
  });
}

function genericPlan(b: Builder, ap: Airport, main: Runway): boolean {
  const fr = new RunwayFrame(main);
  const L = main.length, W = main.width;
  const medium = ap.size !== 'small' || L >= 1100;
  const h = hashStr(ap.icao);
  const sideFirst: 1 | -1 = rnd(h) < 0.5 ? 1 : -1;
  const apronLen = medium ? 220 : 130, apronWid = medium ? 90 : 60;
  const rwObbs = runwayObbs(ap, 22);
  const own = new RunwayFrame(main);
  void own;
  for (const sFrac of [0.5, 0.36, 0.64, 0.25, 0.75]) {
    for (const side of [sideFirst, -sideFirst] as (1 | -1)[]) {
      const sc = L * sFrac;
      const l0 = side * (W / 2 + 70), l1 = side * (W / 2 + 70 + apronWid);
      const backL = side * (W / 2 + 70 + apronWid + (medium ? 45 : 28));
      const tmp: OBB[] = [
        { cx: fr.at(sc, (l0 + l1) / 2)[0], cz: fr.at(sc, (l0 + l1) / 2)[1], heading: fr.heading, len: apronLen + 30, wid: apronWid + 30 },
        { cx: fr.at(sc, backL)[0], cz: fr.at(sc, backL)[1], heading: fr.heading, len: apronLen + 30, wid: 60 },
      ];
      // ignore the main runway itself (index of main), test against all other runways
      let ok = true;
      for (const o of tmp) for (let i = 0; i < ap.runways.length; i++) {
        if (ap.runways[i] === main) continue;
        if (obbOverlap(o, rwObbs[i], 0)) ok = false;
      }
      if (!ok) continue;
      // taxiways: stub from the runway edge + short parallel connection for longer runways
      const tw = medium ? 15 : 10;
      if (L >= 700) {
        b.taxi(fr, 'A', [[sc, side * (W / 2 + 1)], [sc, l0 + side * 2]], tw, { shoulder: medium ? 3 : 0, lighted: main.lighted });
        if (L >= 1300 && medium) b.taxi(fr, 'F', [[sc - apronLen / 2 - 40, side * (W / 2 + 40)], [sc + apronLen / 2 + 40, side * (W / 2 + 40)]], tw, { shoulder: 3, lighted: main.lighted });
      }
      b.apron(fr, sc - apronLen / 2, sc + apronLen / 2, l0, l1, medium);
      // buildings on the landside edge of the apron
      const face = fr.headingOfDir(0, -side);
      const bz = (l1 + backL) / 2;
      if (medium) {
        b.box('terminal', ...fr.at(sc, backL), fr.heading, 16, 8, Math.min(70, apronLen * 0.4), [0.42, 0.44, 0.46]);
        b.hangar(...fr.at(sc - apronLen * 0.36, bz + side * 4), face, 38, 34, 10, [0.5, 0.52, 0.55]);
        b.hangar(...fr.at(sc + apronLen * 0.36, bz + side * 4), face, 38, 34, 10, [0.52, 0.5, 0.48]);
        if (ap.size !== 'small') b.tower(...fr.at(sc + apronLen * 0.2, backL + side * 14), fr.heading, 14);
        b.parkRow(fr, [sc - apronLen / 2 + 12, l0 + side * 28], [sc + apronLen / 2 - 12, l0 + side * 28], 17, face, 0.65);
        b.parkRow(fr, [sc - apronLen / 2 + 12, l0 + side * 62], [sc + apronLen / 2 - 12, l0 + side * 62], 17, face, 0.5);
      } else {
        b.hangar(...fr.at(sc - apronLen * 0.25, bz), face, 24, 20, 7, [0.5, 0.52, 0.55]);
        b.hangar(...fr.at(sc + apronLen * 0.25, bz), face, 24, 20, 7, [0.52, 0.5, 0.48]);
        b.parkRow(fr, [sc - apronLen / 2 + 10, l0 + side * 30], [sc + apronLen / 2 - 10, l0 + side * 30], 15, face, 0.6);
      }
      if (ap.size !== 'small') b.mast(...fr.at(sc - apronLen / 2, l0 + side * 5));
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------- public API
const CACHE = new Map<string, AirportLayout>();

export function buildLayout(ap: Airport): AirportLayout {
  const b = new Builder(ap.icao);
  let curated = false;
  const cur = CURATED[ap.icao];
  if (cur) {
    cur.plan(b, ap, runwayFrameOf(ap, cur.rw));
    curated = true;
  } else {
    const main = mainRunway(ap);
    if (main.surface !== 'grass' && main.length >= 450) genericPlan(b, ap, main);
  }
  return {
    icao: ap.icao, curated, taxiways: b.taxiways, aprons: b.aprons, structs: b.structs, planes: b.planes, stands: b.stands,
    holds: computeHolds(b.taxiways, ap), masts: b.masts, obstacles: b.obstacles,
  };
}

export function getLayout(ap: Airport): AirportLayout {
  let l = CACHE.get(ap.icao);
  if (!l) { l = buildLayout(ap); CACHE.set(ap.icao, l); }
  return l;
}

/** Footprints of the layout that must stay clear of runways (buildings, aprons, tanks...). */
export function layoutFootprints(l: AirportLayout): OBB[] {
  return [...l.obstacles, ...l.aprons.map((a) => ({ cx: a.cx, cz: a.cz, heading: a.heading, len: a.len, wid: a.wid }))];
}
export { runwayObbs };
