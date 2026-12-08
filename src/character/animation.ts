// Procedural, IK-free character animation: parametric gait cycles with heel-toe foot roll, breathing and weight
// shift, climb, seated, skydive arch / track / head-down, tumbling, canopy harness, flare, landing roll,
// swimming. Produces FullPoses for the 15-joint skeleton (skeleton.ts).
import { JOINTS, SEATED, createPose, type FullPose, type JointName } from './skeleton';
import type { CharacterActivity } from './types';

export { createPose, type FullPose } from './skeleton';

const D = Math.PI / 180;

export interface AnimInput {
  activity: CharacterActivity;
  time: number;
  /** Distance walked (m) – drives the gait phase. */
  stride: number;
  /** Horizontal speed (m/s). */
  speed: number;
  /** 0..1 progress of timed actions (climb, landing roll, get-up). */
  progress: number;
  /** Landing impact 0..1 (knee bend). */
  impact: number;
  /** Freefall blends. */
  track: number;
  headDown: number;
  backslide: number;
  stability: number;
  turn: number;
  /** Canopy toggles 0..1 and inflation 0..1. */
  brakeL: number;
  brakeR: number;
  inflation: number;
}

export function createAnimInput(): AnimInput {
  return { activity: 'idle', time: 0, stride: 0, speed: 0, progress: 0, impact: 0, track: 0, headDown: 0, backslide: 0, stability: 1, turn: 0, brakeL: 0, brakeR: 0, inflation: 0 };
}

function clear(p: FullPose) {
  for (const j of JOINTS) { const e = p.joints[j.name]; e[0] = e[1] = e[2] = 0; }
  p.rootPos[0] = p.rootPos[1] = p.rootPos[2] = 0;
  p.rootRot[0] = p.rootRot[1] = p.rootRot[2] = 0;
}
const set = (p: FullPose, j: JointName, x: number, y = 0, z = 0) => { const e = p.joints[j]; e[0] = x; e[1] = y; e[2] = z; };
const add = (p: FullPose, j: JointName, x: number, y = 0, z = 0) => { const e = p.joints[j]; e[0] += x; e[1] += y; e[2] += z; };
const sat = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const sstep = (a: number, b: number, x: number) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Relaxed hand: fingers slightly curled (hand joint rolled in), used when nothing else is specified. */
function relaxedHands(p: FullPose, curl = 0.25) {
  set(p, 'handL', -curl * 0.5, 0, 0.06); set(p, 'handR', -curl * 0.5, 0, -0.06);
}

function standing(p: FullPose, t: number) {
  const br = Math.sin(t * 1.7);
  const sway = Math.sin(t * 0.43);
  set(p, 'upperArmL', 2 * D * br, 0, -6 * D); set(p, 'upperArmR', -2 * D * br, 0, 6 * D);
  set(p, 'lowerArmL', 12 * D + 1.5 * D * br); set(p, 'lowerArmR', 12 * D - 1.5 * D * br);
  relaxedHands(p, 0.3);
  set(p, 'torso', 1.0 * D * br, 1.5 * D * sway, 1.2 * D * sway);
  set(p, 'head', -3 * D + 1 * D * Math.sin(t * 0.37), 5 * D * Math.sin(t * 0.21), -1.0 * D * sway);
  // weight shift: pelvis tilts and one knee unlocks slowly
  set(p, 'pelvis', 0, 0, 1.2 * D * sway);
  set(p, 'upperLegL', 1.5 * D * Math.max(0, sway)); set(p, 'upperLegR', 1.5 * D * Math.max(0, -sway));
  set(p, 'lowerLegL', -2 * D * Math.max(0, sway)); set(p, 'lowerLegR', -2 * D * Math.max(0, -sway));
  set(p, 'footL', 0.5 * D * Math.max(0, -sway)); set(p, 'footR', 0.5 * D * Math.max(0, sway));
  p.rootPos[1] = 0.003 * br - 0.004 * Math.abs(sway);
}

/** One leg of the gait: phase u (rad); returns [upper, lower(knee, negative), foot]. */
function legCycle(u: number, amp: number, run: number, out: [number, number, number]) {
  const s = Math.sin(u), c = Math.cos(u);
  const upper = amp * s;
  // knee flexes through the swing phase (leg moving forward: c > 0 means the thigh is swinging forward)
  const swing = sat(c * 0.5 + 0.5);
  const kneeBase = (6 + 6 * run) * D;
  const kneeSwing = (22 + 48 * run) * D * Math.pow(sat(Math.sin(u + 0.9)), 1.2) * swing;
  const kneeStance = (4 + 10 * run) * D * sstep(0.2, 1, -c) * sat(Math.sin(u - 1.6 + 3.14));
  const knee = kneeBase + kneeSwing + kneeStance;
  // ankle: heel strike (toe up), flat in stance, push-off (toe down) late in stance, relaxed in swing
  const stance = sstep(0.1, 0.8, -c + 0.15);
  const flat = -(upper - knee);
  const toeOff = -(18 + 14 * run) * D * sstep(0.3, 0.95, Math.sin(u - 1.2 - 3.14 * 0.0)) * sstep(0.0, 0.5, -c);
  const heel = (10 + 6 * run) * D * sstep(0.7, 1, s) * sat(c * 4 + 1.5);
  const foot = flat * stance + (-(10 * D) + 0.3 * flat) * (1 - stance) + toeOff + heel;
  out[0] = upper; out[1] = -knee; out[2] = Math.max(-50 * D, Math.min(40 * D, foot));
  return out;
}
const _lc: [number, number, number] = [0, 0, 0];

function gait(p: FullPose, a: AnimInput) {
  const run = sat((a.speed - 2) / 2);
  const strideLen = run > 0.5 ? 2.3 : 1.44; // two steps per cycle
  const ph = (a.stride / strideLen) * 2 * Math.PI;
  const s = Math.sin(ph), c = Math.cos(ph);
  const amp = (22 + 20 * run) * D * Math.min(1, a.speed / 1.2 + 0.2);
  legCycle(ph, amp, run, _lc);
  set(p, 'upperLegL', _lc[0]); set(p, 'lowerLegL', _lc[1]); set(p, 'footL', _lc[2]);
  legCycle(ph + Math.PI, amp, run, _lc);
  set(p, 'upperLegR', _lc[0]); set(p, 'lowerLegR', _lc[1]); set(p, 'footR', _lc[2]);
  // arms counter-swing, elbows bend more when running
  const aa = amp * (0.75 + 0.4 * run);
  set(p, 'upperArmL', -aa * s, 0, -7 * D - 3 * D * run); set(p, 'upperArmR', aa * s, 0, 7 * D + 3 * D * run);
  const elbow = (16 + 78 * run) * D;
  set(p, 'lowerArmL', elbow + 12 * D * run * Math.max(0, s)); set(p, 'lowerArmR', elbow + 12 * D * run * Math.max(0, -s));
  relaxedHands(p, 0.35 + 0.5 * run);
  // torso: forward lean, counter-rotation against the hips, small sway
  set(p, 'torso', -(2 + 10 * run) * D, -5 * D * s * (1 + run), 2 * D * c * (0.6 + 0.4 * run));
  set(p, 'pelvis', 0, 4 * D * s * (1 + run), -2.5 * D * c);
  set(p, 'head', (1 + 5 * run) * D, 3.5 * D * s * (1 + 0.5 * run), 0);
  // vertical bounce: lowest at double support; running has a flight phase (higher peaks)
  p.rootPos[1] = -(0.03 + 0.045 * run) * Math.abs(c) + 0.015 * run + 0.012 * Math.sin(ph * 2) * (1 - run);
  p.rootPos[0] = 0.012 * s * (1 - run);
}

function skydive(p: FullPose, a: AnimInput) {
  // belly arch ("box")
  const arch = 1 - a.track;
  set(p, 'upperArmL', 0, 0, -(85 * arch + 18 * a.track) * D); set(p, 'upperArmR', 0, 0, (85 * arch + 18 * a.track) * D);
  add(p, 'upperArmL', -25 * a.track * D); add(p, 'upperArmR', -25 * a.track * D);
  set(p, 'lowerArmL', 0, 0, -75 * arch * D); set(p, 'lowerArmR', 0, 0, 75 * arch * D);
  set(p, 'handL', 0, 0, -8 * D); set(p, 'handR', 0, 0, 8 * D);
  set(p, 'upperLegL', -12 * arch * D, 0, (14 * arch + 4) * D); set(p, 'upperLegR', -12 * arch * D, 0, -(14 * arch + 4) * D);
  set(p, 'lowerLegL', -(65 * arch + 5) * D); set(p, 'lowerLegR', -(65 * arch + 5) * D);
  set(p, 'footL', -38 * D); set(p, 'footR', -38 * D);
  set(p, 'torso', 10 * arch * D); set(p, 'head', 30 * D);
  // backslide: arms pushed forward
  add(p, 'upperArmL', 35 * a.backslide * D); add(p, 'upperArmR', 35 * a.backslide * D);
  // head-down: arms out, legs straight
  if (a.headDown > 0) {
    const h = a.headDown;
    for (const j of ['lowerLegL', 'lowerLegR', 'upperLegL', 'upperLegR', 'torso'] as JointName[]) { const e = p.joints[j]; e[0] *= 1 - h; e[2] *= 1 - h * 0.6; }
    add(p, 'head', -20 * h * D);
  }
  // turning: drop a shoulder
  add(p, 'upperArmL', 0, 0, -12 * a.turn * D); add(p, 'upperArmR', 0, 0, -12 * a.turn * D);
  // instability: flailing limbs
  const fl = 1 - a.stability, t = a.time;
  if (fl > 0.01) {
    add(p, 'upperArmL', 60 * D * fl * Math.sin(t * 7.1), 0, 50 * D * fl * Math.sin(t * 5.3));
    add(p, 'upperArmR', 60 * D * fl * Math.sin(t * 6.3 + 1), 0, 50 * D * fl * Math.sin(t * 4.7 + 2));
    add(p, 'upperLegL', 40 * D * fl * Math.sin(t * 5.9 + 3)); add(p, 'upperLegR', 40 * D * fl * Math.sin(t * 6.7 + 4));
    add(p, 'lowerLegL', -30 * D * fl * (1 + Math.sin(t * 8.1))); add(p, 'lowerLegR', -30 * D * fl * (1 + Math.sin(t * 7.3)));
  }
  // light buffeting even when stable
  add(p, 'head', 2 * D * Math.sin(t * 9.0), 3 * D * Math.sin(t * 6.1));
}

function canopyPose(p: FullPose, a: AnimInput) {
  // hanging in the harness, hands on the toggles above the shoulders; toggles pull the hands down
  const arm = (b: number) => (165 - 125 * b) * D;
  set(p, 'upperArmL', arm(a.brakeL), 0, -14 * D); set(p, 'upperArmR', arm(a.brakeR), 0, 14 * D);
  set(p, 'lowerArmL', (20 + 50 * Math.sin(Math.PI * a.brakeL)) * D); set(p, 'lowerArmR', (20 + 50 * Math.sin(Math.PI * a.brakeR)) * D);
  set(p, 'handL', -0.9, 0, 0.1); set(p, 'handR', -0.9, 0, -0.1); // fist around the toggle
  const sw = Math.sin(a.time * 1.3) * 4 * D;
  set(p, 'upperLegL', (14 + 10 * a.brakeL) * D + sw, 0, 4 * D); set(p, 'upperLegR', (14 + 10 * a.brakeR) * D - sw, 0, -4 * D);
  set(p, 'lowerLegL', -18 * D); set(p, 'lowerLegR', -22 * D);
  set(p, 'footL', -22 * D); set(p, 'footR', -24 * D);
  set(p, 'torso', -4 * D); // sitting back in the harness
  set(p, 'head', 18 * D * (1 - a.inflation) - 8 * D);
  // flare: legs forward / together, ready for the landing
  const fl = Math.min(a.brakeL, a.brakeR);
  add(p, 'upperLegL', 25 * fl * D); add(p, 'upperLegR', 25 * fl * D);
  add(p, 'footL', 30 * fl * D); add(p, 'footR', 30 * fl * D);
}

function climb(p: FullPose, a: AnimInput) {
  const ph = a.progress * Math.PI * 3;
  set(p, 'upperArmL', (110 + 30 * Math.sin(ph)) * D, 0, -10 * D); set(p, 'upperArmR', (110 - 30 * Math.sin(ph)) * D, 0, 10 * D);
  set(p, 'lowerArmL', 40 * D); set(p, 'lowerArmR', 40 * D);
  set(p, 'handL', -0.8, 0, 0.1); set(p, 'handR', -0.8, 0, -0.1);
  set(p, 'upperLegL', (55 + 35 * Math.sin(ph)) * D); set(p, 'upperLegR', (55 - 35 * Math.sin(ph)) * D);
  set(p, 'lowerLegL', -(60 + 30 * Math.sin(ph)) * D); set(p, 'lowerLegR', -(60 - 30 * Math.sin(ph)) * D);
  set(p, 'footL', (20 + 10 * Math.sin(ph)) * D); set(p, 'footR', (20 - 10 * Math.sin(ph)) * D);
  set(p, 'torso', -25 * D); set(p, 'head', 20 * D);
  p.rootPos[1] = -0.15;
}

function landRoll(p: FullPose, a: AnimInput) {
  // parachute landing fall: tuck and roll sideways/forward once
  const k = Math.min(1, a.progress);
  const tuck = Math.sin(Math.PI * Math.min(1, k * 1.2));
  set(p, 'upperLegL', 100 * tuck * D); set(p, 'upperLegR', 100 * tuck * D);
  set(p, 'lowerLegL', -125 * tuck * D); set(p, 'lowerLegR', -125 * tuck * D);
  set(p, 'footL', -30 * tuck * D); set(p, 'footR', -30 * tuck * D);
  set(p, 'upperArmL', 70 * tuck * D, 0, -20 * D); set(p, 'upperArmR', 70 * tuck * D, 0, 20 * D);
  set(p, 'lowerArmL', 110 * tuck * D); set(p, 'lowerArmR', 110 * tuck * D);
  set(p, 'torso', -40 * tuck * D); set(p, 'head', -30 * tuck * D);
  p.rootRot[0] = -2 * Math.PI * Math.min(1, k * 1.1);
  p.rootPos[1] = -0.55 * tuck;
}

function swim(p: FullPose, a: AnimInput) {
  const ph = a.time * (a.speed > 0.3 ? 3.2 : 1.6);
  const s = Math.sin(ph);
  p.rootRot[0] = -70 * D;
  p.rootPos[1] = 0.05 * Math.sin(ph * 2);
  set(p, 'upperArmL', (150 + 25 * s) * D, 0, -(35 + 35 * s) * D); set(p, 'upperArmR', (150 + 25 * s) * D, 0, (35 + 35 * s) * D);
  set(p, 'lowerArmL', (30 + 30 * Math.max(0, -s)) * D); set(p, 'lowerArmR', (30 + 30 * Math.max(0, -s)) * D);
  set(p, 'upperLegL', (10 + 25 * Math.max(0, Math.sin(ph + 1))) * D, 0, (12 * s) * D); set(p, 'upperLegR', (10 + 25 * Math.max(0, Math.sin(ph + 1))) * D, 0, -(12 * s) * D);
  set(p, 'lowerLegL', -(20 + 60 * Math.max(0, Math.sin(ph + 1.5))) * D); set(p, 'lowerLegR', -(20 + 60 * Math.max(0, Math.sin(ph + 1.5))) * D);
  set(p, 'footL', -35 * D); set(p, 'footR', -35 * D);
  set(p, 'head', 55 * D);
}

const cache: FullPose[] = [createPose(), createPose()];
function cached(i: number): FullPose { clear(cache[i]); return cache[i]; }

/** Target pose for an activity. */
export function targetPose(a: AnimInput, out: FullPose): FullPose {
  clear(out);
  switch (a.activity) {
    case 'seated': case 'passenger': case 'opening': case 'closing': {
      for (const j of JOINTS) { const e = SEATED[j.name]; if (e) set(out, j.name, e[0], e[1], e[2]); }
      relaxedHands(out, 0.5);
      out.rootPos[1] = 0;
      break;
    }
    case 'idle': standing(out, a.time); break;
    case 'walk': case 'run': gait(out, a); break;
    case 'airborne':
      set(out, 'upperLegL', 25 * D); set(out, 'upperLegR', 10 * D); set(out, 'lowerLegL', -45 * D); set(out, 'lowerLegR', -30 * D);
      set(out, 'footL', -20 * D); set(out, 'footR', -15 * D);
      set(out, 'upperArmL', 20 * D, 0, -35 * D); set(out, 'upperArmR', 20 * D, 0, 35 * D); set(out, 'lowerArmL', 30 * D); set(out, 'lowerArmR', 30 * D);
      break;
    case 'landing': {
      standing(out, a.time);
      const w = a.impact * Math.sin(Math.PI * Math.min(1, a.progress));
      set(out, 'upperLegL', 70 * w * D); set(out, 'upperLegR', 70 * w * D); set(out, 'lowerLegL', -110 * w * D); set(out, 'lowerLegR', -110 * w * D);
      set(out, 'footL', 18 * w * D); set(out, 'footR', 18 * w * D);
      add(out, 'torso', -25 * w * D); add(out, 'upperArmL', 30 * w * D); add(out, 'upperArmR', 30 * w * D);
      out.rootPos[1] = -0.32 * w;
      break;
    }
    case 'slide':
      set(out, 'upperLegL', 50 * D); set(out, 'upperLegR', 30 * D); set(out, 'lowerLegL', -60 * D); set(out, 'lowerLegR', -40 * D);
      set(out, 'footL', 20 * D); set(out, 'footR', 20 * D);
      set(out, 'upperArmL', 30 * D, 0, -50 * D); set(out, 'upperArmR', 30 * D, 0, 50 * D); set(out, 'torso', 15 * D);
      out.rootPos[1] = -0.2;
      break;
    case 'climbOut': case 'climbIn': case 'climbUp': climb(out, a); break;
    case 'eject': case 'freefall': skydive(out, a); break;
    case 'pilotChute':
      skydive(out, a);
      set(out, 'upperArmR', -30 * D, 0, 40 * D); set(out, 'lowerArmR', 60 * D);
      break;
    case 'inflating': {
      // transition from the arch to hanging in the harness
      const k = a.inflation;
      const sky = cached(0); skydive(sky, a);
      const can = cached(1); canopyPose(can, a);
      blendInto(out, sky, can, k);
      break;
    }
    case 'canopy': canopyPose(out, a); break;
    case 'landRoll': landRoll(out, a); break;
    case 'getUp': {
      const k = a.progress;
      const lr = cached(0); landRoll(lr, { ...a, progress: 1 });
      const st = cached(1); standing(st, a.time);
      blendInto(out, lr, st, k * k * (3 - 2 * k));
      out.rootRot[0] = 0;
      break;
    }
    case 'swim': swim(out, a); break;
  }
  return out;
}

/** out = mix(a, b, t) (Euler lerp – fine for the moderate angles involved). */
export function blendInto(out: FullPose, a: FullPose, b: FullPose, t: number): FullPose {
  for (const j of JOINTS) {
    const o = out.joints[j.name], x = a.joints[j.name], y = b.joints[j.name];
    o[0] = x[0] + (y[0] - x[0]) * t; o[1] = x[1] + (y[1] - x[1]) * t; o[2] = x[2] + (y[2] - x[2]) * t;
  }
  for (let i = 0; i < 3; i++) {
    out.rootPos[i] = a.rootPos[i] + (b.rootPos[i] - a.rootPos[i]) * t;
    out.rootRot[i] = a.rootRot[i] + (b.rootRot[i] - a.rootRot[i]) * t;
  }
  return out;
}

/** Ease the current pose towards a target with time constant tau (s). Root rotation snaps for rolls. */
export function easePose(cur: FullPose, target: FullPose, dt: number, tau: number, snapRoot = false): FullPose {
  const k = tau <= 0 ? 1 : 1 - Math.exp(-dt / tau);
  for (const j of JOINTS) {
    const o = cur.joints[j.name], y = target.joints[j.name];
    o[0] += (y[0] - o[0]) * k; o[1] += (y[1] - o[1]) * k; o[2] += (y[2] - o[2]) * k;
  }
  for (let i = 0; i < 3; i++) {
    cur.rootPos[i] += (target.rootPos[i] - cur.rootPos[i]) * k;
    cur.rootRot[i] = snapRoot ? target.rootRot[i] : cur.rootRot[i] + (target.rootRot[i] - cur.rootRot[i]) * k;
  }
  return cur;
}
