// Canvas abstraction for instrument/display drawing. All draw code takes a `Ctx2D` so it can run against
// a real CanvasRenderingContext2D (browser), an OffscreenCanvas context, or a mock in node tests.

export type Ctx2D = CanvasRenderingContext2D;

export interface CanvasLike {
  width: number;
  height: number;
  getContext(id: '2d', opts?: CanvasRenderingContext2DSettings): Ctx2D | null;
}

/** Create a drawing surface (browser only). Returns null where no canvas implementation exists (node tests). */
export function createCanvas(w: number, h: number): CanvasLike | null {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c as unknown as CanvasLike;
  }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h) as unknown as CanvasLike;
  return null;
}

/**
 * Minimal recording-free mock of a 2D context: every method is a no-op, measureText returns a width
 * proportional to the string length, gradients accept colour stops. Used by tests (and as a safe fallback).
 */
export function createMockCtx(): Ctx2D {
  const store: Record<string | symbol, unknown> = {
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic',
    globalAlpha: 1, globalCompositeOperation: 'source-over', lineCap: 'butt', lineJoin: 'miter', shadowBlur: 0, shadowColor: 'transparent',
    canvas: { width: 512, height: 512 },
  };
  const grad = { addColorStop: () => undefined };
  const fns: Record<string, (...a: unknown[]) => unknown> = {
    measureText: (s: unknown) => ({ width: String(s).length * 6, actualBoundingBoxAscent: 7, actualBoundingBoxDescent: 2 }),
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => ({}),
    getImageData: (_x: unknown, _y: unknown, w: unknown, h: unknown) => ({ data: new Uint8ClampedArray(Math.max(1, Number(w) * Number(h) * 4)), width: w, height: h }),
    createImageData: (w: unknown, h: unknown) => ({ data: new Uint8ClampedArray(Math.max(1, Number(w) * Number(h) * 4)), width: w, height: h }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    isPointInPath: () => false,
  };
  const check = (a: unknown[]) => {
    for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) mockStats.nonFinite++;
  };
  return new Proxy(store, {
    get(t, p) {
      if (p in t) return t[p];
      if (typeof p === 'string' && fns[p]) return (...a: unknown[]) => { mockStats.calls++; check(a); return fns[p](...a); };
      return (...a: unknown[]) => { mockStats.calls++; check(a); return undefined; };
    },
    set(t, p, v) { t[p] = v; return true; },
  }) as unknown as Ctx2D;
}

/** Counters of the mock context (tests check that no NaN/Infinity reaches the canvas API). */
export const mockStats = { calls: 0, nonFinite: 0 };
