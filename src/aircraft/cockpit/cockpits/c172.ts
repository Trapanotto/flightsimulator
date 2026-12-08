// Cessna 172S cockpit (and the amphibian 'c172f': gear advisory lights, gear selector, water-rudder handle).
// Six-pack (ASI with V-speed arcs, AI, altimeter with Kollsman window, TC with ball, DG, VSI), tach with hour
// meter, dual-needle engine cluster, CDI, clock, wet compass on the windscreen centre, avionics stack (audio,
// GPS with map, NAV/COM, transponder, autopilot), annunciators, two yokes, throttle/mixture plungers, flap
// lever, floor trim wheel + indicator, fuel selector, pedals, switch row + circuit breakers, door panels,
// sun visors, headset on the right yoke, checklist card, Hobbs meter.
// Fitted to src/aircraft/models/c172.ts: the exterior panel / glare-shield blocks live in the part 'flightDeck' and
// are hidden in first person, so the panel face sits at z −0.975 (firewall −1.06) and its top follows the
// windshield (chamfered corners); slim 2–3 cm glare-shield lip; windshield from z −1.05, door z −0.93…0.12,
// floor y −0.45. Eye (sim) [−0.25, 0.59, −0.38]: six-pack 25…34° below the horizontal, glare-shield edge ≈ 16°,
// so with DEFAULT_HEAD_PITCH (−8°) and a ≥ 60° vertical field of view horizon and six-pack are visible together.
import { loft } from '../../lib/loft';
import { cylinder, sphere, torus, tube } from '../../lib/primitives';
import type { RGB } from '../../lib/meshBuilder';
import { mHinge, mMul, mTranslation, type V3 } from '../../lib/xform';
import {
  paintAltimeter, paintAsiC172, paintAttitudeCard, paintAttitudeRing, paintCdiFace, paintCluster, paintCompassRose,
  paintCompassStrip, paintDGOverlay, paintFlapIndicator, paintKollsman, paintTach, paintTurnCoordinator, paintVsi,
} from '../dials';
import { drawAudioPanel, drawAutopilot, drawC172Annunciator, drawClock, drawGearAdvisory, drawGPS, drawHobbs, drawNavCom, drawTachHours, drawTransponder } from '../displays/c172';
import { box, CockpitBuilder, displayUnit, frame, glassRect, knob, mat, Panel, panelFrame, pushFrame, rbox, roundGauge, switchRow, texDisc, texQuad } from '../geom';
import { dialAngle, vsiAngle, wrap180, DEG2RAD } from '../instruments';
import type { CockpitDef } from '../model';
import { attitudeIndicator, clamp, DEG, dialGauge, leverBone, pedals, slideBone, smoothed } from './common';

export const C172_EYE: V3 = [-0.25, 0.59, -0.38];
/** Recommended default head pitch for the cockpit camera (rad). */
export const C172_HEAD_PITCH = -8 * DEG;
/** Instrument panel face plane z and centre height / size (body). */
const PZ = -0.975, PY = 0.1, PW = 0.966, PH = 0.6;
/** Panel-local v for an absolute body height y. */
const V = (y: number) => y - PY;
/** Control-column height and wheel hub position (aft of the panel, so the horns show at the bottom of the view). */
const YOKE_Y = 0.1, YOKE_Z = -0.8;
const BELT = 0.22, ROOF = 0.79;
const yA = (z: number) => BELT + Math.max(0, z + 0.95) * ((ROOF + 0.01 - BELT) / 0.49);
const yT = (z: number) => 0.44 + ((z + 1.05) * (0.84 - 0.44)) / 0.58;
const aPillarZ = (y: number) => -0.95 + ((y - BELT) * 0.49) / (ROOF + 0.01 - BELT);

/** Conservative interior test for the exterior cabin. */
export function c172Contains(p: V3): boolean {
  const [x, y, z] = p;
  if (z < -1.06 || z > 0.2 || y < -0.452 || y > ROOF - 0.005) return false;
  if (y <= BELT) {
    if (z < -1.012 && y > -0.2) return false; // firewall / avionics shelf behind the panel
    return Math.abs(x) <= (y < -0.3 ? 0.49 : 0.5);
  }
  if (z >= aPillarZ(y)) return Math.abs(x) <= 0.51 - 0.07 * (y - BELT);
  // windshield superellipse (exponent 2.4)
  const sill = yA(z), top = yT(z);
  if (y >= top) return false;
  const hw = z < -0.98 ? 0.5 : 0.505;
  const ry = Math.max(0, (y - sill) / (top - sill));
  return Math.abs(x) <= hw * Math.pow(1 - Math.pow(ry, 2.4), 1 / 2.4);
}

export function buildC172Cockpit(floats: boolean): CockpitDef {
  const cb = new CockpitBuilder(4096, 3072, 2048, 1024);
  const id = floats ? 'c172f' : 'c172';
  // ------------------------------------------------------------------ instrument panel
  // face clipped to the windshield: full width up to y 0.30, chamfer to ±0.40 at the top edge (y 0.39)
  const hw = PW / 2, top0 = 0.39 - PY, cham = 0.3 - PY;
  const P = new Panel(cb, 'panel', frame([0, PY, PZ], [1, 0, 0], [0, 1, 0]), PW, PH, {
    ppm: 2000, seed: 71, color: [24, 24, 25], wear: 1.2, thick: 0,
    outline: [[-hw, -PH / 2], [hw, -PH / 2], [hw, cham], [0.4, top0], [-0.4, top0], [-hw, cham]],
  });
  for (const [u, v] of [[-0.47, -0.285], [0.47, -0.285], [-0.47, cham - 0.015], [0.47, cham - 0.015], [-0.39, top0 - 0.012], [0.39, top0 - 0.012]] as [number, number][]) P.screw(u, v, 0.003);
  // subtle moulded frame around the flight-instrument group
  P.outline(-0.26, V(0.285), 0.33, 0.215, 0.0012, '#2e2e30', false);
  const R = 0.041;
  // V-speeds (kt) from the sim info used for the ASI arcs
  const vs0 = floats ? 50 : 48, vs = floats ? 55 : 53;
  const asi = cb.staticRect('c172.asi', 512, 512, paintAsiC172(vs0, vs, 85, 129, 163));
  const alt = cb.staticRect('c172.alt', 512, 512, paintAltimeter);
  const kol = cb.staticRect('c172.kollsman', 256, 64, paintKollsman);
  const tc = cb.staticRect('c172.tc', 512, 512, paintTurnCoordinator);
  const rose = cb.staticRect('c172.rose', 512, 512, (ctx, w) => paintCompassRose(ctx, w));
  const dgo = cb.staticRect('c172.dgOverlay', 512, 512, paintDGOverlay);
  const vsi = cb.staticRect('c172.vsi', 512, 512, paintVsi(2000, 170, 100, 'VERTICAL SPEED', '100 FEET PER MIN'));
  const card = cb.staticRect('c172.aiCard', 256, 512, paintAttitudeCard);
  const ring = cb.staticRect('c172.aiRing', 512, 512, paintAttitudeRing);
  const tach = cb.staticRect('c172.tach', 512, 512, paintTach);
  const cdi = cb.staticRect('c172.cdi', 512, 512, paintCdiFace);
  const cdiRose = cb.staticRect('c172.cdiRose', 384, 384, (ctx, w) => paintCompassRose(ctx, w));
  // ---- six-pack (u = body x, v = body y − 0.055)
  const top = V(0.335), bot = V(0.235), c1 = -0.36, c2 = -0.26, c3 = -0.16;
  dialGauge(P, 'asi', c1, top, R, asi, [[(c) => dialAngle(c.inst.iasKt, [[0, 0], [40, 28], [200, 338], [210, 345]]), 0.82, 0.075]]);
  attitudeIndicator(P, 'ai', c2, top, R, card, ring);
  const ga = dialGauge(P, 'alt', c3, top, R, alt, [
    [(c) => c.inst.altPtr.tenThousands, 0.92, 0.025],
    [(c) => c.inst.altPtr.thousands, 0.55, 0.1],
    [(c) => c.inst.altPtr.hundreds, 0.85, 0.065],
  ]);
  // Kollsman drum behind the window
  P.push(cb.full); cb.full.setMaterial(mat.tex(false, 0.5));
  texQuad(cb.full, c3 + 0.32 * R, top - 0.09 * R, c3 + 0.72 * R, top + 0.09 * R, ga.faceZ - 0.0015, kol);
  cb.full.pop();
  // turn coordinator: rotating airplane + ball in the inclinometer tube
  {
    roundGauge(P, c1, bot, R, tc, { depth: 0.012 });
    const ctr = P.point(c1, bot, 0);
    const plane = cb.bone('tc.plane', (c, out) => { mHinge(out, ctr, P.normal, -c.inst.tcAngle); });
    const b = cb.full;
    P.push(b);
    b.setPart(plane).setMaterial(mat.paint([0.93, 0.93, 0.9], 0.5));
    b.push().translate(c1, bot - 0.04 * R, -0.0085);
    box(b, -0.7 * R, -0.03 * R, 0, 0.7 * R, 0.03 * R, 0.001);
    box(b, -0.05 * R, -0.03 * R, 0, 0.05 * R, 0.25 * R, 0.001);
    box(b, -0.2 * R, 0.18 * R, 0, 0.2 * R, 0.23 * R, 0.001);
    sphere(b, [0, 0, 0.001], 0.1 * R, 10);
    b.pop();
    // inclinometer: glass tube arc + black ball rolling on an arc of radius 1.5R centred above the dial
    const arcC: V3 = [c1, bot - 0.42 * R + 1.5 * R, -0.006];
    b.setPart(0).setMaterial({ color: [0.55, 0.6, 0.55], roughness: 0.1, metallic: 0, emissive: 0, livery: 0 });
    const path: V3[] = [];
    for (let i = -6; i <= 6; i++) { const a = (i / 6) * 16 * DEG; path.push([arcC[0] + Math.sin(a) * 1.5 * R, arcC[1] - Math.cos(a) * 1.5 * R, arcC[2]]); }
    tube(b, path, 0.075 * R, { segments: 10, caps: 'round' });
    b.pop();
    const ballC = P.point(arcC[0], arcC[1], arcC[2]);
    const ball = cb.bone('tc.ball', (c, out) => { mHinge(out, ballC, P.normal, c.inst.ball.x); });
    P.push(b);
    b.setPart(ball).setMaterial(mat.plastic([0.01, 0.01, 0.01], 0.2));
    sphere(b, [arcC[0], arcC[1] - 1.5 * R, arcC[2]], 0.06 * R, 10);
    b.setPart(0);
    b.pop();
  }
  // directional gyro: rotating card + fixed overlay
  {
    roundGauge(P, c2, bot, R, null, { depth: 0.012 });
    const ctr = P.point(c2, bot, 0);
    const bone = cb.bone('dg.card', (c, out) => { mHinge(out, ctr, P.normal, c.inst.dg * DEG2RAD); });
    const b = cb.full;
    P.push(b);
    b.setMaterial(mat.plastic([0.012, 0.012, 0.013], 0.6));
    texDiscPlain(b, c2, bot, -0.0121, R);
    b.setPart(bone).setMaterial(mat.tex(false, 0.5));
    texDisc(b, c2, bot, -0.008, R * 0.9, rose, 40);
    b.setPart(0);
    texDisc(b, c2, bot, -0.005, R, dgo, 40);
    knob(b, c2 - 0.75 * R, bot - 0.85 * R, 0.0, 0.007, 0.01);
    b.pop();
  }
  dialGauge(P, 'vsi', c3, bot, R, vsi, [[(c) => vsiAngle(c.inst.vsiFpm, 2000, 170), 0.82, 0.075]]);
  // tach with hour meter (drum counter behind the face window)
  const tachHours = cb.display('c172.tachHours', 192, 48, drawTachHours, 1);
  const tachV = V(0.135);
  const gt = dialGauge(P, 'tach', c1, tachV, 0.036, tach, [[(c) => dialAngle(c.inst.eng.rpm, [[0, -135], [3500, 135]]), 0.82, 0.075]]);
  P.push(cb.full); cb.full.setMaterial(mat.displayLit());
  texQuad(cb.full, c1 - 0.32 * 0.036, tachV - 0.42 * 0.036, c1 + 0.32 * 0.036, tachV - 0.24 * 0.036, gt.faceZ - 0.0015, tachHours);
  cb.full.pop();
  // CDI (OBS card + face overlay + deviation bar) and clock
  {
    const u = -0.06, v = top, r = 0.037;
    roundGauge(P, u, v, r, cdiRose, { depth: 0.012 });
    const b = cb.full;
    P.push(b);
    b.setMaterial(mat.tex(false, 0.5));
    texDisc(b, u, v, -0.006, r * 0.95, cdi, 40);
    b.pop();
    const piv = P.point(u, v + 0.75 * r, 0);
    const bar = cb.bone('cdi.bar', (c, out) => {
      const dev = clamp(wrap180(c.inst.brgNearest - c.inst.trackTrue) / 10, -1, 1);
      mHinge(out, piv, P.normal, smoothed(c, 'cdi', dev, 0.8) * 14 * DEG);
    });
    P.push(b);
    b.setPart(bar).setMaterial(mat.paint([0.93, 0.93, 0.9], 0.5));
    box(b, u - 0.012 * r * 2, v - 0.75 * r, -0.0045, u + 0.012 * r * 2, v + 0.75 * r, -0.004);
    b.setPart(0);
    b.pop();
    const clock = cb.display('c172.clock', 256, 128, drawClock, 2);
    displayUnit(cb, frame(P.point(-0.06, bot, 0.004), [1, 0, 0], [0, 1, 0]), 0.075, 0.042, [0.064, 0.032], clock, { depth: 0.012 });
    P.label(-0.06, bot + 0.04, 'CLOCK / OAT', 0.0048);
    // Hobbs meter below the DG / VSI
    const hobbs = cb.display('c172.hobbs', 192, 48, drawHobbs, 1);
    displayUnit(cb, frame(P.point(-0.21, V(0.15), 0.004), [1, 0, 0], [0, 1, 0]), 0.07, 0.026, [0.058, 0.016], hobbs, { depth: 0.01, lit: 'counter' });
    P.label(-0.21, V(0.172), 'HOURS', 0.0042);
  }
  // engine cluster (left column, 4 dual-needle faces)
  {
    const u = -0.45, w = 0.072, h = 0.045;
    const fuelFrac = (c: { s: { fuelCapacity: number }; inst: { eng: { fuelLKg: number; fuelRKg: number } } }, right: boolean) =>
      clamp((right ? c.inst.eng.fuelRKg : c.inst.eng.fuelLKg) / Math.max(1, c.s.fuelCapacity / 2), 0, 1);
    const specs: [string, Parameters<typeof paintCluster>, (c: import('../model').CockpitAnimCtx) => number, (c: import('../model').CockpitAnimCtx) => number][] = [
      ['fuel', [{ title: 'FUEL QTY L', labels: ['0', '', '10', '', '24'], arcs: [[0, 0.08, '#e01010']] }, { title: 'R GAL', labels: ['0', '', '10', '', '24'], arcs: [[0, 0.08, '#e01010']] }],
        (c) => fuelFrac(c, false), (c) => fuelFrac(c, true)],
      ['egt', [{ title: 'EGT', labels: ['', '', '', '', ''], arcs: [] }, { title: 'FUEL FLOW', labels: ['0', '', '10', '', '20'], arcs: [[0.2, 0.55, '#18b030']] }],
        (c) => c.inst.eng.egtNorm, (c) => c.inst.eng.ffGph / 20],
      ['oil', [{ title: 'OIL TEMP', labels: ['100', '', '', '', '250'], arcs: [[0.0, 0.57, '#18b030'], [0.98, 1, '#e01010']] }, { title: 'OIL PRESS', labels: ['0', '', '', '', '115'], arcs: [[0.43, 0.78, '#18b030'], [0.0, 0.17, '#e01010'], [0.98, 1, '#e01010']] }],
        (c) => (c.inst.eng.oilTempC * 1.8 + 32 - 100) / 150, (c) => c.inst.eng.oilPsi / 115],
      ['vac', [{ title: 'VAC', labels: ['3', '', '5', '', '7'], arcs: [[0.38, 0.63, '#18b030']] }, { title: 'AMPS', labels: ['-60', '', '0', '', '+60'], arcs: [] }],
        (c) => (c.inst.eng.vacuumInHg - 3) / 4, (c) => (c.inst.eng.amps + 60) / 120],
    ];
    specs.forEach(([name, args, fl, fr], k) => {
      const v = V(0.265) - k * 0.055;
      const face = cb.staticRect('c172.cl.' + name, 512, 320, paintCluster(...args));
      P.rectHole(u, v, w, h);
      const b = cb.full;
      cb.both((bb, low) => {
        P.push(bb);
        bb.setMaterial(mat.plastic([0.02, 0.02, 0.022], 0.6));
        box(bb, u - w / 2, v - h / 2, -0.008, u + w / 2, v + h / 2, -0.0079);
        bb.setMaterial(mat.tex(false, 0.5));
        texQuad(bb, u - w / 2, v - h / 2, u + w / 2, v + h / 2, -0.0078, face);
        if (!low) {
          bb.setMaterial(mat.plastic([0.02, 0.02, 0.022], 0.6));
          box(bb, u - w / 2, v - h / 2, -0.008, u - w / 2 + 0.0008, v + h / 2, 0);
          box(bb, u + w / 2 - 0.0008, v - h / 2, -0.008, u + w / 2, v + h / 2, 0);
        }
        bb.pop();
      });
      P.push(cb.glass); cb.glass.setMaterial(mat.glass()); glassRect(cb.glass, u - w / 2, v - h / 2, u + w / 2, v + h / 2, -0.002); cb.glass.pop();
      // needles: left pivot at 6 % of the width, right at 94 %; angle 135° − 90°·f (left) / 225° + 90°·f (right)
      const pv = v + h / 2 - 0.62 * h;
      for (const [side, f] of [[-1, fl], [1, fr]] as [number, (c: import('../model').CockpitAnimCtx) => number][]) {
        const pu = u - w / 2 + (side < 0 ? 0.06 : 0.94) * w;
        const ctr = P.point(pu, pv, 0);
        const bone = cb.bone(`cl.${name}.${side < 0 ? 'l' : 'r'}`, (c, out) => {
          const t = clamp(smoothed(c, `cl.${name}${side}`, f(c), 0.6), -0.03, 1.03);
          const ang = (side < 0 ? 135 - 90 * t : 225 + 90 * t) * DEG;
          mHinge(out, ctr, P.normal, -ang);
        });
        P.push(b);
        b.setPart(bone).setMaterial(mat.paint([0.95, 0.95, 0.92], 0.45));
        b.push().translate(pu, pv, -0.006);
        box(b, -0.0007, 0, 0, 0.0007, h * 0.5, 0.0006);
        b.pop();
        b.setPart(0).setMaterial(mat.plastic([0.02, 0.02, 0.02], 0.4));
        cylinder(b, [pu, pv, -0.007], [pu, pv, -0.005], 0.0022, { segments: 8 });
        b.pop();
      }
    });
  }
  // annunciator + avionics stack
  {
    const an = cb.display('c172.annun', 384, 96, drawC172Annunciator, 6);
    displayUnit(cb, frame(P.point(0.3, V(0.35), 0.004), [1, 0, 0], [0, 1, 0]), 0.2, 0.03, [0.19, 0.026], an, { depth: 0.01, lit: 'lamp' });
    const stack: [string, number, number, number, number, typeof drawGPS, number, 'display' | 'lamp'][] = [
      ['c172.audio', V(0.35), 0.03, 512, 64, drawAudioPanel, 2, 'display'],
      ['c172.gps', V(0.265), 0.11, 384, 240, drawGPS, 12, 'display'],
      ['c172.navcom', V(0.175), 0.05, 512, 96, drawNavCom, 2, 'display'],
      ['c172.xpdr', V(0.115), 0.045, 256, 64, drawTransponder, 4, 'display'],
      ['c172.ap', V(0.06), 0.04, 256, 64, drawAutopilot, 4, 'display'],
    ];
    for (const [name, v, h, pw, ph, paint, hz, lit] of stack) {
      const rect = cb.display(name, pw, ph, paint, hz);
      const aw = name === 'c172.gps' ? 0.1 : 0.11, ah = name === 'c172.gps' ? 0.075 : h * 0.6;
      displayUnit(cb, frame(P.point(0.1, v, 0.004), [1, 0, 0], [0, 1, 0]), 0.16, h - 0.002, [aw, Math.min(ah, aw * (ph / pw) * 1.0)], rect, { depth: 0.03, lit, color: [0.045, 0.045, 0.05] });
      if (name !== 'c172.audio') {
        const b = cb.full; P.push(b);
        knob(b, 0.1 - 0.068, v - h * 0.22, 0.004, 0.006, 0.012);
        knob(b, 0.1 + 0.068, v - h * 0.22, 0.004, 0.006, 0.012);
        b.pop();
      }
    }
  }
  // labels, placards, switch row, circuit breakers
  P.placard(0.3, V(0.2), 0.2, 0.06, ['THIS AIRPLANE MUST BE OPERATED IN THE NORMAL OR UTILITY', 'CATEGORY IN COMPLIANCE WITH THE OPERATING LIMITATIONS', 'STATED IN THE FORM OF PLACARDS, MARKINGS AND MANUALS.', 'NO ACROBATIC MANEUVERS INCLUDING SPINS APPROVED'], 0.0032, { bg: '#1c1c1c', align: 'left' });
  P.placard(0.3, V(0.145), 0.2, 0.035, ['MANEUVERING SPEED 105 KIAS', 'FLAPS 10° 110 KIAS · 10–30° 85 KIAS'], 0.0036, { bg: '#1c1c1c', align: 'left' });
  // glove box (map compartment) with a latch
  P.outline(0.37, V(0.02), 0.18, 0.1, 0.0012, '#2c2c2c', false).label(0.37, V(0.055), 'MAP', 0.0065, { backlit: false, color: '#6a6a6a' });
  P.fillRect(0.37, V(-0.01), 0.03, 0.007, '#3a3a3c');
  // electrical switches: rocker/toggle row; the light switches follow the aircraft state (LIGHT_SWITCHES by label)
  const swV = V(-0.075);
  switchRow(P, swV, [
    { u: -0.46, label: 'BAT', up: true }, { u: -0.43, label: 'ALT', up: true }, { u: -0.39, label: 'AVN 1', up: true }, { u: -0.36, label: 'AVN 2', up: true },
    { u: -0.32, label: 'BCN' }, { u: -0.29, label: 'LAND' }, { u: -0.26, label: 'TAXI' }, { u: -0.23, label: 'NAV' }, { u: -0.2, label: 'STROBE' },
  ], 0.0044);
  P.label(-0.445, swV + 0.026, 'MASTER', 0.004).label(-0.375, swV + 0.026, 'AVIONICS', 0.004).label(-0.26, swV + 0.026, 'LIGHTS', 0.004);
  P.hline(-0.335, -0.185, swV + 0.022, 0.0008, '#bdbdb6');
  P.label(-0.44, V(-0.145), 'MAGNETOS', 0.0044).label(-0.16, V(-0.145), 'PANEL LT', 0.0042);
  for (const [i, t] of ['OFF', 'R', 'L', 'BOTH', 'START'].entries()) { const a = (-60 + i * 30) * DEG; P.label(-0.44 + Math.sin(a) * 0.027, V(-0.17) + Math.cos(a) * 0.027, t, 0.003); }
  {
    const b = cb.full; P.push(b);
    knob(b, -0.44, V(-0.17), 0, 0.011, 0.016, 12);
    knob(b, -0.16, V(-0.17), 0, 0.007, 0.01);
    // circuit breakers: 2 rows
    for (let r = 0; r < 2; r++) for (let i = 0; i < 9; i++) {
      const u = 0.225 + i * 0.03, v = V(-0.13) - r * 0.035;
      b.setMaterial(mat.plastic([0.07, 0.07, 0.075], 0.4));
      cylinder(b, [u, v, 0], [u, v, 0.006], 0.0045, { segments: 6 });
      b.setMaterial(mat.paint([0.85, 0.85, 0.82], 0.5));
      cylinder(b, [u, v, 0.006], [u, v, 0.009], 0.003, { segments: 8 });
      P.label(u, v + 0.012, ['FLAP', 'INST', 'AVN', 'FUEL', 'NAV', 'COM', 'XPDR', 'AP', 'GPS', 'ALT FLD', 'WARN', 'PITOT', 'LDG', 'TAXI', 'BCN', 'STRB', 'CABIN', 'ELT'][r * 9 + i], 0.0028);
    }
    b.pop();
  }
  P.label(0.345, V(-0.11), 'CIRCUIT BREAKERS', 0.0042);
  // yoke shaft holes (rubber boots modelled below) + flap / throttle placards
  for (const x of [-0.25, 0.25]) P.paint((ctx, X, Y, S) => { ctx.strokeStyle = '#3a3a3a'; ctx.lineWidth = S(0.002); ctx.beginPath(); ctx.arc(X(x), Y(V(YOKE_Y)), S(0.019), 0, Math.PI * 2); ctx.stroke(); });
  P.label(-0.02, V(-0.155), 'THROTTLE', 0.0042).label(0.05, V(-0.155), 'MIXTURE', 0.0042);
  P.rectHole(0.14, V(-0.11), 0.008, 0.075);
  const flapScale = cb.staticRect('c172.flapScale', 128, 256, paintFlapIndicator);
  P.push(cb.full); cb.full.setMaterial(mat.tex(false, 0.5)); texQuad(cb.full, 0.147, V(-0.145), 0.18, V(-0.075), 0.0004, flapScale); cb.full.pop();
  P.label(0.155, V(-0.065), 'FLAPS', 0.0046);
  P.label(-0.33, V(-0.175), 'PARK BRAKE', 0.0038);
  // ---- c172f: gear advisory lights + gear selector
  if (floats) {
    const ga2 = cb.display('c172f.gearAdv', 320, 64, drawGearAdvisory, 6);
    displayUnit(cb, frame(P.point(0.3, V(0.31), 0.004), [1, 0, 0], [0, 1, 0]), 0.2, 0.04, [0.19, 0.036], ga2, { depth: 0.01, lit: 'lamp' });
    P.label(0.43, V(0.275), 'GEAR', 0.005).label(0.43, V(0.255), 'UP', 0.0044).label(0.43, V(0.205), 'DOWN', 0.0044);
    const piv = P.point(0.43, V(0.23), 0);
    const bone = leverBone(cb, 'gearSel', piv, [1, 0, 0], (c) => smoothed(c, 'gsel', (c.s.controls?.gearDown ?? true) ? 0.5 : -0.5, 0.15));
    const b = cb.full;
    b.push().setPart(bone).setMaterial(mat.metal([0.6, 0.6, 0.62], 0.3));
    cylinder(b, piv, [piv[0], piv[1], piv[2] + 0.04], 0.004, { segments: 8 });
    b.setMaterial(mat.paint([0.85, 0.85, 0.82], 0.4));
    cylinder(b, [piv[0] - 0.01, piv[1], piv[2] + 0.04], [piv[0] + 0.01, piv[1], piv[2] + 0.04], 0.012, { segments: 14 });
    b.pop();
  }
  P.emit();
  // ------------------------------------------------------------------ throttle / mixture / flap lever
  {
    const n = P.normal;
    const plunger = (name: string, u: number, col: RGB, out: (c: import('../model').CockpitAnimCtx) => number, ribbed: boolean) => {
      const bone = slideBone(cb, name, n, (c) => out(c));
      const b = cb.full;
      b.push().setPart(bone);
      P.push(b);
      b.setMaterial(mat.metal([0.75, 0.75, 0.77], 0.25));
      const pv = V(-0.115);
      cylinder(b, [u, pv, -0.03], [u, pv, 0.02], 0.004, { segments: 8 });
      b.setMaterial(mat.plastic(col, 0.45));
      if (ribbed) knob(b, u, pv, 0.02, 0.013, 0.022, 14, false);
      else sphereKnob(b, u, pv, 0.02);
      b.pop(); b.pop();
      // bezel ring
      P.push(cb.full); cb.full.setMaterial(mat.metal([0.4, 0.4, 0.42], 0.35)); cylinder(cb.full, [u, pv, 0], [u, pv, 0.004], 0.008, { segments: 12 }); cb.full.pop();
    };
    plunger('throttle', -0.02, [0.03, 0.03, 0.03], (c) => (1 - clamp(smoothed(c, 'thr', c.s.throttle, 0.05), 0, 1)) * 0.065, false);
    plunger('mixture', 0.05, [0.55, 0.03, 0.02], (c) => smoothed(c, 'mix', (c.s.controls?.engineOn ?? true) ? 0 : 0.07, 0.3), true);
    // flap lever: slides down the slot with the selected flap setting, white tab handle
    const fb = slideBone(cb, 'flapLever', P.up, (c) => -0.065 * clamp(c.s.controls?.flaps ?? 0, 0, 1));
    const b = cb.full;
    b.push().setPart(fb);
    P.push(b);
    b.setMaterial(mat.metal([0.5, 0.5, 0.52], 0.3));
    box(b, 0.138, V(-0.079), -0.01, 0.142, V(-0.073), 0.018);
    b.setMaterial(mat.paint([0.92, 0.92, 0.9], 0.45));
    rbox(b, 0.14, V(-0.076), 0.024, 0.012, 0.016, 0.03, 0.003, 0.0012);
    b.pop(); b.pop();
    // parking brake: T-handle below the panel, pulled out while the parking brake is set
    const pb = slideBone(cb, 'parkBrake', n, (c) => smoothed(c, 'pbrk', c.s.controls?.parkingBrake ? 0.028 : 0, 0.06));
    b.push().setPart(pb);
    P.push(b);
    b.setMaterial(mat.metal([0.7, 0.7, 0.72], 0.25));
    cylinder(b, [-0.33, V(-0.19), -0.03], [-0.33, V(-0.19), 0.012], 0.0035, { segments: 8 });
    b.setMaterial(mat.plastic([0.05, 0.05, 0.055], 0.45));
    rbox(b, -0.33, V(-0.19), 0.05, 0.014, 0.012, 0.02, 0.004, 0.0015);
    b.pop(); b.pop();
    P.push(cb.full); cb.full.setMaterial(mat.metal([0.35, 0.35, 0.37], 0.35)); cylinder(cb.full, [-0.33, V(-0.19), 0], [-0.33, V(-0.19), 0.005], 0.007, { segments: 12 }); cb.full.pop();
  }
  // ------------------------------------------------------------------ glare shield + wet compass
  {
    const sec = (hw: number, yb: number, yt: number) => [[0, yt], [-hw * 0.8, yt - 0.003], [-hw, yt - 0.015], [-hw, yb], [hw, yb], [hw, yt - 0.015], [hw * 0.8, yt - 0.003]] as [number, number][];
    // slim padded lip (2–3 cm) over the panel top edge, following the windshield; underside closes onto the panel
    cb.both((b) => {
      b.setMaterial(mat.crackle([0.02, 0.02, 0.021]));
      loft(b, [
        { z: -1.0, profile: sec(0.33, 0.388, 0.405) },
        { z: -0.975, profile: sec(0.365, 0.388, 0.414) },
        { z: -0.955, profile: sec(0.39, 0.388, 0.42) },
        { z: -0.94, profile: sec(0.4, 0.395, 0.42) },
        { z: -0.932, profile: sec(0.395, 0.402, 0.415) },
      ], { segments: 1, tension: 1, smoothAngle: 35, name: 'glareshield' });
    });
    // compass housing (front face textured with a window), drum card on tilt + heading bones
    const C: V3 = [0, 0.442, -0.955];
    const faceTex = cb.staticRect('c172.compassFace', 256, 192, (ctx, w, h) => {
      ctx.save(); ctx.globalCompositeOperation = 'copy'; ctx.fillStyle = 'rgba(18,18,19,0.6)'; ctx.fillRect(-6, -6, w + 12, h + 12); ctx.restore();
      ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.beginPath(); ctx.ellipse(w / 2, h * 0.52, w * 0.36, h * 0.3, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      ctx.fillStyle = '#f0f0e8'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('AIRPATH', w / 2, h * 0.13);
      ctx.fillStyle = '#e88010'; ctx.fillRect(w / 2 - 2, h * 0.2, 4, h * 0.64);
    });
    cb.both((b) => {
      b.setMaterial(mat.plastic([0.03, 0.03, 0.032], 0.5));
      box(b, -0.028, 0.422, -0.982, 0.028, 0.462, -0.932);
      b.setMaterial(mat.metal([0.25, 0.25, 0.26], 0.4));
      box(b, -0.004, 0.462, -0.968, 0.004, 0.474, -0.948);
    });
    pushFrame(cb.full, frame([0, 0.442, -0.9315], [1, 0, 0], [0, 1, 0]));
    cb.full.setMaterial(mat.tex(false, 0.5));
    texQuad(cb.full, -0.027, -0.02, 0.027, 0.02, 0, faceTex);
    cb.full.pop();
    pushFrame(cb.glass, frame([0, 0.442, -0.9318], [1, 0, 0], [0, 1, 0])); cb.glass.setMaterial(mat.glass()); glassRect(cb.glass, -0.02, -0.012, 0.02, 0.012, 0); cb.glass.pop();
    const tA = new Float64Array(16), tB = new Float64Array(16);
    const tilt = cb.bone('compass.tilt', (c, out) => {
      mHinge(tA, C, [0, 0, 1], -c.inst.compassTiltRoll * 0.6);
      mHinge(tB, C, [1, 0, 0], c.inst.compassTiltPitch * 0.6);
      mMul(out, tA, tB);
    });
    const drum = cb.bone('compass.card', (c, out) => { mHinge(out, C, [0, 1, 0], c.inst.compass.x * DEG2RAD); }, tilt);
    const strip = cb.staticRect('c172.compassStrip', 1024, 64, paintCompassStrip);
    const b = cb.full;
    b.push().setPart(drum).setMaterial(mat.tex(false, 0.5));
    const rr = 0.017, hh = 0.0065, n = 48;
    const ids: number[][] = [];
    for (let i = 0; i <= n; i++) {
      const th = (i / n) * Math.PI * 2;
      // heading H − θ appears at θ (front = θ 0): u = (−θ/2π) mod 1
      const u = strip.u0 + (strip.u1 - strip.u0) * (1 - i / n);
      const x = Math.sin(th) * rr, z = Math.cos(th) * rr;
      ids.push([b.vertex(C[0] + x, C[1] - hh, C[2] + z, Math.sin(th), 0, Math.cos(th), u, strip.v1), b.vertex(C[0] + x, C[1] + hh, C[2] + z, Math.sin(th), 0, Math.cos(th), u, strip.v0)]);
    }
    for (let i = 0; i < n; i++) b.quad(ids[i][0], ids[i + 1][0], ids[i + 1][1], ids[i][1]);
    b.pop();
  }
  // ------------------------------------------------------------------ yokes (shaft through the panel, wheel rotates with roll, slides with pitch)
  {
    const tA = new Float64Array(16), tB = new Float64Array(16);
    const checklist = cb.staticRect('c172.checklist', 256, 320, (ctx, w, h) => {
      ctx.save(); ctx.globalCompositeOperation = 'copy'; ctx.fillStyle = 'rgba(238,236,224,0.6)'; ctx.fillRect(-6, -6, w + 12, h + 12); ctx.restore();
      ctx.fillStyle = '#101010'; ctx.font = 'bold 20px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('BEFORE TAKEOFF', w / 2, 26);
      ctx.font = '13px sans-serif'; ctx.textAlign = 'left';
      ['PARKING BRAKE ........ SET', 'FLIGHT CONTROLS .... FREE', 'FUEL SELECTOR ...... BOTH', 'MIXTURE .............. RICH', 'ELEVATOR TRIM ..... T/O', 'THROTTLE ........ 1800 RPM', 'MAGNETOS ............ CHECK', 'SUCTION ............. CHECK', 'ENGINE INST ........ CHECK', 'FLAPS ........... 0°–10°', 'STROBES ............... ON', 'DOORS ................ LATCHED'].forEach((l, i) => ctx.fillText(l, 12, 56 + i * 21));
    });
    for (const [k, x] of [[0, -0.25], [1, 0.25]] as [number, number][]) {
      const hub: V3 = [x, YOKE_Y, YOKE_Z];
      const bone = cb.bone(k === 0 ? 'yokeL' : 'yokeR', (c, out) => {
        const p = smoothed(c, 'yk.p', clamp(c.s.controls?.pitch ?? 0, -1, 1), 0.07);
        const r = smoothed(c, 'yk.r', clamp(c.s.controls?.roll ?? 0, -1, 1), 0.07);
        mTranslation(tA, 0, 0, p * 0.075);
        mHinge(tB, hub, [0, 0, 1], -r * 42 * DEG);
        mMul(out, tA, tB);
      });
      const b = cb.full;
      b.push().setPart(bone);
      b.setMaterial(mat.metal([0.8, 0.8, 0.82], 0.18));
      cylinder(b, [x, YOKE_Y, PZ - 0.02], [x, YOKE_Y, hub[2] - 0.02], 0.0125, { segments: 12 });
      b.setMaterial(mat.plastic([0.025, 0.025, 0.027], 0.5));
      const s = 0.155;
      const dy = YOKE_Y + 0.03; // wheel drawn relative to the hub (hub centre = dy − 0.03)
      tube(b, [[x - s, dy + 0.06, hub[2]], [x - s - 0.012, dy, hub[2]], [x - 0.12, dy - 0.05, hub[2]], [x - 0.05, dy - 0.065, hub[2]], [x + 0.05, dy - 0.065, hub[2]], [x + 0.12, dy - 0.05, hub[2]], [x + s + 0.012, dy, hub[2]], [x + s, dy + 0.06, hub[2]]], 0.016, { segments: 10, caps: 'round' });
      // moulded horn grips (slightly thicker)
      b.setMaterial(mat.plastic([0.035, 0.035, 0.038], 0.6));
      for (const sx of [-1, 1]) tube(b, [[x + sx * (s + 0.01), dy + 0.005, hub[2]], [x + sx * (s + 0.002), dy + 0.05, hub[2]]], 0.0185, { segments: 10, caps: 'round' });
      b.setMaterial(mat.plastic([0.025, 0.025, 0.027], 0.5));
      cylinder(b, [x, YOKE_Y - 0.005, hub[2] - 0.03], [x, YOKE_Y - 0.005, hub[2] + 0.012], 0.034, { segments: 16 });
      b.setMaterial(mat.plastic([0.06, 0.06, 0.065], 0.35));
      for (const sx of [-1, 1]) cylinder(b, [x + sx * 0.15, dy + 0.03, hub[2] + 0.012], [x + sx * 0.15, dy + 0.03, hub[2] + 0.02], 0.005, { segments: 8 }); // PTT / trim switches
      if (k === 0) {
        pushFrame(b, frame([x, YOKE_Y - 0.005, hub[2] + 0.0125], [1, 0, 0], [0, 1, 0]));
        b.setMaterial(mat.tex(false, 0.8));
        texQuad(b, -0.026, -0.032, 0.026, 0.032, 0, checklist);
        b.pop();
      } else {
        // headset hung over the right horn
        b.setMaterial(mat.plastic([0.18, 0.18, 0.19], 0.5));
        const o = dy;
        torus(b, [x + s + 0.005, o - 0.005, hub[2] + 0.005], [0, 0, 1], 0.075, 0.006, 20, 6);
        b.setMaterial(mat.plastic([0.05, 0.05, 0.055], 0.6));
        for (const dz of [-0.03, 0.04]) cylinder(b, [x + s + 0.005, o - 0.075, hub[2] + dz], [x + s + 0.005, o - 0.075, hub[2] + dz + 0.02], 0.035, { segments: 16 });
        b.setMaterial(mat.rubber());
        tube(b, [[x + s - 0.02, o - 0.1, hub[2] + 0.04], [x + s - 0.05, o - 0.16, hub[2] + 0.06], [x + s - 0.1, o - 0.2, hub[2] + 0.02]], 0.003, { segments: 6, caps: 'flat' });
      }
      b.pop();
    }
  }
  // ------------------------------------------------------------------ pedals, floor console (trim wheel, fuel selector), water rudder
  pedals(cb, 'pedalsL', [-0.34, -0.16], -0.35, -0.93, { arm: 0.06, travel: 0.04 });
  pedals(cb, 'pedalsR', [0.16, 0.34], -0.35, -0.93, { arm: 0.06, travel: 0.04 });
  {
    cb.both((b) => {
      b.setMaterial(mat.crackle([0.035, 0.035, 0.038]));
      box(b, -0.045, -0.448, -0.8, 0.045, -0.28, -0.56);
    });
    const con = new Panel(cb, 'console', panelFrame([0, -0.2795, -0.68], 90), 0.09, 0.24, { ppm: 1200, seed: 77, thick: 0 });
    con.label(0, 0.1, 'ELEV TRIM', 0.0045).label(0.03, 0.075, 'NOSE DN', 0.0032).label(0.03, -0.075, 'NOSE UP', 0.0032).label(-0.03, 0.09, 'T/O', 0.0035);
    con.rectHole(0, 0.0, 0.016, 0.12).rectHole(-0.03, 0.0, 0.004, 0.13);
    con.emit();
    const wc: V3 = [0, -0.31, -0.68];
    const wheel = cb.bone('trimWheel', (c, out) => { mHinge(out, wc, [1, 0, 0], -smoothed(c, 'trim', c.s.controls?.trim ?? 0, 0.2) * 2.5); });
    const b = cb.full;
    b.push().setPart(wheel).setMaterial(mat.plastic([0.03, 0.03, 0.032], 0.5));
    const sec: [number, number][] = [];
    for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; const r = i % 2 ? 0.0055 : 0.0065; sec.push([Math.cos(a) * r, Math.sin(a) * r]); }
    const rim: V3[] = [];
    for (let i = 0; i <= 28; i++) { const a = (i / 28) * Math.PI * 2; rim.push([0, wc[1] + Math.sin(a) * 0.05, wc[2] + Math.cos(a) * 0.05]); }
    tube(b, rim, 0.006, { segments: 8, caps: 'none' });
    cylinder(b, [-0.005, wc[1], wc[2]], [0.005, wc[1], wc[2]], 0.045, { segments: 20 });
    b.pop();
    // trim indicator tab sliding in the side slot
    const ind = slideBone(cb, 'trimInd', [0, 0, 1], (c) => clamp(c.s.controls?.trim ?? 0, -1, 1) * 0.055);
    b.push().setPart(ind).setMaterial(mat.paint([0.9, 0.9, 0.88], 0.5));
    box(b, -0.033, -0.29, -0.684, -0.027, -0.275, -0.676);
    b.pop();
    // fuel selector on the floor
    const fs = cb.staticRect('c172.fuelSel', 256, 256, (ctx, w, h) => {
      ctx.save(); ctx.globalCompositeOperation = 'copy'; ctx.fillStyle = 'rgba(160,30,20,0.6)'; ctx.fillRect(-6, -6, w + 12, h + 12); ctx.restore();
      ctx.fillStyle = '#f2f2ea'; ctx.font = 'bold 26px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('BOTH', w / 2, h * 0.16); ctx.fillText('LEFT', w * 0.18, h * 0.5); ctx.fillText('RIGHT', w * 0.82, h * 0.5);
      ctx.font = 'bold 18px sans-serif'; ctx.fillText('OFF', w / 2, h * 0.88); ctx.font = '12px sans-serif'; ctx.fillText('FUEL', w / 2, h * 0.34); ctx.fillText('24 GAL', w / 2, h * 0.72);
    });
    cb.both((bb) => {
      pushFrame(bb, panelFrame([0, -0.432, -0.5], 90));
      bb.setMaterial(mat.tex(false, 0.6));
      texDisc(bb, 0, 0, 0, 0.055, fs, 24);
      bb.setMaterial(mat.plastic([0.05, 0.05, 0.05], 0.5));
      // handle pointing to BOTH (forward)
      rbox(bb, 0, 0.01, 0.018, 0.08, 0.0, 0.016, 0.006, 0.003);
      bb.pop();
    });
    if (floats) {
      // water rudder retract handle (T-handle on a cable, pulled when the rudders are retracted)
      const wb = slideBone(cb, 'waterRudder', [0, 0.6, 0.8], (c) => (c.s.onWater ? 0 : 0.06));
      b.push().setPart(wb);
      b.setMaterial(mat.paint([0.6, 0.05, 0.03], 0.45));
      cylinder(b, [-0.075, -0.4, -0.63], [-0.075, -0.37, -0.61], 0.004, { segments: 6 });
      cylinder(b, [-0.095, -0.37, -0.61], [-0.055, -0.37, -0.61], 0.008, { segments: 10 });
      b.pop();
      cb.full.push().setMaterial(mat.metal([0.4, 0.4, 0.42], 0.4));
      cylinder(cb.full, [-0.075, -0.448, -0.66], [-0.075, -0.4, -0.63], 0.006, { segments: 8 });
      cb.full.pop();
    }
  }
  // ------------------------------------------------------------------ yoke column boots at the panel
  for (const x of [-0.25, 0.25]) {
    P.push(cb.full);
    cb.full.setMaterial(mat.rubber());
    tube(cb.full, [[x, V(YOKE_Y), 0], [x, V(YOKE_Y), 0.012], [x, V(YOKE_Y), 0.03]], [0.019, 0.017, 0.0135], { segments: 14, caps: 'none' });
    cb.full.pop();
  }
  // ------------------------------------------------------------------ door trim panels, window mouldings, A-pillar trim, headliner, sun visors
  const trim: RGB = [0.11, 0.105, 0.1];
  /** Inner cabin half width above the belt line (exterior tumblehome), minus a margin. */
  const wallX = (y: number, m: number) => 0.51 - 0.07 * Math.max(0, y - BELT) - m;
  for (const side of [-1, 1]) {
    const pd = new Panel(cb, side < 0 ? 'doorL' : 'doorR', panelFrame([side * 0.487, -0.07, -0.41], 0, side < 0 ? 90 : -90), 1.0, 0.6, { ppm: 420, seed: 80 + side, color: [44, 42, 40], crackle: true, thick: 0, wear: 0.8 });
    // moulded door card: map pocket, armrest recess, stitched upper band, door-open lever plate
    pd.outline(0.0, -0.14, 0.5, 0.18, 0.004, '#1e1d1c', false);
    pd.fillRect(0.0, -0.215, 0.48, 0.02, '#262523');
    pd.hline(-0.48, 0.48, 0.255, 0.0025, '#3c3a37').hline(-0.48, 0.48, 0.262, 0.001, '#55524d');
    pd.fillRect(side < 0 ? -0.36 : 0.36, 0.1, 0.12, 0.06, '#2a2927');
    pd.label(side < 0 ? -0.36 : 0.36, 0.06, 'OPEN', 0.016, { backlit: false, color: '#8a8a85' });
    pd.emit();
    // window moulding around the door window (inside the exterior door frame bars)
    {
      const b = cb.full;
      b.push().setMaterial(mat.crackle(trim));
      const zFront = (y: number) => aPillarZ(y) + 0.075;
      const pts: V3[] = [];
      const y0 = BELT + 0.02, y1 = ROOF - 0.045, zr = 0.06;
      for (let i = 0; i <= 6; i++) { const z = zFront(y0) + ((zr - zFront(y0)) * i) / 6; pts.push([side * wallX(y0, 0.024), y0, z]); }
      for (let i = 1; i <= 6; i++) { const y = y0 + ((y1 - y0) * i) / 6; pts.push([side * wallX(y, 0.024), y, zr]); }
      for (let i = 1; i <= 6; i++) { const z = zr + ((zFront(y1) - zr) * i) / 6; pts.push([side * wallX(y1, 0.024), y1, z]); }
      for (let i = 1; i < 6; i++) { const y = y1 + ((y0 - y1) * i) / 6; pts.push([side * wallX(y, 0.024), y, zFront(y)]); }
      pts.push(pts[0]);
      tube(b, pts, 0.013, { segments: 8, caps: 'none', name: 'door.moulding' });
      // A-pillar trim cover from the panel corner up to the headliner
      const ap: V3[] = [];
      for (let i = 0; i <= 8; i++) { const y = BELT + 0.04 + ((ROOF - 0.05 - BELT - 0.04) * i) / 8; ap.push([side * wallX(y, 0.03), y, aPillarZ(y) + 0.032]); }
      tube(b, ap, 0.016, { segments: 8, caps: 'round', name: 'aPillar.trim' });
      // interior door handle (chrome lever on a escutcheon) and window latch
      const hz = -0.05, hy2 = 0.12, hx = side * 0.48;
      b.setMaterial(mat.plastic([0.05, 0.05, 0.052], 0.5));
      cylinder(b, [hx, hy2, hz], [hx - side * 0.008, hy2, hz], 0.022, { segments: 14 });
      b.setMaterial(mat.metal([0.78, 0.78, 0.8], 0.2));
      cylinder(b, [hx - side * 0.008, hy2, hz], [hx - side * 0.022, hy2, hz], 0.006, { segments: 8 });
      tube(b, [[hx - side * 0.022, hy2, hz], [hx - side * 0.026, hy2 - 0.01, hz - 0.05], [hx - side * 0.026, hy2 - 0.012, hz - 0.075]], 0.0055, { segments: 8, caps: 'round' });
      b.pop();
    }
    cb.both((b) => {
      b.setMaterial(mat.fabric([0.09, 0.085, 0.08]));
      const xi = side * 0.487, xo = side * 0.43;
      box(b, Math.min(xi, xo), 0.04, -0.58, Math.max(xi, xo), 0.09, -0.22);
    });
    const b = cb.full;
    b.push().setMaterial(mat.metal([0.6, 0.6, 0.62], 0.25));
    cylinder(b, [side * 0.484, 0.12, -0.78], [side * 0.47, 0.12, -0.7], 0.008, { segments: 8 });
    b.pop();
    // window latch knob at the rear lower corner of the door window
    b.push().setMaterial(mat.plastic([0.05, 0.05, 0.055], 0.45));
    cylinder(b, [side * wallX(BELT + 0.05, 0.03), BELT + 0.05, 0.03], [side * (wallX(BELT + 0.05, 0.03) - 0.02), BELT + 0.05, 0.03], 0.009, { segments: 10 });
    b.pop();
    // sun visor stowed under the roof
    b.push().setMaterial(mat.fabric([0.16, 0.15, 0.14]));
    box(b, side < 0 ? -0.42 : 0.08, 0.762, -0.46, side < 0 ? -0.08 : 0.42, 0.772, -0.33);
    b.setMaterial(mat.metal([0.3, 0.3, 0.31], 0.4));
    cylinder(b, [side < 0 ? -0.43 : 0.07, 0.775, -0.455], [side < 0 ? -0.07 : 0.43, 0.775, -0.455], 0.004, { segments: 6 });
    b.pop();
  }
  // headliner (fabric, quilted seams) with the overhead console: dome light, two fresh-air vents
  {
    const hl = new Panel(cb, 'headliner', frame([0, ROOF - 0.014, -0.15], [1, 0, 0], [0, 0, 1]), 0.9, 0.6, { ppm: 300, seed: 91, color: [118, 114, 106], crackle: true, thick: 0, wear: 0.5, low: false });
    for (let i = -3; i <= 3; i++) hl.hline(-0.45, 0.45, i * 0.085, 0.0025, '#64615b');
    hl.emit();
    const b = cb.full;
    b.push().setMaterial(mat.crackle([0.1, 0.098, 0.094]));
    box(b, -0.07, ROOF - 0.034, -0.36, 0.07, ROOF - 0.014, -0.2);
    b.setMaterial({ color: [0.85, 0.83, 0.75], roughness: 0.35, metallic: 0, emissive: 0, livery: 0 });
    box(b, -0.03, ROOF - 0.036, -0.32, 0.03, ROOF - 0.034, -0.27);
    for (const sx of [-1, 1]) {
      b.setMaterial(mat.plastic([0.05, 0.05, 0.052], 0.5));
      cylinder(b, [sx * 0.3, ROOF - 0.014, -0.26], [sx * 0.3, ROOF - 0.03, -0.26], 0.025, { segments: 14 });
      b.setMaterial(mat.metal([0.55, 0.55, 0.57], 0.3));
      cylinder(b, [sx * 0.3, ROOF - 0.03, -0.26], [sx * 0.3, ROOF - 0.05, -0.26], 0.007, { segments: 8 });
    }
    b.pop();
  }
  return {
    id, full: cb.full, low: cb.low, glass: cb.glass, hudMesh: null, bones: cb.bones,
    staticAtlas: cb.stat, displayAtlas: cb.disp, displays: cb.displays, hud: null,
    eye: C172_EYE,
    envelope: { min: [-0.51, -0.452, -1.06], max: [0.51, 0.79, 0.2] },
    contains: c172Contains,
    exteriorSolids: [],
    ao: [-0.45, 0.22, PZ, 0.5],
    aoPlane: { normal: P.normal, point: P.point(0, 0, 0) },
    defaultHeadPitch: C172_HEAD_PITCH,
    flood: [[-0.2, 0.75, -0.55], [0.2, 0.75, -0.55]],
    floodColor: [1.0, 0.62, 0.32],
    backlightColor: [1.0, 0.78, 0.5],
    hideExteriorParts: ['yokeL', 'yokeR', 'flightDeck'],
    viewPoints: [['asi', P.point(c1, top, 0)], ['ai', P.point(c2, top, 0)], ['alt', P.point(c3, top, 0)], ['vsi', P.point(c3, bot, 0)], ['compass', [0, 0.442, -0.931]], ['gps', P.point(0.1, V(0.265), 0.004)]],
  };
}

function texDiscPlain(b: CockpitBuilder['full'], cx: number, cy: number, z: number, r: number) {
  const c = b.vertex(cx, cy, z, 0, 0, 1);
  const ids: number[] = [];
  for (let i = 0; i <= 24; i++) { const a = (i / 24) * Math.PI * 2; ids.push(b.vertex(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z, 0, 0, 1)); }
  for (let i = 0; i < 24; i++) b.tri(c, ids[i], ids[i + 1]);
}
function sphereKnob(b: CockpitBuilder['full'], u: number, v: number, z: number) {
  cylinder(b, [u, v, z], [u, v, z + 0.006], 0.012, { segments: 14 });
  sphere(b, [u, v, z + 0.012], [0.013, 0.013, 0.008], 14);
}
