import { describe, expect, it } from 'vitest';
import { buildPilotMesh, PILOT_STYLES, VERTEX_FLOATS } from '../render/pilotMesh';
import { FLAG } from '../render/skinBuilder';
import * as SH from '../render/characterShaders';
import { JOINTS, JOINT_COUNT, JOINT_INDEX, createPose, poseMatrices, transformPoint, EYE_REST } from '../skeleton';
import { createAnimInput, targetPose, easePose } from '../animation';
import type { CharacterActivity } from '../types';
import { harness } from './helpers';

const D = Math.PI / 180;

describe('procedural pilot meshes', () => {
  for (const style of PILOT_STYLES) {
    it(`${style}: well-formed skinned mesh with soft joints, rig and head flags`, () => {
      for (const [seg, detail] of [[14, true], [8, false]] as const) {
        const m = buildPilotMesh(style, seg, detail);
        expect(m.vertices.length).toBe(m.vertexCount * VERTEX_FLOATS);
        expect(m.triCount).toBeGreaterThan(detail ? 4000 : 1200);
        expect(m.vertexCount).toBeLessThan(60000);
        const V = m.vertices;
        let minY = Infinity, maxY = -Infinity, soft = 0, kneeSoft = 0, elbowSoft = 0, rig = 0, head = 0, rigHigh = 0;
        for (let i = 0; i < m.vertexCount; i++) {
          const o = i * VERTEX_FLOATS;
          for (let k = 0; k < VERTEX_FLOATS; k++) expect(Number.isFinite(V[o + k])).toBe(true);
          const n = Math.hypot(V[o + 3], V[o + 4], V[o + 5]);
          expect(n).toBeGreaterThan(0.99); expect(n).toBeLessThan(1.01);
          const b0 = V[o + 9], b1 = V[o + 10], w = V[o + 11], fl = V[o + 12];
          expect(b0).toBeGreaterThanOrEqual(0); expect(b0).toBeLessThan(JOINT_COUNT); expect(b1).toBeLessThan(JOINT_COUNT);
          expect(w).toBeGreaterThanOrEqual(0); expect(w).toBeLessThanOrEqual(1);
          const y = V[o + 1];
          if (fl !== FLAG.rig) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
          if (w > 0.05 && w < 0.95) {
            soft++;
            if (Math.abs(y + 0.46) < 0.07 && Math.abs(Math.abs(V[o]) - 0.1) < 0.12) kneeSoft++;
            if (Math.abs(y - 0.22) < 0.06 && Math.abs(V[o]) > 0.15) elbowSoft++;
          }
          if (fl === FLAG.rig) { rig++; if (y > 0.3) rigHigh++; }
          if (fl === FLAG.head) head++;
          expect(V[o + 13]).toBeGreaterThan(0); expect(V[o + 13]).toBeLessThanOrEqual(1); // roughness
        }
        for (const i of m.indices) expect(i).toBeLessThan(m.vertexCount);
        // proportions: soles at -0.92 .. head / cap / helmet top < 0.92 (1.78 m figure)
        expect(minY).toBeGreaterThan(-0.95); expect(minY).toBeLessThan(-0.88);
        expect(maxY).toBeGreaterThan(0.84); expect(maxY).toBeLessThan(0.93);
        expect(soft).toBeGreaterThan(200);
        expect(kneeSoft).toBeGreaterThan(10);
        expect(elbowSoft).toBeGreaterThan(10);
        expect(rig).toBeGreaterThan(100);
        expect(rigHigh).toBeGreaterThan(20);
        expect(head).toBeGreaterThan(200);
      }
    });
  }
  it('styles differ (colour variation between aircraft types)', () => {
    const sums = PILOT_STYLES.map((s) => { const m = buildPilotMesh(s, 8, false); let r = 0, g = 0, b = 0; for (let i = 0; i < m.vertexCount; i++) { r += m.vertices[i * 17 + 6]; g += m.vertices[i * 17 + 7]; b += m.vertices[i * 17 + 8]; } return [r / m.vertexCount, g / m.vertexCount, b / m.vertexCount]; });
    for (let i = 0; i < sums.length; i++) for (let j = i + 1; j < sums.length; j++) expect(Math.abs(sums[i][0] - sums[j][0]) + Math.abs(sums[i][1] - sums[j][1]) + Math.abs(sums[i][2] - sums[j][2])).toBeGreaterThan(0.01);
  });
});

describe('skeleton', () => {
  it('rest pose is the identity and the eye is at 1.68 m', () => {
    const m = new Float64Array(JOINT_COUNT * 16);
    poseMatrices(createPose(), m);
    for (let j = 0; j < JOINT_COUNT; j++) for (let k = 0; k < 16; k++) expect(m[j * 16 + k]).toBeCloseTo(k % 5 === 0 ? 1 : 0, 9);
    const e = [0, 0, 0];
    transformPoint(m, JOINT_INDEX.head, EYE_REST[0], EYE_REST[1], EYE_REST[2], e);
    expect(e[1] - -0.92).toBeGreaterThan(1.62); expect(e[1] - -0.92).toBeLessThan(1.75);
  });
  it('rotating a joint moves its children, not its pivot', () => {
    const p = createPose();
    p.joints.upperArmL = [90 * D, 0, 0];
    const m = new Float64Array(JOINT_COUNT * 16);
    poseMatrices(p, m);
    const piv = JOINTS[JOINT_INDEX.upperArmL].pivot, o = [0, 0, 0];
    transformPoint(m, JOINT_INDEX.upperArmL, piv[0], piv[1], piv[2], o);
    expect(o[0]).toBeCloseTo(piv[0], 9); expect(o[1]).toBeCloseTo(piv[1], 9);
    // the hand hangs 0.55 m below the shoulder: raised forward by 90 degrees (towards -Z)
    const hp = JOINTS[JOINT_INDEX.handL].pivot;
    transformPoint(m, JOINT_INDEX.handL, hp[0], hp[1], hp[2], o);
    expect(o[2]).toBeLessThan(-0.45);
    expect(Math.abs(o[1] - piv[1])).toBeLessThan(0.1);
  });
});

describe('animation', () => {
  const ACT: CharacterActivity[] = ['seated', 'idle', 'walk', 'run', 'airborne', 'landing', 'slide', 'climbOut', 'freefall', 'canopy', 'landRoll', 'getUp', 'swim', 'inflating', 'pilotChute'];
  it('all activities produce finite, bounded poses', () => {
    const a = createAnimInput();
    const p = createPose();
    for (const act of ACT) {
      for (let t = 0; t < 4; t += 0.05) {
        a.activity = act; a.time = t; a.stride = t * 2.2; a.speed = act === 'run' ? 5 : 1.6; a.progress = (t % 1); a.impact = 0.6; a.inflation = (t % 2) / 2; a.brakeL = 0.5; a.brakeR = 0.3;
        targetPose(a, p);
        for (const j of JOINTS) for (const v of p.joints[j.name]) { expect(Number.isFinite(v)).toBe(true); expect(Math.abs(v)).toBeLessThan(3.6); }
      }
    }
  });
  it('gait: knees bend only backwards, feet stay within sane angles, legs alternate', () => {
    const a = createAnimInput();
    const p = createPose();
    for (const [act, sp] of [['walk', 1.6], ['run', 4.5]] as const) {
      let minKnee = 0, maxKnee = -9, minFoot = 9, maxFoot = -9, sym = 0;
      for (let d = 0; d < 6; d += 0.02) {
        a.activity = act; a.speed = sp; a.stride = d;
        targetPose(a, p);
        const kL = p.joints.lowerLegL[0], kR = p.joints.lowerLegR[0];
        minKnee = Math.min(minKnee, kL, kR); maxKnee = Math.max(maxKnee, kL, kR);
        minFoot = Math.min(minFoot, p.joints.footL[0]); maxFoot = Math.max(maxFoot, p.joints.footL[0]);
        sym += p.joints.upperLegL[0] * p.joints.upperLegR[0] <= 0.0001 ? 1 : 0;
      }
      expect(maxKnee).toBeLessThanOrEqual(0.0001);
      expect(minKnee).toBeGreaterThan(-115 * D);
      expect(minFoot).toBeGreaterThan(-60 * D);
      expect(maxFoot).toBeLessThan(45 * D);
      expect(sym).toBeGreaterThan(250); // legs swing in anti-phase
    }
  });
  it('easing converges to the target', () => {
    const a = createAnimInput(); a.activity = 'canopy';
    const t = createPose(), c = createPose();
    targetPose(a, t);
    for (let i = 0; i < 120; i++) easePose(c, t, 1 / 60, 0.1);
    expect(c.joints.upperArmL[0]).toBeCloseTo(t.joints.upperArmL[0], 2);
  });
});

describe('character shaders (GLSL ES 3.00)', () => {
  const RESERVED = /\b(patch|sample|filter|input|output|smooth|flat|packed|common|half|fixed|active|partition|resource|subroutine|superp|coherent|volatile|restrict|readonly|writeonly|noinline|goto|union|enum|typedef|template|this|inline|asm|class|namespace|using|cast)\b/;
  const strip = (s: string) => s.replace(/\/\/.*$/gm, '');
  it('follows the engine contract', () => {
    expect(SH.CHARACTER_VS).toMatch(/applyCurvature\(/);
    expect(SH.CHARACTER_VS).toMatch(/logDepthVarying\(/);
    expect(SH.CHARACTER_FS).toMatch(/gl_FragDepth = logDepth\(v_logz\)/);
    expect(SH.CHARACTER_FS).toMatch(/writeGBuffer\(/);
    expect(SH.CHARACTER_FS).not.toMatch(/gl_FragColor|texture2D/);
    expect(SH.CHARACTER_SHADOW_VS).not.toMatch(/applyCurvature|logDepth/);
    expect(SH.CHARACTER_SHADOW_VS).toMatch(/u_shadowViewProj/);
  });
  it('uses no reserved words or implicit conversions', () => {
    for (const src of [SH.CHARACTER_VS, SH.CHARACTER_FS, SH.CHARACTER_SHADOW_VS, SH.CHARACTER_SHADOW_FS]) {
      expect(strip(src)).not.toMatch(RESERVED);
      expect(src).not.toMatch(/\bfloat\s+\w+\s*=\s*-?\d+\s*;/);
      // smoothstep with reversed edges is undefined
      expect(src).not.toMatch(/smoothstep\(\s*[\d.]+\s*,\s*0\.0\s*,/);
    }
    // bone uniform count matches the skeleton
    expect(SH.BONE_COUNT).toBe(JOINT_COUNT);
  });
});

describe('parachute sink rate', () => {
  it('stays 3.5–6.5 m/s under canopy, even with a strong updraft', () => {
    const h = harness(500);
    h.env.wind[1] = 10; h.env.wind[0] = 6;
    h.flight.reset({ position: [0, 2500, 0], heading: 0, speed: 80, onGround: false, aircraft: 'pc21' });
    h.step(5); h.interact(); h.step(30); h.step(600); h.interact(); h.step(60 * 8);
    expect(h.ch.mode).toBe('canopy');
    const s: number[] = [];
    for (let i = 0; i < 20; i++) { h.step(60 * 4); s.push(h.ch.sinkRate); expect(h.ch.mode).toBe('canopy'); }
    for (const v of s) { expect(v).toBeGreaterThan(3.2); expect(v).toBeLessThan(6.8); }
  });
});

import { CANOPY_HEIGHT, buildCanopyMesh, LINE_HALF_WIDTH, BRAKE_HALF_WIDTH, RISER_HALF_WIDTH } from '../render/canopyMesh';
import * as CSH from '../render/canopyShaders';

describe('parachute lines', () => {
  it('suspension and brake lines are thin (a few mm at most), risers are webbing', () => {
    expect(LINE_HALF_WIDTH).toBeLessThanOrEqual(0.001);
    expect(BRAKE_HALF_WIDTH).toBeLessThanOrEqual(0.0012);
    expect(RISER_HALF_WIDTH).toBeLessThan(0.02);
    const m = buildCanopyMesh();
    // every line vertex carries the +/- half width in misc.w (layout: pos3 nrm3 misc4 ...)
    const stride = 22;
    const widths = new Set<number>();
    for (let i = 0; i < m.vertexCount; i++) {
      const o = i * stride;
      if (Math.abs(m.vertices[o + 6] - 3) < 0.01) widths.add(Math.abs(+m.vertices[o + 9].toFixed(5)));
    }
    expect(widths.size).toBeGreaterThan(0);
    for (const w of widths) expect(w).toBeLessThan(0.02);
    expect(Math.min(...widths)).toBeLessThanOrEqual(0.001);
  });
  it('lines are never thinner than one pixel on screen (stay visible), no screen door', () => {
    expect(CSH.CANOPY_VS).toMatch(/px \* 0\.5/);
    expect(CSH.CANOPY_FS).not.toMatch(/discard/);
  });
  it('suspension lines are about 3-4.5 m long, the canopy is arched with a small slider and cell relief', () => {
    expect(CANOPY_HEIGHT).toBeGreaterThan(3.8);
    expect(CANOPY_HEIGHT).toBeLessThan(5.6);
    const m = buildCanopyMesh();
    const stride = 22;
    let maxLen = 0, minLen = Infinity;
    for (let i = 0; i + 3 < m.vertexCount; i++) {
      const o = i * stride;
      if (Math.abs(m.vertices[o + 6] - 3) > 0.01) continue;
      const o2 = i * stride + 16; // 'other' end point
      const len = Math.hypot(m.vertices[o] - m.vertices[o2], m.vertices[o + 1] - m.vertices[o2 + 1], m.vertices[o + 2] - m.vertices[o2 + 2]);
      if (len > 1.5) { maxLen = Math.max(maxLen, len); minLen = Math.min(minLen, len); }
    }
    expect(minLen).toBeGreaterThan(2.5);
    expect(maxLen).toBeLessThan(6);
    // cell colours alternate (Swiss red / white), fabric shader has weave, seams and a translucent lower skin
    expect(CSH.CANOPY_FS).toMatch(/ripstop/);
    expect(CSH.CANOPY_FS).toMatch(/seam/);
  });
});
