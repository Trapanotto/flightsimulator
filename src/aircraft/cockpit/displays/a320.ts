// Airbus A320 EFIS pages: PFD (speed tape with VLS / alpha-prot / alpha-max / VMAX bands, attitude, altitude
// tape, V/S scale, heading tape, FMA) and ND (ARC mode with compass rose and moving map). Pure painters of
// CockpitData into a Ctx2D (square displays, designed in 512 units and scaled).
import type { AircraftInfo, AircraftState } from '../../../sim/types';
import type { Ctx2D } from '../ctx';
import type { CockpitData } from '../data';
import { cl, line, text } from '../draw';
import { fin, fmtHeading, forTape, MS2KT, pad, rollingDigits, roundTo, wrap180, wrap360, DECLINATION_DEG, type Rolling } from '../instruments';
import { drawMovingMap } from '../map';

export const AB = {
  WHITE: '#f4f4f4', GREEN: '#20f040', CYAN: '#30e8ff', AMBER: '#ffa000', MAGENTA: '#ff40ff', YELLOW: '#fff020', RED: '#ff2420', GREY: '#7c8088',
  SKY: '#2c88e8', GROUND: '#7c4a1e', BG: '#000000', TAPE: '#3a3e46',
} as const;
const { WHITE, GREEN, CYAN, AMBER, MAGENTA, YELLOW, RED, SKY, GROUND, TAPE } = AB;

// ---------------------------------------------------------------- configuration / characteristic speeds (kt)
/** Lever detents of controls.flaps: CONF 0 / 1 / 1+F / 2 / 3 / FULL (src/sim/aircraft/a320.ts flapDetents). */
export const A320_FLAP_DETENTS = [0, 0.2, 0.4, 0.6, 0.8, 1] as const;
export const A320_CONF_NAMES = ['0', '1', '1+F', '2', '3', 'FULL'] as const;
/** Flap lever position (0 / 1 / 2 / 3 / FULL → 0..4) for a controls.flaps value: 0.2 and 0.4 are both lever 1. */
export const A320_LEVER_OF_CONF = [0, 1, 1, 2, 3, 4] as const;
/** Index of the nearest configuration detent for a 0..1 flap value. */
export function a320Conf(flaps: number): number {
  const f = cl(fin(flaps), 0, 1);
  let best = 0, bd = Infinity;
  A320_FLAP_DETENTS.forEach((d, i) => { const e = Math.abs(d - f); if (e < bd - 1e-9) { bd = e; best = i; } });
  return best;
}
/** VFE per configuration (kt). */
const VFE = [0, 230, 215, 200, 185, 177];
/** Vs1g of each configuration as a fraction of the clean value (FULL from info.vs0). */
const VS_FRAC = [1, 0.85, 0.82, 0.76, 0.73, 0];

export interface A320Speeds { vs1g: number; vls: number; vaprot: number; vamax: number; vmax: number; conf: number; greenDot: number; sOrF: number; sOrFLabel: string }
const speedsTmp: A320Speeds = { vs1g: 0, vls: 0, vaprot: 0, vamax: 0, vmax: 0, conf: 0, greenDot: 0, sOrF: 0, sOrFLabel: '' };
/** Characteristic speeds for the current configuration (kt). */
export function a320Speeds(s: AircraftState, info: AircraftInfo, mach: number, iasKt: number, out: A320Speeds = speedsTmp): A320Speeds {
  const conf = a320Conf(s.flaps);
  const vsClean = fin(info.vs, 82) * MS2KT, vsFull = fin(info.vs0, 58) * MS2KT;
  const vs1g = conf === 5 ? vsFull : vsClean * VS_FRAC[conf];
  out.conf = conf;
  out.vs1g = vs1g;
  out.vls = vs1g * (conf === 0 ? 1.28 : 1.23);
  out.vaprot = vs1g * 1.13;
  out.vamax = vs1g * 1.06;
  let vmax = fin(info.vne, 180) * MS2KT;
  const m = fin(mach);
  if (m > 0.3) vmax = Math.min(vmax, fin(iasKt) * 0.82 / m);
  if (conf > 0) vmax = Math.min(vmax, VFE[conf]);
  if (fin(s.gear) > 0.02) vmax = Math.min(vmax, fin(info.vle, 144) * MS2KT);
  out.vmax = vmax;
  out.greenDot = vsClean * 1.33;
  out.sOrF = conf === 1 || conf === 2 ? vsClean * 1.23 : conf === 3 || conf === 4 ? vsClean * VS_FRAC[1] * 1.22 : 0;
  out.sOrFLabel = conf === 1 || conf === 2 ? 'S' : conf === 3 || conf === 4 ? 'F' : '';
  return out;
}

/** Flight phase for FMA / MCDU titles. */
export function a320Phase(d: CockpitData): 'PREFLIGHT' | 'TAKE OFF' | 'CLB' | 'CRZ' | 'DES' | 'APPR' {
  const s = d.s, vs = fin(d.inst.vsFpm);
  if (s.onGround) return fin(d.inst.gsKt) > 40 || fin(s.throttle) > 0.7 ? 'TAKE OFF' : 'PREFLIGHT';
  if (fin(s.flaps) > 0.5 && vs < 200) return 'APPR';
  if (vs > 400) return 'CLB';
  if (vs < -400) return 'DES';
  return 'CRZ';
}

/** Engine readouts for the CFM56-5B (both engines identical: the sim has one engine state). */
export interface A320Engine { n1: number; n2: number; egt: number; ffKgH: number; running: boolean; oilPsi: number; oilTemp: number; vibN1: number; vibN2: number }
const engTmp: A320Engine = { n1: 0, n2: 0, egt: 15, ffKgH: 0, running: false, oilPsi: 0, oilTemp: 15, vibN1: 0, vibN2: 0 };
export function a320Engine(d: CockpitData, out: A320Engine = engTmp): A320Engine {
  const s = d.s;
  const run = !!s.engineRunning;
  const n1 = cl(fin(s.engineN) * 100, 0, 120);
  const x = cl((n1 - 19) / (100 - 19), 0, 1.2);
  out.running = run;
  out.n1 = n1;
  out.n2 = run ? cl(58 + 40 * Math.pow(cl(x, 0, 1), 0.55), 0, 110) : n1 * 0.9;
  // EGT: idle ≈ 400 °C, TOGA ≈ 870 °C; after shutdown it cools with the instrument model's EGT lag
  out.egt = run ? 395 + 480 * Math.pow(cl(x, 0, 1.1), 1.35) : 15 + cl(fin(d.inst.eng.egtNorm), 0, 1) * 500;
  out.ffKgH = cl(fin(s.fuelFlow) * 3600 / 2, 0, 9990);
  out.oilPsi = run ? 30 + 35 * cl(x, 0, 1) : 0;
  out.oilTemp = cl(fin(d.inst.eng.oilTempC, 15), -50, 200);
  out.vibN1 = run ? 0.4 + 0.5 * cl(x, 0, 1) : 0;
  out.vibN2 = run ? 0.6 + 0.6 * cl(x, 0, 1) : 0;
  return out;
}

const roll: Rolling = { sign: 1, major: 0, minor: 0, next: 0, frac: 0 };
const sp: A320Speeds = { vs1g: 0, vls: 0, vaprot: 0, vamax: 0, vmax: 0, conf: 0, greenDot: 0, sOrF: 0, sOrFLabel: '' };

// ---------------------------------------------------------------- PFD
/** Airbus PFD (square). */
export function drawA320PFD(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  const inst = d.inst, s = d.s;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  ctx.scale(w / 512, h / 512);
  const ias = cl(inst.iasKt, 0, 999);
  a320Speeds(s, d.info, inst.mach, ias, sp);
  drawAttitude(ctx, d, 236, 248);
  drawSpeedTape(ctx, d, ias);
  drawAltTape(ctx, d);
  drawVsScale(ctx, d);
  drawHeadingTape(ctx, d);
  drawFMA(ctx, d);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function drawAttitude(ctx: Ctx2D, d: CockpitData, cx: number, cy: number) {
  const inst = d.inst;
  const pitch = cl(inst.att.pitch * 180 / Math.PI, -90, 90), rollR = cl(fin(inst.att.roll), -Math.PI, Math.PI);
  const ppd = 6.2;
  ctx.save();
  // attitude sphere clip: rounded rectangle with curved left/right sides (Airbus style)
  ctx.beginPath();
  ctx.moveTo(cx - 92, cy - 132); ctx.lineTo(cx + 92, cy - 132);
  ctx.quadraticCurveTo(cx + 132, cy, cx + 92, cy + 132); ctx.lineTo(cx - 92, cy + 132);
  ctx.quadraticCurveTo(cx - 132, cy, cx - 92, cy - 132); ctx.closePath();
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-rollR);
  const hy = pitch * ppd;
  ctx.fillStyle = SKY; ctx.fillRect(-400, hy - 900, 800, 900);
  ctx.fillStyle = GROUND; ctx.fillRect(-400, hy, 800, 900);
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
  line(ctx, -400, hy, 400, hy);
  // pitch ladder (2.5° steps, labelled every 10°)
  ctx.save();
  ctx.beginPath(); ctx.rect(-80, -100, 160, 175); ctx.clip();
  forTape(pitch, 2.5, 22, (v, off) => {
    if (Math.abs(v) < 1e-6) return;
    const y = -off * ppd;
    const major = Math.abs(v % 10) < 1e-6, mid = !major && Math.abs(v % 5) < 1e-6;
    const half = major ? 36 : mid ? 18 : 8;
    ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
    line(ctx, -half, y, half, y);
    if (major) { text(ctx, String(Math.abs(v)), -half - 13, y, 14, WHITE); text(ctx, String(Math.abs(v)), half + 13, y, 14, WHITE); }
  });
  ctx.restore();
  // bank scale + sky pointer move with the horizon? Airbus: fixed scale, moving pointer → draw pointer here
  ctx.fillStyle = YELLOW;
  ctx.beginPath(); ctx.moveTo(0, -116); ctx.lineTo(-9, -104); ctx.lineTo(9, -104); ctx.closePath(); ctx.fill();
  // sideslip index under the roll pointer (trapezoid)
  const slip = cl(fin(d.inst.ball.x) / 0.28, -1, 1) * 16;
  ctx.fillRect(-10 + slip, -101, 20, 5);
  ctx.restore();
  // fixed bank scale (top), 0/10/20/30/45 + bank protection marks at 67°
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
  const R = 118;
  ctx.beginPath(); ctx.arc(0, 0, R, -Math.PI / 2 - 0.8, -Math.PI / 2 + 0.8); ctx.stroke();
  for (const a of [-45, -30, -20, -10, 10, 20, 30, 45]) {
    const t = ((a - 90) * Math.PI) / 180, L = Math.abs(a) === 30 || Math.abs(a) === 45 ? 12 : 7;
    line(ctx, Math.cos(t) * R, Math.sin(t) * R, Math.cos(t) * (R + L), Math.sin(t) * (R + L));
  }
  ctx.fillStyle = YELLOW;
  ctx.beginPath(); ctx.moveTo(0, -R); ctx.lineTo(-8, -R - 12); ctx.lineTo(8, -R - 12); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = GREEN; ctx.lineWidth = 2;
  for (const sg of [-1, 1]) {
    const t = ((sg * 67 - 90) * Math.PI) / 180;
    for (const k of [0, 5]) line(ctx, Math.cos(t) * (R + k) - Math.sin(t) * 3, Math.sin(t) * (R + k) + Math.cos(t) * 3, Math.cos(t) * (R + k) + Math.sin(t) * 3, Math.sin(t) * (R + k) - Math.cos(t) * 3);
  }
  ctx.restore();
  // flight director bars (green) while the AP / FD is engaged
  if (d.inst.apOn) {
    const altErr = cl((d.inst.apAlt - d.inst.altFt) / 400, -1, 1) * 14;
    const hdgErr = cl(wrap180(d.inst.apHdg - d.inst.hdgMag) / 10, -1, 1) * 24;
    ctx.strokeStyle = GREEN; ctx.lineWidth = 3;
    line(ctx, cx - 60, cy - altErr, cx + 60, cy - altErr);
    line(ctx, cx + hdgErr, cy - 60, cx + hdgErr, cy + 60);
  }
  // aircraft symbol: black wings with yellow outline + centre square
  ctx.lineWidth = 2.5;
  for (const sg of [-1, 1]) {
    ctx.fillStyle = '#000'; ctx.strokeStyle = YELLOW;
    ctx.beginPath(); ctx.moveTo(cx + sg * 92, cy - 4); ctx.lineTo(cx + sg * 46, cy - 4); ctx.lineTo(cx + sg * 46, cy + 18); ctx.lineTo(cx + sg * 38, cy + 18); ctx.lineTo(cx + sg * 38, cy + 4); ctx.lineTo(cx + sg * 92, cy + 4); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  ctx.fillStyle = '#000'; ctx.fillRect(cx - 5, cy - 5, 10, 10); ctx.strokeRect(cx - 5, cy - 5, 10, 10);
  // radio altitude
  const ra = d.inst.radarAltFt;
  if (!d.s.onGround && ra < 2500) text(ctx, String(Math.round(ra < 50 ? ra : roundTo(ra, 10))), cx, cy + 112, 22, ra < 400 ? AMBER : GREEN);
  // flight path vector ("bird") when far from the centre is not shown on Airbus without TRK/FPA: omitted
  if (d.inst.stallWarn && (d.time * 2.5) % 1 < 0.6) text(ctx, 'STALL', cx, cy + 70, 24, RED);
}

function drawSpeedTape(ctx: Ctx2D, d: CockpitData, ias: number) {
  const tx = 16, tw = 76, ty = 116, th = 264, tcy = ty + th / 2, ppk = 3.15;
  ctx.fillStyle = TAPE; ctx.fillRect(tx, ty, tw, th);
  ctx.save(); ctx.beginPath(); ctx.rect(tx, ty, tw + 14, th); ctx.clip();
  const Y = (v: number) => tcy - (v - ias) * ppk;
  const yc = (y: number) => cl(y, ty - 20, ty + th + 20);
  forTape(Math.max(ias, 30), 10, 46, (v, _o) => {
    if (v < 30) return;
    const y = Y(v);
    ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
    line(ctx, tx + tw - 10, y, tx + tw, y);
    if (Math.abs(v % 20) < 1e-6) text(ctx, pad(v, 3), tx + tw - 14, y, 18, WHITE, 'right');
  });
  const air = !d.s.onGround;
  const xb = tx + tw;
  if (air) {
    // VLS (amber strip), alpha prot (amber/black barber), alpha max (red)
    const strip = (v0: number, v1: number, col: string) => { const y0 = yc(Y(v1)), y1 = yc(Y(v0)); if (y1 > y0) { ctx.fillStyle = col; ctx.fillRect(xb, y0, 5, y1 - y0); } };
    strip(sp.vaprot, sp.vls, AMBER);
    for (let v = sp.vamax; v < sp.vaprot; v += 4) { strip(v, Math.min(v + 2, sp.vaprot), AMBER); }
    strip(Math.max(30, ias - 60), sp.vamax, RED);
    // green dot / S / F
    if (sp.conf === 0) { ctx.fillStyle = GREEN; ctx.beginPath(); ctx.arc(xb + 6, Y(sp.greenDot), 4, 0, Math.PI * 2); ctx.fill(); }
    else if (sp.sOrF > 0) { const y = Y(sp.sOrF); ctx.strokeStyle = GREEN; ctx.lineWidth = 2; line(ctx, xb, y, xb + 6, y); text(ctx, sp.sOrFLabel, xb + 11, y, 14, GREEN, 'center'); }
  }
  // VMAX barber pole
  for (let v = sp.vmax; v < ias + 60; v += 6) {
    const y0 = yc(Y(v + 3)), y1 = yc(Y(v));
    if (y1 > y0) { ctx.fillStyle = RED; ctx.fillRect(xb, y0, 6, y1 - y0); }
  }
  // speed trend arrow (yellow)
  const tr = cl(d.inst.iasTrendKt - ias, -40, 40) * ppk;
  if (Math.abs(tr) > 6) {
    ctx.strokeStyle = YELLOW; ctx.lineWidth = 2.5; line(ctx, xb - 2, tcy, xb - 2, tcy - tr);
    const sg = tr > 0 ? 1 : -1;
    line(ctx, xb - 8, tcy - tr + sg * 8, xb - 2, tcy - tr); line(ctx, xb + 4, tcy - tr + sg * 8, xb - 2, tcy - tr);
  }
  ctx.restore();
  // borders + yellow reference line / triangle
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
  line(ctx, tx, ty, tx + tw + 8, ty); line(ctx, tx, ty + th, tx + tw + 8, ty + th);
  ctx.fillStyle = YELLOW; ctx.strokeStyle = YELLOW; ctx.lineWidth = 3;
  line(ctx, tx - 2, tcy, tx + tw - 4, tcy);
  ctx.beginPath(); ctx.moveTo(tx + tw - 4, tcy); ctx.lineTo(tx + tw + 12, tcy - 9); ctx.lineTo(tx + tw + 12, tcy + 9); ctx.closePath(); ctx.fill();
  // target speed: managed (magenta) = VLS+5 in approach, green dot clean, else current rounded
  const tgt = sp.conf >= 3 ? sp.vls + 5 : sp.conf === 0 ? sp.greenDot : sp.sOrF;
  if (!d.s.onGround && tgt > 0) {
    const y = tcy - (tgt - ias) * ppk;
    if (y > ty && y < ty + th) { ctx.fillStyle = MAGENTA; ctx.beginPath(); ctx.moveTo(tx + tw + 2, y); ctx.lineTo(tx + tw + 14, y - 7); ctx.lineTo(tx + tw + 14, y + 7); ctx.closePath(); ctx.fill(); }
    else text(ctx, String(Math.round(tgt)), tx + tw / 2, y <= ty ? ty - 12 : ty + th + 12, 16, MAGENTA);
  }
  // mach number below the tape
  if (d.inst.mach > 0.5) text(ctx, '.' + pad(Math.round(cl(d.inst.mach, 0, 0.999) * 1000), 3).slice(0, 2), tx + 34, ty + th + 30, 20, GREEN);
  if (d.s.overspeed && (d.time * 2) % 1 < 0.6) text(ctx, 'SPEED', tx + 38, ty - 32, 16, RED);
}

function drawAltTape(ctx: Ctx2D, d: CockpitData) {
  const ax = 372, aw = 62, ty = 116, th = 264, tcy = ty + th / 2, ppf = 0.2;
  const alt = cl(d.inst.altFt, -2000, 60000);
  ctx.fillStyle = TAPE; ctx.fillRect(ax, ty, aw, th);
  ctx.save(); ctx.beginPath(); ctx.rect(ax, ty, aw, th); ctx.clip();
  forTape(alt, 100, 700, (v, off) => {
    const y = tcy - off * ppf;
    ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
    line(ctx, ax + aw - 9, y, ax + aw, y);
    if (Math.abs(v % 500) < 1e-6) text(ctx, pad(Math.round(v / 100), 3), ax + 6, y, 18, WHITE, 'left');
  });
  // ground reference (red ribbon at the ground level)
  const gnd = alt - d.inst.radarAltFt;
  const yg = tcy - (gnd - alt) * ppf;
  if (yg < ty + th) { ctx.fillStyle = RED; ctx.fillRect(ax + aw - 6, cl(yg, ty, ty + th), 6, ty + th - cl(yg, ty, ty + th)); }
  ctx.restore();
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
  line(ctx, ax, ty, ax + aw, ty); line(ctx, ax, ty + th, ax + aw, ty + th);
  // selected altitude (cyan)
  const sel = d.inst.apOn ? d.inst.apAlt : roundTo(alt, 100);
  const ys = tcy - (sel - alt) * ppf;
  if (ys > ty + 10 && ys < ty + th - 10) {
    ctx.strokeStyle = CYAN; ctx.lineWidth = 2; ctx.strokeRect(ax + 2, ys - 12, 20, 24);
  } else text(ctx, String(Math.round(sel)), ax + aw / 2, ys <= ty ? ty - 14 : ty + th + 14, 17, CYAN);
  // altitude window: yellow frame, green digits, rolling last two digits
  rollingDigits(alt, 20, 100, roll);
  ctx.fillStyle = '#000'; ctx.fillRect(ax - 4, tcy - 17, aw + 12, 34);
  ctx.strokeStyle = YELLOW; ctx.lineWidth = 2.5; ctx.strokeRect(ax - 4, tcy - 17, aw + 12, 34);
  text(ctx, (roll.sign < 0 ? '-' : '') + pad(roll.major, 3), ax + 40, tcy, 22, GREEN, 'right');
  ctx.save(); ctx.beginPath(); ctx.rect(ax + 41, tcy - 26, aw - 31, 52); ctx.clip();
  const dy = roll.frac * 20;
  text(ctx, pad(roll.minor, 2), ax + 43, tcy + dy, 17, GREEN, 'left');
  text(ctx, pad(roll.next, 2), ax + 43, tcy + dy - 20, 17, GREEN, 'left');
  text(ctx, pad((roll.minor + 80) % 100, 2), ax + 43, tcy + dy + 20, 17, GREEN, 'left');
  ctx.restore();
  // baro reference
  text(ctx, 'QNH', ax + 4, ty + th + 26, 15, WHITE, 'left');
  text(ctx, String(Math.round(d.inst.qnhHpa)), ax + 40, ty + th + 26, 17, CYAN, 'left');
}

/** Airbus V/S scale: non-linear (0/500/1000/1500/2000/6000 fpm). */
function vsY(fpm: number) {
  const a = Math.abs(fpm), s = fpm < 0 ? 1 : -1;
  const y = a <= 1000 ? a * 0.05 : a <= 2000 ? 50 + (a - 1000) * 0.03 : 80 + Math.min(4000, a - 2000) * 0.008;
  return s * y;
}
function drawVsScale(ctx: Ctx2D, d: CockpitData) {
  const x = 446, cy = 248;
  ctx.fillStyle = TAPE;
  ctx.beginPath(); ctx.moveTo(x, cy - 120); ctx.lineTo(x + 22, cy - 120); ctx.lineTo(x + 34, cy - 60); ctx.lineTo(x + 34, cy + 60); ctx.lineTo(x + 22, cy + 120); ctx.lineTo(x, cy + 120); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
  for (const f of [-6000, -2000, -1500, -1000, -500, 500, 1000, 1500, 2000, 6000]) {
    const y = cy + vsY(f), major = Math.abs(f) === 1000 || Math.abs(f) === 2000 || Math.abs(f) === 6000;
    line(ctx, x + 2, y, x + (major ? 12 : 7), y);
    if (major) text(ctx, String(Math.abs(f) / 1000), x + 18, y, 13, WHITE);
  }
  ctx.strokeStyle = YELLOW; line(ctx, x, cy, x + 10, cy);
  const vs = cl(d.inst.vsiFpm, -9999, 9999);
  const y = cy + vsY(vs);
  ctx.strokeStyle = Math.abs(vs) > 6000 ? AMBER : GREEN; ctx.lineWidth = 3;
  line(ctx, x + 4, y, x + 60, cy);
  if (Math.abs(vs) >= 200) {
    const v = Math.round(Math.abs(vs) / 100);
    const by = vs > 0 ? y - 14 : y + 14;
    ctx.fillStyle = '#000'; ctx.fillRect(x + 8, by - 9, 26, 18);
    text(ctx, pad(v, 2), x + 21, by, 15, Math.abs(vs) > 6000 ? AMBER : GREEN);
  }
}

function drawHeadingTape(ctx: Ctx2D, d: CockpitData) {
  const x0 = 140, x1 = 332, y = 410, cx = (x0 + x1) / 2, ppdeg = 5.2;
  const hdg = wrap360(d.inst.hdgMag);
  ctx.fillStyle = TAPE; ctx.fillRect(x0, y, x1 - x0, 34);
  ctx.save(); ctx.beginPath(); ctx.rect(x0, y, x1 - x0, 44); ctx.clip();
  forTape(hdg, 5, 22, (v, off) => {
    const xx = cx + off * ppdeg;
    const major = Math.abs(v % 10) < 1e-6;
    ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
    line(ctx, xx, y, xx, y + (major ? 10 : 6));
    if (major) { const hv = Math.round(wrap360(v) / 10) % 36; text(ctx, String(hv), xx, y + 22, Math.abs(v % 30) < 1e-6 ? 17 : 14, WHITE); }
  });
  // track diamond (green)
  const trk = wrap180(d.inst.trackTrue - DECLINATION_DEG - hdg);
  const tx = cx + cl(trk, -20, 20) * ppdeg;
  ctx.strokeStyle = GREEN; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(tx, y + 2); ctx.lineTo(tx + 5, y + 9); ctx.lineTo(tx, y + 16); ctx.lineTo(tx - 5, y + 9); ctx.closePath(); ctx.stroke();
  // selected heading (cyan)
  if (d.inst.apOn) {
    const e = wrap180(d.inst.apHdg - hdg);
    if (Math.abs(e) < 18) { ctx.fillStyle = CYAN; ctx.beginPath(); ctx.moveTo(cx + e * ppdeg, y + 2); ctx.lineTo(cx + e * ppdeg - 6, y - 6); ctx.lineTo(cx + e * ppdeg + 6, y - 6); ctx.closePath(); ctx.fill(); }
  }
  ctx.restore();
  if (d.inst.apOn) { const e = wrap180(d.inst.apHdg - hdg); if (Math.abs(e) >= 18) text(ctx, fmtHeading(d.inst.apHdg), e < 0 ? x0 + 18 : x1 - 18, y - 10, 15, CYAN); }
  ctx.strokeStyle = YELLOW; ctx.lineWidth = 3; line(ctx, cx, y - 8, cx, y + 14);
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2; line(ctx, x0, y, x1, y);
  // localiser / ILS identifiers: none; show nearest airport info bottom-left
  text(ctx, d.inst.nearestIdent, 14, 470, 15, MAGENTA, 'left');
  text(ctx, d.inst.distNearestNm.toFixed(1) + 'NM', 14, 490, 14, WHITE, 'left');
}

function fmaCell(ctx: Ctx2D, x: number, y: number, s: string, col: string, box = false) {
  if (!s) return;
  text(ctx, s, x, y, 17, col);
  if (box) { ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5; const w = s.length * 10.5 + 10; ctx.strokeRect(x - w / 2, y - 11, w, 22); }
}
function drawFMA(ctx: Ctx2D, d: CockpitData) {
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 512, 66);
  ctx.strokeStyle = AB.GREY; ctx.lineWidth = 2;
  for (const x of [104, 206, 308, 410]) line(ctx, x, 4, x, 62);
  line(ctx, 0, 66, 512, 66);
  const s = d.s, inst = d.inst, thr = cl(fin(s.throttle), 0, 1);
  const phase = a320Phase(d);
  // column 1: thrust
  if (thr > 0.97) fmaCell(ctx, 52, 16, 'MAN', WHITE, false), fmaCell(ctx, 52, 38, 'TOGA', WHITE, true);
  else if (thr > 0.86) fmaCell(ctx, 52, 16, 'MAN', WHITE), fmaCell(ctx, 52, 38, 'MCT', WHITE, true);
  else if (!s.onGround && thr < 0.05) fmaCell(ctx, 52, 16, 'THR IDLE', GREEN);
  else if (!s.onGround) fmaCell(ctx, 52, 16, 'SPEED', GREEN);
  // columns 2/3: vertical + lateral
  if (phase === 'TAKE OFF') { fmaCell(ctx, 155, 16, 'SRS', GREEN); fmaCell(ctx, 257, 16, 'RWY', GREEN); }
  else if (inst.apOn) {
    const err = inst.apAlt - inst.altFt;
    if (Math.abs(err) < 60) fmaCell(ctx, 155, 16, 'ALT', GREEN);
    else if (Math.abs(err) < 600) fmaCell(ctx, 155, 16, 'ALT*', GREEN);
    else fmaCell(ctx, 155, 16, 'V/S ' + (inst.vsiFpm >= 0 ? '+' : '-') + Math.round(Math.abs(inst.vsiFpm) / 100) * 100, GREEN);
    fmaCell(ctx, 155, 40, 'ALT', CYAN);
    fmaCell(ctx, 257, 16, 'HDG', GREEN);
  } else if (!s.onGround) {
    fmaCell(ctx, 155, 16, phase === 'CLB' ? 'OP CLB' : phase === 'DES' ? 'OP DES' : 'ALT', GREEN);
    fmaCell(ctx, 257, 16, 'HDG', GREEN);
  }
  // column 4: approach capability
  if (phase === 'APPR') fmaCell(ctx, 359, 16, 'CAT 1', WHITE);
  // column 5: engagement status
  fmaCell(ctx, 461, 14, inst.apOn ? 'AP1' : '', WHITE);
  fmaCell(ctx, 461, 34, '1 FD 2', WHITE);
  fmaCell(ctx, 461, 54, thr < 0.86 && !s.onGround ? 'A/THR' : '', CYAN);
}

// ---------------------------------------------------------------- ND (ARC mode)
const ND_RANGES = [10, 20, 40, 80, 160, 320];
/** Airbus ND, ARC mode: heading-up compass arc, moving map, GS/TAS/wind, TO-waypoint data. */
export function drawA320ND(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  const inst = d.inst;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  const k = w / 512;
  const alt = cl(inst.altFt, 0, 60000);
  const range = ND_RANGES[alt > 25000 ? 4 : alt > 12000 ? 3 : alt > 5000 ? 2 : inst.gsKt > 60 ? 1 : 0];
  // the map helper places the own ship at 0.78 of the height and the full range at 0.92 of that distance
  const mapH = h, ownY = 0.78;
  const ox = w / 2, oy = mapH * ownY, R = oy * 0.92;
  drawMovingMap(ctx, 0, 0, w, mapH, d, { palette: 'color', rangeNm: range, ownY, background: true, labels: true, scale: k });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.save();
  ctx.translate(ox, oy);
  // active leg to the nearest airport (green)
  const brgRel = wrap180(inst.brgNearest - inst.hdgTrue) * Math.PI / 180;
  const distPx = cl(inst.distNearestNm / range, 0, 1.4) * R;
  ctx.strokeStyle = GREEN; ctx.lineWidth = 2.5 * k;
  if (Number.isFinite(brgRel)) line(ctx, 0, 0, Math.sin(brgRel) * distPx, -Math.cos(brgRel) * distPx);
  // compass arc
  const hdg = wrap360(inst.hdgMag);
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2 * k;
  ctx.beginPath(); ctx.arc(0, 0, R, -Math.PI / 2 - 0.9, -Math.PI / 2 + 0.9); ctx.stroke();
  forTape(hdg, 5, 50, (v, off) => {
    const a = off * Math.PI / 180;
    const major = Math.abs(v % 10) < 1e-6;
    const L = (major ? 14 : 8) * k;
    const sx = Math.sin(a), sy = -Math.cos(a);
    line(ctx, sx * R, sy * R, sx * (R + L), sy * (R + L));
    if (major && Math.abs(off) < 48) {
      const hv = Math.round(wrap360(v) / 10) % 36;
      text(ctx, String(hv), sx * (R + 26 * k), sy * (R + 26 * k), (Math.abs(v % 30) < 1e-6 ? 19 : 15) * k, WHITE);
    }
  });
  // lubber line (yellow) + track diamond (green) + selected heading (cyan)
  ctx.strokeStyle = YELLOW; ctx.lineWidth = 3 * k; line(ctx, 0, -R - 2 * k, 0, -R + 16 * k);
  const trk = wrap180(inst.trackTrue - inst.hdgTrue) * Math.PI / 180;
  ctx.strokeStyle = GREEN; ctx.lineWidth = 2 * k;
  ctx.save(); ctx.rotate(trk); ctx.beginPath(); ctx.moveTo(0, -R + 2 * k); ctx.lineTo(6 * k, -R + 10 * k); ctx.lineTo(0, -R + 18 * k); ctx.lineTo(-6 * k, -R + 10 * k); ctx.closePath(); ctx.stroke(); ctx.restore();
  if (inst.apOn) {
    const e = wrap180(inst.apHdg - hdg) * Math.PI / 180;
    if (Math.abs(e) < 0.85) { ctx.save(); ctx.rotate(e); ctx.fillStyle = CYAN; ctx.beginPath(); ctx.moveTo(0, -R); ctx.lineTo(-7 * k, -R - 12 * k); ctx.lineTo(7 * k, -R - 12 * k); ctx.closePath(); ctx.fill(); ctx.restore(); }
  }
  // own-ship (yellow)
  ctx.strokeStyle = YELLOW; ctx.lineWidth = 3.5 * k;
  line(ctx, 0, -14 * k, 0, 26 * k); line(ctx, -18 * k, 0, 18 * k, 0); line(ctx, -7 * k, 20 * k, 7 * k, 20 * k);
  ctx.restore();
  // header data
  const tl = 16 * k;
  text(ctx, 'GS', 8 * k, 18 * k, tl * 0.9, WHITE, 'left');
  text(ctx, String(Math.round(inst.gsKt)), 36 * k, 18 * k, tl * 1.1, GREEN, 'left');
  text(ctx, 'TAS', 86 * k, 18 * k, tl * 0.9, WHITE, 'left');
  text(ctx, String(Math.round(inst.tasKt)), 124 * k, 18 * k, tl * 1.1, GREEN, 'left');
  if (inst.windKt >= 2) {
    text(ctx, pad(Math.round(inst.windDirFrom - DECLINATION_DEG < 0 ? inst.windDirFrom - DECLINATION_DEG + 360 : inst.windDirFrom - DECLINATION_DEG), 3) + '/' + Math.round(inst.windKt), 8 * k, 42 * k, tl * 1.05, GREEN, 'left');
    ctx.save(); ctx.translate(24 * k, 72 * k); ctx.rotate(((inst.windDirFrom + 180 - inst.hdgTrue) * Math.PI) / 180);
    ctx.strokeStyle = GREEN; ctx.lineWidth = 2.5 * k; line(ctx, 0, 14 * k, 0, -14 * k); line(ctx, -5 * k, -7 * k, 0, -14 * k); line(ctx, 5 * k, -7 * k, 0, -14 * k);
    ctx.restore();
  } else text(ctx, '---/---', 8 * k, 42 * k, tl, GREEN, 'left');
  text(ctx, inst.nearestIdent, w - 112 * k, 18 * k, tl * 1.1, WHITE, 'left');
  text(ctx, fmtHeading(inst.brgNearest - DECLINATION_DEG) + '°', w - 8 * k, 18 * k, tl * 1.1, GREEN, 'right');
  text(ctx, inst.distNearestNm.toFixed(1), w - 40 * k, 42 * k, tl * 1.1, GREEN, 'right');
  text(ctx, 'NM', w - 8 * k, 42 * k, tl * 0.85, CYAN, 'right');
  const eta = inst.gsKt > 30 ? inst.timeOfDay + inst.distNearestNm / inst.gsKt : inst.timeOfDay;
  text(ctx, fmtClockHM(eta), w - 8 * k, 66 * k, tl * 1.05, GREEN, 'right');
  // bottom: range / mode
  text(ctx, 'ARC', 8 * k, h - 14 * k, tl * 0.9, GREEN, 'left');
  text(ctx, String(range), w - 8 * k, h - 14 * k, tl * 0.9, CYAN, 'right');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

export function fmtClockHM(hours: number): string {
  const t = ((fin(hours) % 24) + 24) % 24;
  const hh = Math.floor(t), mm = Math.floor((t - hh) * 60);
  return pad(hh, 2) + ':' + pad(mm, 2);
}

export { MS2KT };
