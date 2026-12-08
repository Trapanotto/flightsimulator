// Template meshes for instanced airport structures and parked aircraft (pure data, node-testable).
// Vertex = pos(3) normal(3) part(1) slope(1)  => 8 floats. `part` selects the paint (aircraft: 0 fuselage, 1 tail colour,
// 2 engine, 3 wing / stabiliser, 4 gear / tyres); `slope` = +-1 marks gable roof faces whose normal is derived from the
// instance size in the vertex shader.
export const TEMPLATE_FLOATS = 8;
export interface TemplateMesh { vertices: Float32Array; indices: Uint16Array; vertexCount: number }

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

class MB {
  v: number[] = [];
  idx: number[] = [];
  vert(p: V3, n: V3, part = 0, slope = 0): number {
    const i = this.v.length / TEMPLATE_FLOATS;
    this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], part, slope);
    return i;
  }
  /** Flat polygon (convex, CCW seen from outside given `outward` hint). Fan triangulation. */
  poly(pts: V3[], outward: V3 | null, part = 0, slope = 0, nOverride?: V3) {
    let ps = pts;
    if (outward && dot(norm(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]))), outward) < 0) ps = [...pts].reverse();
    const n = nOverride ?? norm(cross(sub(ps[1], ps[0]), sub(ps[2], ps[0])));
    const base = this.v.length / TEMPLATE_FLOATS;
    for (const p of ps) this.vert(p, n, part, slope);
    for (let i = 1; i < ps.length - 1; i++) this.idx.push(base, base + i, base + i + 1);
  }
  /** Extruded quad (top + bottom + 4 sides) with outward flat normals. */
  slab(q: [V3, V3, V3, V3], ext: V3, part = 0) {
    const top = q.map((p) => [p[0] + ext[0] * 0.5, p[1] + ext[1] * 0.5, p[2] + ext[2] * 0.5] as V3);
    const bot = q.map((p) => [p[0] - ext[0] * 0.5, p[1] - ext[1] * 0.5, p[2] - ext[2] * 0.5] as V3);
    const c: V3 = [0, 0, 0];
    for (const p of [...top, ...bot]) { c[0] += p[0] / 8; c[1] += p[1] / 8; c[2] += p[2] / 8; }
    const fc = (ps: V3[]): V3 => sub([ps.reduce((a, p) => a + p[0], 0) / ps.length, ps.reduce((a, p) => a + p[1], 0) / ps.length, ps.reduce((a, p) => a + p[2], 0) / ps.length], c);
    const faces: V3[][] = [top, bot];
    for (let i = 0; i < 4; i++) faces.push([top[i], top[(i + 1) % 4], bot[(i + 1) % 4], bot[i]]);
    for (const f of faces) this.poly(f, fc(f), part);
  }
  /** Axis aligned box. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, part = 0) {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    const c: V3 = [cx, cy, cz];
    const f = (a: V3, b: V3, cc: V3, d: V3) => this.poly([a, b, cc, d], sub([(a[0] + cc[0]) / 2, (a[1] + cc[1]) / 2, (a[2] + cc[2]) / 2], c), part);
    f([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]);
    f([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    f([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    f([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]);
    f([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
    f([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]);
  }
  /** Tube along z through stations (z, radius, centreY); centred at x = cx. */
  loft(stations: { z: number; r: number; y: number }[], sides: number, cx: number, part: number) {
    const rings: number[][] = [];
    for (let k = 0; k < stations.length; k++) {
      const s = stations[k];
      const sp = stations[Math.min(k + 1, stations.length - 1)], sm = stations[Math.max(k - 1, 0)];
      const dz = sp.z - sm.z || 1;
      const dr = (sp.r - sm.r) / dz, dy = (sp.y - sm.y) / dz;
      const ring: number[] = [];
      for (let j = 0; j <= sides; j++) {
        const a = (j / sides) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        ring.push(this.vert([cx + ca * s.r, s.y + sa * s.r, s.z], norm([ca, sa - dy * 0.0, -dr - dy * sa]), part));
      }
      rings.push(ring);
    }
    for (let k = 0; k + 1 < rings.length; k++) {
      for (let j = 0; j < sides; j++) {
        const a = rings[k][j], b = rings[k][j + 1], c = rings[k + 1][j], d = rings[k + 1][j + 1];
        this.idx.push(a, b, c, b, d, c);
      }
    }
  }
  done(): TemplateMesh {
    const count = this.v.length / TEMPLATE_FLOATS;
    return { vertices: new Float32Array(this.v), indices: new Uint16Array(this.idx), vertexCount: count };
  }
}

/** Unit box: x,z in [-0.5, 0.5], y in [0, 1]. */
export function buildBoxTemplate(): TemplateMesh {
  const m = new MB();
  m.box(0, 0.5, 0, 1, 1, 1);
  return m.done();
}

/** Gabled hall: walls up to `eave` (fraction of the height), ridge along z. Front = -z. */
export const PRISM_EAVE = 0.72;
export function buildPrismTemplate(): TemplateMesh {
  const m = new MB();
  const e = PRISM_EAVE;
  // side walls (x = +-0.5) and the floor
  m.poly([[-0.5, 0, -0.5], [-0.5, 0, 0.5], [-0.5, e, 0.5], [-0.5, e, -0.5]], [-1, 0, 0]);
  m.poly([[0.5, 0, -0.5], [0.5, 0, 0.5], [0.5, e, 0.5], [0.5, e, -0.5]], [1, 0, 0]);
  // front / back gable walls (pentagons)
  m.poly([[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, e, -0.5], [0, 1, -0.5], [-0.5, e, -0.5]], [0, 0, -1]);
  m.poly([[-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, e, 0.5], [0, 1, 0.5], [-0.5, e, 0.5]], [0, 0, 1]);
  // roof slopes (normal recomputed from the instance size)
  m.poly([[0.5, e, -0.5], [0.5, e, 0.5], [0, 1, 0.5], [0, 1, -0.5]], [1, 1, 0], 0, 1, [0.6, 0.8, 0]);
  m.poly([[-0.5, e, -0.5], [-0.5, e, 0.5], [0, 1, 0.5], [0, 1, -0.5]], [-1, 1, 0], 0, -1, [-0.6, 0.8, 0]);
  return m.done();
}

/** Unit cylinder (diameter 1, height 1) with a flat top. */
export function buildCylinderTemplate(sides = 20): TemplateMesh {
  const m = new MB();
  const bot: number[] = [], top: number[] = [];
  for (let j = 0; j <= sides; j++) {
    const a = (j / sides) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    bot.push(m.vert([ca * 0.5, 0, sa * 0.5], [ca, 0, sa]));
    top.push(m.vert([ca * 0.5, 1, sa * 0.5], [ca, 0, sa]));
  }
  for (let j = 0; j < sides; j++) {
    // outward (+r) normal: (a, b, c) with tangent_theta x tangent_up must point outwards; x = cos, z = sin => tangent = (-sin, 0, cos)
    m.idx.push(bot[j], top[j], bot[j + 1], bot[j + 1], top[j], top[j + 1]);
  }
  const c = m.vert([0, 1, 0], [0, 1, 0]);
  const rim: number[] = [];
  for (let j = 0; j <= sides; j++) { const a = (j / sides) * Math.PI * 2; rim.push(m.vert([Math.cos(a) * 0.5, 1, Math.sin(a) * 0.5], [0, 1, 0])); }
  for (let j = 0; j < sides; j++) m.idx.push(c, rim[j + 1], rim[j]);
  return m.done();
}

/** Twin-engine airliner, length 1 along z (nose at -0.5), wing span ~0.95, wheels on y = 0. Parts: 0 fuselage, 1 fin, 2 engines, 3 wings, 4 gear. */
export function buildAirlinerTemplate(): TemplateMesh {
  const m = new MB();
  const R = 0.056, Y = 0.1;
  const prof: { z: number; r: number; y: number }[] = [];
  const nose = 10;
  for (let i = 0; i <= nose; i++) { const t = i / nose; prof.push({ z: -0.5 + 0.09 * t, r: R * Math.sqrt(Math.max(0.015, 1 - (1 - t) ** 2)), y: Y - 0.004 * (1 - t) }); }
  prof.push({ z: 0.0, r: R, y: Y }, { z: 0.2, r: R, y: Y });
  const tail = 8;
  for (let i = 1; i <= tail; i++) { const t = i / tail; prof.push({ z: 0.2 + 0.3 * t, r: Math.max(0.008, R * (1 - 0.86 * t ** 1.4)), y: Y + 0.03 * t * t }); }
  m.loft(prof, 14, 0, 0);
  // wings (swept, thin) – left and right
  for (const sgn of [-1, 1]) {
    m.slab([[sgn * 0.04, Y - 0.02, -0.03], [sgn * 0.47, Y - 0.005, 0.14], [sgn * 0.47, Y - 0.005, 0.185], [sgn * 0.04, Y - 0.02, 0.12]], [0, 0.009, 0], 3);
    // winglet
    m.slab([[sgn * 0.47, Y - 0.005, 0.14], [sgn * 0.475, Y + 0.035, 0.17], [sgn * 0.475, Y + 0.035, 0.185], [sgn * 0.47, Y - 0.005, 0.185]], [0.004, 0, 0], 3);
    // horizontal stabiliser
    m.slab([[sgn * 0.02, Y + 0.025, 0.4], [sgn * 0.17, Y + 0.03, 0.465], [sgn * 0.17, Y + 0.03, 0.495], [sgn * 0.02, Y + 0.025, 0.5]], [0, 0.006, 0], 3);
    // engine nacelle under the wing
    m.loft([{ z: -0.085, r: 0.026, y: Y - 0.062 }, { z: -0.075, r: 0.028, y: Y - 0.062 }, { z: 0.01, r: 0.028, y: Y - 0.06 }, { z: 0.045, r: 0.016, y: Y - 0.058 }], 12, sgn * 0.15, 2);
    // main gear
    m.box(sgn * 0.045, Y * 0.5 - 0.02, 0.03, 0.007, Y - 0.04, 0.007, 4);
    m.box(sgn * 0.045, 0.014, 0.03, 0.012, 0.028, 0.03, 4);
  }
  // vertical fin
  m.slab([[0, Y + 0.045, 0.28], [0, Y + 0.2, 0.43], [0, Y + 0.2, 0.47], [0, Y + 0.035, 0.49]], [0.007, 0, 0], 1);
  // nose gear
  m.box(0, Y * 0.5 - 0.02, -0.38, 0.006, Y - 0.04, 0.006, 4);
  m.box(0, 0.012, -0.38, 0.01, 0.024, 0.022, 4);
  return m.done();
}

/** High-wing single engine light aircraft, length 1 along z (nose -0.5). */
export function buildLightTemplate(): TemplateMesh {
  const m = new MB();
  const R = 0.075, Y = 0.15;
  const prof = [
    { z: -0.5, r: 0.02, y: Y - 0.02 }, { z: -0.47, r: 0.06, y: Y - 0.015 }, { z: -0.4, r: R * 0.95, y: Y }, { z: -0.1, r: R, y: Y + 0.005 },
    { z: 0.1, r: R * 0.85, y: Y + 0.012 }, { z: 0.3, r: R * 0.45, y: Y + 0.03 }, { z: 0.5, r: 0.012, y: Y + 0.04 },
  ];
  m.loft(prof, 10, 0, 0);
  m.slab([[-0.68, Y + 0.085, -0.2], [0.68, Y + 0.085, -0.2], [0.68, Y + 0.085, -0.06], [-0.68, Y + 0.085, -0.06]], [0, 0.012, 0], 3);
  m.slab([[-0.2, Y + 0.035, 0.42], [0.2, Y + 0.035, 0.42], [0.2, Y + 0.035, 0.5], [-0.2, Y + 0.035, 0.5]], [0, 0.008, 0], 3);
  m.slab([[0, Y + 0.04, 0.34], [0, Y + 0.19, 0.46], [0, Y + 0.19, 0.5], [0, Y + 0.04, 0.5]], [0.01, 0, 0], 1);
  // struts, gear, propeller
  for (const sgn of [-1, 1]) {
    m.slab([[sgn * 0.08, Y + 0.06, -0.14], [sgn * 0.33, Y + 0.08, -0.14], [sgn * 0.33, Y + 0.08, -0.125], [sgn * 0.08, Y + 0.06, -0.125]], [0, 0.006, 0], 3);
    m.box(sgn * 0.09, 0.05, -0.13, 0.01, 0.1, 0.014, 4);
    m.box(sgn * 0.09, 0.016, -0.13, 0.014, 0.032, 0.045, 4);
  }
  m.box(0, 0.05, -0.38, 0.01, 0.1, 0.012, 4);
  m.box(0, 0.016, -0.38, 0.014, 0.032, 0.04, 4);
  m.box(0, Y - 0.02, -0.505, 0.012, 0.16, 0.006, 2);   // propeller disc (blade)
  return m.done();
}
