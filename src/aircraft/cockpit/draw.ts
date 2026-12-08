// Shared 2D drawing helpers for displays and dial faces (fonts, text, 7-segment digits, gauges, symbols).
import type { Ctx2D } from './ctx';

const fontCache = new Map<string, string>();
/** Cached CSS font string. kind: 'mono' (display glyphs), 'sans' (placards/dials), 'cond' (narrow placards). */
export function font(size: number, kind: 'mono' | 'sans' | 'cond' | 'serif' = 'sans', weight: 'normal' | 'bold' = 'bold'): string {
  const key = kind + weight + size.toFixed(1);
  let f = fontCache.get(key);
  if (!f) {
    const fam = kind === 'mono' ? '"Consolas","DejaVu Sans Mono","Menlo","Courier New",monospace'
      : kind === 'cond' ? '"Arial Narrow","Roboto Condensed","Helvetica Neue",Arial,sans-serif'
        : kind === 'serif' ? 'Georgia,"Times New Roman",serif' : '"Helvetica Neue",Helvetica,Arial,sans-serif';
    f = `${weight} ${size.toFixed(1)}px ${fam}`;
    fontCache.set(key, f);
  }
  return f;
}

export function text(ctx: Ctx2D, s: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'center', kind: 'mono' | 'sans' | 'cond' | 'serif' = 'mono', baseline: CanvasTextBaseline = 'middle') {
  ctx.font = font(size, kind);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(s, x, y);
}

export function strokeText(ctx: Ctx2D, s: string, x: number, y: number, size: number, color: string, width: number, align: CanvasTextAlign = 'center', kind: 'mono' | 'sans' | 'cond' = 'mono') {
  ctx.font = font(size, kind);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.strokeText(s, x, y);
}

export function line(ctx: Ctx2D, x0: number, y0: number, x1: number, y1: number) {
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
}

export function circle(ctx: Ctx2D, x: number, y: number, r: number, fill?: string, stroke?: string, lw = 1) {
  ctx.beginPath(); ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}

export function roundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

/** Seeded PRNG for deterministic texture noise. */
export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- 7-segment digits
//  segments: a top, b upper right, c lower right, d bottom, e lower left, f upper left, g middle
const SEG: Record<string, string> = {
  '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg', '5': 'acdfg', '6': 'acdefg', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg',
  '-': 'g', ' ': '', A: 'abcefg', b: 'cdefg', B: 'cdefg', C: 'adef', c: 'deg', d: 'bcdeg', D: 'bcdeg', E: 'adefg', F: 'aefg', G: 'acdef', H: 'bcefg', h: 'cefg',
  I: 'ef', J: 'bcde', L: 'def', n: 'ceg', N: 'abcef', o: 'cdeg', O: 'abcdef', P: 'abefg', r: 'eg', R: 'eg', S: 'acdfg', t: 'defg', T: 'defg', U: 'bcdef', u: 'cde', Y: 'bcdfg', _: 'd',
};

/**
 * Draw a 7-segment string. Each digit cell is h*0.6 wide (+gap); '.' and ':' take no cell of their own.
 * `off` draws unlit segments (LCD ghosting). Returns the end x.
 */
export function seg7(ctx: Ctx2D, s: string, x: number, y: number, h: number, on: string, off?: string, slant = 0.08, align: 'left' | 'right' = 'left'): number {
  const w = h * 0.56, gap = h * 0.16, t = Math.max(1, h * 0.12);
  let cells = 0;
  for (const ch of s) if (ch !== '.' && ch !== ':') cells++;
  const total = cells * (w + gap);
  let cx = align === 'right' ? x - total : x;
  const segPath = (k: string, ox: number) => {
    const sl = (yy: number) => ox + (y + h - yy) * slant; // slant offset at height yy (y is top)
    const hw = t / 2;
    const x0 = 0, x1 = w, y0 = y, ym = y + h / 2, y1 = y + h;
    ctx.beginPath();
    const P = (px: number, py: number, first = false) => { const X = sl(py) + px; if (first) ctx.moveTo(X, py); else ctx.lineTo(X, py); };
    switch (k) {
      case 'a': P(x0 + t, y0, true); P(x1 - t, y0); P(x1 - t - hw, y0 + t); P(x0 + t + hw, y0 + t); break;
      case 'd': P(x0 + t, y1, true); P(x1 - t, y1); P(x1 - t - hw, y1 - t); P(x0 + t + hw, y1 - t); break;
      case 'g': P(x0 + t, ym, true); P(x0 + t + hw, ym - hw); P(x1 - t - hw, ym - hw); P(x1 - t, ym); P(x1 - t - hw, ym + hw); P(x0 + t + hw, ym + hw); break;
      case 'f': P(x0, y0 + t, true); P(x0 + t, y0 + t + hw); P(x0 + t, ym - hw); P(x0, ym - hw * 0.2); break;
      case 'e': P(x0, ym + hw * 0.2, true); P(x0 + t, ym + hw); P(x0 + t, y1 - t - hw); P(x0, y1 - t); break;
      case 'b': P(x1, y0 + t, true); P(x1 - t, y0 + t + hw); P(x1 - t, ym - hw); P(x1, ym - hw * 0.2); break;
      case 'c': P(x1, ym + hw * 0.2, true); P(x1 - t, ym + hw); P(x1 - t, y1 - t - hw); P(x1, y1 - t); break;
    }
    ctx.closePath();
    ctx.fill();
  };
  for (const ch of s) {
    if (ch === '.' || ch === ':') {
      ctx.fillStyle = on;
      const px = cx - gap * 0.55 + (ch === ':' ? 0 : 0);
      if (ch === '.') { ctx.beginPath(); ctx.arc(px + (y + h - (y + h)) * slant, y + h - t * 0.5, t * 0.6, 0, Math.PI * 2); ctx.fill(); }
      else { for (const yy of [y + h * 0.3, y + h * 0.7]) { ctx.beginPath(); ctx.arc(px + (y + h - yy) * slant, yy, t * 0.55, 0, Math.PI * 2); ctx.fill(); } }
      continue;
    }
    const lit = SEG[ch] ?? SEG[ch.toUpperCase()] ?? '';
    for (const k of 'abcdefg') {
      const isOn = lit.includes(k);
      if (!isOn && !off) continue;
      ctx.fillStyle = isOn ? on : off!;
      segPath(k, cx);
    }
    cx += w + gap;
  }
  return cx;
}

// ---------------------------------------------------------------- display widgets
/** Horizontal bar gauge with optional caution/limit marks (0..1 fractions). */
export function barGauge(ctx: Ctx2D, x: number, y: number, w: number, h: number, frac: number, color: string, outline = '#c8c8c8', marks: [number, string][] = []) {
  frac = Math.max(0, Math.min(1, Number.isFinite(frac) ? frac : 0));
  ctx.fillStyle = '#101418';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w * frac, h);
  ctx.strokeStyle = outline; ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, w, h);
  for (const [m, c] of marks) { ctx.strokeStyle = c; ctx.lineWidth = 2.5; line(ctx, x + w * m, y - 3, x + w * m, y + h + 3); }
}

/**
 * Round-dial style arc gauge used on glass engine pages. a0/a1: angles (rad, canvas convention 0 = east,
 * clockwise positive). bands: [from, to, colour] in value fractions.
 */
export function arcGauge(ctx: Ctx2D, cx: number, cy: number, r: number, frac: number, a0: number, a1: number, bands: [number, number, string][], needle = '#ffffff', lw = 4) {
  frac = Math.max(-0.05, Math.min(1.08, Number.isFinite(frac) ? frac : 0));
  ctx.lineCap = 'butt';
  ctx.strokeStyle = '#d8d8d8'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, r, a0, a1); ctx.stroke();
  for (const [f0, f1, c] of bands) {
    ctx.strokeStyle = c; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.arc(cx, cy, r - lw / 2 - 1, a0 + (a1 - a0) * f0, a0 + (a1 - a0) * f1); ctx.stroke();
  }
  // filled sector up to the value
  const a = a0 + (a1 - a0) * frac;
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, r - 2, a0, a); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = needle; ctx.lineWidth = 3;
  line(ctx, cx, cy, cx + Math.cos(a) * (r + 2), cy + Math.sin(a) * (r + 2));
}

/** Aircraft own-ship symbol (triangle-ish jet silhouette) pointing up, centred at (x,y). */
export function ownship(ctx: Ctx2D, x: number, y: number, s: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - s);
  ctx.lineTo(x + s * 0.18, y - s * 0.2);
  ctx.lineTo(x + s * 0.8, y + s * 0.15);
  ctx.lineTo(x + s * 0.8, y + s * 0.32);
  ctx.lineTo(x + s * 0.15, y + s * 0.2);
  ctx.lineTo(x + s * 0.12, y + s * 0.7);
  ctx.lineTo(x + s * 0.35, y + s * 0.9);
  ctx.lineTo(x + s * 0.35, y + s);
  ctx.lineTo(x - s * 0.35, y + s);
  ctx.lineTo(x - s * 0.35, y + s * 0.9);
  ctx.lineTo(x - s * 0.12, y + s * 0.7);
  ctx.lineTo(x - s * 0.15, y + s * 0.2);
  ctx.lineTo(x - s * 0.8, y + s * 0.32);
  ctx.lineTo(x - s * 0.8, y + s * 0.15);
  ctx.lineTo(x - s * 0.18, y - s * 0.2);
  ctx.closePath();
  ctx.fill();
}

/** Clamp helper for drawing (finite, bounded). */
export const cl = (x: number, lo: number, hi: number) => (Number.isFinite(x) ? (x < lo ? lo : x > hi ? hi : x) : lo);
