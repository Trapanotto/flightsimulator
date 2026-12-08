// Aircraft description types (data files in ./aircraft/*).
import type { AircraftId, AircraftInfo } from './types';
import type { Strip } from './aero';
import type { EngineDef } from './propulsion';

export type V3t = [number, number, number];

/** Fuselage / nacelle: axial drag (residual to match the published CD0), crossflow drag and slender-body lift. */
export interface BodyDef {
  /** point where cross-flow / body-lift forces act (forebody → destabilising) */
  pos: V3t;
  frontalArea: number;
  sideArea: number;
  planArea: number;
  /** slender-body normal-force factor (per frontal area, ×sin2α) */
  cnK: number;
}

export interface WheelDef {
  /** contact point with the strut fully extended, body coords */
  pos: V3t;
  travel: number;
  /** static compression as fraction of travel at the design weight (sets spring rate) */
  staticFrac: number;
  zetaComp: number;
  zetaExt: number;
  radius: number;
  /** max steering angle (rad) at low speed, 0 = castoring/fixed */
  steerMax: number;
  brake: boolean;
  mu: number;
  /** max braking friction with anti-skid (defaults to mu) */
  brakeMu?: number;
  /** sink rate (m/s, along the surface normal) above which the strut collapses */
  collapseSink: number;
}

export type HullKind = 'hull' | 'prop' | 'tipL' | 'tipR' | 'tail';
export interface HullPoint {
  pos: V3t;
  kind: HullKind;
  /** normal impact speed (m/s) that destroys the airframe at this point */
  crashSpeed: number;
}

/** One float (pontoon) split into sections along its keel. */
export interface FloatDef {
  x: number;
  /** keel points (body z, keel y) from bow to stern; a step is a discontinuity in y */
  keel: [number, number][];
  /** z of the step */
  stepZ: number;
  beam: number;
  deadrise: number;
  /** float depth from keel to deck */
  depth: number;
  sections: number;
}

/** Airbus-style normal law parameters (rad, m/s) */
export interface AirbusLawDef {
  pitchMax: number;
  pitchMin: number;
  /** body AoA limits: a number or one value per flap detent */
  alphaProt: number | number[];
  alphaFloor: number | number[];
  alphaMax: number | number[];
  /** VMO (CAS, m/s) and MMO */
  vmo: number;
  mmo: number;
  /** stick-free bank hold limit and absolute bank limit */
  bankHold: number;
  bankMax: number;
  /** load-factor limits with flaps extended */
  nMaxFlaps: number;
  nMinFlaps: number;
  /** flare law engages below this radio height (m) with the gear down */
  flareAgl: number;
  /** stabiliser (elevator channel) setting held on the ground (rad, + nose up) */
  groundTrim?: number;
}

export interface FbwDef {
  /** 'hornet' (default) or 'airbus' normal law */
  law?: 'hornet' | 'airbus';
  airbus?: AirbusLawDef;
  nMax: number;
  nMin: number;
  alphaMax: number;
  alphaMaxPA: number;
  /** max roll rate (rad/s) up-and-away / powered approach */
  pMax: number;
  pMaxPA: number;
  /** pitch rate command (rad/s) at full stick in PA */
  qMaxPA: number;
  /** gains normalised to dynamic pressure qRef */
  qRef: number;
  kq: number;
  kn: number;
  ki: number;
  kqPA: number;
  kiPA: number;
  rollKp: number;
  rollKi: number;
  yawKr: number;
  yawKb: number;
}

export interface FcsDef {
  kind: 'mechanical' | 'fbw';
  /** max elevator TE up / TE down (rad), aileron (rad, channel), rudder (rad) */
  elevUp: number;
  elevDown: number;
  aileron: number;
  rudder: number;
  /** elevator offset per unit trim input (rad) */
  trimRange: number;
  /** mechanical: deflection authority = 1/sqrt(1 + q/qForce) (pilot force limit) */
  qForce: number;
  /** actuator rates (rad/s) and first-order lag (s) */
  rateElev: number;
  rateAil: number;
  rateRud: number;
  lag: number;
  fbw?: FbwDef;
}

export interface AutopilotDef {
  /** bank per heading error (rad/rad), bank limit */
  hdgK: number;
  bankMax: number;
  rollKp: number;
  rollKd: number;
  /** target vertical speed per altitude error (1/s), limit (m/s) */
  altK: number;
  vsMax: number;
  /** pitch stick per vs error (per m/s), integral, pitch-rate damping (stick per rad/s) */
  vsKp: number;
  vsKi: number;
  qKd: number;
}

export interface AircraftDef {
  id: AircraftId;
  info: AircraftInfo;
  massEmpty: number;
  /** crew + payload at default loading */
  payload: number;
  fuelMax: number;
  fuelDefault: number;
  /** principal moments about body x (pitch), y (yaw), z (roll) + product Iyz (kg m²) at inertiaMass */
  inertia: [number, number, number, number];
  inertiaMass: number;
  /** reference geometry and published clean zero-lift drag coefficient */
  sRef: number;
  bRef: number;
  cRef: number;
  cd0Target: number;
  /** extra transonic/supersonic wave drag ΔCD vs Mach */
  waveDrag: [number, number][];
  surfaces: Strip[];
  bodies: BodyDef[];
  /** axial drag area of the fuselage/misc, computed so the clean aircraft matches cd0Target */
  bodyCdA: number;
  /** downwash at the tail per wing CL (rad) and lag arm (m) */
  downwashK: number;
  tailArm: number;
  gearCdA: number;
  gearDragPos: V3t;
  speedBrakeCdA: number;
  speedBrakePos: V3t;
  flapDetents: number[];
  flapMax: number;
  /** optional per-detent TE flap / slat angles (rad); otherwise flaps = lever·flapMax, no slats */
  flapAngles?: number[];
  slatAngles?: number[];
  /** spoilers on the wing (CH_SPOILER): max deflection, max in-flight fraction, auto ground spoilers */
  spoilerMax?: number;
  spoilerFlightMax?: number;
  groundSpoilers?: boolean;
  /** water ditching tolerance (airliners): no crash below these limits, floats for floatTime s */
  ditch?: { maxSpeed: number; maxSink: number; maxRoll: number; buoyArea: number; dragArea: number; floatTime: number };
  /** rad/s */
  flapRate: number;
  /** gear transit time (s); 0 = fixed gear */
  gearTime: number;
  wheels: [WheelDef, WheelDef, WheelDef];
  hull: HullPoint[];
  floats?: FloatDef[];
  engine: EngineDef;
  thrustPos: V3t;
  /** propeller disk centre (prop aircraft) */
  propPos?: V3t;
  /** P-factor: lateral thrust offset per rad AoA as a fraction of the prop radius */
  pFactor: number;
  /** slipstream swirl velocity as a fraction of the induced velocity */
  swirl: number;
  fcs: FcsDef;
  ap: AutopilotDef;
  /** steering reduces to 25 % at this ground speed (m/s) */
  steerFadeSpeed: number;
  /** auto leading-edge flap schedule (rad per rad AoA, max) */
  lefSchedule?: { k: number; max: number; bias: number };
  /** max Mach (overspeed flag) */
  mmo: number;
}
