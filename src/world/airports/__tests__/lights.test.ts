import { describe, expect, it } from 'vitest';
import { EDGE_LOBE, LIGHT_MIN_RADIUS_PX, LIGHT_VS, lampLobe, lightExtinction, spriteEnergy, spriteFlux } from '../shaders';

// pixels per metre of lamp radius at distance d (60 degree vertical fov, 1080 px)
const pxPerM = (d: number) => 1080 / (2 * Math.tan(Math.PI / 6) * d);

describe('airport light sprites far away', () => {
  it('flux of a sub-pixel lamp follows 1/d^2 (energy conserving, not sqrt)', () => {
    const r = 0.1;
    const f = (d: number) => spriteFlux(r * pxPerM(d));
    // 8 km .. 16 km: all lamps are sub-pixel
    expect(r * pxPerM(8000)).toBeLessThan(LIGHT_MIN_RADIUS_PX);
    expect(f(16000) / f(8000)).toBeCloseTo(0.25, 6);
    expect(f(11000) / f(5500)).toBeCloseTo(0.25, 6);
  });
  it('a whole approach + runway line at 11 km does not exceed the physical sum', () => {
    const d0 = 11000, r = 0.1, n = 200;
    // lamps spaced 30 m along the line of sight: distances d0 .. d0 + 6 km
    let sum = 0, phys = 0, peakPixel = 0;
    for (let i = 0; i < n; i++) {
      const d = d0 + i * 30;
      sum += spriteFlux(r * pxPerM(d));
      phys += (r * pxPerM(d)) ** 2;                       // physical: radiance * apparent area
      // per-pixel radiance of a single lamp never exceeds its surface radiance
      peakPixel = Math.max(peakPixel, spriteEnergy(r * pxPerM(d)));
    }
    expect(sum).toBeCloseTo(phys, 6);
    expect(peakPixel).toBeLessThan(0.01);                  // 100x dimmer per pixel than a resolved lamp
    // the old sqrt law would have produced a sum 20x too large
    const oldSum = Array.from({ length: n }, (_, i) => Math.sqrt(r * pxPerM(d0 + i * 30) / 0.8) * 0.64).reduce((a, b) => a + b, 0);
    expect(oldSum / sum).toBeGreaterThan(20);
  });
  it('resolved lamps keep full radiance', () => {
    expect(spriteEnergy(2)).toBe(1);
    expect(spriteEnergy(LIGHT_MIN_RADIUS_PX)).toBe(1);
  });
  it('atmospheric extinction (Koschmieder): 2 % contrast at the visibility', () => {
    expect(lightExtinction(10000, 10000)).toBeCloseTo(Math.exp(-3.912), 6);
    expect(lightExtinction(11000, 30000)).toBeGreaterThan(lightExtinction(11000, 8000));
  });
  it('edge lights are directional: side and rear weaker than along the axis', () => {
    expect(lampLobe(1, EDGE_LOBE)).toBe(1);
    expect(lampLobe(Math.cos(Math.PI / 3), EDGE_LOBE)).toBeLessThan(0.25);
    expect(lampLobe(0, EDGE_LOBE)).toBeLessThan(0.05);
  });
  it('the vertex shader uses the same laws', () => {
    expect(LIGHT_VS).toContain('(max(rpx, 0.0) / minR) * (max(rpx, 0.0) / minR)');
    expect(LIGHT_VS).toContain('3.912');
    expect(LIGHT_VS).toContain(`float minR = ${LIGHT_MIN_RADIUS_PX.toFixed(1)}`);
  });
});
