import { describe, expect, it } from 'vitest';
import { createState } from '../../../sim/model';
import { AIRCRAFT_INFO } from '../../../sim/aircraft';
import {
  altimeterPointers, attitudeFromQuat, ballAngle, dialAngle, fmtHeading, hudProject, indicatedAltitudeFt, InstrumentModel,
  rollingDigits, tcSymbolAngle, turnCoordinatorRate, turnRate, vsiAngle, ASI_C172, DEG2RAD,
} from '../instruments';
import { BonePose, DisplayScheduler, lightLevels, nightFactor } from '../runtime';
import { PHOTOMETRY, NIT } from '../../render/emission';

type Q = [number, number, number, number];
const qAxis = (ax: [number, number, number], a: number): Q => [ax[0] * Math.sin(a / 2), ax[1] * Math.sin(a / 2), ax[2] * Math.sin(a / 2), Math.cos(a / 2)];
const qMul = (a: Q, b: Q): Q => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
/** Body→world quaternion from heading (0 = north, + east), pitch (+ up), roll (+ right wing down). */
const attQ = (hdgDeg: number, pitchDeg: number, rollDeg: number) =>
  qMul(qMul(qAxis([0, 1, 0], -hdgDeg * DEG2RAD), qAxis([1, 0, 0], pitchDeg * DEG2RAD)), qAxis([0, 0, 1], -rollDeg * DEG2RAD));
const D = (r: number) => r / DEG2RAD;

describe('attitude from quaternion', () => {
  it('level north', () => {
    const a = attitudeFromQuat([0, 0, 0, 1]);
    expect(D(a.pitch)).toBeCloseTo(0, 6); expect(D(a.roll)).toBeCloseTo(0, 6); expect(D(a.heading)).toBeCloseTo(0, 6);
  });
  it('heading east, pitch up 10°, right bank 30°', () => {
    const a = attitudeFromQuat(attQ(90, 10, 30));
    expect(D(a.heading)).toBeCloseTo(90, 4);
    expect(D(a.pitch)).toBeCloseTo(10, 4);
    expect(D(a.roll)).toBeCloseTo(30, 4);
  });
  it('left bank is negative', () => { expect(D(attitudeFromQuat(attQ(200, -5, -45)).roll)).toBeCloseTo(-45, 4); });
  it('inverted flight: roll ±180, pitch keeps its sign, heading continuous', () => {
    const a = attitudeFromQuat(attQ(45, 5, 180));
    expect(Math.abs(D(a.roll))).toBeCloseTo(180, 3);
    expect(D(a.pitch)).toBeCloseTo(5, 3);
    expect(D(a.heading)).toBeCloseTo(45, 2);
  });
  it('near-vertical climb gives a finite heading', () => {
    const a = attitudeFromQuat(attQ(30, 89.9, 0));
    expect(D(a.pitch)).toBeCloseTo(89.9, 2);
    expect(Number.isFinite(a.heading)).toBe(true);
  });
});

describe('altimeter', () => {
  it('three pointers', () => {
    const p = altimeterPointers(12345);
    expect(p.hundreds / (2 * Math.PI)).toBeCloseTo(0.345, 6);
    expect(p.thousands / (2 * Math.PI)).toBeCloseTo(0.2345, 6);
    expect(p.tenThousands / (2 * Math.PI)).toBeCloseTo(0.12345, 6);
  });
  it('pressure altitude with QNH', () => {
    expect(indicatedAltitudeFt(1000, 1013.25)).toBeCloseTo(3280.84, 0);
    // higher QNH → altimeter reads higher than the standard pressure altitude
    expect(indicatedAltitudeFt(1000, 1023.25)).toBeGreaterThan(indicatedAltitudeFt(1000, 1013.25) + 250);
  });
});

describe('turn coordinator / ball / VSI / tapes', () => {
  it('standard-rate turn puts the symbol on the 20° mark', () => {
    expect(D(tcSymbolAngle(3 * DEG2RAD))).toBeCloseTo(20, 6);
    expect(D(tcSymbolAngle(-30 * DEG2RAD))).toBeCloseTo(-40, 6);
  });
  it('turn rate from yaw rate in level flight (yaw-left rate positive → left turn negative)', () => {
    expect(D(turnRate([0, 0, 0, 1], [0, 0.05, 0]))).toBeCloseTo(-D(0.05), 4);
    // TC also senses roll rate (canted gyro)
    expect(turnCoordinatorRate([0, 0, -0.2])).not.toBe(0);
  });
  it('ball: right lateral acceleration felt → ball moves left; inverted → end stop', () => {
    expect(ballAngle([0.1, 1, 0])).toBeLessThan(0);
    expect(ballAngle([-0.1, 1, 0])).toBeGreaterThan(0);
    expect(Math.abs(D(ballAngle([0.01, -1, 0])))).toBeCloseTo(16, 6);
    expect(ballAngle([0, 1, 0])).toBeCloseTo(0, 9);
  });
  it('VSI zero at 9 o\'clock, saturates', () => {
    expect(D(vsiAngle(0))).toBeCloseTo(-90, 6);
    expect(D(vsiAngle(1000))).toBeCloseTo(-5, 6);
    expect(D(vsiAngle(1e6))).toBeCloseTo(-90 + 170 * 1.04, 3);
  });
  it('ASI dial clamps', () => {
    expect(D(dialAngle(-5, ASI_C172))).toBe(0);
    expect(D(dialAngle(120, ASI_C172))).toBeCloseTo(28 + (310 * 80) / 160, 6);
    expect(D(dialAngle(9999, ASI_C172))).toBe(345);
    expect(dialAngle(NaN, ASI_C172)).toBe(0);
  });
  it('rolling digits and tape rounding', () => {
    const r = rollingDigits(12345);
    expect(r.major).toBe(123); expect(r.minor).toBe(40); expect(r.next).toBe(60); expect(r.frac).toBeCloseTo(0.25, 6);
    expect(rollingDigits(-250).sign).toBe(-1);
    expect(fmtHeading(0)).toBe('360'); expect(fmtHeading(359.6)).toBe('360'); expect(fmtHeading(5.2)).toBe('005');
  });
  it('HUD gnomonic projection', () => {
    const o = [0, 0, 0];
    expect(hudProject([0, 0, 0, 1], 0, 0, -1, 0, o)).toBe(true);
    expect(o[0]).toBeCloseTo(0, 9); expect(o[1]).toBeCloseTo(0, 9);
    hudProject([0, 0, 0, 1], 0, Math.sin(0.1), -Math.cos(0.1), 0, o);
    expect(o[1]).toBeCloseTo(Math.tan(0.1), 9);
    expect(hudProject([0, 0, 0, 1], 0, 0, 1, 0, o)).toBe(false);
  });
});

describe('instrument model', () => {
  it('stays finite with garbage input and lags the VSI', () => {
    const m = new InstrumentModel('c172');
    const s = createState('c172');
    const info = AIRCRAFT_INFO.c172;
    s.verticalSpeed = 5; s.engineRunning = true; s.propRpm = 2400; s.fuel = 100; s.fuelCapacity = 145;
    m.update(s, info, 0.02, 12);
    s.verticalSpeed = 0;
    m.update(s, info, 0.02, 12);
    expect(m.vsiFpm).toBeGreaterThan(900); // lags the step back to 0
    Object.assign(s, { ias: NaN, altitude: Infinity, verticalSpeed: NaN, fuel: NaN, engineN: -1, propRpm: 1e9, aoa: NaN });
    s.gForce = new Float64Array([NaN, NaN, NaN]) as unknown as typeof s.gForce;
    for (let i = 0; i < 10; i++) m.update(s, info, 0.05, NaN);
    for (const v of [m.iasKt, m.altFt, m.vsiFpm, m.ball.x, m.compass.x, m.eng.rpm, m.eng.oilTempC, m.tcAngle, m.gLoad, m.timeOfDay]) expect(Number.isFinite(v)).toBe(true);
  });
  it('gear lights follow the transit, gear warning when handle and gear disagree', () => {
    const m = new InstrumentModel('pc21');
    const s = createState('pc21');
    const info = AIRCRAFT_INFO.pc21;
    s.gear = 0.5; s.controls.gearDown = true;
    m.update(s, info, 0.02, 12);
    expect(m.gearLights[1]).toBe('transit');
    expect(m.gearHandleLight).toBe(true);
    s.gear = 1;
    m.update(s, info, 0.02, 12);
    expect(m.gearLights).toEqual(['down', 'down', 'down']);
    expect(m.gearHandleLight).toBe(false);
  });
});

describe('runtime', () => {
  it('scheduler staggers and respects the per-frame cap', () => {
    const s = new DisplayScheduler([25, 25, 10, 2], 2);
    let paints = 0;
    const due: number[] = [];
    for (let f = 0; f < 600; f++) {
      const t = f / 60;
      s.due(t, due);
      expect(due.length).toBeLessThanOrEqual(2);
      for (const i of due) { s.done(i, t); paints++; }
    }
    // 10 s at (25+25+10+2) Hz ≈ 620 paints, capped at 2 per frame
    expect(paints).toBeGreaterThan(450);
    expect(paints).toBeLessThan(700);
  });
  it('night factor + light levels', () => {
    expect(nightFactor(0.8, [3, 3, 3])).toBe(0);
    expect(nightFactor(-0.3, [0.001, 0.001, 0.001])).toBe(1);
    const d = lightLevels(0), n = lightLevels(1);
    // absolute radiances (engine units): sunlight-readable by day, a few cd/m² when fully dimmed at night
    expect(d.back).toBe(0); expect(d.display).toBeCloseTo(PHOTOMETRY.displayDay, 6);
    expect(n.back).toBe(1); expect(n.display).toBeCloseTo(PHOTOMETRY.displayNight, 9);
    expect(n.display / NIT).toBeLessThan(5);
    expect(n.lamp).toBeCloseTo(PHOTOMETRY.lampNight, 9);
    expect(n.hud).toBeLessThan(d.hud * 0.01);
    expect(Number.isFinite(lightLevels(NaN).display)).toBe(true);
  });
  it('bone pose packs identity rows for the rest pose', () => {
    const pose = new BonePose({ id: 't', bones: [{ name: 'root', parent: -1 }] } as never);
    const p = pose.evaluate({} as never);
    expect(Array.from(p.slice(0, 12))).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  });
});
