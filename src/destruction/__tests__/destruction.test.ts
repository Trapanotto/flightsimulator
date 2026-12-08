import { describe, expect, it } from 'vitest';
import type { AircraftState, CrashInfo } from '../../sim/types';
import { Wreck, type BreakableInstance } from '../breakup';
import { planCrash, type PartLike } from '../fracture';
import { m4FromQuatPos, m4Mul, qRot, Rng } from '../math';
import { Body, DebrisSolver, type Ground } from '../rigid';
import { ShardField } from '../shards';
import { DestructionSystem } from '../index';

// ---------------------------------------------------------------- mocks
type Def = [name: string, parent: string, mass: number, min: [number, number, number], max: [number, number, number], breakable: boolean, tags?: string[]];
const DEFS: Def[] = [
  ['root', '', 0, [0, 0, 0], [0, 0, 0], false],
  ['fuselageFront', 'root', 330, [-0.5, -0.6, -5], [0.5, 0.6, -2], true],
  ['fuselageCentre', 'root', 360, [-0.6, -0.7, -2], [0.6, 0.8, 1.5], true],
  ['fuselageTail', 'root', 70, [-0.4, -0.4, 1.5], [0.4, 0.5, 5.5], true],
  ['wingInnerR', 'fuselageCentre', 120, [0.6, -0.5, -1], [2.6, -0.3, 0.8], true],
  ['wingOuterR', 'wingInnerR', 45, [2.6, -0.4, -0.6], [4.5, -0.2, 0.6], true],
  ['aileronR', 'wingOuterR', 8, [2.8, -0.4, 0.6], [4.3, -0.3, 0.9], true],
  ['flapR', 'wingInnerR', 10, [0.8, -0.5, 0.8], [2.4, -0.4, 1.1], true],
  ['wingInnerL', 'fuselageCentre', 120, [-2.6, -0.5, -1], [-0.6, -0.3, 0.8], true],
  ['wingOuterL', 'wingInnerL', 45, [-4.5, -0.4, -0.6], [-2.6, -0.2, 0.6], true],
  ['aileronL', 'wingOuterL', 8, [-4.3, -0.4, 0.6], [-2.8, -0.3, 0.9], true],
  ['flapL', 'wingInnerL', 10, [-2.4, -0.5, 0.8], [-0.8, -0.4, 1.1], true],
  ['stabR', 'fuselageTail', 14, [0.4, 0, 4], [2.2, 0.1, 5.2], true],
  ['stabL', 'fuselageTail', 14, [-2.2, 0, 4], [-0.4, 0.1, 5.2], true],
  ['fin', 'fuselageTail', 18, [-0.05, 0.5, 4], [0.05, 2.2, 5.5], true],
  ['canopy', 'fuselageCentre', 40, [-0.4, 0.6, -2], [0.4, 1.2, 0.5], true],
  ['propHub', 'fuselageFront', 20, [-0.2, -0.2, -5.6], [0.2, 0.2, -5], true],
  ['blade0', 'propHub', 9, [-0.05, 0.2, -5.45], [0.05, 1.2, -5.35], true, ['blade']],
  ['blade1', 'propHub', 9, [0.2, -0.05, -5.45], [1.2, 0.05, -5.35], true, ['blade']],
  ['blade2', 'propHub', 9, [-0.05, -1.2, -5.45], [0.05, -0.2, -5.35], true, ['blade']],
  ['blade3', 'propHub', 9, [-1.2, -0.05, -5.45], [-0.2, 0.05, -5.35], true, ['blade']],
  ['noseLeg', 'fuselageCentre', 15, [-0.05, -1.6, -3.2], [0.05, -0.6, -2.8], true, ['gear']],
  ['noseWheel', 'noseLeg', 6, [-0.08, -1.8, -3.2], [0.08, -1.4, -2.8], false, ['gear']],
  ['mainLegR', 'wingInnerR', 28, [1.4, -1.7, -0.2], [1.6, -0.5, 0.2], true, ['gear']],
  ['mainWheelR', 'mainLegR', 12, [1.35, -1.9, -0.3], [1.65, -1.4, 0.3], false, ['gear']],
  ['mainLegL', 'wingInnerL', 28, [-1.6, -1.7, -0.2], [-1.4, -0.5, 0.2], true, ['gear']],
  ['mainWheelL', 'mainLegL', 12, [-1.65, -1.9, -0.3], [-1.35, -1.4, 0.3], false, ['gear']],
  ['noseDoorL', 'fuselageCentre', 2, [-0.3, -0.75, -3.3], [-0.05, -0.7, -2.7], true],
];

class MockInstance implements BreakableInstance {
  readonly parents: number[];
  readonly overrides = new Map<number, { pos: Float64Array; q: Float64Array }>();
  readonly damage: Float32Array;
  readonly visible: Uint8Array;
  repairs = 0;
  state: AircraftState;
  readonly model = {
    livery: { paint: [{ color: [0.9, 0.9, 0.92] }, { color: [0.05, 0.05, 0.06] }] },
    anchors: {
      wheels: [{ part: 22 }, { part: 26 }, { part: 24 }],
      wingtips: [{ part: 9 }, { part: 5 }],
      props: [{ hubPart: 16, bladeParts: [17, 18, 19, 20] }],
    },
  };
  constructor(state: AircraftState, readonly defs: Def[] = DEFS) {
    this.state = state;
    this.damage = new Float32Array(defs.length);
    this.visible = new Uint8Array(defs.length).fill(1);
    this.parents = this.defs.map((d) => this.defs.findIndex((e) => e[0] === d[1]));
  }
  getParts(): PartLike[] {
    const total = this.defs.reduce((a, d) => a + d[2], 0);
    const pose = m4FromQuatPos(new Float64Array(16), this.state.orientation, this.state.position[0], this.state.position[1], this.state.position[2]);
    const owner: number[] = [];
    return this.defs.map((d, i) => {
      owner[i] = this.overrides.has(i) ? i : this.parents[i] >= 0 ? owner[this.parents[i]] : -1;
      const o = owner[i] >= 0 ? this.overrides.get(owner[i])! : null;
      const world = o ? m4FromQuatPos(new Float64Array(16), o.q, o.pos[0], o.pos[1], o.pos[2]) : Float64Array.from(pose);
      return {
        index: i, name: d[0], parent: this.parents[i], breakable: d[5], tags: d[6] ?? [], massFraction: d[2] / total,
        com: [(d[3][0] + d[4][0]) / 2, (d[3][1] + d[4][1]) / 2, (d[3][2] + d[4][2]) / 2],
        aabb: { min: d[3], max: d[4] }, world,
      };
    });
  }
  setPartOverride(name: string | number, pos: ArrayLike<number> | null, q: ArrayLike<number> | null) {
    const i = name as number;
    if (!pos) { this.overrides.delete(i); return; }
    this.overrides.set(i, { pos: Float64Array.from(pos), q: Float64Array.from(q ?? this.state.orientation) });
  }
  clearOverrides() { this.overrides.clear(); }
  setPartDamage(name: string | number, d: number) { this.damage[name as number] = d; }
  setPartVisible(name: string | number, v: boolean) { this.visible[name as number] = v ? 1 : 0; }
  repair() { this.repairs++; this.damage.fill(0); this.visible.fill(1); this.overrides.clear(); }
}

const flat: Ground = { height: () => 0, normal: (_x, _z, o) => { o[0] = 0; o[1] = 1; o[2] = 0; return true; }, water: () => null };
const T35 = Math.tan((35 * Math.PI) / 180);
/** 35° slope descending towards +x until x = 100, flat beyond. */
const slope: Ground = {
  height: (x) => -T35 * Math.min(Math.max(x, 0), 100),
  normal: (x, _z, o) => {
    if (x > 0 && x < 100) { const l = Math.hypot(T35, 1); o[0] = T35 / l; o[1] = 1 / l; o[2] = 0; } else { o[0] = 0; o[1] = 1; o[2] = 0; }
    return true;
  },
  water: () => null,
};
const lake: Ground = { height: () => -60, normal: (_x, _z, o) => { o[0] = 0; o[1] = 1; o[2] = 0; return true; }, water: () => 0 };
const ENV = { wind: new Float64Array([0, 0, 0]) };

function qAxis(ax: number, ay: number, az: number, deg: number) {
  const a = (deg * Math.PI) / 360;
  return new Float64Array([ax * Math.sin(a), ay * Math.sin(a), az * Math.sin(a), Math.cos(a)]);
}

function makeState(pos: number[], q: Float64Array, v: number[]): AircraftState {
  return {
    id: 'pc21', position: new Float64Array(pos), orientation: q, velocity: new Float64Array(v), angularVelocity: new Float64Array(3), gForce: new Float64Array([0, 1, 0]),
    gear: 1, propRpm: 1500, fuel: 300, crashed: false, crash: null, onGround: false, agl: 500, groundSpeed: Math.hypot(v[0], v[2]),
  } as unknown as AircraftState;
}

function crashOf(s: AircraftState, point: number[], normal: number[], water = false): CrashInfo {
  const v = s.velocity;
  const vn = -(v[0] * normal[0] + v[1] * normal[1] + v[2] * normal[2]);
  return { time: 12.5, point: point as [number, number, number], normal: normal as [number, number, number], velocity: [v[0], v[1], v[2]], angularVelocity: [0, 0, 0], normalSpeed: Math.max(0, vn), water, fuel: s.fuel };
}

/** Nose-first dive at `speed` m/s and `dive` degrees below the horizon, nose touching flat ground at the origin. */
function diveScenario(speed: number, dive: number, ground: Ground = flat, mass = 3000) {
  const q = qAxis(1, 0, 0, -dive);
  const nose = qRot(new Float64Array(3), q, 0, 0, -5.6);
  const pos = [-nose[0], -nose[1] + 0.05, -nose[2]];
  const v = qRot(new Float64Array(3), q, 0, 0, -speed);
  const s = makeState(pos, q, [v[0], v[1], v[2]]);
  const inst = new MockInstance(s);
  const solver = new DebrisSolver(96, ground);
  const shards = new ShardField(ground);
  const w = new Wreck(inst, solver, mass, {
    spawnShards: (wr, n, p, vel, spread, hot, nrm) => shards.spawn(n, p, vel, spread, hot, nrm, wr.palette, 1, wr.rng),
  });
  const crash = crashOf(s, [0, 0, 0], [0, 1, 0]);
  s.crash = crash; s.crashed = true;
  return { s, inst, solver, w, crash, shards };
}

function run(solver: DebrisSolver, w: Wreck, seconds: number, onFrame?: () => void, shards?: ShardField) {
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) {
    solver.advance(dt, ENV);
    w.update(dt);
    shards?.update(dt);
    for (const b of solver.bodies) if (b.active) { b.impact = 0; b.slide = 0; }
    onFrame?.();
  }
}

function maxPenetration(solver: DebrisSolver, g: Ground) {
  const p = new Float64Array(3);
  let m = 0;
  for (const b of solver.bodies) {
    if (!b.active || b.sunk) continue;
    for (let i = 0; i < b.nPts; i++) {
      qRot(p, b.q, b.pts[i * 3], b.pts[i * 3 + 1], b.pts[i * 3 + 2]);
      const h = g.height(b.x[0] + p[0], b.x[2] + p[2]);
      if (h !== null) m = Math.max(m, h - (b.x[1] + p[1]));
    }
  }
  return m;
}

/** Airliner-like model: PC-21 layout scaled ×3.4 plus two engines on pylons and a split fuselage. */
const AIRLINER: Def[] = [
  ...DEFS.filter((d) => !/blade|propHub|canopy/.test(d[0])).map((d): Def => [d[0], d[1], d[2] * 20, d[3].map((x) => x * 3.4) as [number, number, number], d[4].map((x) => x * 3.4) as [number, number, number], d[5], d[6]]),
  ['engineR', 'wingInnerR', 2400, [4.5, -3.2, -5], [6.5, -1.2, 0], true],
  ['engineL', 'wingInnerL', 2400, [-6.5, -3.2, -5], [-4.5, -1.2, 0], true],
];

const isMajor = (name: string) => /fuselage|wingInner|wingOuter/.test(name);

// ---------------------------------------------------------------- tests
describe('fracture thresholds', () => {
  it('soft belly landing: airframe stays intact, prop curls', () => {
    const q = new Float64Array([0, 0, 0, 1]);
    const s = makeState([0, 0.72, 0], q, [0, -2, -40]);
    s.gear = 0;
    const inst = new MockInstance(s);
    const crash = crashOf(s, [0, 0, -1], [0, 1, 0]);
    const plan = planCrash(inst.getParts(), crash, s.position, s.orientation, 3000, new Rng(1), { gear: 0, propRpm: 1500 });
    const broken = DEFS.filter((_, i) => plan.breaks[i]).map((d) => d[0]);
    expect(broken.filter(isMajor)).toEqual([]);
    expect(broken.length).toBeLessThanOrEqual(3);
    expect(plan.crashClass === 'minor' || plan.crashClass === 'moderate').toBe(true);
    expect(plan.fireball).toBe(0);
    // a turning prop touching the ground curls
    expect(plan.curl.some((c) => c === 1)).toBe(true);

    const solver = new DebrisSolver(64, flat);
    const w = new Wreck(inst, solver, 3000);
    s.crash = crash; s.crashed = true;
    w.start(crash, s);
    expect(solver.activeCount).toBeLessThanOrEqual(4);
    // the airframe slides on and comes to rest, mostly intact
    run(solver, w, 25);
    expect(w.settled).toBe(true);
    const main = w.main!.body!;
    expect(main.x[2]).toBeLessThan(-60); // slid forward (-Z) a realistic distance
    expect(main.x[2]).toBeGreaterThan(-400);
  });

  it('80 m/s nose-first: breaks into many parts with a fireball', () => {
    const { s, w, solver, crash } = diveScenario(80, 80);
    w.start(crash, s);
    expect(w.crashClass).toBe('catastrophic');
    expect(solver.activeCount).toBeGreaterThanOrEqual(12);
    expect(w.plan!.fireball).toBeGreaterThan(0.5);
    expect(w.plan!.shards).toBeGreaterThan(300);
  });

  it('moderate crash breaks fewer parts than a violent one', () => {
    const a = diveScenario(30, 25);
    a.w.start(a.crash, a.s);
    const b = diveScenario(70, 45);
    b.w.start(b.crash, b.s);
    expect(a.solver.activeCount).toBeLessThan(b.solver.activeCount);
  });

  it('wingtip-first impact shears that wing and spins the airframe', () => {
    const q = qAxis(0, 0, 1, -50); // banked right 50°, right tip low
    const tip = qRot(new Float64Array(3), q, 4.5, -0.3, 0);
    const pos = [-tip[0], -tip[1] + 0.05, -tip[2]];
    const s = makeState(pos, q, [0, -22, -55]);
    const inst = new MockInstance(s);
    const solver = new DebrisSolver(64, flat);
    const w = new Wreck(inst, solver, 3000);
    const crash = crashOf(s, [0, 0, 0], [0, 1, 0]);
    s.crash = crash; s.crashed = true;
    w.start(crash, s);
    const outerR = DEFS.findIndex((d) => d[0] === 'wingOuterR'), outerL = DEFS.findIndex((d) => d[0] === 'wingOuterL');
    expect(w.plan!.breaks[outerR]).toBe(1);
    expect(w.plan!.breaks[outerL]).toBe(0);
    const wa = w.plan!.wAfter;
    expect(Math.hypot(wa[0], wa[1], wa[2])).toBeGreaterThan(0.5);
  });
});

describe('separation', () => {
  it('conserves momentum (no external impulse besides the planned contact impulse)', () => {
    const { s, w, solver, crash } = diveScenario(80, 60);
    w.start(crash, s);
    let px = 0, py = 0, pz = 0, m = 0;
    for (const b of solver.bodies) if (b.active) { px += b.mass * b.v[0]; py += b.mass * b.v[1]; pz += b.mass * b.v[2]; m += b.mass; }
    const va = w.plan!.vAfter;
    const ref = Math.hypot(va[0], va[1], va[2]) * m;
    // ω is zero in the crash info but the contact impulse adds some; allow 6 % of the total momentum
    expect(Math.hypot(px - m * va[0], py - m * va[1], pz - m * va[2])).toBeLessThan(0.06 * ref + 1);
  });

  it('is deterministic for a given CrashInfo', () => {
    const snap = () => {
      const { s, w, solver, crash } = diveScenario(65, 40);
      w.start(crash, s);
      run(solver, w, 4);
      return solver.bodies.filter((b) => b.active).map((b) => [b.x[0], b.x[1], b.x[2]]).flat();
    };
    const a = snap(), b = snap();
    expect(a.length).toBeGreaterThan(9);
    expect(a).toEqual(b);
  });
});

describe('debris physics', () => {
  it('settles on flat ground within 30 s without tunnelling', () => {
    const { s, w, solver, crash, shards } = diveScenario(60, 35);
    w.start(crash, s);
    let pen = 0;
    run(solver, w, 30, () => { pen = Math.max(pen, maxPenetration(solver, flat)); }, shards);
    expect(w.settled).toBe(true);
    expect(pen).toBeLessThan(0.75);
    for (const b of solver.bodies) if (b.active) expect(b.x[1]).toBeGreaterThan(-0.5);
    expect(shards.count).toBeGreaterThan(0);
    expect(shards.maxPenetration()).toBeLessThan(0.05);
    // the debris field stretches along the velocity (−Z) direction
    let zMin = 0;
    for (const b of solver.bodies) if (b.active) zMin = Math.min(zMin, b.x[2]);
    expect(zMin).toBeLessThan(-20);
  });

  it('debris field length grows with impact speed', () => {
    const len = (speed: number) => {
      const { s, w, solver, crash } = diveScenario(speed, 15);
      w.start(crash, s);
      run(solver, w, 30);
      let zMin = 0;
      for (const b of solver.bodies) if (b.active) zMin = Math.min(zMin, b.x[2]);
      return -zMin;
    };
    const slow = len(35), fast = len(80);
    expect(fast).toBeGreaterThan(slow * 1.5);
    expect(fast).toBeLessThan(1500);
  });

  it('slides down a 35° slope and stops on the flat', () => {
    const solver = new DebrisSolver(4, slope);
    const b = solver.alloc()!;
    b.setMassBox(60, 0.9, 0.15, 0.6);
    b.setBoxPoints();
    b.friction = 0.5;
    b.restitution = 0.1;
    // resting on the slope near the top, aligned with it
    const ang = -Math.atan(T35);
    const q = qAxis(0, 0, 1, (ang * 180) / Math.PI);
    b.q.set(q);
    b.x[0] = 5; b.x[1] = slope.height(5, 0)! + 0.2; b.x[2] = 0;
    let pen = 0;
    for (let t = 0; t < 60; t += 1 / 60) {
      solver.advance(1 / 60, ENV);
      pen = Math.max(pen, maxPenetration(solver, slope));
      if (b.asleep) break;
    }
    expect(b.x[0]).toBeGreaterThan(100); // reached the flat run-out
    expect(b.x[0]).toBeLessThan(220);
    expect(b.asleep).toBe(true);
    expect(pen).toBeLessThan(0.5);
  });

  it('flat plates leaf-fall: a separated panel falls much slower than free fall and drifts', () => {
    const solver = new DebrisSolver(2, flat);
    const b = solver.alloc()!;
    b.setMassBox(8, 1.0, 0.02, 0.4);
    b.setBoxPoints();
    b.x[1] = 1000;
    b.q.set(qAxis(1, 0, 0, 10));
    b.w[2] = 0.3;
    for (let t = 0; t < 10; t += 1 / 60) solver.advance(1 / 60, ENV);
    const fell = 1000 - b.x[1];
    expect(fell).toBeLessThan(250); // free fall would be ~490 m
    expect(fell).toBeGreaterThan(10);
  });

  it('water: pieces float, then flood and sink', () => {
    const { s, w, solver, crash } = (() => {
      const q = qAxis(1, 0, 0, -15);
      const s = makeState([0, 1.2, 0], q, [0, -8, -35]);
      const inst = new MockInstance(s);
      const solver = new DebrisSolver(64, lake);
      const w = new Wreck(inst, solver, 3000);
      const crash = crashOf(s, [0, 0, -4], [0, 1, 0], true);
      s.crash = crash; s.crashed = true;
      return { s, w, solver, crash };
    })();
    w.start(crash, s);
    expect(w.plan!.fireball).toBe(0);
    run(solver, w, 6);
    const main = w.main!.body!;
    expect(main.sunk).toBe(false);
    expect(main.x[1]).toBeGreaterThan(-2.5); // still afloat
    expect(main.submerged).toBeGreaterThan(0);
    run(solver, w, 200);
    for (const b of solver.bodies) if (b.active) expect(b.sunk).toBe(true);
  });

  it('body bookkeeping: momentum of a free body is unchanged by the solver in vacuum-like conditions', () => {
    const solver = new DebrisSolver(2, { height: () => null, normal: () => false, water: () => null });
    const b: Body = solver.alloc()!;
    b.setMassBox(1000, 0.1, 0.1, 0.1);
    b.cd = 0;
    b.v[0] = 10;
    for (let i = 0; i < 60; i++) solver.advance(1 / 60, ENV);
    expect(b.v[0]).toBeCloseTo(10, 6);
    expect(b.v[1]).toBeCloseTo(-9.81, 2);
  });
});

describe('graded damage', () => {
  it('gear collapse detaches that leg while the aircraft flies on', () => {
    const s = makeState([0, 1, 0], new Float64Array([0, 0, 0, 1]), [0, 0, -30]);
    const inst = new MockInstance(s);
    const solver = new DebrisSolver(16, flat);
    const w = new Wreck(inst, solver, 3000);
    w.gradedEvent('gear', s, 2);
    const leg = DEFS.findIndex((d) => d[0] === 'mainLegR');
    expect(inst.overrides.has(leg)).toBe(true);
    expect(inst.overrides.has(0)).toBe(false);
    expect(solver.activeCount).toBe(1);
    w.gradedEvent('prop', s);
    expect(inst.damage[17]).toBeGreaterThan(0.5);
  });
});

describe('airliner scaling', () => {
  const setup = (speed: number, dive: number, sink: number | null) => {
    const q = qAxis(1, 0, 0, -dive);
    const v = sink === null ? qRot(new Float64Array(3), q, 0, 0, -speed) : new Float64Array([0, -sink, -speed]);
    const s = makeState([0, 3, 0], q, [v[0], v[1], v[2]]);
    s.fuel = 8000; s.gear = 0; s.propRpm = 0;
    const inst = new MockInstance(s, AIRLINER);
    const crash = crashOf(s, [0, 0, -3], [0, 1, 0]);
    return planCrash(inst.getParts(), crash, s.position, s.orientation, 64000, new Rng(3), { gear: 0, propRpm: 0 });
  };
  it('gentle belly landing keeps the airframe; engines may shear off', () => {
    const plan = setup(70, 0, 2);
    const broken = AIRLINER.filter((_, i) => plan.breaks[i]).map((d) => d[0]);
    expect(broken.filter(isMajor)).toEqual([]);
    expect(plan.fireball).toBeLessThanOrEqual(3);
  });
  it('high-speed impact fragments the airliner', () => {
    const plan = setup(110, 40, null);
    const broken = AIRLINER.filter((_, i) => plan.breaks[i]).map((d) => d[0]);
    expect(broken.length).toBeGreaterThan(15);
    expect(broken).toContain('engineL');
    expect(plan.shards).toBe(600);
  });
});

describe('DestructionSystem', () => {
  it('a gentle water ditching without a crash does nothing', () => {
    const s = makeState([0, 0.5, 0], new Float64Array([0, 0, 0, 1]), [0, 0, -5]);
    (s as { onWater: boolean }).onWater = true;
    s.onGround = true; s.agl = 0;
    const inst = new MockInstance(s);
    const services = new Map<string, unknown>();
    services.set('player', { state: s, info: { maxG: 2.5, minG: -1 }, damage: { gearCollapsed: [false, false, false], propStrike: false, wingtipStrikeL: false, wingtipStrikeR: false } });
    services.set('aircraft-visual', { player: inst, particles: { emit: () => 0 } });
    const engine = { services, terrain: { heightAt: () => 0, isWater: () => true, loadProgress: 1 } };
    const sys = new DestructionSystem();
    sys.init(engine as never);
    const frame = { engine, env: { wind: new Float64Array(3), snowLine: 3000, snowAmount: 0 }, dt: 1 / 60, time: 0, frameIndex: 0, camera: { position: new Float64Array(3) } } as never as Parameters<DestructionSystem['update']>[0];
    for (let i = 0; i < 300; i++) sys.update(frame);
    expect(sys.active).toBe(false);
    expect(sys.solver.activeCount).toBe(0);
    expect(inst.overrides.size).toBe(0);
    expect(s.crashed).toBe(false);
  });

  it('starts on crash, exposes hooks, and reset clears everything', () => {
    const q = qAxis(1, 0, 0, -45);
    const nose = qRot(new Float64Array(3), q, 0, 0, -5.6);
    const s = makeState([-nose[0], -nose[1] + 0.05, -nose[2]], q, [0, -58, -40]);
    const inst = new MockInstance(s);
    let emitted = 0;
    const sink = { emit: () => { emitted++; return 0; } };
    const services = new Map<string, unknown>();
    services.set('player', { state: s, info: { maxG: 8, minG: -4 }, controls: {}, reset: () => {}, damage: { gearCollapsed: [false, false, false], propStrike: false, wingtipStrikeL: false, wingtipStrikeR: false }, model: { mass: 3100 } });
    services.set('aircraft-visual', { player: inst, particles: sink });
    const engine = { services, terrain: { heightAt: () => 0, loadProgress: 1 } };
    const env = { wind: new Float64Array([3, 0, 0]), snowLine: 3000, snowAmount: 0.5 };
    const sys = new DestructionSystem();
    sys.init(engine as never);
    expect(services.get('destruction')).toBe(sys);
    let events = 0;
    sys.onCrash(() => events++);
    const frame = { engine, env, dt: 1 / 60, time: 0, frameIndex: 0, camera: { position: new Float64Array(3) } } as never as Parameters<DestructionSystem['update']>[0];
    sys.update(frame);
    expect(sys.active).toBe(false);
    s.crash = crashOf(s, [0, 0, 0], [0, 1, 0]); s.crashed = true;
    sys.update(frame);
    expect(sys.active).toBe(true);
    expect(events).toBe(1);
    expect(sys.solver.activeCount).toBeGreaterThan(3);
    expect(sys.timeScale).toBeLessThan(1); // slow motion for a violent crash
    for (let i = 0; i < 600; i++) sys.update(frame);
    expect(emitted).toBeGreaterThan(100);
    expect(sys.debrisRadius).toBeGreaterThan(3);
    expect(Number.isFinite(sys.debrisCenter[0])).toBe(true);
    expect(inst.overrides.size).toBeGreaterThan(3);
    // flight model reset
    s.crash = null; s.crashed = false;
    sys.update(frame);
    expect(sys.active).toBe(false);
    expect(sys.solver.activeCount).toBe(0);
    expect(inst.overrides.size).toBe(0);
    expect(inst.repairs).toBeGreaterThan(0);
    expect(sys.shards.count).toBe(0);
    expect(sys.timeScale).toBe(1);
  });

  it('a player reset removes fires, smoke, particles, light and debris of the old wreck at once', () => {
    const q = qAxis(1, 0, 0, -45);
    const nose = qRot(new Float64Array(3), q, 0, 0, -5.6);
    const s = makeState([-nose[0], -nose[1] + 0.05, -nose[2]], q, [0, -58, -40]);
    const inst = new MockInstance(s);
    let cleared = 0;
    const sink = { emit: () => 0, clear: () => { cleared++; } };
    const player = { state: s, info: { maxG: 8, minG: -4 }, controls: {}, reset: () => {}, resetCount: 0, damage: { gearCollapsed: [false, false, false], propStrike: false, wingtipStrikeL: false, wingtipStrikeR: false }, model: { mass: 3100 } };
    const services = new Map<string, unknown>([['player', player], ['aircraft-visual', { player: inst, particles: sink }]]);
    const engine = { services, terrain: { heightAt: () => 0, loadProgress: 1 } };
    const env = { wind: new Float64Array([3, 0, 0]), snowLine: 3000, snowAmount: 0.5 };
    const sys = new DestructionSystem();
    sys.init(engine as never);
    const frame = { engine, env, dt: 1 / 60, time: 0, frameIndex: 0, camera: { position: new Float64Array(3) } } as never as Parameters<DestructionSystem['update']>[0];
    sys.update(frame);
    s.crash = crashOf(s, [0, 0, 0], [0, 1, 0]); s.crashed = true;
    for (let i = 0; i < 400; i++) sys.update(frame);
    expect(sys.effects.active).toBe(true);
    expect(sys.effects.lightIntensity).toBeGreaterThan(0);
    // restart far away: crash state cleared and the reset counter bumps
    player.resetCount++;
    s.crash = null; s.crashed = false;
    s.position[0] = -24600; s.position[1] = 830; s.position[2] = -15000;
    sys.update(frame);
    expect(sys.effects.active).toBe(false);
    expect(sys.effects.lightIntensity).toBe(0);
    expect(cleared).toBeGreaterThan(0);
    expect(sys.solver.activeCount).toBe(0);
    expect(sys.active).toBe(false);
    expect(sys.shards.count).toBe(0);
  });

  it('mid-air overstress breaks the wings and hands the airframe to the debris solver', () => {
    const s = makeState([0, 2000, 0], new Float64Array([0, 0, 0, 1]), [0, 0, -150]);
    const inst = new MockInstance(s);
    const services = new Map<string, unknown>();
    services.set('player', { state: s, info: { maxG: 8, minG: -4 }, controls: {}, reset: () => {} });
    services.set('aircraft-visual', { player: inst, particles: { emit: () => 0 } });
    const engine = { services, terrain: { heightAt: () => 0, loadProgress: 1 } };
    const sys = new DestructionSystem();
    sys.init(engine as never);
    const frame = { engine, env: { wind: new Float64Array(3), snowLine: 3000, snowAmount: 0 }, dt: 1 / 60, time: 0, frameIndex: 0, camera: { position: new Float64Array(3) } } as never as Parameters<DestructionSystem['update']>[0];
    sys.update(frame);
    s.gForce[1] = 16;
    for (let i = 0; i < 12; i++) sys.update(frame);
    expect(s.crashed).toBe(true);
    expect(sys.active).toBe(true);
    const wings = DEFS.map((d, i) => (/wingInner/.test(d[0]) ? i : -1)).filter((i) => i >= 0);
    expect(wings.some((i) => inst.overrides.has(i))).toBe(true);
  });
});

// keep helper referenced
void m4Mul;

// ---------------------------------------------------------------- camera-aware effects (near fade, ground brightness)
import { CrashEffects, FX_STYLES, groundDim, nearFade } from '../effects';
import { DECAL_FS } from '../shaders';

describe('near fade and fireball brightness', () => {
  it('nearFade: transparent right at the camera, opaque far away, tiny particles untouched', () => {
    expect(nearFade(1, 3)).toBe(0);
    expect(nearFade(200, 3)).toBe(1);
    expect(nearFade(20, 0.05)).toBe(1);
    let prev = 0;
    for (let d = 0; d < 120; d += 2) { const f = nearFade(d, 2.5); expect(f).toBeGreaterThanOrEqual(prev - 1e-9); prev = f; }
    // larger particles need more distance
    expect(nearFade(25, 6)).toBeLessThan(nearFade(25, 1));
  });
  it('groundDim limits the brightness of fire at ground level, full brightness well above it', () => {
    expect(groundDim(0)).toBeCloseTo(0.55, 5);
    expect(groundDim(20)).toBe(1);
    expect(groundDim(2)).toBeGreaterThan(groundDim(0));
  });
  it('fireball / pool fire radiance was reduced', () => {
    expect(FX_STYLES.fireball.emissive).toBeLessThanOrEqual(40);
    expect(FX_STYLES.poolFire.emissive).toBeLessThanOrEqual(24);
  });
  it('emit drops / dims particles next to the camera and dims bright fire on the ground', () => {
    const got: { name: string; alpha: number }[] = [];
    const sink = { emit: (s: { name: string }, _p: ArrayLike<number>, _v: ArrayLike<number>, o?: { alpha?: number }) => { got.push({ name: s.name, alpha: o?.alpha ?? 1 }); return 0; } };
    const ground: Ground = { height: () => 0, normal: () => false, water: () => null };
    const fx = new CrashEffects(sink as never, ground);
    const emit = (style: unknown, x: number, y: number, z: number, size = 1) =>
      (fx as unknown as { emit(...a: unknown[]): void }).emit(style, x, y, z, 0, 0, 0, size, 1, 1);
    // no camera yet: everything passes
    emit(FX_STYLES.mushroom, 1, 10, 0);
    expect(got.length).toBe(1);
    fx.setCamera([0, 10, 0]);
    got.length = 0;
    emit(FX_STYLES.mushroom, 2, 10, 0, 2);       // 2 m from the camera: dropped
    emit(FX_STYLES.mushroom, 300, 10, 0, 2);     // far: full alpha
    emit(FX_STYLES.mushroom, 22, 10, 0, 2);      // in between: faded
    expect(got.length).toBe(2);
    expect(got[0].alpha).toBe(1);
    expect(got[1].alpha).toBeGreaterThan(0.04);
    expect(got[1].alpha).toBeLessThan(1);
    got.length = 0;
    emit(FX_STYLES.fireball, 400, 0.2, 0);       // bright fire at ground level
    emit(FX_STYLES.fireball, 400, 60, 0);        // same fire high above
    expect(got[0].alpha).toBeLessThan(0.7);
    expect(got[1].alpha).toBe(1);
    got.length = 0;
    emit(FX_STYLES.sparks, 1, 10, 0, 0.03);      // sparks right at the camera still emitted
    expect(got.length).toBe(1);
  });
  it('flash / glow shader fades near the camera and clamps the radiance (GLSL ES 3.00 sanity)', () => {
    expect(DECAL_FS).toMatch(/nearK/);
    expect(DECAL_FS).toMatch(/min\(v_x\.x, 90\.0\)/);
    // smoothstep edges ascending
    for (const m of DECAL_FS.matchAll(/smoothstep\(([-\d.]+),\s*([-\d.]+),/g)) expect(Number(m[1])).toBeLessThan(Number(m[2]));
  });
});

import { MAX_SPRITE, MAX_STREAK } from '../effects';
describe('streak and sprite limits', () => {
  it('fast sparks / embers are limited so the stretched streak stays short, huge sprites are capped', () => {
    const got: { v: number; size: number; style: { stretch?: number; size: number[]; sizeOverLife: number[][] } }[] = [];
    const sink = { emit: (s: never, _p: unknown, v: ArrayLike<number>, o?: { size?: number }) => { got.push({ v: Math.hypot(v[0], v[1], v[2]), size: o?.size ?? 1, style: s }); return 0; } };
    const ground: Ground = { height: () => 0, normal: () => false, water: () => null };
    const fx = new CrashEffects(sink as never, ground);
    const emit = (style: unknown, vx: number, size: number) => (fx as unknown as { emit(...a: unknown[]): void }).emit(style, 0, 50, 0, vx, 0, 0, size, 1, 1);
    emit(FX_STYLES.sparks, 400, 1);
    emit(FX_STYLES.embers, 400, 1);
    for (const g of got) expect(g.v * (g.style.stretch ?? 0)).toBeLessThanOrEqual(MAX_STREAK + 1e-6);
    got.length = 0;
    emit(FX_STYLES.smokeColumn, 0, 50);
    const s = got[0], peak = Math.max(...s.style.sizeOverLife.map((k) => k[1]));
    expect(s.size * s.style.size[1] * peak).toBeLessThanOrEqual(MAX_SPRITE + 1e-6);
  });
});

import { explosionLight, FIRE_CD, FLASH_CD, LIGHT_RANGE } from '../effects';
import { createLocalLight } from '../../render/lighting/localLights';
describe('explosion light', () => {
  it('flash is bright but bounded, fire moderate, nothing without fire; reach <= 120 m', () => {
    expect(explosionLight(0, 0, 0)).toBe(0);
    expect(explosionLight(10, 0, 0)).toBeLessThanOrEqual(1.5 * FLASH_CD + 1);
    expect(explosionLight(0, 1, 1)).toBeLessThanOrEqual(1.5 * FIRE_CD + 1);
    expect(explosionLight(0, 1, 0)).toBeLessThan(explosionLight(1, 0, 0) / 10);
    expect(LIGHT_RANGE).toBeGreaterThanOrEqual(60);
    expect(LIGHT_RANGE).toBeLessThanOrEqual(120);
    // flash 0.18 s time constant: below 5% after 0.6 s
    expect(Math.exp(-0.6 / 0.18)).toBeLessThan(0.05);
    void createLocalLight;
  });
  it('the effects keep the light off until something burns / flashes and expose its intensity', () => {
    const ground: Ground = { height: () => 0, normal: () => false, water: () => null };
    const fx = new CrashEffects(null, ground);
    expect(fx.lightIntensity).toBe(0);
    fx.update(0.016, [], { wind: [0, 0, 0] } as never);
    expect(fx.lightIntensity).toBe(0);
  });
});

describe('fireball contrast', () => {
  it('a burst emits dark soot together with the flames, and the flame colour ends dark', () => {
    const names: string[] = [];
    const sink = { emit: (s: { name: string }) => { names.push(s.name); return 0; } };
    const ground: Ground = { height: () => 0, normal: () => false, water: () => null };
    const fx = new CrashEffects(sink as never, ground);
    (fx as unknown as { burst(...a: number[]): void }).burst(0, 10, 0, 0, 0, 0, 1, 0, 1, 0);
    expect(names.filter((n) => n === 'dx-fireball').length).toBeGreaterThan(40);
    expect(names.filter((n) => n === 'dx-smoke').length).toBeGreaterThan(20);
    const stops = FX_STYLES.fireball.colorOverLife;
    const last = stops[stops.length - 1], mid = stops[Math.floor(stops.length / 2)];
    expect(last[4]).toBe(0);
    expect(mid[1] + mid[2] + mid[3]).toBeLessThan(stops[0][1] + stops[0][2] + stops[0][3]); // core brighter than the body
    expect(stops[1][1]).toBeGreaterThan(stops[1][3] * 3); // saturated orange, not beige
  });
});

describe('dust cloud', () => {
  it('is faint, small and short-lived (a local cloud, not a veil)', () => {
    const d = FX_STYLES.dustPlume;
    expect(Math.max(...d.colorOverLife.map((c) => c[4]))).toBeLessThanOrEqual(0.35);
    expect(d.size[1] * Math.max(...d.sizeOverLife.map((k) => k[1]))).toBeLessThan(5);
    expect(d.life[1]).toBeLessThanOrEqual(5);
  });
});
