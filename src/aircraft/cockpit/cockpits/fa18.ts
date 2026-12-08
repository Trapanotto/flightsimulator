// F/A-18C Hornet cockpit: HUD, UFC, left/right DDIs (FCS/ENG/ADI/HSI pages), colour MPCD map, IFEI, standby
// SAI/ASI/ALT/VVI, warning/caution lights, gear handle with red light, hook handle, twin throttles with
// afterburner detent, stick, pedals, canopy bow mirrors, ejection seat handle.
// Fitted to src/aircraft/models/fa18.ts. The exterior stand-ins (glare shield, panel, pedestal, HUD base and
// combiner, seat firing handle) live in the exterior part 'cockpitExterior', hidden in first person together with
// the exterior stick (hideExteriorParts). Canopy half width at the sill ≈0.38 (windscreen) … 0.5 m; fa18Contains()
// mirrors the exterior canopy stations (sill / top / half width) with a small margin.
import { figureJointPosition, SEATED_POSE } from '../../lib';
import { loft } from '../../lib/loft';
import { MeshBuilder } from '../../lib/meshBuilder';
import { cylinder, sphere, tube } from '../../lib/primitives';
import type { V3 } from '../../lib/xform';
import { FA18_VVI_KNOTS, paintAttitudeCard, paintAttitudeRing, paintFa18Vvi, paintStbyAlt, paintStbyAsi } from '../dials';
import { drawCautionPanel, drawDDI_ADI, drawDDI_ENG, drawDDI_FCS, drawDDI_HSI, drawGearHandleLamp, drawGearPanel, drawIFEI, drawMPCD, drawUFC, drawWarnLights } from '../displays/fa18';
import type { CockpitData } from '../data';
import type { Ctx2D } from '../ctx';
import { box, button, CockpitBuilder, displayUnit, frame, mat, Panel, panelFrame, pushFrame, rbox, switchRow, texQuad } from '../geom';
import { ASI_FA18_STBY, dialAngle } from '../instruments';
import type { CockpitDef } from '../model';
import { attitudeIndicator, clamp, DEG, dialGauge, ejectionHandle, leverBone, mirror, pedals, smoothed, stick } from './common';

export const FA18_EYE: V3 = [0, 0.95, -4.6];
/** HUD combiner: 15 × 15 cm glass leaning back 25°, standing on the HUD body on top of the glare shield. */
export const FA18_HUD = (() => {
  const base = 0.8, side = 0.15, lean = 25 * Math.PI / 180, z0 = -5.03;
  return { base, halfWidth: side / 2, bottom: [0, base + 0.004, z0] as V3, top: [0, base + 0.004 + side * Math.cos(lean), z0 + side * Math.sin(lean)] as V3 };
})();
const NOSE_Z = -8.42;
const HEAD = figureJointPosition(SEATED_POSE, 'head');
/** Panel face (sRGB bytes): very dark grey, a shade lighter than flat black so legends, bezels and switch guards
 * separate from the face; tub / console structure in dark gull grey (FS 36231, linear ≈ 0.06). */
/** DDI centre height on the upper panel (high, so their upper half shows under the glare shield). */
const DDI_V = 0.085;
const PANEL_GREY: [number, number, number] = [30, 31, 33];
const TUB_GREY: [number, number, number] = [0.055, 0.057, 0.06];
/** Pilot hip of the exterior model (its seat / stick are placed from it). */
export const FA18_HIP: V3 = [0, FA18_EYE[1] - 0.12 - HEAD[1], FA18_EYE[2] + 0.1 - HEAD[2]];

/** Conservative interior test for the exterior airframe (tub |x| < 0.39, floor −0.2, canopy superellipse). */
export function fa18Contains(p: V3): boolean {
  const [x, y, z] = p;
  const xn = z - NOSE_Z;
  if (xn < 2.97 || xn > 4.9) return false;
  if (y < -0.205) return false;
  const lerp = (tab: number[][], v: number) => {
    if (v <= tab[0][0]) return tab[0][1];
    for (let i = 1; i < tab.length; i++) if (v <= tab[i][0]) { const t = (v - tab[i - 1][0]) / (tab[i][0] - tab[i - 1][0]); return tab[i - 1][1] + (tab[i][1] - tab[i - 1][1]) * t; }
    return tab[tab.length - 1][1];
  };
  const sill = lerp([[2.95, 0.44], [3.15, 0.5], [3.35, 0.55]], xn);
  if (y <= sill) return Math.abs(x) <= 0.39;
  const top = lerp([[2.95, 0.5], [3.15, 0.78], [3.35, 1.0], [3.5, 1.1], [3.8, 1.19], [4.1, 1.24], [4.5, 1.25], [4.9, 1.22]], xn);
  const hw = lerp([[2.95, 0.29], [3.15, 0.37], [3.35, 0.43], [3.5, 0.445], [3.8, 0.47], [4.1, 0.482], [4.6, 0.49]], xn);
  const ry = (y - sill) / (top - sill);
  if (ry >= 1) return false;
  return Math.abs(x) <= hw * Math.pow(1 - Math.pow(ry, 2.2), 1 / 2.2);
}

export function buildFA18Cockpit(): CockpitDef {
  const cb = new CockpitBuilder(4096, 3072, 2048, 2048);
  const zU = -5.025, zL = -5.12;
  // ------------------------------------------------------------------ upper main panel (DDIs, UFC, MPCD)
  const upper = new Panel(cb, 'upper', frame([0, 0.5175, zU], [1, 0, 0], [0, 1, 0]), 0.65, 0.435, { ppm: 1700, seed: 41, color: PANEL_GREY });
  upper.cornerScrews(0.008);
    upper.label(-0.215, -0.065, 'IFEI', 0.0045);
  upper.emit();
  const ddi = (name: string, u: number, paint: (ctx: Ctx2D, w: number, h: number, d: CockpitData) => void, hz: number) => {
    const rect = cb.display(name, 512, 512, paint, hz);
    displayUnit(cb, frame(upper.point(u, DDI_V, 0.012), [1, 0, 0], [0, 1, 0]), 0.19, 0.19, [0.15, 0.15], rect, { depth: 0.03, keys: [5, 5, 5, 5], color: [0.05, 0.05, 0.055] });
  };
  // left DDI: FCS ↔ ENG page (alternating every 20 s), right DDI: ADI below 300 kt else HSI
  ddi('fa18.ddiL', -0.215, (ctx, w, h, d) => ((d.time / 20) % 2 < 1 ? drawDDI_ENG(ctx, w, h, d) : drawDDI_FCS(ctx, w, h, d)), 15);
  ddi('fa18.ddiR', 0.215, (ctx, w, h, d) => (d.inst.iasKt < 300 && !d.s.onGround ? drawDDI_ADI(ctx, w, h, d) : drawDDI_HSI(ctx, w, h, d)), 20);
  {
    const rect = cb.display('fa18.mpcd', 512, 512, drawMPCD, 12);
    displayUnit(cb, frame(upper.point(0, -0.0875, 0.012), [1, 0, 0], [0, 1, 0]), 0.18, 0.18, [0.145, 0.145], rect, { depth: 0.03, keys: [5, 5, 5, 5], color: [0.05, 0.05, 0.055] });
  }
  {
    // UFC: scratchpad/option display on top, keypad below
    const rect = cb.display('fa18.ufc', 512, 160, drawUFC, 6);
    const f = frame(upper.point(0, 0.13, 0.03), [1, 0, 0], [0, 1, 0]);
    cb.both((b) => { pushFrame(b, f); b.setMaterial(mat.crackle([0.04, 0.042, 0.04])); rbox(b, 0, 0, 0.2, 0.16, -0.035, 0, 0.006, 0.002, 2); b.pop(); });
    // the display quad sits 4 mm behind its bezel face: the bezel stands 8 mm proud of the UFC housing (face at +0.03)
    displayUnit(cb, frame(upper.point(0, 0.18, 0.038), [1, 0, 0], [0, 1, 0]), 0.17, 0.055, [0.15, 0.047], rect, { depth: 0.006, glass: true });
    const b = cb.full;
    pushFrame(b, frame(upper.point(0, 0.13, 0.03), [1, 0, 0], [0, 1, 0]));
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) button(b, -0.035 + c * 0.035, 0.005 - r * 0.02, 0, 0.026, 0.014, 0.005, [0.07, 0.07, 0.072]);
    for (let r = 0; r < 4; r++) { button(b, -0.083, 0.005 - r * 0.02, 0, 0.018, 0.014, 0.004); button(b, 0.083, 0.005 - r * 0.02, 0, 0.018, 0.014, 0.004); }
    b.pop();
    // keypad legends (static atlas strip on the key tops)
    const keys = cb.staticRect('fa18.ufcKeys', 600, 400, (ctx, w, h) => {
      ctx.clearRect(-6, -6, w + 12, h + 12);
      const L = ['1', '2 N', '3', '4 W', '5', '6 E', '7', '8 S', '9', '-', '0', 'ENT'];
      ctx.fillStyle = '#e8e8e0'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = 'bold 56px sans-serif';
      L.forEach((l, i) => ctx.fillText(l, ((i % 3) + 0.5) * (w / 3), (Math.floor(i / 3) + 0.5) * (h / 4)));
    });
    pushFrame(b, frame(upper.point(0, 0.105, 0.0355), [1, 0, 0], [0, 1, 0]));
    b.setMaterial(mat.tex(false, 0.5));
    texQuad(b, -0.0525, -0.04, 0.0525, 0.04, 0, keys);
    b.pop();
  }
  // warning lights (top left) + IFEI + standby instruments
  {
    const rect = cb.display('fa18.warn', 512, 128, drawWarnLights, 8);
    displayUnit(cb, frame(upper.point(-0.215, 0.2, 0.006), [1, 0, 0], [0, 1, 0]), 0.17, 0.034, [0.16, 0.028], rect, { depth: 0.012, lit: 'lamp' });
    const ifei = cb.display('fa18.ifei', 512, 320, drawIFEI, 10);
    displayUnit(cb, frame(upper.point(-0.215, -0.1225, 0.006), [1, 0, 0], [0, 1, 0]), 0.16, 0.104, [0.15, 0.094], ifei, { depth: 0.015, color: [0.1, 0.1, 0.1] });
  }
  const sCard = cb.staticRect('fa18.saiCard', 256, 512, paintAttitudeCard);
  const sRing = cb.staticRect('fa18.saiRing', 384, 384, paintAttitudeRing);
  {
    // the SAI stands 3 cm proud of the panel in its own housing so the drum clears the exterior glare-shield block
    const hf = frame(upper.point(0.17, -0.1075, 0.03), [1, 0, 0], [0, 1, 0]);
    cb.both((b) => { pushFrame(b, hf); b.setMaterial(mat.crackle([0.035, 0.035, 0.038])); rbox(b, 0, 0, 0.104, 0.112, -0.03, -0.0005, 0.006, 0.002, 2); b.pop(); });
    const plate = new Panel(cb, 'saiPlate', hf, 0.104, 0.112, { ppm: 1700, seed: 48, color: PANEL_GREY });
    plate.label(0, -0.05, 'SAI', 0.0042).cornerScrews(0.006, 0.0018);
    plate.emit();
    attitudeIndicator(plate, 'sai', 0, 0.002, 0.04, sCard, sRing, { symbol: [0.95, 0.6, 0.05] });
  }
  const sAsi = cb.staticRect('fa18.asi', 384, 384, paintStbyAsi(850));
  const sAlt = cb.staticRect('fa18.alt', 384, 384, paintStbyAlt);
  dialGauge(upper, 'asi', 0.28, -0.0675, 0.03, sAsi, [[(c) => dialAngle(c.inst.iasKt, ASI_FA18_STBY), 0.85, 0.08]]);
  dialGauge(upper, 'alt', 0.28, -0.1525, 0.03, sAlt, [
    [(c) => c.inst.altPtr.tenThousands, 0.95, 0.03], [(c) => c.inst.altPtr.thousands, 0.55, 0.11], [(c) => c.inst.altPtr.hundreds, 0.88, 0.07],
  ]);
  // side strips below the sill (cover the exterior glareshield box corners)
  for (const s of [-1, 1]) {
    const st = new Panel(cb, s < 0 ? 'stripL' : 'stripR', frame([s * 0.355, 0.42, zU], [1, 0, 0], [0, 1, 0]), 0.06, 0.24, { ppm: 1200, seed: 44 + s, color: PANEL_GREY });
    st.cornerScrews(0.006, 0.002);
    st.label(0, 0.1, s < 0 ? 'MASTER' : 'SPIN', 0.0045).label(0, 0.088, s < 0 ? 'ARM' : 'RCVY', 0.0045);
    switchRow(st, 0.04, [{ u: 0, label: s < 0 ? 'ARM' : 'SPIN', kind: 'guard' }]);
    st.label(0, -0.06, s < 0 ? 'EMER JETT' : 'HUD', 0.0042);
    switchRow(st, -0.1, [{ u: 0, label: s < 0 ? 'JETT' : 'SYM BRT', kind: s < 0 ? 'button' : 'knob' }]);
    st.emit();
  }
  // ledge between the upper and lower panel
  cb.both((b) => { b.setMaterial(mat.crackle(TUB_GREY)); box(b, -0.39, 0.292, zL, 0.39, 0.3, zU); });
  // ------------------------------------------------------------------ lower panel
  const lower = new Panel(cb, 'lowerF', frame([0, 0.12, zL], [1, 0, 0], [0, 1, 0]), 0.772, 0.36, { ppm: 1100, seed: 47, color: PANEL_GREY });
  lower.cornerScrews(0.008);
  lower.outline(-0.29, 0.04, 0.12, 0.2).label(-0.29, 0.155, 'LDG GEAR', 0.0045).label(-0.29, 0.12, 'UP', 0.0045).label(-0.29, -0.04, 'DOWN', 0.0045);
  lower.hazard(-0.29, -0.075, 0.1, 0.012);
  lower.outline(0.29, 0.04, 0.12, 0.2).label(0.29, 0.155, 'HOOK', 0.0045);
  lower.label(0.2, -0.1, 'CAUTION / ADVISORY', 0.0042);
  switchRow(lower, -0.11, [{ u: -0.22, label: 'ANTI SKID', up: true }, { u: -0.17, label: 'FLAP', kind: 'knob' }, { u: -0.12, label: 'LDG/TAXI', up: true }]);
  lower.emit();
  {
    const gp = cb.display('fa18.gearPanel', 384, 128, drawGearPanel, 6);
    displayUnit(cb, frame(lower.point(-0.155, 0.13, 0.005), [1, 0, 0], [0, 1, 0]), 0.12, 0.045, [0.11, 0.038], gp, { depth: 0.01, lit: 'lamp' });
    const cp = cb.display('fa18.caution', 512, 384, drawCautionPanel, 5);
    displayUnit(cb, frame(lower.point(0.2, -0.03, 0.005), [1, 0, 0], [0, 1, 0]), 0.13, 0.1, [0.12, 0.09], cp, { depth: 0.01, lit: 'lamp' });
  }
  const sVvi = cb.staticRect('fa18.vvi', 384, 384, paintFa18Vvi);
  dialGauge(lower, 'vvi', 0.2, 0.105, 0.03, sVvi, [[(c) => dialAngleLin(c.inst.vsiFpm), 0.85, 0.08]]);
  {
    // gear handle with red lamp in the knob
    const piv = lower.point(-0.29, 0.04, 0.0);
    const bone = leverBone(cb, 'gearHandle', piv, [1, 0, 0], (c) => smoothed(c, 'gear', (c.s.controls?.gearDown ?? true) ? 0.55 : -0.45, 0.12));
    const lamp = cb.display('fa18.gearLamp', 64, 64, drawGearHandleLamp, 6);
    const b = cb.full;
    b.push().setPart(bone);
    b.setMaterial(mat.metal([0.6, 0.6, 0.62], 0.3));
    cylinder(b, piv, [piv[0], piv[1], piv[2] + 0.085], 0.006, { segments: 10 });
    b.setMaterial(mat.paint([0.9, 0.9, 0.88], 0.4));
    cylinder(b, [piv[0] - 0.016, piv[1], piv[2] + 0.085], [piv[0] + 0.016, piv[1], piv[2] + 0.085], 0.021, { segments: 18 });
    pushFrame(b, frame([piv[0] + 0.0162, piv[1], piv[2] + 0.085], [0, 0, -1], [0, 1, 0]));
    b.setMaterial(mat.lamp());
    texQuad(b, -0.012, -0.012, 0.012, 0.012, 0, lamp);
    b.pop();
    b.pop();
    // hook handle (yellow/black, pulls down)
    const hp = lower.point(0.29, 0.06, 0.0);
    const hb = leverBone(cb, 'hookHandle', hp, [1, 0, 0], () => -0.3);
    b.push().setPart(hb).setMaterial(mat.paint([0.62, 0.48, 0.03], 0.5));
    cylinder(b, hp, [hp[0], hp[1], hp[2] + 0.06], 0.006, { segments: 8 });
    pushFrame(b, frame([hp[0], hp[1], hp[2] + 0.06], [1, 0, 0], [0, 1, 0]));
    rbox(b, 0, 0, 0.05, 0.022, -0.008, 0.008, 0.006, 0.002);
    b.pop(); b.pop();
  }
  // centre pedestal enclosing the exterior one
  {
    const ped = new Panel(cb, 'pedestal', frame([0, 0.035, -4.814], [1, 0, 0], [0, 1, 0]), 0.21, 0.38, { ppm: 1000, seed: 49, color: PANEL_GREY });
    ped.label(0, 0.15, 'BRAKE', 0.005).label(0, 0.13, 'PRESS', 0.005).cornerScrews(0.007, 0.002);
    ped.placard(0, -0.05, 0.16, 0.06, ['EMERGENCY BRAKE', 'PULL TO ENGAGE'], 0.0065, { bg: '#1a1a1a' });
    ped.emit();
    cb.both((b) => {
      b.setMaterial(mat.crackle(TUB_GREY));
      box(b, -0.105, -0.155, zL, -0.1, 0.225, -4.814);
      box(b, 0.1, -0.155, zL, 0.105, 0.225, -4.814);
      box(b, -0.105, 0.22, zL, 0.105, 0.225, -4.814);
    });
  }
  // ------------------------------------------------------------------ glare shield + HUD
  {
    const sec = (hw: number, yb: number, yt: number) => [[0, yt], [-hw * 0.75, yt - 0.004], [-hw, yt - 0.02], [-hw, yb], [hw, yb], [hw, yt - 0.02], [hw * 0.75, yt - 0.004]] as [number, number][];
    cb.both((b) => {
      // anti-glare fabric cover (dark charcoal felt, not pure black: it still reads in the shade)
      b.setMaterial(mat.fabric([0.05, 0.05, 0.053]));
      loft(b, [
        { z: -5.2, profile: sec(0.22, 0.66, 0.72) },
        { z: -5.12, profile: sec(0.27, 0.68, 0.735) },
        { z: -5.03, profile: sec(0.315, 0.70, 0.748) },
        { z: -5.012, profile: sec(0.31, 0.728, 0.745) },
      ], { segments: 1, tension: 1, smoothAngle: 35, name: 'glareshield' });
      // padded edge bead along the rear lip (leather-covered roll) and stitched seam line on top
      {
        const hw = 0.31, yt = 0.745, zl = -5.009;
        const lip: V3[] = [[-hw, yt - 0.02, zl], [-hw * 0.88, yt - 0.009, zl], [-hw * 0.75, yt - 0.004, zl], [-hw * 0.4, yt - 0.001, zl], [0, yt, zl], [hw * 0.4, yt - 0.001, zl], [hw * 0.75, yt - 0.004, zl], [hw * 0.88, yt - 0.009, zl], [hw, yt - 0.02, zl]];
        b.setMaterial(mat.plastic([0.04, 0.04, 0.042], 0.62));
        tube(b, lip, 0.0075, { segments: 8, caps: 'round', name: 'glareshield.bead' });
        b.setMaterial(mat.plastic([0.075, 0.075, 0.078], 0.8));
        tube(b, lip.map(([x, y, z]) => [x * 0.97, y + 0.0035, z - 0.05] as V3), 0.0012, { segments: 4, caps: 'flat', name: 'glareshield.seam' });
      }
      // HUD unit on the glare shield (AN/AVQ-28 class): optics body, bezel and a 15 × 15 cm combiner in a thin
      // frame leaning back 25°, ≈ 20° instantaneous field from the design eye (FA18_HUD)
      // HUD optics housing: rounded cast body with a control strip (BRT / SYM / MODE knobs, BIT button) and screws
      b.setMaterial(mat.crackle(TUB_GREY));
      {
        const y0 = 0.72, y1 = FA18_HUD.base - 0.008;
        rbox(b, 0, (y0 + y1) / 2, 0.17, y1 - y0, -5.13, -5.0, 0.01, 0.003, 3);
        b.setMaterial(mat.plastic([0.06, 0.06, 0.064], 0.5));
        box(b, -0.072, 0.738, -5.0, 0.072, 0.768, -4.995);
        for (const [i, x] of [-0.052, -0.022, 0.008].entries()) {
          b.setMaterial(mat.plastic([0.025, 0.025, 0.027], 0.45));
          cylinder(b, [x, 0.753, -4.995], [x, 0.753, -4.982], 0.0065, { segments: 14 });
          b.setMaterial(mat.paint([0.85, 0.85, 0.82], 0.5));
          box(b, x - 0.0008, 0.753, -4.9822, x + 0.0008, 0.759, -4.9815);
          void i;
        }
        b.setMaterial(mat.plastic([0.1, 0.1, 0.105], 0.4));
        box(b, 0.032, 0.746, -4.995, 0.058, 0.76, -4.988);
        b.setMaterial(mat.metal([0.35, 0.35, 0.36], 0.35));
        for (const x of [-0.078, 0.078]) for (const y of [y0 + 0.008, y1 - 0.008]) cylinder(b, [x, y, -5.0], [x, y, -4.9975], 0.0028, { segments: 8 });
      }
      b.setMaterial(mat.crackle([0.028, 0.028, 0.03]));
      box(b, -0.08, FA18_HUD.base - 0.008, -5.07, 0.08, FA18_HUD.base, -5.005);
      // exit lens (dark glass disc look) in the top of the body
      b.setMaterial(mat.plastic([0.015, 0.018, 0.02], 0.3));
      box(b, -0.06, FA18_HUD.base, -5.06, 0.06, FA18_HUD.base + 0.002, -5.012);
      // slim satin-grey side posts and top rail of the combiner frame (thin, so the glass reads as glass)
      b.setMaterial(mat.metal([0.32, 0.32, 0.34], 0.45));
      const [, by, bz] = FA18_HUD.bottom, [, ty, tz] = FA18_HUD.top, hw = FA18_HUD.halfWidth + 0.004;
      for (const s of [-1, 1]) cylinder(b, [s * hw, by - 0.004, bz], [s * hw, ty, tz], 0.0024, { segments: 6 });
      cylinder(b, [-hw, ty, tz], [hw, ty, tz], 0.002, { segments: 6 });
    });
    const h = cb.hudMesh = new MeshBuilder();
    h.setMaterial(mat.glass());
    const [, by, bz] = FA18_HUD.bottom, [, ty, tz] = FA18_HUD.top;
    const up: V3 = [0, ty - by, tz - bz];
    const l = Math.hypot(up[1], up[2]), hh = l / 2, hw = FA18_HUD.halfWidth;
    pushFrame(h, frame([0, (by + ty) / 2, (bz + tz) / 2], [1, 0, 0], [0, up[1] / l, up[2] / l]));
    const a = h.vertex(-hw, -hh, 0, 0, 0, 1), c = h.vertex(hw, -hh, 0, 0, 0, 1), d = h.vertex(hw, hh, 0, 0, 0, 1), e = h.vertex(-hw, hh, 0, 0, 0, 1);
    h.tri(a, c, d); h.tri(a, d, e);
    h.pop();
  }
  // ------------------------------------------------------------------ consoles + throttles
  const conY = 0.45;
  for (const side of [-1, 1]) {
    const pn = new Panel(cb, side < 0 ? 'conL' : 'conR', panelFrame([side * 0.295, conY, -4.45], 90), 0.188, 1.0, { ppm: 900, seed: 50 + side, color: PANEL_GREY });
    pn.cornerScrews(0.007);
    for (let i = 1; i < 6; i++) pn.hline(-0.095, 0.095, -0.5 + i * 0.166, 0.0008, '#3a3a3a');
    if (side < 0) {
      pn.label(0, 0.44, 'FUEL', 0.006);
      switchRow(pn, 0.38, [{ u: -0.05, label: 'PROBE' }, { u: 0, label: 'DUMP' }, { u: 0.05, label: 'EXT TANK', up: true }]);
      pn.label(0.05, 0.1, 'THROTTLES', 0.0055).label(0.065, 0.06, 'MAX', 0.0045).label(0.065, 0.03, 'MIL', 0.0045).label(0.065, -0.07, 'IDLE', 0.0045).label(0.065, -0.1, 'OFF', 0.0045);
      pn.rectHole(-0.02, -0.025, 0.045, 0.2);
      pn.label(0, -0.25, 'APU', 0.0055);
      switchRow(pn, -0.31, [{ u: -0.04, label: 'APU', kind: 'toggle' }, { u: 0.04, label: 'ENG CRANK', kind: 'toggle' }]);
    } else {
      pn.label(0, 0.44, 'ELEC', 0.006);
      switchRow(pn, 0.38, [{ u: -0.05, label: 'L GEN', up: true }, { u: 0, label: 'BATT', up: true }, { u: 0.05, label: 'R GEN', up: true }]);
      pn.label(0, 0.24, 'LIGHTS', 0.006);
      switchRow(pn, 0.18, [{ u: -0.05, label: 'POSITION', kind: 'knob' }, { u: 0, label: 'FORMATION', kind: 'knob' }, { u: 0.05, label: 'STROBE', up: true }]);
      switchRow(pn, 0.08, [{ u: -0.05, label: 'CONSOLES', kind: 'knob' }, { u: 0, label: 'INST PNL', kind: 'knob' }, { u: 0.05, label: 'FLOOD', kind: 'knob' }]);
      pn.label(0, -0.04, 'ECS', 0.006);
      switchRow(pn, -0.1, [{ u: -0.05, label: 'MODE', kind: 'knob' }, { u: 0, label: 'CABIN TEMP', kind: 'knob' }, { u: 0.05, label: 'DEFOG', kind: 'knob' }]);
      pn.placard(0, -0.33, 0.17, 0.09, ['OXYGEN  ON', 'OBOGS CHECK', 'SEAT ARMED'], 0.007, { bg: '#151515' });
    }
    pn.emit();
    cb.both((b) => {
      b.setMaterial(mat.crackle(TUB_GREY));
      const xi = side * 0.2;
      box(b, Math.min(xi, xi - side * 0.006), -0.19, -4.95, Math.max(xi, xi - side * 0.006), conY, -3.95);
    });
  }
  // two throttles (left console) – angle from the actual lever position, afterburner detent at 0.9
  for (const [k, x] of [[0, -0.322], [1, -0.298]] as [number, number][]) {
    const piv: V3 = [x, 0.36, -4.42];
    const bone = leverBone(cb, 'throttle' + k, piv, [1, 0, 0], (c) => {
      const t = clamp(smoothed(c, 'thr', c.s.throttle, 0.05), 0, 1);
      const deg = t <= 0.9 ? 22 - (t / 0.9) * 34 : -12 - ((t - 0.9) / 0.1) * 12;
      return deg * DEG;
    });
    const b = cb.full;
    b.push().setPart(bone);
    b.setMaterial(mat.metal([0.3, 0.3, 0.32], 0.4));
    cylinder(b, piv, [x, 0.53, -4.42], 0.007, { segments: 8 });
    pushFrame(b, frame([x, 0.56, -4.425], [0, 0, -1], [0, 1, 0]));
    b.setMaterial(mat.plastic([0.04, 0.04, 0.042], 0.55));
    // grip: rounded block with switches (inboard side)
    b.push().rotate([0, 1, 0], Math.PI / 2);
    rbox(b, 0, 0, 0.011, 0.06, -0.04, 0.035, 0.005, 0.002);
    b.pop();
    b.setMaterial(mat.plastic([0.12, 0.12, 0.12], 0.4));
    cylinder(b, [0.01, 0.02, 0.012], [0.01, 0.02, 0.02], 0.004, { segments: 6 });
    b.pop();
    b.pop();
  }
  // ------------------------------------------------------------------ stick, pedals, seat handle, mirrors
  const hip = FA18_HIP;
  const b0 = () => cb.full;
  stick(cb, 'stick', [0, hip[1] - 0.06, hip[2] - 0.42], 0.4, { pitchDeg: 16, rollDeg: 14 });
  pedals(cb, 'pedals', [-0.21, 0.21], -0.11, -5.08, { arm: 0.03, travel: 0.04, w: 0.085, h: 0.11 });
  ejectionHandle(cb, [0, hip[1] + 0.04, hip[2] - 0.34], 0.12);
  // canopy bow seen from inside: profiled inner frame (flange + channel), rubber seal between windscreen and canopy
  // frames, two latch blocks (yellow release knobs) at the lower ends
  {
    const zb = NOSE_Z + 3.52, top = 1.105, hw = 0.472;
    const arch = (inset: number, dz: number): V3[] => {
      const pts: V3[] = [];
      for (let k = 0; k <= 24; k++) {
        const a = Math.PI * (k / 24);
        const c = Math.cos(a), sn = Math.sin(a);
        const xr = Math.sign(c) * Math.pow(Math.abs(c), 2 / 2.2) * (hw - inset);
        const yr = 0.55 + Math.pow(sn, 2 / 2.2) * (top - 0.55 - inset);
        if (yr < 0.66) continue;
        pts.push([xr, yr, zb + dz]);
      }
      return pts;
    };
    b0().setMaterial(mat.paint([0.1, 0.105, 0.11], 0.55));
    tube(b0(), arch(0.045, 0), 0.011, { segments: 8, caps: 'round', name: 'bow.frame' });
    b0().setMaterial(mat.paint([0.13, 0.135, 0.14], 0.5));
    tube(b0(), arch(0.055, -0.02), 0.006, { segments: 6, caps: 'round', name: 'bow.flange' });
    b0().setMaterial(mat.rubber());
    tube(b0(), arch(0.04, 0.022), 0.005, { segments: 6, caps: 'round', name: 'bow.seal' });
    const ends = arch(0.045, 0);
    b0().setMaterial(mat.metal([0.3, 0.3, 0.31], 0.4));
    for (const e of [ends[0], ends[ends.length - 1]]) {
      const sx = Math.sign(e[0]);
      box(b0(), e[0] - sx * 0.02 - 0.012, e[1] - 0.025, e[2] - 0.012, e[0] - sx * 0.02 + 0.012, e[1] + 0.005, e[2] + 0.02);
      b0().setMaterial(mat.paint([0.75, 0.6, 0.05], 0.5));
      sphere(b0(), [e[0] - sx * 0.02, e[1] - 0.03, e[2] + 0.004], 0.007, 8);
      b0().setMaterial(mat.metal([0.3, 0.3, 0.31], 0.4));
    }
  }
  // three small rear-view mirrors (≈ 7 × 2.5 cm) on the forward frame of the moving canopy, just aft of the
  // windscreen bow (xn 3.57: inner arch top ≈ 1.11, half width 0.475, superellipse 2.2): high in the arch and
  // ≈ 30° above the eye line – outside the default forward view, seen when glancing up
  const bowZ = NOSE_Z + 3.57;
  const archY = (x: number) => 0.55 + 0.56 * Math.pow(1 - Math.pow(Math.min(1, Math.abs(x) / 0.475), 2.2), 1 / 2.2);
  for (const x of [-0.22, 0, 0.22]) {
    const yIn = archY(x) - (x === 0 ? 0.012 : 0.035);
    const c: V3 = [x * 0.96, yIn - 0.02, bowZ];
    const d = [FA18_EYE[0] - c[0], FA18_EYE[1] - c[1], FA18_EYE[2] - c[2]];
    const l = Math.hypot(d[0], d[1], d[2]);
    mirror(cb, c, [d[0] / l, d[1] / l, d[2] / l], x === 0 ? 0.07 : 0.06, 0.025, [x * 0.96, yIn + 0.004, bowZ - 0.015]);
  }
  return {
    id: 'fa18', full: cb.full, low: cb.low, glass: cb.glass, hudMesh: cb.hudMesh, bones: cb.bones,
    staticAtlas: cb.stat, displayAtlas: cb.disp, displays: cb.displays,
    // symbology field 20° (±10°) centred 10° below the boresight: fills the combiner as seen from the design eye
    hud: { style: { kind: 'fa18', tanHalf: Math.tan(10 * DEG), depression: 10 * DEG }, size: 1024, brightness: 1 },
    eye: FA18_EYE,
    // HUD ≈ −11°, UFC ≈ −33°, DDI tops ≈ −31°: −14° frames horizon (+14° above centre), HUD, UFC and the upper
    // DDIs at the default 55° FOV
    defaultHeadPitch: -14 * DEG,
    envelope: { min: [-0.46, -0.21, NOSE_Z + 2.97], max: [0.46, 1.25, NOSE_Z + 4.9] },
    contains: fa18Contains,
    // the exterior glare shield / panel / pedestal / HUD blocks are in the hidden 'cockpitExterior' part
    exteriorSolids: [],
    ao: [-0.2, 0.55, zU, 0.39],
    flood: [[-0.35, 0.75, -4.6], [0.35, 0.75, -4.6], [0, 1.05, -4.85]],
    floodColor: [0.55, 1.0, 0.55],
    backlightColor: [0.45, 1.0, 0.5],
    hideExteriorParts: ['stick', 'cockpitExterior'],
    viewPoints: [['hud', [0, (FA18_HUD.bottom[1] + FA18_HUD.top[1]) / 2, (FA18_HUD.bottom[2] + FA18_HUD.top[2]) / 2]], ['ddiL', upper.point(-0.215, DDI_V, 0.01)], ['ddiR', upper.point(0.215, DDI_V, 0.01)], ['ufc', upper.point(0, 0.18, 0.038)], ['mpcd', upper.point(0, -0.0875, 0.01)]],
  };
}

/** F/A-18 VVI needle angle (rad from 12 o'clock) from the non-linear dial knots. */
function dialAngleLin(fpm: number) { return dialAngle(fpm, FA18_VVI_KNOTS); }
