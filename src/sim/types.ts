// Contract between flight dynamics, input, aircraft visuals, cockpit, HUD and audio.
import type { Quat, Vec3 } from '../core/math';

/** 'a320' = Airbus A320-200 airliner (twin CFM56, fly-by-wire). 'c172f' = Cessna 172 on amphibious floats (seaplane: takes off from / lands on lakes, wheels for runways). */
export type AircraftId = 'pc21' | 'fa18' | 'c172' | 'c172f' | 'a320';

/** Pilot inputs after device mapping (input system writes, flight model reads). */
export interface ControlInput {
  /** Stick: -1 (nose down / left) .. +1 (nose up / right). */
  pitch: number;
  roll: number;
  /** Rudder pedals: -1 left .. +1 right. On the ground also nose-wheel steering. */
  yaw: number;
  /** 0..1. For the jet, > 0.9 engages afterburner progressively. */
  throttle: number;
  /** Pitch trim -1..1. */
  trim: number;
  /** Flap lever 0..1 (detents are per aircraft). */
  flaps: number;
  /** Gear lever: true = down. */
  gearDown: boolean;
  /** Wheel brakes 0..1 and parking brake. */
  brake: number;
  parkingBrake: boolean;
  /** Speed brake / spoilers 0..1. */
  speedBrake: number;
  /** Engine master / ignition. */
  engineOn: boolean;
  /** Lights. */
  navLights: boolean;
  landingLights: boolean;
  strobes: boolean;
  /** Autopilot: hold heading/altitude captured at engagement. */
  autopilot: boolean;
}

/** Full state of the simulated aircraft, updated by the flight model each frame. */
export interface AircraftState {
  id: AircraftId;
  /** World position of the aircraft reference point (CG), metres. */
  position: Vec3;
  /** Body -> world. Body axes: +X right wing, +Y up, -Z nose. */
  orientation: Quat;
  /** World-frame velocity of the CG (m/s). */
  velocity: Vec3;
  /** Body-frame angular velocity (rad/s): x = pitch-up rate, y = yaw-left rate, z = roll-left rate (right-hand rule about body axes). */
  angularVelocity: Vec3;
  /** Body-frame linear acceleration felt by the pilot, in g (y = 1 in level flight). */
  gForce: Vec3;

  // ---- derived air data
  /** Indicated / true airspeed (m/s), Mach number. */
  ias: number;
  tas: number;
  mach: number;
  groundSpeed: number;
  /** Altitude AMSL (m), height of the lowest wheel above ground (m), vertical speed (m/s). */
  altitude: number;
  agl: number;
  verticalSpeed: number;
  /** Radians. heading 0..2PI (0 = north), pitch up +, roll right +. */
  heading: number;
  pitch: number;
  roll: number;
  /** Angle of attack and sideslip (rad). */
  aoa: number;
  sideslip: number;
  /** Local air: wind at aircraft (world m/s), static air temperature (K), density (kg/m3). */
  windAtAircraft: Vec3;
  airDensity: number;

  // ---- engine / systems
  /** Actual thrust lever position after lag 0..1 and afterburner 0..1. */
  throttle: number;
  afterburner: number;
  /** Engine speed 0..1 (N1 / torque fraction) and propeller RPM (0 for jets). */
  engineN: number;
  propRpm: number;
  /** Total thrust (N), fuel mass (kg), fuel flow (kg/s), fuel capacity (kg). */
  thrust: number;
  fuel: number;
  fuelFlow: number;
  fuelCapacity: number;
  engineRunning: boolean;

  // ---- surfaces (actual deflections after actuator lag), radians unless noted
  aileronLeft: number;
  aileronRight: number;
  elevator: number;
  rudder: number;
  /** 0..1 */
  flaps: number;
  /** 0 = up, 1 = down & locked. */
  gear: number;
  speedBrake: number;
  /** Per wheel (nose/tail, left main, right main): strut compression 0..1 and wheel rotation angle (rad). */
  gearCompression: [number, number, number];
  wheelRotation: [number, number, number];
  /** Nose wheel steering angle (rad). */
  steering: number;

  // ---- flags
  onGround: boolean;
  /** True while floats/hull are in contact with water. */
  onWater: boolean;
  /** Water rudder / float immersion 0..1 (0 = airborne, 1 = displacement taxi; ~0.2 on the step). */
  floatImmersion: number;
  stalled: boolean;
  /** 0..1 stall warning / buffet intensity. */
  buffet: number;
  overspeed: boolean;
  crashed: boolean;
  /**
   * Set once at the moment of a crash (null otherwise). The destruction system
   * uses it to break the airframe apart; the flight model freezes afterwards.
   */
  crash: CrashInfo | null;
  /** False after the pilot has bailed out / left the aircraft (controls are then ignored, engine keeps its state). */
  occupied: boolean;
  /** Echo of current inputs (for cockpit animation). */
  controls: ControlInput;
}

/** Static description used by HUD/cockpit (speeds in m/s). */
export interface AircraftInfo {
  id: AircraftId;
  name: string;
  /** Stall (clean), stall (landing config), best climb, never exceed, max gear, max flaps. */
  vs: number;
  vs0: number;
  vy: number;
  vne: number;
  vle: number;
  vfe: number;
  /** Approach speed and rotation speed. */
  vapp: number;
  vr: number;
  maxG: number;
  minG: number;
  hasAfterburner: boolean;
  hasPropeller: boolean;
  retractableGear: boolean;
  /** Has floats (can operate from water). */
  floats: boolean;
  /** Pilot eye position in body coordinates (m). */
  eyePoint: [number, number, number];
  /** Wheel contact points in body coordinates when fully extended (nose, left main, right main). */
  wheels: [[number, number, number], [number, number, number], [number, number, number]];
  /** Overall dimensions (m): wingspan, length, height. */
  span: number;
  length: number;
  height: number;
}

/** Why the airframe was lost (UI hint texts). */
export type CrashCause = 'terrain' | 'water' | 'gearDownWaterLanding' | 'ditching' | 'sinking';

export interface CrashInfo {
  /** Reason of the crash; 'gearDownWaterLanding' = amphibian put down on water with the wheels extended (flipped over). */
  cause?: CrashCause;
  /** Sim time (s) of the impact. */
  time: number;
  /** World position of the first hull contact and surface normal there. */
  point: [number, number, number];
  normal: [number, number, number];
  /** World velocity (m/s) and body angular velocity (rad/s) of the airframe just before impact. */
  velocity: [number, number, number];
  angularVelocity: [number, number, number];
  /** Impact speed along the surface normal (m/s) and whether the surface was water. */
  normalSpeed: number;
  water: boolean;
  /** Fuel on board (kg) – drives fireball size. */
  fuel: number;
}

export function defaultControls(): ControlInput {
  return { pitch: 0, roll: 0, yaw: 0, throttle: 0, trim: 0, flaps: 0, gearDown: true, brake: 0, parkingBrake: false, speedBrake: 0, engineOn: true, navLights: true, landingLights: false, strobes: true, autopilot: false };
}

/** Service key under which the active player aircraft is published: engine.services.get(PLAYER_SERVICE) as PlayerService. */
export const PLAYER_SERVICE = 'player';
export interface PlayerService {
  readonly state: AircraftState;
  readonly info: AircraftInfo;
  readonly controls: ControlInput;
  /** Teleport: position (world), heading (rad), speed (m/s); onGround places the wheels on the terrain. */
  reset(opts: { position: ArrayLike<number>; heading: number; speed: number; onGround: boolean; aircraft?: AircraftId }): void;
  /** Incremented by every reset(): UI / destruction close stale crash screens and per-flight statistics when it changes. */
  readonly resetCount?: number;
  /**
   * True after an on-ground reset() until the surface below the aircraft is stable (or a timeout): the aircraft is
   * frozen (no integration, crash-immune) at the requested place, at rest. The UI need not hold the sim itself.
   */
  readonly placementPending?: boolean;
}
