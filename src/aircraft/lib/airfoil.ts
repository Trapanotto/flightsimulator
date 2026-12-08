// Airfoil generators. All airfoils are sampled at the same cosine-spaced chord stations
// x ∈ [0,1] (LE = 0) with upper/lower ordinates (fractions of chord). Thickness is applied
// vertically (y = yc ± yt) so upper and lower share x – convenient for carving and caps.

export interface Airfoil {
  name: string;
  /** Chord stations 0..1, ascending, x[0] = 0 (LE), x[n-1] = 1 (TE). */
  x: number[];
  yUpper: number[];
  yLower: number[];
  /** Exact evaluator (upper/lower ordinate at any x) when available. */
  f?: (x: number) => { yu: number; yl: number };
}

/** Cosine-spaced stations (dense at LE and TE). */
export function chordStations(n: number): number[] {
  const x: number[] = [];
  for (let i = 0; i < n; i++) x.push(0.5 * (1 - Math.cos((Math.PI * i) / (n - 1))));
  return x;
}

/** NACA 4-digit thickness distribution (closed trailing edge), t = max thickness / chord. */
export function nacaThickness(x: number, t: number): number {
  if (x <= 0) return 0;
  return 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
}

function build(name: string, n: number, yt: (x: number) => number, yc: (x: number) => number): Airfoil {
  const x = chordStations(n);
  const yUpper: number[] = [], yLower: number[] = [];
  for (const xi of x) {
    const c = yc(xi), t = xi >= 1 ? 0 : yt(xi);
    yUpper.push(c + t);
    yLower.push(c - t);
  }
  // exact closure at LE / TE
  yUpper[0] = yLower[0] = yc(0);
  yUpper[n - 1] = yLower[n - 1] = yc(1);
  const f = (xi: number) => {
    const xc = Math.min(1, Math.max(0, xi));
    const c = yc(xc), t = xc >= 1 ? 0 : yt(xc);
    return { yu: c + t, yl: c - t };
  };
  return { name, x, yUpper, yLower, f };
}

/** NACA 4-digit, e.g. '2412' (2 % camber at 40 % chord, 12 % thick) or '0012'. */
export function naca4(code: string, n = 40): Airfoil {
  if (!/^\d{4}$/.test(code)) throw new Error('naca4: bad code ' + code);
  const m = +code[0] / 100, p = +code[1] / 10, t = +code.slice(2) / 100;
  const yc = (x: number) => {
    if (m === 0 || p === 0) return 0;
    return x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / ((1 - p) * (1 - p))) * (1 - 2 * p + 2 * p * x - x * x);
  };
  return build('NACA ' + code, n, (x) => nacaThickness(x, t), yc);
}

const FIVE_DIGIT: Record<number, [number, number]> = { 1: [0.058, 361.4], 2: [0.126, 51.64], 3: [0.2025, 15.957], 4: [0.29, 6.643], 5: [0.391, 3.23] };

/** NACA 5-digit standard (non-reflexed) series, e.g. '23012', '23015'. */
export function naca5(code: string, n = 40): Airfoil {
  if (!/^\d{5}$/.test(code)) throw new Error('naca5: bad code ' + code);
  const cl = (+code[0] * 3) / 20;
  const P = +code[1];
  const t = +code.slice(3) / 100;
  const row = FIVE_DIGIT[P];
  if (!row || code[2] !== '0') throw new Error('naca5: only standard 2xx0-type mean lines are supported: ' + code);
  const [r, k1base] = row;
  const k1 = (k1base * cl) / 0.3;
  const yc = (x: number) => (x < r ? (k1 / 6) * (x ** 3 - 3 * r * x * x + r * r * (3 - r) * x) : ((k1 * r ** 3) / 6) * (1 - x));
  return build('NACA ' + code, n, (x) => nacaThickness(x, t), yc);
}

export interface LaminarOptions {
  /** Max thickness / chord (e.g. 0.15). */
  thickness: number;
  /** Chord position of max thickness (6-series ~0.35..0.45). */
  maxThicknessAt?: number;
  /** Max camber / chord and its position (a = 1.0 mean line approximated by a parabola-like arc). */
  camber?: number;
  camberAt?: number;
}

/**
 * "6-series-like" laminar section: NACA thickness warped so the maximum sits at `maxThicknessAt`
 * (rounded LE kept), with a smooth uniform-load-like camber line.
 */
export function naca6like(o: LaminarOptions, n = 40): Airfoil {
  const xt = o.maxThicknessAt ?? 0.4;
  const pw = Math.log(0.3) / Math.log(xt);
  const cm = o.camber ?? 0, cp = o.camberAt ?? 0.5;
  // camber: beta-like shape x^a (1-x)^b peaking at cp, normalised to cm
  const a = 1, bexp = a * (1 - cp) / cp;
  const peak = Math.pow(cp, a) * Math.pow(1 - cp, bexp);
  const yc = (x: number) => (cm === 0 ? 0 : (cm * Math.pow(x, a) * Math.pow(1 - x, bexp)) / peak);
  const yt = (x: number) => {
    const xw = Math.pow(x, pw);
    // thickness scale so the warped max equals o.thickness
    return nacaThickness(xw, o.thickness);
  };
  return build(`6like-${o.thickness}`, n, yt, yc);
}

/** Parse '2412' | '23012' | 'NACA 0012' | Airfoil. */
export function airfoilFrom(a: string | Airfoil, n = 40): Airfoil {
  if (typeof a !== 'string') return a.x.length === n ? a : resampleAirfoil(a, n);
  const c = a.replace(/naca\s*/i, '').trim();
  if (c.length === 4) return naca4(c, n);
  if (c.length === 5) return naca5(c, n);
  throw new Error('airfoilFrom: unsupported ' + a);
}

/** Linear interpolation of an airfoil's ordinate at chord position x. */
export function airfoilAt(a: Airfoil, x: number, upper: boolean): number {
  const ys = upper ? a.yUpper : a.yLower;
  if (x <= 0) return ys[0];
  if (x >= 1) return ys[ys.length - 1];
  let i = 1;
  while (i < a.x.length - 1 && a.x[i] < x) i++;
  const t = (x - a.x[i - 1]) / (a.x[i] - a.x[i - 1]);
  // LE region: use sqrt-weighted interpolation for roundness
  return ys[i - 1] + (ys[i] - ys[i - 1]) * t;
}

/** Thickness (upper − lower) at x. */
export function airfoilThickness(a: Airfoil, x: number) { return airfoilAt(a, x, true) - airfoilAt(a, x, false); }

/** Mid (camber) ordinate at x. */
export function airfoilCamber(a: Airfoil, x: number) { return 0.5 * (airfoilAt(a, x, true) + airfoilAt(a, x, false)); }

export function resampleAirfoil(a: Airfoil, n: number): Airfoil {
  const x = chordStations(n);
  return { name: a.name, x, f: a.f, yUpper: x.map((xi) => airfoilAt(a, xi, true)), yLower: x.map((xi) => airfoilAt(a, xi, false)) };
}

/** Blend two airfoils (same sampling) – root→tip transitions. */
export function blendAirfoils(a: Airfoil, b: Airfoil, t: number): Airfoil {
  if (a.x.length !== b.x.length) b = resampleAirfoil(b, a.x.length);
  const fa = a.f, fb = b.f;
  return {
    f: fa && fb ? (x: number) => { const p = fa(x), q = fb(x); return { yu: p.yu + (q.yu - p.yu) * t, yl: p.yl + (q.yl - p.yl) * t }; } : undefined,
    name: `${a.name}~${b.name}`,
    x: a.x.slice(),
    yUpper: a.yUpper.map((y, i) => y + (b.yUpper[i] - y) * t),
    yLower: a.yLower.map((y, i) => y + (b.yLower[i] - y) * t),
  };
}

/** Exact evaluation for a generated airfoil at arbitrary x via its generator (fallback: interpolation). */
export function airfoilEval(a: Airfoil, x: number): { yu: number; yl: number } {
  if (a.f) return a.f(x);
  return { yu: airfoilAt(a, x, true), yl: airfoilAt(a, x, false) };
}
