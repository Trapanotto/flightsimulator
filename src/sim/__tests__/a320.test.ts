// Airbus A320-200: envelope vs book, Airbus normal-law protections, ground ops, ditching.
import { describe, expect, it } from 'vitest';
import { PlaneSurface } from '../env';
import { FlightModel } from '../model';
import { resetTrimmed, solveTrim } from '../trim';
import { tasFromCas } from '../atmosphere';
import { A320_CONF, buildA320 } from '../aircraft/a320';
import { defaultControls } from '../types';
import { flat, KT, lowestOffset, run, stallSpeed, trimmedModel } from './helpers';

const DEG = Math.PI / 180;
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
/** thrust lever of the CLB detent (N1 ≈ 89 % of the idle→TOGA range) */
const CLB = 0.8;

describe('A320 envelope (64 t, ISA)', () => {
  it('stall speeds: Vs1g clean 155–165 kt, VLS FULL 135–140 kt, V2 (1+F) 145–150 kt', () => {
    const vsClean = stallSpeed('a320', A320_CONF.CONF0, false) / KT;
    const vs1f = stallSpeed('a320', A320_CONF.CONF1F, false) / KT;
    const vsFull = stallSpeed('a320', A320_CONF.FULL, true) / KT;
    console.log(`[a320] Vs1g clean ${vsClean.toFixed(1)} kt, 1+F ${vs1f.toFixed(1)} (V2 ${(1.13 * vs1f).toFixed(1)}), FULL ${vsFull.toFixed(1)} (VLS ${(1.23 * vsFull).toFixed(1)})`);
    expect(vsClean).toBeGreaterThan(155); expect(vsClean).toBeLessThan(165);
    expect(1.23 * vsFull).toBeGreaterThan(135); expect(1.23 * vsFull).toBeLessThan(140);
    expect(1.13 * vs1f).toBeGreaterThan(145); expect(1.13 * vs1f).toBeLessThan(150);
  });

  it('climbs 12–15 m/s at 250 KCAS (FL100, CLB thrust)', () => {
    const m = new FlightModel('a320');
    const tas = tasFromCas(250 * KT, 3048);
    const t = solveTrim(m, { position: [0, 3048, 0], tas, throttle: CLB, flaps: 0, gearDown: false });
    const vs = tas * Math.sin(t.gamma);
    console.log(`[a320] climb 250 KCAS FL100 at CLB: ${vs.toFixed(1)} m/s (${(vs / 0.00508).toFixed(0)} fpm)`);
    expect(t.ok).toBe(true);
    expect(vs).toBeGreaterThan(12); expect(vs).toBeLessThan(15);
  });

  it('cruises at M0.78 FL350 burning 1150–1300 kg/h per engine; M0.82 reachable', () => {
    const m = new FlightModel('a320');
    const t = solveTrim(m, { position: [0, 10668, 0], tas: 0.78 * 296.54, gamma: 0, flaps: 0, gearDown: false });
    const ff = (m.engine.fuelFlow * 3600) / 2;
    const m2 = new FlightModel('a320');
    const t2 = solveTrim(m2, { position: [0, 10668, 0], tas: 0.82 * 296.54, gamma: 0, flaps: 0, gearDown: false });
    console.log(`[a320] M0.78 FL350: lever ${t.throttle.toFixed(2)}, AoA ${(t.alpha / DEG).toFixed(1)}°, ${ff.toFixed(0)} kg/h/eng, L/D ${(m.mass * 9.81 / m.engine.thrust).toFixed(1)}; M0.82 lever ${t2.throttle.toFixed(2)}`);
    expect(t.ok).toBe(true);
    expect(ff).toBeGreaterThan(1150); expect(ff).toBeLessThan(1300);
    expect(t2.ok).toBe(true);
  });

  it('engine spools idle → TOGA (95 % thrust) in 6–8 s', () => {
    const m = new FlightModel('a320');
    const c = defaultControls();
    c.parkingBrake = true;
    m.placeOnGround([0, 0, 0], 0, flat);
    run(m, c, 5);
    const t0 = m.engine.thrust;
    c.throttle = 1;
    let tMax = 0, t95 = NaN;
    run(m, c, 15, flat, (t) => { tMax = Math.max(tMax, m.engine.thrust); });
    const m2 = new FlightModel('a320');
    m2.placeOnGround([0, 0, 0], 0, flat);
    run(m2, c, 0.01);
    c.throttle = 0; run(m2, c, 5); c.throttle = 1;
    run(m2, c, 15, flat, (t) => { if (Number.isNaN(t95) && m2.engine.thrust > 0.95 * tMax) t95 = t; });
    console.log(`[a320] idle thrust ${(t0 / 1000).toFixed(1)} kN, TOGA static ${(tMax / 1000).toFixed(0)} kN, 95 % after ${t95.toFixed(1)} s`);
    expect(t95).toBeGreaterThan(6); expect(t95).toBeLessThan(8);
    expect(m.state.groundSpeed).toBeLessThan(0.1); // brakes hold TOGA
  });
});

describe('A320 ground operations', () => {
  const takeOff = (lever: number) => {
    const m = new FlightModel('a320');
    const c = defaultControls();
    m.placeOnGround([0, 0, 0], 0, flat);
    c.flaps = A320_CONF.CONF1F;
    run(m, c, 30); // flaps out, stabiliser at the take-off setting
    c.throttle = lever;
    const z0 = m.state.position[2];
    let lift = NaN, vlof = 0, rotate = false, air = 0;
    run(m, c, 90, flat, () => {
      const s = m.state;
      c.yaw = clamp1(-4 * (((s.heading + Math.PI) % (2 * Math.PI)) - Math.PI));
      if (s.ias > 140 * KT) rotate = true;
      // rotate ~3°/s towards 15°
      const target = rotate ? Math.min(15 * DEG, s.pitch + 1.5 * DEG) : 0;
      c.pitch = rotate ? clamp1(6 * (target - s.pitch) - 3 * s.angularVelocity[0] + 0.3) : 0;
      if (!s.onGround) { if (air === 0) { lift = -(s.position[2] - z0); vlof = s.ias; } air += 1 / 240; } else air = 0;
      return air > 3;
    });
    expect(m.state.crashed).toBe(false);
    return { lift, vlof };
  };
  it('take-off ground roll (64 t, CONF 1+F, ISA SL): FLEX 1500–1900 m, TOGA shorter', () => {
    const toga = takeOff(1);
    const flex = takeOff(0.77);
    console.log(`[a320] take-off ground roll TOGA ${toga.lift.toFixed(0)} m (VLOF ${(toga.vlof / KT).toFixed(0)} kt), FLEX (lever 0.77) ${flex.lift.toFixed(0)} m (VLOF ${(flex.vlof / KT).toFixed(0)} kt)`);
    expect(flex.lift).toBeGreaterThan(1500); expect(flex.lift).toBeLessThan(1900);
    expect(toga.lift).toBeGreaterThan(950); expect(toga.lift).toBeLessThan(1400);
  });

  it('landing: CONF FULL approach, flare, ground spoilers + reversers + brakes: roll 800–1100 m', () => {
    const vapp = 137 * KT;
    const { m, c } = trimmedModel('a320', vapp, 200, { flaps: A320_CONF.FULL, gearDown: true, gamma: -3 * DEG });
    let td = NaN, zTd = 0, maxSink = 0, spoilers = 0, reverse = 0, flared = false;
    let thrI = c.throttle;
    run(m, c, 200, flat, (t) => {
      const s = m.state;
      if (Number.isNaN(td)) {
        // approach: hold 3° path; autothrust holds Vapp; flare at 30 ft
        if (s.agl > 9) {
          const vsT = -vapp * Math.sin(3 * DEG);
          c.pitch = clamp1(0.04 * (vsT - s.verticalSpeed));
          thrI = Math.max(0, Math.min(1, thrI + 0.02 * (vapp - s.ias) / 240 * 60));
          c.throttle = thrI;
        } else {
          flared = true;
          c.throttle = 0;
          c.pitch = clamp1(0.25 * (-0.8 - s.verticalSpeed));
        }
        c.roll = clamp1(-2 * s.roll);
        if (s.onGround) { td = t; zTd = s.position[2]; maxSink = 0; }
      } else {
        c.pitch = 0; c.throttle = 0;
        if (t > td + 1) c.brake = 1;
        maxSink = Math.max(maxSink, 0);
        spoilers = Math.max(spoilers, s.speedBrake);
        reverse = Math.max(reverse, m.engine.reverser);
        c.yaw = clamp1(-4 * (((s.heading + Math.PI) % (2 * Math.PI)) - Math.PI));
        if (s.groundSpeed < 0.5) return true;
      }
    });
    const roll = -(m.state.position[2] - zTd);
    console.log(`[a320] landing roll ${roll.toFixed(0)} m (flared ${flared}, spoilers ${spoilers.toFixed(2)}, reversers ${reverse.toFixed(2)})`);
    expect(m.state.crashed).toBe(false);
    expect(spoilers).toBeGreaterThan(0.95);
    expect(reverse).toBeGreaterThan(0.9);
    expect(roll).toBeGreaterThan(800); expect(roll).toBeLessThan(1100);
  });
});

describe('A320 normal law', () => {
  it('hands-off cruise stays stable for 60 s', () => {
    const { m, c } = trimmedModel('a320', 0.78 * 296.54, 10668, { gearDown: false });
    const h0 = m.state.altitude, v0 = m.state.tas, hdg0 = m.state.heading;
    run(m, c, 60);
    console.log(`[a320] hands-off 60 s: Δh ${(m.state.altitude - h0).toFixed(1)} m, ΔV ${(m.state.tas - v0).toFixed(2)} m/s, bank ${(m.state.roll / DEG).toFixed(2)}°`);
    expect(Math.abs(m.state.altitude - h0)).toBeLessThan(30);
    expect(Math.abs(m.state.tas - v0)).toBeLessThan(3);
    expect(Math.abs(Math.atan2(Math.sin(m.state.heading - hdg0), Math.cos(m.state.heading - hdg0)))).toBeLessThan(2 * DEG);
  });

  it('full back stick: AoA stays below alpha max, alpha floor sets TOGA, no stall', () => {
    for (const [flaps, gear] of [[A320_CONF.CONF0, false], [A320_CONF.FULL, true]] as const) {
      const { m, c } = trimmedModel('a320', flaps ? 150 * KT : 220 * KT, 3000, { flaps, gearDown: gear });
      const aMax = (m.def.fcs.fbw!.airbus!.alphaMax as number[])[flaps ? 5 : 0];
      c.throttle = 0;
      let maxA = 0, floor = false, stalled = false;
      run(m, c, 10);
      c.pitch = 1;
      run(m, c, 60, flat, () => {
        maxA = Math.max(maxA, m.state.aoa);
        floor ||= m.fcs.alphaFloor;
        stalled ||= m.state.stalled;
      });
      console.log(`[a320] full back stick flaps ${flaps}: max AoA ${(maxA / DEG).toFixed(1)}° (alpha max ${(aMax / DEG).toFixed(1)}°), alpha floor ${floor}, final ${(m.state.ias / KT).toFixed(0)} KIAS pitch ${(m.state.pitch / DEG).toFixed(1)}°`);
      expect(maxA).toBeLessThan(aMax + 0.5 * DEG);
      expect(floor).toBe(true);
      expect(stalled).toBe(false);
      expect(m.state.crashed).toBe(false);
    }
  });

  it('roll: 15°/s rate, bank held ≤33° hands-off, back to 33° from beyond, 67° limit', () => {
    const { m, c } = trimmedModel('a320', 250 * KT, 3000, { gearDown: false });
    const hold = () => { c.pitch = clamp1(0.08 * -m.state.verticalSpeed); }; // pilot keeps the altitude
    c.roll = 1;
    let pMax = 0;
    run(m, c, 1.5, flat, () => { hold(); pMax = Math.max(pMax, -m.state.angularVelocity[2]); });
    run(m, c, 0.3, flat, hold);
    c.roll = 0;
    run(m, c, 3, flat, hold);
    const b1 = m.state.roll;
    run(m, c, 15, flat, hold);
    const b2 = m.state.roll;
    c.roll = 1; c.throttle = 1;
    let bMax = 0;
    run(m, c, 20, flat, () => { hold(); bMax = Math.max(bMax, m.state.roll); });
    c.roll = 0;
    run(m, c, 20, flat, hold);
    const b3 = m.state.roll;
    console.log(`[a320] roll rate ${(pMax / DEG).toFixed(1)}°/s, bank held ${(b1 / DEG).toFixed(1)}→${(b2 / DEG).toFixed(1)}°, full stick max ${(bMax / DEG).toFixed(1)}°, released → ${(b3 / DEG).toFixed(1)}°`);
    expect(pMax / DEG).toBeGreaterThan(12); expect(pMax / DEG).toBeLessThan(17);
    expect(Math.abs(b2 - b1)).toBeLessThan(2 * DEG);
    expect(bMax).toBeLessThan(68 * DEG); expect(bMax).toBeGreaterThan(60 * DEG);
    expect(b3).toBeLessThan(35 * DEG); expect(b3).toBeGreaterThan(29 * DEG);
  });

  it('high-speed protection: full forward stick + TOGA from cruise stays below MMO+0.04 / VMO+20 kt', () => {
    const { m, c } = trimmedModel('a320', 0.78 * 296.54, 10668, { gearDown: false });
    c.throttle = 1; c.pitch = -1;
    let maxM = 0, maxIas = 0, minPitch = 0;
    run(m, c, 90, flat, () => { maxM = Math.max(maxM, m.state.mach); maxIas = Math.max(maxIas, m.state.ias); minPitch = Math.min(minPitch, m.state.pitch); });
    console.log(`[a320] HSP dive: max M${maxM.toFixed(3)}, max ${(maxIas / KT).toFixed(0)} KIAS, min pitch ${(minPitch / DEG).toFixed(1)}°`);
    expect(maxM).toBeLessThan(0.86);
    expect(maxIas).toBeLessThan(370 * KT);
    expect(minPitch).toBeGreaterThan(-15.5 * DEG);
    expect(m.state.crashed).toBe(false);
  });

  it('pitch attitude limited to +30°', () => {
    const { m, c } = trimmedModel('a320', 300 * KT, 3000, { gearDown: false });
    c.throttle = 1; c.pitch = 1;
    let maxP = 0;
    run(m, c, 25, flat, () => { maxP = Math.max(maxP, m.state.pitch); });
    console.log(`[a320] max pitch with full back stick ${(maxP / DEG).toFixed(1)}°`);
    expect(maxP).toBeLessThan(31.5 * DEG);
  });

  it('unoccupied keeps flying wings level for 3 min', () => {
    const { m, c } = trimmedModel('a320', 250 * KT, 3000, { gearDown: false });
    const h0 = m.state.altitude;
    m.setOccupied(false);
    c.pitch = -1; c.roll = 1; c.throttle = 0; // ignored
    run(m, c, 180);
    console.log(`[a320] unoccupied 3 min: Δh ${(m.state.altitude - h0).toFixed(0)} m, bank ${(m.state.roll / DEG).toFixed(1)}°`);
    expect(m.state.crashed).toBe(false);
    expect(Math.abs(m.state.altitude - h0)).toBeLessThan(100);
  });

  it('10-minute random-control fuzz stays finite and never stalls', () => {
    const { m, c } = trimmedModel('a320', 250 * KT, 6000, { gearDown: false });
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    let maxA = 0, stalledT = 0;
    for (let k = 0; k < 600; k++) {
      c.pitch = rnd(); c.roll = rnd(); c.yaw = rnd() * 0.5;
      c.throttle = (rnd() + 1) / 2; c.speedBrake = Math.max(0, rnd());
      c.flaps = m.state.ias < 200 * KT ? Math.abs(rnd()) : 0;
      run(m, c, 1, null, () => { maxA = Math.max(maxA, m.state.aoa); if (m.state.stalled) stalledT += 1 / 240; });
      for (const v of [...m.state.position, ...m.state.velocity, ...m.state.angularVelocity]) expect(Number.isFinite(v)).toBe(true);
    }
    console.log(`[a320] fuzz: max AoA ${(maxA / DEG).toFixed(1)}°, stalled ${stalledT.toFixed(1)} s, final ${(m.state.altitude).toFixed(0)} m`);
    expect(maxA).toBeLessThan(17 * DEG);
    expect(stalledT).toBe(0);
  });
});

describe('A320 ditching', () => {
  const lake = new PlaneSurface(400, true);
  const ditch = (def = buildA320(), gearDown = false, sink = 1.2, tas = 135 * KT) => {
    const m = new FlightModel('a320');
    m.setAircraft('a320', def);
    const c = defaultControls();
    resetTrimmed(m, { position: [0, 2000, 0], heading: 0, tas, flaps: A320_CONF.FULL, gearDown }, c);
    m.state.position[1] = 400 - lowestHull(m, gearDown) + 0.3;
    m.state.velocity[1] = -sink;
    c.throttle = 0;
    return { m, c };
  };
  it('gentle gear-up ditching floats for minutes, then sinks', () => {
    const def = buildA320();
    def.ditch!.floatTime = 240;
    const { m, c } = ditch(def);
    let maxDecel = 0;
    run(m, c, 180, lake, () => { maxDecel = Math.max(maxDecel, -m.state.gForce[2]); });
    console.log(`[a320] ditched: after 180 s onWater ${m.state.onWater}, crashed ${m.state.crashed}, gs ${m.state.groundSpeed.toFixed(1)} m/s, CG ${(m.state.position[1] - 400).toFixed(2)} m above water, pitch ${(m.state.pitch / DEG).toFixed(1)}°`);
    expect(m.state.crashed).toBe(false);
    expect(m.state.onWater).toBe(true);
    expect(m.damage.sinking).toBe(true);
    expect(m.state.groundSpeed).toBeLessThan(2);
    run(m, c, 120, lake);
    expect(m.state.crashed).toBe(true);
    expect(m.state.crash?.water).toBe(true);
  });
  it('fast, gear-down or hard ditching breaks up', () => {
    for (const [gear, sink, tas] of [[true, 1, 135 * KT], [false, 5, 135 * KT], [false, 1, 165 * KT]] as const) {
      const { m, c } = ditch(buildA320(), gear, sink, tas);
      run(m, c, 30, lake);
      expect(m.state.crashed).toBe(true);
      expect(m.state.crash?.water).toBe(true);
    }
  });
});

/** lowest hull point (and wheels if down) relative to the CG, world y */
function lowestHull(m: FlightModel, wheels: boolean) {
  const p = new Float64Array(3);
  let lo = wheels ? lowestOffset(m) : 0;
  for (const h of m.def.hull) { m.toWorld(p, h.pos[0], h.pos[1], h.pos[2]); lo = Math.min(lo, p[1]); }
  return lo;
}
