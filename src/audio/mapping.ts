// Pure parameter-mapping math for the audio system (no WebAudio, unit-tested).
export const SPEED_OF_SOUND = 340;

export const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Gaussian bump centred on c with width w. */
export const bump = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));
export const dbToGain = (db: number) => Math.pow(10, db / 20);

export type EngineKind = 'turboprop' | 'jet' | 'piston' | 'turbofan';
export function engineKindFor(id: string): EngineKind {
  return id === 'pc21' ? 'turboprop' : id === 'fa18' ? 'jet' : id === 'a320' ? 'turbofan' : 'piston';
}
export const hasRetractableGear = (id: string) => id === 'pc21' || id === 'fa18' || id === 'a320';

// ---------------------------------------------------------------- engine frequencies
/** Blade-pass frequency (Hz). */
export const bladePassHz = (rpm: number, blades: number) => (Math.max(0, rpm) / 60) * blades;
/** 4-stroke firing frequency (Hz): each cylinder fires every second revolution. */
export const pistonFiringHz = (rpm: number, cylinders = 4) => (Math.max(0, rpm) / 60) * (cylinders / 2);
/** Gas generator / compressor whine fundamental (Hz) for normalised engine speed n. */
export const turbineWhineHz = (n: number, base: number, span: number) => base + span * clamp01(n);
/** Loudness curve of a turbine with n. */
export const turbineLevel = (n: number, power = 2) => Math.pow(clamp01(n), power);
/** Prop buzz / thrash loudness grows with torque (throttle) but never vanishes while spinning. */
export const propLoudness = (thr: number, rpm: number, ratedRpm: number) =>
  (0.3 + 0.7 * clamp01(thr)) * clamp01(rpm / (ratedRpm * 0.35));
/** Idle lumpiness of a piston engine: 1 at <= 800 rpm, ~0 at cruise. */
export const pistonLumpiness = (rpm: number) => 1 - smoothstep(750, 1500, rpm);

// ---------------------------------------------------------------- propagation
/**
 * Doppler pitch factor f'/f. `listenerToward` = listener velocity component toward the source,
 * `sourceAway` = source velocity component away from the listener (both m/s).
 */
export function dopplerFactor(listenerToward: number, sourceAway: number, c = SPEED_OF_SOUND): number {
  const num = c + listenerToward;
  const den = Math.max(c * 0.12, c + sourceAway); // never singular (supersonic approach is clamped)
  return clamp(num / den, 0.5, 2);
}
/** Doppler factor from world vectors (positions + velocities). Returns [factor, distance]. */
export function dopplerFromVectors(
  lp: ArrayLike<number>, lv: ArrayLike<number>, sp: ArrayLike<number>, sv: ArrayLike<number>, out: [number, number] = [1, 0],
): [number, number] {
  const dx = sp[0] - lp[0], dy = sp[1] - lp[1], dz = sp[2] - lp[2];
  const d = Math.hypot(dx, dy, dz);
  if (d < 1) { out[0] = 1; out[1] = d; return out; }
  const ux = dx / d, uy = dy / d, uz = dz / d;
  const vl = lv[0] * ux + lv[1] * uy + lv[2] * uz;
  const vs = sv[0] * ux + sv[1] * uy + sv[2] * uz;
  out[0] = dopplerFactor(vl, vs); out[1] = d;
  return out;
}
/** Inverse-distance attenuation beyond `ref`, with a slightly steeper rolloff. */
export function distanceGain(d: number, ref = 60, rolloff = 1.15): number {
  return d <= ref ? 1 : Math.pow(ref / d, rolloff);
}
/** Air absorption: low-pass cutoff (Hz) vs distance. */
export function absorptionCutoff(d: number): number {
  return clamp(22000 / (1 + Math.max(0, d) / 650), 350, 20000);
}
/** Time (s) for sound to travel distance d, clamped for gameplay. */
export const propagationDelay = (d: number, maxDelay = 20) => clamp(d / SPEED_OF_SOUND, 0, maxDelay);

/** Equal-power crossfade between interior (0..1) and exterior versions. */
export function interiorExteriorMix(interior: number): { int: number; ext: number } {
  const i = clamp01(interior);
  return { int: Math.sin((i * Math.PI) / 2), ext: Math.cos((i * Math.PI) / 2) };
}
export const isInterior = (cameraMode: string | undefined, occupied: boolean, charMode: string | undefined) =>
  cameraMode === 'cockpit' && occupied && (charMode === undefined || charMode === 'aircraft');

/**
 * Jet nozzle directivity. `cosAft` = cosine between the aircraft's aft axis and the direction from the
 * aircraft to the listener (1 = directly behind). Front is ~10 dB quieter and duller.
 */
export function nozzleDirectivity(cosAft: number, out = { gain: 1, cut: 1 }) {
  const t = clamp01((1 + cosAft) / 2);
  out.gain = 0.3 + 0.7 * Math.pow(t, 1.4);
  out.cut = 0.45 + 0.55 * t;
  return out;
}
/** Propeller aircraft: slightly louder in the plane of / ahead of the prop. */
export function propDirectivity(cosAft: number) {
  return 0.75 + 0.25 * (1 - Math.abs(cosAft));
}

// ---------------------------------------------------------------- airframe
export const dynamicPressure = (rho: number, tas: number) => 0.5 * rho * tas * tas;
/** Wind roar: gain & low-pass cutoff vs dynamic pressure / speed. */
export function windRoar(q: number, tas: number) {
  return { gain: Math.pow(clamp01(q / 18000), 0.75), cutoff: clamp(220 + tas * 16, 220, 7000) };
}
/** Gear / flap / speedbrake induced rumble (0..1). Extended gear counts fully only once out of the wells. */
export function airframeRumble(gear: number, flaps: number, speedBrake: number, q: number) {
  const base = 0.55 * smoothstep(0.05, 0.6, gear) + 0.35 * clamp01(flaps) + 0.7 * clamp01(speedBrake);
  return clamp01(base) * clamp01(q / 9000);
}
export const buffetGain = (buffet: number) => Math.pow(clamp01(buffet), 1.3);
export const buffetRateHz = (buffet: number) => 6 + 9 * clamp01(buffet);
/** Transonic rumble centred just below Mach 1. */
export const transonicRumble = (mach: number) => bump(mach, 0.99, 0.09);
/** Anti-g straining intensity: 0 below 5 g, 1 by ~8 g. Uses |g|. */
export const gStrain = (g: number) => smoothstep(4.8, 8, Math.abs(g));
export const gBreathInterval = (strain: number) => lerp(2.4, 1.1, clamp01(strain));
export const creakRate = (gAbs: number) => smoothstep(3, 8, gAbs) * 0.9;
/** Canopy rain patter (0..1) in the cockpit. */
export const canopyRain = (precip: number, tas: number) => clamp01(precip) * clamp01(0.25 + tas / 90);
/** In-cloud: how strongly to colour the wind (density 0..1). */
export const cloudMuffle = (density: number) => clamp01(density * 1.6);
export const cloudBumpRate = (density: number, turbulence: number) => clamp01(density) * (0.15 + clamp01(turbulence) * 1.1);

// ---------------------------------------------------------------- warnings
export interface WarnInput {
  id: string; onGround: boolean; stalled: boolean; buffet: number; gear: number; flaps: number;
  throttle: number; agl: number; verticalSpeed: number; overspeed: boolean; engineRunning: boolean; occupied: boolean;
}
export const STALL_ON = 0.12, STALL_OFF = 0.06;
/** Stall warning with hysteresis. */
export function stallWarning(w: Pick<WarnInput, 'onGround' | 'stalled' | 'buffet' | 'occupied'>, wasOn: boolean): boolean {
  if (w.onGround || !w.occupied) return false;
  return w.stalled || w.buffet > (wasOn ? STALL_OFF : STALL_ON);
}
export const stallHornFreq = (buffet: number) => lerp(390, 520, clamp01(buffet * 1.5));
/** Gear-not-down warning (retractable gear only). */
export function gearWarning(w: WarnInput): boolean {
  if (!hasRetractableGear(w.id) || w.onGround || !w.occupied) return false;
  if (w.gear > 0.95) return false;
  return w.agl < 260 && w.verticalSpeed < 3 && (w.throttle < 0.25 || w.flaps > 0.6);
}
export const overspeedWarning = (w: Pick<WarnInput, 'overspeed' | 'occupied'>) => w.overspeed && w.occupied;
/** Low-fuel caution threshold (fraction of capacity). */
export const LOW_FUEL_FRAC = 0.1;
export const lowFuel = (fuel: number, cap: number) => cap > 0 && fuel / cap < LOW_FUEL_FRAC && fuel > 0;

// ---------------------------------------------------------------- ground & water
export type Surface = 'asphalt' | 'grass' | 'snow' | 'metal' | 'cabin' | 'water' | 'rock';
export interface SurfaceProfile { rollGain: number; rollCut: number; rumble: number; stepGain: number; stepCut: number; crunch: number }
export const SURFACES: Record<Surface, SurfaceProfile> = {
  asphalt: { rollGain: 0.35, rollCut: 1800, rumble: 0.5, stepGain: 0.5, stepCut: 3200, crunch: 0 },
  grass:   { rollGain: 0.55, rollCut: 900, rumble: 0.9, stepGain: 0.35, stepCut: 1800, crunch: 0 },
  snow:    { rollGain: 0.4, rollCut: 1300, rumble: 0.5, stepGain: 0.6, stepCut: 4500, crunch: 1 },
  metal:   { rollGain: 0.3, rollCut: 2500, rumble: 0.4, stepGain: 0.75, stepCut: 2600, crunch: 0 },
  cabin:   { rollGain: 0.2, rollCut: 1500, rumble: 0.3, stepGain: 0.4, stepCut: 1500, crunch: 0 },
  water:   { rollGain: 0, rollCut: 1000, rumble: 0, stepGain: 0.3, stepCut: 900, crunch: 0 },
  rock:    { rollGain: 0.5, rollCut: 1600, rumble: 1, stepGain: 0.65, stepCut: 3000, crunch: 0.3 },
};
/** Guess the ground surface: snow above the snow line, otherwise `fallback`. */
export function guessSurface(alt: number, snowLine: number, snowAmount: number, fallback: Surface = 'grass'): Surface {
  return snowAmount > 0.25 && alt > snowLine ? 'snow' : fallback;
}
/** Tyre roll loudness (0..1) from ground speed and the nose/main wheel compression. */
export function tyreRoll(groundSpeed: number, compression: number) {
  const sp = smoothstep(0.5, 45, groundSpeed);
  return sp * (compression > 0.01 ? 1 : 0);
}
/** Cutoff multiplier grows with speed. */
export const tyreRollCutoff = (groundSpeed: number, base: number) => base * (0.5 + clamp01(groundSpeed / 60));
/** Touchdown screech intensity from sink rate (m/s, positive down) and wheel spin-up deficit (0..1). */
export function touchdownScreech(sinkRate: number, spinDeficit: number) {
  return clamp01(clamp01(sinkRate / 3.5) * 0.6 + clamp01(spinDeficit) * 0.55) * (sinkRate > 0.15 || spinDeficit > 0.2 ? 1 : 0);
}
/** Oleo knock / thump loudness from sink rate. */
export const touchdownThump = (sinkRate: number) => clamp01(sinkRate / 4.5);
export const brakeSqueal = (brake: number, groundSpeed: number) => clamp01((brake - 0.45) * 2) * smoothstep(0.5, 4, groundSpeed) * (1 - smoothstep(14, 30, groundSpeed));
/** Wheel spin-up deficit: how far wheel surface speed lags ground speed (0..1). */
export function spinDeficit(wheelOmega: number, wheelRadius: number, groundSpeed: number) {
  if (groundSpeed < 5) return 0;
  return clamp01(1 - (Math.abs(wheelOmega) * wheelRadius) / groundSpeed);
}
/** Float water noise: hiss (planing) and gurgle (displacement). */
export function floatWater(speed: number, immersion: number, onWater: boolean) {
  if (!onWater) return { hiss: 0, gurgle: 0, slapRate: 0 };
  const sp = smoothstep(1, 22, speed);
  const hiss = sp * (0.35 + 0.65 * smoothstep(0, 0.5, immersion)) * (1 - 0.35 * smoothstep(35, 60, speed));
  const gurgle = clamp01(immersion) * smoothstep(0.3, 4, speed) * (1 - smoothstep(10, 20, speed)) * 0.9;
  const slapRate = sp * 6 * clamp01(immersion + 0.2);
  return { hiss, gurgle, slapRate };
}
export const lappingGain = (speed: number, onWater: boolean) => (onWater ? 1 - smoothstep(0.5, 4, speed) : 0);

// ---------------------------------------------------------------- ambience / world
/** Sun elevation (sine) from env.sunDir.y. */
export const isDay = (sunY: number) => sunY > 0.06;
export const isDusk = (sunY: number) => sunY < 0.12 && sunY > -0.3;
/** Spring/summer = about 20 Mar .. 20 Sep. */
export const isWarmSeason = (doy: number) => doy >= 80 && doy <= 265;
export const isSummer = (doy: number) => doy >= 140 && doy <= 255;
export function birdActivity(sunY: number, doy: number, alt: number, precip: number, windSpeed: number) {
  if (!isDay(sunY) || !isWarmSeason(doy)) return 0;
  return (1 - smoothstep(1100, 1800, alt)) * (1 - smoothstep(0.1, 0.5, precip)) * (1 - smoothstep(6, 12, windSpeed)) * (0.5 + 0.5 * smoothstep(0.06, 0.3, sunY));
}
export const cowbellActivity = (sunY: number, doy: number, alt: number, precip: number) =>
  !isDay(sunY) || !isSummer(doy) ? 0 : smoothstep(900, 1100, alt) * (1 - smoothstep(2100, 2400, alt)) * (1 - smoothstep(0.2, 0.7, precip));
export const cricketActivity = (sunY: number, doy: number, alt: number, precip: number) =>
  !isSummer(doy) || !isDusk(sunY) ? 0 : (1 - smoothstep(1000, 1500, alt)) * (1 - smoothstep(0.1, 0.4, precip));
/** Mountain wind bed level (0..1) from wind speed and altitude. */
export const mountainWind = (windSpeed: number, alt: number, gust: number) =>
  clamp01(0.1 + windSpeed / 22 + smoothstep(1200, 3500, alt) * 0.25) * (1 + 0.35 * clamp01(gust));
export const rainLevel = (precip: number) => Math.pow(clamp01(precip), 0.8);
export function thunderPossible(precip: number, coverage: number) { return precip > 0.6 && coverage > 0.8; }
/** Mean seconds between lightning strikes. */
export const thunderInterval = (precip: number) => lerp(60, 14, clamp01((precip - 0.6) / 0.4));
/** Number of church bell strikes at an hour (0..24). */
export const churchStrikes = (hour: number) => (hour % 12 === 0 ? 12 : hour % 12);
/** Ambience (outdoor bed) level: loud when engine quiet or listener on foot. */
export function ambienceLevel(engineN: number, interior: number, onFoot: boolean) {
  if (onFoot) return 1;
  return (1 - 0.85 * smoothstep(0.05, 0.5, engineN)) * lerp(1, 0.35, interior);
}

// ---------------------------------------------------------------- character
export type CharMode = 'aircraft' | 'onfoot' | 'freefall' | 'canopy' | 'swimming';
export function freefallWind(speed: number) {
  const k = clamp01(speed / 60);
  return { gain: Math.pow(k, 1.1), cutoff: lerp(350, 5200, k), buzz: smoothstep(25, 60, speed) };
}
export const canopyWind = (speed: number) => 0.06 + 0.12 * clamp01(speed / 20);
export const landingThud = (impactSpeed: number) => clamp01(impactSpeed / 9);
export const footstepInterval = (speed: number) => clamp(0.9 / Math.max(0.5, speed) * 1.1, 0.25, 0.7);
export const swimSplashInterval = (speed: number) => clamp(1.2 / Math.max(0.3, speed), 0.35, 1.2);

// ---------------------------------------------------------------- crash
export interface CrashSound {
  impact: number; boom: number; fire: boolean; fireball: number; debris: number; water: boolean;
}
export function crashSound(normalSpeed: number, fuel: number, water: boolean): CrashSound {
  const impact = clamp01(normalSpeed / 60);
  const fireball = water ? 0 : clamp01((fuel - 4) / 160) * smoothstep(8, 30, normalSpeed);
  return { impact: 0.3 + 0.7 * impact, boom: 0.4 + 0.6 * impact, fire: fireball > 0.02 || (!water && normalSpeed > 25 && fuel > 5), fireball, debris: 0.3 + 0.7 * impact, water };
}
/** Fire crackle gain vs distance to the wreck and time since the crash. */
export const fireGain = (d: number, age: number) => distanceGain(d, 25, 1.3) * Math.exp(-Math.max(0, age) / 140);

// ---------------------------------------------------------------- A320 / cabin / traffic
/** Thrust reverser active (inferred: throttle idle + braking, fast on the ground). */
export const reverserActive = (onGround: boolean, throttle: number, brake: number, groundSpeed: number) =>
  onGround && throttle < 0.05 && brake > 0.5 && groundSpeed > 30;
/** Fan buzz-saw loudness: appears above ~70% N1. */
export const buzzSaw = (n: number) => Math.pow(smoothstep(0.7, 1, n), 1.5);
/** CFM56 fan shaft frequency (Hz) from N1 fraction (5380 rpm max). */
export const fanShaftHz = (n: number) => (clamp01(n) * 5380) / 60;
/** Fan blade-pass frequency (36 blades). */
export const fanBladePassHz = (n: number) => fanShaftHz(n) * 36;
/** Spool-up howl from the rate of change of N1 (per second). */
export const spoolHowl = (dn: number) => clamp01(Math.max(0, dn) * 7);
/** APU runs on the ground with engines stopped (simplified). */
export const apuActive = (id: string, onGround: boolean, n: number, running: boolean) => id === 'a320' && onGround && !running && n < 0.1;
/**
 * Inside the fuselage? Body coordinates (x right, y up, z aft). Within 2 m of the axis and between nose and tail.
 */
export const insideFuselage = (bx: number, by: number, bz: number) => Math.hypot(bx, by) < 2 && bz > -17 && bz < 19.5;
/** Cabin engine drone level by body z (louder aft of the wing, wing at z ~ 0). */
export const cabinDrone = (bz: number) => 0.25 + 0.6 * smoothstep(-6, 9, bz);
export type TrafficKind = 'jet' | 'heli' | 'prop' | null;
export function trafficKind(type: string): TrafficKind {
  const t = type.toLowerCase();
  if (/heli|rescue/.test(t)) return 'heli';
  if (/airliner|a320|fa18|jet|b7/.test(t)) return 'jet';
  if (/balloon|paraglid|glider/.test(t)) return null;
  return 'prop';
}
/** Traffic loudness vs distance (aircraft are heard from a few km). */
export const trafficGain = (d: number, kind: TrafficKind) => (kind === null || d > 9000 ? 0 : distanceGain(d, kind === 'jet' ? 500 : 200, 1.25));
