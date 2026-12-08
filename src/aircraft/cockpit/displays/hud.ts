// Collimated HUD symbology. The HUD canvas is a gnomonic (tangent-plane) image of the sky in front of the
// aircraft: pixel = centre + tan(angle) · K. The HUD shader samples it with the per-fragment view direction
// in body axes, so symbols sit at optical infinity regardless of head position, clipped to the combiner.
import type { Ctx2D } from '../ctx';
import type { CockpitData } from '../data';
import { cl, font, line, text } from '../draw';
import { DEG2RAD, fmtHeading, forTape, hudProject, MS2KT, wrap360 } from '../instruments';

export interface HudStyle {
  kind: 'pc21' | 'fa18';
  /** tan of the half field covered by the texture. */
  tanHalf: number;
  /** Boresight depression (rad): HUD centre = body −Z rotated down by this angle. */
  depression: number;
}

const _p = [0, 0, 0], _q = [0, 0, 0];

/** Draw HUD symbology (green on transparent) into a size×size canvas. */
export function drawHUD(ctx: Ctx2D, size: number, _h: number, d: CockpitData, st: HudStyle) {
  const inst = d.inst, s = d.s;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  const K = size / 2 / st.tanHalf;
  const C = size / 2;
  const P = (X: number, Y: number): [number, number] => [C + X * K, C - Y * K];
  const pxDeg = K * Math.tan(DEG2RAD); // approx pixels per degree near the centre
  const G = '#3cff5a';
  const sc = size / 1024;
  const fa18 = st.kind === 'fa18';
  // stroke / glyph scale from the angular resolution: strokes ≈ 0.12° (≥ 1.5 px at 720p, 55° FOV) and digits
  // ≈ 1° tall, whatever field the texture covers (the F/A-18 texture spans only 20°, so tex px are small)
  const lw = Math.max(sc, (0.12 * pxDeg) / 2.6);
  const ts = Math.max(sc, (1.0 * pxDeg) / 34);
  ctx.strokeStyle = G; ctx.fillStyle = G;
  ctx.lineWidth = 2.6 * lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const q = s.orientation;
  // ---- flight path marker (velocity vector)
  const fx = Math.tan(inst.fpmAz), fy = Math.tan(inst.fpmEl + st.depression);
  let [vx, vy] = P(fx, fy);
  const vvValid = s.groundSpeed > 20;
  if (!vvValid) [vx, vy] = P(0, Math.tan(st.depression));
  const caged = !vvValid;
  vx = cl(vx, 80 * sc, size - 80 * sc); vy = cl(vy, 80 * sc, size - 80 * sc);
  // ---- pitch ladder (gnomonic, centred on the track)
  const trk = (inst.trackTrue) * DEG2RAD;
  const rx = Math.cos(trk), rz = Math.sin(trk); // world right of the track (x east, z south)
  const pitchDeg = inst.att.pitch / DEG2RAD;
  ctx.save();
  ctx.beginPath(); ctx.rect(size * 0.12, size * 0.14, size * 0.76, size * 0.72); ctx.clip();
  ctx.font = font(26 * ts, 'mono');
  forTape(pitchDeg, 5, 32, (v) => {
    if (v > 90 || v < -90) return;
    const e = v * DEG2RAD;
    const ce = Math.cos(e), se = Math.sin(e);
    const dx = Math.sin(trk) * ce, dy = se, dz = -Math.cos(trk) * ce;
    if (!hudProject(q, dx, dy, dz, st.depression, _p)) return;
    // bar direction: world horizontal right of the track
    const k = 0.02;
    if (!hudProject(q, dx + rx * k, dy, dz + rz * k, st.depression, _q)) return;
    const [x0, y0] = P(_p[0], _p[1]);
    const [x1, y1] = P(_q[0], _q[1]);
    let ux = x1 - x0, uy = y1 - y0;
    const ul = Math.hypot(ux, uy) || 1; ux /= ul; uy /= ul;
    const nx = -uy, ny = ux; // perpendicular (pointing "up" relative to the bar, i.e. towards higher pitch)
    if (v === 0) {
      ctx.lineWidth = 2.6 * lw;
      line(ctx, x0 - ux * 330 * sc, y0 - uy * 330 * sc, x0 - ux * 40 * sc, y0 - uy * 40 * sc);
      line(ctx, x0 + ux * 40 * sc, y0 + uy * 40 * sc, x0 + ux * 330 * sc, y0 + uy * 330 * sc);
      return;
    }
    const gap = (fa18 ? 60 : 46) * sc, len = (fa18 ? 175 : 110) * sc, tick = (v > 0 ? -1 : 1) * 16 * sc;
    ctx.setLineDash(v < 0 ? [14 * lw, 10 * lw] : []);
    for (const sgn of [-1, 1]) {
      const ax = x0 + ux * gap * sgn, ay = y0 + uy * gap * sgn;
      // F/A-18 bars bend towards the horizon by half the pitch angle (outer ends point at the horizon)
      const bend = fa18 ? (Math.abs(v) / 2) * DEG2RAD : 0;
      const dn = v > 0 ? -1 : 1; // positive bars bend down (towards the horizon), negative ones up
      const dxb = ux * sgn * Math.cos(bend) + nx * Math.sin(bend) * dn * -1;
      const dyb = uy * sgn * Math.cos(bend) + ny * Math.sin(bend) * dn * -1;
      const bx = ax + dxb * len, by = ay + dyb * len;
      line(ctx, ax, ay, bx, by);
      ctx.setLineDash([]);
      line(ctx, bx, by, bx - nx * tick, by - ny * tick);
      ctx.setLineDash(v < 0 ? [14 * lw, 10 * lw] : []);
      ctx.save();
      ctx.translate(bx + ux * 30 * ts * sgn, by + uy * 30 * ts * sgn);
      ctx.rotate(Math.atan2(uy, ux));
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.abs(v)), 0, 0);
      ctx.restore();
    }
    ctx.setLineDash([]);
  });
  ctx.restore();
  // ---- flight path marker
  ctx.lineWidth = 2.8 * lw;
  ctx.beginPath(); ctx.arc(vx, vy, 13 * sc, 0, Math.PI * 2); ctx.stroke();
  line(ctx, vx - 34 * sc, vy, vx - 13 * sc, vy);
  line(ctx, vx + 13 * sc, vy, vx + 34 * sc, vy);
  line(ctx, vx, vy - 13 * sc, vx, vy - 26 * sc);
  if (caged) text(ctx, 'C', vx, vy + 30 * sc, 20 * ts, G);
  // AoA bracket (gear down): on-speed AoA = 8.1° (F/A-18) / 7° (PC-21), ±2°
  if (s.gear > 0.5 && !s.onGround) {
    const onSpeed = fa18 ? 8.1 : 7;
    const off = (inst.aoaDeg - onSpeed) * pxDeg;
    const bx = vx - 44 * sc, by = vy + cl(off, -110 * sc, 110 * sc);
    line(ctx, bx, by - 2 * pxDeg, bx, by + 2 * pxDeg);
    line(ctx, bx, by - 2 * pxDeg, bx + 8 * sc, by - 2 * pxDeg);
    line(ctx, bx, by + 2 * pxDeg, bx + 8 * sc, by + 2 * pxDeg);
    line(ctx, bx - 8 * sc, by, bx, by);
  }
  // ---- waterline / boresight symbol
  const [wx, wy] = P(0, Math.tan(st.depression));
  if (fa18) {
    ctx.lineWidth = 2.4 * lw;
    ctx.beginPath();
    ctx.moveTo(wx - 40 * sc, wy); ctx.lineTo(wx - 22 * sc, wy); ctx.lineTo(wx - 11 * sc, wy + 14 * sc); ctx.lineTo(wx, wy); ctx.lineTo(wx + 11 * sc, wy + 14 * sc); ctx.lineTo(wx + 22 * sc, wy); ctx.lineTo(wx + 40 * sc, wy);
    ctx.stroke();
  } else {
    line(ctx, wx - 10 * sc, wy, wx + 10 * sc, wy); line(ctx, wx, wy - 10 * sc, wx, wy + 10 * sc);
  }
  // ---- heading tape (top)
  const hy = size * 0.13, hw = size * 0.36;
  ctx.save();
  ctx.beginPath(); ctx.rect(C - hw, hy - 40 * sc, hw * 2, 80 * sc); ctx.clip();
  const ppdH = 9 * sc;
  forTape(inst.hdgMag, 5, hw / ppdH + 5, (v, off) => {
    const x = C + off * ppdH;
    const major = Math.abs(v % 10) < 1e-6;
    ctx.lineWidth = 2.2 * lw;
    line(ctx, x, hy, x, hy + (major ? 16 : 8) * sc);
    if (major) text(ctx, String(Math.round(wrap360(v) / 10) || 36).padStart(2, '0'), x, hy - 14 * sc, 24 * ts, G);
  });
  ctx.restore();
  ctx.lineWidth = 2.6 * lw;
  ctx.beginPath(); ctx.moveTo(C, hy + 22 * sc); ctx.lineTo(C - 9 * sc, hy + 36 * sc); ctx.lineTo(C + 9 * sc, hy + 36 * sc); ctx.closePath(); ctx.stroke();
  if (!fa18) text(ctx, fmtHeading(inst.hdgMag), C, hy + 56 * sc, 26 * ts, G);
  // ---- airspeed (left) / altitude (right) boxes
  const by = C - 10 * sc;
  const lx = C - size * 0.3, rxx = C + size * 0.3;
  ctx.lineWidth = 2.4 * lw;
  ctx.strokeRect(lx - 62 * ts, by - 22 * ts, 124 * ts, 44 * ts);
  text(ctx, String(Math.round(cl(inst.iasKt, 0, 9999))), lx, by, 34 * ts, G);
  ctx.strokeRect(rxx - 76 * ts, by - 22 * ts, 152 * ts, 44 * ts);
  const alt = Math.round(inst.altFt / 10) * 10;
  const altStr = alt >= 1000 || alt <= -1000 ? Math.trunc(alt / 1000) + ',' + String(Math.abs(alt) % 1000).padStart(3, '0') : String(alt);
  text(ctx, altStr, rxx, by, 34 * ts, G);
  if (inst.radarAltFt < 5000 && !fa18 || (fa18 && inst.radarAltFt < 5000)) text(ctx, 'R ' + Math.round(inst.radarAltFt / 10) * 10, rxx, by + 44 * ts, 24 * ts, G);
  // vertical velocity above the altitude box
  const vv = Math.round(inst.vsiFpm / 10) * 10;
  text(ctx, (vv > 0 ? '' : '') + vv, rxx, by - 44 * ts, 24 * ts, G);
  // ---- AoA / Mach / G block (left, below the speed box)
  const ty = by + 60 * ts;
  ctx.font = font(24 * ts, 'mono'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = G;
  ctx.fillText('α ' + inst.aoaDeg.toFixed(1), lx - 70 * ts, ty);
  ctx.fillText('M ' + inst.mach.toFixed(2), lx - 70 * ts, ty + 30 * ts);
  ctx.fillText('G ' + inst.gLoad.toFixed(1), lx - 70 * ts, ty + 60 * ts);
  if (inst.gMax > 4) ctx.fillText('  ' + inst.gMax.toFixed(1), lx - 70 * ts, ty + 90 * ts);
  if (!fa18) ctx.fillText('GS ' + Math.round(inst.gsKt), lx - 70 * ts, ty + (inst.gMax > 4 ? 120 : 90) * ts);
  // ---- bank scale (bottom)
  const bcx = C, bcy = size * 0.66, br = size * 0.16;
  ctx.lineWidth = 2.2 * lw;
  for (const a of [-45, -30, -20, -10, -5, 0, 5, 10, 20, 30, 45]) {
    const t = (90 + a) * DEG2RAD;
    const L = a === 0 || Math.abs(a) === 30 ? 18 * sc : 10 * sc;
    line(ctx, bcx + Math.cos(t) * br, bcy + Math.sin(t) * br, bcx + Math.cos(t) * (br + L), bcy + Math.sin(t) * (br + L));
  }
  const rl = cl(inst.att.roll, -1.2, 1.2);
  const t = Math.PI / 2 - rl;
  const px = bcx + Math.cos(t) * (br - 4 * sc), py = bcy + Math.sin(t) * (br - 4 * sc);
  ctx.beginPath();
  ctx.moveTo(px, py);
  ctx.lineTo(px - Math.cos(t) * 18 * sc + Math.sin(t) * 9 * sc, py - Math.sin(t) * 18 * sc - Math.cos(t) * 9 * sc);
  ctx.lineTo(px - Math.cos(t) * 18 * sc - Math.sin(t) * 9 * sc, py - Math.sin(t) * 18 * sc + Math.cos(t) * 9 * sc);
  ctx.closePath(); ctx.stroke();
  // ---- warnings
  if (inst.stallWarn && (d.time * 3) % 1 < 0.6) text(ctx, 'STALL', C, size * 0.78, 34 * ts, G);
  if (fa18 && s.gear > 0.5 && s.ias * MS2KT > 250) text(ctx, 'GEAR', C, size * 0.82, 30 * ts, G);
  if (inst.apOn) text(ctx, 'AP', C + size * 0.3, size * 0.78, 26 * ts, G);
  if (s.controls?.parkingBrake && s.onGround) text(ctx, 'BRK', C - size * 0.3, size * 0.78, 26 * ts, G);
}
