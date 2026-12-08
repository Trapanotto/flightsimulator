// HUD layout mathematics (pure, DOM- and canvas-free; tested in __tests__/hudLayout.test.ts).
// All results are CSS px in the HUD canvas' coordinate system. «u» is the HUD unit (Hud.u): design sizes are
// written in units and multiplied by u, exactly like the drawing code in hud.ts.

export interface Rect { x: number; y: number; w: number; h: number }
export interface Insets { l: number; t: number; r: number; b: number }
/** Text width in px for a font of `size` design units (the caller multiplies by u) and the given weight. */
export type Measure = (text: string, size: number, weight: number) => number;

export const NO_INSETS: Insets = { l: 0, t: 0, r: 0, b: 0 };

export const intersects = (a: Rect, b: Rect, gap = 0) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
const overlapsX = (a: Rect, b: Rect, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap;
export const inside = (a: Rect, outer: Rect, eps = 0.01) =>
  a.x >= outer.x - eps && a.y >= outer.y - eps && a.x + a.w <= outer.x + outer.w + eps && a.y + a.h <= outer.y + outer.h + eps;

// ------------------------------------------------------------------ lower-left chip panel

export interface ChipSpec {
  text: string;
  /** Other labels the same chip can show; the widest one reserves the width so the row does not jump. */
  variants?: readonly string[];
}
export interface ChipPanelLayout {
  /** Panel size. */
  w: number; h: number; rows: number;
  /** One rectangle per chip, relative to the panel origin. */
  chips: Rect[];
}

/** Design constants of the chip panel (HUD units). */
export const CHIP = { font: 12, weight: 600, padX: 16, height: 22, gap: 6, rowGap: 4, side: 12, header: 30, bottom: 10, minWidth: 300 } as const;

/** Width of one chip: widest label + 16u inner padding. */
export function chipWidth(c: ChipSpec, measure: Measure, u: number): number {
  let w = measure(c.text, CHIP.font, CHIP.weight);
  if (c.variants) for (const v of c.variants) w = Math.max(w, measure(v, CHIP.font, CHIP.weight));
  return Math.ceil(w + CHIP.padX * u);
}

function flow(widths: number[], inner: number, gap: number): { rows: number[][]; widest: number } {
  const rows: number[][] = [[]];
  let x = 0, widest = 0;
  widths.forEach((w, i) => {
    let row = rows[rows.length - 1];
    if (row.length && x + gap + w > inner + 1e-6) { row = []; rows.push(row); x = 0; }
    x += (row.length ? gap : 0) + w;
    row.push(i);
    widest = Math.max(widest, x);
  });
  return { rows, widest };
}

/**
 * Chip panel under the thrust bar: chips sized by their text, wrapped into rows. The panel is at least 300u wide
 * (never wider than maxWidth) and grows only when that keeps the chips in two rows; its height follows the rows.
 */
export function layoutChipPanel(chips: readonly ChipSpec[], measure: Measure, u: number, maxWidth: number): ChipPanelLayout {
  const side = CHIP.side * u, gap = CHIP.gap * u;
  const maxW = Math.max(2 * side + 40 * u, maxWidth);
  const minW = Math.min(CHIP.minWidth * u, maxW);
  const widths = chips.map((c) => Math.min(chipWidth(c, measure, u), maxW - 2 * side));
  let width = minW;
  let f = flow(widths, width - 2 * side, gap);
  for (let w = minW + 6 * u; f.rows.length > 2 && w < maxW + 6 * u; w += 6 * u) {
    width = Math.min(w, maxW);
    f = flow(widths, width - 2 * side, gap);
  }
  if (f.rows.length <= 2) width = Math.max(minW, Math.ceil(f.widest + 2 * side)); // no wider than needed
  const out: Rect[] = new Array(chips.length);
  f.rows.forEach((row, r) => {
    let x = side;
    for (const i of row) {
      out[i] = { x, y: (CHIP.header + r * (CHIP.height + CHIP.rowGap)) * u, w: widths[i], h: CHIP.height * u };
      x += widths[i] + gap;
    }
  });
  const rows = f.rows.length;
  return { w: width, h: (CHIP.header + rows * CHIP.height + (rows - 1) * CHIP.rowGap + CHIP.bottom) * u, rows, chips: out };
}

// ------------------------------------------------------------------ lower-right info panel

/** Text lines of the info panel: baseline centres at 16/34/52/70/88u (18u pitch), panel height 112u. */
export const INFO = { textX: 78, lineY: [16, 34, 52, 70, 88] as readonly number[], height: 112, minWidth: 270, padRight: 14 } as const;

/** Info panel size from its widest text line (stepped to 10u so the panel does not breathe with every digit). */
export function infoPanelSize(textWidths: readonly number[], u: number, maxWidth: number): { w: number; h: number } {
  let tw = 0;
  for (const t of textWidths) tw = Math.max(tw, t);
  const need = Math.ceil((INFO.textX * u + tw + INFO.padRight * u) / (10 * u)) * 10 * u;
  return { w: Math.min(Math.max(INFO.minWidth * u, need), Math.max(INFO.minWidth * u * 0.6, maxWidth)), h: INFO.height * u };
}

// ------------------------------------------------------------------ whole HUD

export interface HudObstacles {
  /** Flight menu button (☰), top left. */
  menuBtn?: Rect | null;
  /** Small moving map, top right. */
  minimap?: Rect | null;
  /** Touch controls: stick, throttle lever and the button bar. */
  touch?: { stick: Rect; lever: Rect; bar: Rect } | null;
}
export interface HudLayoutInput extends HudObstacles {
  W: number; H: number; u: number;
  safe?: Insets;
  /** Sizes of the lower panels; null while they are not drawn (HUD hidden, cockpit view). */
  left: { w: number; h: number } | null;
  right: { w: number; h: number } | null;
  /** Attitude ball (all exterior views except chase). */
  ball: boolean;
  /** Portrait phones: size of the one-line info strip that replaces the right panel (see isPortraitHud). */
  strip?: { w: number; h: number } | null;
  /** Surface factor (--ui): scales the DOM overlays (loading chip, prompt, toasts). */
  ui?: number;
}
/** Portrait phone layout: narrow and upright. The right panel collapses to a one-line strip under the heading tape. */
export const isPortraitHud = (W: number, H: number) => W < HUD.stackWidth && H > W;
/** DOM overlay sizes at 100 % surface size (px). */
export const OVERLAY = { chipW: 220, chipWSide: 180, chipH: 44, toastH: 38, toastGap: 8, toastHalf: 180, promptH: 34, promptTopH: 54, promptHalf: 200, gap: 6 } as const;
export interface HudLayout {
  /** Heading: readout box at y, tape below (see headingRect for the whole block). */
  heading: { cx: number; y: number; w: number };
  headingRect: Rect;
  speed: Rect; alt: Rect;
  /** Columns including unit labels, AoA indexer and VSI. */
  speedCol: Rect; altCol: Rect;
  /** GS/TAS/Mach/G block and the AGL line; beside the tapes in compact mode, below them otherwise. */
  speedInfo: Rect; aglInfo: Rect;
  compact: boolean;
  /** VSI bar height. */
  vsiH: number;
  left: Rect | null; right: Rect | null; stacked: boolean;
  ball: { x: number; y: number; r: number } | null;
  /** Top of the first warning box. */
  warnY: number;
  /** Top of the DOM status stack (mouse-yoke chip, loading chip, cockpit toasts) while no warning shows. */
  stackTop: number;
  /** Distance from the bottom edge to the clear line at the bottom centre (prompt and toasts sit above it). */
  bottomClear: number;
  portrait: boolean;
  /** One-line info strip (portrait), or null. */
  strip: Rect | null;
  /** Loading chip: centred in the status stack, or (chipSide) on the left below the menu button in portrait. */
  loadChip: Rect; chipSide: boolean;
  /** Space reserved for the toast stack (maxToasts high) and the prompt/tip. */
  toast: Rect; prompt: Rect;
  /** True: no room below the screen centre (small landscape touch screens) - prompt and one toast join the status stack. */
  overlaysTop: boolean;
  maxToasts: 1 | 2;
}

/** Design constants (HUD units). */
export const HUD = {
  margin: 20, gap: 8,
  headingH: 60, headingHalf: 220, headingMin: 150,
  tapeW: 78, tapeH: 300, tapeMin: 130, tapeFloor: 90, tapeTop: 22, tapeBelow: 74, aglBelow: 24,
  aoaExt: 32, vsiExt: 56, infoW: 74, aglW: 84, offMin: 100,
  ballR: 46, stackWidth: 700,
} as const;

function lowestFreeY(x: number, w: number, h: number, yMax: number, obstacles: readonly Rect[], gap: number): number {
  let y = yMax - h;
  for (let i = 0; i < obstacles.length + 1; i++) {
    const r = { x, y, w, h };
    let hit: Rect | null = null;
    for (const o of obstacles) if (intersects(r, o, gap - 0.01) && (!hit || o.y < hit.y)) hit = o;
    if (!hit) break;
    y = hit.y - gap - h;
  }
  return y;
}

function bestX(cands: readonly number[], w: number, h: number, yMax: number, obstacles: readonly Rect[], gap: number, xMin: number, xMax: number): { x: number; y: number } {
  let best: { x: number; y: number } | null = null;
  for (const c of cands) {
    if (c < xMin - 0.01 || c + w > xMax + 0.01) continue;
    const y = lowestFreeY(c, w, h, yMax, obstacles, gap);
    if (!best || y > best.y + 0.01) best = { x: c, y };
  }
  if (best) return best;
  const x = Math.max(xMin, Math.min(cands[0], xMax - w));
  return { x, y: lowestFreeY(x, w, h, yMax, obstacles, gap) };
}

/**
 * Places every HUD block so that nothing overlaps: heading tape, speed/altitude tapes (with AoA indexer and VSI),
 * the two lower panels, the attitude ball – around the menu button, the minimap and the touch controls.
 *  - The right panel is stacked on top of the left one when they do not fit side by side (700u with the default
 *    sizes) and in portrait viewports below 700 px. On small phones with touch controls, where not even the minimum
 *    tape height would remain, the secondary right panel is left out (result.right === null) – and, as a last
 *    resort on tiny portrait screens, the left one too.
 *  - The tapes move towards the centre so the VSI is never clipped and the minimap never covers them; if that is
 *    not possible they start below the minimap. The heading tape narrows next to the minimap or moves below it.
 *  - With touch controls the lower panels sit above/beside stick, lever and button bar.
 */
export function layoutHud(i: HudLayoutInput): HudLayout {
  const { W, H, u } = i, safe = i.safe ?? NO_INSETS;
  const cx = W / 2, gap = HUD.gap * u;
  const mL = Math.max(HUD.margin * u, safe.l + gap), mR = Math.max(HUD.margin * u, safe.r + gap);
  // the bottom strip (>= 20 px) stays free for the source credit
  const mB = Math.max(HUD.margin * u, 20) + safe.b;
  const touch = i.touch ? [i.touch.stick, i.touch.lever, i.touch.bar] : [];

  // ---- heading tape
  let hy = HUD.margin * u + safe.t;
  const halfWant = Math.min(HUD.headingHalf * u, W * 0.25);
  let half = halfWant;
  const topObs = [i.menuBtn, i.minimap].filter((o): o is Rect => !!o);
  const want: Rect = { x: cx - halfWant, y: hy, w: 2 * halfWant, h: HUD.headingH * u };
  const conflicts = topObs.filter((o) => intersects(want, o, gap));
  if (conflicts.length) {
    for (const o of conflicts) half = Math.min(half, o.x + o.w / 2 < cx ? cx - (o.x + o.w + gap) : o.x - gap - cx);
    if (2 * half < Math.min(HUD.headingMin * u, 2 * halfWant)) {
      half = halfWant;
      hy = Math.max(...conflicts.map((o) => o.y + o.h)) + gap;
    }
  }
  const headingRect: Rect = { x: cx - half, y: hy, w: 2 * half, h: HUD.headingH * u };
  const ui = i.ui && i.ui > 0 ? i.ui : 1;
  const portrait = isPortraitHud(W, H);
  // portrait: the info strip sits directly under the heading tape
  let strip: Rect | null = null;
  if (portrait && i.strip) {
    const w = Math.min(i.strip.w, W - mL - mR);
    strip = { x: Math.max(mL, Math.min(cx - w / 2, W - mR - w)), y: hy + HUD.headingH * u + 0.5 * gap, w, h: i.strip.h };
  }
  const topBottom = strip ? strip.y + strip.h : headingRect.y + headingRect.h;
  const stackTop = topBottom + gap;
  // loading chip: in the status stack; in portrait on the left below the menu button (clear of minimap and heading)
  let loadChip: Rect = { x: cx - (OVERLAY.chipW * ui) / 2, y: stackTop, w: OVERLAY.chipW * ui, h: OVERLAY.chipH * ui };
  if (portrait) {
    const x = Math.max(12 * ui, safe.l + 8);
    const y = i.menuBtn ? i.menuBtn.y + i.menuBtn.h + 20 * ui : 76 * ui + safe.t;
    let w = Math.min(OVERLAY.chipWSide * ui, W - 2 * x);
    if (i.minimap && i.minimap.y < y + OVERLAY.chipH * ui + gap && i.minimap.y + i.minimap.h > y - gap) w = Math.min(w, i.minimap.x - gap - x);
    loadChip = { x, y, w: Math.max(80, w), h: OVERLAY.chipH * ui };
    if (intersects(loadChip, headingRect, 0.5 * gap) || (strip && intersects(loadChip, strip, 0.5 * gap))) loadChip.y = topBottom + gap;
  }

  // ---- tapes, horizontally: towards the centre until the VSI is on screen and clear of the minimap
  const tw = HUD.tapeW * u, vsiExt = HUD.vsiExt * u, aoaExt = HUD.aoaExt * u, top = HUD.tapeTop * u, g6 = 0.75 * gap;
  const edge = Math.max(6 * u, safe.r + 4 * u), edgeL = Math.max(6 * u, safe.l + 4 * u);
  let off = Math.min(W * 0.22, 420 * u) + 20 * u;
  off = Math.max(aoaExt, Math.min(off, cx - edge - tw - vsiExt, cx - edgeL - tw));
  // portrait: shorter tapes at the screen edges, the centre (aircraft) stays free
  const thWant = portrait ? Math.min(220 * u, H * 0.24) : Math.min(HUD.tapeH * u, H * 0.4);
  let zoneTop = topBottom + g6;
  if (portrait && overlapsX({ x: cx - off - tw - HUD.infoW * u, y: 0, w: tw + aoaExt + HUD.infoW * u, h: 1 }, loadChip, g6)) zoneTop = Math.max(zoneTop, loadChip.y + loadChip.h + g6);
  if (i.minimap) {
    // the tapes may end up anywhere below zoneTop: the map is in the way whenever it reaches below that line
    const col: Rect = { x: cx + off, y: zoneTop, w: tw + vsiExt, h: H };
    if (intersects(col, i.minimap, g6)) {
      const squeezed = i.minimap.x - g6 - cx - tw - vsiExt;
      if (squeezed >= HUD.offMin * u) off = Math.min(off, squeezed);
      else zoneTop = Math.max(zoneTop, i.minimap.y + i.minimap.h + g6); // cannot pass beside the map: start below it
    }
  }
  const sx = cx - off - tw, ax = cx + off;
  // the centred loading chip fits between the tape columns
  if (!portrait) { const w = Math.max(100, Math.min(loadChip.w, 2 * (off - aoaExt) - gap)); loadChip = { ...loadChip, x: cx - w / 2, w }; }
  const info = HUD.infoW * u;
  if (i.menuBtn && overlapsX({ x: sx - info, y: 0, w: tw + aoaExt + info, h: 1 }, i.menuBtn, g6)) {
    zoneTop = Math.max(zoneTop, i.menuBtn.y + i.menuBtn.h + g6);
  }
  const sSpan: Rect = { x: sx, y: 0, w: tw + aoaExt, h: 1 }, aSpan: Rect = { x: ax, y: 0, w: tw + vsiExt, h: 1 };
  const yMax = H - mB;
  const below = HUD.tapeBelow * u, belowCompact = 6 * u;
  /** Tapes between zoneTop and the highest obstacle below them. Normal: GS/TAS/G/Mach under the speed tape; compact: beside it. */
  const fitTapes = (obs: readonly Rect[]) => {
    let zoneBottom = yMax;
    for (const o of obs) if (overlapsX(sSpan, o, g6) || overlapsX(aSpan, o, g6)) zoneBottom = Math.min(zoneBottom, o.y - g6);
    const avail = zoneBottom - zoneTop - top;
    const place = (compact: boolean) => {
      const blockBelow = compact ? belowCompact : below;
      const raw = Math.min(thWant, avail - blockBelow);
      const th = Math.max(raw, HUD.tapeFloor * u);
      const ty = Math.max(zoneTop + top, Math.min(H / 2 - th / 2, zoneBottom - blockBelow - th));
      const speedInfo: Rect = compact ? { x: sx - info, y: ty, w: info - 6 * u, h: 66 * u } : { x: sx, y: ty + th + 2 * u, w: tw, h: below - 2 * u };
      const aglInfo: Rect = compact ? { x: ax, y: ty - top, w: tw - 20 * u, h: top } : { x: ax, y: ty + th + 2 * u, w: tw, h: (HUD.aglBelow - 2) * u };
      return { raw, th, ty, speedInfo, aglInfo, compact };
    };
    let t = place(false);
    if (t.raw < Math.min(thWant, HUD.tapeMin * u) && sx - info >= edgeL) {
      const c = place(true);
      const blocked = [...obs, ...topObs].some((o) => intersects(c.speedInfo, o, 0.5 * gap) || intersects(c.aglInfo, o, 0.5 * gap));
      if (c.raw > t.raw && !blocked) t = c;
    }
    return t;
  };

  // ---- lower panels: corners first; with touch controls also beside stick and lever. The arrangement that leaves
  // the tapes enough height wins; the right panel is stacked on the left one in narrow viewports.
  interface Cfg { left: Rect | null; right: Rect | null; stacked: boolean }
  const spot = (cands: number[], size: { w: number; h: number }): Rect[] => {
    const out: Rect[] = [];
    for (const c of cands) {
      const x = Math.max(mL, Math.min(c, W - mR - size.w));
      if (out.some((r) => Math.abs(r.x - x) < 0.5)) continue;
      out.push({ x, y: lowestFreeY(x, size.w, size.h, yMax, touch, gap), w: size.w, h: size.h });
    }
    return out;
  };
  const ls = i.left ? spot([mL, ...(i.touch ? [i.touch.stick.x + i.touch.stick.w + gap] : [])], i.left) : [];
  const rs = i.right ? spot([W - mR - i.right.w, ...(i.touch ? [i.touch.lever.x - gap - i.right.w] : [])], i.right) : [];
  const cfgs: Cfg[] = [];
  if (ls.length && rs.length) {
    // side by side needs both panels, the margins and room for the attitude ball: 700u with the default sizes
    const need = i.left!.w + i.right!.w + mL + mR + 90 * u;
    const mustStack = W < need || (W < HUD.stackWidth && H >= W);
    if (!mustStack) for (const l of ls) for (const r of rs) if (!intersects(l, r, 1.5 * gap)) cfgs.push({ left: l, right: r, stacked: false });
    for (const l of ls) {
      const x = Math.max(mL, Math.min(l.x, W - mR - i.right!.w));
      cfgs.push({ left: l, right: { x, y: lowestFreeY(x, i.right!.w, i.right!.h, l.y - gap, touch, gap), w: i.right!.w, h: i.right!.h }, stacked: true });
    }
  } else {
    for (const l of ls) cfgs.push({ left: l, right: null, stacked: false });
    for (const r of rs) cfgs.push({ left: null, right: r, stacked: false });
  }
  if (!cfgs.length) cfgs.push({ left: null, right: null, stacked: false });

  /**
   * Everything that depends on the panel arrangement: attitude ball, the space for prompt and toasts, the tapes.
   * Prompt and toasts: bottom centre (24 px above the edge), in the gap between the panels if that is lower, above
   * whatever is in the way. `top` (or no room below the screen centre): they join the status stack between the
   * tape columns - tip first, then a single toast.
   */
  const arrange = (cfg: Cfg, n: 1 | 2, top: boolean) => {
    const panels = [cfg.left, cfg.right].filter((o): o is Rect => !!o);
    const lowObs = [...touch, ...panels];
    let ball: HudLayout['ball'] = null;
    if (i.ball) {
      const r = HUD.ballR * u;
      const pr = panels.length ? Math.max(...panels.map((p) => p.x + p.w)) : mL;
      const c = [cx - r];
      if (cfg.left && cfg.right && !cfg.stacked) c.push((cfg.left.x + cfg.left.w + cfg.right.x) / 2 - r);
      c.push((pr + W - mR) / 2 - r);
      const p = bestX(c, 2 * r, 2 * r, yMax, lowObs, gap, mL, W - mR);
      ball = { x: p.x + r, y: p.y + r, r };
      lowObs.push({ x: p.x, y: p.y, w: 2 * r, h: 2 * r });
    }
    const colTop = (half: number, limit: number) => {
      let t = limit;
      const c: Rect = { x: cx - half, y: 0, w: 2 * half, h: 1 };
      for (const o of lowObs) if (overlapsX(c, o, 0.5 * gap)) t = Math.min(t, o.y - gap);
      return t;
    };
    // free gap around the centre (between the panels): a narrower column there may sit lower than the full one
    let gapHalf = W / 2 - 12;
    for (const o of lowObs) gapHalf = Math.min(gapHalf, o.x + o.w / 2 < cx ? cx - (o.x + o.w) - gap : o.x - cx - gap);
    const column = (full: number, limit: number) => {
      const a = { half: Math.min(W / 2 - 12, full), top: colTop(Math.min(W / 2 - 12, full), limit) };
      if (gapHalf >= 90 * ui && gapHalf < a.half && limit > a.top) return { half: gapHalf, top: limit };
      return a;
    };
    const toastH = (n * OVERLAY.toastH + (n - 1) * OVERLAY.toastGap) * ui;
    const tc = column(OVERLAY.toastHalf * ui, H - 24 - safe.b);
    let toast: Rect = { x: cx - tc.half, y: tc.top - toastH, w: 2 * tc.half, h: toastH };
    const pc = column(OVERLAY.promptHalf * ui, toast.y - OVERLAY.gap);
    let prompt: Rect = { x: cx - pc.half, y: Math.min(pc.top, toast.y - OVERLAY.gap) - OVERLAY.promptH * ui, w: 2 * pc.half, h: OVERLAY.promptH * ui };
    const overlaysTop = top || (!portrait && toast.y < H / 2);
    if (overlaysTop) {
      const wTop = Math.max(100, Math.min(2 * OVERLAY.toastHalf * ui, 2 * (off - aoaExt) - gap));
      const span: Rect = { x: cx - wTop / 2, y: 0, w: wTop, h: 1 };
      const y0 = overlapsX(span, loadChip, OVERLAY.gap) ? Math.max(stackTop, loadChip.y + loadChip.h + OVERLAY.gap) : stackTop;
      // two lines for the tip where there is room above the lower blocks, otherwise one
      let room = colTop(wTop / 2, yMax) - y0 - (OVERLAY.gap + OVERLAY.toastH * ui);
      if (room < OVERLAY.promptH * ui && ball) {
        // tiny phone with touch controls, map and attitude ball: the ball gives way to tip and toast
        lowObs.pop();
        ball = null;
        room = colTop(wTop / 2, yMax) - y0 - (OVERLAY.gap + OVERLAY.toastH * ui);
      }
      const ph = (room >= OVERLAY.promptTopH * ui ? OVERLAY.promptTopH : OVERLAY.promptH) * ui;
      prompt = { x: span.x, y: y0, w: wTop, h: ph };
      toast = { x: span.x, y: y0 + ph + OVERLAY.gap, w: wTop, h: OVERLAY.toastH * ui };
    }
    const tapes = fitTapes(overlaysTop ? lowObs : [...lowObs, toast, prompt]);
    return { cfg, ball, lowObs, toast, prompt, overlaysTop, maxToasts: (overlaysTop ? 1 : n) as 1 | 2, tapes };
  };
  const comfy = Math.min(thWant, HUD.tapeMin * u), floor = HUD.tapeFloor * u;
  type Arr = ReturnType<typeof arrange>;
  const choose = (list: Cfg[], n: 1 | 2, top: boolean): Arr => {
    let best: Arr | null = null;
    for (const cfg of list) {
      const a = arrange(cfg, n, top);
      if (!best || Math.min(a.tapes.raw, comfy) > Math.min(best.tapes.raw, comfy) + 0.01) best = a;
      if (a.tapes.raw >= comfy - 0.01) break; // first comfortable arrangement in order of preference
    }
    return best!;
  };
  // Priorities when it gets tight: tapes first, then the status panel, then the room for a second toast, then the
  // secondary info panel (wind, fuel, airport, time), and as a last resort (tiny portrait phones) the status panel.
  let pick = choose(cfgs, 2, false);
  const better = (a: Arr) => { if (pick.tapes.raw < floor && a.tapes.raw > pick.tapes.raw + 0.01) pick = a; };
  better(choose(cfgs, 1, false));
  better(choose(cfgs, 1, true));
  if (ls.length && rs.length) {
    const only = ls.map((l) => ({ left: l, right: null, stacked: false }));
    better(choose(only, 1, false));
    better(choose(only, 1, true));
  }
  if (pick.tapes.raw < floor && (pick.cfg.left || pick.cfg.right)) {
    const none = [{ left: null, right: null, stacked: false }];
    for (const a of [choose(none, 1, false), choose(none, 1, true)]) if (a.tapes.raw >= floor && pick.tapes.raw < floor) pick = a;
  }
  const { left, right, stacked } = pick.cfg;
  const { ball, lowObs, toast, prompt, overlaysTop, maxToasts } = pick;

  // ---- tapes, vertically
  const { th, ty, speedInfo, aglInfo, compact } = pick.tapes;
  const speed: Rect = { x: sx, y: ty, w: tw, h: th }, alt: Rect = { x: ax, y: ty, w: tw, h: th };
  const speedCol: Rect = { x: sx, y: ty - top, w: tw + aoaExt, h: th + top + (compact ? belowCompact : 0) };
  const altCol: Rect = { x: ax, y: ty - top, w: tw + vsiExt, h: th + top + (compact ? belowCompact : 0) };
  const vsiH = Math.max(40 * u, Math.min(150 * u, th - 44 * u));

  // ---- centre column: warnings and status stack at the top, prompt and toasts at the bottom
  const warnY = topBottom + 32 * u;
  let lowTop = H - mB;
  for (const o of lowObs) if (overlapsX({ x: cx - 100 * u, y: 0, w: 200 * u, h: 1 }, o)) lowTop = Math.min(lowTop, o.y - gap);
  const bottomClear = overlaysTop ? H - lowTop : H - prompt.y;

  return { heading: { cx, y: hy, w: 2 * half }, headingRect, speed, alt, speedCol, altCol, speedInfo, aglInfo, compact, vsiH, left, right, stacked, ball, warnY, stackTop, bottomClear, portrait, strip, loadChip, chipSide: portrait, toast, prompt, overlaysTop, maxToasts };
}

/** Rectangles of a layout that must stay clear of each other (the warning overlay is excluded: it has priority). */
export function hudBlocks(l: HudLayout): { name: string; rect: Rect }[] {
  const out = [
    { name: 'heading', rect: l.headingRect }, { name: 'speed', rect: l.speedCol }, { name: 'alt', rect: l.altCol },
    { name: 'speedInfo', rect: l.speedInfo }, { name: 'aglInfo', rect: l.aglInfo },
  ];
  if (l.left) out.push({ name: 'left', rect: l.left });
  if (l.right) out.push({ name: 'right', rect: l.right });
  if (l.ball) out.push({ name: 'ball', rect: { x: l.ball.x - l.ball.r, y: l.ball.y - l.ball.r, w: 2 * l.ball.r, h: 2 * l.ball.r } });
  if (l.strip) out.push({ name: 'strip', rect: l.strip });
  // DOM overlays: loading chip, tip/prompt and the toast stack
  out.push({ name: 'loadChip', rect: l.loadChip }, { name: 'prompt', rect: l.prompt }, { name: 'toast', rect: l.toast });
  // compact: the AGL readout sits in the label band of the altitude column (part of altCol)
  if (l.compact) return out.filter((b) => b.name !== 'aglInfo');
  return out;
}

/** Size of the small map as the stylesheet computes it: min(248px·ui, 30vw, 34vh), 16px·ui from the top right corner. */
export function minimapRect(W: number, H: number, ui = 1): Rect {
  const s = Math.min(248 * ui, 0.3 * W, 0.34 * H);
  return { x: W - 16 * ui - s, y: 16 * ui, w: s, h: s };
}

/** Flight menu button (☰) as the stylesheet places it: 44px·ui square, 12px·ui from the top left corner. */
export const menuButtonRect = (ui = 1): Rect => ({ x: 12 * ui, y: 12 * ui, w: 44 * ui, h: 44 * ui });
