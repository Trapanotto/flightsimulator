// Exterior lights of an aircraft as deferred local lights (src/render/lighting/localLights): landing / taxi spots
// that light the runway and the airframe, nav / strobe / beacon points that tint the wing tips, fins and apron.
//
// One ExteriorLightRig per drawn aircraft: it registers at most MAX_RIG_LIGHTS LocalLight objects once (from the
// model's LightDefs) and moves / switches them every frame from the part world matrices – the same matrices and the
// same flash clock (frame.time) as the emissive lamp sprites, so the light on the ground blinks exactly with the
// visible strobe. dispose() unregisters everything (instance removed / aircraft changed).
//
// Switch logic (shared with the sprites, lightSwitchedOn()): nav / formation / logo ← controls.navLights,
// strobes ← controls.strobes, beacon ← engine master or running engine, landing ← controls.landingLights,
// taxi ← landing switch with the gear down & locked. Everything is dark after a crash, with the electrics off
// (engine master off and engine stopped) or while the lamp's part is destroyed / hidden. Gear-mounted lamps only
// burn with the gear down. In the cockpit view only the spots stay (the points have no shadows and would light the
// cockpit / cabin interior through the airframe).
import { createLocalLight, registerLocalLight, type LocalLight } from '../../render/lighting/localLights';
import type { AircraftState } from '../../sim/types';
import type { AircraftModel, LightDef } from '../lib/model';
import type { M4 } from '../lib/xform';

/** Upper bound of local lights per aircraft (the lighting pass shades 16 in total). */
export const MAX_RIG_LIGHTS = 10;

/**
 * Photometry of the local lights (cd, cone half-angles rad, range m) – the emissive lamp bodies / sprites are separate
 * and carry the full lamp intensity (`lampCd`, spriteCandela).
 *
 * Point lamps (nav / strobe / beacon): `intensity` is the effective intensity towards the own airframe and the
 * ground right below, not the peak. Their vertical distribution is concentrated within ±10–30° of the horizon
 * (FAR 25.1389 / 25.1401: ≤ 5–10 % of the peak beyond ±30–75°) and the housing / fin shades everything below
 * the lamp, so the fin, fuselage spine and the apron under it only see a few per cent of the peak – and the night
 * exposure (≈ 500–1500) plus the ×12 lamp boost would otherwise turn a 150 cd beacon into a red flood light. The
 * short range keeps the reflex to a few metres: a faint coloured tint of the skin, only while the lamp flashes.
 */
export const LOCAL_LIGHT_SPECS = {
  landing: { intensity: 100_000, innerAngle: 0.08, outerAngle: 0.2, range: 550, color: [1, 0.95, 0.85] },
  /** Airliner landing lights: larger lamps, longer throw. */
  landingHeavy: { intensity: 160_000, innerAngle: 0.08, outerAngle: 0.2, range: 650, color: [1, 0.95, 0.85] },
  taxi: { intensity: 40_000, innerAngle: 0.15, outerAngle: 0.35, range: 300, color: [1, 0.93, 0.82] },
  taxiHeavy: { intensity: 50_000, innerAngle: 0.15, outerAngle: 0.35, range: 300, color: [1, 0.93, 0.82] },
  navRed: { lampCd: 40, intensity: 1.5, range: 3, color: [1, 0.05, 0.03] },
  navGreen: { lampCd: 40, intensity: 1.5, range: 3, color: [0.05, 1, 0.3] },
  navWhite: { lampCd: 40, intensity: 1.5, range: 3, color: [1, 0.97, 0.9] },
  strobe: { lampCd: 2000, intensity: 12, range: 6, color: [0.92, 0.95, 1] },
  beacon: { lampCd: 150, intensity: 5, range: 3.5, color: [1, 0.05, 0.02] },
} as const;

/**
 * Lamp intensity (cd, peak / on-axis) and glare gain of the visible lamp sprite of a LightDef. The sprites carry
 * the real photometry (E = I / d² at the eye); the landing / taxi beam falls off off-axis (spriteBeamFactor).
 */
export function spriteCandela(l: LightDef, heavy: boolean): { cd: number; glare: number } {
  switch (l.type) {
    case 'nav': return { cd: LOCAL_LIGHT_SPECS.navRed.lampCd, glare: 0.8 };
    case 'strobe': return { cd: LOCAL_LIGHT_SPECS.strobe.lampCd, glare: 1.3 };
    case 'beacon': return { cd: LOCAL_LIGHT_SPECS.beacon.lampCd, glare: 1.0 };
    case 'landing': return { cd: heavy ? LOCAL_LIGHT_SPECS.landingHeavy.intensity : LOCAL_LIGHT_SPECS.landing.intensity, glare: 1.2 };
    case 'taxi': return { cd: /turnoff/i.test(l.name) ? 20_000 : heavy ? LOCAL_LIGHT_SPECS.taxiHeavy.intensity : LOCAL_LIGHT_SPECS.taxi.intensity, glare: 1.1 };
    case 'logo': return { cd: 400, glare: 0.7 };
    // formation strips (a few cd) vs. wing inspection lamps (A320)
    default: return l.intensity > 20 ? { cd: 400, glare: 0.8 } : { cd: 2, glare: 0.4 };
  }
}
/**
 * Off-axis factor of a landing / taxi lamp seen at cos(angle) from its beam axis: beam core + a small spill from the
 * reflector rim that dies out at 55° off-axis (the lamp sits recessed in the leading edge / cowling). Behind the lamp (seen from the side / chase view) the housing and the
 * wing hide it completely – no glow.
 */
export function spriteBeamFactor(type: 'landing' | 'taxi', cosA: number): number {
  const sp = type === 'landing' ? LOCAL_LIGHT_SPECS.landing : LOCAL_LIGHT_SPECS.taxi;
  const c0 = Math.cos(sp.outerAngle * 1.8), c1 = Math.cos(sp.innerAngle);
  const t = Math.min(1, Math.max(0, (cosA - c0) / (c1 - c0)));
  const u = Math.min(1, Math.max(0, (cosA - Math.cos(55 * Math.PI / 180)) / (Math.cos(30 * Math.PI / 180) - Math.cos(55 * Math.PI / 180))));
  return 0.003 * u * u * (3 - 2 * u) + (1 - 0.003) * t * t * (3 - 2 * t);
}

/** Landing-light beam pitch below the fuselage datum (rad). */
export const LANDING_TILT = (7 * Math.PI) / 180;

/** Minimal view of an AircraftInstance the rig needs (lets tests drive it without GL). */
export interface LightRigHost {
  readonly world: ArrayLike<M4>;
  /** Effective part visibility (> 0 drawn) and part damage 0..1. */
  readonly effectiveVisibility: ArrayLike<number>;
  readonly damage: ArrayLike<number>;
  readonly visible: boolean;
  readonly interior: boolean;
}

/** Electrical power for the lights: battery / generator master (engine master switch) or a running engine. */
export function electricsOn(s: AircraftState): boolean {
  return !!s.controls?.engineOn || s.engineRunning;
}

/** Switch state of a light type (before flash pattern / damage), shared by sprites and local lights. */
export function lightSwitchedOn(type: LightDef['type'], s: AircraftState): boolean {
  if (s.crashed || !electricsOn(s)) return false;
  const c = s.controls;
  switch (type) {
    case 'nav': case 'formation': case 'logo': return !!c?.navLights;
    case 'strobe': return !!c?.strobes;
    case 'beacon': return !!c?.engineOn || s.engineRunning;
    case 'landing': return !!c?.landingLights;
    case 'taxi': return !!c?.landingLights && s.gear > 0.95;
  }
  return false;
}

/** Flash / pulse factor 0..1 of a light at time t (s) – identical for the emissive sprite and the local light. */
export function lightPulse(l: Pick<LightDef, 'pattern' | 'period' | 'phase'>, t: number): number {
  const per = l.period ?? 1;
  const f = (((t + (l.phase ?? 0)) % per) + per) % per;
  switch (l.pattern) {
    case 'strobe': return f < 0.05 ? 1 : 0;
    case 'double': return f < 0.05 || (f > 0.14 && f < 0.19) ? 1 : 0;
    // rotating / LED beacon: short flash (≈ 0.1 s FWHM at 1 Hz), dark in between
    case 'beacon': return Math.pow(Math.max(0, Math.cos((2 * Math.PI * f) / per)), 16);
    default: return 1;
  }
}

type SpecKey = keyof typeof LOCAL_LIGHT_SPECS;
interface Slot {
  light: LocalLight;
  /** LightDefs sharing this light (beacons top / bottom flash alternately: one light follows the brighter one). */
  defs: LightDef[];
  /** Model-space emission point per def (lamp position pushed slightly off the skin) and spot axis. */
  points: [number, number, number][];
  axes: [number, number, number][];
  peak: number;
  gearMounted: boolean[];
}

const norm3 = (v: readonly number[]): [number, number, number] => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/** Model-space beam axis of a landing light: azimuth of the lamp, pitched LANDING_TILT below the horizon. */
function landingAxis(d: readonly number[]): [number, number, number] {
  const h = Math.hypot(d[0], d[2]) || 1;
  const c = Math.cos(LANDING_TILT), s = Math.sin(LANDING_TILT);
  return [(d[0] / h) * c, -s, (d[2] / h) * c];
}

/** Lamp point pushed 6 cm off the skin (outboard at wing tips / fins, up or down for beacons, aft on the tail). */
function lampPoint(l: LightDef): [number, number, number] {
  const p = l.position;
  let o: number[];
  if (l.type === 'landing' || l.type === 'taxi') o = [0, 0, 0];
  else if (l.direction && l.type === 'nav') o = l.direction as number[];
  else if (Math.abs(p[0]) > 1) o = [Math.sign(p[0]), 0, 0];
  else if (l.type === 'beacon') o = [0, /bottom/i.test(l.name) ? -1 : 1, 0];
  else o = [0, 0, 1];
  const n = norm3(o), k = l.type === 'landing' || l.type === 'taxi' ? 0 : 0.06;
  return [p[0] + n[0] * k, p[1] + n[1] * k, p[2] + n[2] * k];
}

/** Which LightDefs get a local light, and with which photometry (≤ MAX_RIG_LIGHTS slots). */
export function planLocalLights(model: AircraftModel): { key: SpecKey; defs: LightDef[] }[] {
  const heavy = model.lights.some((l) => Math.abs(l.position[0]) > 12);
  const out: { key: SpecKey; defs: LightDef[] }[] = [];
  const of = (t: LightDef['type']) => model.lights.filter((l) => l.type === t);
  for (const l of of('landing')) out.push({ key: heavy ? 'landingHeavy' : 'landing', defs: [l] });
  // taxi: the main (forward) taxi lamp; turn-off lamps only as sprites (budget)
  const taxi = of('taxi').sort((a, b) => Math.abs(a.direction?.[0] ?? 0) - Math.abs(b.direction?.[0] ?? 0));
  if (taxi.length) out.push({ key: heavy ? 'taxiHeavy' : 'taxi', defs: [taxi[0]] });
  for (const l of of('nav')) {
    const tail = /tail/i.test(l.name);
    out.push({ key: tail ? 'navWhite' : l.position[0] < 0 ? 'navRed' : 'navGreen', defs: [l] });
  }
  for (const l of of('strobe')) out.push({ key: 'strobe', defs: [l] });
  const beacons = of('beacon');
  if (beacons.length) out.push({ key: 'beacon', defs: beacons });
  return out.slice(0, MAX_RIG_LIGHTS);
}

const GEAR_PART = /leg|slider|strut|gear/i;

export class ExteriorLightRig {
  readonly slots: Slot[] = [];
  private offs: (() => void)[] = [];

  constructor(readonly model: AircraftModel) {
    for (const { key, defs } of planLocalLights(model)) {
      const sp = LOCAL_LIGHT_SPECS[key];
      const spot = 'innerAngle' in sp;
      const light = createLocalLight(spot ? 'spot' : 'point', {
        color: [...sp.color], intensity: 0, range: sp.range, enabled: false,
        innerAngle: spot ? sp.innerAngle : undefined, outerAngle: spot ? sp.outerAngle : undefined,
        position: [0, 0, 0], direction: [0, 0, -1],
      });
      this.slots.push({
        light, defs, peak: sp.intensity,
        points: defs.map(lampPoint),
        axes: defs.map((d) => (d.type === 'landing' ? landingAxis(d.direction ?? [0, 0, -1]) : norm3(d.direction ?? [0, 0, -1]))),
        gearMounted: defs.map((d) => GEAR_PART.test(model.parts[d.part]?.name ?? '')),
      });
      this.offs.push(registerLocalLight(light));
    }
  }

  get lights(): LocalLight[] { return this.slots.map((s) => s.light); }

  /** Everything dark (no state / instance hidden). */
  off() { for (const s of this.slots) { s.light.enabled = false; s.light.intensity = 0; } }

  /** Move / switch the lights for this frame (`t` = the sprite flash clock, frame.time). */
  update(host: LightRigHost, s: AircraftState | null, t: number) {
    if (!s || !host.visible || this.offs.length === 0) { this.off(); return; }
    for (const slot of this.slots) {
      const L = slot.light;
      let best = -1, bestK = 0;
      for (let i = 0; i < slot.defs.length; i++) {
        const d = slot.defs[i];
        if (!lightSwitchedOn(d.type, s)) continue;
        if (host.effectiveVisibility[d.part] <= 0 || host.damage[d.part] > 0.6) continue;
        if (slot.gearMounted[i] && s.gear < 0.95) continue;
        if (host.interior && L.kind === 'point') continue;
        const k = lightPulse(d, t);
        if (k > bestK) { bestK = k; best = i; }
      }
      if (best < 0 || bestK <= 0.002) { L.enabled = false; L.intensity = 0; continue; }
      const m = host.world[slot.defs[best].part];
      const q = slot.points[best];
      const pos = L.position as number[], dir = L.direction as number[];
      pos[0] = m[0] * q[0] + m[4] * q[1] + m[8] * q[2] + m[12];
      pos[1] = m[1] * q[0] + m[5] * q[1] + m[9] * q[2] + m[13];
      pos[2] = m[2] * q[0] + m[6] * q[1] + m[10] * q[2] + m[14];
      const a = slot.axes[best];
      const dx = m[0] * a[0] + m[4] * a[1] + m[8] * a[2], dy = m[1] * a[0] + m[5] * a[1] + m[9] * a[2], dz = m[2] * a[0] + m[6] * a[1] + m[10] * a[2];
      const dl = Math.hypot(dx, dy, dz) || 1;
      dir[0] = dx / dl; dir[1] = dy / dl; dir[2] = dz / dl;
      L.intensity = slot.peak * bestK;
      L.enabled = true;
    }
  }

  /** Unregister all lights (idempotent). */
  dispose() {
    for (const off of this.offs) off();
    this.offs = [];
    this.off();
  }
}
