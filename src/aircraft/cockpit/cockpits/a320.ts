// Airbus A320-200 flight deck: six display units (PFD/ND captain + first officer, E/WD + SD), glareshield with
// FCU / EFIS control panels / master warning lights, ISIS, clock, landing-gear lever with indicator lights,
// autobrake panel, brake triple indicator; pedestal with two MCDUs, ECAM control panel, thrust levers with
// detents, pitch trim wheels, speedbrake and flap levers, engine master switches, RMPs, ATC, parking brake;
// overhead panel with Korry push-buttons; sidesticks, tillers, rudder pedals, two pilot seats, window frames.
//
// Laid out on the exterior model's flight deck (src/aircraft/models/a320Cabin.ts FLIGHT_DECK). The exterior
// furniture (panel slab, glareshield, pedestal, overhead, consoles, sidesticks, seats) is its own part
// 'flightDeck' and is hidden in first person, so this mesh is the whole flight deck; the exterior lining with its
// window cut-outs and reveals stays. Every vertex stays inside the cabin lining (halfWidthAt(z, y, SKIN_T)); the
// glareshield top follows the windscreen lining; window trims and inner panes follow FD_WINDOWS.
import { capsule, cylinder, extrudeOutline, sphere, tube } from '../../lib/primitives';
import type { MeshBuilder, RGB } from '../../lib/meshBuilder';
import { mHinge, mIdentity, mMul, type V2, type V3 } from '../../lib/xform';
import { FD_WINDOWS, FLIGHT_DECK, FLOOR, halfWidthAt, quadTo, section, SKIN_T, surf, Z_FD_WALL, Z_LINING0 } from '../../models/a320Cabin';
import type { AtlasRect } from '../atlas';
import type { Ctx2D } from '../ctx';
import type { CockpitData, DisplayPainter } from '../data';
import { unlit } from '../dials';
import { font, line } from '../draw';
import { drawA320ND, drawA320PFD, A320_LEVER_OF_CONF, a320Conf } from '../displays/a320';
import { drawA320EWD, drawA320SD } from '../displays/a320Ecam';
import {
  drawAtc, drawAutobrake, drawClock, drawEfisBaro, drawEngLamps, drawFcuAlt, drawFcuHdg, drawFcuLamps, drawFcuSpd, drawFcuVs, drawIsis,
  drawLdgGear, drawMasterLamps, drawMcduFpln, drawMcduProg, rmpPainter,
} from '../displays/a320Panels';
import { addNeedle, box, CockpitBuilder, displayUnit, frame, knob, mat, needleBone, Panel, panelFrame, pushFrame, rbox, roundGauge, texQuad, toggle, type Frame } from '../geom';
import type { CockpitAnimCtx, CockpitDef } from '../model';
import { clamp, DEG, leverBone, pedals, smoothed } from './common';

/** Captain design eye point (body): above the captain seat of the exterior model (hip −0.53, −0.06, −14.56). */
export const A320_EYE: V3 = [-0.53, 0.70, -14.72];

const FD = FLIGHT_DECK;
/** Main panel face (aft-facing, vertical), glareshield aft face, pedestal / console tops. */
const PZ = -15.53, P_TOP = 0.285, P_BOT = -0.235;
const GZ = -15.42, G_TOP = 0.41;
const PED_W = 0.21, PED_TOP = 0.085, PED_Z1 = -14.29;
const SLOPE0: V2 = [-15.555, -0.215], SLOPE1: V2 = [-14.98, PED_TOP];
const CON_TOP = 0.085, CON_X0 = 0.99, CON_Z0 = -15.32, CON_Z1 = -14.13;

/** Panel colour (Airbus blue-grey) and typical cap colours. */
const AB_GREY: [number, number, number] = [74, 86, 98];
const CAP: RGB = [0.05, 0.055, 0.06];
/** Per-panel tone variation of the Airbus grey (panels are individually painted / replaced over the years). */
function tone(seed: number, amt = 1): [number, number, number] {
  const h = Math.sin(seed * 127.1 + 311.7) * 43758.5453, k = (h - Math.floor(h) - 0.5) * amt;
  const w = Math.sin(seed * 269.5 + 183.3) * 43758.5453, j = (w - Math.floor(w) - 0.5) * amt;
  return [Math.round(AB_GREY[0] + k * 9 + j * 3), Math.round(AB_GREY[1] + k * 8), Math.round(AB_GREY[2] + k * 7 - j * 3)];
}

/** Lining half width (m) at body (z, y). */
const lin = (z: number, y: number) => halfWidthAt(z, y, SKIN_T);
/** Height of the lining (upper half) at |x| (m); the highest y with lin(z, y) ≥ |x|. */
function liningY(x: number, z: number): number {
  const ax = Math.abs(x);
  let lo = 0, hi = section(z).top - SKIN_T;
  if (lin(z, lo) < ax) return lo;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (lin(z, m) >= ax) lo = m; else hi = m; }
  return lo;
}

/** Interior test: inside the flight deck lining (forward lining end … cockpit rear wall), above the floor. */
export function a320Contains(p: V3): boolean {
  const [x, y, z] = p;
  if (!(z >= Z_LINING0 - 1e-6 && z <= Z_FD_WALL + 1e-6)) return false;
  if (y < FLOOR - 1e-4) return false;
  return Math.abs(x) <= lin(z, y) + 0.003;
}

// ---------------------------------------------------------------- small helpers
const tA = mIdentity(), tB = mIdentity();

/** Extrude a (z, y) outline across body x from x0 to x1. */
function sideExtrude(b: MeshBuilder, outline: V2[], x0: number, x1: number, bevel = 0, name = 'side') {
  b.push().translate((x0 + x1) / 2, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
  extrudeOutline(b, outline, x1 - x0, { bevel, name });
  b.pop();
}

type CapPaint = (ctx: Ctx2D, cx: number, cy: number, S: (m: number) => number) => void;
/** Push-button / key cap: painted face on the panel texture, raised cap whose top shows that texture region. */
function keyCap(p: Panel, u: number, v: number, w: number, h: number, paint: CapPaint | null, o: { height?: number; bg?: string; color?: RGB } = {}) {
  const hgt = o.height ?? 0.005;
  p.paint((ctx, X, Y, S) => {
    unlit(ctx, () => { ctx.fillStyle = o.bg ?? '#202326'; ctx.fillRect(X(u - w / 2), Y(v + h / 2), S(w), S(h)); });
    if (paint) paint(ctx, X(u), Y(v), S);
  });
  const b = p.cb.full;
  p.push(b);
  b.setMaterial(mat.plastic(o.color ?? CAP, 0.5));
  box(b, u - w / 2, v - h / 2, 0, u + w / 2, v + h / 2, hgt - 0.0003);
  b.setMaterial(mat.tex(false, 0.45));
  texQuad(b, u - w / 2, v - h / 2, u + w / 2, v + h / 2, hgt, p.rect, [(u - w / 2 + p.w / 2) / p.w, (p.h / 2 - (v + h / 2)) / p.h, (u + w / 2 + p.w / 2) / p.w, (p.h / 2 - (v - h / 2)) / p.h]);
  b.pop();
}
/** Text on a cap (unlit print). */
const capText = (s: string, size: number, col = '#d8d8d4', dy = 0): CapPaint => (ctx, cx, cy, S) => unlit(ctx, () => {
  ctx.font = font(S(size), 'cond'); ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const lines = s.split('\n');
  lines.forEach((l, i) => ctx.fillText(l, cx, cy + S(dy) + (i - (lines.length - 1) / 2) * S(size) * 1.1));
});
/** Korry push-button: two legends (upper amber annunciator, lower white/blue state legend). */
function korry(p: Panel, u: number, v: number, top: string | null, bot: string | null, o: { w?: number; h?: number; botCol?: string; topCol?: string } = {}) {
  const w = o.w ?? 0.021, h = o.h ?? 0.019;
  keyCap(p, u, v, w, h, (ctx, cx, cy, S) => unlit(ctx, () => {
    ctx.strokeStyle = '#3a3d40'; ctx.lineWidth = Math.max(1, S(0.0005));
    ctx.strokeRect(cx - S(w * 0.42), cy - S(h * 0.42), S(w * 0.84), S(h * 0.84));
    ctx.beginPath(); ctx.moveTo(cx - S(w * 0.42), cy); ctx.lineTo(cx + S(w * 0.42), cy); ctx.stroke();
    ctx.font = font(S(h * 0.27), 'cond'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (top) { ctx.fillStyle = o.topCol ?? '#6a4a12'; ctx.fillText(top, cx, cy - S(h * 0.21)); }
    if (bot) { ctx.fillStyle = o.botCol ?? '#8a8c8e'; ctx.fillText(bot, cx, cy + S(h * 0.21)); }
  }), { height: 0.006, bg: '#16181a' });
}
/** Cap whose top is a region of a display-atlas rect, rendered as a lamp (emission ∝ texel brightness). */
function lampCap(p: Panel, u: number, v: number, w: number, h: number, rect: AtlasRect, sub: [number, number, number, number], height = 0.005) {
  const b = p.cb.full;
  p.push(b);
  b.setMaterial(mat.plastic(CAP, 0.5));
  box(b, u - w / 2, v - h / 2, 0, u + w / 2, v + h / 2, height - 0.0003);
  b.setMaterial(mat.lamp());
  texQuad(b, u - w / 2, v - h / 2, u + w / 2, v + h / 2, height, rect, sub);
  b.pop();
}
/** Group title with a thin outline box (overhead style). */
function group(p: Panel, u: number, v: number, w: number, h: number, title: string, size = 0.0055) {
  p.outline(u, v, w, h, 0.0006, '#c8ccd0');
  p.paint((ctx, X, Y, S) => {
    ctx.font = font(S(size), 'cond');
    const tw = ctx.measureText(title).width + S(0.004);
    const c = p.o.color ?? AB_GREY;
    unlit(ctx, () => { ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; ctx.fillRect(X(u) - tw / 2, Y(v + h / 2) - S(size) * 0.6, tw, S(size) * 1.2); });
  });
  p.label(u, v + h / 2, title, size);
}
/** Rotary selector: knob + painted position marks/labels around it. */
function selector(p: Panel, u: number, v: number, r: number, labels: string[], spanDeg = 90, size = 0.0035, title?: string) {
  const b = p.cb.full;
  p.push(b); knob(b, u, v, 0, r, r * 1.1, 12); b.pop();
  labels.forEach((l, i) => {
    const a = (-spanDeg / 2 + (labels.length > 1 ? (spanDeg * i) / (labels.length - 1) : 0)) * DEG;
    p.label(u + Math.sin(a) * r * 2.0, v + Math.cos(a) * r * 2.0, l, size);
  });
  if (title) p.label(u, v - r * 1.9, title, size);
}

/** Recessed display unit on a panel at (u, v) (bezel front `proud` m in front of the face). */
function du(cb: CockpitBuilder, p: Panel, name: string, u: number, v: number, w: number, h: number, active: [number, number], px: [number, number], paint: DisplayPainter, hz: number, o: { proud?: number; depth?: number; lit?: 'display' | 'lamp' | 'counter'; keys?: [number, number, number, number] } = {}) {
  const rect = cb.display(name, px[0], px[1], paint, hz);
  displayUnit(cb, frame(p.point(u, v, o.proud ?? 0.012), p.right, p.up), w, h, active, rect, { depth: o.depth ?? 0.03, lit: o.lit, keys: o.keys, color: [0.06, 0.065, 0.07] });
  return rect;
}

// ---------------------------------------------------------------- builder
export function buildA320Cockpit(): CockpitDef {
  const cb = new CockpitBuilder(4096, 4096, 2048, 2048);
  const viewPoints: [string, V3][] = [];
  buildMainPanel(cb, viewPoints);
  buildGlareshield(cb, viewPoints);
  buildPedestal(cb);
  buildOverhead(cb);
  buildConsolesAndSticks(cb);
  buildSeatsFloorPedals(cb);
  buildWindowFrames(cb);
  return {
    id: 'a320', full: cb.full, low: cb.low, glass: cb.glass, hudMesh: null, bones: cb.bones,
    staticAtlas: cb.stat, displayAtlas: cb.disp, displays: cb.displays, hud: null,
    eye: A320_EYE,
    // glareshield top ~-22°, PFD/ND ~-37°: -10° keeps the horizon and both displays inside a 60–70° vertical FOV
    defaultHeadPitch: -10 * DEG,
    envelope: { min: [-1.8, FLOOR, Z_LINING0], max: [1.8, 1.6, Z_FD_WALL] },
    contains: a320Contains,
    // the exterior flight-deck furniture (part 'flightDeck') is hidden in first person: nothing to stay clear of
    exteriorSolids: [],
    ao: [FLOOR, CON_TOP, PZ, 1.35],
    // vertical main panel face (body z = PZ, facing aft): cavity AO in recessed displays / gauges
    aoPlane: { normal: [0, 0, 1], point: [0, 0, PZ] },
    flood: [[-0.53, 1.0, -14.95], [0.53, 1.0, -14.95], [0, 0.27, -15.36], [0, 0.75, -14.45]],
    floodColor: [1.0, 0.93, 0.82],
    backlightColor: [0.95, 0.96, 0.92],
    hideExteriorParts: ['flightDeck'],
    viewPoints,
  };
}

// ---------------------------------------------------------------- main instrument panel
function buildMainPanel(cb: CockpitBuilder, viewPoints: [string, V3][]) {
  const ph = P_TOP - P_BOT, pyc = (P_TOP + P_BOT) / 2;
  const main = new Panel(cb, 'main', frame([0, pyc, PZ], [1, 0, 0], [0, 1, 0]), 1.7, ph, { ppm: 1150, color: tone(71), crackle: true, seed: 71, wear: 0.5 });
  const V = (y: number) => y - pyc; // body y → panel v
  main.cornerScrews(0.008, 0.0028);
  const yTop = 0.13, ySd = -0.085;
  // display units: 0.2 m bezels, 6.25" (0.158 m) active area
  const DU = (name: string, x: number, y: number, paint: DisplayPainter, hz: number) => du(cb, main, name, x, V(y), 0.2, 0.2, [0.158, 0.158], [500, 500], paint, hz, { depth: 0.035 });
  DU('a320.pfd1', -0.645, yTop, drawA320PFD, 25);
  DU('a320.nd1', -0.425, yTop, drawA320ND, 12);
  DU('a320.ewd', 0, yTop, drawA320EWD, 12);
  DU('a320.sd', 0, ySd, drawA320SD, 6);
  DU('a320.nd2', 0.425, yTop, drawA320ND, 12);
  DU('a320.pfd2', 0.645, yTop, drawA320PFD, 25);
  viewPoints.push(['pfd1', main.point(-0.645, V(yTop), 0.01)], ['nd1', main.point(-0.425, V(yTop), 0.01)]);
  // lower captain / F/O panels: brightness knobs, PFD/ND XFR, loudspeaker, console/floor light
  for (const sg of [-1, 1]) {
    const b = cb.full;
    for (const [x, l] of [[0.645, 'PFD'], [0.425, 'ND']] as [number, string][]) {
      main.label(sg * x, V(0.012), l + ' BRT', 0.0045);
      main.push(b); knob(b, sg * x, V(-0.012), 0, 0.009, 0.012, 14); b.pop();
      main.label(sg * x - 0.02, V(-0.012), 'OFF', 0.003).label(sg * x + 0.02, V(-0.012), 'BRT', 0.003);
    }
    main.label(sg * 0.535, V(-0.075), 'PFD/ND XFR', 0.004);
    keyCap(main, sg * 0.535, V(-0.093), 0.02, 0.014, capText('XFR', 0.004));
    main.label(sg * 0.645, V(-0.075), 'LOUD SPEAKER', 0.004);
    main.push(b); knob(b, sg * 0.645, V(-0.1), 0, 0.011, 0.014, 16); b.pop();
    main.label(sg * 0.425, V(-0.075), 'CONSOLE/FLOOR', 0.004);
    main.push(b); toggle(b, sg * 0.425, V(-0.1), 0, sg < 0, 0.8); b.pop();
    main.label(sg * 0.425 - 0.018, V(-0.1), 'DIM', 0.003).label(sg * 0.425 + 0.019, V(-0.1), 'BRT', 0.003);
    main.placard(sg * 0.54, V(-0.185), 0.2, 0.03, ['DO NOT USE MCDU', 'DURING TAKE OFF'], 0.006, { bg: '#2a3038', color: '#c8ccd0' });
    main.label(sg * 0.66, V(0.27), sg < 0 ? 'CAPT' : 'F/O', 0.006);
  }
  // ISIS (left of the E/WD) and clock (left of the SD)
  du(cb, main, 'a320.isis', -0.212, V(0.142), 0.095, 0.095, [0.078, 0.078], [256, 256], drawIsis, 15, { depth: 0.02 });
  main.label(-0.212, V(0.198), 'ISIS', 0.0045);
  {
    const b = cb.full;
    main.push(b); knob(b, -0.248, V(0.083), 0, 0.006, 0.008, 10); knob(b, -0.176, V(0.083), 0, 0.006, 0.008, 10); b.pop();
    main.label(-0.248, V(0.072), 'BARO', 0.003).label(-0.176, V(0.072), 'BRT', 0.003);
  }
  du(cb, main, 'a320.clock', -0.212, V(-0.045), 0.085, 0.085, [0.064, 0.056], [192, 168], drawClock, 4, { depth: 0.02 });
  main.label(-0.212, V(0.008), 'CLOCK', 0.0045);
  keyCap(main, -0.245, V(-0.106), 0.016, 0.012, capText('CHR', 0.0035));
  keyCap(main, -0.212, V(-0.106), 0.016, 0.012, capText('RST', 0.0035));
  keyCap(main, -0.179, V(-0.106), 0.016, 0.012, capText('DATE', 0.0035));
  // DDRMI-free lower centre: A/SKID & N/W STRG switch
  main.label(-0.212, V(-0.145), 'A/SKID &', 0.004).label(-0.212, V(-0.155), 'N/W STRG', 0.004);
  { const b = cb.full; main.push(b); toggle(b, -0.212, V(-0.185), 0, true, 0.9); b.pop(); }
  main.label(-0.212, V(-0.165), 'ON', 0.0032).label(-0.212, V(-0.21), 'OFF', 0.0032);
  // landing-gear indicator + autobrake + gear lever + brake triple indicator (right of the SD)
  du(cb, main, 'a320.ldg', 0.212, V(0.178), 0.1, 0.04, [0.09, 0.03], [270, 90], drawLdgGear, 8, { depth: 0.012, lit: 'lamp', proud: 0.006 });
  main.label(0.212, V(0.205), 'LDG GEAR', 0.0042);
  main.label(0.212, V(0.142), 'AUTO/BRK', 0.0042);
  {
    const ab = cb.display('a320.abrk', 300, 100, drawAutobrake, 6);
    for (let i = 0; i < 3; i++) {
      lampCap(main, 0.182 + i * 0.03, V(0.118), 0.026, 0.02, ab, [i / 3, 0, (i + 1) / 3, 1], 0.006);
      main.label(0.182 + i * 0.03, V(0.1), ['LO', 'MED', 'MAX'][i], 0.0035);
    }
  }
  // gear lever: wheel-shaped knob on an arm hinged about the panel x axis
  {
    const gx = 0.212, gy = -0.04;
    main.outline(gx, V(gy), 0.06, 0.14).label(gx, V(gy + 0.062), 'UP', 0.005).label(gx, V(gy - 0.062), 'DOWN', 0.005);
    main.label(gx + 0.045, V(gy), 'L/G', 0.0045, { rot: Math.PI / 2 });
    main.rectHole(gx, V(gy), 0.012, 0.1);
    const piv = main.point(gx, V(gy), 0);
    const bone = leverBone(cb, 'gearLever', piv, [1, 0, 0], (c) => smoothed(c, 'gear', (c.s.controls?.gearDown ?? true) ? 0.5 : -0.5, 0.12));
    const b = cb.full;
    b.push().setPart(bone);
    b.setMaterial(mat.metal([0.62, 0.62, 0.64], 0.3));
    cylinder(b, [piv[0], piv[1], piv[2] - 0.02], [piv[0], piv[1], piv[2] + 0.07], 0.0055, { segments: 10 });
    b.setMaterial(mat.paint([0.9, 0.9, 0.88], 0.4));
    cylinder(b, [piv[0] - 0.013, piv[1], piv[2] + 0.075], [piv[0] + 0.013, piv[1], piv[2] + 0.075], 0.02, { segments: 18 });
    b.setMaterial(mat.paint([0.6, 0.06, 0.04], 0.4));
    cylinder(b, [piv[0] - 0.0135, piv[1], piv[2] + 0.075], [piv[0] + 0.0135, piv[1], piv[2] + 0.075], 0.008, { segments: 10 });
    b.pop();
    b.push().setMaterial(mat.plastic([0.01, 0.01, 0.01], 0.9));
    pushFrame(b, frame(main.point(gx, V(gy), -0.004), [1, 0, 0], [0, 1, 0]));
    box(b, -0.006, -0.05, -0.02, 0.006, 0.05, 0);
    b.pop(); b.pop();
  }
  // brake triple indicator (accumulator + left/right brake pressure)
  {
    const face = cb.staticRect('a320.triple', 256, 256, paintTriple);
    const u = 0.212, v = V(-0.19), r = 0.03;
    const g = roundGauge(main, u, v, r, face, { depth: 0.008, screws: false });
    const needles: [string, number, number, (c: CockpitAnimCtx) => number][] = [
      ['accu', u, v + r * 0.35, () => 52 * DEG],
      ['brkL', u - r * 0.45, v - r * 0.45, (c) => (-50 + 100 * brakePress(c) / 3000) * DEG],
      ['brkR', u + r * 0.45, v - r * 0.45, (c) => (50 - 100 * brakePress(c) / 3000) * DEG],
    ];
    for (const [n, nu, nv, ang] of needles) {
      const bone = needleBone(cb, 'triple.' + n, main.point(nu, nv, 0), main.normal, ang);
      addNeedle(main, bone, nu, nv, g.faceZ + 0.0015, r * 0.5, r * 0.06, r * 0.08, n === 'accu' ? [0.95, 0.95, 0.9] : [0.95, 0.95, 0.9], true);
    }
    main.label(u, v + r + 0.007, 'BRAKES', 0.004);
  }
  main.label(0.295, V(-0.13), 'A/BRK', 0.004);
  main.emit();
  // side wings outboard of the PFDs (below the windscreen corners)
  for (const sg of [-1, 1]) {
    const wy0 = P_BOT, wy1 = 0.16, cx = sg * 0.915;
    const wing = new Panel(cb, sg < 0 ? 'wingL' : 'wingR', frame([cx, (wy0 + wy1) / 2, PZ], [1, 0, 0], [0, 1, 0]), 0.13, wy1 - wy0, { ppm: 1000, color: tone(72 + sg), crackle: true, seed: 72 + sg });
    wing.label(0, 0.16, 'OXY MASK', 0.0045).placard(0, 0.11, 0.1, 0.04, ['MAINTAIN', 'CREW OXYGEN'], 0.005, { bg: '#2a3038', color: '#c8ccd0' });
    wing.label(0, 0.0, 'SIDE STICK', 0.0045).label(0, -0.012, 'PRIORITY', 0.0045);
    keyCap(wing, -0.02, -0.04, 0.022, 0.018, capText('CAPT', 0.0035, '#2a7a2a', -0.003));
    keyCap(wing, 0.02, -0.04, 0.022, 0.018, capText('F/O', 0.0035, '#2a7a2a', -0.003));
    wing.label(0, -0.12, 'CKPT DOOR', 0.0045);
    { const b = cb.full; wing.push(b); toggle(b, 0, -0.15, 0, false, 0.8); b.pop(); }
    wing.cornerScrews(0.007);
    wing.emit();
  }
  // knee bolster under the panel + lower bulkhead (hides the exterior slab underside)
  cb.both((b) => {
    b.setMaterial(mat.crackle([0.11, 0.125, 0.14]));
    // knee bolster: rounded, bevelled moulding (local z → body y)
    b.push().translate(0, P_BOT - 0.015, PZ - 0.02).rotate([1, 0, 0], -Math.PI / 2);
    rbox(b, 0, 0, 1.96, 0.08, -0.015, 0.015, 0.012, 0.004, 3);
    b.pop();
    b.setMaterial(mat.crackle([0.05, 0.055, 0.06]));
    const zb = -15.64, n = 10;
    const ys: number[] = []; for (let i = 0; i <= n; i++) ys.push(FLOOR + 0.002 + ((P_BOT - 0.03 - FLOOR - 0.002) * i) / n);
    const ids = ys.map((y) => { const hw = Math.min(1.25, lin(zb, y) - 0.02); return [b.vertex(-hw, y, zb, 0, 0, 1, 0, 0), b.vertex(hw, y, zb, 0, 0, 1, 1, 0)]; });
    for (let i = 0; i < n; i++) b.quad(ids[i][0], ids[i][1], ids[i + 1][1], ids[i + 1][0]);
  });
}

/** Brake pressure (psi) shown on the triple indicator. */
function brakePress(c: CockpitAnimCtx) {
  const p = c.s.controls?.parkingBrake ? 2000 : 2800 * clamp(c.s.controls?.brake ?? 0, 0, 1);
  return smoothed(c, 'brakePress', p, 0.3);
}

function paintTriple(ctx: Ctx2D, w: number) {
  const S = w;
  ctx.fillStyle = '#0c0c0c'; ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = '#e8e8e8'; ctx.fillStyle = '#e8e8e8'; ctx.lineWidth = S * 0.012;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const cx = S / 2;
  // accumulator scale (top)
  const ay = S * (0.5 - 0.35 / 2);
  ctx.beginPath(); ctx.arc(cx, ay, S * 0.25, -Math.PI / 2 - 0.95, -Math.PI / 2 + 0.95); ctx.stroke();
  ctx.font = font(S * 0.07, 'cond'); ctx.fillText('ACCU PRESS', cx, ay + S * 0.07);
  ctx.fillStyle = '#20e040'; ctx.fillRect(cx + S * 0.12, ay - S * 0.24, S * 0.06, S * 0.03);
  ctx.fillStyle = '#e8e8e8';
  for (const [k, sx] of [[-1, 0.275], [1, 0.725]] as [number, number][]) {
    const bx = S * sx, by = S * 0.725;
    ctx.beginPath(); ctx.arc(bx, by, S * 0.2, -Math.PI / 2 - 0.9, -Math.PI / 2 + 0.9); ctx.stroke();
    ctx.fillText(k < 0 ? 'L' : 'R', bx, by + S * 0.08);
    line(ctx, bx - S * 0.15, by - S * 0.14, bx - S * 0.13, by - S * 0.12);
  }
  ctx.font = font(S * 0.075, 'cond'); ctx.fillText('BRAKES', cx, S * 0.93); ctx.fillText('PSI x1000', cx, S * 0.55);
}

// ---------------------------------------------------------------- glareshield, FCU, EFIS panels
function buildGlareshield(cb: CockpitBuilder, viewPoints: [string, V3][]) {
  const xEdge = (z: number, y: number) => Math.min(0.93, lin(z, y) - 0.014);
  const yTopAt = (x: number, z: number) => Math.max(P_TOP + 0.003, Math.min(G_TOP, liningY(x, z) - 0.012));
  cb.both((b, low) => {
    b.setMaterial(mat.crackle([0.03, 0.032, 0.036]));
    // top surface: grid z (GZ … −15.60) × x, following the windscreen lining
    const zs: number[] = [], nz = low ? 3 : 8, nx = low ? 8 : 28;
    for (let i = 0; i <= nz; i++) zs.push(GZ - (0.18 * i) / nz);
    const t0 = b.triangleCount;
    b.grid(nz, nx, (i, j) => {
      const z = zs[i], hw = Math.max(0.05, xEdge(z, P_TOP + 0.006));
      const x = -hw + (2 * hw * j) / nx;
      return [x, yTopAt(x, z), z, j / nx, i / nz];
    });
    b.computeNormals(40, t0);
    // aft face (vertical) and underside back to the panel
    const n = low ? 3 : 6;
    const rows: number[][] = [];
    for (let i = 0; i <= n; i++) {
      const y = P_TOP + ((G_TOP - P_TOP) * i) / n;
      const hw = xEdge(GZ, y);
      const yl = Math.min(y, yTopAt(hw, GZ)), yr = Math.min(y, yTopAt(-hw, GZ));
      rows.push([b.vertex(-hw, yr, GZ, 0, 0, 1, 0, i / n), b.vertex(hw, yl, GZ, 0, 0, 1, 1, i / n)]);
    }
    for (let i = 0; i < n; i++) b.quad(rows[i][0], rows[i][1], rows[i + 1][1], rows[i + 1][0]);
    const hwB = xEdge(GZ, P_TOP);
    const u0 = b.vertex(-hwB, P_TOP, GZ, 0, -1, 0), u1 = b.vertex(hwB, P_TOP, GZ, 0, -1, 0);
    const hwP = xEdge(PZ - 0.01, P_TOP);
    const u2 = b.vertex(hwP, P_TOP, PZ - 0.01, 0, -1, 0), u3 = b.vertex(-hwP, P_TOP, PZ - 0.01, 0, -1, 0);
    b.quad(u0, u3, u2, u1);
    // side caps
    for (const sg of [-1, 1]) {
      const pts: number[] = [];
      for (let i = 0; i <= nz; i++) { const z = zs[i], hw = Math.max(0.05, xEdge(z, P_TOP + 0.006)); pts.push(b.vertex(sg * hw, P_TOP, z, sg, 0, 0), b.vertex(sg * hw, yTopAt(sg * hw, z), z, sg, 0, 0)); }
      for (let i = 0; i < nz; i++) b.quad(pts[2 * i], pts[2 * i + 2], pts[2 * i + 3], pts[2 * i + 1]);
    }
  });
  // glareshield lights (flood strip under the lip)
  cb.full.push().setMaterial({ color: [1, 0.95, 0.85], roughness: 0.4, metallic: 0, emissive: 0.0, livery: 0 });
  box(cb.full, -0.6, P_TOP - 0.004, GZ - 0.03, 0.6, P_TOP, GZ - 0.01);
  cb.full.pop();

  const fz = GZ + 0.016; // FCU / EFIS faces stand proud of the glareshield face
  const fy = 0.3475;
  // ---- FCU
  const fcu = new Panel(cb, 'fcu', frame([0, fy, fz], [1, 0, 0], [0, 1, 0]), 0.56, 0.112, { ppm: 1900, color: tone(81, 0.6), crackle: true, seed: 81, thick: 0.016, wear: 0.3 });
  fcu.cornerScrews(0.005, 0.002);
  const win = (name: string, u: number, w: number, paint: DisplayPainter, px: number) => du(cb, fcu, name, u, 0.022, w + 0.008, 0.034, [w, 0.026], [px, 96], paint, 8, { proud: 0.002, depth: 0.006 });
  win('a320.fcuSpd', -0.2, 0.062, drawFcuSpd, 208);
  win('a320.fcuHdg', -0.112, 0.062, drawFcuHdg, 208);
  win('a320.fcuAlt', 0.085, 0.084, drawFcuAlt, 272);
  win('a320.fcuVs', 0.2, 0.062, drawFcuVs, 208);
  {
    const b = cb.full;
    fcu.push(b);
    for (const u of [-0.2, -0.112, 0.085, 0.2]) {
      b.setMaterial(mat.metal([0.5, 0.5, 0.52], 0.35));
      cylinder(b, [u, -0.022, 0], [u, -0.022, 0.006], 0.019, { segments: 20 });
      knob(b, u, -0.022, 0.006, 0.016, 0.016, 20, true);
    }
    b.pop();
  }
  fcu.label(-0.2, 0.048, 'SPD    MACH', 0.004).label(-0.112, 0.048, 'HDG    TRK', 0.004).label(0.085, 0.048, 'ALT', 0.004).label(0.2, 0.048, 'V/S    FPA', 0.004);
  fcu.label(0.135, -0.004, '100', 0.0035).label(0.135, -0.04, '1000', 0.0035);
  { const b = cb.full; fcu.push(b); toggle(b, 0.135, -0.022, 0, true, 0.7); b.pop(); }
  keyCap(fcu, -0.248, -0.03, 0.02, 0.016, capText('SPD\nMACH', 0.0032));
  keyCap(fcu, -0.157, 0.022, 0.022, 0.016, capText('HDG V/S\nTRK FPA', 0.003));
  keyCap(fcu, 0.157, 0.04, 0.022, 0.014, capText('METRIC\nALT', 0.003));
  const lamps = cb.display('a320.fcuLamps', 384, 64, drawFcuLamps, 6);
  const L = (i: number): [number, number, number, number] => [i / 6, 0, (i + 1) / 6, 1];
  const lab = (u: number, v: number, s: string) => fcu.label(u, v, s, 0.0036);
  lampCap(fcu, -0.068, -0.03, 0.024, 0.018, lamps, L(0), 0.006); lab(-0.068, -0.045, 'LOC');
  lampCap(fcu, -0.024, 0.02, 0.024, 0.018, lamps, L(1), 0.006); lab(-0.024, 0.036, 'AP1');
  lampCap(fcu, 0.02, 0.02, 0.024, 0.018, lamps, L(2), 0.006); lab(0.02, 0.036, 'AP2');
  lampCap(fcu, -0.002, -0.022, 0.03, 0.018, lamps, L(3), 0.006); lab(-0.002, -0.042, 'A/THR');
  lampCap(fcu, 0.157, -0.028, 0.024, 0.018, lamps, L(4), 0.006); lab(0.157, -0.046, 'EXPED');
  lampCap(fcu, 0.25, -0.03, 0.024, 0.018, lamps, L(5), 0.006); lab(0.25, -0.046, 'APPR');
  fcu.emit();
  viewPoints.push(['fcu', fcu.point(-0.024, 0.02, 0.006)]);
  // ---- EFIS control panels (captain left, F/O right) + master warning / caution
  const baro = cb.display('a320.efisBaro', 192, 72, drawEfisBaro, 2);
  const master = cb.display('a320.master', 256, 96, drawMasterLamps, 6);
  for (const sg of [-1, 1]) {
    const cx = sg * 0.43;
    const ef = new Panel(cb, sg < 0 ? 'efisL' : 'efisR', frame([cx, fy, fz - 0.006], [1, 0, 0], [0, 1, 0]), 0.24, 0.106, { ppm: 1700, color: tone(82 + sg, 0.6), crackle: true, seed: 82 + sg, thick: 0.01, wear: 0.3 });
    ef.cornerScrews(0.005, 0.002);
    displayUnit(cb, frame(ef.point(-0.07, 0.026, 0.002), ef.right, ef.up), 0.062, 0.028, [0.056, 0.021], baro, { depth: 0.005 });
    ef.label(-0.07, 0.047, 'QNH     STD', 0.0036);
    { const b = cb.full; ef.push(b); b.setMaterial(mat.metal([0.5, 0.5, 0.52], 0.35)); cylinder(b, [-0.07, -0.016, 0], [-0.07, -0.016, 0.005], 0.017, { segments: 18 }); knob(b, -0.07, -0.016, 0.005, 0.013, 0.014, 18); b.pop(); }
    ef.label(-0.07, -0.043, 'inHg   hPa', 0.0033);
    keyCap(ef, -0.012, 0.03, 0.02, 0.015, capText('FD', 0.0045, '#2a8a2a'));
    keyCap(ef, 0.016, 0.03, 0.02, 0.015, capText('LS', 0.0045));
    ['CSTR', 'WPT', 'VOR.D', 'NDB', 'ARPT'].forEach((s, i) => keyCap(ef, -0.024 + i * 0.023, 0.002 - 0.0, 0.019, 0.013, capText(s, 0.003)));
    selector(ef, 0.03, -0.03, 0.011, ['LS', 'VOR', 'NAV', 'ARC', 'PLAN'], 150, 0.003);
    selector(ef, 0.085, -0.03, 0.011, ['10', '20', '40', '80', '160', '320'], 160, 0.003);
    ef.emit();
    // master warning / caution + autoland + chrono (outboard)
    const mx = sg * 0.665;
    const mp = new Panel(cb, sg < 0 ? 'masterL' : 'masterR', frame([mx, fy, fz - 0.008], [1, 0, 0], [0, 1, 0]), 0.13, 0.1, { ppm: 1500, color: tone(85 + sg, 0.6), crackle: true, seed: 85 + sg, thick: 0.008, wear: 0.3 });
    lampCap(mp, -0.03, 0.02, 0.032, 0.03, master, [0, 0, 0.5, 1], 0.008);
    lampCap(mp, 0.03, 0.02, 0.032, 0.03, master, [0.5, 0, 1, 1], 0.008);
    keyCap(mp, -0.03, -0.028, 0.026, 0.018, capText('AUTO\nLAND', 0.0033, '#6a1a14'));
    keyCap(mp, 0.03, -0.028, 0.026, 0.018, capText('CHRONO', 0.0033));
    mp.label(0, 0.044, sg < 0 ? 'CAPT' : 'F/O', 0.004);
    mp.emit();
    if (sg < 0) viewPoints.push(['efis1', ef.point(-0.07, 0.026, 0.002)], ['master1', mp.point(-0.03, 0.02, 0.008)]);
  }
}

// ---------------------------------------------------------------- pedestal
function buildPedestal(cb: CockpitBuilder) {
  // solid body (profile in z, y) across x ±PED_W
  cb.both((b) => {
    b.setMaterial(mat.plastic([0.16, 0.185, 0.21], 0.7));
    sideExtrude(b, [[SLOPE0[0], FLOOR + 0.001], [PED_Z1, FLOOR + 0.001], [PED_Z1, PED_TOP], [SLOPE1[0], PED_TOP], [SLOPE0[0], SLOPE0[1]]], -PED_W, PED_W, 0.006, 'pedestal');
  });
  // ---- sloped forward part: MCDUs, ECAM control panel, switching panel
  const dz = SLOPE1[0] - SLOPE0[0], dy = SLOPE1[1] - SLOPE0[1], sl = Math.hypot(dz, dy);
  const up: V3 = [0, -dy / sl, -dz / sl]; // texture up = forward / down the slope
  const nrm: V3 = [0, dz / sl, -dy / sl];
  const mid: V3 = [0, (SLOPE0[1] + SLOPE1[1]) / 2 + nrm[1] * 0.0015, (SLOPE0[0] + SLOPE1[0]) / 2 + nrm[2] * 0.0015];
  const slope = new Panel(cb, 'pedSlope', frame(mid, [1, 0, 0], up), PED_W * 2, sl, { ppm: 1400, color: tone(91), crackle: true, seed: 91, thick: 0.004 });
  for (const sg of [-1, 1]) buildMcdu(cb, slope, sg * 0.105, 0.15, sg < 0 ? 1 : 2);
  // ECAM control panel
  const ek = [['ENG', 'BLEED', 'PRESS', 'ELEC', 'HYD', 'FUEL'], ['APU', 'COND', 'DOOR', 'WHEEL', 'F/CTL', 'ALL']];
  ek.forEach((row, r) => row.forEach((s, i) => keyCap(slope, -0.15 + i * 0.06, -0.035 - r * 0.026, 0.036, 0.017, capText(s, 0.0042))));
  ['T.O\nCONFIG', 'EMER\nCANC', 'CLR', 'STS', 'RCL', 'CLR'].forEach((s, i) => keyCap(slope, -0.15 + i * 0.06, -0.095, 0.036, 0.02, capText(s, 0.0038, s === 'CLR' ? '#c8c8c8' : '#d8d8d4')));
  slope.outline(0, -0.065, 0.4, 0.092);
  // switching panel
  slope.label(0, -0.135, 'SWITCHING', 0.005);
  [['ATT HDG', ['CAPT 3', 'NORM', 'F/O 3']], ['AIR DATA', ['CAPT 3', 'NORM', 'F/O 3']], ['EIS DMC', ['CAPT 3', 'NORM', 'F/O 3']], ['ECAM/ND XFR', ['CAPT', 'NORM', 'F/O']]].forEach(([t, ls], i) =>
    selector(slope, -0.15 + i * 0.1, -0.185, 0.011, ls as string[], 100, 0.0032, t as string));
  slope.outline(0, -0.19, 0.4, 0.09);
  slope.label(0, -0.27, 'COCKPIT DOOR', 0.0045);
  { const b = cb.full; slope.push(b); toggle(b, 0.0, -0.295, 0, true, 0.8); b.pop(); }
  slope.label(-0.03, -0.295, 'UNLOCK', 0.0032).label(0.03, -0.295, 'LOCK', 0.0032);
  slope.emit();

  // ---- flat top: quadrant, trim wheels, speedbrake, flaps, engine panel, RMPs, parking brake, ATC
  const zc = (SLOPE1[0] + PED_Z1) / 2, th = PED_Z1 - SLOPE1[0];
  const top = new Panel(cb, 'pedTop', panelFrame([0, PED_TOP + 0.0015, zc], 90), PED_W * 2, th, { ppm: 1400, color: tone(92), crackle: true, seed: 92, thick: 0.004 });
  const vOf = (z: number) => -(z - zc);
  // trim wheel slots + scales, lever slots
  const pivZ = -14.81;
  for (const sg of [-1, 1]) {
    top.rectHole(sg * 0.11, vOf(pivZ), 0.026, 0.13);
    top.label(sg * 0.138, vOf(pivZ) + 0.05, 'UP', 0.0035).label(sg * 0.138, vOf(pivZ) - 0.05, 'DN', 0.0035);
    for (let k = -4; k <= 4; k++) top.hline(sg * 0.13, sg * 0.13 + sg * (k % 2 === 0 ? 0.008 : 0.005), vOf(pivZ) + k * 0.01, 0.0005);
    top.label(sg * 0.14, vOf(pivZ), 'TRIM', 0.0035, { rot: sg * Math.PI / 2 });
  }
  top.rectHole(-0.168, vOf(-14.83), 0.012, 0.11);
  top.label(-0.19, vOf(-14.87), 'RET', 0.0035).label(-0.19, vOf(-14.83), '1/2', 0.0035).label(-0.19, vOf(-14.78), 'FULL', 0.0035);
  top.label(-0.168, vOf(-14.9) + 0.004, 'SPEED BRAKE', 0.0038);
  top.rectHole(0.168, vOf(-14.83), 0.012, 0.11);
  const flapAngles = [-15, -5, 5, 15, 25];
  ['0', '1', '2', '3', 'FULL'].forEach((s, i) => top.label(0.19, vOf(-14.83 + 0.11 * Math.sin(flapAngles[i] * DEG)), s, 0.0038));
  top.label(0.168, vOf(-14.9) + 0.004, 'FLAPS', 0.0042);
  // engine panel
  const ez = -14.58;
  top.outline(0, vOf(ez), 0.2, 0.1, 0.0006).label(0, vOf(ez) + 0.042, 'ENG', 0.0048);
  top.label(-0.06, vOf(ez) + 0.03, '1', 0.0048).label(0.06, vOf(ez) + 0.03, '2', 0.0048);
  top.label(-0.06, vOf(ez) - 0.042, 'MASTER 1', 0.0036).label(0.06, vOf(ez) - 0.042, 'MASTER 2', 0.0036);
  top.label(-0.087, vOf(ez) + 0.012, 'ON', 0.0035).label(-0.087, vOf(ez) - 0.02, 'OFF', 0.0035);
  selector(top, 0, vOf(ez) - 0.022, 0.012, ['CRANK', 'NORM', 'IGN'], 100, 0.0032);
  top.label(0, vOf(ez) - 0.045, 'MODE', 0.0035);
  du(cb, top, 'a320.engLamps', 0, vOf(ez) + 0.018, 0.07, 0.026, [0.064, 0.02], [256, 80], drawEngLamps, 4, { proud: 0.003, depth: 0.006, lit: 'lamp' });
  for (const [k, sg] of [[0, -1], [1, 1]] as [number, number][]) {
    top.rectHole(sg * 0.06, vOf(ez) - 0.004, 0.01, 0.03);
    const piv = top.point(sg * 0.06, vOf(ez) - 0.004, -0.01);
    const bone = leverBone(cb, 'engMaster' + (k + 1), piv, [1, 0, 0], (c) => smoothed(c, 'master' + k, (c.s.controls?.engineOn ?? c.s.engineRunning) ? -0.45 : 0.45, 0.08));
    const b = cb.full;
    b.push().setPart(bone).setMaterial(mat.metal([0.7, 0.7, 0.72], 0.25));
    cylinder(b, piv, [piv[0], piv[1] + 0.045, piv[2]], 0.004, { segments: 8 });
    b.setMaterial(mat.plastic([0.04, 0.04, 0.045], 0.4));
    cylinder(b, [piv[0], piv[1] + 0.04, piv[2]], [piv[0], piv[1] + 0.058, piv[2]], 0.009, { segments: 14 });
    b.pop();
  }
  // RMPs
  const rz = -14.465;
  for (const [k, sg] of [[0, -1], [1, 1]] as [number, number][]) {
    const u = sg * 0.105, v = vOf(rz);
    top.fillRect(u, v, 0.15, 0.104, '#363c44').outline(u, v, 0.15, 0.104, 0.0006);
    top.label(u, v + 0.045, 'RMP ' + (k + 1) + '   ACTIVE       STBY/CRS', 0.0032);
    du(cb, top, 'a320.rmp' + (k + 1), u, v + 0.025, 0.136, 0.03, [0.128, 0.022], [384, 72], rmpPainter(k === 0 ? '122.800' : '121.500', k === 0 ? '118.100' : '123.450'), 1, { proud: 0.003, depth: 0.006 });
    ['VHF1', 'VHF2', 'VHF3', 'HF1', 'SEL', 'HF2'].forEach((s, i) => keyCap(top, u - 0.06 + i * 0.024, v - 0.006, 0.02, 0.013, capText(s, 0.0032)));
    keyCap(top, u - 0.04, v - 0.032, 0.026, 0.014, capText('⇄', 0.006));
    ['NAV', 'VOR', 'LS', 'ADF', 'BFO'].forEach((s, i) => keyCap(top, u - 0.004 + i * 0.019, v - 0.032, 0.016, 0.012, capText(s, 0.0028)));
    { const b = cb.full; top.push(b); knob(b, u + 0.06, v - 0.032, 0, 0.011, 0.012, 16); b.pop(); }
  }
  // aft: parking brake (rotary handle), rudder trim, ATC
  const az = -14.345;
  top.label(-0.11, vOf(az) + 0.035, 'PARK BRK', 0.0045).label(-0.145, vOf(az), 'OFF', 0.0035).label(-0.11, vOf(az) - 0.03, 'ON', 0.0035);
  {
    const piv = top.point(-0.11, vOf(az), 0);
    const bone = cb.bone('parkBrake', (c, out) => { mHinge(out, piv, [0, 1, 0], smoothed(c, 'park', c.s.controls?.parkingBrake ? -Math.PI / 2 : 0, 0.1)); });
    const b = cb.full;
    b.push().setPart(bone).setMaterial(mat.metal([0.4, 0.4, 0.42], 0.3));
    cylinder(b, piv, [piv[0], piv[1] + 0.025, piv[2]], 0.01, { segments: 12 });
    b.setMaterial(mat.paint([0.08, 0.08, 0.09], 0.4));
    capsule(b, [piv[0] - 0.035, piv[1] + 0.03, piv[2]], [piv[0] + 0.008, piv[1] + 0.03, piv[2]], 0.009, 10);
    b.pop();
  }
  top.label(0, vOf(az) + 0.035, 'RUD TRIM', 0.0038).label(-0.02, vOf(az) - 0.03, 'L', 0.0035).label(0.02, vOf(az) - 0.03, 'R', 0.0035);
  { const b = cb.full; top.push(b); knob(b, 0, vOf(az), 0, 0.01, 0.012, 12); b.pop(); }
  top.label(0.105, vOf(az) + 0.035, 'ATC', 0.0042);
  du(cb, top, 'a320.atc', 0.105, vOf(az) + 0.012, 0.07, 0.026, [0.06, 0.02], [192, 64], drawAtc, 1, { proud: 0.003, depth: 0.006 });
  selector(top, 0.105, vOf(az) - 0.025, 0.009, ['STBY', 'AUTO', 'ON'], 90, 0.003);
  top.emit();

  // ---- thrust lever quadrant
  const qz0 = -14.965, qz1 = -14.655, qy = PED_TOP + 0.03;
  cb.both((b) => {
    b.setMaterial(mat.plastic([0.13, 0.15, 0.17], 0.6));
    rbox(b.push().translate(0, (PED_TOP + qy) / 2, (qz0 + qz1) / 2).rotate([1, 0, 0], -Math.PI / 2), 0, 0, 0.15, qz1 - qz0, -(qy - PED_TOP) / 2, (qy - PED_TOP) / 2, 0.01, 0.003, 2);
    b.pop();
  });
  const quad = new Panel(cb, 'quadrant', panelFrame([0, qy + 0.0005, (qz0 + qz1) / 2], 90), 0.13, qz1 - qz0 - 0.01, { ppm: 1800, color: [40, 44, 50], crackle: false, seed: 93, thick: 0, low: false });
  const tlPivY = -0.03, tlLen = 0.255;
  const angOf = (thr: number) => (20 - 45 * thr) * DEG;
  const qv = (a: number) => -((tlPivY + 0) * 0 + (qy - tlPivY) * Math.tan(a)); // quadrant v (forward +) of the lever at angle a
  for (const sg of [-1, 1]) {
    quad.rectHole(sg * 0.035, qv(angOf(0.5)), 0.012, 0.2);
  }
  const det: [string, number][] = [['TOGA', 1], ['FLX', 0.78], ['MCT', 0.72], ['CL', 0.5], ['A/THR', 0.25], ['IDLE', 0], ['REV', -0.3]];
  for (const [s, t] of det) {
    const v = qv(angOf(t));
    quad.label(0, v, s, 0.0036);
    for (const sg of [-1, 1]) quad.hline(sg * 0.044, sg * 0.058, v, 0.0006);
  }
  quad.emit();
  for (const [k, sg] of [[0, -1], [1, 1]] as [number, number][]) {
    const piv: V3 = [sg * 0.035, tlPivY, pivZ];
    const bone = leverBone(cb, 'thrustLever' + (k + 1), piv, [1, 0, 0], (c) => angOf(clamp(smoothed(c, 'tl', Number.isFinite(c.s.throttle) ? c.s.throttle : 0, 0.05), -0.3, 1)));
    const b = cb.full;
    b.push().setPart(bone);
    b.setMaterial(mat.metal([0.3, 0.32, 0.34], 0.4));
    box(b, piv[0] - 0.005, tlPivY, pivZ - 0.009, piv[0] + 0.005, tlPivY + tlLen - 0.02, pivZ + 0.009);
    // handle: rounded block with the A/THR instinctive disconnect button on the outboard face
    b.setMaterial(mat.plastic([0.08, 0.085, 0.09], 0.5));
    b.push().translate(piv[0] + sg * 0.01, tlPivY + tlLen, pivZ).rotate([0, 1, 0], Math.PI / 2);
    rbox(b, 0, 0, 0.05, 0.034, -0.025, 0.025, 0.012, 0.003, 3);
    b.pop();
    b.setMaterial(mat.paint([0.55, 0.05, 0.03], 0.4));
    cylinder(b, [piv[0] + sg * 0.035, tlPivY + tlLen + 0.004, pivZ], [piv[0] + sg * 0.039, tlPivY + tlLen + 0.004, pivZ], 0.007, { segments: 12 });
    // reverse latching lever in front
    b.setMaterial(mat.metal([0.55, 0.55, 0.57], 0.3));
    box(b, piv[0] - 0.012, tlPivY + tlLen - 0.045, pivZ - 0.03, piv[0] + 0.012, tlPivY + tlLen - 0.035, pivZ - 0.02);
    b.pop();
  }
  // ---- pitch trim wheels (rotate about the body x axis)
  for (const [k, sg] of [[0, -1], [1, 1]] as [number, number][]) {
    const c: V3 = [sg * 0.11, 0.055, pivZ];
    const bone = cb.bone('trimWheel' + (k + 1), (cc, out) => {
      const a = smoothed(cc, 'trimw', (cc.s.controls?.trim ?? 0) * 5 + (Number.isFinite(cc.s.elevator) ? cc.s.elevator : 0) * 6, 0.25);
      mHinge(out, c, [1, 0, 0], clamp(a, -20, 20));
    });
    const b = cb.full;
    b.push().setPart(bone);
    b.setMaterial(mat.plastic([0.05, 0.05, 0.055], 0.5));
    cylinder(b, [c[0] - 0.011, c[1], c[2]], [c[0] + 0.011, c[1], c[2]], 0.068, { segments: 40 });
    b.setMaterial(mat.paint([0.85, 0.85, 0.82], 0.5));
    for (let i = 0; i < 2; i++) { const a = i * Math.PI; box(b, c[0] - 0.0115, c[1] + Math.cos(a) * 0.05 - 0.017, c[2] + Math.sin(a) * 0.05 - 0.003, c[0] + 0.0115, c[1] + Math.cos(a) * 0.05 + 0.017, c[2] + Math.sin(a) * 0.05 + 0.003); }
    b.setMaterial(mat.rubber());
    for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; sphere(b, [c[0], c[1] + Math.cos(a) * 0.068, c[2] + Math.sin(a) * 0.068], [0.011, 0.004, 0.004], 6); }
    b.pop();
  }
  // ---- speedbrake (left) and flap (right) levers
  {
    const piv: V3 = [-0.168, 0.02, -14.83];
    const bone = leverBone(cb, 'speedBrake', piv, [1, 0, 0], (c) => (-15 + 40 * clamp(smoothed(c, 'sb', c.s.controls?.speedBrake ?? 0, 0.08), 0, 1)) * DEG);
    const b = cb.full;
    b.push().setPart(bone).setMaterial(mat.metal([0.6, 0.6, 0.62], 0.3));
    cylinder(b, piv, [piv[0], 0.145, piv[2]], 0.005, { segments: 8 });
    b.setMaterial(mat.plastic([0.07, 0.07, 0.075], 0.5));
    b.push().translate(piv[0], 0.152, piv[2]).rotate([0, 1, 0], Math.PI / 2); rbox(b, 0, 0, 0.026, 0.016, -0.02, 0.02, 0.006, 0.002, 2); b.pop();
    b.pop();
  }
  {
    const piv: V3 = [0.168, 0.02, -14.83];
    const bone = leverBone(cb, 'flapLever', piv, [1, 0, 0], (c) => {
      const conf = a320Conf(c.s.controls?.flaps ?? 0);
      const idx = smoothed(c, 'flapLever', A320_LEVER_OF_CONF[conf], 0.06);
      return (-15 + 10 * clamp(idx, 0, 4)) * DEG;
    });
    const b = cb.full;
    b.push().setPart(bone).setMaterial(mat.metal([0.6, 0.6, 0.62], 0.3));
    cylinder(b, piv, [piv[0], 0.145, piv[2]], 0.005, { segments: 8 });
    b.setMaterial(mat.paint([0.85, 0.85, 0.82], 0.5));
    b.push().translate(piv[0], 0.153, piv[2]).rotate([0, 0, 1], Math.PI / 2); rbox(b, 0, 0, 0.02, 0.03, -0.013, 0.013, 0.006, 0.002, 2); b.pop();
    b.pop();
  }
}

/** MCDU on the pedestal slope: housing, screen, line-select / function / alpha-numeric keys. */
function buildMcdu(cb: CockpitBuilder, slope: Panel, u0: number, v0: number, k: 1 | 2) {
  const W = 0.146, H = 0.228, raise = 0.012;
  const f: Frame = frame(slope.point(u0, v0, raise), slope.right, slope.up);
  cb.both((b) => { pushFrame(b, f); b.setMaterial(mat.plastic([0.07, 0.075, 0.08], 0.6)); rbox(b, 0, 0, W, H, -raise - 0.002, 0, 0.004, 0.0015, 2); b.pop(); });
  const p = new Panel(cb, 'mcdu' + k, frame(slope.point(u0, v0, raise + 0.0003), slope.right, slope.up), W, H, { ppm: 2600, color: [52, 58, 64], crackle: false, seed: 95 + k, thick: 0, low: true });
  const sy = 0.054;
  const rect = cb.display('a320.mcdu' + k, 400, 320, k === 1 ? drawMcduFpln : drawMcduProg, 4);
  displayUnit(cb, frame(p.point(0, sy, 0.004), p.right, p.up), 0.118, 0.096, [0.104, 0.083], rect, { depth: 0.008, color: [0.05, 0.05, 0.055] });
  const rh = 0.083 / 14, top = sy + 0.083 / 2;
  for (let i = 0; i < 6; i++) {
    const v = top - (2 * i + 1.5) * rh * 0.98 - 0.002;
    keyCap(p, -0.0655, v, 0.009, 0.0068, capText('—', 0.003), { height: 0.003 });
    keyCap(p, 0.0655, v, 0.009, 0.0068, capText('—', 0.003), { height: 0.003 });
  }
  const fk = [['DIR', 'PROG', 'PERF', 'INIT', 'DATA', ''], ['F-PLN', 'RAD\nNAV', 'FUEL\nPRED', 'SEC\nF-PLN', 'ATC\nCOMM', 'MCDU\nMENU'], ['AIR\nPORT', '', '←', '↑', '', '']];
  fk.forEach((row, r) => row.forEach((s, i) => { if (s || r < 2) keyCap(p, -0.06 + i * 0.024, -0.004 - r * 0.0135, 0.021, 0.011, s ? capText(s, 0.0026, '#e0e0dc') : null, { height: 0.003 }); }));
  keyCap(p, 0.0, -0.031, 0.021, 0.011, capText('↓', 0.0045), { height: 0.003 });
  keyCap(p, 0.024, -0.031, 0.021, 0.011, capText('→', 0.0045), { height: 0.003 });
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').concat(['SP', 'OVFY', 'CLR', '/']);
  alpha.forEach((s, i) => { const r = Math.floor(i / 5), c = i % 5; keyCap(p, 0.004 + c * 0.0155, -0.05 - r * 0.0112, 0.0125, 0.0092, capText(s, s.length > 1 ? 0.0026 : 0.0045, '#e8e8e4'), { height: 0.003, color: [0.1, 0.105, 0.11] }); });
  const num = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '+/-'];
  num.forEach((s, i) => { const r = Math.floor(i / 3), c = i % 3; keyCap(p, -0.058 + c * 0.016, -0.056 - r * 0.0135, 0.0135, 0.0105, capText(s, s.length > 1 ? 0.0028 : 0.0048, '#e8e8e4'), { height: 0.003, color: [0.1, 0.105, 0.11] }); });
  p.label(-0.06, 0.106, 'BRT', 0.0028).label(0.06, 0.106, 'FAIL  FM  MCDU', 0.0026);
  p.cornerScrews(0.004, 0.0016);
  p.emit();
}

// ---------------------------------------------------------------- overhead panel
function buildOverhead(cb: CockpitBuilder) {
  // exterior underside (z, y): (−15.0, 0.80) → (−14.25, 1.15); our face 15 mm below it
  const a: V2 = [-15.0, 0.8], c: V2 = [-14.25, 1.15];
  const dz = c[0] - a[0], dy = c[1] - a[1], L = Math.hypot(dz, dy);
  const up: V3 = [0, dy / L, dz / L];
  const nrm: V3 = [0, -dz / L, dy / L]; // facing down / aft
  const s0 = 0.06, s1 = 0.02; // trimmed at both ends to stay inside the lining
  const len = L - s0 - s1, sm = s0 + len / 2;
  const o: V3 = [0, a[1] + up[1] * sm + nrm[1] * 0.015, a[0] + up[2] * sm + nrm[2] * 0.015];
  const W = 0.86;
  const p = new Panel(cb, 'overhead', frame(o, [1, 0, 0], up), W, len, { ppm: 1150, color: tone(101), crackle: true, seed: 101, thick: 0.03 });
  p.cornerScrews(0.008, 0.003);
  for (const u of [-0.15, 0.15]) p.paint((ctx, X, Y, S) => unlit(ctx, () => { ctx.fillStyle = '#3a4450'; ctx.fillRect(X(u) - S(0.0015), 0, S(0.003), S(len)); }));
  const hh = len / 2;
  type Item = [string, string | null, string | null] | ['@toggle', string] | ['@knob', string];
  const rowAt = (cu: number, v: number, title: string, items: Item[], gw = 0.27, pitch = 0.034) => {
    group(p, cu, v, gw, 0.052, title);
    const n = items.length, x0 = cu - ((n - 1) * pitch) / 2;
    items.forEach((it, i) => {
      const u = x0 + i * pitch;
      const l1 = it[1] ?? null, l2 = (it as [string, string | null, string | null])[2] ?? null;
      if (it[0] === '@toggle') { p.label(u, v + 0.016, l1 ?? '', 0.0034); const b = cb.full; p.push(b); toggle(b, u, v - 0.006, 0, true, 0.7); b.pop(); }
      else if (it[0] === '@knob') { p.label(u, v + 0.016, l1 ?? '', 0.0034); const b = cb.full; p.push(b); knob(b, u, v - 0.006, 0, 0.008, 0.01, 12); b.pop(); }
      else { p.label(u, v + 0.0165, it[0], 0.0032); korry(p, u, v - 0.006, l1, l2); }
    });
  };
  const C = 0, Lc = -0.29, Rc = 0.29;
  // centre column (aft → forward)
  rowAt(C, hh - 0.05, 'FIRE', [['ENG 1', 'FIRE', 'PUSH'], ['AGENT', 'SQUIB', 'DISCH'], ['APU', 'FIRE', 'PUSH'], ['AGENT', 'SQUIB', 'DISCH'], ['ENG 2', 'FIRE', 'PUSH'], ['TEST', null, null]], 0.27, 0.042);
  rowAt(C, hh - 0.115, 'HYD', [['ENG 1', 'FAULT', 'OFF'], ['RAT', null, 'MAN ON'], ['BLUE', 'FAULT', 'OFF'], ['PTU', 'FAULT', 'OFF'], ['YELLOW', 'FAULT', 'OFF'], ['ENG 2', 'FAULT', 'OFF']], 0.27, 0.042);
  rowAt(C, hh - 0.18, 'FUEL', [['L1', 'FAULT', 'OFF'], ['L2', 'FAULT', 'OFF'], ['MODE', 'FAULT', 'MAN'], ['X FEED', 'OPEN', 'ON'], ['CTR', 'FAULT', 'OFF'], ['R1', 'FAULT', 'OFF'], ['R2', 'FAULT', 'OFF']], 0.27, 0.036);
  rowAt(C, hh - 0.245, 'ELEC', [['BAT 1', 'FAULT', 'OFF'], ['BAT 2', 'FAULT', 'OFF'], ['GEN 1', 'FAULT', 'OFF'], ['APU GEN', 'FAULT', 'OFF'], ['BUS TIE', null, 'OFF'], ['GEN 2', 'FAULT', 'OFF'], ['EXT PWR', 'AVAIL', 'ON']], 0.27, 0.036);
  rowAt(C, hh - 0.31, 'AIR COND', [['PACK 1', 'FAULT', 'OFF'], ['ENG 1', 'FAULT', 'OFF'], ['APU', 'FAULT', 'ON'], ['@knob', 'X BLEED'], ['ENG 2', 'FAULT', 'OFF'], ['PACK 2', 'FAULT', 'OFF'], ['HOT AIR', 'FAULT', 'OFF']], 0.27, 0.036);
  rowAt(C, hh - 0.375, 'ANTI ICE', [['WING', 'FAULT', 'ON'], ['ENG 1', 'FAULT', 'ON'], ['ENG 2', 'FAULT', 'ON'], ['PROBE', null, 'ON'], ['@knob', 'CKPT'], ['@knob', 'FWD CAB'], ['@knob', 'AFT CAB']], 0.27, 0.036);
  rowAt(C, hh - 0.44, 'CABIN PRESS', [['MODE SEL', 'FAULT', 'MAN'], ['@knob', 'LDG ELEV'], ['@toggle', 'MAN V/S'], ['DITCHING', null, 'ON']], 0.27, 0.05);
  rowAt(C, hh - 0.505, 'EXT LT', [['@toggle', 'STROBE'], ['@toggle', 'BEACON'], ['@toggle', 'WING'], ['@toggle', 'NAV&LOGO'], ['@toggle', 'RWY TURN'], ['@toggle', 'LAND'], ['@toggle', 'NOSE']], 0.27, 0.036);
  rowAt(C, hh - 0.57, 'APU / SIGNS', [['MASTER', 'FAULT', 'ON'], ['START', 'AVAIL', 'ON'], ['@toggle', 'SEAT BELTS'], ['@toggle', 'NO SMOKING'], ['@toggle', 'EMER EXIT'], ['@knob', 'DOME']], 0.27, 0.042);
  rowAt(C, hh - 0.635, 'INT LT', [['@knob', 'OVHD INTEG'], ['@knob', 'ICE IND'], ['@toggle', 'STBY COMPASS'], ['@toggle', 'ANN LT']], 0.27, 0.05);
  // left column
  rowAt(Lc, hh - 0.05, 'FLT CTL', [['ELAC 1', 'FAULT', 'OFF'], ['SEC 1', 'FAULT', 'OFF'], ['FAC 1', 'FAULT', 'OFF']], 0.25, 0.05);
  rowAt(Lc, hh - 0.115, 'ADIRS', [['IR 1', 'FAULT', 'OFF'], ['IR 3', 'FAULT', 'OFF'], ['IR 2', 'FAULT', 'OFF'], ['@knob', 'IR1 MODE'], ['@knob', 'IR3 MODE'], ['@knob', 'IR2 MODE']], 0.25, 0.04);
  rowAt(Lc, hh - 0.18, 'EVAC', [['COMMAND', 'EVAC', 'ON'], ['HORN', null, 'SHUT OFF'], ['@toggle', 'CAPT&PURS']], 0.25, 0.06);
  rowAt(Lc, hh - 0.245, 'EMER ELEC PWR', [['GEN 1', 'FAULT', 'OFF'], ['RAT &', 'EMER', 'GEN'], ['MAN ON', null, null]], 0.25, 0.06);
  rowAt(Lc, hh - 0.31, 'GPWS', [['SYS', 'FAULT', 'OFF'], ['G/S MODE', null, 'OFF'], ['FLAP MODE', null, 'OFF'], ['LDG FLAP 3', null, 'ON'], ['TERR', 'FAULT', 'OFF']], 0.25, 0.046);
  rowAt(Lc, hh - 0.375, 'RCDR', [['GND CTL', null, 'ON'], ['CVR ERASE', null, null], ['CVR TEST', null, null]], 0.25, 0.06);
  rowAt(Lc, hh - 0.44, 'OXYGEN', [['MASK MAN', null, 'ON'], ['CREW SUPPLY', null, 'OFF'], ['PASSENGER', 'SYS ON', null]], 0.25, 0.06);
  rowAt(Lc, hh - 0.505, 'CALLS', [['MECH', null, null], ['FWD', null, null], ['AFT', null, null], ['ALL', null, null], ['EMER', 'CALL', 'ON']], 0.25, 0.046);
  rowAt(Lc, hh - 0.6, 'WIPER', [['@knob', 'WIPER'], ['RAIN RPLNT', null, null]], 0.25, 0.08);
  // right column
  rowAt(Rc, hh - 0.05, 'FLT CTL', [['ELAC 2', 'FAULT', 'OFF'], ['SEC 2', 'FAULT', 'OFF'], ['SEC 3', 'FAULT', 'OFF'], ['FAC 2', 'FAULT', 'OFF']], 0.25, 0.05);
  rowAt(Rc, hh - 0.115, 'CARGO SMOKE', [['FWD', 'SMOKE', 'DISCH'], ['AFT', 'SMOKE', 'DISCH'], ['TEST', null, null]], 0.25, 0.06);
  rowAt(Rc, hh - 0.18, 'VENTILATION', [['BLOWER', 'FAULT', 'OVRD'], ['EXTRACT', 'FAULT', 'OVRD'], ['CAB FANS', null, 'OFF']], 0.25, 0.06);
  rowAt(Rc, hh - 0.245, 'ENG', [['MAN START 1', null, 'ON'], ['N1 MODE 1', 'FAULT', 'ON'], ['N1 MODE 2', 'FAULT', 'ON'], ['MAN START 2', null, 'ON']], 0.25, 0.055);
  rowAt(Rc, hh - 0.31, 'CARGO HEAT', [['HOT AIR', 'FAULT', 'OFF'], ['@knob', 'AFT ISOL'], ['AFT ISOL', 'FAULT', 'OFF']], 0.25, 0.06);
  rowAt(Rc, hh - 0.375, 'ADIRS 2', [['ON BAT', null, null], ['@knob', 'DATA'], ['@knob', 'SYS']], 0.25, 0.06);
  rowAt(Rc, hh - 0.44, 'AUDIO SWTG', [['@knob', 'ACP 3'], ['@toggle', 'NORM']], 0.25, 0.08);
  rowAt(Rc, hh - 0.505, 'COCKPIT VOICE', [['ON', null, null], ['@knob', 'VOL']], 0.25, 0.08);
  rowAt(Rc, hh - 0.6, 'WIPER', [['@knob', 'WIPER'], ['RAIN RPLNT', null, null]], 0.25, 0.08);
  p.emit();
  // housing: side and end walls from the panel's edge walls up to the roof lining (the exterior overhead box
  // belongs to the hidden 'flightDeck' part)
  cb.both((b, low) => {
    b.setMaterial(mat.crackle(tone(102, 0.5).map((k) => k / 255 * 0.5) as RGB));
    const t = 0.03, n = low ? 3 : 8;
    const topOf = (q: V3): V3 => [q[0], Math.max(q[1] + 0.004, liningY(q[0], q[2]) - 0.012), q[2]];
    const strip = (pts: V3[], dir: V3) => {
      const ids = pts.map((q) => { const r = topOf(q); return [b.vertex(q[0], q[1], q[2]), b.vertex(r[0], r[1], r[2])]; });
      const t0 = b.triangleCount;
      for (let i = 0; i + 1 < ids.length; i++) quadTo(b, ids[i][0], ids[i + 1][0], ids[i + 1][1], ids[i][1], dir);
      b.computeNormals(30, t0);
    };
    for (const sg of [-1, 1]) {
      const pts: V3[] = [];
      for (let i = 0; i <= n; i++) pts.push(p.point(sg * (W / 2 + 0.0005), -hh + (2 * hh * i) / n, -t));
      strip(pts, [-sg, 0, 0]);
    }
    for (const [sv, dir] of [[-1, [0, -0.4, 1]], [1, [0, -0.4, -1]]] as [number, V3][]) {
      const pts: V3[] = [];
      for (let i = 0; i <= n; i++) pts.push(p.point(-W / 2 - 0.0005 + ((W + 0.001) * i) / n, sv * (hh + 0.0005), -t));
      strip(pts, dir);
    }
  });
  // reading lights + dome light housings (forward corners)
  cb.full.push().setMaterial(mat.plastic([0.12, 0.13, 0.14], 0.5));
  for (const sg of [-1, 1]) { const q = p.point(sg * 0.38, -hh + 0.03, 0); sphere(cb.full, [q[0], q[1], q[2]], [0.022, 0.012, 0.022], 12); }
  cb.full.pop();
}

// ---------------------------------------------------------------- side consoles, sidesticks, tillers
function buildConsolesAndSticks(cb: CockpitBuilder) {
  for (const sg of [-1, 1]) {
    // console block: inboard face at |x| = CON_X0, outboard following the lining
    cb.both((b) => {
      b.setMaterial(mat.plastic([0.15, 0.17, 0.19], 0.7));
      const nz = 6;
      const zs: number[] = []; for (let i = 0; i <= nz; i++) zs.push(CON_Z0 + ((CON_Z1 - CON_Z0) * i) / nz);
      const xo = (z: number, y: number) => Math.min(1.5, lin(z, y) - 0.012);
      // top, inboard face, ends, outboard rim
      const xi = sg * CON_X0;
      const topIds = zs.map((z) => [b.vertex(xi, CON_TOP, z, 0, 1, 0), b.vertex(sg * xo(z, CON_TOP), CON_TOP, z, 0, 1, 0)]);
      for (let i = 0; i < nz; i++) b.quad(topIds[i][0], topIds[i + 1][0], topIds[i + 1][1], topIds[i][1]);
      const inIds = zs.map((z) => [b.vertex(xi, FLOOR + 0.002, z, -sg, 0, 0), b.vertex(xi, CON_TOP, z, -sg, 0, 0)]);
      for (let i = 0; i < nz; i++) b.quad(inIds[i][0], inIds[i + 1][0], inIds[i + 1][1], inIds[i][1]);
      for (const z of [CON_Z0, CON_Z1]) {
        const ids = [b.vertex(xi, FLOOR + 0.002, z, 0, 0, 1), b.vertex(sg * xo(z, FLOOR + 0.002), FLOOR + 0.002, z, 0, 0, 1), b.vertex(sg * xo(z, CON_TOP), CON_TOP, z, 0, 0, 1), b.vertex(xi, CON_TOP, z, 0, 0, 1)];
        b.quad(ids[0], ids[1], ids[2], ids[3]);
      }
    });
    // textured top: sidestick area, tiller, armrest, oxygen mask stowage, ACP
    const cx = sg * 1.15, czc = (CON_Z0 + CON_Z1) / 2;
    const w = 0.3;
    const p = new Panel(cb, sg < 0 ? 'consoleL' : 'consoleR', panelFrame([cx, CON_TOP + 0.0015, czc], 90), w, CON_Z1 - CON_Z0 - 0.01, { ppm: 650, color: tone(110 + sg), crackle: true, seed: 110 + sg, thick: 0.004 });
    const vOf = (z: number) => -(z - czc);
    p.outline(0, vOf(-14.94), 0.14, 0.14).label(0, vOf(-14.94) + 0.06, 'SIDE STICK', 0.006);
    p.label(sg * -0.08, vOf(-15.2) + 0.05, 'NOSE WHEEL', 0.006);
    p.placard(0, vOf(-14.45), 0.2, 0.12, ['OXY MASK', 'PRESS TO TEST', 'AND RESET'], 0.009, { bg: '#2f3740', color: '#c8ccd0' });
    p.placard(0, vOf(-14.25), 0.22, 0.07, ['AUDIO CONTROL PANEL'], 0.008, { bg: '#2f3740', color: '#c8ccd0' });
    p.cornerScrews(0.01, 0.004);
    p.emit();
    // oxygen mask box
    cb.both((b) => {
      b.setMaterial(mat.crackle([0.1, 0.11, 0.12]));
      b.push().translate(cx, CON_TOP + 0.025, -14.45).rotate([1, 0, 0], -Math.PI / 2);
      rbox(b, 0, 0, 0.16, 0.14, -0.025, 0.025, 0.012, 0.004, 3);
      b.pop();
    });
    sidestick(cb, sg < 0 ? 'sidestickL' : 'sidestickR', [sg * 1.16, CON_TOP - 0.02, -14.94], sg);
    tiller(cb, sg < 0 ? 'tillerL' : 'tillerR', [sg * 1.085, CON_TOP, -15.2]);
  }
}

/** Airbus sidestick: rubber boot, ergonomic grip with PTT trigger and red take-over push-button. */
function sidestick(cb: CockpitBuilder, name: string, base: V3, sg: number) {
  const pMax = 16 * DEG, rMax = 16 * DEG;
  const bone = cb.bone(name, (c, out) => {
    const p = smoothed(c, name + '.p', clamp(c.s.controls?.pitch ?? 0, -1, 1), 0.06);
    const r = smoothed(c, name + '.r', clamp(c.s.controls?.roll ?? 0, -1, 1), 0.06);
    mHinge(tA, base, [0, 0, 1], -r * rMax);
    mHinge(tB, base, [1, 0, 0], p * pMax);
    mMul(out, tA, tB);
  });
  const b = cb.full;
  b.push().setPart(bone);
  b.setMaterial(mat.metal([0.2, 0.2, 0.21], 0.4));
  cylinder(b, base, [base[0], base[1] + 0.11, base[2]], 0.029, { segments: 14 });
  b.setMaterial(mat.plastic([0.035, 0.035, 0.038], 0.6));
  // grip encloses the exterior model's static stick (shaft r 0.025, grip r 0.03 up to y 0.30) in the rest pose
  const g0: V3 = [base[0], base[1] + 0.12, base[2] + 0.002], g1: V3 = [base[0] + sg * 0.004, base[1] + 0.238, base[2] - 0.01];
  capsule(b, g0, g1, 0.038, 18, 0.034);
  // finger grooves on the front
  for (let i = 0; i < 3; i++) { const t = 0.25 + i * 0.2; sphere(b, [g0[0] + (g1[0] - g0[0]) * t, g0[1] + (g1[1] - g0[1]) * t, g0[2] + (g1[2] - g0[2]) * t - 0.031], [0.024, 0.008, 0.01], 8); }
  b.setMaterial(mat.plastic([0.09, 0.09, 0.095], 0.4));
  box(b, g1[0] - 0.007, g1[1] - 0.07, g1[2] - 0.045, g1[0] + 0.007, g1[1] - 0.04, g1[2] - 0.03); // PTT trigger
  b.setMaterial(mat.paint([0.62, 0.05, 0.03], 0.4));
  cylinder(b, [g1[0] - sg * 0.014, g1[1] + 0.012, g1[2]], [g1[0] - sg * 0.02, g1[1] + 0.024, g1[2]], 0.009, { segments: 12 }); // take-over pb
  b.pop();
  cb.both((bb, low) => {
    bb.setMaterial(mat.rubber());
    const prof: [number, number][] = [];
    const n = low ? 2 : 6;
    for (let i = 0; i <= n; i++) { const t = i / n; prof.push([0.062 * (1 - t * 0.5) * (1 + 0.07 * Math.sin(t * Math.PI * 5)), t * 0.06]); }
    bb.push().translate(base[0], CON_TOP + 0.001, base[2]).rotate([1, 0, 0], -Math.PI / 2);
    tube(bb, prof.map(([, h]) => [0, 0, h] as V3), prof.map(([r]) => r), { segments: low ? 8 : 18, caps: 'flat' });
    bb.pop();
  });
}

/** Nose-wheel steering hand wheel (tiller) rotating with the steering angle. */
function tiller(cb: CockpitBuilder, name: string, c: V3) {
  const bone = cb.bone(name, (cc, out) => { mHinge(out, c, [0, 1, 0], -clamp(smoothed(cc, name, Number.isFinite(cc.s.steering) ? cc.s.steering : 0, 0.08), -1.4, 1.4) * 1.0); });
  const b = cb.full;
  b.push().setMaterial(mat.metal([0.3, 0.3, 0.32], 0.4));
  cylinder(b, c, [c[0], c[1] + 0.03, c[2]], 0.02, { segments: 14 });
  b.setPart(bone);
  b.setMaterial(mat.plastic([0.04, 0.04, 0.045], 0.5));
  cylinder(b, [c[0], c[1] + 0.03, c[2]], [c[0], c[1] + 0.045, c[2]], 0.048, { segments: 24 });
  b.setMaterial(mat.paint([0.85, 0.85, 0.82], 0.5));
  box(b, c[0] - 0.003, c[1] + 0.045, c[2] - 0.046, c[0] + 0.003, c[1] + 0.0465, c[2] - 0.02);
  b.setMaterial(mat.plastic([0.06, 0.06, 0.065], 0.5));
  cylinder(b, [c[0], c[1] + 0.045, c[2] - 0.034], [c[0], c[1] + 0.075, c[2] - 0.034], 0.009, { segments: 10 });
  b.pop();
}

// ---------------------------------------------------------------- seats, floor, pedals
function buildSeatsFloorPedals(cb: CockpitBuilder) {
  for (const [name, hip] of [['capt', FD.captainHip], ['fo', FD.foHip]] as [string, V3][]) {
    const [hx, hy, hz] = hip;
    cb.both((b, low) => {
      // shell enclosing the exterior seat (outline grown by ~15 mm)
      b.setMaterial(mat.fabric([0.06, 0.065, 0.075]));
      const o: V2[] = [[hz - 0.32, hy - 0.125], [hz + 0.135, hy - 0.135], [hz + 0.215, hy + 0.7], [hz + 0.24, hy + 0.945], [hz + 0.062, hy + 0.945], [hz + 0.042, hy + 0.035], [hz - 0.32, hy + 0.025]];
      sideExtrude(b, o, hx - 0.265, hx + 0.265, low ? 0 : 0.02, 'seat');
      // cushion bolsters + headrest
      if (!low) {
        b.setMaterial(mat.fabric([0.09, 0.095, 0.11]));
        for (const s of [-1, 1]) box(b, hx + s * 0.265 - (s > 0 ? 0.05 : 0), hy + 0.025, hz - 0.3, hx + s * 0.265 + (s < 0 ? 0.05 : 0), hy + 0.06, hz + 0.03);
        box(b, hx - 0.12, hy + 0.8, hz + 0.02, hx + 0.12, hy + 0.93, hz + 0.065);
      }
      // armrests
      b.setMaterial(mat.plastic([0.1, 0.105, 0.11], 0.6));
      for (const s of [-1, 1]) box(b, hx + s * 0.285 - 0.02, hy + 0.2, hz - 0.24, hx + s * 0.285 + 0.02, hy + 0.24, hz + 0.08);
      // base + rails
      b.setMaterial(mat.metal([0.25, 0.26, 0.27], 0.45));
      box(b, hx - 0.135, FLOOR + 0.002, hz - 0.165, hx + 0.135, hy - 0.125, hz + 0.115);
      for (const s of [-1, 1]) box(b, hx + s * 0.16 - 0.015, FLOOR + 0.002, hz - 0.45, hx + s * 0.16 + 0.015, FLOOR + 0.03, hz + 0.3);
    });
    void name;
  }
  // floor mat over the flight deck
  cb.both((b) => {
    b.setMaterial(mat.fabric([0.05, 0.055, 0.06]));
    const n = 8, z0 = -15.62, z1 = Z_FD_WALL - 0.02;
    const ids: number[][] = [];
    for (let i = 0; i <= n; i++) { const z = z0 + ((z1 - z0) * i) / n; const hw = lin(z, FLOOR + 0.004) - 0.02; ids.push([b.vertex(-hw, FLOOR + 0.004, z, 0, 1, 0), b.vertex(hw, FLOOR + 0.004, z, 0, 1, 0)]); }
    for (let i = 0; i < n; i++) b.quad(ids[i][0], ids[i + 1][0], ids[i + 1][1], ids[i][1]);
  });
  // rudder pedals + foot rests
  pedals(cb, 'pedalsCapt', [-0.63, -0.43], -0.44, -15.36, { travel: 0.04, w: 0.08, h: 0.14, arm: 0.12, color: [0.2, 0.21, 0.22] });
  pedals(cb, 'pedalsFo', [0.43, 0.63], -0.44, -15.36, { travel: 0.04, w: 0.08, h: 0.14, arm: 0.12, color: [0.2, 0.21, 0.22] });
  cb.both((b) => {
    b.setMaterial(mat.plastic([0.08, 0.085, 0.09], 0.7));
    for (const x of [-0.53, 0.53]) {
      b.push().translate(x, -0.56, -15.5).rotate([1, 0, 0], -0.6);
      box(b, -0.18, -0.06, -0.01, 0.18, 0.06, 0.01);
      b.pop();
    }
  });
}

// ---------------------------------------------------------------- window trim bezels + inner glass
/** Offset a (z, ψ) window outline by d metres (outward for d > 0); ψ scaled by a nominal 1.3 m radius. */
function offsetOutline(poly: V2[], d: number): V2[] {
  const RS = 1.3, n = poly.length;
  const P = poly.map(([z, p]) => [z, p * RS] as V2);
  let a = 0;
  for (let i = 0; i < n; i++) { const q = P[i], r = P[(i + 1) % n]; a += q[0] * r[1] - r[0] * q[1]; }
  const sgn = a >= 0 ? 1 : -1;
  const nrm = (i: number): V2 => { const q = P[i], r = P[(i + 1) % n]; const ez = r[0] - q[0], ep = r[1] - q[1], l = Math.hypot(ez, ep) || 1; return [(sgn * ep) / l, (-sgn * ez) / l]; };
  return P.map((p, i) => {
    const n1 = nrm((i + n - 1) % n), n2 = nrm(i);
    const k = d / Math.max(0.3, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [p[0] + (n1[0] + n2[0]) * k, (p[1] + (n1[1] + n2[1]) * k) / RS] as V2;
  });
}
/** Densify a closed outline (perEdge points per edge). */
function densify(poly: V2[], perEdge: number): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; for (let k = 0; k < perEdge; k++) out.push([a[0] + ((c[0] - a[0]) * k) / perEdge, a[1] + ((c[1] - a[1]) * k) / perEdge]); }
  return out;
}
/** Direction from a lining point towards the cabin axis (for winding). */
const inward = (p: V3): V3 => [-p[0], section(p[2]).yw - p[1], 0];

/**
 * Slim moulded trim around each flight-deck window aperture (the exterior lining already has the cut-out and
 * the reveal down to the outer skin): a chamfered lip at the aperture edge rising to a 24 mm flat bezel that
 * blends into the lining. Posts between windows are formed by adjacent bezels (they meet on the centre line).
 * The inner pane (cockpit glass shader: faint sky reflection, sun glint, scratches) sits at the lining.
 */
function buildWindowFrames(cb: CockpitBuilder) {
  const PER = 8;
  cb.full.push().setMaterial(mat.plastic([0.2, 0.215, 0.235], 0.62));
  FD_WINDOWS.forEach((w, wi) => {
    for (const sg of [1, -1]) {
      const keepSide = (q: V2): V2 => [q[0], sg * Math.max(0, sg * q[1])];
      const poly = w.poly.map(([z, p]) => [z, sg * p] as V2);
      // loops: aperture edge (at the lining) → lip crest → outer bezel edge (blending into the lining)
      const loops: [V2[], number][] = [
        [densify(poly, PER), SKIN_T + 0.0015],
        [densify(offsetOutline(poly, 0.006), PER).map(keepSide), SKIN_T + 0.0085 + wi * 0.0004],
        [densify(offsetOutline(poly, 0.024), PER).map(keepSide), SKIN_T + 0.0045 + wi * 0.0004],
      ];
      const b = cb.full;
      const t0 = b.triangleCount;
      const ids = loops.map(([L, inset]) => L.map(([z, p]) => { const q = surf(z, p, inset); return { id: b.vertex(q[0], q[1], q[2], 0, 1, 0, z, p), q }; }));
      const ok = (q: V3) => q[2] >= -15.64 && a320Contains(q);
      for (let r = 0; r + 1 < ids.length; r++) {
        const A = ids[r], B = ids[r + 1], n = A.length;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          if (!ok(A[i].q) || !ok(A[j].q) || !ok(B[i].q) || !ok(B[j].q)) continue;
          quadTo(b, A[i].id, A[j].id, B[j].id, B[i].id, inward(A[i].q));
        }
      }
      b.computeNormals(55, t0);
      // inner pane: rings from the centroid out to the aperture edge
      const g = cb.glass;
      const g0 = g.triangleCount;
      const E = densify(poly, PER);
      const cz = E.reduce((s, q) => s + q[0], 0) / E.length, cp = E.reduce((s, q) => s + q[1], 0) / E.length;
      const RINGS = 4, GI = SKIN_T + 0.0005;
      const cq = surf(cz, cp, GI);
      const c0 = g.vertex(cq[0], cq[1], cq[2], 0, 1, 0, 0, 0);
      const dirIn = inward(cq);
      const rid: number[][] = [];
      for (let r = 1; r <= RINGS; r++) {
        const t = r / RINGS;
        rid.push(E.map(([z, p]) => { const q = surf(cz + (z - cz) * t, cp + (p - cp) * t, GI); return g.vertex(q[0], q[1], q[2], 0, 1, 0, t, 0); }));
      }
      const P = (i: number): V3 => [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]];
      for (let i = 0; i < E.length; i++) {
        const j = (i + 1) % E.length;
        const n = cross3(sub3(P(rid[0][i]), P(c0)), sub3(P(rid[0][j]), P(c0)));
        if (n[0] * dirIn[0] + n[1] * dirIn[1] + n[2] * dirIn[2] >= 0) g.tri(c0, rid[0][i], rid[0][j]); else g.tri(c0, rid[0][j], rid[0][i]);
        for (let r = 0; r + 1 < RINGS; r++) quadTo(g, rid[r][i], rid[r][j], rid[r + 1][j], rid[r + 1][i], dirIn);
      }
      g.computeNormals(80, g0);
    }
  });
  cb.full.pop();
}
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export type { CockpitData };
