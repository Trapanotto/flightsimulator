import { describe, expect, it } from 'vitest';
import { StillAir } from '../../sim/env';
import { FreefallBody, createFreefallControls } from '../freefall';
import { AAD_ALTITUDE, Parachute, aadShouldFire, classifyLanding, INFLATION_TIME, PILOT_CHUTE_TIME } from '../canopy';

const air = new StillAir();

function steady(brake: { left: number; right: number }, seconds = 30, alt = 0) {
  const p = new Parachute();
  p.beginFlight([0, alt, 0], [0, -5, -10], [0, 0, 0], 0);
  for (let t = 0; t < seconds; t += 1 / 60) {
    p.step(1 / 60, brake, air);
    p.position[1] = alt;
  }
  return p;
}

describe('ram-air canopy flight', () => {
  it('full flight: 10–12 m/s forward, 4–5 m/s sink', () => {
    const p = steady({ left: 0, right: 0 });
    expect(p.horizontalAirspeed).toBeGreaterThan(10);
    expect(p.horizontalAirspeed).toBeLessThan(12);
    expect(p.sinkRate).toBeGreaterThan(4);
    expect(p.sinkRate).toBeLessThan(5);
    const glide = p.horizontalAirspeed / p.sinkRate;
    expect(glide).toBeGreaterThan(2.2);
    expect(glide).toBeLessThan(2.8);
  });
  it('half brakes: slower and flatter', () => {
    const full = steady({ left: 0, right: 0 });
    const half = steady({ left: 0.5, right: 0.5 });
    expect(half.horizontalAirspeed).toBeLessThan(full.horizontalAirspeed - 2);
    expect(half.sinkRate).toBeLessThan(full.sinkRate);
  });
  it('one toggle turns with bank and more sink', () => {
    const p = steady({ left: 0, right: 0 }, 10);
    const h0 = p.heading;
    let maxSink = 0;
    for (let t = 0; t < 3; t += 1 / 60) { p.step(1 / 60, { left: 0, right: 1 }, air); p.position[1] = 0; maxSink = Math.max(maxSink, p.sinkRate); }
    expect(p.heading - h0).toBeGreaterThan(1.5);
    expect(p.bank).toBeGreaterThan(0.3);
    expect(maxSink).toBeGreaterThan(5);
  });
  it('flare trades speed for a temporary sink well below the steady value', () => {
    const p = steady({ left: 0, right: 0 });
    const sink0 = p.sinkRate, v0 = p.horizontalAirspeed;
    let minSink = Infinity, tMin = 0;
    for (let t = 0; t < 3; t += 1 / 60) {
      p.step(1 / 60, { left: 1, right: 1 }, air);
      p.position[1] = 0;
      if (p.sinkRate < minSink) { minSink = p.sinkRate; tMin = t; }
    }
    expect(minSink).toBeLessThan(1.5);
    expect(minSink).toBeLessThan(sink0 * 0.4);
    expect(tMin).toBeGreaterThan(0.3);
    expect(tMin).toBeLessThan(2);
    expect(p.horizontalAirspeed).toBeLessThan(v0 * 0.7);
    // energy is not created: total specific energy after the flare is lower
    // (held too long the canopy stalls back to a high sink)
    for (let t = 0; t < 6; t += 1 / 60) { p.step(1 / 60, { left: 1, right: 1 }, air); p.position[1] = 0; }
    expect(p.sinkRate).toBeGreaterThan(3.5);
  });
  it('flies faster in thin air', () => {
    const lo = steady({ left: 0, right: 0 }, 30, 0);
    const hi = steady({ left: 0, right: 0 }, 30, 4000);
    expect(hi.horizontalAirspeed).toBeGreaterThan(lo.horizontalAirspeed * 1.15);
  });
});

describe('deployment', () => {
  it('pilot chute ~1 s, inflation ~2.5 s, opening shock decelerates from terminal', () => {
    const body = new FreefallBody();
    body.start([0, 1500, 0], [0, -55, 0], 0, null, null, 0);
    const p = new Parachute();
    expect(p.deploy()).toBe(true);
    expect(p.deploy()).toBe(false);
    let t = 0, peakG = 0, openedAt = -1;
    while (t < 6 && openedAt < 0) {
      body.step(1 / 120, createFreefallControls(), air);
      peakG = Math.max(peakG, body.gLoad);
      if (p.stepDeployment(1 / 120, body)) openedAt = t;
      t += 1 / 120;
    }
    expect(openedAt).toBeGreaterThan(PILOT_CHUTE_TIME + INFLATION_TIME - 0.1);
    expect(openedAt).toBeLessThan(PILOT_CHUTE_TIME + INFLATION_TIME + 0.1);
    expect(peakG).toBeGreaterThan(2);
    expect(peakG).toBeLessThan(7);
    expect(-body.velocity[1]).toBeLessThan(25);
    expect(p.phase).toBe('open');
    // after opening the glider settles to normal flight
    for (let k = 0; k < 600; k++) p.step(1 / 60, { left: 0, right: 0 }, air);
    expect(p.sinkRate).toBeLessThan(5.5);
  });
  it('AAD fires below 250 m AGL only in freefall with high descent rate', () => {
    expect(aadShouldFire('packed', AAD_ALTITUDE - 1, 50)).toBe(true);
    expect(aadShouldFire('packed', AAD_ALTITUDE + 50, 50)).toBe(false);
    expect(aadShouldFire('packed', 100, 5)).toBe(false);
    expect(aadShouldFire('open', 100, 50)).toBe(false);
  });
});

describe('landing classification', () => {
  it('classifies by sink and ground speed', () => {
    expect(classifyLanding(1.2, 3)).toBe('standup');
    expect(classifyLanding(3.5, 7)).toBe('slide');
    expect(classifyLanding(4.8, 11)).toBe('tumble');
    expect(classifyLanding(6, 2)).toBe('tumble');
    expect(classifyLanding(1, 1, true)).toBe('tumble');
  });
});
