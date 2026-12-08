// Cessna 172S avionics stack + annunciators: NAV/COM (7-segment), transponder (7000 = Swiss VFR), KAP 140
// autopilot LCD, GPS with a small moving map, audio panel lamps, annunciator panel, digital clock/OAT,
// mechanical counters (Hobbs, tach hour meter), amphibian gear advisory lamps.
import type { Ctx2D } from '../ctx';
import type { CockpitData } from '../data';
import { cl, roundRect, seg7, text } from '../draw';
import { fmtHeading, pad } from '../instruments';
import { drawMovingMap } from '../map';

const AMBER = '#ffa21a', AMBER_OFF = 'rgba(255,162,26,0.045)';

/** KX 155-style NAV/COM: COM active/standby left, NAV active/standby right. */
export function drawNavCom(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#060404'; ctx.fillRect(0, 0, w, h);
  const s = h / 96;
  const powered = d.inst.eng.volts > 20;
  if (!powered) return;
  seg7(ctx, '121.50', 18 * s, 22 * s, 44 * s, AMBER, AMBER_OFF);
  seg7(ctx, '118.10', 250 * s, 34 * s, 32 * s, AMBER, AMBER_OFF, 0.08, 'right');
  seg7(ctx, '114.85', 270 * s, 22 * s, 44 * s, AMBER, AMBER_OFF);
  seg7(ctx, '110.50', 500 * s, 34 * s, 32 * s, AMBER, AMBER_OFF, 0.08, 'right');
  text(ctx, 'COM', 18 * s, 10 * s, 12 * s, AMBER, 'left', 'sans');
  text(ctx, 'STBY', 200 * s, 10 * s, 12 * s, AMBER, 'left', 'sans');
  text(ctx, 'NAV', 270 * s, 10 * s, 12 * s, AMBER, 'left', 'sans');
  text(ctx, 'STBY', 452 * s, 10 * s, 12 * s, AMBER, 'left', 'sans');
  if ((d.time * 0.3) % 1 < 0.1) text(ctx, 'T', 230 * s, 80 * s, 14 * s, AMBER, 'left', 'sans');
}

/** KT 76C transponder: squawk 7000, reply light, ALT mode, pressure altitude flight level. */
export function drawTransponder(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#060404'; ctx.fillRect(0, 0, w, h);
  const s = h / 64;
  if (d.inst.eng.volts <= 20) return;
  text(ctx, 'FL', 10 * s, 18 * s, 12 * s, AMBER, 'left', 'sans');
  seg7(ctx, pad(Math.max(0, Math.round(d.inst.altFt / 100)), 3), 30 * s, 8 * s, 24 * s, AMBER, AMBER_OFF);
  text(ctx, 'ALT', 14 * s, 48 * s, 12 * s, AMBER, 'left', 'sans');
  seg7(ctx, '7000', 248 * s, 10 * s, 40 * s, AMBER, AMBER_OFF, 0.08, 'right');
  if ((d.time * 1.3) % 1 < 0.12) text(ctx, 'R', 96 * s, 48 * s, 13 * s, AMBER, 'left', 'sans');
}

/** KAP 140 autopilot LCD. */
export function drawAutopilot(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const night = d.night > 0.5;
  ctx.fillStyle = night ? '#140a02' : '#1d1a12'; ctx.fillRect(0, 0, w, h);
  const s = h / 64, on = '#ffb02a';
  if (d.inst.eng.volts <= 20) return;
  if (d.inst.apOn) {
    text(ctx, 'HDG', 14 * s, 32 * s, 22 * s, on, 'left', 'sans');
    text(ctx, 'ALT', 92 * s, 32 * s, 22 * s, on, 'left', 'sans');
    text(ctx, 'AP', 200 * s, 32 * s, 22 * s, on, 'left', 'sans');
  } else {
    text(ctx, 'PFT', 14 * s, 32 * s, 14 * s, 'rgba(255,176,42,0.15)', 'left', 'sans');
  }
}

/** GNS-style GPS: colour moving map + data fields. */
export function drawGPS(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  if (d.inst.eng.volts <= 20) return;
  const s = h / 240;
  const mapW = w * 0.68;
  drawMovingMap(ctx, 0, 0, mapW, h, d, { palette: 'color', rangeNm: 10, ownY: 0.66, background: true, labels: true, scale: s * 0.9 });
  ctx.fillStyle = '#0a0e14'; ctx.fillRect(mapW, 0, w - mapW, h);
  const x = mapW + 6 * s;
  const f = (label: string, val: string, y: number) => {
    text(ctx, label, x, y, 12 * s, '#7fd0ff', 'left', 'sans');
    text(ctx, val, w - 6 * s, y + 16 * s, 17 * s, '#ff70ff', 'right', 'mono');
  };
  f('WPT', d.inst.nearestIdent, 14 * s);
  f('DIS', d.inst.distNearestNm.toFixed(1) + 'nm', 58 * s);
  f('BRG', fmtHeading(d.inst.brgNearest - 3.2) + '°', 102 * s);
  f('GS', Math.round(d.inst.gsKt) + 'kt', 146 * s);
  f('TRK', fmtHeading(d.inst.trackTrue - 3.2) + '°', 190 * s);
}

/** Audio panel: marker/selector lamps (lamp surface). */
export function drawAudioPanel(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0c0c0c'; ctx.fillRect(0, 0, w, h);
  const labels = ['MKR', 'COM1', 'COM2', 'NAV1', 'NAV2', 'ADF', 'PA', 'SPKR'];
  const on = [false, true, false, true, false, false, false, false];
  const cw = w / labels.length;
  const powered = d.inst.eng.volts > 20;
  labels.forEach((l, i) => {
    roundRect(ctx, i * cw + 3, 3, cw - 6, h - 6, 3);
    ctx.fillStyle = '#2a2a2a'; ctx.fill();
    text(ctx, l, i * cw + cw / 2, h * 0.62, h * 0.3, '#d8d8d8', 'center', 'cond');
    ctx.fillStyle = powered && on[i] ? '#40ff50' : '#183018';
    ctx.fillRect(i * cw + cw * 0.3, 6, cw * 0.4, h * 0.18);
  });
}

/** Annunciator panel (lamp surface). */
export function drawC172Annunciator(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0b0b0b'; ctx.fillRect(0, 0, w, h);
  const e = d.inst.eng;
  const fuelLowL = e.fuelLKg < 9, fuelLowR = e.fuelRKg < 9;
  const cells: [string, boolean, string][] = [
    ['L  LOW FUEL', fuelLowL, '#ffb000'], ['OIL PRESS', e.oilPsi < 20, '#ff2a1a'], ['LOW VAC', e.vacuumInHg < 3, '#ffb000'],
    ['LOW FUEL  R', fuelLowR, '#ffb000'], ['VOLTS', e.volts < 25, '#ff2a1a'], ['STALL', d.inst.stallWarn, '#ff2a1a'],
  ];
  const cols = 3, cw = w / cols, rh = h / 2;
  const test = false;
  cells.forEach(([l, on, c], i) => {
    const x = (i % cols) * cw, y = Math.floor(i / cols) * rh;
    roundRect(ctx, x + 3, y + 3, cw - 6, rh - 6, 3);
    ctx.fillStyle = on || test ? c : '#171717'; ctx.fill();
    text(ctx, l, x + cw / 2, y + rh / 2, rh * 0.36, on ? '#000' : '#484848', 'center', 'cond');
  });
}

/** Digital clock / OAT (LCD). */
export function drawClock(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const night = d.night > 0.5;
  ctx.fillStyle = night ? '#03120a' : '#7d8a76'; ctx.fillRect(0, 0, w, h);
  const on = night ? '#60ffa0' : '#141814';
  const off = night ? 'rgba(96,255,160,0.05)' : 'rgba(0,0,0,0.07)';
  const t = d.inst.clock;
  seg7(ctx, t.slice(0, 5), w * 0.08, h * 0.18, h * 0.44, on, off);
  text(ctx, 'LT', w * 0.84, h * 0.3, h * 0.18, on, 'center', 'sans');
  // OAT from ISA at the indicated altitude
  const oat = Math.round(15 - 1.98 * (d.inst.altFt / 1000));
  text(ctx, 'OAT ' + oat + '°C', w * 0.5, h * 0.82, h * 0.2, on, 'center', 'sans');
}

/** Mechanical drum counter (Hobbs / tach hours): white digits on black drums, last digit white-on-black red frame. */
export function drawCounter(value: number, digits: number, frac = 1) {
  return (ctx: Ctx2D, w: number, h: number) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#111'; ctx.fillRect(0, 0, w, h);
    const v = Math.max(0, value);
    const cw = w / digits;
    const tenths = Math.floor(v * Math.pow(10, frac));
    const roll = v * Math.pow(10, frac) - tenths;
    for (let i = 0; i < digits; i++) {
      const p = Math.pow(10, digits - 1 - i);
      const dgt = Math.floor(tenths / p) % 10;
      const last = i === digits - 1;
      ctx.fillStyle = last ? '#e8e8e8' : '#161616';
      ctx.fillRect(i * cw + 1, 1, cw - 2, h - 2);
      const yo = last ? -roll * h : 0;
      ctx.save(); ctx.beginPath(); ctx.rect(i * cw, 0, cw, h); ctx.clip();
      text(ctx, String(dgt), i * cw + cw / 2, h / 2 + yo, h * 0.72, last ? '#111' : '#eee', 'center', 'sans');
      if (last) text(ctx, String((dgt + 1) % 10), i * cw + cw / 2, h * 1.5 + yo, h * 0.72, '#111', 'center', 'sans');
      ctx.restore();
    }
  };
}

/** Hobbs meter display painter. */
export function drawHobbs(ctx: Ctx2D, w: number, h: number, d: CockpitData) { drawCounter(d.inst.hobbs, 6)(ctx, w, h); }
/** Tach hour meter painter. */
export function drawTachHours(ctx: Ctx2D, w: number, h: number, d: CockpitData) { drawCounter(d.inst.tachHours, 6)(ctx, w, h); }

/** Amphibian gear advisory: blue = gear UP (water landing), green = gear DOWN (runway). Lamp surface. */
export function drawGearAdvisory(ctx: Ctx2D, w: number, h: number, d: CockpitData) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0b0b0b'; ctx.fillRect(0, 0, w, h);
  const gl = d.inst.gearLights;
  const up = gl.every((g) => g === 'up'), down = gl.every((g) => g === 'down');
  const transit = !up && !down;
  const cells: [string, boolean, string][] = [
    ['GEAR UP', up, '#2a7dff'], ['WATER', up, '#2a7dff'], ['GEAR DN', down, '#30ff50'], ['RUNWAY', down, '#30ff50'], ['PUMP', transit, '#ffb000'],
  ];
  const cw = w / cells.length;
  cells.forEach(([l, on, c], i) => {
    roundRect(ctx, i * cw + 3, 3, cw - 6, h - 6, 4);
    ctx.fillStyle = on ? c : '#171717'; ctx.fill();
    text(ctx, l, i * cw + cw / 2, h / 2, h * 0.3, on ? '#000' : '#4a4a4a', 'center', 'cond');
  });
}

export { cl };
