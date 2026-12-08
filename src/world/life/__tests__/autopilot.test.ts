import { describe, expect, it } from 'vitest';
import { PlaneSurface, StillAir } from '../../../sim/env';
import { FlightModel } from '../../../sim/model';
import { CircuitPilot, WaypointPilot } from '../air/autopilot';
import { resetTrimmed } from '../../../sim/trim';

const flat = new PlaneSurface(0);
const still = new StillAir();

function flyCircuit(id: 'pc21' | 'c172', heading: number, seconds: number, leftHand = true) {
  const m = new FlightModel(id);
  const rwy = { x: 0, z: 0, elev: 0, heading, length: 1500 };
  m.placeOnGround([0, 0, 0], heading, flat);
  const ap = new CircuitPilot(m, rwy, { touchAndGo: false, leftHand });
  ap.startTakeoff();
  const phases: string[] = [];
  let maxAlt = 0, touchdown: { a: number; s: number } | null = null, minAglAirborne = Infinity;
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) {
    ap.update(dt);
    m.step(dt, ap.controls, still, flat);
    if (phases[phases.length - 1] !== ap.phase) phases.push(ap.phase);
    maxAlt = Math.max(maxAlt, m.state.position[1]);
    if (['crosswind', 'downwind', 'base'].includes(ap.phase)) minAglAirborne = Math.min(minAglAirborne, m.state.agl);
    if (ap.phase === 'rollout' && !touchdown) touchdown = { a: ap.along(m.state.position[0], m.state.position[2]), s: ap.side(m.state.position[0], m.state.position[2]) };
    if (m.state.crashed) break;
    if (ap.phase === 'hold' && ap.circuits > 0) break;
  }
  return { m, ap, phases, maxAlt, touchdown, minAglAirborne };
}

describe('AI circuit autopilot (headless FlightModel, flat ground)', () => {
  for (const [id, hdg] of [['pc21', 0], ['pc21', 2.2], ['c172', 1.0]] as const) {
    it(`${id} flies a full circuit and lands (rwy hdg ${(hdg * 57.3).toFixed(0)}°)`, () => {
      const r = flyCircuit(id, hdg, 900);
      console.log(`[circuit] ${id}: phases ${r.phases.join('>')}, max alt ${r.maxAlt.toFixed(0)} m, td ${JSON.stringify(r.touchdown && { a: Math.round(r.touchdown.a), s: Math.round(r.touchdown.s) })}, crashed ${r.m.state.crashed}`);
      expect(r.m.state.crashed).toBe(false);
      expect(r.phases).toEqual(['takeoff', 'upwind', 'crosswind', 'downwind', 'base', 'final', 'flare', 'rollout', 'hold']);
      expect(r.maxAlt).toBeGreaterThan(r.ap.patternHeight * 0.75);
      expect(r.maxAlt).toBeLessThan(r.ap.patternHeight * 1.4);
      expect(r.minAglAirborne).toBeGreaterThan(50);
      expect(r.touchdown).not.toBeNull();
      // touchdown on the runway: within the first 1100 m and 20 m of the centreline
      expect(r.touchdown!.a).toBeGreaterThan(-50);
      expect(r.touchdown!.a).toBeLessThan(1100);
      expect(Math.abs(r.touchdown!.s)).toBeLessThan(20);
      expect(r.m.state.groundSpeed).toBeLessThan(2);
    });
  }

  it('waypoint pilot reaches a target at altitude', () => {
    const m = new FlightModel('pc21');
    resetTrimmed(m, { position: [0, 1500, 0], heading: 0, tas: 90 });
    const wp = new WaypointPilot(m);
    wp.setTarget(5000, 3000, 1800, 85);
    let reached = false;
    for (let t = 0; t < 240 && !m.state.crashed; t += 1 / 60) {
      wp.update(1 / 60);
      m.step(1 / 60, wp.controls, still, flat);
      if (wp.distance() < 300) { reached = true; break; }
    }
    expect(m.state.crashed).toBe(false);
    expect(reached).toBe(true);
  });
});
