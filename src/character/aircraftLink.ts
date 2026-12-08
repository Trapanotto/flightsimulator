// Walk / exit / seat / hull data of an enterable aircraft in body coordinates, derived from its visual
// AircraftModel (model.walk + part AABBs) or – when no visual model is registered – from AircraftInfo.
import type { AircraftModel, WalkSurface } from '../aircraft/lib/model';
import type { AircraftInfo } from '../sim/types';
import { surfaceHeightAt, type HullBox } from './walker';

type V3 = [number, number, number];

export interface ExitPoint {
  name: string;
  /** Standing point at the exit (door sill / canopy rim / wing root / float deck), body frame. */
  position: V3;
  outward: V3;
  channel: 'canopy' | 'door';
  seats: string[];
  /** Where the character ends up after a ground exit (body frame): on the ground beside the aircraft, or the
   *  float deck / stair landing when that is the natural standing place. y is the nominal ground level. */
  ground: V3;
  /** The standing point is at ground level (≤ 0.8 m) or on floats: walking through the exit is a short step. */
  levelStand: boolean;
  /** Stairs / ladder lead from the exit down to the ground. */
  stairs: boolean;
  /** The standing point is a float deck (amphibian on water): never raycast to the terrain. */
  float: boolean;
  /** A walking character may pass through this exit (ground-level doors and stair doors only). */
  walkOut: boolean;
  /** Height of the standing point above the ground contact level (m). */
  height: number;
}
export interface SeatPoint { name: string; eye: V3; seat: V3; exit: string; pilot: boolean }

export interface AircraftWalkData {
  id: string;
  surfaces: WalkSurface[];
  exits: ExitPoint[];
  seats: SeatPoint[];
  boxes: HullBox[];
  radius: number;
  /** Ejection seat (bail-out = ejection) vs door (jump). */
  ejection: boolean;
  /** Ground level (lowest wheel/float contact) in body coordinates. */
  groundY: number;
  /** Low wing: stepping from the ground onto the wing root is offered (never for high-wing / floatplane / jets). */
  wingClimb: boolean;
}

const EJECTION_SEAT_TYPES = new Set(['pc21', 'fa18']);
export const hasEjectionSeat = (id: string) => EJECTION_SEAT_TYPES.has(id);

/** Parts that are not solid obstacles for a walking person. */
const SKIP_PART = /canopy|glass|pilot|seat|stick|light|antenna|pitot|trimTab|door|stairs|ladder|chock/i;

export function walkDataFromModel(model: AircraftModel, id: string, info?: AircraftInfo): AircraftWalkData {
  const surfaces = model.walk.surfaces.slice();
  const boxes: HullBox[] = [];
  const contained = surfaces.filter((s) => /cabin|floor|deck_in|interior/i.test(s.name));
  for (const p of model.parts) {
    const a = p.aabb;
    if (!a || p.parent < 0) continue;
    if ((p.tags ?? []).includes('pilot') || SKIP_PART.test(p.name)) continue;
    const ex = a.max[0] - a.min[0], ey = a.max[1] - a.min[1], ez = a.max[2] - a.min[2];
    if (Math.max(ex, ey, ez) < 0.12) continue;
    // a box that contains a cabin floor is hollow (you can stand inside it)
    let hollow = false;
    for (const s of contained) {
      // any overlap of the floor's footprint with the box (long cabins span several fuselage parts)
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, z0 = Infinity, z1 = -Infinity;
      for (const c of s.corners) { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); z0 = Math.min(z0, c[2]); z1 = Math.max(z1, c[2]); }
      if (x1 > a.min[0] && x0 < a.max[0] && z1 > a.min[2] && z0 < a.max[2] && y0 > a.min[1] - 0.3 && y0 < a.max[1]) hollow = true;
    }
    boxes.push({ min: [...a.min] as V3, max: [...a.max] as V3, hollow });
  }
  const groundY = info ? Math.min(info.wheels[0][1], info.wheels[1][1], info.wheels[2][1]) : model.bounds.min[1];
  // stair / landing rails (thin slabs along both sides) so that nobody walks off the side of stairs
  for (const s of surfaces) if (/stair|landing|ladder/i.test(s.name)) boxes.push(...railBoxes(s));
  const exits: ExitPoint[] = model.walk.exits.map((e) => {
    // snap the standing point onto a nearby walk surface only when it is nearly at the same height
    // (a door sill at ground level must not jump onto a wing 2 m above)
    const position: V3 = snapToSurface(surfaces, e.position, 1.2, 0.45) ?? ([...e.position] as V3);
    return makeExit({ name: e.name, position, outward: [...e.outward] as V3, channel: e.channel, seats: e.seats.slice() }, surfaces, boxes, groundY);
  });
  const seats: SeatPoint[] = model.walk.seats.map((s, i) => ({ name: s.name, eye: [...s.eye] as V3, seat: [...s.seat] as V3, exit: s.exit, pilot: i === 0 }));
  if (!seats.length && info) return { ...fallbackWalkData(info, id), surfaces, boxes, radius: model.radius };
  return { id, surfaces, exits, seats, boxes, radius: model.radius, ejection: hasEjectionSeat(id), groundY, wingClimb: false };
}

/** Rails: two thin slabs along the sides of a stair / landing surface, 1.1 m high. */
function railBoxes(s: WalkSurface): HullBox[] {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const c of s.corners) { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); z0 = Math.min(z0, c[2]); z1 = Math.max(z1, c[2]); }
  const w = 0.07;
  return [
    { min: [x0, y0 - 0.02, z0 - w], max: [x1, y1 + 1.1, z0] },
    { min: [x0, y0 - 0.02, z1], max: [x1, y1 + 1.1, z1 + w] },
  ];
}

const FLOAT_SURFACE = /float|sponson|pontoon/i;
const STAIR_SURFACE = /stair|ladder/i;

/** Derive ground point / flags of an exit (see ExitPoint). */
export function makeExit(e: { name: string; position: V3; outward: V3; channel: 'canopy' | 'door'; seats: string[] }, surfaces: readonly WalkSurface[], boxes: readonly HullBox[], groundY: number): ExitPoint {
  const height = e.position[1] - groundY;
  let onFloat = false, stairs = false;
  for (const s of surfaces) {
    const h = surfaceHeightAt(s, e.position[0], e.position[2]);
    if (FLOAT_SURFACE.test(s.name) && h !== null && Math.abs(h - e.position[1]) < 0.4) onFloat = true;
  }
  // stairs: any stair surface whose footprint (expanded) contains the standing point and reaches ground level
  for (const s of surfaces) {
    if (!STAIR_SURFACE.test(s.name)) continue;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, ymin = Infinity;
    for (const c of s.corners) { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); z0 = Math.min(z0, c[2]); z1 = Math.max(z1, c[2]); ymin = Math.min(ymin, c[1]); }
    if (e.position[0] > x0 - 1.4 && e.position[0] < x1 + 1.4 && e.position[2] > z0 - 1.0 && e.position[2] < z1 + 1.0 && ymin < groundY + 0.8) stairs = true;
  }
  const levelStand = height <= 0.8 || onFloat;
  let ground: V3 = [e.position[0], e.position[1], e.position[2]];
  if (!levelStand && !stairs) ground = findGroundPoint(e.position, e.outward, boxes, groundY);
  else if (levelStand && !onFloat && !stairs) {
    // a ground-level door / ladder: stand clear of the hull right next to it
    ground = groundClear(boxes, e.position[0], e.position[2], groundY) ? ground : findGroundPoint(e.position, e.outward, boxes, groundY);
  }
  return { ...e, ground, levelStand, stairs, float: onFloat, walkOut: levelStand || stairs, height };
}

/** Is the ground point (x, z) free of hull boxes for a standing person (0.5 m clearance)? */
export function groundClear(boxes: readonly HullBox[], x: number, z: number, groundY: number, r = 0.5): boolean {
  for (const b of boxes) {
    if (b.hollow) { if (x > b.min[0] && x < b.max[0] && z > b.min[2] && z < b.max[2]) return false; continue; }
    if (b.max[1] <= groundY + 0.55 || b.min[1] >= groundY + 1.75) continue;
    const cx = Math.min(Math.max(x, b.min[0]), b.max[0]), cz = Math.min(Math.max(z, b.min[2]), b.max[2]);
    if (Math.hypot(x - cx, z - cz) < r) return false;
  }
  return true;
}

/** Free ground point beside the aircraft near an elevated exit (outwards, then fore / aft along the hull). */
export function findGroundPoint(pos: V3, outward: V3, boxes: readonly HullBox[], groundY: number): V3 {
  const ox = Math.sign(outward[0]) || -1;
  let best: V3 | null = null, bestC = Infinity;
  for (const d of [0, 0.4, 0.7, 1.1, 1.6, 2.2]) {
    for (let dz = -5; dz <= 5.001; dz += 0.4) {
      const x = pos[0] + ox * d, z = pos[2] + dz;
      const cost = Math.hypot(d, dz * 1.15);
      if (cost < bestC && groundClear(boxes, x, z, groundY)) { bestC = cost; best = [x, groundY, z]; }
    }
  }
  return best ?? [pos[0] + ox * 1.2, groundY, pos[2]];
}

/** Move a point (body frame) onto the closest walk surface within maxDist (horizontal); null if none. */
export function snapToSurface(surfaces: readonly WalkSurface[], p: V3, maxDist: number, maxDy = Infinity): V3 | null {
  let best: V3 | null = null, bestD = Infinity;
  for (const s of surfaces) {
    const h = surfaceHeightAt(s, p[0], p[2]);
    if (h !== null) { const d = Math.abs(h - p[1]) * 0.01; if (Math.abs(h - p[1]) <= maxDy && d < bestD) { bestD = d; best = [p[0], h, p[2]]; } continue; }
    const c = s.corners;
    const cx = (c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4, cz = (c[0][2] + c[1][2] + c[2][2] + c[3][2]) / 4;
    // bisection along the segment towards the centroid
    let lo = 0, hi = 1;
    if (surfaceHeightAt(s, cx, cz) === null) continue;
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2;
      if (surfaceHeightAt(s, p[0] + (cx - p[0]) * m, p[2] + (cz - p[2]) * m) === null) lo = m; else hi = m;
    }
    const t = Math.min(1, hi + 0.15 / Math.max(0.15, Math.hypot(cx - p[0], cz - p[2])));
    const x = p[0] + (cx - p[0]) * t, z = p[2] + (cz - p[2]) * t;
    const d = Math.hypot(x - p[0], z - p[2]);
    const h2 = surfaceHeightAt(s, x, z);
    if (d < maxDist && h2 !== null && Math.abs(h2 - p[1]) <= maxDy && d < bestD) { bestD = d; best = [x, h2, z]; }
  }
  return best;
}

/** Generic data when the aircraft has no visual model (yet): left-side exit next to the pilot. */
export function fallbackWalkData(info: AircraftInfo, id: string): AircraftWalkData {
  const eye = info.eyePoint;
  const groundY = Math.min(info.wheels[0][1], info.wheels[1][1], info.wheels[2][1]);
  const half = Math.max(0.5, Math.min(0.8, info.span * 0.06));
  const ej = hasEjectionSeat(id);
  const exitY = ej ? eye[1] - 1.15 : groundY;
  const exitBase = { name: 'left', position: [eye[0] - half - 0.45, exitY, eye[2] + 0.1] as V3, outward: [-1, 0, 0] as V3, channel: (ej ? 'canopy' : 'door') as 'canopy' | 'door', seats: ['pilot'] };
  const seat: SeatPoint = { name: 'pilot', eye: [...eye] as V3, seat: [eye[0], eye[1] - 0.72, eye[2] + 0.15], exit: 'left', pilot: true };
  const zf = eye[2] - 2.2, zb = eye[2] + info.length - 3;
  const boxes: HullBox[] = [{ min: [-half, groundY + 0.6, zf], max: [half, eye[1] + 0.25, zb] }];
  const surfaces: WalkSurface[] = [];
  const exit = makeExit(exitBase, surfaces, boxes, groundY);
  if (ej) {
    // stand-on area on the left wing root
    const y = exitY;
    surfaces.push({ name: 'wingRootL', part: 0, corners: [[-half - 1.0, y, eye[2] - 0.5], [-half - 1.0, y, eye[2] + 1.0], [-half, y, eye[2] + 1.0], [-half, y, eye[2] - 0.5]], normal: [0, 1, 0], grip: 0.8 });
  }
  return { id, surfaces, exits: [exit], seats: [seat], boxes, radius: Math.max(info.span, info.length) * 0.6, ejection: ej, groundY, wingClimb: false };
}

export const pilotSeat = (d: AircraftWalkData) => d.seats.find((s) => s.pilot) ?? d.seats[0];
export const exitOf = (d: AircraftWalkData, seat: SeatPoint) => d.exits.find((e) => e.name === seat.exit) ?? d.exits[0];

/** Best exit for walking out of a seat on the ground: the exit of the seat itself if it is at ground level / on stairs /
 *  floats, otherwise another exit of that seat that is (ladder, stair door), otherwise the seat's own exit (its
 *  `ground` point beside the aircraft is used). */
export function groundExitOf(d: AircraftWalkData, seat: SeatPoint): ExitPoint {
  const own = exitOf(d, seat);
  if (own.walkOut) return own;
  const alt = d.exits.filter((e) => e.walkOut && e.seats.includes(seat.name));
  return alt[0] ?? own;
}
