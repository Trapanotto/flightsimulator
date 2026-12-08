// Pure math used by the tileset traversal (kept free of GL/DOM so it can be unit tested).

/** Screen-space error in pixels of a geometric error `ge` (m) seen from `dist` (m). */
export function screenSpaceError(ge: number, dist: number, viewportHeight: number, fovY: number): number {
  if (ge <= 0) return 0;
  const d = Math.max(dist, 1);
  return (ge * viewportHeight) / (2 * Math.tan(fovY * 0.5) * d);
}

/** Distance (m) from a point to an AABB (0 inside). */
export function distToAABB(px: number, py: number, pz: number, min: ArrayLike<number>, max: ArrayLike<number>, o = 0): number {
  const dx = Math.max(min[o] - px, 0, px - max[o]);
  const dy = Math.max(min[o + 1] - py, 0, py - max[o + 1]);
  const dz = Math.max(min[o + 2] - pz, 0, pz - max[o + 2]);
  return Math.hypot(dx, dy, dz);
}

/** Resolve a (possibly relative) URI against a base URL. Returns null when invalid. */
export function resolveUri(base: string, uri: string): string | null {
  try { return new URL(uri, base).href; } catch { return null; }
}

/** Exponential backoff in ms for the n-th failed attempt (1-based), capped at 60 s. */
export function backoffMs(attempt: number): number {
  return Math.min(60_000, 1000 * 2 ** Math.max(0, attempt - 1));
}

/** True for statuses that mean "this tile does not exist" (cached negatively, never retried). */
export function isMissingStatus(status: number): boolean {
  return status === 403 || status === 404 || status === 410;
}

/** Adaptive LOD multiplier (>= 1) for the screen-space error threshold: grows while the cache is over ~90 % of the budget. */
export function nextLodBias(bias: number, bytes: number, budget: number): number {
  const fill = bytes / budget;
  if (fill > 0.9) return Math.min(3, bias * (fill > 1.0 ? 1.12 : 1.04));
  if (fill < 0.7) return Math.max(1, bias * 0.97);
  return bias;
}

export interface Evictable { lastDrawn: number; dist: number; bytes: number }
/**
 * Which resident tiles to drop. 1) tiles not drawn for `staleFrames` (parents hidden behind resident children, tiles left behind);
 * 2) while still over budget: tiles that were not drawn this frame first, then farthest first, until 85 % of the budget.
 */
export function selectEvictions<T extends Evictable>(tiles: Iterable<T>, bytes: number, budget: number, frame: number, staleFrames = 180): T[] {
  const out: T[] = [];
  const keep: T[] = [];
  let left = bytes;
  for (const t of tiles) {
    if (t.lastDrawn < frame - staleFrames) { out.push(t); left -= t.bytes; } else keep.push(t);
  }
  if (left > budget) {
    const drawnNow = (n: T) => (n.lastDrawn >= frame - 1 ? 1 : 0);
    keep.sort((a, b) => drawnNow(a) - drawnNow(b) || b.dist - a.dist);
    const target = budget * 0.85;
    for (const t of keep) {
      if (left <= target) break;
      out.push(t); left -= t.bytes;
    }
  }
  return out;
}
