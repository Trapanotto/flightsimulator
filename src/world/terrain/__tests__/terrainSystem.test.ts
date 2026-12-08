import { describe, expect, it } from 'vitest';
import { JobBudget, type JobKind } from '../jobBudget';
import { COMPOSE_FS, SHADOW_FS, SHADOW_VS, TERRAIN_FS, TERRAIN_VS } from '../shaders';
import { backdropGeometry, MISSING_PREFIX, Node, TerrainSystem, wakeFoamCentre, type WaterMaskInfo, type WaterMaskProvider } from '../terrainSystem';
import { coverageAvailability, parseLayerAvailability, type AvailRect } from '../tileMath';
import { ImagerySource, THUMB } from '../imagery';
import { geometryNormals } from '../tileMesh';
import { generateRockData } from '../detailTextures';
import { latToMercY, lonToMercX, worldToWgs84 } from '../../../core/geo';

describe('JobBudget', () => {
  /** Fake clock: every job advances time by its cost. */
  function setup(costs: number[], queue: number[][]) {
    let t = 0;
    const b = new JobBudget([1, 1, 1], () => t);
    const order: number[] = [];
    const kinds: JobKind[] = costs.map((c, k) => ({
      pending: () => queue[k].length > 0,
      run: () => { queue[k].shift(); t += c; order.push(k); return true; },
    }));
    return { b, kinds, order, advance: (dt: number) => { t += dt; } };
  }

  it('runs in priority order and stops when the budget is used', () => {
    const { b, kinds, order } = setup([1, 1, 1], [[1, 1], [1], [1, 1, 1]]);
    b.run(kinds, 4);
    expect(order).toEqual([0, 0, 1, 2]);
  });

  it('does not start a job whose average cost exceeds the remaining budget, but always runs one', () => {
    const { b, kinds, order } = setup([10, 1, 1], [[1, 1, 1], [], []]);
    b.cost[0] = 10;
    b.run(kinds, 4);
    expect(order).toEqual([0]); // one expensive job (never starve) ...
    b.run(kinds, 4);
    expect(order).toEqual([0, 0]); // ... but never two in the same frame
  });

  it('learns job costs (moving average) and gives the "first" kind the first slot', () => {
    const { b, kinds, order } = setup([2, 2, 0.5], [[1, 1, 1, 1, 1], [], [1, 1]]);
    for (let i = 0; i < 20; i++) b.cost[0] = b.cost[0] * 0.8 + 2 * 0.2;
    b.run(kinds, 3, 2);
    expect(order[0]).toBe(2);
    expect(b.cost[2]).toBeLessThan(1);
    expect(order.filter((k) => k === 0).length).toBe(1);
  });

  it('no-op jobs (stale entries) are consumed without counting', () => {
    let t = 0;
    const q = [1, 2, 3];
    const b = new JobBudget([1], () => t);
    const n = b.run([{ pending: () => q.length > 0, run: () => { q.shift(); return false; } }], 4);
    expect(n).toBe(0);
    expect(q.length).toBe(0);
  });
});

describe('TerrainSystem water queries', () => {
  class FakeProvider implements WaterMaskProvider {
    version = 0;
    answer: boolean | null = null;
    changedSince() { return false; }
    build(): WaterMaskInfo { return { known: 0, fine: 0, anyWater: false, allWater: false }; }
    isWater() { return this.answer; }
  }

  it('physics uses the provider (same data as the masks); unknown is conservatively dry', () => {
    const t = new TerrainSystem();
    const p = new FakeProvider();
    t.setWaterMaskProvider(p);
    expect(t.isWater(0, 0)).toBe(false);
    expect(t.isWaterKnown(0, 0)).toBeNull();
    p.answer = true;
    expect(t.isWater(0, 0)).toBe(true);
    p.answer = false;
    expect(t.isWater(0, 0)).toBe(false);
  });

  it('heightAt / isWater are null / false before anything is loaded', () => {
    const t = new TerrainSystem();
    expect(t.heightAt(0, 0)).toBeNull();
    expect(t.isWater(0, 0)).toBe(false);
  });
});

describe('terrain shaders (static GLSL ES 3.00 checks)', () => {
  const sources = { TERRAIN_VS, TERRAIN_FS, SHADOW_VS, SHADOW_FS, COMPOSE_FS };
  // reserved / future-reserved words that are easy to use by accident as identifiers
  const reserved = ['patch', 'sample', 'filter', 'input', 'output', 'active', 'common', 'partition', 'resource', 'subroutine',
    'smooth', 'flat', 'noperspective', 'half', 'fixed', 'long', 'short', 'double', 'cast', 'namespace', 'using', 'superp',
    'texture2D', 'gl_FragColor', 'attribute', 'varying', 'union', 'enum', 'class', 'template', 'this', 'goto', 'inline', 'external', 'interface'];
  for (const [name, src] of Object.entries(sources)) {
    it(`${name}: balanced, no reserved identifiers, no #version`, () => {
      const code = src.replace(/\/\/.*$/gm, '');
      const count = (c: string) => code.split(c).length - 1;
      expect(count('{')).toBe(count('}'));
      expect(count('(')).toBe(count(')'));
      expect(count('[')).toBe(count(']'));
      expect(code).not.toMatch(/#version|precision\s+(highp|mediump)/);
      for (const w of reserved) expect(code, w).not.toMatch(new RegExp(`\\b${w}\\b`));
    });
  }

  it('TERRAIN_FS: water branch writes the material contract (shore distance + authority flag)', () => {
    expect(TERRAIN_FS).toMatch(/writeGBuffer\(tint, vec3\(-wg\.x, 1\.0, -wg\.y\), 0\.05 \+ 0\.9 \* wakeF, shoreEnc, known, 0\.0, MAT_WATER\)/);
    expect(TERRAIN_FS).toMatch(/gl_FragDepth = logDepth\(v_logz\)/);
    // detail lookups inside branches must use explicit gradients
    const inBranches = TERRAIN_FS.slice(TERRAIN_FS.indexOf('if (rockish > 0.01'), TERRAIN_FS.indexOf('// ---------------------------------------------------------------- water ('));
    expect(inBranches).not.toMatch(/\btexture\(/);
  });
});

describe('coverage (no 403 probing)', () => {
  it('rejects tiles outside the swisstopo region without any manifest (doc-verified 403s)', () => {
    expect(coverageAvailability(8, 270, 199, null)).toBe(false);
    expect(coverageAvailability(7, 130, 97, null)).toBe(false);
    expect(coverageAvailability(6, 64, 48, null)).toBe(false);
    expect(coverageAvailability(8, 259, 197, null)).toBe(false); // Paris
    // doc-verified 200s stay possible
    expect(coverageAvailability(8, 265, 195, null)).toBeUndefined();
    expect(coverageAvailability(8, 269, 196, null)).toBeUndefined();
    expect(coverageAvailability(6, 65, 48, null)).toBeUndefined();
    expect(coverageAvailability(10, 1076, 770, null)).toBeUndefined(); // Milan
    expect(coverageAvailability(12, 4274, 3140, null)).toBeUndefined(); // Freiburg i.B.
    // z0..z4 exist globally
    expect(coverageAvailability(4, 0, 0, null)).toBeUndefined();
  });

  it('uses the manifest rectangles for levels 5..10', () => {
    const manifest: AvailRect[][] = [];
    for (let z = 0; z <= 16; z++) manifest.push([]);
    manifest[10] = [{ startX: 1060, startY: 760, endX: 1080, endY: 780 }];
    manifest[8] = [{ startX: 265, startY: 195, endX: 268, endY: 197 }];
    expect(coverageAvailability(10, 1070, 770, manifest)).toBe(true);
    expect(coverageAvailability(10, 1089, 785, manifest)).toBe(false); // Munich: 403 in the docs
    expect(coverageAvailability(8, 269, 196, manifest)).toBe(false);
    expect(coverageAvailability(8, 266, 196, manifest)).toBe(true);
    expect(coverageAvailability(12, 4274, 3140, manifest)).toBeUndefined(); // decided by z10 tile metadata
  });

  it('parses layer.json availability and rejects malformed data', () => {
    const j = { available: [[{ startX: 0, startY: 0, endX: 1, endY: 0 }], [{ startX: 0, startY: 0, endX: 3, endY: 1 }]] };
    expect(parseLayerAvailability(j)).toEqual(j.available);
    expect(parseLayerAvailability({})).toBeNull();
    expect(parseLayerAvailability({ available: [[{ startX: 'a' }]] })).toBeNull();
    expect(parseLayerAvailability(null)).toBeNull();
  });
});

describe('seaplane wake trail', () => {
  function rig() {
    const state = { position: [0, 400, 0], velocity: [0, 0, -10], onWater: true, floatImmersion: 0.6 };
    const t = new TerrainSystem();
    (t as unknown as { engine: unknown }).engine = { services: new Map([['player', { state }]]) };
    const step = (time: number) => (t as unknown as { updateWake(f: { time: number; dt: number }): void }).updateWake({ time, dt: 0.1 });
    const trail = () => (t as unknown as { wakeTrail: Array<{ x: number; z: number; t: number }> }).wakeTrail;
    return { t, state, step, trail };
  }

  it('records samples newest first while moving on water, at a fixed spacing, and ages them out', () => {
    const { state, step, trail } = rig();
    for (let i = 0; i <= 100; i++) { state.position[2] = -i; step(i * 0.1); }
    expect(trail().length).toBe(12); // every 0.8 s (spacing >= 0.75 s at 0.1 s steps), capped at 12 samples
    expect(trail()[0].t).toBeGreaterThan(trail()[1].t);
    state.onWater = false;
    for (let i = 101; i < 400; i++) { state.position[2] = -i; step(i * 0.1); }
    expect(trail().length).toBe(0); // lifetime 10 s
  });

  it('a teleport breaks the trail', () => {
    const { state, step, trail } = rig();
    for (let i = 0; i <= 30; i++) { state.position[2] = -i; step(i * 0.1); }
    expect(trail().length).toBeGreaterThan(0);
    state.position[0] = 50_000;
    step(3.2);
    expect(trail().length).toBe(1);
    expect(trail()[0].x).toBe(50_000);
  });
});

describe('groundColorAt (orthophoto thumbnails)', () => {
  it('returns the finest loaded thumbnail colour at the point, null without imagery', () => {
    const t = new TerrainSystem();
    expect(t.groundColorAt(0, 0)).toBeNull();
    const img = new ImagerySource(null as unknown as WebGL2RenderingContext, 'x', 8, 320);
    (t as unknown as { imagery: ImagerySource }).imagery = img;
    const x = 2000, z = -3000;
    expect(t.groundColorAt(x, z)).toBeNull();
    const [lon, lat] = worldToWgs84(x, 0, z);
    const tileOf = (zz: number) => {
      const n = 2 ** zz;
      const fx = lonToMercX(lon) * n, fy = latToMercY(lat) * n;
      return [Math.floor(fx), Math.floor(fy), Math.min(THUMB - 1, Math.floor((fx - Math.floor(fx)) * THUMB)), Math.min(THUMB - 1, Math.floor((fy - Math.floor(fy)) * THUMB))];
    };
    const fill = (r: number, g: number, b: number) => {
      const a = new Uint8ClampedArray(THUMB * THUMB * 4);
      for (let i = 0; i < a.length; i += 4) { a[i] = r; a[i + 1] = g; a[i + 2] = b; a[i + 3] = 255; }
      return a;
    };
    const [x14, y14] = tileOf(14);
    img.addThumb(14, x14, y14, fill(51, 102, 153));
    expect(t.groundColorAt(x, z)).toEqual([0.2, 0.4, 0.6]);
    // a finer level wins; its texel at the point is used
    const [x17, y17, px, py] = tileOf(17);
    const fine = fill(0, 0, 0);
    const i = (py * THUMB + px) * 4;
    fine[i] = 255; fine[i + 1] = 255; fine[i + 2] = 255;
    img.addThumb(17, x17, y17, fine);
    expect(t.groundColorAt(x, z)).toEqual([1, 1, 1]);
    // far away: nothing loaded there
    expect(t.groundColorAt(x + 50_000, z)).toBeNull();
  });
});

describe('JobBudget fairness', () => {
  it('a cheaper lower-priority kind fills the rest of the budget', () => {
    let t = 0;
    const b = new JobBudget([3, 0.5], () => t);
    const q = [[1, 1, 1], [1, 1, 1, 1]];
    const order: number[] = [];
    const kinds: JobKind[] = [3, 0.5].map((c, k) => ({ pending: () => q[k].length > 0, run: () => { q[k].shift(); t += c; order.push(k); return true; } }));
    b.run(kinds, 4);
    expect(order).toEqual([0, 1, 1]);
  });
});

describe('backdrop disc', () => {
  it('is counter-clockwise seen from above (front face up) and reaches the horizon', () => {
    const g = backdropGeometry(34, 48);
    const f = new Float32Array(g.vertexData);
    const P = (i: number) => [f[i * 5], f[i * 5 + 1], f[i * 5 + 2]];
    let maxR = 0;
    for (let i = 0; i < f.length / 5; i++) maxR = Math.max(maxR, Math.hypot(f[i * 5], f[i * 5 + 2]));
    expect(maxR).toBeGreaterThan(250_000);
    const nb = new Int8Array(g.vertexData);
    expect(nb[13]).toBe(127);
    for (let t = 0; t < g.indexData.length; t += 3) {
      const a = P(g.indexData[t]), b = P(g.indexData[t + 1]), c = P(g.indexData[t + 2]);
      const u = [b[0] - a[0], b[2] - a[2]], v = [c[0] - a[0], c[2] - a[2]];
      // normal.y of (b - a) x (c - a) in (x, y, z): u.z * v.x - u.x * v.z
      expect(u[1] * v[0] - u[0] * v[1]).toBeGreaterThan(0);
    }
  });
});

describe('seaplane wake: reset clears the trail', () => {
  it('a player reset (resetCount change) drops all samples', () => {
    const state = { position: [0, 400, 0], velocity: [0, 0, -19], onWater: true, floatImmersion: 0.2 };
    const ps = { state, resetCount: 0 };
    const t = new TerrainSystem();
    (t as unknown as { engine: unknown }).engine = { services: new Map([['player', ps]]) };
    const step = (time: number) => (t as unknown as { updateWake(f: { time: number; dt: number }): void }).updateWake({ time, dt: 0.1 });
    const trail = () => (t as unknown as { wakeTrail: unknown[] }).wakeTrail;
    for (let i = 0; i <= 30; i++) { state.position[2] = -1.9 * i; step(i * 0.1); }
    expect(trail().length).toBeGreaterThan(2);
    ps.resetCount = 1;
    state.position[2] -= 2; // small move: not detected as a jump, only via resetCount
    step(3.1);
    expect(trail().length).toBe(1);
  });
});

describe('wake foam profile (mirror of the shader)', () => {
  it('20 m/s: strong right behind the floats, fading over 30-60 m', () => {
    expect(wakeFoamCentre(20, 5)).toBeGreaterThanOrEqual(0.8);
    expect(wakeFoamCentre(20, 20)).toBeGreaterThan(0.3);
    expect(wakeFoamCentre(20, 20)).toBeLessThan(0.5);
    expect(wakeFoamCentre(20, 50)).toBeGreaterThan(0.06);
    expect(wakeFoamCentre(20, 50)).toBeLessThan(0.16);
  });
  it('taxiing at 11 m/s is gentle, ~v^2', () => {
    const a = wakeFoamCentre(11, 3), b = wakeFoamCentre(20, 3);
    expect(a).toBeLessThan(0.45);
    expect(b).toBeGreaterThan(2 * a);
  });
});

describe('vertex normals (angle weighted)', () => {
  it('a long needle triangle does not tilt the normal of a vertex on flat ground', () => {
    // flat square (two triangles) at y = 0 plus a needle from vertex 0 up a cliff far away
    const pos = new Float64Array([
      0, 0, 0, 10, 0, 0, 10, 0, 10, 0, 0, 10, // flat quad
      2000, 900, 1, 2000, 900, -1,            // needle far vertices (steep, long)
    ]);
    const idx = [0, 1, 2, 0, 2, 3, 0, 4, 5];
    const out = new Float64Array(pos.length);
    geometryNormals(pos, idx, 3, out);
    // vertex 0: the needle's angle at vertex 0 is tiny -> normal stays almost vertical
    expect(out[1]).toBeGreaterThan(0.99);
  });
});

describe('progress / stats', () => {
  it('exposes the job statistics', () => {
    const t = new TerrainSystem();
    expect(t.stats.longestJobMs).toBe(0);
    expect(t.stats.framesOverBudget).toBe(0);
  });
});

describe('teleport during the first load: aborts are not failures', () => {
  type Priv = {
    load(n: Node): void; backoff(n: Node, host: boolean): void; abortStaleFetches(maxAge: number): void;
    startRequests(): void; request(n: Node, prio: number): void; detectJump(p: ArrayLike<number>): void;
    frame: number; activeFetches: number; hostBackoffUntil: number; missingKeys: Set<number>; pool: unknown;
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('an aborted tile request is immediately requestable again (no backoff, never missing)', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = ((_u: string, init?: RequestInit) => new Promise((_res, rej) => {
      if (init?.signal?.aborted) { rej(new DOMException('aborted', 'AbortError')); return; }
      init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
    })) as typeof fetch;
    try {
      const t = new TerrainSystem();
      const p = t as unknown as Priv;
      p.pool = { pending: 0, decode: () => new Promise(() => {}) };
      const n = new Node(8, 266, 196, null);
      (t as unknown as { roots: Node[] }).roots = [n];
      p.frame = 10;
      p.load(n);
      expect(p.activeFetches).toBe(1);
      p.frame = 200; // the old place is not wanted any more (teleport)
      p.abortStaleFetches(2);
      await flush(); await flush();
      expect(p.activeFetches).toBe(0);
      expect(n.state).toBe(0); // St.Unloaded
      expect(n.attempts).toBe(0);
      expect(n.retryAt).toBe(0);
      expect(p.missingKeys.size).toBe(0);
      // requested for the new focus in the next update: it starts right away
      p.request(n, 1e8);
      p.startRequests();
      expect(p.activeFetches).toBe(1);
      expect(n.state).toBe(1); // St.Loading
    } finally { globalThis.fetch = realFetch; }
  });

  it('a burst of host errors (429) escalates the host backoff once, at most ~8 s; a jump lifts it', () => {
    const t = new TerrainSystem();
    const p = t as unknown as Priv;
    const now = performance.now();
    for (let i = 0; i < 40; i++) p.backoff(new Node(10, i, 0, null), true);
    expect(p.hostBackoffUntil - now).toBeLessThan(2.6 * 1000);
    p.detectJump([0, 1000, 0]);
    p.detectJump([90_000, 1000, 0]); // teleport
    expect(p.hostBackoffUntil - performance.now()).toBeLessThanOrEqual(1000);
  });

  it('persisted 403 tiles use a versioned key', () => {
    expect(MISSING_PREFIX).toMatch(/^fsim\.terrain\.missing\.v2\./);
  });
});

describe('rock detail texture (layered, no cells)', () => {
  const d = generateRockData();
  const H = (x: number, y: number) => d[(((y + 256) % 256) * 256 + ((x + 256) % 256)) * 4 + 2];
  it('tiles seamlessly (the wrap-around seam is no worse than ordinary neighbouring rows / columns)', () => {
    const colDiff = (k: number) => { let a = 0; for (let i = 0; i < 256; i++) a += Math.abs(H(k, i) - H(k + 1, i)); return a; };
    const rowDiff = (k: number) => { let a = 0; for (let i = 0; i < 256; i++) a += Math.abs(H(i, k) - H(i, k + 1)); return a; };
    let maxC = 0, maxR = 0;
    for (let k = 0; k < 255; k += 7) { maxC = Math.max(maxC, colDiff(k)); maxR = Math.max(maxR, rowDiff(k)); }
    expect(colDiff(255)).toBeLessThanOrEqual(maxC * 1.25);
    expect(rowDiff(255)).toBeLessThanOrEqual(maxR * 1.25);
  });
  it('is bedded: heights vary more across the banks (v) than along them (u)', () => {
    let du = 0, dv = 0;
    for (let y = 0; y < 256; y += 2) for (let x = 0; x < 256; x += 2) { du += Math.abs(H(x + 3, y) - H(x, y)); dv += Math.abs(H(x, y + 3) - H(x, y)); }
    expect(dv).toBeGreaterThan(du);
  });
});

describe('coverage rim of the current publication (observed 403s)', () => {
  it('rejects the z9 rim rows / z10 rim column without a request, keeps their inner neighbours', () => {
    for (const x of [527, 535, 543]) { expect(coverageAvailability(9, x, 384, null)).toBe(false); expect(coverageAvailability(9, x, 393, null)).toBe(false); }
    for (let y = 770; y <= 776; y++) expect(coverageAvailability(10, 1054, y, null)).toBe(false);
    expect(coverageAvailability(9, 535, 385, null)).toBeUndefined();
    expect(coverageAvailability(9, 535, 392, null)).toBeUndefined();
    expect(coverageAvailability(10, 1055, 772, null)).toBeUndefined();
    // children of rim tiles are outside as well
    expect(coverageAvailability(12, 4216 + 3, 3100, null)).toBe(false);
  });
});
