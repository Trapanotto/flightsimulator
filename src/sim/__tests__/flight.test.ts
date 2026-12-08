// Acceptance tests – in-flight envelope and stability (still air, flat ground at 0 m).
import { describe, expect, it } from 'vitest';
import { makeRng } from '../../core/math';
import { resetTrimmed } from '../trim';
import { FlightModel } from '../model';
import { defaultControls, type AircraftId } from '../types';
import { climbRate, KT, maxLevelSpeed, run, stallSpeed, still, trimmedModel } from './helpers';

const CRUISE: Record<'c172' | 'pc21' | 'fa18', { tas: number; alt: number }> = {
  c172: { tas: 57, alt: 1500 }, // ~110 KTAS
  pc21: { tas: 135, alt: 3000 },
  fa18: { tas: 210, alt: 5000 },
};
const IDS = ['c172', 'pc21', 'fa18'] as const;

// Book values (see the aircraft data files for sources). Speeds in KCAS / KTAS.
const BOOK = {
  c172: { vs: 53, vs0: 48, vmax: 126, climb: 3.7 },
  pc21: { vs: 92, vs0: 81, vmax: 320, climb: 21.6 },
  fa18: { vs: 125, vs0: 118, vmaxSL: 340, climbMilMin: 100 },
};

describe('trimmed level flight hands-off (60 s)', () => {
  for (const id of IDS) {
    it(id, () => {
      const { m, c, t } = trimmedModel(id, CRUISE[id].tas, CRUISE[id].alt);
      expect(t.ok).toBe(true);
      const y0 = m.state.position[1], v0 = m.state.tas;
      let dy = 0, dv = 0;
      run(m, c, 60, null, () => { dy = Math.max(dy, Math.abs(m.state.position[1] - y0)); dv = Math.max(dv, Math.abs(m.state.tas - v0)); });
      expect(dy).toBeLessThan(15);
      expect(dv).toBeLessThan(3);
    });
  }
});

describe('1-g stall speed (±10 %)', () => {
  for (const id of IDS) {
    it(id, () => {
      const vs = stallSpeed(id, 0, false) / KT;
      const vs0 = stallSpeed(id, 1, true) / KT;
      console.log(`[stall] ${id}: clean ${vs.toFixed(1)} kt (book ${BOOK[id].vs}), landing ${vs0.toFixed(1)} kt (book ${BOOK[id].vs0})`);
      expect(Math.abs(vs / BOOK[id].vs - 1)).toBeLessThan(0.1);
      expect(Math.abs(vs0 / BOOK[id].vs0 - 1)).toBeLessThan(0.1);
    });
  }
});

describe('max level speed (±8 %)', () => {
  it('c172 SL', () => {
    const v = maxLevelSpeed('c172', 0, 40, 90) / KT;
    console.log(`[vmax] c172 SL ${v.toFixed(1)} KTAS (book 126)`);
    expect(Math.abs(v / BOOK.c172.vmax - 1)).toBeLessThan(0.08);
  });
  it('pc21 SL', () => {
    const v = maxLevelSpeed('pc21', 0, 100, 220) / KT;
    console.log(`[vmax] pc21 SL ${v.toFixed(1)} KTAS (book ~320)`);
    expect(Math.abs(v / BOOK.pc21.vmax - 1)).toBeLessThan(0.08);
  });
  it('fa18 SL and 11 km (AB)', () => {
    const v = maxLevelSpeed('fa18', 0, 200, 450);
    const m11 = maxLevelSpeed('fa18', 11000, 300, 700) / 295.07;
    console.log(`[vmax] fa18 SL ${v.toFixed(0)} m/s (book ~340), 11 km M${m11.toFixed(2)} (book 1.6–1.9)`);
    expect(Math.abs(v / BOOK.fa18.vmaxSL - 1)).toBeLessThan(0.08);
    expect(m11).toBeGreaterThan(1.6);
    expect(m11).toBeLessThan(1.9);
  });
});

describe('SL climb rate at Vy (±20 %)', () => {
  it('c172 @74 KIAS', () => {
    const vs = climbRate('c172', 74 * KT).vs;
    console.log(`[climb] c172 ${vs.toFixed(2)} m/s (book 3.7)`);
    expect(Math.abs(vs / BOOK.c172.climb - 1)).toBeLessThan(0.2);
  });
  it('pc21 @160 KIAS', () => {
    const vs = climbRate('pc21', 160 * KT).vs;
    console.log(`[climb] pc21 ${vs.toFixed(2)} m/s (book 21.6)`);
    expect(Math.abs(vs / BOOK.pc21.climb - 1)).toBeLessThan(0.2);
  });
  it('fa18 mil power @480 KCAS', () => {
    const vs = climbRate('fa18', 480 * KT, 0.9).vs;
    console.log(`[climb] fa18 mil ${vs.toFixed(1)} m/s (book > 100)`);
    expect(vs).toBeGreaterThan(BOOK.fa18.climbMilMin);
    expect(vs).toBeLessThan(160);
  });
  it('climb trim holds in the time domain (20 s)', () => {
    for (const [id, v, thr] of [['c172', 74 * KT, 1], ['pc21', 160 * KT, 1]] as const) {
      const { m, c, t } = trimmedModel(id, v, 300, { throttle: thr, gearDown: false });
      const book = climbRate(id, v).vs;
      const y0 = m.state.position[1];
      run(m, c, 20, null);
      const vs = (m.state.position[1] - y0) / 20;
      expect(t.ok).toBe(true);
      expect(Math.abs(vs / book - 1)).toBeLessThan(0.15);
    }
  });
});

describe('roll rate at cruise (full aileron)', () => {
  const bounds: Record<string, [number, number]> = { c172: [40, 60], pc21: [150, 200], fa18: [180, 240] };
  for (const id of IDS) {
    it(id, () => {
      const { m, c } = trimmedModel(id, CRUISE[id].tas, CRUISE[id].alt);
      let pmax = 0;
      c.roll = 1;
      run(m, c, 2.5, null, () => { pmax = Math.max(pmax, -m.state.angularVelocity[2] * 57.2958); });
      console.log(`[roll] ${id}: ${pmax.toFixed(0)} deg/s (expected ${bounds[id][0]}–${bounds[id][1]})`);
      expect(pmax).toBeGreaterThan(bounds[id][0]);
      expect(pmax).toBeLessThan(bounds[id][1]);
    });
  }
});

describe('static / dynamic stability', () => {
  for (const id of IDS) {
    it(`${id} short period damps, phugoid bounded`, () => {
      const { m, c } = trimmedModel(id, CRUISE[id].tas, CRUISE[id].alt);
      const a0 = m.state.aoa;
      m.state.angularVelocity[0] += 0.12;
      let peak = 0, late = 0;
      run(m, c, 6, null, (t) => {
        const da = Math.abs(m.state.aoa - a0);
        if (t < 1.5) peak = Math.max(peak, da); else if (t > 4) late = Math.max(late, da);
      });
      expect(late).toBeLessThan(0.3 * peak);
      // phugoid: speed disturbance, altitude excursion must not grow
      const { m: m2, c: c2 } = trimmedModel(id, CRUISE[id].tas, CRUISE[id].alt);
      const y0 = m2.state.position[1];
      for (let i = 0; i < 3; i++) m2.state.velocity[i] *= 1.06;
      let amp1 = 0, amp2 = 0;
      run(m2, c2, 240, null, (t) => {
        const dy = Math.abs(m2.state.position[1] - y0);
        if (t < 120) amp1 = Math.max(amp1, dy); else amp2 = Math.max(amp2, dy);
      });
      console.log(`[phugoid] ${id}: first 120 s ±${amp1.toFixed(0)} m, next 120 s ±${amp2.toFixed(0)} m`);
      expect(amp2).toBeLessThan(amp1 * 1.3 + 20);
    });
    it(`${id} weathercock: sideslip returns`, () => {
      const { m, c } = trimmedModel(id, CRUISE[id].tas, CRUISE[id].alt);
      const b0 = m.state.sideslip;
      // inject 5° sideslip (lateral velocity) keeping speed
      const V = m.state.tas;
      m.toWorld(m.state.velocity, V * Math.sin(0.087), -V * Math.sin(m.state.aoa), -V * Math.cos(0.087) * Math.cos(m.state.aoa));
      let maxLate = 0;
      run(m, c, 15, null, (t) => { if (t > 10) maxLate = Math.max(maxLate, Math.abs(m.state.sideslip - b0)); });
      expect(maxLate).toBeLessThan(0.015);
    });
  }
});

describe('10-minute random-control fuzz (stalls, spins) stays finite', () => {
  for (const id of IDS) {
    it(id, () => {
      const m = new FlightModel(id);
      const c = defaultControls();
      const rng = makeRng(id.length * 77 + 3);
      const restart = () => resetTrimmed(m, { position: [0, 7000, 0], heading: rng() * 6, tas: CRUISE[id].tas }, c);
      restart();
      let next = 0, mode = 0, resets = 0, maxV = 0, maxW = 0, stalls = 0;
      const vmax = id === 'fa18' ? 800 : 250;
      const dt = 1 / 240;
      for (let i = 0; i < 600 * 240; i++) {
        const t = i * dt;
        if (t >= next) {
          mode = rng();
          next = t + 0.5 + rng() * 3;
          if (mode < 0.15) { c.pitch = 1; c.roll = 0; c.yaw = rng() < 0.5 ? 1 : -1; c.throttle = rng(); next = t + 8; } // spin entry
          else if (mode < 0.25) { c.pitch = -1; c.roll = 0; c.yaw = 0; } // recovery
          else { c.pitch = rng() * 2 - 1; c.roll = rng() * 2 - 1; c.yaw = rng() * 2 - 1; }
          c.throttle = rng(); c.flaps = rng() < 0.2 ? rng() : 0; c.speedBrake = rng() < 0.2 ? 1 : 0;
          c.gearDown = rng() < 0.2;
        }
        m.step(dt, c, still, null);
        const s = m.state;
        for (const v of [s.position[0], s.position[1], s.position[2], s.velocity[0], s.velocity[1], s.velocity[2], s.angularVelocity[0], s.angularVelocity[1], s.angularVelocity[2], s.orientation[3]]) {
          if (!Number.isFinite(v)) throw new Error(`NaN at t=${t}`);
        }
        const V = Math.hypot(s.velocity[0], s.velocity[1], s.velocity[2]);
        const W = Math.hypot(s.angularVelocity[0], s.angularVelocity[1], s.angularVelocity[2]);
        maxV = Math.max(maxV, V); maxW = Math.max(maxW, W);
        if (s.stalled) stalls++;
        if (s.position[1] < 1500 || s.position[1] > 18000) { restart(); resets++; }
      }
      console.log(`[fuzz] ${id}: max V ${maxV.toFixed(0)} m/s, max ω ${maxW.toFixed(2)} rad/s, stalled ${(stalls / 240).toFixed(0)} s, resets ${resets}`);
      expect(maxV).toBeLessThan(vmax);
      expect(maxW).toBeLessThan(12);
      expect(stalls).toBeGreaterThan(0);
    }, 120000);
  }
});
