import { describe, expect, it } from 'vitest';
import { AGX_PIVOT, agxMidContrast, bloomSoftKnee, localContrastStops, midSaturationMask } from '../curves';
import { ADAPT_FS, DOWN_FS, LUM_FS, TONEMAP_FS } from '../shaders';
import { PostProcessing } from '../index';

describe('bloom soft knee', () => {
  const K = 2.5, M = 12;
  it('is the identity below the knee and C1-continuous at it', () => {
    expect(bloomSoftKnee(1, K, M)).toBe(1);
    const e = 1e-4;
    const slope = (bloomSoftKnee(K + e, K, M) - bloomSoftKnee(K, K, M)) / e;
    expect(slope).toBeCloseTo(1, 3);
  });
  it('is monotonic and bounded by the ceiling (runway light / fireball cannot flood the frame)', () => {
    let prev = 0;
    for (let l = 0; l < 1e6; l = l * 1.3 + 0.01) {
      const v = bloomSoftKnee(l, K, M);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(v).toBeLessThanOrEqual(M + 1e-9);
      prev = v;
    }
    expect(bloomSoftKnee(9400, K, M)).toBeCloseTo(M, 3); // 2000-radiance light at night exposure
  });
});

describe('AgX mid-tone contrast', () => {
  it('leaves black and white points untouched (no crushing, no burnt snow)', () => {
    expect(agxMidContrast(0, 1.2)).toBeCloseTo(0, 3);
    expect(agxMidContrast(1, 1.2)).toBeCloseTo(1, 2);
    expect(Math.abs(agxMidContrast(0.95, 1.2) - 0.95)).toBeLessThan(0.01);
  });
  it('keeps middle grey fixed and steepens the slope there', () => {
    expect(agxMidContrast(AGX_PIVOT, 1.2)).toBeCloseTo(AGX_PIVOT, 9);
    const e = 1e-4;
    const s = (agxMidContrast(AGX_PIVOT + e, 1.2) - agxMidContrast(AGX_PIVOT - e, 1.2)) / (2 * e);
    expect(s).toBeCloseTo(1.2, 3);
  });
  it('is strictly monotonic', () => {
    let prev = -1;
    for (let v = 0; v <= 1; v += 0.001) {
      const y = agxMidContrast(v, 1.5);
      expect(y).toBeGreaterThan(prev);
      prev = y;
    }
  });
  it('pivot = middle grey 0.18 in the AgX log range', () => {
    expect(AGX_PIVOT).toBeGreaterThan(0.6);
    expect(AGX_PIVOT).toBeLessThan(0.61);
  });
});

describe('local contrast', () => {
  it('is subtle, sign-preserving and fades for silhouettes (no halos)', () => {
    expect(localContrastStops(0, 0.12)).toBe(0);
    expect(localContrastStops(1, 0.12)).toBeGreaterThan(0);
    expect(localContrastStops(-1, 0.12)).toBeLessThan(0);
    for (let d = -6; d <= 6; d += 0.1) expect(Math.abs(localContrastStops(d, 0.12))).toBeLessThan(0.12);
    expect(Math.abs(localContrastStops(4, 0.12))).toBeLessThan(Math.abs(localContrastStops(1.25, 0.12)) * 0.2);
  });
});

describe('mid-tone saturation mask', () => {
  it('is 0 in deep shadows and highlights, 1 in the mids', () => {
    expect(midSaturationMask(0.01)).toBe(0);
    expect(midSaturationMask(0.4)).toBe(1);
    expect(midSaturationMask(0.97)).toBe(0);
  });
});

describe('post shaders and defaults', () => {
  it('GLSL mirrors the TS constants', () => {
    expect(TONEMAP_FS).toContain('-2.4739312');
    expect(Math.log2(0.18)).toBeCloseTo(-2.4739312, 6);
    expect(DOWN_FS).toContain('bloomLimit');
    for (const src of [DOWN_FS, TONEMAP_FS, LUM_FS, ADAPT_FS]) {
      const code = src.replace(/\/\/[^\n]*/g, '');
      for (const w of ['patch', 'sample', 'filter', 'input', 'output', 'active', 'common']) {
        expect(new RegExp(`\\b${w}\\b`).test(code), w).toBe(false);
      }
      expect((code.match(/\{/g) ?? []).length).toBe((code.match(/\}/g) ?? []).length);
      expect((code.match(/\(/g) ?? []).length).toBe((code.match(/\)/g) ?? []).length);
    }
  });
  it('bloom stays energy-conserving and limited by default', () => {
    const s = new PostProcessing().settings;
    expect(s.bloomIntensity).toBeGreaterThan(0);
    expect(s.bloomIntensity).toBeLessThanOrEqual(0.1);
    expect(s.bloomMax).toBeGreaterThan(s.bloomKnee);
    expect(s.midContrast).toBeGreaterThanOrEqual(1);
  });
});
