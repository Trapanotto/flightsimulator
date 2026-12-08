// CPU geometry for one airport: pavement (runways, taxiways, aprons), paint decals, instance tables for structures,
// aircraft and signs. Pure (no GL); all positions are relative to the airport origin (ap.position x/z, y = ap.elevation).
import type { Airport, Runway } from './data';
import { RunwayFrame, dirOfHeading, distPointSeg, headingOf, resamplePath, smoothPath, type P2 } from './geom';
import { STRUCT_TYPE_ID, encodeGlyphs, type AirportLayout, type Struct } from './layout';
import { runwayProfile, type GroundFn } from './lights';

/** pos(3) uv(2) params(4: kind, length, width, flags) idents(4) */
export const PAVE_FLOATS = 13;
/** pos(3) colour(3) uv(2) */
export const DECAL_FLOATS = 8;
/** pos(3) heading, size(3) type, colour(3) seed */
export const INST_FLOATS = 12;

export const PAVE_KIND = { runway: 0, taxiway: 1, apron: 2 } as const;
/** flag bits (params.w) */
export const PF = { concrete: 1, instrument: 2, large: 4, edge: 8 } as const;

export type InstKind = 'box' | 'prism' | 'cyl' | 'airliner' | 'light';
export interface AirportGeo {
  pave: { vertices: Float32Array; indices: Uint32Array; count: number };
  decals: { vertices: Float32Array; indices: Uint32Array; count: number };
  inst: Record<InstKind, Float32Array>;
  instCount: Record<InstKind, number>;
  /** Ground light pools under the floodlight masts: (x, y, z, u, v) x 4 per pool + indices. */
  pools: { vertices: Float32Array; indices: Uint16Array; count: number };
}

class Pave {
  v: number[] = [];
  idx: number[] = [];
  vcount() { return this.v.length / PAVE_FLOATS; }
  vert(x: number, y: number, z: number, s: number, t: number, p0: number, p1: number, p2: number, p3: number, n0 = 0, n1 = 0, n2 = 0, n3 = 0) {
    this.v.push(x, y, z, s, t, p0, p1, p2, p3, n0, n1, n2, n3);
    return this.vcount() - 1;
  }
}
class Decals {
  v: number[] = [];
  idx: number[] = [];
  /** Oriented quad centred at (cx,cz), `len` along heading, `wid` across. */
  quad(cx: number, cz: number, heading: number, len: number, wid: number, col: [number, number, number], gy: (x: number, z: number) => number, lift = 0.04) {
    const [fx, fz] = dirOfHeading(heading);
    const rx = -fz, rz = fx;
    const n = Math.max(1, Math.ceil(len / 8));       // long strips follow the terrain in <= 8 m pieces
    for (let k = 0; k < n; k++) {
      const t0 = -len / 2 + (len * k) / n, t1 = -len / 2 + (len * (k + 1)) / n;
      const c: P2[] = [
        [cx + fx * t0 - rx * wid / 2, cz + fz * t0 - rz * wid / 2],
        [cx + fx * t1 - rx * wid / 2, cz + fz * t1 - rz * wid / 2],
        [cx + fx * t1 + rx * wid / 2, cz + fz * t1 + rz * wid / 2],
        [cx + fx * t0 + rx * wid / 2, cz + fz * t0 + rz * wid / 2],
      ];
      const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
      const b = this.v.length / DECAL_FLOATS;
      for (let i = 0; i < 4; i++) this.v.push(c[i][0], gy(c[i][0], c[i][1]) + lift, c[i][1], col[0], col[1], col[2], uv[i][0], uv[i][1]);
      this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
  }
}

const LETTER: Record<string, number> = { L: 1, C: 2, R: 3 };
const identParts = (id: string): [number, number] => {
  const m = /^(\d+)([LCR]?)$/.exec(id.trim().toUpperCase());
  return m ? [parseInt(m[1], 10), LETTER[m[2]] ?? 0] : [0, 0];
};

export const YELLOW_PAINT: [number, number, number] = [0.68, 0.46, 0.02];
export const WHITE_PAINT: [number, number, number] = [0.7, 0.7, 0.68];

/** Vertical offsets of the pavement classes above the sampled terrain (m). */
/** A few cm only: the pavement must sit on the terrain (people / aircraft roll on terrain.heightAt). */
export const PAVE_LIFT = { runway: 0.05, taxiway: 0.04, apron: 0.03 } as const;
/** Pavement grid spacing (m): fine enough to follow the terrain mesh. */
export const PAVE_GRID = 10;

function addRunway(P: Pave, rw: Runway, ap: Airport, ground: GroundFn, oy: number, ox: number, oz: number) {
  if (rw.surface === 'grass' || rw.surface === 'gravel') return;
  const fr = new RunwayFrame(rw);
  const L = rw.length, W = rw.width;
  const instrument = L >= 1200;
  const big = L >= 2400 || W >= 45 || ap.size === 'large';
  const flags = (rw.surface === 'concrete' ? PF.concrete : 0) | (instrument ? PF.instrument : 0) | (big ? PF.large : 0);
  const shoulder = instrument ? 7.5 : L >= 900 ? 3 : 1.5;
  const over = instrument ? 60 : 0;
  const prof = runwayProfile(rw, ground);               // only the fallback where the terrain has no data yet
  const [n0, l0] = identParts(rw.ends[0].ident), [n1, l1] = identParts(rw.ends[1].ident);
  const hw = W / 2 + shoulder;
  const s0 = -over, s1 = L + over;
  const n = Math.max(2, Math.ceil((s1 - s0) / PAVE_GRID));
  const cols = [-hw, 0, hw];
  let prev = -1;
  for (let i = 0; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n;
    const base = P.vcount();
    for (const l of cols) {
      const p = fr.at(s, l);
      const y = (ground(p[0], p[1]) ?? prof(s)) + PAVE_LIFT.runway - oy;
      P.vert(p[0] - ox, y, p[1] - oz, s, l, PAVE_KIND.runway, L, W, flags, n0, l0, n1, l1);
    }
    if (prev >= 0) P.idx.push(prev, prev + 1, base, prev + 1, base + 1, base, prev + 1, prev + 2, base + 1, prev + 2, base + 2, base + 1);
    prev = base;
  }
}

function addTaxiway(P: Pave, path: P2[], width: number, shoulder: number, edge: boolean, big: boolean, ground: GroundFn, fallback: number, ox: number, oy: number, oz: number) {
  const r = resamplePath(path, PAVE_GRID);
  const hw = width / 2 + shoulder;
  const flags = (edge ? PF.edge : 0) | (big ? PF.large : 0);
  let prev = -1;
  for (let i = 0; i < r.p.length; i++) {
    const a = r.p[Math.max(0, i - 1)], b = r.p[Math.min(r.p.length - 1, i + 1)];
    const dl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const dx = (b[0] - a[0]) / dl, dz = (b[1] - a[1]) / dl;
    const nx = -dz, nz = dx;
    const p = r.p[i];
    const xa = p[0] + nx * hw, za = p[1] + nz * hw, xb = p[0] - nx * hw, zb = p[1] - nz * hw;
    const ya = (ground(xa, za) ?? fallback) + PAVE_LIFT.taxiway - oy, yb = (ground(xb, zb) ?? fallback) + PAVE_LIFT.taxiway - oy;
    const va = P.vert(xa - ox, ya, za - oz, r.s[i], hw, PAVE_KIND.taxiway, r.total, width, flags, shoulder);
    const vb = P.vert(xb - ox, yb, zb - oz, r.s[i], -hw, PAVE_KIND.taxiway, r.total, width, flags, shoulder);
    if (prev >= 0) P.idx.push(prev, prev + 1, va, prev + 1, vb, va);
    prev = va;
  }
}

function addApron(P: Pave, a: AirportLayout['aprons'][number], big: boolean, ground: GroundFn, fallback: number, ox: number, oy: number, oz: number) {
  let cell = PAVE_GRID;
  while ((a.len / cell) * (a.wid / cell) > 12000) cell *= 1.5;
  const nu = Math.max(1, Math.ceil(a.len / cell)), nv = Math.max(1, Math.ceil(a.wid / cell));
  const [fx, fz] = dirOfHeading(a.heading);
  const rx = -fz, rz = fx;
  const flags = (a.concrete ? PF.concrete : 0) | (big ? PF.large : 0);
  const base = P.vcount();
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = (i / nu) * a.len, v = (j / nv) * a.wid;
    const x = a.cx + fx * (u - a.len / 2) + rx * (v - a.wid / 2);
    const z = a.cz + fz * (u - a.len / 2) + rz * (v - a.wid / 2);
    const y = (ground(x, z) ?? fallback) + PAVE_LIFT.apron - oy;
    P.vert(x - ox, y, z - oz, u, v, PAVE_KIND.apron, a.len, a.wid, flags);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const i0 = base + j * (nu + 1) + i, i1 = i0 + 1, i2 = i0 + nu + 1, i3 = i2 + 1;
    P.idx.push(i0, i2, i1, i1, i2, i3);
  }
}

const smallStruct = (s: Struct) => s.sx * s.sz < 260 || s.type === 'sign';

/** Builds all CPU geometry of one airport. `ground` returns terrain height or null. */
export function buildAirportGeo(ap: Airport, layout: AirportLayout, ground: GroundFn): AirportGeo {
  const ox = ap.position[0], oy = ap.elevation, oz = ap.position[2];
  const fallback = ap.elevation;
  const gy = (x: number, z: number) => ground(x, z) ?? fallback;
  const big = ap.size === 'large';

  // ---------------- pavement
  const P = new Pave();
  for (const rw of ap.runways) addRunway(P, rw, ap, ground, oy, ox, oz);
  for (const a of layout.aprons) addApron(P, a, big, ground, fallback, ox, oy, oz);
  for (const t of layout.taxiways) addTaxiway(P, smoothPath(t.pts, t.radius), t.width, t.shoulder, t.edge, big, ground, fallback, ox, oy, oz);

  // ---------------- decals (stand lines, runway holding position markings)
  const D = new Decals();
  const decalY = (x: number, z: number) => gy(x, z) - oy;
  for (const s of layout.stands) {
    const [fx, fz] = dirOfHeading(s.heading);
    // lead-in line behind the nose wheel stop point (away from the aircraft), stop bar and short guide line under the aircraft
    D.quad(s.x - fx * 22, s.z - fz * 22, s.heading, 44, 0.22, YELLOW_PAINT, decalY, PAVE_LIFT.apron + 0.03);
    D.quad(s.x, s.z, s.heading + Math.PI / 2, 4.2, 0.35, YELLOW_PAINT, decalY, PAVE_LIFT.apron + 0.03);
    D.quad(s.x + fx * 9, s.z + fz * 9, s.heading, 18, 0.2, YELLOW_PAINT, decalY, PAVE_LIFT.apron + 0.03);
  }
  const signs: number[] = [];
  const signAt = (x: number, z: number, faceHeading: number, w: number, h: number, col: [number, number, number], glyphs: number) => {
    const y = gy(x, z) - oy;
    // post
    signs.push(x - ox, y, z - oz, faceHeading, 0.14, 0.6, 0.14, STRUCT_TYPE_ID.mast, 0.3, 0.3, 0.3, 0);
    signs.push(x - ox, y + 0.55, z - oz, faceHeading, w, h, 0.14, STRUCT_TYPE_ID.sign, col[0], col[1], col[2], glyphs);
  };
  for (const h of layout.holds) {
    const px = -h.dz, pz = h.dx;                       // across the taxiway
    const hw = h.width / 2;
    const lat = Math.ceil(h.width / 2.4);
    const heading = headingOf(h.dx, h.dz);
    // pattern A: two solid lines on the aircraft side, two dashed lines towards the runway
    for (let k = 0; k < 4; k++) {
      const o = k * 0.38;
      const cx = h.x + h.dx * o, cz = h.z + h.dz * o;
      if (k < 2) D.quad(cx, cz, heading + Math.PI / 2, h.width, 0.16, YELLOW_PAINT, decalY, PAVE_LIFT.taxiway + 0.03);
      else {
        for (let j = 0; j < lat; j++) {
          const u = -hw + (j + 0.5) * (h.width / lat);
          if (j % 2 === 0) D.quad(cx + px * u, cz + pz * u, heading + Math.PI / 2, h.width / lat, 0.16, YELLOW_PAINT, decalY, PAVE_LIFT.taxiway + 0.03);
        }
      }
    }
    // runway holding position signs (red / white) on both sides, facing the approaching aircraft
    const face = headingOf(-h.dx, -h.dz);
    const sh = encodeGlyphs(`${String(h.nums[0]).padStart(2, '0')}${String(h.nums[1]).padStart(2, '0')}`, true);
    for (const sd of [-1, 1]) {
      const off = hw + 8 + (big ? 3 : 0);
      signAt(h.x - h.dx * 1.5 + px * off * sd, h.z - h.dz * 1.5 + pz * off * sd, face, 4.4, 1.6, [0.5, 0.03, 0.03], sh);
    }
    // location sign (yellow letters on black) beside the hold
    void 0;
  }
  // taxiway signs at junctions: black/yellow location sign (own name) + yellow direction sign (name of the crossing taxiway),
  // placed on the left of the approach; plus a location sign near the start of every taxiway
  const GLYPH_OK = /^[ACEFHJPUY]$/;
  const placed: P2[] = [];
  const nearPlaced = (x: number, z: number) => placed.some((q) => Math.hypot(q[0] - x, q[1] - z) < 40);
  const approachSign = (tw: AirportLayout['taxiways'][number], r: ReturnType<typeof resamplePath>, atEnd: boolean, other: string | null) => {
    const sd = atEnd ? Math.max(0, r.total - 38) : Math.min(r.total, 38);
    const k = Math.min(r.p.length - 2, Math.max(1, r.s.findIndex((v) => v >= sd)));
    const a = r.p[k - 1], b = r.p[k + 1];
    const dl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    let dx = (b[0] - a[0]) / dl, dz = (b[1] - a[1]) / dl;
    if (!atEnd) { dx = -dx; dz = -dz; }                  // direction of travel towards the junction
    const off = tw.width / 2 + tw.shoulder + 7;
    const x = r.p[k][0] + dz * off, z = r.p[k][1] - dx * off;   // left of travel
    if (nearPlaced(x, z)) return;
    placed.push([x, z]);
    const face = headingOf(-dx, -dz);
    if (GLYPH_OK.test(tw.name)) signAt(x, z, face, 1.5, 1.3, [0.02, 0.02, 0.02], encodeGlyphs(tw.name) + (1 << 21));
    if (other && GLYPH_OK.test(other)) signAt(x - dx * 2.4, z - dz * 2.4, face, 1.5, 1.3, [0.8, 0.55, 0.0], encodeGlyphs(other) + (1 << 22));
  };
  for (const t of layout.taxiways) {
    const r = resamplePath(smoothPath(t.pts, t.radius), 10);
    if (r.p.length < 4) continue;
    for (const atEnd of [false, true]) {
      const e = atEnd ? t.pts[t.pts.length - 1] : t.pts[0];
      let other: string | null = null;
      for (const o of layout.taxiways) {
        if (o === t) continue;
        for (let i = 1; i < o.pts.length; i++) if (distPointSeg(e[0], e[1], o.pts[i - 1], o.pts[i]) < o.width / 2 + 6) { other = o.name; break; }
        if (other) break;
      }
      if (other) approachSign(t, r, atEnd, other);
    }
    approachSign(t, r, false, null);
  }

  // ---------------- instances
  const inst: Record<InstKind, number[]> = { box: [], prism: [], cyl: [], airliner: [], light: [] };
  for (const s of layout.structs) {
    let base: number;
    if (smallStruct(s)) base = gy(s.x, s.z) + 0.08;
    else {
      const hx = s.sx / 2, hz = s.sz / 2;
      const [fx, fz] = dirOfHeading(s.heading);
      const rx = -fz, rz = fx;
      let mn = Infinity;
      for (const [a, b] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]] as [number, number][]) mn = Math.min(mn, gy(s.x + rx * hx * a + fx * hz * b, s.z + rz * hx * a + fz * hz * b));
      base = mn - 0.2;
    }
    inst[s.tpl].push(s.x - ox, base + s.y - oy, s.z - oz, s.heading, s.sx, s.sy, s.sz, STRUCT_TYPE_ID[s.type], s.col[0], s.col[1], s.col[2], s.seed);
  }
  for (const p of layout.planes) {
    const y = gy(p.x, p.z) + 0.12;
    inst[p.kind].push(p.x - ox, y - oy, p.z - oz, p.heading, p.length, p.length, p.length, 0, p.col[0], p.col[1], p.col[2], p.seed);
  }
  for (let i = 0; i < signs.length; i += INST_FLOATS) {
    inst.box.push(...signs.slice(i, i + INST_FLOATS));
  }

  // ground light pools below the floodlight masts
  const pv: number[] = [], pidx: number[] = [];
  if (ap.runways.some((r) => r.lighted && r.surface !== 'grass')) {
    for (const m of layout.masts) {
      const R = 42, y = gy(m[0], m[1]) + 0.35 - oy, b0 = pv.length / 5;
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) pv.push(m[0] + u * R - ox, y, m[1] + v * R - oz, u, v);
      pidx.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3);
    }
  }
  const pools = { vertices: new Float32Array(pv), indices: new Uint16Array(pidx), count: pidx.length };

  const pave = { vertices: new Float32Array(P.v), indices: new Uint32Array(P.idx), count: P.idx.length };
  const decals = { vertices: new Float32Array(D.v), indices: new Uint32Array(D.idx), count: D.idx.length };
  const arr = (k: InstKind) => new Float32Array(inst[k]);
  return {
    pave, decals, pools,
    inst: { box: arr('box'), prism: arr('prism'), cyl: arr('cyl'), airliner: arr('airliner'), light: arr('light') },
    instCount: { box: inst.box.length / INST_FLOATS, prism: inst.prism.length / INST_FLOATS, cyl: inst.cyl.length / INST_FLOATS, airliner: inst.airliner.length / INST_FLOATS, light: inst.light.length / INST_FLOATS },
  };
}
