// Flight HUD drawn on one full-screen Canvas 2D (redrawn at <= 30 Hz by UiSystem).
import type { AircraftInfo, AircraftState } from '../sim/types';
import { aoaBand, dirFromHeadingElevation, endurance, flightPath, fmtDec, fmtInt, hudChips, minusLabel, projectDirection, windComponents, type Warning } from './hudLogic';
import { INFO, infoPanelSize, isPortraitHud, layoutChipPanel, layoutHud, type ChipPanelLayout, type HudLayout, type HudObstacles, type Insets, type Rect } from './hudLayout';
import { altitudeTapeSteps, headingTicks, linearTicks, speedTapeSteps } from './tapes';
import { altUnit, altValue, formatClock, formatDistance, formatDuration, formatHeading, speedUnit, speedValue, vsUnit, vsValue, type UnitSystem } from './units';

const C = {
  fg: '#eaf6ff', soft: 'rgba(234,246,255,.88)', dim: 'rgba(234,246,255,.62)', rd2: '#ff8a8a', cy: '#7fe3ff', am: '#ffc247', rd: '#ff4d4d', gn: '#5ff0a0',
  glass: 'rgba(8,16,26,.72)', glass2: 'rgba(8,16,26,.88)', line: 'rgba(255,255,255,.16)',
  /** Tape bands: more opaque than the panels so the scale stays readable over snow and haze. */
  tape: 'rgba(8,16,26,.8)',
};
const DEG = Math.PI / 180;
const FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif';

export interface AircraftHudFrame {
  s: AircraftState; info: AircraftInfo; units: UnitSystem;
  camMode: string; camQ: ArrayLike<number>; fovY: number; aspect: number;
  warnings: Warning[]; time: number; tod: number;
  airport: { icao: string; distance: number; bearing: number } | null;
  /** Cockpit view: only warnings and a minimal strip. */
  minimal: boolean;
  /** Show the minimal speed/altitude/heading strip in cockpit view (settings.hudCockpitStrip, default off). */
  cockpitStrip?: boolean;
}
export interface CharacterHudFrame {
  mode: string; agl: number | null; vs: number; groundSpeed: number; heading: number;
  windX: number; windZ: number; aad: number | null; canopyOpen: boolean; units: UnitSystem; time: number;
}

export class Hud {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private W = 1; private H = 1; private dpr = 1; private u = 1;
  /** User HUD size factor (settings.hudScale). */
  private scale = 1;
  private pt: [number, number] = [0, 0];
  private pt2: [number, number] = [0, 0];
  /** DOM elements and touch controls the HUD keeps clear of (set by UiSystem). */
  private obstacles: HudObstacles = {};
  private safe: Insets | undefined;
  /** Surface scale of the DOM overlays (--ui): sizes of loading chip, tip and toasts in the layout. */
  private ui = 1;
  private lay: HudLayout | null = null;
  private chipLay: ChipPanelLayout | null = null; private chipKey = '';
  private widths = new Map<string, number>();
  /** Top (px) for the DOM status stack below heading tape and warnings; clear line above the bottom centre. */
  private statusTop = 96; private clearBottom = 50;

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'hud';
    this.canvas.setAttribute('aria-hidden', 'true'); // visual only; warnings are announced via a live region
    parent.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight);
    if (w === this.W && h === this.H && dpr === this.dpr) return;
    this.W = w; this.H = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.u = Math.max(0.75, Math.min(2.2, Math.min(w / 1280, h / 720))) * this.scale;
    this.widths.clear(); this.chipKey = '';
  }

  /** Menu button, minimap, touch controls and safe-area insets (px in the HUD's coordinates). */
  setObstacles(o: HudObstacles, safe?: Insets, ui = 1) { this.obstacles = o; this.safe = safe; this.ui = ui; }
  /** Where DOM overlays go: `stackTop` below heading tape/warnings, `bottomClear` above panels and touch controls. */
  get status(): { stackTop: number; bottomClear: number } { return { stackTop: this.statusTop, bottomClear: this.clearBottom }; }
  /**
   * Places of the DOM overlays from the last layout: loading chip (`chipSide`: on the left below ☰ instead of in the
   * status stack), toast stack and tip; `overlaysTop`: tip and toasts join the status stack; `maxToasts`: 1 or 2.
   */
  get overlays(): (Pick<HudLayout, 'loadChip' | 'chipSide' | 'toast' | 'prompt' | 'overlaysTop' | 'maxToasts'> & { H: number }) | null {
    const l = this.lay;
    return l && { H: this.H, loadChip: l.loadChip, chipSide: l.chipSide, toast: l.toast, prompt: l.prompt, overlaysTop: l.overlaysTop, maxToasts: l.maxToasts };
  }
  /**
   * Layout without drawing: DOM overlays still keep clear of the touch controls. `off` = the HUD is switched off
   * (setting or photo mode): there is no heading tape, the status stack starts at the top edge.
   */
  layoutIdle(off = false) {
    this.relayout(null, null, false);
    if (off) this.statusTop = 14 + (this.safe?.t ?? 0);
  }

  private relayout(left: { w: number; h: number } | null, right: { w: number; h: number } | null, ball: boolean, strip: { w: number; h: number } | null = null): HudLayout {
    const l = layoutHud({ W: this.W, H: this.H, u: this.u, ui: this.ui, safe: this.safe, left, right, strip, ball, ...this.obstacles });
    this.lay = l; this.statusTop = l.stackTop; this.clearBottom = l.bottomClear;
    return l;
  }
  /** Real font size for a design size: never below 11 px, also on small viewports (u = 0.75) and with a small HUD scale. */
  private px(size: number): number { return Math.max(11, Math.round(Math.max(12, size) * this.u)); }
  /** Text width in px for a design size (same font as txt()). Cached until the next resize. */
  private measure = (s: string, size: number, weight: number): number => {
    const px = this.px(size), key = `${weight}|${px}|${s}`;
    let w = this.widths.get(key);
    if (w === undefined) {
      if (this.widths.size > 600) this.widths.clear();
      this.ctx.font = `${weight} ${px}px ${FONT}`;
      w = this.ctx.measureText(s).width;
      this.widths.set(key, w);
    }
    return w;
  };

  /** Applies the HUD size and opacity settings (takes effect on the next resize). */
  setAppearance(scale: number, opacity: number) {
    this.scale = scale;
    this.canvas.style.opacity = String(opacity);
    this.W = 0; // force resize() to recompute the layout unit
  }

  clear() {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private begin() {
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.W, this.H);
    c.shadowColor = 'rgba(0,0,0,.55)'; c.shadowBlur = 3 * this.u; c.shadowOffsetX = 0; c.shadowOffsetY = 0;
    c.lineCap = 'round'; c.lineJoin = 'round';
  }

  // ------------------------------------------------------------------ primitives
  /** `strong`: dark contour of at least 1 px around the glyphs (tape digits over bright terrain). */
  private txt(s: string, x: number, y: number, size: number, color = C.fg, align: CanvasTextAlign = 'left', weight = 500, strong = false) {
    const c = this.ctx;
    c.font = `${weight} ${this.px(size)}px ${FONT}`;
    c.fillStyle = color; c.textAlign = align; c.textBaseline = 'middle';
    // the stroke is centred on the outline: a line width of 2 px shows 1 px outside the glyph
    c.strokeStyle = strong ? 'rgba(0,0,0,.9)' : 'rgba(0,0,0,.6)'; c.lineWidth = strong ? Math.max(2, 2 * this.u) : Math.max(1, this.u);
    c.strokeText(s, x, y);
    c.fillText(s, x, y);
  }
  private rr(x: number, y: number, w: number, h: number, r: number) {
    const c = this.ctx; c.beginPath(); c.roundRect(x, y, w, h, r);
  }
  private panel(x: number, y: number, w: number, h: number, fill = C.glass, r = 10) {
    const c = this.ctx; const u = this.u;
    c.save(); c.shadowBlur = 0;
    this.rr(x, y, w, h, r * u); c.fillStyle = fill; c.fill();
    c.lineWidth = 1; c.strokeStyle = C.line; c.stroke();
    c.restore();
  }
  private chip(label: string, x: number, y: number, w: number, color: string, on: boolean, flash = false) {
    const c = this.ctx, u = this.u;
    c.save(); c.shadowBlur = 0;
    this.rr(x, y, w, 22 * u, 11 * u);
    c.fillStyle = on ? color + '2e' : 'rgba(255,255,255,.04)';
    c.fill(); c.lineWidth = 1; c.strokeStyle = on ? color : 'rgba(255,255,255,.12)'; c.stroke();
    c.restore();
    this.txt(label, x + w / 2, y + 11.5 * u, 12, on ? (flash ? C.am : color) : C.soft, 'center', 600);
  }

  // ------------------------------------------------------------------ aircraft HUD
  drawAircraft(f: AircraftHudFrame) {
    this.begin();
    const u = this.u, cx = this.W / 2;
    let l: HudLayout;
    if (!f.minimal) {
      const chips = hudChips(f.s, f.info, Math.floor(f.time * 4) % 2 === 0);
      const key = chips.map((c) => c.variants.join('|') || c.text).join('§');
      if (!this.chipLay || key !== this.chipKey) { this.chipLay = layoutChipPanel(chips, this.measure, u, this.W - 40 * u); this.chipKey = key; }
      const info = this.infoLines(f);
      // portrait phones: one line under the heading tape instead of the panel that would lie on the aircraft
      const portrait = isPortraitHud(this.W, this.H);
      const line = portrait ? this.stripLine(f) : '';
      const right = portrait ? null : infoPanelSize(info.map((t) => this.measure(t.text, 12, t.weight)), u, this.W - 40 * u);
      const strip = portrait ? { w: Math.min(this.measure(line, 12, 600) + 20 * u, this.W - 40 * u), h: 22 * u } : null;
      l = this.relayout(this.chipLay, right, f.camMode !== 'chase', strip);
      if (l.strip) this.infoStrip(l.strip, line, f);
      this.headingTape(f, l.heading.cx, l.heading.y, l.heading.w);
      this.speedTape(f, l);
      this.altTape(f, l);
      if (f.camMode === 'chase') this.ladder(f);
      else if (l.ball) this.attitudeBall(f, l.ball.x, l.ball.y);
      if (l.left) this.lowerLeft(f, l.left, chips, this.chipLay);
      if (l.right) this.lowerRight(f, l.right, info);
    } else {
      l = this.relayout(null, null, false);
      if (f.cockpitStrip) this.minimalStrip(f, this.obstacles.touch ? this.H - l.bottomClear - 6 * u : this.H - 22 * u);
    }
    // warnings are drawn last and may cover other blocks: they always have priority
    const bottom = this.warnings(f.warnings, f.time, cx, l.warnY);
    if (bottom !== null) this.statusTop = bottom + 8 * u;
  }

  // ---- tapes
  private speedTape(f: AircraftHudFrame, l: HudLayout) {
    const c = this.ctx, u = this.u, { s, info, units } = f;
    const { x, y, w, h } = l.speed;
    const unit = speedUnit(units) as 'kt' | 'km/h';
    const st = speedTapeSteps(unit);
    const v = speedValue(s.ias, units);
    const ppu = h / st.span;
    this.panel(x, y, w, h, C.tape);
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.shadowBlur = 0;
    const midY = y + h / 2;
    const yOf = (val: number) => midY - (val - v) * ppu;
    // speed bands on the inner edge
    const band = (a: number, b: number, col: string) => {
      const y1 = yOf(speedValue(b, units)), y0 = yOf(speedValue(a, units));
      c.fillStyle = col; c.fillRect(x + w - 5 * u, y1, 4 * u, y0 - y1);
    };
    band(info.vs0, info.vs, 'rgba(255,255,255,.8)');
    band(info.vs, info.vne * 0.88, 'rgba(95,240,160,.85)');
    band(info.vne * 0.88, info.vne, 'rgba(255,194,71,.9)');
    band(info.vne, info.vne * 1.6, 'rgba(255,77,77,.9)');
    for (const t of linearTicks(v, st.span, st.minor, st.majorEvery)) {
      if (t.value < 0) continue;
      const ty = yOf(t.value);
      c.strokeStyle = t.major ? C.soft : C.dim; c.lineWidth = 1;
      c.beginPath(); c.moveTo(x + w - 7 * u, ty); c.lineTo(x + w - (t.major ? 17 : 12) * u, ty); c.stroke();
      if (t.label) this.txt(t.label, x + w - 22 * u, ty, 14, C.fg, 'right', 500, true);
    }
    // V-speed bugs
    const airliner = s.id === 'a320';
    const bugs: [number, string][] = [...(airliner ? [[(s.flaps > 0.3 ? info.vs0 : info.vs) * 1.23, 'VLS'] as [number, string]] : []), [info.vs0, 'S0'], [info.vfe, 'FE'], [info.vy, 'Y'], [info.vapp, 'A'], [info.vr, 'R']];
    c.shadowBlur = 0;
    for (const [val, lab] of bugs) {
      if (!(val > 0)) continue;
      if (lab === 'R' && !s.onGround) continue;
      if (lab === 'A' && s.agl > 600) continue;
      if (lab === 'Y' && s.agl < 300) continue;
      const by = yOf(speedValue(val, units));
      if (by < y - 4 || by > y + h + 4) continue;
      c.fillStyle = C.cy; c.beginPath(); c.moveTo(x + w - 5 * u, by); c.lineTo(x + w + 0 * u, by - 4 * u); c.lineTo(x + w + 0 * u, by + 4 * u); c.fill();
      this.txt(lab, x + 6 * u, by, 10, C.cy, 'left', 600);
    }
    c.restore();
    // readout
    this.panel(x - 2 * u, midY - 17 * u, w + 4 * u, 34 * u, C.glass2, 8);
    this.txt(String(Math.max(0, Math.round(v))), x + w - 12 * u, midY, 22, C.fg, 'right', 600, true);
    this.txt(unit.toUpperCase() + (s.id === 'a320' ? '  VMO' : ''), x + 8 * u, y - 11 * u, 13, C.soft, 'left', 700, true);
    // GS / TAS / G / Mach: below the tape, or left of it when there is little height (layout.compact)
    const ix = l.speedInfo.x + l.speedInfo.w, gy = l.speedInfo.y + (l.compact ? 8 : 12) * u;
    this.txt(`GS ${Math.round(speedValue(s.groundSpeed, units))}`, ix, gy, 12, C.soft, 'right', 500);
    this.txt(`TAS ${Math.round(speedValue(s.tas, units))}`, ix, gy + 16 * u, 12, C.soft, 'right', 500);
    const g = s.gForce[1];
    const gcol = g > info.maxG * 0.9 || g < info.minG * 0.9 ? C.rd : g > info.maxG * 0.7 ? C.am : C.fg;
    this.txt(`G ${fmtDec(g, 1)}`, ix, gy + 32 * u, 14, gcol, 'right', 600);
    if (s.mach > 0.3) this.txt(`M ${fmtDec(s.mach, 2)}`, ix, gy + 48 * u, 13, C.cy, 'right', 600);
    // AoA indexer
    this.aoaIndexer(f, x + w + 12 * u, midY, Math.min(1, (h - 8 * u) / (104 * u)));
  }

  /** `k` shrinks the indexer on very short tapes. */
  private aoaIndexer(f: AircraftHudFrame, x: number, y: number, k = 1) {
    const c = this.ctx, u = this.u, s = f.s;
    const { band } = aoaBand(s.aoa, s.id, s.stalled);
    const blink = Math.floor(f.time * 5) % 2 === 0;
    const lamps: [number, string, boolean][] = [
      [-22, band === 'stall' ? C.rd : C.am, band === 'high' || band === 'stall'],
      [0, C.gn, band === 'ok'],
      [22, C.cy, band === 'low'],
    ];
    c.save(); c.shadowBlur = 0;
    this.rr(x, y - 40 * u * k, 18 * u, 80 * u * k, 9 * u); c.fillStyle = C.glass; c.fill(); c.lineWidth = 1; c.strokeStyle = C.line; c.stroke();
    lamps.forEach(([dy, col, on], i) => {
      const lit = on && (band !== 'stall' || i !== 0 || blink);
      c.beginPath(); c.arc(x + 9 * u, y + dy * u * k, 5 * u * Math.max(0.8, k), 0, Math.PI * 2);
      c.fillStyle = lit ? col : 'rgba(255,255,255,.1)'; c.fill();
    });
    c.restore();
    if (k >= 1) this.txt('AOA', x + 9 * u, y + 52 * u, 9, C.dim, 'center', 600);
  }

  private altTape(f: AircraftHudFrame, l: HudLayout) {
    const c = this.ctx, u = this.u, { s, units } = f;
    const { x, y, w, h } = l.alt;
    const unit = altUnit(units) as 'ft' | 'm';
    const st = altitudeTapeSteps(unit);
    const v = altValue(s.altitude, units);
    const ppu = h / st.span;
    this.panel(x, y, w, h, C.tape);
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.shadowBlur = 0;
    const midY = y + h / 2;
    const yOf = (val: number) => midY - (val - v) * ppu;
    // terrain
    const ground = altValue(s.altitude - s.agl, units);
    const gy = yOf(ground);
    if (gy < y + h) {
      c.fillStyle = 'rgba(160,110,60,.35)'; c.fillRect(x, Math.max(y, gy), w, y + h - Math.max(y, gy));
      c.strokeStyle = 'rgba(255,190,110,.9)'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, gy); c.lineTo(x + w, gy); c.stroke();
    }
    for (const t of linearTicks(v, st.span, st.minor, st.majorEvery)) {
      const ty = yOf(t.value);
      c.strokeStyle = t.major ? C.soft : C.dim; c.lineWidth = 1;
      c.beginPath(); c.moveTo(x + 2 * u, ty); c.lineTo(x + (t.major ? 14 : 9) * u, ty); c.stroke();
      if (t.label) this.txt(minusLabel(t.label), x + 20 * u, ty, 14, C.fg, 'left', 500, true);
    }
    c.restore();
    this.panel(x - 2 * u, midY - 17 * u, w + 4 * u, 34 * u, C.glass2, 8);
    const step = unit === 'ft' ? 10 : 1;
    this.txt(fmtInt(v, step), x + w - 10 * u, midY, 21, C.fg, 'right', 600, true);
    this.txt(unit.toUpperCase(), x + w - 4 * u, y - 11 * u, 13, C.soft, 'right', 700, true);
    // AGL: below the tape, or left of it in compact mode
    const aglLimit = unit === 'ft' ? 2500 : 760;
    const aglV = altValue(s.agl, units);
    if (aglV < aglLimit) {
      const col = aglV < (unit === 'ft' ? 500 : 150) ? C.am : C.cy;
      // compact: in the label band above the tape, left of the unit (which is not repeated)
      if (l.compact) this.txt(`AGL ${fmtInt(aglV, step)}`, x + 2 * u, y - 11 * u, 12, col, 'left', 600, true);
      else this.txt(`AGL ${fmtInt(aglV, step)} ${unit}`, l.aglInfo.x + l.aglInfo.w, l.aglInfo.y + 12 * u, 13, col, 'right', 600);
    }
    // VSI
    const vx = x + w + 14 * u, vh = l.vsiH;
    const vsMax = units === 'aviation' ? 2000 : 10;
    const vsv = vsValue(s.verticalSpeed, units);
    const k = Math.max(-1, Math.min(1, vsv / vsMax));
    c.save(); c.shadowBlur = 0;
    this.rr(vx, midY - vh / 2, 6 * u, vh, 3 * u); c.fillStyle = C.tape; c.fill(); c.lineWidth = 1; c.strokeStyle = C.line; c.stroke();
    c.fillStyle = C.dim; c.fillRect(vx - 2 * u, midY - 0.5, 10 * u, 1);
    const py = midY - (k * vh) / 2;
    c.fillStyle = k < -0.5 && s.agl < 300 ? C.am : C.cy;
    c.beginPath(); c.moveTo(vx - 6 * u, py); c.lineTo(vx + 1 * u, py - 5 * u); c.lineTo(vx + 1 * u, py + 5 * u); c.fill();
    c.restore();
    const vsStr = units === 'aviation' ? fmtInt(Math.max(-9900, Math.min(9900, vsv)), 50, true) : fmtDec(Math.max(-99, Math.min(99, vsv)), 1, true);
    this.txt(vsStr, vx - 4 * u, midY + vh / 2 + 14 * u, 12, C.soft, 'left', 500);
    this.txt(vsUnit(units), vx - 4 * u, midY - vh / 2 - 10 * u, 12, C.soft, 'left', 500);
  }

  private headingTape(f: AircraftHudFrame, cx: number, y: number, w: number) {
    const c = this.ctx, u = this.u, s = f.s;
    // constant scale (deg per px): a narrower tape shows fewer degrees instead of squeezing the labels
    const h = 30 * u, span = Math.max(20, Math.min(60, (w / (440 * u)) * 60));
    const x = cx - w / 2, ppd = w / span;
    const hd = ((s.heading / DEG) % 360 + 360) % 360;
    this.panel(x, y + 30 * u, w, h, C.tape);
    c.save(); c.beginPath(); c.rect(x, y + 30 * u, w, h); c.clip(); c.shadowBlur = 0;
    for (const t of headingTicks(hd, span)) {
      const tx = cx + (t.value - hd) * ppd;
      c.strokeStyle = t.major ? C.soft : C.dim; c.lineWidth = 1;
      c.beginPath(); c.moveTo(tx, y + 30 * u + h); c.lineTo(tx, y + 30 * u + h - (t.major ? 9 : 5) * u); c.stroke();
      if (t.label) this.txt(t.label, tx, y + 30 * u + 11 * u, t.label.length === 1 ? 14 : 12, t.label.length === 1 ? C.cy : C.fg, 'center', t.label.length === 1 ? 700 : 500, true);
    }
    // track diamond
    const fp = flightPath(s.velocity[0], s.velocity[1], s.velocity[2]);
    if (fp.speed > 5) {
      let d = fp.track / DEG - hd; d = ((d + 540) % 360) - 180;
      if (Math.abs(d) < span / 2) {
        const tx = cx + d * ppd;
        c.strokeStyle = C.gn; c.lineWidth = 1.5; c.beginPath(); c.moveTo(tx, y + 30 * u + h - 12 * u); c.lineTo(tx + 4 * u, y + 30 * u + h - 8 * u); c.lineTo(tx, y + 30 * u + h - 4 * u); c.lineTo(tx - 4 * u, y + 30 * u + h - 8 * u); c.closePath(); c.stroke();
      }
    }
    // airport bearing bug
    if (f.airport) {
      let d = f.airport.bearing / DEG - hd; d = ((d + 540) % 360) - 180;
      if (Math.abs(d) < span / 2) {
        const tx = cx + d * ppd;
        c.fillStyle = C.cy; c.beginPath(); c.moveTo(tx, y + 30 * u + 1); c.lineTo(tx - 4 * u, y + 30 * u + 7 * u); c.lineTo(tx + 4 * u, y + 30 * u + 7 * u); c.fill();
      }
    }
    c.restore();
    this.panel(cx - 28 * u, y, 56 * u, 26 * u, C.glass2, 8);
    this.txt(formatHeading(s.heading), cx, y + 13.5 * u, 18, C.fg, 'center', 600, true);
    c.save(); c.shadowBlur = 0; c.fillStyle = C.cy; c.beginPath(); c.moveTo(cx, y + 28 * u); c.lineTo(cx - 4 * u, y + 34 * u); c.lineTo(cx + 4 * u, y + 34 * u); c.fill(); c.restore();
  }

  // ---- attitude
  private ladder(f: AircraftHudFrame) {
    const c = this.ctx, u = this.u, s = f.s, W = this.W, H = this.H;
    const { camQ, fovY, aspect } = f;
    const P = this.pt, P1 = this.pt2;
    c.save(); c.shadowBlur = 2 * u; c.lineWidth = 1.5;
    const maxDx = W * 0.16, maxDy = H * 0.3;
    for (let p = -30; p <= 30; p += 5) {
      if (p !== 0 && p % 10 !== 0 && Math.abs(p) > 15) continue;
      const d = dirFromHeadingElevation(s.heading, p * DEG);
      if (!projectDirection(camQ, fovY, aspect, d[0], d[1], d[2], W, H, P)) continue;
      const dx = P[0] - W / 2, dy = P[1] - H / 2;
      const fade = Math.max(0, 1 - Math.max(Math.abs(dx) / (maxDx * 1.6), Math.abs(dy) / (maxDy * 1.6)));
      if (fade <= 0.02 && p !== 0) continue;
      const d1 = dirFromHeadingElevation(s.heading + 0.02, p * DEG);
      if (!projectDirection(camQ, fovY, aspect, d1[0], d1[1], d1[2], W, H, P1)) continue;
      const ang = Math.atan2(P1[1] - P[1], P1[0] - P[0]);
      const half = (p === 0 ? 170 : 46) * u;
      c.save(); c.translate(P[0], P[1]); c.rotate(ang);
      c.globalAlpha = p === 0 ? 0.85 : 0.75 * fade;
      c.strokeStyle = p === 0 ? C.fg : C.cy;
      if (p < 0) c.setLineDash([6 * u, 5 * u]);
      const gap = p === 0 ? 38 * u : 14 * u;
      c.beginPath(); c.moveTo(-half, 0); c.lineTo(-gap, 0); c.moveTo(gap, 0); c.lineTo(half, 0); c.stroke();
      if (p !== 0) {
        c.setLineDash([]);
        const t = (p > 0 ? 6 : -6) * u;
        c.beginPath(); c.moveTo(-half, 0); c.lineTo(-half, t); c.moveTo(half, 0); c.lineTo(half, t); c.stroke();
        this.txt(String(Math.abs(p)), -half - 10 * u, 0, 11, C.cy, 'right', 500);
        this.txt(String(Math.abs(p)), half + 10 * u, 0, 11, C.cy, 'left', 500);
      }
      c.restore();
    }
    // flight path marker
    const v = s.velocity;
    const fp = flightPath(v[0], v[1], v[2]);
    if (fp.speed > 3) {
      const inv = 1 / fp.speed;
      if (projectDirection(camQ, fovY, aspect, v[0] * inv, v[1] * inv, v[2] * inv, W, H, P)) {
        c.globalAlpha = 1; c.shadowBlur = 3 * u; c.strokeStyle = C.gn; c.lineWidth = 2;
        const r = 8 * u;
        c.beginPath(); c.arc(P[0], P[1], r, 0, Math.PI * 2);
        c.moveTo(P[0] - r, P[1]); c.lineTo(P[0] - r - 12 * u, P[1]);
        c.moveTo(P[0] + r, P[1]); c.lineTo(P[0] + r + 12 * u, P[1]);
        c.moveTo(P[0], P[1] - r); c.lineTo(P[0], P[1] - r - 9 * u);
        c.stroke();
      }
    }
    c.restore();
  }

  private attitudeBall(f: AircraftHudFrame, x: number, y: number) {
    const c = this.ctx, u = this.u, s = f.s, r = 46 * u;
    c.save(); c.shadowBlur = 0;
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.clip();
    c.translate(x, y); c.rotate(-s.roll);
    const ppd = 1.5 * u, off = s.pitch / DEG * ppd;
    c.fillStyle = 'rgba(70,140,200,.75)'; c.fillRect(-r * 2, -r * 2 + off, r * 4, r * 2);
    c.fillStyle = 'rgba(120,86,50,.8)'; c.fillRect(-r * 2, off, r * 4, r * 2);
    c.strokeStyle = C.fg; c.lineWidth = 1.5; c.beginPath(); c.moveTo(-r, off); c.lineTo(r, off); c.stroke();
    c.lineWidth = 1; c.strokeStyle = 'rgba(255,255,255,.6)';
    for (let p = -30; p <= 30; p += 10) { if (!p) continue; const yy = off - p * ppd; c.beginPath(); c.moveTo(-8 * u, yy); c.lineTo(8 * u, yy); c.stroke(); }
    c.restore();
    c.save(); c.shadowBlur = 0;
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.strokeStyle = C.line; c.lineWidth = 2; c.stroke();
    c.strokeStyle = C.am; c.lineWidth = 2.5; c.beginPath();
    c.moveTo(x - 24 * u, y); c.lineTo(x - 9 * u, y); c.lineTo(x - 9 * u, y + 5 * u); c.moveTo(x + 24 * u, y); c.lineTo(x + 9 * u, y); c.lineTo(x + 9 * u, y + 5 * u);
    c.moveTo(x - 1, y); c.lineTo(x + 1, y); c.stroke();
    c.restore();
  }

  // ---- lower clusters
  private lowerLeft(f: AircraftHudFrame, r: Rect, chips: ReturnType<typeof hudChips>, lay: ChipPanelLayout) {
    const c = this.ctx, u = this.u, { s, info } = f;
    const { x, y, w, h } = r;
    this.panel(x, y, w, h);
    this.txt('SCHUB', x + 14 * u, y + 16 * u, 10, C.dim, 'left', 600);
    const bx = x + 62 * u, bw = w - 62 * u - 62 * u, by = y + 11 * u;
    c.save(); c.shadowBlur = 0;
    this.rr(bx, by, bw, 10 * u, 5 * u); c.fillStyle = 'rgba(255,255,255,.1)'; c.fill();
    const t = Math.max(0, Math.min(1, s.throttle));
    const milFrac = info.hasAfterburner ? 0.9 : 1;
    const fillw = Math.min(t, milFrac) * bw;
    if (fillw > 0.5) { this.rr(bx, by, fillw, 10 * u, 5 * u); c.fillStyle = C.cy; c.fill(); }
    if (info.hasAfterburner) {
      const ab = Math.max(s.afterburner, 0);
      if (ab > 0.01) { c.fillStyle = C.am; c.fillRect(bx + 0.9 * bw, by, ab * 0.1 * bw, 10 * u); }
      c.fillStyle = C.soft; c.fillRect(bx + 0.9 * bw - 0.5, by - 2 * u, 1, 14 * u);
    }
    c.restore();
    this.txt(`${Math.round(t * 100)} %`, x + w - 12 * u, y + 16 * u, 13, C.fg, 'right', 600);
    // chips: sized by their text and wrapped by layoutChipPanel (nothing overlaps, nothing leaves the panel)
    chips.forEach((ch, i) => {
      const q = lay.chips[i];
      if (q) this.chip(ch.text, x + q.x, y + q.y, q.w, C[ch.color], ch.on, ch.flash);
    });
  }

  /** Text lines of the lower-right panel (also measured for the panel width). */
  private infoLines(f: AircraftHudFrame): { text: string; color: string; weight: number }[] {
    const { s, units } = f;
    const wc = windComponents(s.windAtAircraft[0], s.windAtAircraft[2], s.heading);
    const calm = wc.speed <= 0.5;
    const hw = Math.round(speedValue(Math.abs(wc.headwind), units)), xw = Math.round(speedValue(Math.abs(wc.crosswind), units));
    const endu = endurance(s.fuel, s.fuelFlow);
    const fuelPct = s.fuelCapacity > 0 ? s.fuel / s.fuelCapacity : 1;
    const ap = f.airport;
    return [
      { text: calm ? 'WINDSTILLE' : `WIND ${formatHeading(wc.from)}° / ${Math.round(speedValue(wc.speed, units))} ${speedUnit(units)}`, color: C.fg, weight: 600 },
      { text: calm ? '' : `${wc.headwind >= 0 ? 'Gegenw.' : 'Rückenw.'} ${hw}  ·  Seitenw. ${xw} ${wc.crosswind >= 0 ? 'R' : 'L'}`, color: C.soft, weight: 400 },
      { text: `TREIBSTOFF ${Math.round(s.fuel)} kg${endu !== null ? '  ·  ' + formatDuration(endu) : ''}`, color: fuelPct < 0.15 ? C.am : C.fg, weight: 500 },
      { text: ap ? `${ap.icao}  ${formatDistance(ap.distance, units)}  ${formatHeading(ap.bearing)}°` : '—', color: C.cy, weight: 500 },
      { text: `LOKALZEIT ${formatClock(f.tod)}`, color: C.soft, weight: 500 },
    ];
  }

  /** Portrait: nearest airport, wind and fuel on one line («LSZH 0,3 NM 096° · 270°/12 kt · 480 kg»). */
  private stripLine(f: AircraftHudFrame): string {
    const { s, units } = f, ap = f.airport;
    const wc = windComponents(s.windAtAircraft[0], s.windAtAircraft[2], s.heading);
    const parts = [
      ap ? `${ap.icao} ${formatDistance(ap.distance, units)} ${formatHeading(ap.bearing)}°` : '',
      wc.speed <= 0.5 ? 'Windstille' : `${formatHeading(wc.from)}°/${Math.round(speedValue(wc.speed, units))} ${speedUnit(units)}`,
      `${Math.round(s.fuel)} kg`,
    ];
    return parts.filter(Boolean).join('  ·  ');
  }
  private infoStrip(r: Rect, line: string, f: AircraftHudFrame) {
    const { s } = f, u = this.u;
    this.panel(r.x, r.y, r.w, r.h, C.tape, 8);
    const low = s.fuelCapacity > 0 && s.fuel / s.fuelCapacity < 0.15;
    // shrink to the strip if the measured line was clipped to the viewport width
    const c = this.ctx, w = this.measure(line, 12, 600), k = Math.min(1, (r.w - 12 * u) / Math.max(1, w));
    c.save(); c.translate(r.x + r.w / 2, r.y + r.h / 2 + 0.5 * u); c.scale(k, 1);
    this.txt(line, 0, 0, 12, low ? C.am : C.fg, 'center', 600);
    c.restore();
  }

  private lowerRight(f: AircraftHudFrame, r: Rect, lines: { text: string; color: string; weight: number }[]) {
    const c = this.ctx, u = this.u, { s } = f;
    const { x, y, w, h } = r;
    this.panel(x, y, w, h);
    // wind dial
    const rx = x + 14 * u + 24 * u, ry = y + h / 2;
    const wc = windComponents(s.windAtAircraft[0], s.windAtAircraft[2], s.heading);
    c.save(); c.shadowBlur = 0;
    c.beginPath(); c.arc(rx, ry, 24 * u, 0, Math.PI * 2); c.strokeStyle = C.line; c.lineWidth = 1; c.stroke();
    c.fillStyle = C.dim; c.fillRect(rx - 0.5, ry - 27 * u, 1, 4 * u);
    if (wc.speed > 0.5) {
      c.translate(rx, ry); c.rotate(wc.rel);
      const len = Math.min(22, 8 + wc.speed * 1.2) * u;
      c.strokeStyle = C.cy; c.fillStyle = C.cy; c.lineWidth = 2;
      c.beginPath(); c.moveTo(0, len * 0.7); c.lineTo(0, -len); c.stroke();
      c.beginPath(); c.moveTo(0, -len - 3 * u); c.lineTo(-5 * u, -len + 6 * u); c.lineTo(5 * u, -len + 6 * u); c.fill();
    }
    c.restore();
    // five lines, 18u apart (16/34/52/70/88u): no line touches its neighbour
    const tx = x + INFO.textX * u;
    lines.forEach((ln, i) => { if (ln.text) this.txt(ln.text, tx, y + INFO.lineY[i] * u, 12, ln.color, 'left', ln.weight); });
  }

  private minimalStrip(f: AircraftHudFrame, y: number) {
    const { s, units } = f;
    const txt = `${Math.round(speedValue(s.ias, units))} ${speedUnit(units)}   ${fmtInt(altValue(s.altitude, units))} ${altUnit(units)}   ${formatHeading(s.heading)}°`;
    this.txt(txt, this.W / 2, y, 12, 'rgba(234,246,255,.55)', 'center', 400);
  }

  /** Draws up to two warning boxes; returns the bottom edge (px) of the last one, or null without warnings. */
  private warnings(list: Warning[], time: number, cx: number, y: number): number | null {
    if (!list.length) return null;
    const c = this.ctx, u = this.u;
    const on = Math.floor(time * 3) % 2 === 0;
    const maxW = this.W - 24 * u;
    let yy = y;
    for (const w of list.slice(0, 2)) {
      const col = w.level === 'warning' ? C.rd : w.level === 'caution' ? C.am : C.cy;
      const label = (w.level === 'warning' ? '▲ ' : '◆ ') + w.text;
      // long texts shrink to the viewport width (narrow phones) instead of running off the screen
      let size = w.level === 'advisory' ? 17 : 28;
      const full = this.measure(label, size, 700) + 44 * u;
      if (full > maxW) size = Math.max(13, Math.floor((size * (maxW - 44 * u)) / (full - 44 * u)));
      const tw = Math.min(maxW, this.measure(label, size, 700) + 44 * u), th = (size + 18) * u;
      const flashOff = w.flash && !on;
      c.save(); c.shadowBlur = 0;
      this.rr(cx - tw / 2, yy, tw, th, 10 * u);
      c.fillStyle = flashOff ? 'rgba(8,16,26,.5)' : col + (w.level === 'warning' ? 'cc' : '99'); c.fill();
      c.strokeStyle = col; c.lineWidth = 1.5; c.stroke();
      c.restore();
      this.txt(label, cx, yy + th / 2 + 1, size, flashOff ? col : '#fff', 'center', 700);
      yy += th + 8 * u;
    }
    return yy - 8 * u;
  }

  // ------------------------------------------------------------------ on-foot / skydive HUD
  drawCharacter(f: CharacterHudFrame) {
    this.begin();
    this.relayout(null, null, false);
    if (f.mode !== 'freefall' && f.mode !== 'canopy') return;
    const c = this.ctx, u = this.u, W = this.W, H = this.H;
    const x = W - 250 * u, y = H / 2 - 100 * u, w = 220 * u, h = (f.mode === 'freefall' ? 148 : 200) * u;
    this.panel(x, y, w, h);
    const alt = f.agl === null ? '—' : fmtInt(altValue(f.agl, f.units), f.units === 'aviation' ? 10 : 1);
    this.txt('HÖHE ÜBER GRUND', x + 16 * u, y + 20 * u, 10, C.dim, 'left', 600);
    this.txt(`${alt} ${altUnit(f.units)}`, x + 16 * u, y + 46 * u, 28, f.agl !== null && f.agl < 300 && f.mode === 'freefall' ? C.am : C.fg, 'left', 600);
    const sink = -f.vs;
    const fall = Math.abs(sink);
    const sinkTxt = f.mode === 'freefall' ? `${Math.round(fall * 3.6)} km/h` : `${fmtDec(fall, 1)} m/s`;
    this.txt(f.mode === 'freefall' ? 'FALLGESCHWINDIGKEIT' : 'SINKRATE', x + 16 * u, y + 76 * u, 10, C.dim, 'left', 600);
    this.txt(sinkTxt, x + 16 * u, y + 98 * u, 20, C.fg, 'left', 500);
    if (f.mode === 'freefall') {
      if (f.aad !== null) this.txt(`AAD ${Math.round(altValue(f.aad, f.units))} ${altUnit(f.units)}`, x + 16 * u, y + 128 * u, 13, C.soft, 'left', 500);
      // no «Schirm öffnen» here: the key prompt at the bottom centre already says it, once
    } else {
      this.txt('BODENGESCHW.', x + 16 * u, y + 124 * u, 10, C.dim, 'left', 600);
      this.txt(`${Math.round(f.groundSpeed * 3.6)} km/h`, x + 16 * u, y + 146 * u, 18, C.fg, 'left', 500);
      // wind arrow
      const wx = f.windX, wz = f.windZ, sp = Math.hypot(wx, wz);
      const rx = x + w - 44 * u, ry = y + h - 44 * u;
      c.save(); c.shadowBlur = 0;
      c.beginPath(); c.arc(rx, ry, 26 * u, 0, Math.PI * 2); c.strokeStyle = C.line; c.stroke();
      if (sp > 0.3) {
        const ang = Math.atan2(wx, -wz) - f.heading; // blowing-to direction relative to heading
        c.translate(rx, ry); c.rotate(ang);
        c.strokeStyle = c.fillStyle = C.cy; c.lineWidth = 2;
        c.beginPath(); c.moveTo(0, 14 * u); c.lineTo(0, -16 * u); c.stroke();
        c.beginPath(); c.moveTo(0, -22 * u); c.lineTo(-5 * u, -13 * u); c.lineTo(5 * u, -13 * u); c.fill();
      }
      c.restore();
      this.txt(`${Math.round(sp * 3.6)} km/h`, rx, ry + 38 * u, 11, C.soft, 'center', 500);
    }
  }
}
