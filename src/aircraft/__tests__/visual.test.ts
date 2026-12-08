// Visual-quality guards: panel-line readability at typical external-view distances, baked figure styles (faces not
// hidden by hair, helmets only for the military styles, varied passengers), A320 cabin lighting volume, smooth normals.
import { describe, expect, it } from 'vitest';
import {
  bakeFigure, MeshBuilder, PANEL_MIN_CONTRAST, PANEL_MIN_PX, panelLineDarkening, PASSENGER_POSE, passengerFigure, PILOT_FIGURE,
  SEATED_POSE, sphere, type FigureOptions,
} from '../lib';
import { buildA320 } from '../models/a320';
import { buildC172, buildC172F } from '../models/c172';
import { buildFA18 } from '../models/fa18';
import { buildPC21 } from '../models/pc21';

const MODELS = { a320: buildA320, fa18: buildFA18, pc21: buildPC21, c172: buildC172, c172f: buildC172F };

describe('panel lines', () => {
  // 1280×720, 60° vertical field of view
  const mpp = (d: number) => (2 * d * Math.tan(30 * Math.PI / 180)) / 720;
  for (const [id, build] of Object.entries(MODELS)) {
    it(`${id}: subtly readable at 15–40 m`, () => {
      const pl = build().livery.panelLines;
      for (const d of [15, 25, 40]) {
        const k = panelLineDarkening(pl, mpp(d));
        expect(k, `${id} @${d} m`).toBeGreaterThan(0.08);
        expect(k, `${id} @${d} m`).toBeLessThan(0.45);
      }
      // close up the line is its physical width, at full strength
      expect(panelLineDarkening(pl, 0.0005)).toBeCloseTo(pl.strength, 1);
    });
  }
  it('sub-pixel lines are widened, not thinned (no crawling), and keep a contrast floor', () => {
    expect(PANEL_MIN_PX).toBeGreaterThanOrEqual(0.75);
    expect(PANEL_MIN_CONTRAST).toBeGreaterThan(0.3);
    const pl = { spacingU: 0.6, spacingV: 0.9, width: 0.003, strength: 0.4, rivetSpacing: 0.05 };
    // monotonic: further away never gets darker
    let prev = Infinity;
    for (let d = 5; d <= 120; d += 5) { const k = panelLineDarkening(pl, mpp(d)); expect(k).toBeLessThanOrEqual(prev + 1e-9); prev = k; }
    // far away (pixel footprint ≫ panel spacing) the lines vanish instead of aliasing into moiré
    expect(panelLineDarkening(pl, 0.2)).toBeLessThan(1e-6);
  });
});

/** Vertices of a baked figure whose colour equals `c`. */
function verticesOf(b: MeshBuilder, c: number[]) {
  const out: [number, number, number][] = [];
  for (let i = 0; i < b.vertexCount; i++) {
    if (Math.abs(b.col[i * 3] - c[0]) + Math.abs(b.col[i * 3 + 1] - c[1]) + Math.abs(b.col[i * 3 + 2] - c[2]) < 1e-6) out.push([b.pos[i * 3], b.pos[i * 3 + 1], b.pos[i * 3 + 2]]);
  }
  return out;
}

describe('baked figures', () => {
  const bake = (o: FigureOptions, pose = SEATED_POSE) => { const b = new MeshBuilder(); bakeFigure(b, pose, { ...o, bodyPart: 0 }); return b; };
  const headTop = (b: MeshBuilder) => b.bounds().max[1];

  it('passengers show their face in front of the hair, in every hair style', () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 24; seed++) {
      const o = passengerFigure(seed);
      seen.add(o.hairStyle!);
      const b = bake(o, PASSENGER_POSE);
      const top = headTop(b);
      const skin = verticesOf(b, o.skin!).filter((p) => p[1] > top - 0.3);
      expect(skin.length, `seed ${seed}`).toBeGreaterThan(20);
      if (o.hairStyle === 'bald') continue;
      // centreline only: the brows (hair colour) sit just behind the nose by design
      const hair = verticesOf(b, o.hair!).filter((p) => p[1] > top - 0.3 && Math.abs(p[0]) < 0.012);
      expect(hair.length, `seed ${seed}`).toBeGreaterThan(10);
      // figures face -z: the frontmost skin (nose / face) lies ahead of the frontmost hair
      const minZ = (a: number[][]) => Math.min(...a.map((p) => p[2]));
      expect(minZ(skin), `seed ${seed} (${o.hairStyle})`).toBeLessThan(minZ(hair) - 0.012);
    }
    expect(seen.size).toBeGreaterThanOrEqual(3);
  });

  it('passengers vary deterministically', () => {
    expect(passengerFigure(5)).toEqual(passengerFigure(5));
    const key = (o: FigureOptions) => JSON.stringify([o.skin, o.hair, o.suit, o.trousers]);
    const distinct = new Set(Array.from({ length: 30 }, (_, i) => key(passengerFigure(i))));
    expect(distinct.size).toBeGreaterThan(15);
    expect(new Set(Array.from({ length: 30 }, (_, i) => JSON.stringify(passengerFigure(i).skin))).size).toBeGreaterThanOrEqual(3);
  });

  it('military pilots wear a helmet, civil pilots a cap / headset over a visible face', () => {
    for (const s of ['trainer', 'fighter'] as const) {
      const o = PILOT_FIGURE[s];
      const b = bake(o);
      // the helmet shell is the topmost geometry
      const helm = verticesOf(b, o.helmet!);
      expect(helm.length, s).toBeGreaterThan(50);
      expect(Math.max(...helm.map((p) => p[1])), s).toBeGreaterThan(headTop(b) - 0.02);
    }
    for (const s of ['ga', 'airline'] as const) {
      const o = PILOT_FIGURE[s];
      const b = bake(o);
      const skin = verticesOf(b, o.skin ?? o.glove!).filter((p) => p[1] > headTop(b) - 0.3);
      expect(skin.length, s).toBeGreaterThan(20);
    }
  });
});

describe('A320 cabin lighting volume', () => {
  it('covers the cabin cylinder above the floor', () => {
    const m = buildA320();
    const c = m.cabin!;
    expect(c).toBeDefined();
    expect(c.zMax - c.zMin).toBeGreaterThan(20);
    expect(c.radius).toBeGreaterThan(1.8);
    expect(c.radius).toBeLessThan(2.1);
    expect(c.floorY).toBeLessThan(c.centreY);
    expect(c.warmth ?? 0).toBeGreaterThan(0);
    expect(c.warmth ?? 0).toBeLessThanOrEqual(1);
  });
});

describe('normals', () => {
  it('a smooth ellipsoid gets normals close to the analytic ones (angle-weighted, no faceting)', () => {
    const b = new MeshBuilder();
    sphere(b, [0, 0, 0], [1, 0.6, 0.8], 24);
    let worst = 1;
    for (let i = 0; i < b.vertexCount; i++) {
      const p = [b.pos[i * 3], b.pos[i * 3 + 1], b.pos[i * 3 + 2]];
      const g = [p[0], p[1] / 0.36, p[2] / 0.64];
      const l = Math.hypot(g[0], g[1], g[2]);
      const d = (g[0] * b.nrm[i * 3] + g[1] * b.nrm[i * 3 + 1] + g[2] * b.nrm[i * 3 + 2]) / l;
      worst = Math.min(worst, d);
    }
    expect(worst).toBeGreaterThan(0.97);
  });
});
