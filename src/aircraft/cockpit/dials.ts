// Analog instrument faces painted with canvas 2D into the static atlas. Alpha encodes the surface type for
// the cockpit shader: 0 = cut-out (discarded), ~0.6 = opaque face, 1 = backlit legend (glows at night).
import type { Ctx2D } from './ctx';
import { circle, font, line, rng, roundRect } from './draw';
import { ASI_C172, ASI_FA18_STBY, ASI_STBY, DEG2RAD, dialAngle } from './instruments';

/** Base alpha of non-backlit opaque surfaces. */
export const BASE_ALPHA = 0.6;

export const rgbaBase = (r: number, g: number, b: number) => `rgba(${r},${g},${b},${BASE_ALPHA})`;

/** Fill the whole rect with an opaque non-backlit base colour (replaces alpha). */
export function base(ctx: Ctx2D, w: number, h: number, r: number, g: number, b: number) {
  ctx.save();
  ctx.globalCompositeOperation = 'copy';
  ctx.fillStyle = rgbaBase(r, g, b);
  ctx.fillRect(-8, -8, w + 16, h + 16);
  ctx.restore();
}
/** Draw without changing the surface alpha (non-backlit print, wear, screws). */
export function unlit(ctx: Ctx2D, fn: () => void) {
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  fn();
  ctx.restore();
}
/** Cut a hole (alpha 0). */
export function cut(ctx: Ctx2D, fn: () => void) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
  fn();
  ctx.restore();
}

/** Subtle crackle/wear texture on a base (non-backlit). */
export function wear(ctx: Ctx2D, w: number, h: number, seed: number, amount = 1) {
  const r = rng(seed);
  unlit(ctx, () => {
    const n = Math.floor((w * h) / 900 * amount);
    for (let i = 0; i < n; i++) {
      const x = r() * w, y = r() * h, s = 1 + r() * 2.2;
      ctx.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.05)';
      ctx.fillRect(x, y, s, s);
    }
    // a few scratches
    ctx.lineWidth = 0.8;
    for (let i = 0; i < Math.floor(amount * (w + h) / 260); i++) {
      ctx.strokeStyle = `rgba(200,200,200,${0.04 + r() * 0.05})`;
      const x = r() * w, y = r() * h, a = r() * Math.PI, L = 10 + r() * 60;
      line(ctx, x, y, x + Math.cos(a) * L, y + Math.sin(a) * L);
    }
  });
}

const P = (cx: number, cy: number, r: number, a: number): [number, number] => [cx + Math.sin(a) * r, cy - Math.cos(a) * r];

export interface ScaleSpec {
  /** value → angle knots (deg from 12 o'clock, clockwise). */
  knots: [number, number][];
  from: number;
  to: number;
  minor: number;
  major: number;
  /** Label every `labelEvery` (defaults to major). */
  labelEvery?: number;
  label?: (v: number) => string;
  /** Colour arcs: [v0, v1, colour, inner radius frac, width frac]. */
  arcs?: [number, number, string, number, number][];
  /** Radial lines (limits): [value, colour]. */
  redlines?: [number, string][];
  numeralSize?: number;
  /** Tick outer radius fraction. */
  rOuter?: number;
  numeralRadius?: number;
}

/** Generic round dial face. */
export function dialFace(ctx: Ctx2D, S: number, sc: ScaleSpec, titles: [string, number, number][] = [], seed = 1) {
  base(ctx, S, S, 10, 10, 11);
  const cx = S / 2, cy = S / 2, R = S * 0.5 * (sc.rOuter ?? 0.94);
  wear(ctx, S, S, seed, 0.4);
  const ang = (v: number) => dialAngle(v, sc.knots);
  for (const [v0, v1, col, ri, wf] of sc.arcs ?? []) {
    ctx.strokeStyle = col; ctx.lineWidth = S * wf;
    ctx.beginPath();
    const a0 = ang(v0) - Math.PI / 2, a1 = ang(v1) - Math.PI / 2;
    ctx.arc(cx, cy, R * ri, a0, a1);
    ctx.stroke();
  }
  ctx.strokeStyle = '#f4f4f0'; ctx.fillStyle = '#f4f4f0';
  const n = Math.round((sc.to - sc.from) / sc.minor);
  for (let i = 0; i <= n; i++) {
    const v = sc.from + i * sc.minor;
    const major = Math.abs(((v - sc.from) / sc.major) - Math.round((v - sc.from) / sc.major)) < 1e-6;
    const a = ang(v);
    const L = major ? S * 0.075 : S * 0.04;
    ctx.lineWidth = major ? S * 0.011 : S * 0.006;
    const [x0, y0] = P(cx, cy, R, a), [x1, y1] = P(cx, cy, R - L, a);
    line(ctx, x0, y0, x1, y1);
    const le = sc.labelEvery ?? sc.major;
    if (Math.abs(((v - sc.from) / le) - Math.round((v - sc.from) / le)) < 1e-6 && sc.label) {
      const s = sc.label(v);
      if (s) {
        const [tx, ty] = P(cx, cy, sc.numeralRadius ?? R - S * 0.14, a);
        ctx.font = font(sc.numeralSize ?? S * 0.085, 'sans');
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(s, tx, ty);
      }
    }
  }
  for (const [v, col] of sc.redlines ?? []) {
    ctx.strokeStyle = col; ctx.lineWidth = S * 0.016;
    const a = ang(v);
    const [x0, y0] = P(cx, cy, R + S * 0.01, a), [x1, y1] = P(cx, cy, R - S * 0.09, a);
    line(ctx, x0, y0, x1, y1);
  }
  for (const [t, y, sz] of titles) {
    ctx.font = font(S * sz, 'cond');
    ctx.fillStyle = '#f0f0ea'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(t, cx, cy + S * y);
  }
}

// ---------------------------------------------------------------- C172 gauges
export function paintAsiC172(vs0: number, vs: number, vfe: number, vno: number, vne: number) {
  return (ctx: Ctx2D, S: number) => {
    dialFace(ctx, S, {
      knots: ASI_C172, from: 40, to: 200, minor: 5, major: 10, labelEvery: 20, label: (v) => String(v),
      arcs: [[vs0, vfe, '#f2f2f2', 0.72, 0.03], [vs, vno, '#18b030', 0.8, 0.045], [vno, vne, '#f0d020', 0.8, 0.045]],
      redlines: [[vne, '#e01010']], numeralSize: S * 0.09,
    }, [['AIRSPEED', -0.16, 0.06], ['KNOTS', 0.17, 0.065]], 11);
    ctx.font = font(S * 0.05, 'cond'); ctx.fillStyle = '#d0d0d0'; ctx.textAlign = 'center';
    ctx.fillText('MPH', S * 0.5, S * 0.3);
  };
}

export function paintAltimeter(ctx: Ctx2D, S: number) {
  base(ctx, S, S, 10, 10, 11);
  wear(ctx, S, S, 21, 0.4);
  const cx = S / 2, cy = S / 2, R = S * 0.47;
  ctx.strokeStyle = '#f4f4f0'; ctx.fillStyle = '#f4f4f0';
  for (let i = 0; i < 50; i++) {
    const a = (i / 50) * Math.PI * 2, major = i % 5 === 0;
    ctx.lineWidth = major ? S * 0.012 : S * 0.006;
    const [x0, y0] = P(cx, cy, R, a), [x1, y1] = P(cx, cy, R - (major ? S * 0.075 : S * 0.04), a);
    line(ctx, x0, y0, x1, y1);
    if (major) {
      const [tx, ty] = P(cx, cy, R - S * 0.14, a);
      ctx.font = font(S * 0.1, 'sans'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(i / 5), tx, ty);
    }
  }
  ctx.font = font(S * 0.055, 'cond'); ctx.textAlign = 'center';
  ctx.fillText('ALT', cx, cy - S * 0.2);
  ctx.font = font(S * 0.04, 'cond');
  ctx.fillText('100 FEET', cx - S * 0.02, cy - S * 0.13);
  ctx.fillText('1000 FT', cx, cy + S * 0.3);
  // Kollsman window (cut-out; the pressure drum sits behind)
  cut(ctx, () => { ctx.fillRect(cx + S * 0.16, cy - S * 0.045, S * 0.2, S * 0.09); });
  ctx.strokeStyle = '#888'; ctx.lineWidth = S * 0.006; ctx.strokeRect(cx + S * 0.16, cy - S * 0.045, S * 0.2, S * 0.09);
  // low-altitude crosshatch flag window
  unlit(ctx, () => {
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, S * 0.12, Math.PI * 1.1, Math.PI * 1.4); ctx.lineTo(cx, cy); ctx.closePath(); ctx.clip();
    ctx.fillStyle = '#111'; ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = '#c8c8c8'; ctx.lineWidth = S * 0.01;
    for (let k = -10; k < 10; k++) line(ctx, cx + k * S * 0.03, cy - S * 0.2, cx + k * S * 0.03 + S * 0.2, cy);
    ctx.restore();
  });
}

/** Kollsman / pressure drum strip (behind the window): "1013  29.92". */
export function paintKollsman(ctx: Ctx2D, w: number, h: number) {
  base(ctx, w, h, 225, 225, 215);
  ctx.fillStyle = '#111'; ctx.font = font(h * 0.55, 'sans');
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('29.92', w * 0.5, h * 0.52);
  unlit(ctx, () => { ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(0, 0, w, h * 0.12); ctx.fillRect(0, h * 0.88, w, h * 0.12); });
}

export function paintVsi(fullScale: number, sweepDeg: number, labelK: number, title: string, sub: string) {
  return (ctx: Ctx2D, S: number) => {
    const knots: [number, number][] = [[-fullScale, -90 - sweepDeg], [fullScale, -90 + sweepDeg]];
    dialFace(ctx, S, {
      knots, from: -fullScale, to: fullScale, minor: fullScale / 20, major: fullScale / 4, labelEvery: fullScale / 4,
      label: (v) => (Math.abs(v) < 1e-6 ? '0' : String(Math.abs(v) / labelK)), numeralSize: S * 0.085,
    }, [], 31);
    ctx.font = font(S * 0.055, 'cond'); ctx.fillStyle = '#f0f0ea'; ctx.textAlign = 'center';
    ctx.fillText('UP', S * 0.32, S * 0.36); ctx.fillText('DOWN', S * 0.32, S * 0.66);
    ctx.font = font(S * 0.045, 'cond');
    ctx.fillText(title, S * 0.6, S * 0.45); ctx.fillText(sub, S * 0.6, S * 0.55);
  };
}

export function paintTurnCoordinator(ctx: Ctx2D, S: number) {
  base(ctx, S, S, 10, 10, 11);
  wear(ctx, S, S, 41, 0.4);
  const cx = S / 2, cy = S * 0.48;
  ctx.strokeStyle = '#f4f4f0'; ctx.fillStyle = '#f4f4f0';
  ctx.lineWidth = S * 0.018;
  // index marks at wings-level and at the standard-rate (20°) wing-down position, both sides
  for (const side of [-1, 1]) {
    for (const a of [0, 20]) {
      const ang = a * DEG2RAD;
      line(ctx, cx + side * Math.cos(ang) * S * 0.36, cy + Math.sin(ang) * S * 0.36, cx + side * Math.cos(ang) * S * 0.45, cy + Math.sin(ang) * S * 0.45);
    }
  }
  ctx.font = font(S * 0.08, 'sans'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('L', cx - S * 0.36, cy + S * 0.22);
  ctx.fillText('R', cx + S * 0.36, cy + S * 0.22);
  ctx.font = font(S * 0.05, 'cond');
  ctx.fillText('TURN COORDINATOR', cx, cy - S * 0.22);
  ctx.fillText('2 MIN', cx, cy + S * 0.3);
  ctx.font = font(S * 0.035, 'cond');
  ctx.fillText('NO PITCH', cx, cy + S * 0.38); ctx.fillText('INFORMATION', cx, cy + S * 0.42);
  ctx.fillText('D.C. ELEC.', cx, cy - S * 0.3);
  // inclinometer tube (curved, glass with fluid)
  unlit(ctx, () => {
    ctx.strokeStyle = '#cfd8c8'; ctx.lineWidth = S * 0.08; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(cx, cy - S * 0.62, S * 0.84, Math.PI / 2 - 0.26, Math.PI / 2 + 0.26); ctx.stroke();
    ctx.strokeStyle = '#222'; ctx.lineWidth = S * 0.006;
    for (const s of [-1, 1]) { const a = Math.PI / 2 + s * 0.045; line(ctx, cx + Math.cos(a) * S * 0.78, cy - S * 0.62 + Math.sin(a) * S * 0.78, cx + Math.cos(a) * S * 0.9, cy - S * 0.62 + Math.sin(a) * S * 0.9); }
  });
}

export function paintAttitudeCard(ctx: Ctx2D, w: number, h: number) {
  // card: horizon at the centre, ±60° pitch over ±h/2 (5.33 px per deg for h=640 per 120° → scale = h/2/60)
  const ppd = h / 2 / 60;
  const g = ctx.createLinearGradient(0, 0, 0, h / 2);
  g.addColorStop(0, '#1d4f9c'); g.addColorStop(1, '#4b8de0');
  ctx.globalCompositeOperation = 'copy';
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h / 2);
  ctx.globalCompositeOperation = 'source-over';
  const g2 = ctx.createLinearGradient(0, h / 2, 0, h);
  g2.addColorStop(0, '#6a4420'); g2.addColorStop(1, '#3a2410');
  ctx.fillStyle = g2; ctx.fillRect(0, h / 2, w, h / 2);
  // re-apply base alpha (non-backlit) over everything
  const img = ctx.globalAlpha; void img;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = `rgba(0,0,0,${BASE_ALPHA})`;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
  ctx.strokeStyle = '#f4f4f4'; ctx.fillStyle = '#f4f4f4';
  ctx.lineWidth = h * 0.006;
  line(ctx, 0, h / 2, w, h / 2);
  for (let p = -60; p <= 60; p += 5) {
    if (p === 0) continue;
    const y = h / 2 - p * ppd;
    const L = p % 10 === 0 ? w * 0.22 : w * 0.1;
    ctx.lineWidth = h * 0.004;
    line(ctx, w / 2 - L / 2, y, w / 2 + L / 2, y);
    if (p % 10 === 0 && Math.abs(p) <= 30) {
      ctx.font = font(w * 0.06, 'sans'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.abs(p)), w / 2 - L / 2 - w * 0.06, y);
      ctx.fillText(String(Math.abs(p)), w / 2 + L / 2 + w * 0.06, y);
    }
  }
  // converging ground lines (perspective) as on C172 AI
  ctx.lineWidth = h * 0.004;
  for (const a of [-45, -30, 30, 45]) {
    const t = a * DEG2RAD;
    line(ctx, w / 2, h / 2, w / 2 + Math.sin(t) * w * 0.4, h / 2 + Math.cos(t) * w * 0.4);
  }
}

/** Bank scale ring (fixed): transparent centre, black ring with bank marks 10/20/30/60/90. */
export function paintAttitudeRing(ctx: Ctx2D, S: number) {
  base(ctx, S, S, 12, 12, 13);
  const cx = S / 2, cy = S / 2;
  cut(ctx, () => { ctx.beginPath(); ctx.arc(cx, cy, S * 0.36, 0, Math.PI * 2); ctx.fill(); });
  // upper half sky-blue ring segment, lower half brown (as on the C172 AI case ring)
  unlit(ctx, () => {
    ctx.fillStyle = '#2a5ea8';
    ctx.beginPath(); ctx.arc(cx, cy, S * 0.47, Math.PI, 0); ctx.arc(cx, cy, S * 0.36, 0, Math.PI, true); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#5a3a1c';
    ctx.beginPath(); ctx.arc(cx, cy, S * 0.47, 0, Math.PI); ctx.arc(cx, cy, S * 0.36, Math.PI, 0, true); ctx.closePath(); ctx.fill();
  });
  ctx.strokeStyle = '#f4f4f4'; ctx.fillStyle = '#f4f4f4';
  for (const a of [-90, -60, -30, -20, -10, 0, 10, 20, 30, 60, 90]) {
    const t = a * DEG2RAD;
    ctx.lineWidth = Math.abs(a) % 30 === 0 ? S * 0.014 : S * 0.008;
    const L = Math.abs(a) % 30 === 0 ? S * 0.1 : S * 0.06;
    if (a === 0) {
      const [x, y] = P(cx, cy, S * 0.46, 0);
      ctx.beginPath(); ctx.moveTo(x, y + S * 0.08); ctx.lineTo(x - S * 0.03, y); ctx.lineTo(x + S * 0.03, y); ctx.closePath(); ctx.fill();
      continue;
    }
    const [x0, y0] = P(cx, cy, S * 0.46, t), [x1, y1] = P(cx, cy, S * 0.46 - L, t);
    line(ctx, x0, y0, x1, y1);
  }
  for (const a of [-45, 45]) {
    const [x, y] = P(cx, cy, S * 0.43, a * DEG2RAD);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - S * 0.018, y - S * 0.03); ctx.lineTo(x + S * 0.018, y - S * 0.03); ctx.closePath(); ctx.fill();
  }
}

/** Compass rose card (rotating DG/HSI card). Transparent outside the card. */
export function paintCompassRose(ctx: Ctx2D, S: number, opts: { bg?: [number, number, number]; numeralsInside?: boolean } = {}) {
  const [r, g, b] = opts.bg ?? [14, 14, 15];
  base(ctx, S, S, r, g, b);
  const cx = S / 2, cy = S / 2, R = S * 0.49;
  cut(ctx, () => { ctx.beginPath(); ctx.rect(0, 0, S, S); ctx.arc(cx, cy, R, 0, Math.PI * 2, true); ctx.fill('evenodd'); });
  ctx.strokeStyle = '#f4f4f0'; ctx.fillStyle = '#f4f4f0';
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2, major = i % 2 === 0;
    ctx.lineWidth = major ? S * 0.01 : S * 0.006;
    const [x0, y0] = P(cx, cy, R * 0.98, a), [x1, y1] = P(cx, cy, R * 0.98 - (major ? S * 0.06 : S * 0.035), a);
    line(ctx, x0, y0, x1, y1);
    if (i % 6 === 0) {
      const deg = i * 5;
      const lab = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : String(deg / 10);
      const [tx, ty] = P(cx, cy, R * 0.98 - S * 0.12, a);
      ctx.save(); ctx.translate(tx, ty); ctx.rotate(a);
      ctx.font = font(S * (deg % 90 === 0 ? 0.11 : 0.085), 'sans'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(lab, 0, 0);
      ctx.restore();
    }
  }
}

/** DG / HSI fixed overlay: lubber line, 45° index marks and the miniature aircraft, transparent elsewhere. */
export function paintDGOverlay(ctx: Ctx2D, S: number) {
  ctx.save(); ctx.globalCompositeOperation = 'copy'; ctx.fillStyle = 'rgba(0,0,0,0)'; ctx.fillRect(-8, -8, S + 16, S + 16); ctx.restore();
  const cx = S / 2, cy = S / 2;
  ctx.fillStyle = '#f08a10';
  ctx.beginPath(); ctx.moveTo(cx, cy - S * 0.33); ctx.lineTo(cx - S * 0.025, cy - S * 0.27); ctx.lineTo(cx + S * 0.025, cy - S * 0.27); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f4f4f0';
  for (const a of [45, 90, 135, 180, 225, 270, 315]) {
    const t = a * DEG2RAD;
    const [x, y] = P(cx, cy, S * 0.33, t);
    ctx.save(); ctx.translate(x, y); ctx.rotate(t);
    ctx.fillRect(-S * 0.006, 0, S * 0.012, S * 0.05);
    ctx.restore();
  }
  // miniature aircraft
  ctx.fillStyle = '#f08a10';
  ctx.fillRect(cx - S * 0.012, cy - S * 0.13, S * 0.024, S * 0.24);
  ctx.fillRect(cx - S * 0.12, cy - S * 0.03, S * 0.24, S * 0.026);
  ctx.fillRect(cx - S * 0.05, cy + S * 0.09, S * 0.1, S * 0.02);
}
export { roundRect };

export function paintTach(ctx: Ctx2D, S: number) {
  dialFace(ctx, S, {
    knots: [[0, -135], [3500, 135]], from: 0, to: 3500, minor: 100, major: 500, label: (v) => String(v / 100),
    arcs: [[2100, 2700, '#18b030', 0.86, 0.05]], redlines: [[2700, '#e01010']], numeralSize: S * 0.095,
  }, [['RPM', -0.17, 0.07], ['X 100', -0.09, 0.05]], 51);
  // hour meter window
  cut(ctx, () => ctx.fillRect(S * 0.34, S * 0.62, S * 0.32, S * 0.09));
  ctx.font = font(S * 0.035, 'cond'); ctx.fillStyle = '#e0e0e0'; ctx.textAlign = 'center';
  ctx.fillText('HOURS', S * 0.5, S * 0.76);
}

/** C172S dual-needle engine cluster face (w×h): left scale pivots at the left edge, right scale at the right edge. */
export function paintCluster(left: { title: string; labels: string[]; arcs: [number, number, string][] }, right: { title: string; labels: string[]; arcs: [number, number, string][] }) {
  return (ctx: Ctx2D, w: number, h: number) => {
    base(ctx, w, h, 12, 12, 13);
    wear(ctx, w, h, 61, 0.4);
    for (const [side, spec] of [[-1, left], [1, right]] as [number, typeof left][]) {
      const px = side < 0 ? w * 0.06 : w * 0.94, py = h * 0.62, R = h * 0.5;
      // scale sweeps ±45° around the horizontal (pointing inwards)
      const a0 = side < 0 ? -Math.PI / 4 : Math.PI + Math.PI / 4, a1 = side < 0 ? Math.PI / 4 : Math.PI - Math.PI / 4;
      const angAt = (f: number) => a0 + (a1 - a0) * f;
      for (const [f0, f1, col] of spec.arcs) {
        ctx.strokeStyle = col; ctx.lineWidth = h * 0.06;
        ctx.beginPath();
        if (side < 0) ctx.arc(px, py, R, -angAt(f1), -angAt(f0)); else ctx.arc(px, py, R, -angAt(f0), -angAt(f1));
        ctx.stroke();
      }
      ctx.strokeStyle = '#f4f4f0'; ctx.fillStyle = '#f4f4f0';
      for (let i = 0; i <= 8; i++) {
        const a = -angAt(i / 8);
        ctx.lineWidth = i % 2 === 0 ? h * 0.018 : h * 0.01;
        const L = i % 2 === 0 ? h * 0.1 : h * 0.06;
        line(ctx, px + Math.cos(a) * (R + h * 0.04), py + Math.sin(a) * (R + h * 0.04), px + Math.cos(a) * (R + h * 0.04 - L), py + Math.sin(a) * (R + h * 0.04 - L));
      }
      spec.labels.forEach((lab, k) => {
        if (!lab) return;
        const f = spec.labels.length > 1 ? k / (spec.labels.length - 1) : 0.5;
        const a = -angAt(f);
        ctx.font = font(h * 0.1, 'sans'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(lab, px + Math.cos(a) * (R - h * 0.14), py + Math.sin(a) * (R - h * 0.14));
      });
      ctx.font = font(h * 0.085, 'cond'); ctx.textAlign = 'center';
      ctx.fillText(spec.title, w * 0.5 + side * w * 0.22, h * 0.12);
    }
    ctx.strokeStyle = '#555'; ctx.lineWidth = 2; line(ctx, w / 2, h * 0.05, w / 2, h * 0.95);
  };
}

/** Flap position indicator (0/10/20/30). */
export function paintFlapIndicator(ctx: Ctx2D, w: number, h: number) {
  base(ctx, w, h, 14, 14, 15);
  ctx.strokeStyle = '#f0f0f0'; ctx.fillStyle = '#f0f0f0';
  ctx.font = font(h * 0.12, 'sans'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ['0°', '10°', '20°', 'FULL'].forEach((l, i) => {
    const y = h * (0.15 + i * 0.24);
    ctx.lineWidth = h * 0.02; line(ctx, w * 0.1, y, w * 0.32, y);
    ctx.fillText(l, w * 0.38, y);
  });
  ctx.font = font(h * 0.09, 'cond'); ctx.textAlign = 'center';
}

/** Compass card strip for the wet compass drum: 0..360 over the width (repeating), letters/numbers each 30°. */
export function paintCompassStrip(ctx: Ctx2D, w: number, h: number) {
  base(ctx, w, h, 18, 18, 18);
  ctx.strokeStyle = '#f2f2ea'; ctx.fillStyle = '#f2f2ea';
  for (let d = 0; d <= 360; d += 5) {
    const x = (d / 360) * w;
    ctx.lineWidth = d % 10 === 0 ? h * 0.03 : h * 0.018;
    line(ctx, x, h * 0.62, x, h * (d % 10 === 0 ? 0.88 : 0.78));
    if (d % 30 === 0) {
      const lab = d % 360 === 0 ? 'N' : d === 90 ? 'E' : d === 180 ? 'S' : d === 270 ? 'W' : String(d / 10);
      ctx.font = font(h * 0.38, 'sans'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(lab, x, h * 0.34);
    }
  }
}

/** VOR CDI face overlay (dots + TO/FR window) – transparent centre ring for the OBS card behind. */
export function paintCdiFace(ctx: Ctx2D, S: number) {
  ctx.save(); ctx.globalCompositeOperation = 'copy'; ctx.fillStyle = 'rgba(0,0,0,0)'; ctx.fillRect(-8, -8, S + 16, S + 16); ctx.restore();
  const cx = S / 2, cy = S / 2;
  ctx.fillStyle = '#f2f2f2';
  for (let k = -5; k <= 5; k++) {
    if (k === 0) continue;
    circle(ctx, cx + k * S * 0.055, cy, S * 0.012, '#f2f2f2');
  }
  ctx.strokeStyle = '#f2f2f2'; ctx.lineWidth = S * 0.01;
  ctx.beginPath(); ctx.arc(cx, cy, S * 0.04, 0, Math.PI * 2); ctx.stroke();
  // course index
  ctx.fillStyle = '#f08a10';
  ctx.beginPath(); ctx.moveTo(cx, cy - S * 0.33); ctx.lineTo(cx - S * 0.03, cy - S * 0.4); ctx.lineTo(cx + S * 0.03, cy - S * 0.4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(20,20,20,0.95)';
  ctx.fillRect(cx + S * 0.12, cy - S * 0.2, S * 0.14, S * 0.08);
  ctx.font = font(S * 0.05, 'sans'); ctx.fillStyle = '#f2f2f2'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('TO', cx + S * 0.19, cy - S * 0.16);
  ctx.font = font(S * 0.045, 'cond');
  ctx.fillText('NAV 1', cx, cy + S * 0.2);
}

// ---------------------------------------------------------------- standby instruments
export function paintStbyAsi(maxKt: 400 | 850) {
  return (ctx: Ctx2D, S: number) => {
    const knots = maxKt === 400 ? ASI_STBY : ASI_FA18_STBY;
    dialFace(ctx, S, {
      knots, from: maxKt === 400 ? 60 : 60, to: maxKt, minor: maxKt === 400 ? 10 : 10, major: maxKt === 400 ? 50 : 50,
      labelEvery: maxKt === 400 ? 50 : 100, label: (v) => (v % 100 === 0 || maxKt === 400 ? String(v) : ''), numeralSize: S * 0.085,
    }, [['KNOTS', 0.18, 0.06]], 71);
  };
}

export function paintStbyAlt(ctx: Ctx2D, S: number) {
  paintAltimeter(ctx, S);
}

export function paintFa18Vvi(ctx: Ctx2D, S: number) {
  const knots: [number, number][] = [[-6000, -90 - 170], [-4000, -90 - 145], [-2000, -90 - 100], [-1000, -90 - 60], [0, -90], [1000, -90 + 60], [2000, -90 + 100], [4000, -90 + 145], [6000, -90 + 170]];
  dialFace(ctx, S, { knots, from: -6000, to: 6000, minor: 500, major: 1000, labelEvery: 1000, label: (v) => (Math.abs(v) % 2000 === 0 || v === 1000 || v === -1000 ? String(Math.abs(v) / 1000) : ''), numeralSize: S * 0.085 }, [['VERTICAL', 0.12, 0.05], ['VELOCITY', 0.18, 0.05], ['FT/MIN X1000', 0.25, 0.045]], 81);
}

/** FA-18 VVI needle angle (rad from 12 o'clock) – non-linear scale matching paintFa18Vvi. */
export const FA18_VVI_KNOTS: [number, number][] = [[-6000, -260], [-4000, -235], [-2000, -190], [-1000, -150], [0, -90], [1000, -30], [2000, 10], [4000, 55], [6000, 80]];
