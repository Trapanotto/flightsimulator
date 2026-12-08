// Airbus A320 ECAM: Engine/Warning display (two CFM56: N1, EGT, N2, FF, FOB, slat/flap indicator, memo and
// warnings) and System display (WHEEL page with gear/brakes/spoilers on the ground and with the gear down,
// CRUISE page otherwise; permanent data line at the bottom).
import type { Ctx2D } from '../ctx';
import type { CockpitData } from '../data';
import { cl, line, text } from '../draw';
import { fin, pad, M2FT } from '../instruments';
import { A320_CONF_NAMES, a320Engine, a320Phase, AB, fmtClockHM, type A320Engine } from './a320';

const { WHITE, GREEN, CYAN, AMBER, RED, GREY } = AB;
const eng: A320Engine = { n1: 0, n2: 0, egt: 15, ffKgH: 0, running: false, oilPsi: 0, oilTemp: 15, vibN1: 0, vibN2: 0 };
/** Slat / flap surface positions (indicator steps) per configuration 0 / 1 / 1+F / 2 / 3 / FULL. */
const SLAT_STEP = [0, 1, 1, 2, 2, 3];
const FLAP_STEP = [0, 0, 1, 2, 3, 4];

/** Airbus engine dial: white arc, red sector beyond the limit, needle + digital value box. */
function engDial(ctx: Ctx2D, cx: number, cy: number, r: number, frac: number, redFrom: number, value: string, valueCol: string, ticks: number[]) {
  const a0 = (140 * Math.PI) / 180, a1 = (360 * Math.PI) / 180;
  const A = (f: number) => a0 + (a1 - a0) * cl(f, 0, 1);
  ctx.lineCap = 'butt';
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(cx, cy, r, a0, A(redFrom)); ctx.stroke();
  ctx.strokeStyle = RED; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(cx, cy, r, A(redFrom), a1); ctx.stroke();
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
  for (const t of ticks) { const a = A(t); line(ctx, cx + Math.cos(a) * (r - 7), cy + Math.sin(a) * (r - 7), cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
  const a = A(cl(frac, -0.02, 1.05));
  ctx.strokeStyle = frac >= redFrom ? RED : GREEN; ctx.lineWidth = 3.5;
  line(ctx, cx + Math.cos(a) * r * 0.15, cy + Math.sin(a) * r * 0.15, cx + Math.cos(a) * (r + 6), cy + Math.sin(a) * (r + 6));
  // digital box (bottom right of the hub)
  ctx.strokeStyle = GREY; ctx.lineWidth = 1.5; ctx.strokeRect(cx + 2, cy + 4, r * 0.98, 26);
  text(ctx, value, cx + r * 0.96, cy + 18, 21, valueCol, 'right');
}

/** Engine / warning display (upper ECAM). */
export function drawA320EWD(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  const s = d.s;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  ctx.scale(w / 512, h / 512);
  a320Engine(d, eng);
  const thr = cl(fin(s.throttle), 0, 1);
  // thrust limit (top right)
  const mode = s.onGround ? 'TOGA' : thr > 0.86 ? 'MCT' : 'CLB';
  text(ctx, mode, 380, 20, 18, CYAN, 'left');
  text(ctx, (mode === 'TOGA' ? 95.6 : mode === 'MCT' ? 93.4 : 89.2).toFixed(1) + '%', 500, 20, 18, GREEN, 'right');
  for (const [i, cx] of [[0, 122], [1, 302]] as [number, number][]) {
    const off = !eng.running;
    const col = off ? AMBER : GREEN;
    // N1 (red beyond 104 %, scale 0..110)
    engDial(ctx, cx, 88, 58, eng.n1 / 110, 104 / 110, off && eng.n1 < 1 ? 'XX' : eng.n1.toFixed(1), off && eng.n1 < 1 ? AMBER : col, [20 / 110, 40 / 110, 60 / 110, 80 / 110, 100 / 110]);
    text(ctx, '5', cx - 44, 74, 13, WHITE); text(ctx, '10', cx + 38, 70, 13, WHITE);
    // EGT (red beyond 950 °C, scale 0..1100)
    engDial(ctx, cx, 196, 42, eng.egt / 1100, 950 / 1100, off && eng.egt < 40 ? 'XX' : String(Math.round(eng.egt)), eng.egt > 950 ? RED : col, [0.25, 0.5, 0.75]);
    // N2 / FF
    text(ctx, off && eng.n2 < 1 ? 'XX' : eng.n2.toFixed(1), cx + 38, 262, 22, col, 'right');
    text(ctx, String(Math.round(eng.ffKgH / 10) * 10), cx + 38, 292, 22, col, 'right');
    void i;
  }
  text(ctx, 'N1', 212, 72, 17, WHITE); text(ctx, '%', 212, 94, 15, CYAN);
  text(ctx, 'EGT', 212, 186, 17, WHITE); text(ctx, '°C', 212, 206, 15, CYAN);
  text(ctx, 'N2', 212, 252, 17, WHITE); text(ctx, '%', 212, 270, 15, CYAN);
  text(ctx, 'FF', 212, 292, 17, WHITE); text(ctx, 'KG/H', 212, 310, 13, CYAN);
  // fuel on board
  text(ctx, 'FOB :', 16, 340, 18, WHITE, 'left');
  text(ctx, String(Math.round(cl(fin(s.fuel), 0, 99999) / 10) * 10), 186, 340, 22, d.inst.lowFuel ? AMBER : GREEN, 'right');
  text(ctx, 'KG', 194, 340, 15, CYAN, 'left');
  // slat / flap indicator
  drawFlapIndicator(ctx, 396, 300, d);
  // memo / warnings
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2; line(ctx, 8, 368, 330, 368); line(ctx, 352, 368, 504, 368);
  drawMemo(ctx, d);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function drawFlapIndicator(ctx: Ctx2D, cx: number, cy: number, d: CockpitData) {
  const f = cl(fin(d.s.flaps), 0, 1);
  const pos = f * 5, i0 = Math.min(4, Math.floor(pos)), t = pos - i0;
  const slat = SLAT_STEP[i0] + (SLAT_STEP[i0 + 1] - SLAT_STEP[i0]) * t;
  const flap = FLAP_STEP[i0] + (FLAP_STEP[i0 + 1] - FLAP_STEP[i0]) * t;
  const leverConf = Math.round(cl(fin(d.s.controls?.flaps ?? f), 0, 1) * 5);
  const moving = Math.abs(leverConf / 5 - f) > 0.01;
  // wing symbol
  ctx.fillStyle = WHITE;
  ctx.beginPath(); ctx.moveTo(cx - 20, cy - 6); ctx.lineTo(cx + 22, cy - 6); ctx.lineTo(cx + 26, cy + 2); ctx.lineTo(cx - 24, cy + 2); ctx.closePath(); ctx.fill();
  text(ctx, 'S', cx - 70, cy - 20, 17, WHITE); text(ctx, 'F', cx + 74, cy - 20, 17, WHITE);
  // detent dots
  ctx.fillStyle = WHITE;
  const sp = (k: number): [number, number] => [cx - 30 - k * 22, cy + 6 + k * 9];
  const fp = (k: number): [number, number] => [cx + 32 + k * 18, cy + 6 + k * 8];
  for (let k = 1; k <= 3; k++) { const [x, y] = sp(k); ctx.fillRect(x - 2, y - 2, 4, 4); }
  for (let k = 1; k <= 4; k++) { const [x, y] = fp(k); ctx.fillRect(x - 2, y - 2, 4, 4); }
  // surfaces (green, cyan while moving)
  const col = moving ? CYAN : GREEN;
  ctx.strokeStyle = col; ctx.lineWidth = 4;
  const [sx, sy] = sp(slat), [fx, fy] = fp(flap);
  line(ctx, cx - 24, cy, sx, sy); line(ctx, cx + 26, cy, fx, fy);
  ctx.fillStyle = col;
  ctx.beginPath(); ctx.moveTo(sx - 8, sy + 2); ctx.lineTo(sx + 2, sy - 6); ctx.lineTo(sx + 4, sy + 6); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(fx + 8, fy + 2); ctx.lineTo(fx - 2, fy - 6); ctx.lineTo(fx - 4, fy + 6); ctx.closePath(); ctx.fill();
  if (f > 0.01 || leverConf > 0) text(ctx, A320_CONF_NAMES[cl(leverConf, 0, 5)], cx, cy + 48, 22, moving ? CYAN : GREEN);
}

function drawMemo(ctx: Ctx2D, d: CockpitData) {
  const s = d.s, inst = d.inst;
  const memo: [string, string][] = [];
  const phase = a320Phase(d);
  if (s.onGround && phase === 'PREFLIGHT') {
    memo.push(['T.O', WHITE]);
    memo.push(['  AUTO BRK MAX', CYAN]);
    memo.push(['  SIGNS ON', GREEN]);
    memo.push(['  SPLRS ARM', CYAN]);
    memo.push([' FLAPS T.O', fin(s.flaps) > 0.1 && fin(s.flaps) < 0.9 ? GREEN : CYAN]);
  } else if (!s.onGround && fin(d.inst.radarAltFt) < 2000 && fin(s.gear) > 0.5) {
    memo.push(['LDG', WHITE]);
    memo.push(['  GEAR DN', fin(s.gear) > 0.99 ? GREEN : CYAN]);
    memo.push(['  SIGNS ON', GREEN]);
    memo.push(['  SPLRS ARM', CYAN]);
    memo.push([' FLAPS FULL', fin(s.flaps) > 0.95 ? GREEN : CYAN]);
  } else {
    if (s.controls?.parkingBrake) memo.push(['PARK BRK', GREEN]);
    if (fin(s.speedBrake) > 0.05) memo.push(['SPEED BRK', thrHigh(d) ? AMBER : GREEN]);
    memo.push(['SEAT BELTS', GREEN]);
    if (s.controls?.landingLights) memo.push(['LDG LT', GREEN]);
    if (inst.apOn) memo.push(['AP 1', GREEN]);
  }
  memo.slice(0, 6).forEach(([t, c], i) => text(ctx, t, 16, 388 + i * 21, 17, c, 'left'));
  // right column: cautions / warnings from the instrument model
  let y = 388;
  for (const m of inst.cas) {
    if (y > 500) break;
    const red = m === 'STALL' || m === 'OVERSPEED' || m === 'OVER G';
    const map: Record<string, string> = { ENGINE: 'ENG SHUTDOWN', 'FUEL LOW': 'FUEL LO LVL', GEAR: 'L/G NOT DOWN', 'OVER G': 'OVERLOAD', 'OIL PRESS': 'ENG OIL LO PR' };
    if (m === 'AP ENGD' || m === 'PARK BRK' || m === 'SPD BRK') continue;
    text(ctx, map[m] ?? m, 360, y, 16, red ? RED : AMBER, 'left');
    y += 21;
  }
}
const thrHigh = (d: CockpitData) => fin(d.s.throttle) > 0.5;

// ---------------------------------------------------------------- system display
/** System display (lower ECAM): WHEEL page with the gear down / on ground, CRUISE page otherwise. */
export function drawA320SD(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  ctx.scale(w / 512, h / 512);
  if (d.s.onGround || fin(d.s.gear) > 0.5) drawWheelPage(ctx, d); else drawCruisePage(ctx, d);
  drawPermanentData(ctx, d);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function pageTitle(ctx: Ctx2D, t: string) {
  text(ctx, t, 16, 22, 20, WHITE, 'left');
  ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5; line(ctx, 16, 34, 16 + t.length * 12, 34);
}

function drawWheelPage(ctx: Ctx2D, d: CockpitData) {
  const s = d.s, gl = d.inst.gearLights;
  pageTitle(ctx, 'WHEEL');
  // spoilers: 5 per wing, green arrows when deployed
  const spl = cl(fin(s.speedBrake), 0, 1);
  for (const sg of [-1, 1]) for (let k = 0; k < 5; k++) {
    const x = 256 + sg * (60 + k * 30), y = 60 + k * 4;
    ctx.strokeStyle = GREEN; ctx.lineWidth = 2; line(ctx, x - 11, y, x + 11, y);
    if (spl > 0.05) { ctx.fillStyle = GREEN; ctx.beginPath(); ctx.moveTo(x, y - 18); ctx.lineTo(x - 7, y - 6); ctx.lineTo(x + 7, y - 6); ctx.closePath(); ctx.fill(); }
  }
  // gear: nose + two mains with lock triangles and gear door lines
  const gear = (cx: number, cy: number, st: string, name: string) => {
    ctx.strokeStyle = GREEN; ctx.lineWidth = 2;
    line(ctx, cx - 34, cy - 26, cx - 10, cy - 26); line(ctx, cx + 10, cy - 26, cx + 34, cy - 26);
    if (st !== 'up') {
      for (const sg of [-1, 1]) {
        ctx.fillStyle = st === 'down' ? GREEN : RED;
        ctx.beginPath(); ctx.moveTo(cx + sg * 8, cy - 18); ctx.lineTo(cx + sg * 26, cy - 18); ctx.lineTo(cx + sg * 17, cy + 2); ctx.closePath(); ctx.fill();
      }
    }
    if (st === 'transit') text(ctx, 'UNLK', cx, cy + 16, 14, RED);
    text(ctx, name, cx, cy - 40, 13, WHITE);
  };
  gear(256, 150, gl[0], 'NOSE');
  gear(120, 230, gl[1], 'LH');
  gear(392, 230, gl[2], 'RH');
  // brake temperatures (4 main wheels)
  const brk = cl(fin(s.controls?.brake), 0, 1);
  const temp = Math.round(60 + 90 * brk * cl(d.inst.gsKt / 60, 0, 1) + (s.controls?.parkingBrake ? 15 : 0));
  for (let i = 0; i < 4; i++) {
    const x = i < 2 ? 70 + i * 100 : 342 + (i - 2) * 100, y = 300;
    text(ctx, String(i + 1), x + 25, y - 24, 15, WHITE);
    text(ctx, String(Math.round(temp / 5) * 5), x + 25, y, 19, GREEN);
    text(ctx, '°C', x + 25, y + 22, 13, CYAN);
    ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x + 25, y + 52, 16, Math.PI, 0); ctx.stroke();
    text(ctx, 'REL', x + 25, y + 50, 12, GREEN);
  }
  // autobrake / steering
  text(ctx, 'AUTO BRK', 256, 395, 17, GREEN);
  text(ctx, s.onGround ? 'MAX' : 'MED', 256, 417, 17, GREEN);
  if (fin(d.inst.gsKt) > 80 && s.onGround && Math.abs(fin(s.steering)) > 0.1) text(ctx, 'N/W STEERING', 256, 360, 16, AMBER);
}

function drawCruisePage(ctx: Ctx2D, d: CockpitData) {
  const s = d.s;
  a320Engine(d, eng);
  pageTitle(ctx, 'CRUISE');
  text(ctx, 'ENG', 256, 52, 18, WHITE);
  const used = Math.round(cl(12000 - fin(s.fuel), 0, 99999) / 2 / 10) * 10;
  const row = (y: number, label: string, unit: string, l: string, r: string, col = GREEN) => {
    text(ctx, l, 170, y, 20, col, 'right'); text(ctx, r, 342, y, 20, col, 'left');
    text(ctx, label, 256, y - 8, 14, WHITE); if (unit) text(ctx, unit, 256, y + 10, 13, CYAN);
  };
  row(86, 'F.USED', 'KG', String(used), String(used));
  row(126, 'OIL', 'QT', '15.5', '15.0');
  row(166, 'VIB N1', '', eng.vibN1.toFixed(1), eng.vibN1.toFixed(1));
  row(196, 'N2', '', eng.vibN2.toFixed(1), eng.vibN2.toFixed(1));
  ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5; line(ctx, 20, 226, 492, 226);
  // air: cabin pressurisation (schedule: cabin altitude ≈ 20 % of the aircraft altitude, max 8000 ft)
  text(ctx, 'AIR', 40, 246, 18, WHITE, 'left');
  const altFt = cl(fin(s.altitude) * M2FT, -1000, 45000);
  const cabFt = cl(altFt * 0.2, 0, 8000);
  const p = (ft: number) => 14.696 * Math.pow(Math.max(0.05, 1 - 6.8756e-6 * ft), 5.2559);
  const dp = cl(p(cabFt) - p(altFt), -1, 9);
  const cabVs = Math.round(cl(fin(d.inst.vsFpm) * 0.2, -2000, 2000) / 50) * 50;
  text(ctx, 'LDG ELEV', 40, 276, 15, WHITE, 'left'); text(ctx, 'AUTO', 150, 276, 15, GREEN, 'left'); text(ctx, '1400', 230, 276, 17, GREEN, 'left'); text(ctx, 'FT', 280, 276, 13, CYAN, 'left');
  text(ctx, 'ΔP', 340, 260, 15, WHITE, 'left'); text(ctx, dp.toFixed(1), 470, 260, 19, GREEN, 'right'); text(ctx, 'PSI', 500, 260, 12, CYAN, 'right');
  text(ctx, 'CAB V/S', 340, 290, 15, WHITE, 'left'); text(ctx, (cabVs > 0 ? '+' : '') + cabVs, 470, 290, 19, GREEN, 'right');
  text(ctx, 'CAB ALT', 340, 320, 15, WHITE, 'left'); text(ctx, String(Math.round(cabFt / 50) * 50), 470, 320, 19, GREEN, 'right'); text(ctx, 'FT', 500, 320, 12, CYAN, 'right');
  // cabin temperatures (stylised fuselage)
  ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(40, 360); ctx.quadraticCurveTo(52, 336, 80, 336); ctx.lineTo(300, 336); ctx.lineTo(320, 348); ctx.lineTo(300, 384); ctx.lineTo(80, 384); ctx.quadraticCurveTo(52, 384, 40, 360); ctx.stroke();
  text(ctx, 'CKPT', 80, 350, 13, WHITE); text(ctx, 'FWD', 170, 350, 13, WHITE); text(ctx, 'AFT', 260, 350, 13, WHITE);
  text(ctx, '22', 80, 370, 17, GREEN); text(ctx, '23', 170, 370, 17, GREEN); text(ctx, '23', 260, 370, 17, GREEN);
  text(ctx, '°C', 330, 372, 13, CYAN, 'left');
}

function drawPermanentData(ctx: Ctx2D, d: CockpitData) {
  const s = d.s;
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2; line(ctx, 8, 436, 504, 436); line(ctx, 172, 436, 172, 508); line(ctx, 340, 436, 340, 508);
  const altFt = cl(fin(s.altitude) * M2FT, -1000, 60000);
  const sat = Math.max(-56.5, 15 - 1.98 * altFt / 1000);
  const tas = cl(fin(s.tas), 0, 400);
  const tat = sat + tas * tas / 2010;
  const isa = 0;
  const sg = (v: number) => (v >= 0 ? '+' : '') + Math.round(v);
  text(ctx, 'TAT', 14, 456, 15, WHITE, 'left'); text(ctx, sg(tat), 110, 456, 17, GREEN, 'right'); text(ctx, '°C', 116, 456, 13, CYAN, 'left');
  text(ctx, 'SAT', 14, 478, 15, WHITE, 'left'); text(ctx, sg(sat), 110, 478, 17, GREEN, 'right'); text(ctx, '°C', 116, 478, 13, CYAN, 'left');
  text(ctx, 'ISA', 14, 500, 15, WHITE, 'left'); text(ctx, sg(isa), 110, 500, 17, GREEN, 'right');
  const t = ((fin(d.inst.timeOfDay, 12) % 24) + 24) % 24;
  const hh = Math.floor(t), mm = Math.floor((t - hh) * 60);
  text(ctx, pad(hh, 2), 236, 472, 22, GREEN, 'right'); text(ctx, 'H', 244, 472, 14, CYAN, 'left'); text(ctx, pad(mm, 2), 286, 472, 18, GREEN, 'right');
  void fmtClockHM;
  const gw = Math.round((52000 + cl(fin(s.fuel), 0, 30000)) / 100) * 100;
  text(ctx, 'GW', 350, 464, 15, WHITE, 'left'); text(ctx, String(gw), 470, 464, 19, GREEN, 'right'); text(ctx, 'KG', 500, 464, 13, CYAN, 'right');
  text(ctx, 'C.G', 350, 492, 15, WHITE, 'left'); text(ctx, '27.4', 470, 492, 19, GREEN, 'right'); text(ctx, '%', 500, 492, 13, CYAN, 'right');
}
