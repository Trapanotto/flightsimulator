// Acceptance tests – ground handling: take-off roll, landing, parking on a slope.
import { describe, expect, it } from 'vitest';
import { wrapPi } from '../../core/math';
import { PlaneSurface } from '../env';
import { FlightModel } from '../model';
import { resetTrimmed } from '../trim';
import { defaultControls, type AircraftId } from '../types';
import { flat, KT, lowestOffset, run } from './helpers';

function takeoff(id: AircraftId, flaps: number, throttle: number, theta: number) {
  const m = new FlightModel(id);
  const c = defaultControls();
  m.placeOnGround([0, 0, 0], 0, flat);
  c.flaps = flaps; c.gearDown = true; c.parkingBrake = false; c.brake = 1; c.throttle = throttle;
  run(m, c, 10); // run-up against the brakes (engine spool / AB light)
  const x0 = m.state.position[2];
  c.brake = 0;
  let airborne = 0, liftoff = NaN, integ = 0;
  const vr = m.info.vr;
  run(m, c, 90, flat, (t) => {
    const s = m.state;
    c.yaw = Math.max(-1, Math.min(1, 3 * wrapPi(0 - s.heading) + 0.8 * s.angularVelocity[1]));
    c.roll = Math.max(-1, Math.min(1, -2 * s.roll));
    if (s.ias >= vr) {
      integ += (theta - s.pitch) * 3 / 240;
      c.pitch = Math.max(-1, Math.min(1, 10 * (theta - s.pitch) + integ - 2 * s.angularVelocity[0]));
    }
    const wow = s.gearCompression.some((x) => x > 0);
    if (!wow) { if (airborne === 0) liftoff = -(s.position[2] - x0); airborne += 1 / 240; } else airborne = 0;
    void t;
    return airborne > 0.5;
  });
  return { dist: liftoff, m };
}

describe('take-off ground roll (±25 %)', () => {
  const cases: [AircraftId, number, number, number, number][] = [
    ['c172', 0, 1, 11 * Math.PI / 180, 293], // POH: 960 ft, flaps 0, 2550 lb, SL ISA
    ['pc21', 0.4, 1, 9 * Math.PI / 180, 600], // brief: 500–700 m
    ['fa18', 0.5, 1, 11 * Math.PI / 180, 525], // AB, half flaps: 450–600 m
  ];
  for (const [id, flaps, thr, theta, book] of cases) {
    it(id, () => {
      const { dist, m } = takeoff(id, flaps, thr, theta);
      console.log(`[takeoff] ${id}: ground roll ${dist.toFixed(0)} m (book ${book} m)`);
      expect(m.state.crashed).toBe(false);
      expect(Math.abs(dist / book - 1)).toBeLessThan(0.25);
    });
  }
});

function landing(id: AircraftId, sink: number, vapp?: number, extraSink = 0) {
  const m = new FlightModel(id);
  const c = defaultControls();
  const V = vapp ?? m.info.vapp;
  const gamma = -Math.asin(sink / V);
  const t = resetTrimmed(m, { position: [0, 50, 0], heading: 0, tas: V, flaps: 1, gearDown: true, gamma }, c);
  // put the lowest wheel 1.5 m above the runway
  const off = m.state.agl - 50;
  void off;
  const t2 = resetTrimmed(m, { position: [0, 1.5 - lowestOffset(m), 0], heading: 0, tas: V, flaps: 1, gearDown: true, gamma }, c);
  m.state.velocity[1] -= extraSink;
  let touched = false, bounces = 0, air = 0, wasGround = false, tdSink = 0;
  run(m, c, 25, flat, () => {
    const s = m.state;
    if (s.onGround && !touched) { touched = true; tdSink = -s.verticalSpeed; c.throttle = 0; }
    if (touched) {
      if (!s.onGround) { air += 1 / 240; if (wasGround && air > 0.15) { bounces++; wasGround = false; } }
      else { air = 0; wasGround = true; c.brake = 0.4; }
      c.pitch = 0;
    }
  });
  return { m, t: t2.ok ? t2 : t, touched, bounces, tdSink };
}

describe('landing at 1.5 m/s sink', () => {
  for (const id of ['c172', 'pc21', 'fa18'] as AircraftId[]) {
    it(id, () => {
      const r = landing(id, 1.5);
      console.log(`[landing] ${id}: trim ${r.t.ok}, touchdown sink ${r.tdSink.toFixed(2)} m/s, bounces ${r.bounces}, final gs ${r.m.state.groundSpeed.toFixed(1)}`);
      expect(r.touched).toBe(true);
      expect(r.m.state.crashed).toBe(false);
      expect(r.bounces).toBeLessThanOrEqual(2);
    });
  }
  it('fa18 250 kt touchdown is numerically stable', () => {
    const r = landing('fa18', 1.0, 250 * KT);
    const s = r.m.state;
    expect(r.touched).toBe(true);
    for (const v of [...s.position, ...s.velocity, ...s.angularVelocity]) expect(Number.isFinite(v)).toBe(true);
    expect(s.crashed).toBe(false);
  });
  it('hard landing collapses the gear / crashes', () => {
    const r = landing('c172', 1.5, undefined, 5.5);
    expect(r.m.damage.gearCollapsed.some((x) => x) || r.m.state.crashed).toBe(true);
  });
});

describe('parked with parking brake on a 2 % slope', () => {
  for (const id of ['c172', 'pc21', 'fa18', 'c172f'] as AircraftId[]) {
    for (const hdg of [Math.PI / 2, 0]) {
      it(`${id} heading ${(hdg * 57.3).toFixed(0)}°`, () => {
        const m = new FlightModel(id);
        const c = defaultControls();
        c.engineOn = false; c.parkingBrake = true; c.throttle = 0;
        const slope = new PlaneSurface(0, false, 0.02, 0);
        m.placeOnGround([0, 0, 0], hdg, slope);
        const p0 = [...m.state.position];
        let maxD = 0;
        run(m, c, 60, slope, () => { maxD = Math.max(maxD, Math.hypot(m.state.position[0] - p0[0], m.state.position[1] - p0[1], m.state.position[2] - p0[2])); });
        console.log(`[parked] ${id} hdg ${(hdg * 57.3).toFixed(0)}: max displacement ${(maxD * 100).toFixed(2)} cm`);
        expect(maxD).toBeLessThan(0.05);
        expect(m.state.crashed).toBe(false);
      });
    }
  }
  it('unoccupied parked aircraft stays put indefinitely (10 min)', () => {
    const m = new FlightModel('pc21');
    const c = defaultControls();
    c.engineOn = false; c.parkingBrake = true;
    const slope = new PlaneSurface(0, false, 0.02, 0);
    m.placeOnGround([0, 0, 0], 1, slope);
    run(m, c, 1, slope);
    m.setOccupied(false);
    c.parkingBrake = false; c.pitch = 1; // input changes after leaving are ignored
    const p0 = [...m.state.position];
    run(m, c, 600, slope);
    expect(Math.hypot(m.state.position[0] - p0[0], m.state.position[2] - p0[2])).toBeLessThan(0.05);
  }, 60000);
});
