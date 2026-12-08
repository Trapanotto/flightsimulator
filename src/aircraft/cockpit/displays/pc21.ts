// PC-21 glass cockpit pages: PFD (ADI, speed/altitude tapes, HSI), moving map MFD, engine/systems MFD,
// UFCP scratchpad. All painters are pure functions of CockpitData drawing into a Ctx2D.
import type { Ctx2D } from '../ctx';
import type { CockpitData } from '../data';
import { arcGauge, barGauge, cl, font, line, roundRect, text } from '../draw';
import { fmtHeading, forTape, MS2KT, pad, rollingDigits, wrap360, type Rolling } from '../instruments';
import { drawMovingMap } from '../map';

const SKY_TOP = '#0f4fb4', SKY_HOR = '#3f8ae8', GND_HOR = '#8a5a26', GND_BOT = '#4a2c0c';
const WHITE = '#f2f2f2', CYAN = '#30e0ff', MAGENTA = '#ff40ff', GREEN = '#3cf060', AMBER = '#ffb000', RED = '#ff2a20', YELLOW = '#ffe000';
const TAPE_BG = 'rgba(20,24,30,0.62)';
const roll: Rolling = { sign: 1, major: 0, minor: 0, next: 0, frac: 0 };

/** Primary flight display, portrait. */
export function drawPFD(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  const inst = d.inst, info = d.info;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  const sx = w / 480, sy = h / 640;
  ctx.scale(sx, sy);
  const cx = 240, cy = 215, ppd = 7.5;
  const pitch = (inst.att.pitch * 180) / Math.PI, rollR = inst.att.roll;
  // ---- ADI
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 28, 480, 372); ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-rollR);
  const hy = pitch * ppd;
  let g = ctx.createLinearGradient(0, hy - 700, 0, hy);
  g.addColorStop(0, SKY_TOP); g.addColorStop(1, SKY_HOR);
  ctx.fillStyle = g; ctx.fillRect(-700, hy - 1400, 1400, 1400);
  g = ctx.createLinearGradient(0, hy, 0, hy + 700);
  g.addColorStop(0, GND_HOR); g.addColorStop(1, GND_BOT);
  ctx.fillStyle = g; ctx.fillRect(-700, hy, 1400, 1400);
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
  line(ctx, -700, hy, 700, hy);
  // pitch ladder
  ctx.save();
  ctx.beginPath(); ctx.rect(-110, -150, 220, 290); ctx.clip();
  forTape(pitch, 2.5, 26, (v, off) => {
    if (Math.abs(v) < 1e-6) return;
    const y = -off * ppd;
    const major = Math.abs(v % 10) < 1e-6, mid = !major && Math.abs(v % 5) < 1e-6;
    const half = major ? 50 : mid ? 26 : 12;
    ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
    line(ctx, -half, y, half, y);
    if (major) {
      text(ctx, String(Math.abs(v)), -half - 16, y, 16, WHITE);
      text(ctx, String(Math.abs(v)), half + 16, y, 16, WHITE);
    }
  });
  ctx.restore();
  // bank scale (rotates with the horizon)
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
  const R = 150;
  ctx.beginPath(); ctx.arc(0, 0, R, (-150 * Math.PI) / 180, (-30 * Math.PI) / 180); ctx.stroke();
  for (const a of [-60, -45, -30, -20, -10, 10, 20, 30, 45, 60]) {
    const t = ((a - 90) * Math.PI) / 180, L = Math.abs(a) % 30 === 0 ? 16 : 9;
    line(ctx, Math.cos(t) * R, Math.sin(t) * R, Math.cos(t) * (R + L), Math.sin(t) * (R + L));
  }
  ctx.fillStyle = WHITE;
  ctx.beginPath(); ctx.moveTo(0, -R); ctx.lineTo(-8, -R - 14); ctx.lineTo(8, -R - 14); ctx.closePath(); ctx.fill();
  ctx.restore();
  // fixed roll pointer + slip indicator
  ctx.fillStyle = YELLOW;
  ctx.beginPath(); ctx.moveTo(cx, cy - 150); ctx.lineTo(cx - 10, cy - 136); ctx.lineTo(cx + 10, cy - 136); ctx.closePath(); ctx.fill();
  const slip = cl(inst.ball.x / 0.28, -1, 1) * 18;
  ctx.fillRect(cx - 11 + slip, cy - 132, 22, 5);
  // flight path marker
  const fx = cx + (inst.fpmAz * 180 / Math.PI) * ppd, fy = cy - (inst.fpmEl * 180 / Math.PI) * ppd;
  if (d.s.groundSpeed > 15) {
    ctx.strokeStyle = GREEN; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(cl(fx, 60, 420), cl(fy, 60, 380), 8, 0, Math.PI * 2); ctx.stroke();
    line(ctx, cl(fx, 60, 420) - 20, cl(fy, 60, 380), cl(fx, 60, 420) - 8, cl(fy, 60, 380));
    line(ctx, cl(fx, 60, 420) + 8, cl(fy, 60, 380), cl(fx, 60, 420) + 20, cl(fy, 60, 380));
    line(ctx, cl(fx, 60, 420), cl(fy, 60, 380) - 8, cl(fx, 60, 420), cl(fy, 60, 380) - 16);
  }
  // aircraft symbol
  ctx.fillStyle = '#000'; ctx.strokeStyle = YELLOW; ctx.lineWidth = 3;
  for (const s of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(cx + s * 95, cy); ctx.lineTo(cx + s * 50, cy); ctx.lineTo(cx + s * 50, cy + 12); ctx.stroke();
  }
  ctx.fillStyle = YELLOW; ctx.fillRect(cx - 4, cy - 4, 8, 8);
  // ---- speed tape
  const tx = 6, tw = 84, ty = 40, th = 350, tcy = ty + th / 2, ppk = 4.2;
  ctx.fillStyle = TAPE_BG; ctx.fillRect(tx, ty, tw, th);
  ctx.save(); ctx.beginPath(); ctx.rect(tx, ty, tw, th); ctx.clip();
  const ias = inst.iasKt;
  const kt = (v: number) => v * MS2KT;
  // colour bands
  const band = (v0: number, v1: number, col: string, xo: number, wd: number) => {
    const y0 = tcy - (v1 - ias) * ppk, y1 = tcy - (v0 - ias) * ppk;
    ctx.fillStyle = col; ctx.fillRect(tx + tw - xo, cl(y0, ty - 10, ty + th + 10), wd, cl(y1, ty - 10, ty + th + 10) - cl(y0, ty - 10, ty + th + 10));
  };
  band(kt(info.vs0), kt(info.vfe), WHITE, 8, 4);
  band(kt(info.vs), kt(info.vne) * 0.82, GREEN, 4, 4);
  band(kt(info.vne) * 0.82, kt(info.vne), YELLOW, 4, 4);
  band(0, kt(info.vs0), RED, 4, 4);
  // barber pole above VNE
  for (let v = kt(info.vne); v < ias + 60; v += 6) band(v, v + 3, RED, 8, 8);
  forTape(ias, 5, 45, (v, off) => {
    if (v < 0) return;
    const y = tcy - off * ppk;
    ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
    line(ctx, tx + tw - 14, y, tx + tw - 4, y);
    if (Math.abs(v % 10) < 1e-6) text(ctx, String(v), tx + tw - 18, y, 19, WHITE, 'right');
  });
  // trend vector
  const tr = cl(inst.iasTrendKt - ias, -40, 40) * ppk;
  if (Math.abs(tr) > 4) { ctx.strokeStyle = MAGENTA; ctx.lineWidth = 3; line(ctx, tx + tw - 4, tcy, tx + tw - 4, tcy - tr); }
  ctx.restore();
  // speed box
  ctx.fillStyle = '#000'; ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(tx, tcy - 18); ctx.lineTo(tx + tw - 14, tcy - 18); ctx.lineTo(tx + tw - 2, tcy); ctx.lineTo(tx + tw - 14, tcy + 18); ctx.lineTo(tx, tcy + 18); ctx.closePath(); ctx.fill(); ctx.stroke();
  text(ctx, String(Math.round(cl(ias, 0, 999))), tx + tw - 18, tcy, 26, d.s.overspeed ? RED : WHITE, 'right');
  // V-speed reminders
  text(ctx, 'GS ' + Math.round(inst.gsKt), tx + 2, ty + th + 18, 17, MAGENTA, 'left');
  text(ctx, 'M' + inst.mach.toFixed(2).slice(1), tx + 2, ty - 12, 17, WHITE, 'left');
  // ---- altitude tape
  const ax = 390, aw = 86, ppf = 0.3;
  const alt = inst.altFt;
  ctx.fillStyle = TAPE_BG; ctx.fillRect(ax, ty, aw, th);
  ctx.save(); ctx.beginPath(); ctx.rect(ax, ty, aw, th); ctx.clip();
  forTape(alt, 100, 620, (v, off) => {
    const y = tcy - off * ppf;
    ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
    const major = Math.abs(v % 500) < 1e-6;
    line(ctx, ax, y, ax + (major ? 16 : 9), y);
    if (major) text(ctx, String(v), ax + 20, y, 18, WHITE, 'left');
  });
  // AP altitude bug
  if (inst.apOn) { const y = tcy - (inst.apAlt - alt) * ppf; ctx.fillStyle = CYAN; ctx.fillRect(ax, cl(y, ty, ty + th) - 6, 6, 12); }
  ctx.restore();
  // rolling altitude box
  rollingDigits(alt, 20, 100, roll);
  ctx.fillStyle = '#000'; ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(ax + 2, tcy); ctx.lineTo(ax + 12, tcy - 18); ctx.lineTo(ax + aw, tcy - 18); ctx.lineTo(ax + aw, tcy + 18); ctx.lineTo(ax + 12, tcy + 18); ctx.closePath(); ctx.fill(); ctx.stroke();
  text(ctx, (roll.sign < 0 ? '-' : '') + String(roll.major), ax + 52, tcy, 24, WHITE, 'right');
  ctx.save(); ctx.beginPath(); ctx.rect(ax + 52, tcy - 26, aw - 52, 52); ctx.clip();
  const dy = roll.frac * 22;
  text(ctx, pad(roll.minor, 2), ax + 54, tcy + dy, 18, WHITE, 'left');
  text(ctx, pad(roll.next, 2), ax + 54, tcy + dy - 22, 18, WHITE, 'left');
  text(ctx, pad((roll.minor + 80) % 100, 2), ax + 54, tcy + dy + 22, 18, WHITE, 'left');
  ctx.restore();
  // vertical speed readout + baro
  const vs = Math.round(inst.vsiFpm / 50) * 50;
  text(ctx, (vs > 0 ? '+' : '') + vs, ax + aw / 2, ty - 12, 17, Math.abs(vs) > 6000 ? AMBER : WHITE);
  text(ctx, (d.inst.qnhHpa).toFixed(0) + ' hPa', ax + aw / 2, ty + th + 18, 16, CYAN);
  // g + AoA
  text(ctx, 'G ' + inst.gLoad.toFixed(1), 100, 382, 17, inst.overG ? RED : WHITE, 'left');
  text(ctx, 'α ' + inst.aoaDeg.toFixed(1), 380, 382, 17, WHITE, 'right');
  // ---- FMA strip
  ctx.fillStyle = '#05070a'; ctx.fillRect(0, 0, 480, 28);
  text(ctx, inst.apOn ? 'AP  HDG ' + fmtHeading(inst.apHdg) + '  ALT ' + Math.round(inst.apAlt) : 'MAN', 240, 14, 17, inst.apOn ? GREEN : WHITE);
  if (inst.stallWarn && (d.time * 3) % 1 < 0.6) { roundRect(ctx, 170, 300, 140, 34, 4); ctx.fillStyle = RED; ctx.fill(); text(ctx, 'STALL', 240, 317, 24, WHITE); }
  // ---- HSI
  drawHSI(ctx, 240, 528, 98, d);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function drawHSI(ctx: Ctx2D, cx: number, cy: number, r: number, d: CockpitData) {
  const inst = d.inst;
  const hdg = inst.hdgMag;
  ctx.fillStyle = 'rgba(30,34,40,0.9)';
  ctx.beginPath(); ctx.arc(cx, cy, r + 8, 0, Math.PI * 2); ctx.fill();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((-hdg * Math.PI) / 180);
  ctx.strokeStyle = WHITE;
  for (let a = 0; a < 360; a += 5) {
    const t = (a * Math.PI) / 180, L = a % 10 === 0 ? 12 : 7;
    ctx.lineWidth = a % 30 === 0 ? 2.5 : 1.5;
    line(ctx, Math.sin(t) * r, -Math.cos(t) * r, Math.sin(t) * (r - L), -Math.cos(t) * (r - L));
    if (a % 30 === 0) {
      ctx.save();
      ctx.translate(Math.sin(t) * (r - 26), -Math.cos(t) * (r - 26));
      ctx.rotate(t);
      const lab = a === 0 ? 'N' : a === 90 ? 'E' : a === 180 ? 'S' : a === 270 ? 'W' : String(a / 10);
      text(ctx, lab, 0, 0, a % 90 === 0 ? 20 : 17, a % 90 === 0 ? CYAN : WHITE);
      ctx.restore();
    }
  }
  // bearing pointer to the nearest airport (magenta)
  const brgMag = wrap360(inst.brgNearest - 3.2);
  const b = (brgMag * Math.PI) / 180;
  ctx.strokeStyle = MAGENTA; ctx.lineWidth = 3;
  line(ctx, -Math.sin(b) * (r - 14), Math.cos(b) * (r - 14), Math.sin(b) * (r - 14), -Math.cos(b) * (r - 14));
  ctx.fillStyle = MAGENTA;
  ctx.beginPath(); ctx.moveTo(Math.sin(b) * (r - 4), -Math.cos(b) * (r - 4));
  ctx.lineTo(Math.sin(b) * (r - 20) + Math.cos(b) * 8, -Math.cos(b) * (r - 20) + Math.sin(b) * 8);
  ctx.lineTo(Math.sin(b) * (r - 20) - Math.cos(b) * 8, -Math.cos(b) * (r - 20) - Math.sin(b) * 8);
  ctx.closePath(); ctx.fill();
  // heading bug
  if (inst.apOn) {
    const hb = (inst.apHdg * Math.PI) / 180;
    ctx.save(); ctx.rotate(hb); ctx.fillStyle = CYAN; ctx.fillRect(-9, -r - 2, 18, 7); ctx.restore();
  }
  ctx.restore();
  // lubber + aircraft
  ctx.fillStyle = WHITE;
  ctx.beginPath(); ctx.moveTo(cx, cy - r + 2); ctx.lineTo(cx - 7, cy - r - 10); ctx.lineTo(cx + 7, cy - r - 10); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = WHITE; ctx.lineWidth = 3;
  line(ctx, cx, cy - 18, cx, cy + 20); line(ctx, cx - 16, cy - 2, cx + 16, cy - 2); line(ctx, cx - 7, cy + 16, cx + 7, cy + 16);
  // track diamond
  const trk = ((inst.trackTrue - inst.hdgTrue) * Math.PI) / 180;
  ctx.fillStyle = MAGENTA; ctx.save(); ctx.translate(cx + Math.sin(trk) * (r + 1), cy - Math.cos(trk) * (r + 1)); ctx.rotate(Math.PI / 4); ctx.fillRect(-4, -4, 8, 8); ctx.restore();
  // heading box
  ctx.fillStyle = '#000'; ctx.strokeStyle = WHITE; ctx.lineWidth = 2;
  ctx.fillRect(cx - 32, cy - r - 44, 64, 28); ctx.strokeRect(cx - 32, cy - r - 44, 64, 28);
  text(ctx, fmtHeading(hdg) + '°', cx, cy - r - 30, 21, WHITE);
  // side data
  text(ctx, 'TAS ' + Math.round(inst.tasKt), 8, cy - 70, 16, WHITE, 'left');
  text(ctx, 'GS  ' + Math.round(inst.gsKt), 8, cy - 50, 16, MAGENTA, 'left');
  // wind
  text(ctx, pad(Math.round(inst.windDirFrom), 3) + '°/' + Math.round(inst.windKt), 8, cy + 60, 16, CYAN, 'left');
  ctx.save();
  ctx.translate(40, cy + 30);
  ctx.rotate(((inst.windDirFrom + 180 - inst.hdgTrue) * Math.PI) / 180);
  ctx.strokeStyle = CYAN; ctx.lineWidth = 3; line(ctx, 0, 14, 0, -14);
  ctx.beginPath(); ctx.moveTo(0, -18); ctx.lineTo(-6, -8); ctx.lineTo(6, -8); ctx.closePath(); ctx.fillStyle = CYAN; ctx.fill();
  ctx.restore();
  text(ctx, inst.nearestIdent, 472, cy - 70, 17, MAGENTA, 'right');
  text(ctx, inst.distNearestNm.toFixed(1) + ' NM', 472, cy - 50, 16, MAGENTA, 'right');
  text(ctx, inst.clock, 472, cy + 60, 16, WHITE, 'right');
}

/** Left MFD: heading-up moving map with header data. */
export function drawMapMFD(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  const range = d.inst.altFt > 15000 || d.inst.gsKt > 250 ? 40 : d.inst.gsKt > 140 ? 20 : 10;
  drawMovingMap(ctx, 0, 36, w, h - 70, d, { palette: 'color', rangeNm: range, ownY: 0.72, background: true, labels: true, scale: w / 480 });
  ctx.fillStyle = '#05070a'; ctx.fillRect(0, 0, w, 36); ctx.fillRect(0, h - 34, w, 34);
  text(ctx, 'MAP', 10, 18, 18, CYAN, 'left');
  text(ctx, 'TRK ' + fmtHeading(d.inst.trackTrue - 3.2) + '°M', w / 2, 18, 20, WHITE);
  text(ctx, range + ' NM', w - 10, 18, 18, CYAN, 'right');
  text(ctx, d.inst.nearestIdent + '  ' + fmtHeading(d.inst.brgNearest - 3.2) + '°  ' + d.inst.distNearestNm.toFixed(1) + 'NM', w / 2, h - 17, 18, MAGENTA);
  // soft-key legends
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** Right MFD: engine + systems synoptic + CAS. */
export function drawEngineMFD(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  const e = d.inst.eng, s = d.s;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  ctx.scale(w / 480, h / 640);
  text(ctx, 'ENG / SYS', 240, 18, 18, CYAN);
  // torque + ITT arcs
  const a0 = (150 * Math.PI) / 180, a1 = (390 * Math.PI) / 180;
  arcGauge(ctx, 120, 120, 78, e.torquePct / 120, a0, a1, [[0, 100 / 120, GREEN], [100 / 120, 1, RED]]);
  text(ctx, 'TRQ', 120, 160, 16, WHITE);
  text(ctx, Math.round(e.torquePct) + '%', 120, 120 + 46, 26, e.torquePct > 100 ? RED : GREEN);
  arcGauge(ctx, 360, 120, 78, e.ittC / 1000, a0, a1, [[0, 0.82, GREEN], [0.82, 0.87, AMBER], [0.87, 1, RED]]);
  text(ctx, 'ITT °C', 360, 160, 16, WHITE);
  text(ctx, String(Math.round(e.ittC)), 360, 166, 26, e.ittC > 820 ? AMBER : GREEN);
  // digital rows
  const row = (y: number, label: string, val: string, col = GREEN) => {
    text(ctx, label, 24, y, 18, WHITE, 'left');
    text(ctx, val, 220, y, 20, col, 'right');
  };
  row(232, 'NG %', e.ngPct.toFixed(1));
  row(258, 'NP RPM', String(Math.round(e.npRpm)));
  row(284, 'FF KG/H', String(Math.round(e.ffKgH)));
  row(310, 'OIL PSI', String(Math.round(e.oilPsi)), e.oilPsi < 40 && e.running ? AMBER : GREEN);
  row(336, 'OIL °C', String(Math.round(e.oilTempC)));
  row(362, 'HYD PSI', String(Math.round(e.hydPsi)));
  row(388, 'DC V / A', e.volts.toFixed(1) + ' ' + Math.round(e.amps));
  // fuel
  text(ctx, 'FUEL KG', 360, 222, 18, WHITE);
  const fmax = Math.max(1, s.fuelCapacity / 2);
  for (const [i, kg] of [[0, e.fuelLKg], [1, e.fuelRKg]] as [number, number][]) {
    const x = 300 + i * 70, y0 = 240, hh = 120;
    ctx.fillStyle = '#101418'; ctx.fillRect(x, y0, 44, hh);
    const f = cl(kg / fmax, 0, 1);
    ctx.fillStyle = d.inst.lowFuel ? AMBER : GREEN; ctx.fillRect(x, y0 + hh * (1 - f), 44, hh * f);
    ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5; ctx.strokeRect(x, y0, 44, hh);
    text(ctx, i ? 'R' : 'L', x + 22, y0 + hh + 14, 16, WHITE);
    text(ctx, String(Math.round(kg)), x + 22, y0 - 8, 15, GREEN);
  }
  text(ctx, 'TOT ' + Math.round(e.fuelTotalKg), 360, 392, 20, d.inst.lowFuel ? AMBER : GREEN);
  // configuration: gear / flaps / speed brake / trim / g
  ctx.strokeStyle = '#555'; ctx.lineWidth = 1; line(ctx, 10, 410, 470, 410);
  const gl = d.inst.gearLights;
  const gearBox = (x: number, y: number, st: string) => {
    ctx.fillStyle = st === 'down' ? GREEN : st === 'transit' ? RED : '#222';
    ctx.fillRect(x - 18, y - 12, 36, 24);
    ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5; ctx.strokeRect(x - 18, y - 12, 36, 24);
    text(ctx, st === 'up' ? 'UP' : st === 'transit' ? '' : 'DN', x, y, 14, st === 'up' ? WHITE : '#000');
  };
  text(ctx, 'GEAR', 80, 428, 16, WHITE);
  gearBox(80, 452, gl[0]); gearBox(40, 482, gl[1]); gearBox(120, 482, gl[2]);
  text(ctx, 'FLAPS', 220, 428, 16, WHITE);
  barGauge(ctx, 205, 440, 30, 70, 0, '#000');
  ctx.fillStyle = WHITE; ctx.fillRect(205, 440 + 70 * cl(s.flaps, 0, 1) - 3, 30, 6);
  text(ctx, s.flaps < 0.05 ? 'UP' : s.flaps < 0.6 ? 'TO' : 'LDG', 220, 524, 16, GREEN);
  text(ctx, 'SPD BRK', 330, 428, 16, WHITE);
  text(ctx, s.speedBrake > 0.05 ? 'EXT' : 'RET', 330, 452, 18, s.speedBrake > 0.05 ? AMBER : GREEN);
  text(ctx, 'TRIM', 330, 482, 16, WHITE);
  const trim = cl(s.controls?.trim ?? 0, -1, 1);
  ctx.strokeStyle = WHITE; ctx.lineWidth = 2; line(ctx, 370, 470, 370, 530);
  ctx.fillStyle = CYAN; ctx.fillRect(362, 500 - trim * 30 - 3, 16, 6);
  text(ctx, 'G', 430, 428, 16, WHITE);
  text(ctx, d.inst.gLoad.toFixed(1), 430, 452, 20, d.inst.overG ? RED : GREEN);
  text(ctx, '+' + d.inst.gMax.toFixed(1), 430, 476, 15, WHITE);
  text(ctx, d.inst.gMin.toFixed(1), 430, 496, 15, WHITE);
  // CAS
  ctx.strokeStyle = '#555'; line(ctx, 10, 540, 470, 540);
  ctx.font = font(18, 'mono');
  let y = 560;
  if (d.inst.cas.length === 0) text(ctx, 'NO CAS', 20, y, 18, '#777', 'left');
  for (const m of d.inst.cas) {
    if (y > 630) break;
    const warn = m === 'STALL' || m === 'OVERSPEED' || m === 'OVER G' || m === 'ENGINE';
    text(ctx, m, 20, y, 18, warn ? RED : m === 'AP ENGD' || m === 'PARK BRK' ? CYAN : AMBER, 'left');
    y += 22;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** UFCP: two-line green scratchpad display. */
export function drawUFCP(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#020802'; ctx.fillRect(0, 0, w, h);
  const s = h / 96;
  text(ctx, 'COM1 122.350  NAV 114.85', 10 * s, 24 * s, 21 * s, GREEN, 'left');
  text(ctx, 'ALT ' + pad(Math.round(d.inst.altFt / 10) * 10, 5) + '  SQ 7000  ' + d.inst.clock.slice(0, 5), 10 * s, 64 * s, 21 * s, GREEN, 'left');
}

/** Gear/annunciator strip: three gear lights + master caution/warning (lamp surface). */
export function drawPC21Lamps(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0a0a0a'; ctx.fillRect(0, 0, w, h);
  const cw = w / 5;
  const lamp = (i: number, on: boolean, col: string, label: string) => {
    const x = i * cw + 4;
    roundRect(ctx, x, 4, cw - 8, h - 8, 6);
    ctx.fillStyle = on ? col : '#1b1b1b'; ctx.fill();
    text(ctx, label, x + (cw - 8) / 2, h / 2, h * 0.26, on ? '#000' : '#5a5a5a', 'center', 'cond');
  };
  const gl = d.inst.gearLights;
  lamp(0, gl[1] === 'down', '#30ff50', 'L');
  lamp(1, gl[0] === 'down', '#30ff50', 'N');
  lamp(2, gl[2] === 'down', '#30ff50', 'R');
  lamp(3, d.inst.masterCaution && !d.inst.masterWarning, '#ffb000', 'CAUT');
  lamp(4, d.inst.masterWarning && (d.time * 2) % 1 < 0.6, '#ff2020', 'WARN');
}

export { WHITE, GREEN, AMBER, RED, CYAN, MAGENTA };
