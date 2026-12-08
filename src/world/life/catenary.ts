// Catenary cable between two supports (aerial ropeways). Pure math, unit tested.

/** Catenary parameter a (m) that gives a mid-span sag `sag` (m) for a LEVEL span of horizontal length L. */
export function catenaryParamForSag(L: number, sag: number): number {
  if (sag <= 1e-6) return 1e9;
  // solve a (cosh(L / 2a) - 1) = sag by bisection on a ∈ [L/100, 1e7]
  let lo = Math.max(L / 200, 1e-3), hi = 1e8;
  for (let i = 0; i < 80; i++) {
    const a = Math.sqrt(lo * hi);
    const s = a * (Math.cosh(L / (2 * a)) - 1);
    if (s > sag) lo = a; else hi = a;
  }
  return Math.sqrt(lo * hi);
}

/**
 * Height of a catenary cable at horizontal distance x (0..L) between supports at heights h0 (x=0) and h1 (x=L)
 * with parameter a (larger = tighter). y(x) = a cosh((x - x0)/a) + C, endpoints exact.
 */
export function catenaryHeight(x: number, L: number, h0: number, h1: number, a: number): number {
  if (L <= 1e-6) return h0;
  if (a > 1e8) return h0 + ((h1 - h0) * x) / L;
  const sh = Math.sinh(L / (2 * a));
  const x0 = L / 2 - a * Math.asinh((h1 - h0) / (2 * a * sh));
  const C = h0 - a * Math.cosh(x0 / a);
  return a * Math.cosh((x - x0) / a) + C;
}

/** Sag below the chord at x for convenience (positive = below the straight line). */
export function catenarySag(x: number, L: number, h0: number, h1: number, a: number): number {
  return h0 + ((h1 - h0) * x) / L - catenaryHeight(x, L, h0, h1, a);
}
