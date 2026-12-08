// F/A-18C displays: monochrome DDI pages (FCS, ENG, ADI, HSI), colour MPCD moving map, IFEI LCD,
// UFC scratchpad/option windows, caution/advisory lamp panels.
import type { Ctx2D } from '../ctx';
import type { CockpitData } from '../data';
import { cl, font, line, roundRect, seg7, text } from '../draw';
import { DEG2RAD, fmtHeading, forTape, pad, RAD2DEG, wrap360 } from '../instruments';
import { drawMovingMap } from '../map';

const G = '#46ff6c', GD = '#1f7a32';

function ddiFrame(ctx: Ctx2D, w: number, h: number, labels: string[], active: number) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  ctx.scale(w / 512, h / 512);
  // OSB legends: 5 per side, clockwise from top-left
  const pos: [number, number, 'left' | 'right' | 'center'][] = [];
  for (let i = 0; i < 5; i++) pos.push([96 + i * 80, 22, 'center']);
  for (let i = 0; i < 5; i++) pos.push([500, 96 + i * 80, 'right']);
  for (let i = 0; i < 5; i++) pos.push([416 - i * 80, 494, 'center']);
  for (let i = 0; i < 5; i++) pos.push([12, 416 - i * 80, 'left']);
  labels.forEach((l, i) => {
    if (!l || i >= pos.length) return;
    const [x, y, a] = pos[i];
    text(ctx, l, x, y, 19, G, a);
    if (i === active) {
      ctx.strokeStyle = G; ctx.lineWidth = 2;
      ctx.font = font(19, 'mono');
      const tw = ctx.measureText(l).width;
      const x0 = a === 'center' ? x - tw / 2 : a === 'right' ? x - tw : x;
      ctx.strokeRect(x0 - 4, y - 13, tw + 8, 26);
    }
  });
}

/** FCS page: control surface positions (degrees) in the classic boxed layout. */
export function drawDDI_FCS(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ddiFrame(ctx, w, h, ['', 'G-LIM', '', 'BIT', '', '', '', 'RESET', '', '', 'SUPT', '', '', '', '', 'CAS', '', '', '', 'FCS'], 19);
  const s = d.s;
  const deg = (r: number) => String(Math.round(r * RAD2DEG));
  ctx.strokeStyle = G; ctx.lineWidth = 2;
  text(ctx, 'FCS', 256, 64, 24, G);
  const cell = (x: number, y: number, label: string, l: string, r: string) => {
    text(ctx, label, x, y - 30, 18, G);
    ctx.strokeRect(x - 70, y - 16, 64, 32); ctx.strokeRect(x + 6, y - 16, 64, 32);
    text(ctx, l, x - 38, y, 22, G); text(ctx, r, x + 38, y, 22, G);
  };
  const lef = cl(s.aoa * RAD2DEG * 1.0, 0, 34);
  cell(256, 140, 'LEF', String(Math.round(lef)), String(Math.round(lef)));
  const tef = Math.round(s.flaps * 45);
  cell(256, 220, 'TEF', String(tef), String(tef));
  cell(256, 300, 'AIL', deg(s.aileronLeft), deg(s.aileronRight));
  cell(256, 380, 'RUD', deg(s.rudder), deg(s.rudder));
  const stab = -s.elevator * RAD2DEG;
  const diff = (s.aileronRight - s.aileronLeft) * RAD2DEG * 0.4;
  cell(256, 456, 'STAB', String(Math.round(stab - diff)), String(Math.round(stab + diff)));
  // channel status grid (4 channels × surfaces) – all healthy
  for (let r = 0; r < 4; r++) {
    text(ctx, ['PITCH', 'ROLL', 'YAW', 'AOA'][r], 70, 150 + r * 50, 17, G);
    for (let c = 0; c < 4; c++) { ctx.strokeStyle = GD; ctx.strokeRect(372 + c * 24, 138 + r * 50, 20, 24); }
  }
  text(ctx, 'G ' + d.inst.gLoad.toFixed(1), 70, 380, 20, G);
  text(ctx, 'MAX ' + d.inst.gMax.toFixed(1), 70, 410, 18, G);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** ENG page: both engines. */
export function drawDDI_ENG(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ddiFrame(ctx, w, h, ['', '', 'FUEL', '', '', 'BIT', '', '', '', '', 'SUPT', '', '', '', '', 'ENG', '', '', '', ''], 15);
  const e = d.inst.eng;
  text(ctx, 'ENG', 256, 64, 24, G);
  text(ctx, 'LEFT', 180, 110, 20, G); text(ctx, 'RIGHT', 340, 110, 20, G);
  const rows: [string, string][] = [
    ['N2 RPM %', e.rpmPct.toFixed(0)],
    ['EGT °C', String(Math.round(e.egtC))],
    ['FF PPH', String(Math.round(e.ffPph / 10) * 10)],
    ['NOZ POS %', String(Math.round(e.nozPct))],
    ['OIL PSI', String(Math.round(e.oilPsi))],
    ['THRUST %', String(Math.round(d.s.thrust / 1580))],
    ['VIB', '0.4'],
    ['FUEL TEMP', '24'],
  ];
  rows.forEach(([l, v], i) => {
    const y = 150 + i * 40;
    text(ctx, l, 20, y, 18, G, 'left');
    text(ctx, v, 200, y, 22, G, 'right');
    text(ctx, v, 370, y, 22, G, 'right');
  });
  text(ctx, 'FUEL ' + Math.round(e.fuelTotalKg * 2.20462), 256, 470, 22, G);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** ADI page: stroke horizon/pitch ladder, heading scale, speed/alt boxes. */
export function drawDDI_ADI(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ddiFrame(ctx, w, h, ['', '', '', '', '', 'STBY', '', '', '', '', 'SUPT', '', '', '', '', '', '', '', '', 'ADI'], 19);
  const inst = d.inst;
  const cx = 256, cy = 256, ppd = 5.5;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, 190, 0, Math.PI * 2); ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-inst.att.roll);
  const pitch = inst.att.pitch * RAD2DEG;
  ctx.strokeStyle = G; ctx.lineWidth = 3;
  const hy = pitch * ppd;
  line(ctx, -300, hy, 300, hy);
  // ground hatching
  ctx.lineWidth = 1.5; ctx.strokeStyle = GD;
  for (let x = -300; x < 300; x += 26) line(ctx, x, hy + 4, x - 40, hy + 60);
  ctx.strokeStyle = G; ctx.lineWidth = 2;
  forTape(pitch, 5, 35, (v, off) => {
    if (v === 0) return;
    const y = -off * ppd, half = Math.abs(v % 10) < 1e-6 ? 60 : 30;
    ctx.setLineDash(v < 0 ? [10, 8] : []);
    line(ctx, -half, y, -18, y); line(ctx, 18, y, half, y);
    ctx.setLineDash([]);
    if (Math.abs(v % 10) < 1e-6) text(ctx, String(Math.abs(v)), half + 20, y, 18, G);
  });
  ctx.restore();
  ctx.strokeStyle = G; ctx.lineWidth = 3;
  line(ctx, cx - 70, cy, cx - 26, cy); line(ctx, cx + 26, cy, cx + 70, cy);
  ctx.beginPath(); ctx.arc(cx, cy, 6, 0, Math.PI * 2); ctx.stroke();
  // bank pointer
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(-inst.att.roll);
  ctx.beginPath(); ctx.moveTo(0, -190); ctx.lineTo(-10, -172); ctx.lineTo(10, -172); ctx.closePath(); ctx.stroke(); ctx.restore();
  // turn needle + ball
  const tr = cl(inst.turnRateDps / 3, -1.5, 1.5) * 40;
  ctx.fillStyle = G; ctx.fillRect(cx + tr - 4, 460 - 18, 8, 14);
  ctx.strokeRect(cx - 40, 470, 80, 16);
  ctx.beginPath(); ctx.arc(cx + cl(inst.ball.x / 0.28, -1, 1) * 32, 478, 7, 0, Math.PI * 2); ctx.fill();
  text(ctx, String(Math.round(inst.iasKt)), 60, 90, 22, G);
  text(ctx, String(Math.round(inst.altFt / 10) * 10), 452, 90, 22, G);
  text(ctx, fmtHeading(inst.hdgMag), 256, 60, 22, G);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** HSI page: compass rose, own-ship, nearby airports as waypoints. */
export function drawDDI_HSI(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ddiFrame(ctx, w, h, ['', 'MAP', '', 'DATA', '', 'SCL/40', '', '', '', '', 'SUPT', '', 'TCN', '', '', 'HSI', '', '', '', ''], 15);
  const inst = d.inst;
  const cx = 256, cy = 270, r = 170;
  drawMovingMap(ctx, cx - r, cy - r, 2 * r, 2 * r + 20, d, { palette: 'green', rangeNm: 40, ownY: 0.5, background: false, labels: true, scale: 1 });
  ctx.save();
  ctx.translate(cx, cy + 10);
  ctx.rotate(-inst.hdgMag * DEG2RAD);
  ctx.strokeStyle = G; ctx.lineWidth = 2;
  for (let a = 0; a < 360; a += 10) {
    const t = a * DEG2RAD, L = a % 30 === 0 ? 16 : 8;
    line(ctx, Math.sin(t) * r, -Math.cos(t) * r, Math.sin(t) * (r - L), -Math.cos(t) * (r - L));
    if (a % 30 === 0) {
      ctx.save(); ctx.translate(Math.sin(t) * (r - 30), -Math.cos(t) * (r - 30)); ctx.rotate(t);
      text(ctx, a === 0 ? 'N' : a === 90 ? 'E' : a === 180 ? 'S' : a === 270 ? 'W' : String(a / 10), 0, 0, 18, G);
      ctx.restore();
    }
  }
  ctx.restore();
  text(ctx, fmtHeading(inst.hdgMag), 256, 66, 24, G);
  ctx.strokeRect(226, 52, 60, 28);
  text(ctx, inst.nearestIdent + ' ' + inst.distNearestNm.toFixed(1), 420, 460, 18, G);
  text(ctx, 'GS ' + Math.round(inst.gsKt), 70, 460, 18, G);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** MPCD: colour moving map with HSI-style data blocks. */
export function drawMPCD(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  const sc = w / 512;
  const range = d.inst.gsKt > 300 ? 40 : 20;
  drawMovingMap(ctx, 0, 0, w, h, d, { palette: 'color', rangeNm: range, ownY: 0.62, background: true, labels: true, scale: sc });
  ctx.scale(sc, h / 512);
  text(ctx, 'MAP  ' + range, 12, 20, 18, '#ffffff', 'left');
  text(ctx, fmtHeading(d.inst.hdgMag), 256, 20, 22, '#ffffff');
  text(ctx, d.inst.clock, 500, 20, 18, '#ffffff', 'right');
  text(ctx, 'GS ' + Math.round(d.inst.gsKt) + '  TAS ' + Math.round(d.inst.tasKt), 12, 492, 18, '#ffffff', 'left');
  text(ctx, d.inst.nearestIdent + ' ' + fmtHeading(d.inst.brgNearest) + ' ' + d.inst.distNearestNm.toFixed(1), 500, 492, 18, '#ff60ff', 'right');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** IFEI: LCD engine/fuel indicator (dark segments on a pale panel in day, green backlit at night). */
export function drawIFEI(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  const e = d.inst.eng;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const night = d.night > 0.5;
  const bg = night ? '#020a04' : '#8e9a86', on = night ? '#5cff7a' : '#121612', off = night ? 'rgba(92,255,122,0.05)' : 'rgba(0,0,0,0.06)';
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  ctx.scale(w / 512, h / 320);
  const lab = (s: string, x: number, y: number) => text(ctx, s, x, y, 15, on, 'center', 'sans');
  const num = (s: string, x: number, y: number, hh = 26) => seg7(ctx, s, x, y, hh, on, off, 0.06, 'right');
  const rows: [string, string, string][] = [
    ['RPM', pad(Math.round(e.rpmPct), 3, ' '), pad(Math.round(e.rpmPct), 3, ' ')],
    ['TEMP', pad(Math.round(e.egtC), 4, ' '), pad(Math.round(e.egtC), 4, ' ')],
    ['FF', pad(Math.round(e.ffPph / 100), 3, ' '), pad(Math.round(e.ffPph / 100), 3, ' ')],
    ['OIL', pad(Math.round(e.oilPsi), 3, ' '), pad(Math.round(e.oilPsi), 3, ' ')],
  ];
  rows.forEach(([l, a, b], i) => {
    const y = 18 + i * 50;
    num(a, 112, y); num(b, 244, y);
    lab(l, 134, y + 13);
  });
  lab('X100', 134, 2 * 50 + 18 + 30);
  // nozzle position scales (L/R arcs)
  for (const [k, x] of [[0, 54], [1, 214]] as [number, number][]) {
    void k;
    ctx.strokeStyle = on; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x + 30, 300, 40, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
    const a = Math.PI * 1.05 + Math.PI * 0.9 * cl(e.nozPct / 100, 0, 1);
    ctx.lineWidth = 4; line(ctx, x + 30, 300, x + 30 + Math.cos(a) * 36, 300 + Math.sin(a) * 36);
  }
  lab('NOZ', 134, 292);
  // fuel (right half)
  const lbs = Math.round(d.inst.eng.fuelTotalKg * 2.20462 / 10) * 10;
  num(pad(lbs, 5, ' '), 470, 24, 30);
  lab('T', 490, 38);
  num(pad(lbs, 5, ' '), 470, 76, 30);
  lab('I', 490, 90);
  num(' 2000', 470, 140, 22);
  lab('BINGO', 420, 176);
  const t = d.inst.clock.replace(/:/g, '');
  num(t.slice(0, 2) + ':' + t.slice(2, 4) + ':' + t.slice(4, 6), 490, 210, 22);
  lab('ZULU', 420, 248);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** UFC: scratchpad, five option windows, two COMM channel windows. */
export function drawUFC(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#010401'; ctx.fillRect(0, 0, w, h);
  ctx.scale(w / 512, h / 160);
  const on = '#5cff7a';
  // scratchpad
  seg7(ctx, d.s.controls?.autopilot ? 'A-P' : '1-', 20, 14, 34, on, 'rgba(92,255,122,0.05)');
  seg7(ctx, pad(Math.round(d.inst.altFt), 5, ' '), 300, 14, 34, on, 'rgba(92,255,122,0.05)', 0.06, 'right');
  // option windows
  const opts = ['ALT', 'HDG', 'BALT', 'RALT', 'CPL'];
  opts.forEach((o, i) => {
    const x = 330, y = 6 + i * 30;
    text(ctx, (i === 0 && d.s.controls?.autopilot ? ':' : ' ') + o, x, y + 13, 20, on, 'left', 'mono');
  });
  // comm channels
  seg7(ctx, ' 3', 40, 100, 44, on, 'rgba(92,255,122,0.05)');
  seg7(ctx, '17', 200, 100, 44, on, 'rgba(92,255,122,0.05)');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** Caution/advisory light panel (lamp surface). */
export function drawCautionPanel(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0b0b0b'; ctx.fillRect(0, 0, w, h);
  const s = d.s, inst = d.inst;
  const items: [string, boolean, string][] = [
    ['CK SEAT', false, '#ffc000'], ['APU ACC', false, '#ffc000'], ['BATT SW', false, '#ffc000'], ['FCS HOT', false, '#ffc000'],
    ['GEN TIE', false, '#ffc000'], ['FUEL LO', inst.lowFuel, '#ffc000'], ['FCES', false, '#ffc000'], ['L GEN', !s.engineRunning, '#ffc000'],
    ['R GEN', !s.engineRunning, '#ffc000'], ['SPD BRK', s.speedBrake > 0.05, '#40ff60'], ['STBY', false, '#40ff60'], ['L BLEED', false, '#ff3020'],
    ['R BLEED', false, '#ff3020'], ['LAUNCH BAR', false, '#40ff60'], ['HOOK', false, '#ffc000'], ['NWS', s.onGround && s.groundSpeed < 30, '#40ff60'],
  ];
  const cols = 4, rows = 4, cw = w / cols, rh = h / rows;
  items.forEach(([l, on, c], i) => {
    const x = (i % cols) * cw, y = Math.floor(i / cols) * rh;
    roundRect(ctx, x + 3, y + 3, cw - 6, rh - 6, 4);
    ctx.fillStyle = on ? c : '#161616'; ctx.fill();
    text(ctx, l, x + cw / 2, y + rh / 2, rh * 0.34, on ? '#000' : '#4a4a4a', 'center', 'cond');
  });
}

/** Glareshield warning lights: FIRE L, MASTER CAUTION, GO/NO GO, FIRE R / APU FIRE (lamp surface, 4 cells). */
export function drawWarnLights(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0b0b0b'; ctx.fillRect(0, 0, w, h);
  const blink = (d.time * 2) % 1 < 0.6;
  const cells: [string, boolean, string][] = [
    ['FIRE', false, '#ff2a1a'], ['MASTER\nCAUTION', d.inst.masterCaution && blink, '#ffb400'], ['GEAR', d.inst.gearHandleLight, '#ff2a1a'], ['APU\nFIRE', false, '#ff2a1a'],
    ['L BAR', false, '#40ff60'], ['STALL', d.inst.stallWarn, '#ff2a1a'], ['R BAR', false, '#40ff60'], ['FIRE', false, '#ff2a1a'],
  ];
  const cw = w / 4, rh = h / 2;
  cells.forEach(([l, on, c], i) => {
    const x = (i % 4) * cw, y = Math.floor(i / 4) * rh;
    roundRect(ctx, x + 4, y + 4, cw - 8, rh - 8, 6);
    ctx.fillStyle = on ? c : '#191919'; ctx.fill();
    const parts = l.split('\n');
    parts.forEach((p, k) => text(ctx, p, x + cw / 2, y + rh / 2 + (k - (parts.length - 1) / 2) * rh * 0.3, rh * 0.26, on ? '#000' : '#505050', 'center', 'cond'));
  });
}

/** Gear handle lamp (red light in the handle). */
export function drawGearHandleLamp(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const on = d.inst.gearHandleLight;
  const g = ctx.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
  g.addColorStop(0, on ? '#ff6050' : '#401010');
  g.addColorStop(1, on ? '#c01008' : '#200606');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
}

/** Landing gear position lights panel (NOSE/LEFT/RIGHT green, flaps lights). */
export function drawGearPanel(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0b0b0b'; ctx.fillRect(0, 0, w, h);
  const gl = d.inst.gearLights;
  const cells: [string, boolean, string][] = [
    ['NOSE', gl[0] === 'down', '#40ff60'], ['LEFT', gl[1] === 'down', '#40ff60'], ['RIGHT', gl[2] === 'down', '#40ff60'],
    ['HALF', d.s.flaps > 0.2 && d.s.flaps < 0.8, '#40ff60'], ['FULL', d.s.flaps >= 0.8, '#40ff60'], ['FLAPS', d.s.flaps > 0.02 && d.s.ias > 128, '#ffb400'],
  ];
  const cw = w / 3, rh = h / 2;
  cells.forEach(([l, on, c], i) => {
    const x = (i % 3) * cw, y = Math.floor(i / 3) * rh;
    roundRect(ctx, x + 3, y + 3, cw - 6, rh - 6, 4);
    ctx.fillStyle = on ? c : '#181818'; ctx.fill();
    text(ctx, l, x + cw / 2, y + rh / 2, rh * 0.34, on ? '#000' : '#4a4a4a', 'center', 'cond');
  });
}

export { wrap360 };
