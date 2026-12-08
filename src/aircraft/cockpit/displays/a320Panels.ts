// Airbus A320 small displays and lamp strips: MCDU pages (F-PLN / PROG), FCU windows (SPD / HDG / ALT / V/S),
// EFIS baro windows, ISIS standby, clock, landing-gear indicator, autobrake and FCU push-button lamps,
// master warning/caution, radio management panel and ATC transponder LCDs.
import type { Ctx2D } from '../ctx';
import type { CockpitData } from '../data';
import { cl, line, roundRect, seg7, text } from '../draw';
import { fin, fmtHeading, forTape, pad, roundTo, wrap360, DECLINATION_DEG } from '../instruments';
import { a320Phase, AB, fmtClockHM } from './a320';

const { WHITE, GREEN, CYAN, AMBER, MAGENTA, YELLOW, RED } = AB;
/** FCU / RMP LCD segment colours (A320 FCU: amber-yellow segments on a dark window). */
const LCD_ON = '#ffb43c', LCD_OFF = 'rgba(255,180,60,0.07)', LCD_BG = '#0d0a06';

// ---------------------------------------------------------------- MCDU
const MCDU_COLS = 24, MCDU_ROWS = 14;
type Cell = [string, string, boolean?]; // text, colour, small font
function mcduLine(ctx: Ctx2D, w: number, h: number, row: number, cells: [number, Cell][]) {
  const cw = w / MCDU_COLS, rh = h / MCDU_ROWS;
  for (const [col, [s, c, small]] of cells) {
    const fs = rh * (small ? 0.72 : 0.92);
    text(ctx, s, col * cw + 2, row * rh + rh * 0.55, fs, c, 'left');
  }
}
function mcduRight(ctx: Ctx2D, w: number, h: number, row: number, s: string, c: string, small = false) {
  const rh = h / MCDU_ROWS;
  text(ctx, s, w - 2, row * rh + rh * 0.55, rh * (small ? 0.72 : 0.92), c, 'right');
}
function mcduCentre(ctx: Ctx2D, w: number, h: number, row: number, s: string, c: string, small = false) {
  const rh = h / MCDU_ROWS;
  text(ctx, s, w / 2, row * rh + rh * 0.55, rh * (small ? 0.72 : 0.92), c, 'center');
}

/** MCDU 1: flight plan page (present position → nearest airport). */
export function drawMcduFpln(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  const inst = d.inst;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  const alt = cl(inst.altFt, -1000, 60000), spd = Math.round(cl(inst.iasKt, 0, 999));
  const altS = alt > 10000 ? 'FL' + pad(Math.round(alt / 100), 3) : String(Math.round(roundTo(alt, 10)));
  mcduLine(ctx, w, h, 0, [[1, ['FROM', WHITE, true]]]);
  mcduRight(ctx, w, h, 0, 'SWR8  ', WHITE, true);
  mcduLine(ctx, w, h, 1, [[0, ['PPOS', GREEN]], [9, [fmtClockHM(inst.timeOfDay).replace(':', ''), GREEN]]]);
  mcduRight(ctx, w, h, 1, pad(spd, 3) + '/' + altS, GREEN);
  const brg = fmtHeading(inst.brgNearest - DECLINATION_DEG);
  mcduLine(ctx, w, h, 2, [[1, ['C' + brg + '°', WHITE, true]]]);
  mcduRight(ctx, w, h, 2, inst.distNearestNm.toFixed(0) + 'NM  ', WHITE, true);
  const eta = inst.gsKt > 30 ? inst.timeOfDay + inst.distNearestNm / inst.gsKt : inst.timeOfDay;
  mcduLine(ctx, w, h, 3, [[0, [inst.nearestIdent, GREEN]], [9, [fmtClockHM(eta).replace(':', ''), GREEN]]]);
  mcduRight(ctx, w, h, 3, '---/ 1416', GREEN);
  mcduCentre(ctx, w, h, 5, '------END OF F-PLN------', WHITE);
  mcduCentre(ctx, w, h, 7, '-----NO ALTN F-PLN------', WHITE);
  mcduLine(ctx, w, h, 11, [[0, ['DEST', WHITE, true]], [8, ['TIME', WHITE, true]], [14, ['DIST', WHITE, true]], [19, ['EFOB', WHITE, true]]]);
  const efob = cl(fin(d.s.fuel) - (inst.gsKt > 30 ? (inst.distNearestNm / inst.gsKt) * cl(fin(d.s.fuelFlow), 0, 10) * 3600 : 0), 0, 99999) / 1000;
  mcduLine(ctx, w, h, 12, [[0, [inst.nearestIdent, WHITE]], [8, [fmtClockHM(eta).replace(':', ''), WHITE]], [14, [Math.round(inst.distNearestNm).toString(), WHITE]], [19, [efob.toFixed(1), WHITE]]]);
  // scratchpad
  if (inst.lowFuel) mcduLine(ctx, w, h, 13, [[0, ['CHECK DEST DATA', AMBER]]]);
}

/** MCDU 2: progress page (flight phase, cruise levels, bearing/distance, navigation accuracy). */
export function drawMcduProg(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  const inst = d.inst;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  const phase = a320Phase(d);
  mcduLine(ctx, w, h, 0, [[2, [phase === 'PREFLIGHT' ? 'PREFLIGHT' : phase, GREEN]]]);
  mcduRight(ctx, w, h, 0, 'SWR8 ', WHITE);
  mcduLine(ctx, w, h, 1, [[1, ['CRZ', WHITE, true]], [10, ['OPT', WHITE, true]], [17, ['REC MAX', WHITE, true]]]);
  mcduLine(ctx, w, h, 2, [[0, ['FL350', CYAN]], [9, ['FL370', GREEN]], [17, ['FL390', MAGENTA]]]);
  mcduLine(ctx, w, h, 3, [[0, ['<REPORT', WHITE]]]);
  mcduLine(ctx, w, h, 4, [[1, ['POSITION UPDATE AT', WHITE, true]]]);
  mcduLine(ctx, w, h, 5, [[0, ['*[    ]', CYAN]]]);
  mcduLine(ctx, w, h, 6, [[1, ['BRG / DIST', WHITE, true]]]);
  mcduRight(ctx, w, h, 6, 'TO ', WHITE, true);
  mcduLine(ctx, w, h, 7, [[1, [fmtHeading(inst.brgNearest - DECLINATION_DEG) + '°/' + inst.distNearestNm.toFixed(1), GREEN]]]);
  mcduRight(ctx, w, h, 7, inst.nearestIdent, GREEN);
  mcduLine(ctx, w, h, 8, [[1, ['PREDICTIVE', WHITE, true]]]);
  mcduLine(ctx, w, h, 9, [[0, ['<GPS', WHITE]]]);
  mcduRight(ctx, w, h, 9, 'GPS PRIMARY', GREEN);
  mcduLine(ctx, w, h, 10, [[0, ['REQUIRED', WHITE, true]], [9, ['ACCUR', WHITE, true]], [16, ['ESTIMATED', WHITE, true]]]);
  mcduLine(ctx, w, h, 11, [[0, ['1.0NM', CYAN]], [9, ['HIGH', GREEN]], [16, ['0.04NM', GREEN]]]);
  void wrap360;
}

// ---------------------------------------------------------------- FCU windows
function lcd(ctx: Ctx2D, w: number, h: number) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = LCD_BG; ctx.fillRect(0, 0, w, h);
}
function lcdLabel(ctx: Ctx2D, s: string, x: number, y: number, size: number, align: CanvasTextAlign = 'left') { text(ctx, s, x, y, size, LCD_ON, align, 'cond'); }
/** Managed-mode dot. */
function dot(ctx: Ctx2D, x: number, y: number, r: number) { ctx.fillStyle = LCD_ON; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }

/** FCU SPD/MACH window: managed (dashes + dot) unless the autopilot is engaged (selected speed). */
export function drawFcuSpd(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  lcd(ctx, w, h);
  lcdLabel(ctx, 'SPD', w * 0.12, h * 0.2, h * 0.24); lcdLabel(ctx, 'MACH', w * 0.55, h * 0.2, h * 0.24);
  const dh = h * 0.5, y = h * 0.38;
  if (d.inst.apOn) seg7(ctx, pad(Math.round(cl(d.inst.iasKt, 0, 399)), 3), w * 0.18, y, dh, LCD_ON, LCD_OFF);
  else { seg7(ctx, '---', w * 0.18, y, dh, LCD_ON, LCD_OFF); dot(ctx, w * 0.82, y + dh * 0.5, h * 0.08); }
}
export function drawFcuHdg(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  lcd(ctx, w, h);
  lcdLabel(ctx, 'HDG', w * 0.1, h * 0.2, h * 0.24); lcdLabel(ctx, 'TRK', w * 0.42, h * 0.2, h * 0.24); lcdLabel(ctx, 'LAT', w * 0.75, h * 0.2, h * 0.24);
  const dh = h * 0.5, y = h * 0.38;
  if (d.inst.apOn) seg7(ctx, fmtHeading(d.inst.apHdg), w * 0.18, y, dh, LCD_ON, LCD_OFF);
  else { seg7(ctx, '---', w * 0.18, y, dh, LCD_ON, LCD_OFF); dot(ctx, w * 0.82, y + dh * 0.5, h * 0.08); }
}
export function drawFcuAlt(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  lcd(ctx, w, h);
  lcdLabel(ctx, 'ALT', w * 0.12, h * 0.2, h * 0.24); lcdLabel(ctx, 'LVL/CH', w * 0.6, h * 0.2, h * 0.24);
  const alt = d.inst.apOn ? d.inst.apAlt : roundTo(cl(d.inst.altFt, 0, 49000), 100);
  seg7(ctx, pad(Math.round(cl(alt, 0, 49900)), 5), w * 0.08, h * 0.38, h * 0.5, LCD_ON, LCD_OFF);
  if (!d.inst.apOn) dot(ctx, w * 0.9, h * 0.63, h * 0.08);
}
export function drawFcuVs(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  lcd(ctx, w, h);
  lcdLabel(ctx, 'V/S', w * 0.12, h * 0.2, h * 0.24); lcdLabel(ctx, 'FPA', w * 0.6, h * 0.2, h * 0.24);
  const dh = h * 0.5, y = h * 0.38;
  if (d.inst.apOn && Math.abs(d.inst.apAlt - d.inst.altFt) > 250) {
    const v = Math.round(cl(d.inst.vsiFpm, -6000, 6000) / 100);
    seg7(ctx, (v < 0 ? '-' : ' ') + pad(Math.abs(v), 2) + 'oo', w * 0.06, y, dh, LCD_ON, LCD_OFF);
  } else seg7(ctx, '-----', w * 0.06, y, dh, LCD_ON, LCD_OFF);
}
/** EFIS control panel QNH window (shared by both sides). */
export function drawEfisBaro(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  lcd(ctx, w, h);
  lcdLabel(ctx, 'QNH', w * 0.06, h * 0.22, h * 0.26);
  seg7(ctx, pad(Math.round(cl(d.inst.qnhHpa, 900, 1100)), 4), w * 0.3, h * 0.24, h * 0.55, LCD_ON, LCD_OFF);
}

// ---------------------------------------------------------------- ISIS
/** Integrated standby instrument: attitude, speed and altitude tapes, baro. */
export function drawIsis(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  const inst = d.inst;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  ctx.scale(w / 256, h / 256);
  const cx = 128, cy = 128, ppd = 3.4;
  const pitch = cl(inst.att.pitch * 180 / Math.PI, -90, 90), rr = cl(fin(inst.att.roll), -Math.PI, Math.PI);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, 256, 256); ctx.clip();
  ctx.translate(cx, cy); ctx.rotate(-rr);
  const hy = pitch * ppd;
  ctx.fillStyle = '#2a7ad8'; ctx.fillRect(-300, hy - 600, 600, 600);
  ctx.fillStyle = '#7a4a20'; ctx.fillRect(-300, hy, 600, 600);
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2; line(ctx, -300, hy, 300, hy);
  forTape(pitch, 5, 21, (v, off) => {
    if (Math.abs(v) < 1e-6) return;
    const y = -off * ppd, maj = Math.abs(v % 10) < 1e-6;
    ctx.lineWidth = 1.5; line(ctx, maj ? -22 : -10, y, maj ? 22 : 10, y);
    if (maj) text(ctx, String(Math.abs(v)), 34, y, 12, WHITE);
  });
  ctx.restore();
  ctx.strokeStyle = YELLOW; ctx.lineWidth = 3;
  line(ctx, cx - 50, cy, cx - 22, cy); line(ctx, cx + 22, cy, cx + 50, cy);
  ctx.fillStyle = YELLOW; ctx.fillRect(cx - 3, cy - 3, 6, 6);
  ctx.beginPath(); ctx.moveTo(cx, 30); ctx.lineTo(cx - 6, 40); ctx.lineTo(cx + 6, 40); ctx.closePath(); ctx.fill();
  // speed tape (left) and altitude tape (right)
  ctx.fillStyle = 'rgba(40,44,52,0.9)'; ctx.fillRect(0, 20, 52, 216); ctx.fillRect(196, 20, 60, 216);
  ctx.save(); ctx.beginPath(); ctx.rect(0, 20, 256, 216); ctx.clip();
  const ias = cl(inst.iasKt, 0, 999), alt = cl(inst.altFt, -2000, 60000);
  forTape(ias, 10, 34, (v, off) => { if (v < 30) return; const y = cy - off * 3; ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5; line(ctx, 44, y, 52, y); if (Math.abs(v % 20) < 1e-6) text(ctx, String(v), 40, y, 13, WHITE, 'right'); });
  forTape(alt, 100, 560, (v, off) => { const y = cy - off * 0.19; ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5; line(ctx, 196, y, 203, y); if (Math.abs(v % 500) < 1e-6) text(ctx, String(v), 252, y, 12, WHITE, 'right'); });
  ctx.restore();
  ctx.fillStyle = '#000'; ctx.strokeStyle = YELLOW; ctx.lineWidth = 2;
  ctx.fillRect(2, cy - 12, 48, 24); ctx.strokeRect(2, cy - 12, 48, 24);
  text(ctx, String(Math.round(ias)), 46, cy, 17, WHITE, 'right');
  ctx.fillRect(194, cy - 12, 60, 24); ctx.strokeRect(194, cy - 12, 60, 24);
  text(ctx, String(Math.round(roundTo(alt, 20))), 252, cy, 15, GREEN, 'right');
  text(ctx, Math.round(inst.qnhHpa) + ' HPA', 128, 246, 13, CYAN);
  text(ctx, inst.mach > 0.4 ? 'M .' + pad(Math.round(cl(inst.mach, 0, 0.99) * 100), 2) : '', 26, 246, 12, WHITE);
}

// ---------------------------------------------------------------- clock
/** Cockpit clock: CHR (elapsed flight time), UTC hh:mm:ss, ET. */
export function drawClock(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#060806'; ctx.fillRect(0, 0, w, h);
  const on = '#6cff6c', off = 'rgba(100,255,100,0.06)';
  const ft = Math.max(0, fin(d.inst.flightTime));
  const chr = pad(Math.floor(ft / 60) % 100, 2) + ':' + pad(Math.floor(ft % 60), 2);
  text(ctx, 'CHR', w * 0.08, h * 0.14, h * 0.1, '#b8b8b8', 'left', 'cond');
  seg7(ctx, chr, w * 0.22, h * 0.06, h * 0.2, on, off);
  text(ctx, 'UTC', w * 0.08, h * 0.45, h * 0.1, '#b8b8b8', 'left', 'cond');
  seg7(ctx, d.inst.clock.slice(0, 5), w * 0.16, h * 0.34, h * 0.3, on, off);
  text(ctx, 'ET', w * 0.08, h * 0.83, h * 0.1, '#b8b8b8', 'left', 'cond');
  const et = d.s.onGround ? 0 : ft / 3600;
  seg7(ctx, pad(Math.floor(et), 2) + ':' + pad(Math.floor((et % 1) * 60), 2), w * 0.22, h * 0.74, h * 0.2, on, off);
}

// ---------------------------------------------------------------- lamps (rendered with the LAMP material: brightness = emission)
function lampCell(ctx: Ctx2D, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = '#121212'; ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
}
function legend(ctx: Ctx2D, s: string, x: number, y: number, size: number, on: boolean, col: string) {
  text(ctx, s, x, y, size, on ? col : '#2a2a2a', 'center', 'cond');
}
/** Landing-gear indicator: three windows (L / NOSE / R) with red UNLK and green down-lock triangles. */
export function drawLdgGear(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#080808'; ctx.fillRect(0, 0, w, h);
  const gl = d.inst.gearLights;
  const order = [gl[1], gl[0], gl[2]];
  const cw = w / 3;
  order.forEach((st, i) => {
    const x = i * cw;
    lampCell(ctx, x + 3, 3, cw - 6, h - 6);
    legend(ctx, 'UNLK', x + cw / 2, h * 0.3, h * 0.2, st === 'transit', RED);
    ctx.fillStyle = st === 'down' ? GREEN : '#1c1c1c';
    const tw = cw * 0.22, ty = h * 0.55;
    for (const sg of [-1, 1]) {
      const cx = x + cw / 2 + sg * tw * 0.75;
      ctx.beginPath(); ctx.moveTo(cx - tw / 2, ty); ctx.lineTo(cx + tw / 2, ty); ctx.lineTo(cx, ty + h * 0.3); ctx.closePath(); ctx.fill();
    }
  });
}
/** Autobrake push-buttons LO / MED / MAX (DECEL green, ON blue). */
export function drawAutobrake(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#080808'; ctx.fillRect(0, 0, w, h);
  const s = d.s;
  // armed MAX on the ground for take-off, MED airborne with the gear down; DECEL when braking on the ground
  const sel = s.onGround ? 2 : fin(s.gear) > 0.5 ? 1 : -1;
  const decel = s.onGround && cl(fin(s.controls?.brake), 0, 1) > 0.3 && d.inst.gsKt > 10;
  const cw = w / 3;
  for (let i = 0; i < 3; i++) {
    const x = i * cw;
    lampCell(ctx, x + 3, 3, cw - 6, h - 6);
    legend(ctx, 'DECEL', x + cw / 2, h * 0.3, h * 0.2, decel && sel === i, GREEN);
    legend(ctx, 'ON', x + cw / 2, h * 0.72, h * 0.24, sel === i, CYAN);
  }
}
/** FCU push-button lamps: LOC, AP1, AP2, A/THR, EXPED, APPR (green bar when active). */
export function drawFcuLamps(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#101010'; ctx.fillRect(0, 0, w, h);
  const ap = d.inst.apOn;
  const on = [false, ap, false, ap || (!d.s.onGround && fin(d.s.throttle) < 0.86), false, false];
  const cw = w / on.length;
  on.forEach((o, i) => {
    ctx.fillStyle = o ? GREEN : '#1e1e1e';
    roundRect(ctx, i * cw + cw * 0.22, h * 0.35, cw * 0.56, h * 0.3, 3); ctx.fill();
  });
}
/** MASTER WARN (red) / MASTER CAUT (amber) lamp pair. */
export function drawMasterLamps(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0a0a0a'; ctx.fillRect(0, 0, w, h);
  const warn = d.inst.masterWarning && (d.time * 2) % 1 < 0.65, caut = d.inst.masterCaution && !d.inst.masterWarning;
  const cw = w / 2;
  lampCell(ctx, 2, 2, cw - 4, h - 4); lampCell(ctx, cw + 2, 2, cw - 4, h - 4);
  if (warn) { ctx.fillStyle = 'rgba(255,40,30,0.9)'; ctx.fillRect(4, 4, cw - 8, h - 8); }
  if (caut) { ctx.fillStyle = 'rgba(255,160,0,0.9)'; ctx.fillRect(cw + 4, 4, cw - 8, h - 8); }
  text(ctx, 'MASTER', cw / 2, h * 0.34, h * 0.24, warn ? '#200000' : '#3a1010', 'center', 'cond');
  text(ctx, 'WARN', cw / 2, h * 0.68, h * 0.24, warn ? '#200000' : '#3a1010', 'center', 'cond');
  text(ctx, 'MASTER', cw * 1.5, h * 0.34, h * 0.24, caut ? '#201000' : '#3a2a10', 'center', 'cond');
  text(ctx, 'CAUT', cw * 1.5, h * 0.68, h * 0.24, caut ? '#201000' : '#3a2a10', 'center', 'cond');
}
/** Radio management panel: ACTIVE / STBY frequencies (VHF1 on RMP1, VHF2 on RMP2). */
export function rmpPainter(active: string, stby: string) {
  return (ctx: Ctx2D, w: number, h: number, _d: CockpitData) => {
    lcd(ctx, w, h);
    const dh = h * 0.52;
    seg7(ctx, active, w * 0.03, h * 0.24, dh, LCD_ON, LCD_OFF);
    seg7(ctx, stby, w * 0.53, h * 0.24, dh, LCD_ON, LCD_OFF);
    ctx.fillStyle = '#2a2015'; ctx.fillRect(w * 0.495, h * 0.1, w * 0.01, h * 0.8);
  };
}
/** ATC transponder code + mode. */
export function drawAtc(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  lcd(ctx, w, h);
  seg7(ctx, d.s.onGround ? '2000' : '1000', w * 0.12, h * 0.2, h * 0.6, LCD_ON, LCD_OFF);
}
/** Engine-start / fire annunciators on the ENG panel: FAULT (amber) and FIRE (red) per engine. */
export function drawEngLamps(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0a0a0a'; ctx.fillRect(0, 0, w, h);
  const fault = !d.s.engineRunning && !d.s.onGround;
  const cw = w / 2;
  for (let i = 0; i < 2; i++) {
    lampCell(ctx, i * cw + 2, 2, cw - 4, h - 4);
    legend(ctx, 'FIRE', i * cw + cw / 2, h * 0.3, h * 0.24, false, RED);
    legend(ctx, 'FAULT', i * cw + cw / 2, h * 0.72, h * 0.24, fault, AMBER);
  }
}
export { WHITE };
