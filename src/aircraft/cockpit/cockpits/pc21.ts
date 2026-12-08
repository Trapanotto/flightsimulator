// Pilatus PC-21 front cockpit: three 6×8" MFDs (PFD centre, moving map left, engine/systems right), UFCP,
// collimated HUD, standby ASI/AI/ALT, gear handle, PCL + flap lever on the left console, stick, pedals,
// side consoles with switch panels, ejection seat handle, canopy mirrors, rear bulkhead.
// Layout fitted to the exterior model (src/aircraft/models/pc21.ts): static panel box x ±0.34, y 0.30–0.64,
// z −2.02…−1.72 (our panel face at −1.69 stays aft of it, instrument depth ≤ 3 cm), tub walls |x| = 0.375, floor y 0.26, sill y 0.56.
import { cylinder } from '../../lib/primitives';
import { loft } from '../../lib/loft';
import { MeshBuilder } from '../../lib/meshBuilder';
import type { V3 } from '../../lib/xform';
import { paintAttitudeCard, paintAttitudeRing, paintStbyAlt, paintStbyAsi } from '../dials';
import { drawEngineMFD, drawMapMFD, drawPC21Lamps, drawPFD, drawUFCP } from '../displays/pc21';
import { box, CockpitBuilder, displayUnit, frame, mat, Panel, panelFrame, pushFrame, rbox, switchRow } from '../geom';
import type { CockpitDef } from '../model';
import { attitudeIndicator, clamp, DEG, dialGauge, ejectionHandle, leverBone, mirror, pedals, smoothed, stick } from './common';
import { dialAngle, ASI_STBY } from '../instruments';

export const PC21_EYE: V3 = [0, 0.916, -1.262];

/** Canopy / tub envelope of the exterior model (conservative): true if the body point is inside the cockpit. */
export function pc21Contains(p: V3): boolean {
  const [x, y, z] = p;
  if (z < -2.06 || z > -0.3) return false;
  if (y < 0.255) return false;
  const SILL = 0.56;
  if (y <= SILL) return Math.abs(x) <= 0.376;
  const C: [number, number][] = [[-2.25, 0.03], [-2.0, 0.33], [-1.75, 0.5], [-1.3, 0.6], [-0.8, 0.62], [-0.4, 0.64], [0.0, 0.7]];
  let h = C[0][1];
  for (let i = 1; i < C.length; i++) if (z <= C[i][0]) { const t = (z - C[i - 1][0]) / (C[i][0] - C[i - 1][0]); h = C[i - 1][1] + (C[i][1] - C[i - 1][1]) * t; break; }
  // half width at the sill ≈ 0.37 (z −2.0) … 0.41 (z ≥ −1.6), superellipse exponent 2.3
  const hw = z < -1.6 ? 0.37 + (0.41 - 0.37) * ((z + 2.0) / 0.4) : 0.41;
  const ry = (y - SILL) / h;
  if (ry >= 1) return false;
  const lim = hw * Math.pow(1 - Math.pow(ry, 2.3), 1 / 2.3);
  return Math.abs(x) <= lim;
}

export function buildPC21Cockpit(): CockpitDef {
  const cb = new CockpitBuilder(4096, 3072, 2048, 1024);
  const tilt = 15;
  // ------------------------------------------------------------------ main panel (tilted 15°)
  const pBot: V3 = [0, 0.53, -1.69];
  const ph = 0.28;
  const ctr: V3 = [0, pBot[1] + (ph / 2) * Math.cos(tilt * DEG), pBot[2] - (ph / 2) * Math.sin(tilt * DEG)];
  const main = new Panel(cb, 'main', panelFrame(ctr, tilt), 0.704, ph, { ppm: 1800, seed: 11 });
  main.cornerScrews(0.008);
  main.label(-0.2, 0.128, 'MFD 1', 0.006).label(0.2, 0.128, 'MFD 3', 0.006);
  main.label(0.32, -0.11, 'PC-21', 0.008, { backlit: false, color: '#9a9a9a' });
  main.screw(-0.33, 0.0).screw(0.33, 0.0);
  main.emit();
  const mfd = (name: string, u: number, v: number, paint: typeof drawPFD, hz: number) => {
    const rect = cb.display(name, 512, 680, paint, hz);
    const f = frame(main.point(u, v, 0.012), main.right, main.up);
    displayUnit(cb, f, 0.19, 0.25, [0.15, 0.2], rect, { depth: 0.03, keys: [5, 6, 5, 6] });
  };
  mfd('pc21.map', -0.2, -0.008, drawMapMFD, 12);
  mfd('pc21.pfd', 0, -0.038, drawPFD, 25);
  mfd('pc21.eng', 0.2, -0.008, drawEngineMFD, 10);
  // UFCP above the centre MFD
  {
    const rect = cb.display('pc21.ufcp', 384, 128, drawUFCP, 4);
    const f = frame(main.point(0, 0.113, 0.01), main.right, main.up);
    displayUnit(cb, f, 0.19, 0.05, [0.12, 0.04], rect, { depth: 0.02 });
    main.label(-0.082, 0.113, 'COM', 0.0045).label(0.082, 0.113, 'NAV', 0.0045);
  }
  // ------------------------------------------------------------------ lower panel (vertical, covers the exterior box)
  const lower = new Panel(cb, 'lower', frame([0, 0.415, -1.69], [1, 0, 0], [0, 1, 0]), 0.704, 0.23, { ppm: 1800, seed: 12 });
  lower.cornerScrews(0.008);
  // lamps strip (gear + master caution / warning)
  {
    const rect = cb.display('pc21.lamps', 320, 64, drawPC21Lamps, 8);
    displayUnit(cb, frame(lower.point(0, 0.085, 0.006), [1, 0, 0], [0, 1, 0]), 0.17, 0.04, [0.16, 0.032], rect, { depth: 0.012, lit: 'lamp' });
  }
  // standby instruments (ASI / AI / ALT)
  const sR = 0.029;
  const sAsi = cb.staticRect('pc21.stbyAsi', 384, 384, paintStbyAsi(400));
  const sAlt = cb.staticRect('pc21.stbyAlt', 384, 384, paintStbyAlt);
  const sCard = cb.staticRect('pc21.aiCard', 256, 512, paintAttitudeCard);
  const sRing = cb.staticRect('pc21.aiRing', 384, 384, paintAttitudeRing);
  lower.label(0.21, 0.068, 'STBY', 0.005);
  dialGauge(lower, 'stbyAsi', 0.135, 0.025, sR, sAsi, [[(c) => dialAngle(c.inst.iasKt, ASI_STBY), 0.85, 0.08]]);
  attitudeIndicator(lower, 'stbyAi', 0.21, 0.025, sR, sCard, sRing);
  dialGauge(lower, 'stbyAlt', 0.285, 0.025, sR, sAlt, [
    [(c) => c.inst.altPtr.tenThousands, 0.95, 0.03],
    [(c) => c.inst.altPtr.thousands, 0.55, 0.11],
    [(c) => c.inst.altPtr.hundreds, 0.88, 0.07],
  ]);
  // switch row + gear handle panel
  switchRow(lower, -0.055, [
    { u: -0.16, label: 'BAT', up: true }, { u: -0.12, label: 'GEN', up: true }, { u: -0.08, label: 'AVIONICS', up: true },
    { u: -0.04, label: 'BOOST PUMP' }, { u: 0.0, label: 'IGNITION' }, { u: 0.04, label: 'ANTI-ICE' }, { u: 0.08, label: 'EMER LDG GR', kind: 'guard' },
  ]);
  lower.outline(-0.06, -0.05, 0.27, 0.05).label(-0.06, -0.083, 'ELECTRICAL / ENGINE', 0.004);
  lower.outline(-0.285, 0.02, 0.1, 0.15).label(-0.285, 0.083, 'LANDING GEAR', 0.0045);
  lower.label(-0.285, 0.052, 'UP', 0.005).label(-0.285, -0.035, 'DOWN', 0.005);
  lower.hazard(-0.285, -0.075, 0.08, 0.012);
  lower.emit();
  {
    // gear handle: wheel-shaped knob on a lever, hinged about the panel-x axis
    const piv = lower.point(-0.285, 0.008, 0.0);
    const bone = leverBone(cb, 'gearHandle', piv, [1, 0, 0], (c) => smoothed(c, 'gear', (c.s.controls?.gearDown ?? true) ? 0.5 : -0.45, 0.12));
    const b = cb.full;
    b.push().setPart(bone);
    b.setMaterial(mat.metal([0.6, 0.6, 0.62], 0.3));
    cylinder(b, piv, [piv[0], piv[1], piv[2] + 0.075], 0.0055, { segments: 10 });
    b.setMaterial(mat.paint([0.88, 0.88, 0.86], 0.4));
    cylinder(b, [piv[0] - 0.014, piv[1], piv[2] + 0.075], [piv[0] + 0.014, piv[1], piv[2] + 0.075], 0.019, { segments: 18 });
    b.pop();
    // slot
    b.push().setMaterial(mat.plastic([0.01, 0.01, 0.01], 0.9));
    pushFrame(b, frame(lower.point(-0.285, 0.008, 0.0005), [1, 0, 0], [0, 1, 0]));
    rbox(b, 0, 0, 0.012, 0.085, 0, 0.0004, 0.005, 0, 3);
    b.pop(); b.pop();
  }
  // ------------------------------------------------------------------ glare shield (tapered loft) + HUD
  {
    const sec = (hw: number, yb: number, yt: number) => [[0, yt], [-hw * 0.75, yt - 0.004], [-hw, yt - 0.022], [-hw, yb], [hw, yb], [hw, yt - 0.022], [hw * 0.75, yt - 0.004]] as [number, number][];
    cb.both((b) => {
      b.setMaterial(mat.crackle([0.022, 0.022, 0.024]));
      loft(b, [
        { z: -1.985, profile: sec(0.215, 0.70, 0.79) },
        { z: -1.86, profile: sec(0.3, 0.72, 0.812) },
        { z: -1.79, profile: sec(0.335, 0.78, 0.826) },
        { z: -1.705, profile: sec(0.345, 0.815, 0.836) },
        { z: -1.69, profile: sec(0.34, 0.818, 0.832) },
      ], { segments: 1, tension: 1, smoothAngle: 35, name: 'glareshield' });
    });
    // HUD housing + combiner frame
    cb.both((b) => {
      b.setMaterial(mat.crackle([0.03, 0.03, 0.032]));
      box(b, -0.08, 0.81, -1.86, 0.08, 0.858, -1.76);
      b.setMaterial(mat.metal([0.12, 0.12, 0.13], 0.4));
      for (const s of [-1, 1]) cylinder(b, [s * 0.088, 0.855, -1.806], [s * 0.088, 1.0, -1.781], 0.004, { segments: 6 });
      cylinder(b, [-0.088, 1.0, -1.781], [0.088, 1.0, -1.781], 0.0035, { segments: 6 });
    });
    const h = cb.hudMesh = new MeshBuilder();
    h.setMaterial(mat.glass());
    pushFrame(h, frame([0, 0.9275, -1.7935], [1, 0, 0], [0, 0.985, 0.172]));
    texQuadPlain(h, -0.086, -0.0725, 0.086, 0.0725);
    h.pop();
    // HUD lens glow window on the housing top
    cb.full.push().setMaterial(mat.plastic([0.02, 0.03, 0.025], 0.1));
    box(cb.full, -0.06, 0.858, -1.83, 0.06, 0.8595, -1.78);
    cb.full.pop();
  }
  // ------------------------------------------------------------------ side consoles
  const consoleY = 0.49;
  for (const side of [-1, 1]) {
    const cx = side * 0.265;
    const pn = new Panel(cb, side < 0 ? 'consoleL' : 'consoleR', panelFrame([cx, consoleY, -1.27], 90), 0.17, 0.8, { ppm: 1100, seed: 20 + side });
    pn.cornerScrews(0.007);
    for (let i = 1; i < 5; i++) pn.hline(-0.085, 0.085, -0.4 + i * 0.16, 0.0008, '#3a3a3a');
    if (side < 0) {
      pn.label(0, 0.385, 'FLAPS', 0.0055).label(-0.05, 0.355, 'UP', 0.0045).label(-0.05, 0.325, 'T/O', 0.0045).label(-0.05, 0.29, 'LDG', 0.0045);
      pn.label(0, 0.22, 'PCL', 0.0055).label(-0.06, 0.2, 'MAX', 0.0045).label(-0.06, 0.06, 'IDLE', 0.0045).label(-0.06, 0.0, 'CUT OFF', 0.0045);
      pn.rectHole(-0.02, 0.12, 0.012, 0.18).rectHole(-0.03, 0.33, 0.01, 0.08);
      pn.label(0, -0.08, 'FUEL', 0.0055);
      switchRow(pn, -0.13, [{ u: -0.05, label: 'L PUMP', up: true }, { u: 0, label: 'R PUMP', up: true }, { u: 0.05, label: 'XFEED' }]);
      pn.label(0, -0.24, 'TRIM', 0.0055);
      switchRow(pn, -0.3, [{ u: -0.04, label: 'AIL', kind: 'knob' }, { u: 0.04, label: 'RUD', kind: 'knob' }]);
    } else {
      pn.label(0, 0.385, 'OXYGEN', 0.0055);
      switchRow(pn, 0.33, [{ u: -0.05, label: 'SUPPLY', up: true }, { u: 0, label: 'DILUTER', kind: 'knob' }, { u: 0.05, label: 'EMER' }]);
      pn.label(0, 0.21, 'LIGHTS', 0.0055);
      switchRow(pn, 0.15, [{ u: -0.05, label: 'NAV', up: true }, { u: 0, label: 'STROBE', up: true }, { u: 0.05, label: 'LDG' }]);
      switchRow(pn, 0.06, [{ u: -0.05, label: 'PANEL', kind: 'knob' }, { u: 0, label: 'FLOOD', kind: 'knob' }, { u: 0.05, label: 'CONSOLE', kind: 'knob' }]);
      pn.label(0, -0.05, 'COMM', 0.0055);
      switchRow(pn, -0.11, [{ u: -0.05, label: 'VHF 1', kind: 'knob' }, { u: 0, label: 'VHF 2', kind: 'knob' }, { u: 0.05, label: 'ICS', kind: 'knob' }]);
      pn.placard(0, -0.27, 0.15, 0.06, ['OXYGEN', 'CHECK BEFORE FLIGHT', 'EJECTION SEAT ARMED'], 0.006, { bg: '#151515', color: '#d8d8d0' });
    }
    pn.emit();
    // console side wall (inboard face) down to the floor
    cb.both((b) => {
      b.setMaterial(mat.crackle([0.024, 0.024, 0.026]));
      const xi = side * 0.18;
      box(b, Math.min(xi, xi - side * 0.006), 0.262, -1.67, Math.max(xi, xi - side * 0.006), consoleY, -0.87);
    });
  }
  // PCL (left console): hinged below the console, travels fore/aft with the actual lever position
  {
    const piv: V3 = [-0.285, 0.40, -1.39];
    const bone = leverBone(cb, 'pcl', piv, [1, 0, 0], (c) => (20 - 40 * clamp(smoothed(c, 'pcl', c.s.throttle, 0.05), 0, 1)) * DEG);
    const b = cb.full;
    b.push().setPart(bone);
    b.setMaterial(mat.metal([0.35, 0.35, 0.37], 0.35));
    cylinder(b, piv, [piv[0], 0.56, piv[2] + 0.005], 0.007, { segments: 8 });
    b.pop();
    b.push().setPart(bone).setMaterial(mat.plastic([0.03, 0.03, 0.032], 0.55));
    pushFrame(b, frame([piv[0], 0.585, piv[2] + 0.01], [0, 0, 1], [0, 1, 0]));
    rbox(b, 0, 0, 0.07, 0.05, -0.018, 0.018, 0.012, 0.004);
    b.setMaterial(mat.paint([0.6, 0.05, 0.03], 0.5));
    box(b, -0.025, 0.02, 0.018, -0.012, 0.026, 0.021);
    b.pop(); b.pop();
  }
  // flap lever
  {
    const piv: V3 = [-0.295, 0.45, -1.6];
    const bone = leverBone(cb, 'flapLever', piv, [1, 0, 0], (c) => (14 - 28 * clamp(c.s.controls?.flaps ?? 0, 0, 1)) * DEG);
    const b = cb.full;
    b.push().setPart(bone);
    b.setMaterial(mat.metal([0.55, 0.55, 0.57], 0.3));
    cylinder(b, piv, [piv[0], 0.54, piv[2]], 0.005, { segments: 8 });
    b.setMaterial(mat.paint([0.85, 0.85, 0.82], 0.5));
    pushFrame(b, frame([piv[0], 0.545, piv[2]], [0, 0, 1], [0, 1, 0]));
    rbox(b, 0, 0, 0.022, 0.012, -0.012, 0.012, 0.004, 0.002);
    b.pop(); b.pop();
  }
  // ------------------------------------------------------------------ stick, pedals, seat
  stick(cb, 'stick', [0, 0.28, -1.52], 0.34);
  pedals(cb, 'pedals', [-0.13, 0.13], 0.345, -1.655, { arm: 0.03, travel: 0.03 });
  cb.both((b, low) => {
    b.setMaterial(mat.fabric([0.06, 0.07, 0.06]));
    rbox(b.push().rotate([1, 0, 0], -Math.PI / 2), 0, 1.2, 0.4, 0.4, 0.27, 0.33, 0.03, 0.01, low ? 1 : 3);
    b.pop();
  });
  ejectionHandle(cb, [0, 0.33, -1.42], 0.11);
  // ------------------------------------------------------------------ canopy mirrors + rear bulkhead
  for (const s of [-1, 1]) {
    const c: V3 = [s * 0.18, 0.955, -1.7];
    const d = [PC21_EYE[0] - c[0], PC21_EYE[1] - c[1], PC21_EYE[2] - c[2]];
    const l = Math.hypot(d[0], d[1], d[2]);
    mirror(cb, c, [d[0] / l, d[1] / l, d[2] / l], 0.1, 0.035, [s * 0.19, 0.99, -1.712]);
  }
  const bulk = new Panel(cb, 'bulkhead', panelFrame([0, 0.56, -0.505], 0, 180), 0.69, 0.4, { ppm: 900, seed: 31, thick: 0 });
  bulk.placard(0, 0.14, 0.3, 0.05, ['DANGER  EJECTION SEAT', 'MARTIN-BAKER MK16L'], 0.012, { bg: '#c81010', color: '#ffffff' });
  bulk.placard(-0.2, -0.05, 0.16, 0.12, ['REAR COCKPIT', 'INSTRUCTOR', 'STATION'], 0.009);
  bulk.cornerScrews(0.012, 0.004);
  bulk.emit();
  return {
    id: 'pc21', full: cb.full, low: cb.low, glass: cb.glass, hudMesh: cb.hudMesh, bones: cb.bones,
    staticAtlas: cb.stat, displayAtlas: cb.disp, displays: cb.displays,
    hud: { style: { kind: 'pc21', tanHalf: Math.tan(12 * DEG), depression: 0 }, size: 1024, brightness: 1 },
    eye: PC21_EYE,
    envelope: { min: [-0.41, 0.255, -2.06], max: [0.41, 1.08, -0.3] },
    contains: pc21Contains,
    exteriorSolids: [{ min: [-0.34, 0.3, -2.02], max: [0.34, 0.64, -1.72] }],
    ao: [0.26, 0.56, -1.69, 0.375],
    aoPlane: { normal: main.normal, point: main.point(0, 0, 0) },
    defaultHeadPitch: -6 * DEG,
    flood: [[-0.3, 1.0, -1.25], [0.3, 1.0, -1.25], [0, 0.95, -1.55]],
    floodColor: [0.95, 0.97, 1.0],
    backlightColor: [0.92, 0.95, 1.0],
    hideExteriorParts: ['stickFront'],
    viewPoints: [['pfd', main.point(0, -0.038, 0.01)], ['map', main.point(-0.2, -0.008, 0.01)], ['eng', main.point(0.2, -0.008, 0.01)], ['hud', [0, 0.93, -1.79]], ['ufcp', main.point(0, 0.113, 0.01)]],
  };
}

/** Untextured quad facing +Z (HUD combiner: the HUD shader computes its own lookup). */
function texQuadPlain(b: CockpitBuilder['full'], x0: number, y0: number, x1: number, y1: number) {
  const a = b.vertex(x0, y0, 0, 0, 0, 1, 0, 1), c = b.vertex(x1, y0, 0, 0, 0, 1, 1, 1), d = b.vertex(x1, y1, 0, 0, 0, 1, 1, 0), e = b.vertex(x0, y1, 0, 0, 0, 1, 0, 0);
  b.tri(a, c, d); b.tri(a, d, e);
}
