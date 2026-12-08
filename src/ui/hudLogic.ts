// Pure HUD logic: warnings, wind components, flight-path vector, direction projection, indexer.
import type { AircraftInfo, AircraftState } from '../sim/types';

export type WarnLevel = 'warning' | 'caution' | 'advisory';
export interface Warning { id: string; text: string; level: WarnLevel; flash: boolean }

export interface WarnContext {
  /** Predicted minimum clearance (m) over the next seconds along the velocity vector, or null if unknown. */
  clearanceAhead: number | null;
  /** Terrain below the aircraft is water (lake) – from terrain.isWater, null if unknown. */
  waterBelow: boolean | null;
  /** A runway end lies within a few km of the aircraft (approach context for the gear reminder); null if unknown. */
  nearRunway?: boolean | null;
}

/** Approximate stall AoA (deg) for the indexer; the flight model has no public value. */
export const STALL_AOA_DEG: Record<string, number> = { pc21: 18, fa18: 30, c172: 16, c172f: 16, a320: 15 };

export function computeWarnings(s: AircraftState, info: AircraftInfo, ctx: WarnContext): Warning[] {
  const out: Warning[] = [];
  if (s.crashed) return out;
  const ias = s.ias;
  const airborne = !s.onGround && s.agl > 3;
  const landingConfig = s.gear > 0.5 && ias < info.vapp * 1.35 && s.agl < 600;

  if (airborne && (s.stalled || s.buffet > 0.55)) out.push({ id: 'stall', text: 'STRÖMUNGSABRISS', level: 'warning', flash: true });
  else if (airborne && s.buffet > 0.2) out.push({ id: 'stallw', text: 'ÜBERZIEHEN', level: 'caution', flash: true });
  if (s.overspeed || ias > info.vne) out.push({ id: 'overspeed', text: 'ZU SCHNELL', level: 'warning', flash: true });

  if (airborne) {
    const sink = -s.verticalSpeed;
    const ttg = s.agl / Math.max(0.1, sink);
    const sinkLimit = landingConfig ? 8 : 5;
    const lowClear = ctx.clearanceAhead !== null && ctx.clearanceAhead < 60 && s.groundSpeed > 40 && !landingConfig && s.agl < 1500;
    if ((sink > sinkLimit && ttg < 7 && s.agl < 700) || lowClear) out.push({ id: 'pullup', text: 'HOCHZIEHEN', level: 'warning', flash: true });
  }

  // Gear reminder (text convention: "FAHRWERK AUS" = extend, "FAHRWERK EIN" = retract).
  // Retractable gear up while slow and low, or descending towards a runway; floats: only over land.
  const slowLow = ias < info.vapp * 1.35 && s.agl < 150;
  const approachingRunway = !!ctx.nearRunway && s.agl < 400 && s.verticalSpeed < -1;
  const gearApplies = info.floats ? ctx.waterBelow === false : info.retractableGear;
  if (airborne && s.gear < 0.5 && gearApplies && (slowLow || approachingRunway)) {
    out.push({ id: 'gear', text: 'FAHRWERK AUSFAHREN', level: 'warning', flash: true });
  }
  // Floatplane with the gear extended, sinking towards water below 150 m: retract for a water landing.
  if (info.floats && airborne && ctx.waterBelow === true && s.gear > 0.5 && s.agl < 150 && s.verticalSpeed < -0.5) {
    out.push({ id: 'floatgear', text: 'FAHRWERK EINFAHREN für Wasserlandung!', level: 'warning', flash: true });
  }
  if (s.fuelCapacity > 0 && s.fuel / s.fuelCapacity < 0.1 && s.engineRunning) out.push({ id: 'fuel', text: 'TREIBSTOFF GERING', level: 'caution', flash: false });
  if (!s.engineRunning && !s.onGround) out.push({ id: 'eng', text: 'TRIEBWERK AUS', level: 'caution', flash: false });
  const order: Record<WarnLevel, number> = { warning: 0, caution: 1, advisory: 2 };
  out.sort((a, b) => order[a.level] - order[b.level]);
  return out;
}

/** Minimum clearance (m) of the projected flight path above terrain; heightAt may return null (unknown -> ignored). */
export function pathClearance(
  px: number, py: number, pz: number, vx: number, vy: number, vz: number,
  heightAt: (x: number, z: number) => number | null, times: readonly number[] = [3, 6, 10],
): number | null {
  let min: number | null = null;
  for (const t of times) {
    const h = heightAt(px + vx * t, pz + vz * t);
    if (h === null) continue;
    const c = py + vy * t - h;
    if (min === null || c < min) min = c;
  }
  return min;
}

/** Horizontal wind decomposed relative to heading. `from` = direction wind blows FROM (rad), speed m/s. */
export function windComponents(wx: number, wz: number, heading: number) {
  const speed = Math.hypot(wx, wz);
  const from = speed < 1e-6 ? 0 : Math.atan2(-wx, wz);
  const fx = Math.sin(heading), fz = -Math.cos(heading);
  const rx = Math.cos(heading), rz = Math.sin(heading);
  const tail = wx * fx + wz * fz;
  const cross = wx * rx + wz * rz; // + = from the left blowing to the right
  /** Angle of the arrow (blowing-to direction) relative to the nose, rad, 0 = pointing up the screen. */
  const rel = speed < 1e-6 ? 0 : Math.atan2(cross, tail) ;
  return { speed, from, headwind: -tail, crosswind: cross, rel };
}

/** Flight-path angle (rad) and track (rad, 0..2pi) from the world velocity. */
export function flightPath(vx: number, vy: number, vz: number) {
  const h = Math.hypot(vx, vz);
  const gamma = Math.atan2(vy, h);
  let track = Math.atan2(vx, -vz);
  if (track < 0) track += 2 * Math.PI;
  return { gamma, track, speed: Math.hypot(h, vy) };
}

/**
 * Project a world direction through a camera (orientation quaternion camera->world, looks down -Z).
 * Returns screen px or null when behind the camera.
 */
export function projectDirection(
  q: ArrayLike<number>, fovY: number, aspect: number, dx: number, dy: number, dz: number, w: number, h: number,
  out: [number, number] = [0, 0],
): [number, number] | null {
  // rotate by conjugate(q)
  const qx = -q[0], qy = -q[1], qz = -q[2], qw = q[3];
  const tx = 2 * (qy * dz - qz * dy), ty = 2 * (qz * dx - qx * dz), tz = 2 * (qx * dy - qy * dx);
  const vx = dx + qw * tx + (qy * tz - qz * ty);
  const vy = dy + qw * ty + (qz * tx - qx * tz);
  const vz = dz + qw * tz + (qx * ty - qy * tx);
  if (vz > -1e-3) return null;
  const t = Math.tan(fovY / 2);
  const ndcX = vx / (-vz) / (t * aspect), ndcY = vy / (-vz) / t;
  out[0] = (ndcX * 0.5 + 0.5) * w;
  out[1] = (0.5 - ndcY * 0.5) * h;
  return out;
}

/** Direction vector (world) of heading h (rad) and elevation e (rad). */
export const dirFromHeadingElevation = (h: number, e: number): [number, number, number] =>
  [Math.sin(h) * Math.cos(e), Math.sin(e), -Math.cos(h) * Math.cos(e)];

export type AoaBand = 'low' | 'ok' | 'high' | 'stall';
export function aoaBand(aoaRad: number, id: string, stalled: boolean): { band: AoaBand; ratio: number } {
  const ref = ((STALL_AOA_DEG[id] ?? 16) * Math.PI) / 180;
  const ratio = aoaRad / ref;
  if (stalled || ratio >= 1) return { band: 'stall', ratio };
  if (ratio > 0.82) return { band: 'high', ratio };
  if (ratio < 0.35) return { band: 'low', ratio };
  return { band: 'ok', ratio };
}

/** Endurance (s) from fuel and flow; null if not burning. */
export const endurance = (fuel: number, flow: number) => (flow > 1e-6 ? fuel / flow : null);

// ------------------------------------------------------------------ number formatting (German UI)

/** Typographic minus (U+2212) for all HUD readouts. */
export const MINUS = '−';
/** Fixed decimals with a decimal comma and a real minus; `sign` adds «+» for values >= 0. Never shows «−0,0». */
export function fmtDec(v: number, digits = 1, sign = false): string {
  const a = Math.abs(Number.isFinite(v) ? v : 0).toFixed(digits);
  const neg = v < 0 && Number(a) !== 0;
  return (neg ? MINUS : sign ? '+' : '') + a.replace('.', ',');
}
/** Rounded integer (optionally to a step) with a real minus; `sign` adds «+» for values >= 0. */
export function fmtInt(v: number, step = 1, sign = false): string {
  const r = Math.round((Number.isFinite(v) ? v : 0) / step) * step;
  return (r < 0 ? MINUS : sign ? '+' : '') + String(Math.abs(r));
}
/** Replaces an ASCII hyphen-minus in front of a number label (tape ticks) with the real minus. */
export const minusLabel = (label: string) => (label.charCodeAt(0) === 45 ? MINUS + label.slice(1) : label);

// ------------------------------------------------------------------ status chips (lower-left panel)

export type ChipColor = 'fg' | 'gn' | 'am' | 'cy';
export interface HudChip {
  id: 'gear' | 'flaps' | 'brake' | 'speedbrake' | 'ap' | 'engine' | 'water';
  text: string;
  /** Every label this chip can show (the layout reserves the widest). */
  variants: readonly string[];
  color: ChipColor; on: boolean; flash: boolean;
}
const GEAR_LABELS = ['FAHRW. ▼', 'FAHRW. ▲', 'FAHRW. ◆'] as const;
const A320_FLAPS = ['0', '1', '1+F', '2', '3', 'FULL'] as const;
const A320_FLAP_LABELS = A320_FLAPS.map((f) => `KLAPPEN ${f}`);
const AP_LABELS = ['AP', 'AP –'] as const;
const ENGINE_LABELS = ['TRIEBW. EIN', 'TRIEBW. AUS'] as const;

export interface ChipState {
  id: string; gear: number; flaps: number; speedBrake: number; engineRunning: boolean; onWater: boolean;
  controls: { brake: number; parkingBrake: boolean; autopilot: boolean };
}
/** The status chips of the lower-left panel in display order. `blink` = current phase of the transit flash. */
export function hudChips(s: ChipState, info: Pick<AircraftInfo, 'retractableGear' | 'floats'>, blink: boolean): HudChip[] {
  const gearUp = s.gear < 0.02, gearDn = s.gear > 0.98;
  const gearOn = (info.retractableGear || info.floats) && !(gearUp && !info.retractableGear);
  const a320 = s.id === 'a320';
  const out: HudChip[] = [
    { id: 'gear', text: GEAR_LABELS[gearDn ? 0 : gearUp ? 1 : 2], variants: GEAR_LABELS, color: gearDn ? 'gn' : gearUp ? 'fg' : 'am', on: gearOn, flash: !gearUp && !gearDn && blink },
    a320
      ? { id: 'flaps', text: A320_FLAP_LABELS[Math.max(0, Math.min(5, Math.round(s.flaps * 5)))], variants: A320_FLAP_LABELS, color: 'fg', on: s.flaps > 0.02, flash: false }
      : { id: 'flaps', text: `KLAPPEN ${Math.round(Math.max(0, Math.min(1, s.flaps)) * 100)} %`, variants: ['KLAPPEN 100 %'], color: 'fg', on: s.flaps > 0.02, flash: false },
    { id: 'brake', text: 'BREMSE', variants: [], color: 'am', on: s.controls.brake > 0.05 || s.controls.parkingBrake, flash: false },
    { id: 'speedbrake', text: 'LUFTBR.', variants: [], color: 'am', on: s.speedBrake > 0.05, flash: false },
    { id: 'ap', text: AP_LABELS[s.controls.autopilot ? 0 : 1], variants: AP_LABELS, color: 'cy', on: s.controls.autopilot, flash: false },
    { id: 'engine', text: ENGINE_LABELS[s.engineRunning ? 0 : 1], variants: ENGINE_LABELS, color: s.engineRunning ? 'gn' : 'am', on: true, flash: false },
  ];
  // floatplanes always show the chip (lit on water), so the panel does not change size on touchdown
  if (info.floats || s.onWater) out.push({ id: 'water', text: 'WASSER', variants: [], color: 'cy', on: s.onWater, flash: false });
  return out;
}
