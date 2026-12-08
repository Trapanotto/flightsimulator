// Strip-theory aerodynamics: airfoil lift/drag/moment through ±180° with a smooth
// attached-flow -> flat-plate blend, flap-type control effects, 3D lift slope
// (Helmbold/DATCOM) with compressibility, and geometry builders for wings/tails/fins.
//
// Strip convention: c = unit chord direction (towards the leading edge), n = unit
// "lift" normal of the zero-incidence plane, s = n × c (moment axis; a nose-up
// pitching moment about the strip is -s). Local AoA = atan2(a·n, -a·c) where a is the
// air velocity seen by the strip. Positive control deflection = trailing edge
// moves towards -n (increases lift along +n).

import { v3, type Vec3 } from '../core/math';

export const CH_ELEVATOR = 0; // + = trailing edge up / nose-up command
export const CH_AILERON = 1; // + = roll right (left TE down, right TE up)
export const CH_RUDDER = 2; // + = yaw nose right
export const CH_FLAP = 3; // trailing-edge flap (rad, + down)
export const CH_LEF = 4; // leading-edge flap / slat (rad, + down)
export const CH_SPOILER = 5; // spoiler / lift dumper (rad, + deployed)
export const N_CHANNELS = 6;

export interface Airfoil {
  /** zero-lift angle (rad, negative for cambered sections) */
  alpha0: number;
  /** local section-in-3D max / min lift coefficient (before flaps) */
  clmax: number;
  clmin: number;
  /** minimum profile drag, drag-polar curvature and CL of min drag */
  cd0: number;
  kcd: number;
  clDmin: number;
  /** normal-force coefficient of the stalled section at 90° (flat plate, finite strip ~1.2–1.4) */
  cd90: number;
  /** pitching moment about the quarter chord in attached flow */
  cm0: number;
}

export interface ControlEffect {
  ch: number;
  /** deflection of this strip's surface (rad, TE down +) = gain * channel (gainNeg when channel < 0) */
  gain: number;
  gainNeg: number;
  /** flap effectiveness dα0/dδ including span coverage of the strip */
  tau: number;
  /** fraction of ΔCL0 that becomes ΔCLmax (≈0.6–0.8 for TE flaps) */
  kmax: number;
  /** direct ΔCLmax per rad of |δ| (leading-edge devices) */
  dclmax: number;
  /** ΔCD = cdk·δ², ΔCm = cmk·δ */
  cdk: number;
  cmk: number;
}

export interface Strip {
  name: string;
  pos: Vec3;
  area: number;
  chord: number;
  c: Vec3;
  n: Vec3;
  s: Vec3;
  ar: number;
  e: number;
  sweep: number;
  airfoil: Airfoil;
  controls: ControlEffect[];
  /** 0..1 fraction of the strip immersed in the prop slipstream */
  propwash: number;
  /** lateral swirl factor (+1 above the thrust line, -1 below, 0 none) */
  swirl: number;
  /** contributes to the wing CL used for tail downwash */
  isWing: boolean;
  /** sits in the wing downwash */
  inDownwash: boolean;
  /** subject to ground effect */
  groundEffect: boolean;
  /** all-moving surface (stabilator): control acts like incidence also in stalled flow */
  allMoving: boolean;
}

export interface StripOut { cl: number; cd: number; cm: number; attached: number; alphaStallMargin: number }

const TWO_PI = Math.PI * 2;

/** 3D lift-curve slope per rad: Helmbold/DATCOM below M0.8, linear transonic bridge, Ackeret above M1.2. */
export function liftSlope(ar: number, sweep: number, M: number): number {
  const k2 = 0.95 * 0.95;
  const t2 = Math.tan(sweep) ** 2;
  const sub = (b2: number) => (TWO_PI * ar) / (2 + Math.sqrt(((ar * ar * b2) / k2) * (1 + t2 / b2) + 4));
  if (M <= 0.8) return sub(1 - M * M);
  const sup = (m: number) => { const b = Math.sqrt(m * m - 1); return (4 / b) * Math.max(0.35, 1 - 1 / (2 * ar * b)); };
  if (M >= 1.2) return Math.min(sup(M), sub(0.36));
  const a8 = sub(0.36), a12 = Math.min(sup(1.2), a8);
  return a8 + (a12 - a8) * ((M - 0.8) / 0.4);
}

const sig = (x: number) => 1 / (1 + Math.exp(-x));
const SOFT_K = 0.72;
function softsat(x: number, lo: number, hi: number) {
  if (x > hi * SOFT_K) return hi * (SOFT_K + (1 - SOFT_K) * Math.tanh((x / hi - SOFT_K) / (1 - SOFT_K)));
  if (x < lo * SOFT_K) return lo * (SOFT_K + (1 - SOFT_K) * Math.tanh((x / lo - SOFT_K) / (1 - SOFT_K)));
  return x;
}
/** reduced flap effectiveness at large deflections */
const deffl = (d: number) => d * (1 - 0.3 * Math.min(1, Math.max(0, (Math.abs(d) - 0.25) / 0.5)));

const STALL_WIDTH = 0.045; // rad, width of the separation blend
const STALL_OVERSHOOT = 1.18; // separation centred where the linear CL would be 1.18·CLmax

/**
 * Section coefficients for a strip at local angle of attack alpha (rad, any value in -PI..PI).
 * defl: channel deflections; mach: free-stream Mach; arScale: ground-effect AR multiplier.
 */
export function stripCoeffs(st: Strip, alpha: number, defl: ArrayLike<number>, mach: number, arScale: number, out: StripOut): StripOut {
  const af = st.airfoil;
  const ar = st.ar * arScale;
  const a = liftSlope(ar, st.sweep, mach);
  let dAlpha = 0, dClmax = 0, dCd = 0, dCm = 0;
  for (let i = 0; i < st.controls.length; i++) {
    const ce = st.controls[i];
    const chv = defl[ce.ch];
    if (chv === 0) continue;
    const d = chv * (chv >= 0 ? ce.gain : ce.gainNeg);
    const de = deffl(d);
    dAlpha += ce.tau * de;
    dClmax += ce.kmax * a * ce.tau * de + ce.dclmax * Math.abs(d);
    dCd += ce.cdk * d * d;
    dCm += ce.cmk * de;
  }
  const kM = 1 - 0.4 * Math.min(1, Math.max(0, (mach - 0.35) / 0.6));
  const clmax = (af.clmax + Math.max(dClmax, -0.6 * af.clmax)) * kM;
  const clmin = (af.clmin + Math.min(0, dClmax) * 0.5 + Math.max(0, dClmax) * 0.3) * kM;
  const ae = alpha - af.alpha0 + dAlpha;
  const clLin = a * ae;
  const clAtt = softsat(clLin, clmin, clmax);
  const asPos = (clmax * STALL_OVERSHOOT) / a, asNeg = (clmin * STALL_OVERSHOOT) / a;
  const w = ae > 1.6 || ae < -1.6 ? 0 : sig((asPos - ae) / STALL_WIDTH) * sig((ae - asNeg) / STALL_WIDTH);
  // flat plate
  const af2 = alpha + (st.allMoving ? 1 : 0.5) * dAlpha;
  const sa = Math.sin(alpha), ca = Math.cos(alpha);
  const cn = af.cd90 * Math.sin(af2);
  const clFp = cn * ca;
  const cdFp = Math.max(0, cn * sa) + af.cd0;
  const cmFp = -cn * (0.22 * Math.abs(sa)) * (ca >= 0 ? 1 : 1.6);
  const wcl = w * clAtt;
  const cdi = (wcl * wcl) / (Math.PI * st.e * ar);
  const cdp = af.cd0 + af.kcd * (clAtt - af.clDmin) ** 2;
  out.cl = wcl + (1 - w) * clFp;
  out.cd = w * cdp + (1 - w) * cdFp + cdi + dCd;
  out.cm = w * (af.cm0 + dCm) + (1 - w) * cmFp;
  out.attached = w;
  out.alphaStallMargin = asPos / STALL_OVERSHOOT - ae; // >0 below the CLmax angle
  return out;
}

// ---------------------------------------------------------------- builders
export interface ControlSpec {
  ch: number;
  /** spanwise extent as fraction of the panel span (0 root .. 1 tip) */
  eta0: number;
  eta1: number;
  /** chord fraction (sets tau from thin-airfoil theory ×0.85) unless tau given */
  cf?: number;
  tau?: number;
  /** gains for the right/left (or single) panel; gainNeg for channel < 0 (differential ailerons) */
  gainR?: number;
  gainL?: number;
  gainNegR?: number;
  gainNegL?: number;
  kmax?: number;
  dclmax?: number;
  cdk?: number;
  cmk?: number;
}

export function flapTau(cf: number) {
  const th = Math.acos(2 * cf - 1);
  return (1 - (th - Math.sin(th)) / Math.PI) * 0.85;
}

export interface PanelSpec {
  name: string;
  /** quarter-chord point of the root section of the RIGHT panel (body m) */
  root: [number, number, number];
  semispan: number;
  rootChord: number;
  tipChord: number;
  sweepQC: number;
  /** dihedral (rad); for fins: cant from vertical, outward positive */
  dihedral: number;
  incRoot: number;
  incTip: number;
  strips: number;
  airfoil: Airfoil;
  /** whole-surface aspect ratio and Oswald factor used by every strip */
  ar: number;
  e: number;
  controls?: ControlSpec[];
  /** slipstream immersion as a function of spanwise fraction */
  propwash?: (eta: number) => number;
  isWing?: boolean;
  inDownwash?: boolean;
  groundEffect?: boolean;
  allMoving?: boolean;
}

function makeStrip(p: PanelSpec, name: string, pos: Vec3, area: number, chord: number, n0: Vec3, inc: number): Strip {
  const c0 = v3(0, 0, -1);
  const ci = Math.cos(inc), si = Math.sin(inc);
  const c = v3(ci * c0[0] + si * n0[0], ci * c0[1] + si * n0[1], ci * c0[2] + si * n0[2]);
  const n = v3(ci * n0[0] - si * c0[0], ci * n0[1] - si * c0[1], ci * n0[2] - si * c0[2]);
  const s = v3(n[1] * c[2] - n[2] * c[1], n[2] * c[0] - n[0] * c[2], n[0] * c[1] - n[1] * c[0]);
  return {
    name, pos, area, chord, c, n, s, ar: p.ar, e: p.e, sweep: p.sweepQC, airfoil: p.airfoil, controls: [],
    propwash: 0, swirl: 0, isWing: !!p.isWing, inDownwash: !!p.inDownwash, groundEffect: p.groundEffect ?? !!p.isWing, allMoving: !!p.allMoving,
  };
}

function addControls(p: PanelSpec, st: Strip, e0: number, e1: number, side: 'R' | 'L' | 'C') {
  for (const cs of p.controls ?? []) {
    const ov = Math.max(0, Math.min(e1, cs.eta1) - Math.max(e0, cs.eta0)) / (e1 - e0);
    if (ov <= 0) continue;
    const tau = (cs.tau ?? flapTau(cs.cf ?? 0.25)) * ov;
    const g = side === 'L' ? cs.gainL ?? 1 : cs.gainR ?? 1;
    const gn = side === 'L' ? cs.gainNegL ?? g : cs.gainNegR ?? g;
    st.controls.push({ ch: cs.ch, gain: g, gainNeg: gn, tau, kmax: cs.kmax ?? 0.6, dclmax: (cs.dclmax ?? 0) * ov, cdk: (cs.cdk ?? 0.12) * ov, cmk: (cs.cmk ?? -0.25) * ov });
  }
}

/** Left + right panels of a wing or horizontal tail, split into `strips` strips each. */
export function symmetricPanels(p: PanelSpec): Strip[] {
  const out: Strip[] = [];
  for (const side of ['L', 'R'] as const) {
    const sx = side === 'R' ? 1 : -1;
    const cg = Math.cos(p.dihedral), sg = Math.sin(p.dihedral);
    const n0 = v3(-sx * sg, cg, 0);
    for (let i = 0; i < p.strips; i++) {
      const e0 = i / p.strips, e1 = (i + 1) / p.strips, em = (e0 + e1) / 2;
      const chord = p.rootChord + (p.tipChord - p.rootChord) * em;
      const width = p.semispan / p.strips;
      const d = p.semispan * em;
      const pos = v3(sx * (p.root[0] + d * cg), p.root[1] + d * sg, p.root[2] + d * Math.tan(p.sweepQC));
      const inc = p.incRoot + (p.incTip - p.incRoot) * em;
      const st = makeStrip(p, `${p.name}${side}${i}`, pos, chord * width, chord, n0, inc);
      addControls(p, st, e0, e1, side);
      st.propwash = p.propwash ? p.propwash(em) : 0;
      out.push(st);
    }
  }
  return out;
}

/** Vertical fin(s). side 'C' = single centreline fin; 'L'/'R' = one of twin canted fins (root[0] = |x|). */
export function finPanel(p: PanelSpec, side: 'C' | 'L' | 'R', swirl = 0): Strip[] {
  const out: Strip[] = [];
  const sx = side === 'R' ? 1 : side === 'L' ? -1 : 0;
  const cc = Math.cos(p.dihedral), sc = Math.sin(p.dihedral);
  const span = v3(sx * sc, cc, 0); // fin span direction (canted outward)
  // normal: points to the left (-x) for a centre fin; for canted fins perpendicular to span
  const n0 = sx === 0 ? v3(-1, 0, 0) : v3(-cc, sx * sc, 0);
  for (let i = 0; i < p.strips; i++) {
    const e0 = i / p.strips, e1 = (i + 1) / p.strips, em = (e0 + e1) / 2;
    const chord = p.rootChord + (p.tipChord - p.rootChord) * em;
    const width = p.semispan / p.strips;
    const d = p.semispan * em;
    const pos = v3(sx * p.root[0] + span[0] * d, p.root[1] + span[1] * d, p.root[2] + d * Math.tan(p.sweepQC));
    const st = makeStrip(p, `${p.name}${side}${i}`, pos, chord * width, chord, n0, 0);
    addControls(p, st, e0, e1, side === 'L' ? 'L' : side === 'R' ? 'R' : 'C');
    st.propwash = p.propwash ? p.propwash(em) : 0;
    st.swirl = swirl;
    out.push(st);
  }
  return out;
}
