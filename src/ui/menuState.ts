// Menu flow: two clearly separated states (title screen and in-flight pause) plus the "end flight?" confirmation.
// Pure and unit-tested; the Menu class only renders what this module decides.
import type { AircraftId } from '../sim/types';
import { altUnit, altValue, formatDistance, formatDuration, formatHeading, normDeg, speedUnit, speedValue, type UnitSystem } from './units';

export type MenuMode = 'main' | 'pause';
export interface MenuFlow {
  /** 'main' = title screen (no flight), 'pause' = a flight is running and held. */
  mode: MenuMode;
  /** The "Flug beenden?" confirmation is open (only ever in pause mode). */
  confirmEnd: boolean;
}
export type MenuEvent =
  /** The menu opens; `started` says whether a flight is running. */
  | { type: 'open'; started: boolean }
  /** "Zum Hauptmenü" was pressed. */
  | { type: 'requestMain' }
  /** The confirmation was answered. */
  | { type: 'confirmEnd' }
  | { type: 'cancelEnd' }
  /** Escape; `sub` = a sub panel (not home) is shown, `crashed` = the paused flight has ended in a crash. */
  | { type: 'escape'; sub: boolean; crashed?: boolean };
/** What the caller has to do after a step. */
export type MenuEffect = 'none' | 'endFlight' | 'resume' | 'back';

export const MENU_START: MenuFlow = { mode: 'main', confirmEnd: false };

export function menuStep(s: MenuFlow, e: MenuEvent): { state: MenuFlow; effect: MenuEffect } {
  switch (e.type) {
    case 'open':
      return { state: { mode: e.started ? 'pause' : 'main', confirmEnd: false }, effect: 'none' };
    case 'requestMain':
      // only a running flight can be ended; the title screen is already the main menu
      return { state: s.mode === 'pause' ? { mode: 'pause', confirmEnd: true } : s, effect: 'none' };
    case 'cancelEnd':
      return { state: s.confirmEnd ? { ...s, confirmEnd: false } : s, effect: 'none' };
    case 'confirmEnd':
      if (!s.confirmEnd) return { state: s, effect: 'none' };
      return { state: { mode: 'main', confirmEnd: false }, effect: 'endFlight' };
    case 'escape':
      // innermost layer first: confirmation, then sub panel, then the pause itself; the title screen stays
      if (s.confirmEnd) return { state: { ...s, confirmEnd: false }, effect: 'none' };
      if (e.sub) return { state: s, effect: 'back' };
      // a crashed flight cannot be continued: Escape stays in the menu like on the title screen
      return { state: s, effect: s.mode === 'pause' && !e.crashed ? 'resume' : 'none' };
  }
}

export type CtaId = 'fly' | 'resume' | 'restart' | 'photo' | 'mainMenu';
export interface MenuScreen {
  /** Heading of the home panel and its sub line. */
  title: string; subtitle: string;
  /** Accessible name of the menu dialog. */
  dialogLabel: string;
  /** Buttons of the side column, the first one is the primary action. */
  cta: CtaId[];
}
export const CTA_LABEL: Record<CtaId, string> = {
  fly: 'Fliegen', resume: 'Weiterfliegen', restart: 'Neustart am Startpunkt', photo: 'Fotomodus', mainMenu: 'Zum Hauptmenü',
};

/** `crashed`: the paused flight has ended in a crash (no "Weiterfliegen", the restart is the primary action). */
export function menuScreen(mode: MenuMode, crashed = false): MenuScreen {
  if (mode !== 'pause') return { title: 'Willkommen', subtitle: 'Bereit zum Abflug', dialogLabel: 'Hauptmenü', cta: ['fly', 'photo'] };
  if (crashed) return { title: 'Abgestürzt', subtitle: 'Flug beendet', dialogLabel: 'Abgestürzt', cta: ['restart', 'photo', 'mainMenu'] };
  return { title: 'Pause', subtitle: 'Flug angehalten', dialogLabel: 'Pause', cta: ['resume', 'restart', 'photo', 'mainMenu'] };
}

// --------------------------------------------------------------------------- current flight (pause card)
/** Snapshot of the running flight for the pause screen (SI units). */
export interface FlightSnapshot {
  aircraft: AircraftId;
  /** Altitude AMSL and height above ground (m), indicated airspeed (m/s). */
  altitude: number; agl: number; ias: number;
  onGround: boolean; onWater: boolean; crashed: boolean;
  /** Nearest airfield: distance (m) and true bearing from the aircraft to it (rad); `runway` = id of the runway the aircraft stands on. */
  nearest: { icao: string; name: string; distance: number; bearing: number; runway?: string | null } | null;
  /** Flight time (s) and distance flown (m) of this flight. */
  time: number; distance: number;
  /** Label of the place this flight started from. */
  startLabel: string;
}

const COMPASS = ['nördlich', 'nordöstlich', 'östlich', 'südöstlich', 'südlich', 'südwestlich', 'westlich', 'nordwestlich'];
/** "nördlich" … for a direction in degrees (8 sectors). */
export function compassWord(deg: number): string {
  return COMPASS[Math.round(normDeg(deg) / 45) % 8];
}

/** Within this distance (m, 0.3 NM) of the airfield reference point the aircraft counts as being at the airfield. */
export const AT_FIELD_M = 556;

/** Runway-like record for runwayAt(). */
export interface RunwayLike { width: number; ends: readonly [{ id: string; pos: ArrayLike<number>; heading: number }, { id: string; pos: ArrayLike<number>; heading: number }] }
/**
 * Id of the runway the point (x, z) lies on, named by the direction the aircraft faces (heading in rad), or null.
 * The strip is the centreline between the thresholds, half the width plus `margin` metres to each side and beyond the ends.
 */
export function runwayAt(runways: readonly RunwayLike[], x: number, z: number, heading: number, margin = 15): string | null {
  for (const rw of runways) {
    const [a, b] = rw.ends;
    const dx = b.pos[0] - a.pos[0], dz = b.pos[2] - a.pos[2], len = Math.hypot(dx, dz);
    if (!(len > 0)) continue;
    const ux = dx / len, uz = dz / len;
    const along = (x - a.pos[0]) * ux + (z - a.pos[2]) * uz, across = Math.abs((x - a.pos[0]) * uz - (z - a.pos[2]) * ux);
    if (along < -margin || along > len + margin || across > rw.width / 2 + margin) continue;
    const off = (h: number) => Math.abs(((((heading - h) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
    return off(a.heading) <= off(b.heading) ? a.id : b.id;
  }
  return null;
}

/**
 * Where the aircraft is, relative to the nearest airfield. The compass word is the position of the aircraft as seen
 * from the airfield; the number is the course to fly to reach it (the opposite direction), and it is named as such:
 * "1,2 NM nordwestlich von LSZH Flughafen Zürich · Kurs zum Platz 154°". At the airfield itself:
 * "Auf LSZH Flughafen Zürich, Piste 16" (on a runway), "Auf …" (on the ground) or "Über …" (in the air).
 */
export function positionText(n: FlightSnapshot['nearest'], u: UnitSystem, onGround = false): string {
  if (!n) return 'Kein Flugplatz in der Nähe';
  const name = `${n.icao} ${n.name}`.trim();
  if (onGround && n.runway) return `Auf ${name}, Piste ${n.runway}`;
  if (n.distance < AT_FIELD_M) return `${onGround ? 'Auf' : 'Über'} ${name}`;
  const from = (n.bearing * 180) / Math.PI + 180;
  return `${formatDistance(n.distance, u)} ${compassWord(from)} von ${name} · Kurs zum Platz ${formatHeading(n.bearing)}°`;
}

/** Flight time for the pause and crash screens: seconds below one minute ("4 s"), otherwise like formatDuration. */
export function flightTimeText(sec: number): string {
  const s = Number.isFinite(sec) ? Math.max(0, Math.round(sec)) : 0;
  return s < 60 ? `${s} s` : formatDuration(s);
}

const thousands = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
/** Altitude line, e.g. "8 240 ft (3 100 ft über Grund)"; on the ground or water only the state. Rounded to 10 like the HUD. */
export function altitudeText(f: Pick<FlightSnapshot, 'altitude' | 'agl' | 'onGround' | 'onWater'>, u: UnitSystem): string {
  const step = 10;
  const r = (m: number) => thousands(Math.round(altValue(m, u) / step) * step);
  const amsl = `${r(f.altitude)} ${altUnit(u)}`;
  if (f.onWater) return `${amsl} · auf dem Wasser`;
  if (f.onGround) return `${amsl} · am Boden`;
  return `${amsl} (${r(Math.max(0, f.agl))} ${altUnit(u)} über Grund)`;
}
export function speedText(ias: number, u: UnitSystem): string {
  return `${Math.round(speedValue(Math.max(0, ias), u))} ${speedUnit(u)}`;
}

// --------------------------------------------------------------------------- time panel
/** Index of the quick-time chip that matches the clock (hours, wrap-around at 24 h), or -1. */
export function activeTimeChip(tod: number, chipHours: readonly number[], tolerance = 0.1): number {
  let best = -1, bd = Infinity;
  chipHours.forEach((t, i) => {
    const d = Math.abs((((tod - t) % 24) + 36) % 24 - 12);
    if (d <= tolerance && d < bd) { bd = d; best = i; }
  });
  return best;
}
