// Wing / tail-surface generator with control-surface carving.
//
// Panel frame: the panel starts at `root` (model-space position of the ROOT LEADING EDGE) and extends
// along +X (span), chord runs aft along +Z, thickness along +Y. Dihedral rotates the panel about the
// chord axis (90° = vertical fin pointing up). Build the right-hand panel and mirror it (MeshBuilder.mirrorX
// + mirrorHinge) for the left side.
//
// Every piece (fixed structure per span run, every movable surface) is a CLOSED solid with flat end caps,
// so pieces can be animated or broken off independently. Movable surfaces get a rounded nose whose centre
// is the hinge line – rotation never opens or closes the gap.
import { airfoilEval, airfoilFrom, blendAirfoils, type Airfoil } from './airfoil';
import { MATERIALS, type Material, type MeshBuilder } from './meshBuilder';
import { earClip } from './triangulate';
import { vLerp, vNorm, vSub, type V2, type V3 } from './xform';

const DEG = Math.PI / 180;

export type SurfaceKind = 'aileron' | 'flap' | 'elevator' | 'rudder' | 'slat' | 'tab';

export interface ControlSurfaceSpec {
  name: string;
  kind: SurfaceKind;
  /** Span fractions of the panel (0 = root, 1 = tip). */
  spanStart: number;
  spanEnd: number;
  /** Chord fraction: from the TRAILING edge for TE surfaces, from the LEADING edge for slats. Nested TE surfaces (tabs) use a smaller value. */
  chord: number;
  /** Part (bone) index the movable piece is written with. */
  part: number;
  /** Gap as a fraction of local chord (default 0.012). */
  gap?: number;
}

export interface WingSpec {
  name?: string;
  /** Model-space position of the root leading edge. */
  root: V3;
  rootChord: number;
  tipChord: number;
  /** Panel length along the span axis (one side), root to tip, excluding tip cap extension. */
  span: number;
  /** Leading-edge sweep (deg). */
  sweepLE?: number;
  /** Dihedral (deg); 90 = vertical surface (fin). */
  dihedral?: number;
  /** Geometric twist at the tip relative to the root (deg, + = LE up). */
  twist?: number;
  /** Incidence of the root chord (deg, + = LE up). */
  incidence?: number;
  airfoilRoot: string | Airfoil;
  airfoilTip?: string | Airfoil;
  tipShape?: 'square' | 'round' | 'raked' | 'winglet';
  /** Extension used by round/raked tips (m) or winglet height. */
  tipLength?: number;
  /** Uniform spanwise sections (default 10). */
  sections?: number;
  /** Samples per airfoil side (default 32). */
  chordPoints?: number;
  surfaces?: ControlSurfaceSpec[];
  /** Split the fixed structure into breakable pieces: from span fraction `span` outwards the fixed structure uses `part`. */
  breaks?: { span: number; part: number; name?: string }[];
  /** Crease angle for normals (default 50). */
  smoothAngle?: number;
  /** Material for interior faces of surface cut-outs (default: current material). */
  coveMaterial?: Partial<Material>;
}

export interface SurfaceHinge {
  name: string;
  kind: SurfaceKind;
  part: number;
  /** Hinge line end points (model space, spanStart / spanEnd). */
  hingeA: V3;
  hingeB: V3;
  /** Mid-point of the hinge line – use as pivot. */
  pivot: V3;
  /** Unit hinge axis from hingeA to hingeB. Positive rotation = trailing edge down (right wing) / to +X (fin). */
  axis: V3;
  /** Unit chordwise aft direction at mid span (for Fowler translation). */
  aft: V3;
  /** Mean chord of the movable surface (m). */
  chord: number;
}

export interface WingResult {
  surfaces: SurfaceHinge[];
  /** Model-space point on the panel: s span fraction (may exceed 1 into the tip), x chord fraction, side. */
  point(s: number, x: number, side?: 'upper' | 'lower' | 'camber'): V3;
  /** Local chord length at span fraction s. */
  chordAt(s: number): number;
  tipLE: V3;
  tipTE: V3;
  rootLE: V3;
  rootTE: V3;
  /** Unit outward span direction and up (thickness) direction of the panel. */
  spanDir: V3;
  upDir: V3;
}

interface Station { s: number; sp: number; chord: number; le: number; tScale: number; twist: number; af: Airfoil }

type Front = 'le' | 'round' | 'wall';
type Rear = 'te' | 'wall';
interface Piece { xa: number; xb: number; front: Front; rear: Rear; part: number; name: string; surface?: ControlSurfaceSpec; mat?: Partial<Material> }

/** Mirror a hinge for the left-hand copy (pivot mirrored, axis = −M·axis so the same angle gives the mirrored motion). */
export function mirrorHinge(h: SurfaceHinge, part: number, name = h.name): SurfaceHinge {
  const m = (v: V3): V3 => [-v[0], v[1], v[2]];
  return { ...h, name, part, hingeA: m(h.hingeA), hingeB: m(h.hingeB), pivot: m(h.pivot), axis: [h.axis[0], -h.axis[1], -h.axis[2]], aft: m(h.aft) };
}

export function wing(b: MeshBuilder, spec: WingSpec): WingResult {
  const m = Math.max(6, spec.chordPoints ?? 32);
  const sections = Math.max(1, spec.sections ?? 10);
  const afRoot = airfoilFrom(spec.airfoilRoot, 61);
  const afTip = airfoilFrom(spec.airfoilTip ?? spec.airfoilRoot, 61);
  const tanSw = Math.tan((spec.sweepLE ?? 0) * DEG);
  const G = (spec.dihedral ?? 0) * DEG, cG = Math.cos(G), sG = Math.sin(G);
  const fixedPart = b.partIndex;
  const baseMat: Material = { ...b.material, color: [...b.material.color] as Material['color'] };
  // hinge-gap walls: dark, rough, unpainted (default: the base colour at 30 %)
  const coveMat: Partial<Material> = spec.coveMaterial ?? { color: [baseMat.color[0] * 0.3, baseMat.color[1] * 0.3, baseMat.color[2] * 0.3], roughness: 0.75, metallic: 0, emissive: 0, livery: 0 };
  const surfaces = (spec.surfaces ?? []).slice();
  const breaks = (spec.breaks ?? []).slice().sort((a, c) => a.span - c.span);
  const nameBase = spec.name ?? 'wing';

  const station = (s: number): Station => ({
    s, sp: s * spec.span, chord: spec.rootChord + (spec.tipChord - spec.rootChord) * s, le: s * spec.span * tanSw, tScale: 1,
    twist: (spec.incidence ?? 0) + (spec.twist ?? 0) * s, af: blendAirfoils(afRoot, afTip, s),
  });
  const ys = (st: Station, x: number) => {
    const e = airfoilEval(st.af, x);
    const mid = 0.5 * (e.yu + e.yl), h = 0.5 * (e.yu - e.yl) * st.tScale;
    return { yu: mid + h, yl: mid - h, mid };
  };
  const place = (st: Station, x: number, y: number): V3 => {
    const th = st.twist * DEG, c = Math.cos(th), s = Math.sin(th);
    const dC = x - 0.25, dT = y;
    const c2 = dC * c + dT * s, t2 = dT * c - dC * s;
    const S = st.sp, T = t2 * st.chord, C = st.le + (0.25 + c2) * st.chord;
    return [spec.root[0] + S * cG - T * sG, spec.root[1] + S * sG + T * cG, spec.root[2] + C];
  };

  // ---- tip extension stations
  const tipShape = spec.tipShape ?? 'square';
  const tipLen = spec.tipLength ?? 0.1 * spec.tipChord;
  const extStations: Station[] = [];
  const tip = station(1);
  if (tipShape === 'round' || tipShape === 'raked') {
    const K = Math.max(3, Math.round(m / 8));
    for (let k = 1; k <= K; k++) {
      const t = k / K;
      const st = station(1);
      st.s = 1 + t * (tipLen / spec.span);
      if (tipShape === 'round') {
        const ph = (t * Math.PI) / 2;
        st.sp = spec.span + tipLen * Math.sin(ph);
        const shrink = 1 - Math.cos(ph);
        st.le = tip.le + 0.32 * tip.chord * shrink;
        st.chord = tip.chord * (1 - 0.5 * shrink);
        st.tScale = Math.max(0.1, Math.cos(ph));
      } else {
        st.sp = spec.span + tipLen * t;
        const rake = tipLen * t * 1.4;
        st.le = tip.le + rake;
        st.chord = Math.max(0.2 * tip.chord, tip.chord - rake * 0.85);
        st.tScale = 1 - 0.55 * t;
      }
      extStations.push(st);
    }
  }

  // ---- span stations
  const sSet = new Set<number>();
  for (let i = 0; i <= sections; i++) sSet.add(+(i / sections).toFixed(9));
  for (const sf of surfaces) { sSet.add(+sf.spanStart.toFixed(9)); sSet.add(+sf.spanEnd.toFixed(9)); }
  for (const br of breaks) sSet.add(+br.span.toFixed(9));
  const sList = [...sSet].filter((s) => s >= 0 && s <= 1).sort((a, c) => a - c);
  const breakSet = new Set(breaks.map((br) => +br.span.toFixed(9)));

  // ---- runs of identical configuration
  const configAt = (sm: number) => {
    const te = surfaces.filter((sf) => sf.kind !== 'slat' && sf.spanStart <= sm && sf.spanEnd >= sm).sort((a, c) => c.chord - a.chord);
    const slat = surfaces.find((sf) => sf.kind === 'slat' && sf.spanStart <= sm && sf.spanEnd >= sm);
    let part = fixedPart, partName = nameBase;
    for (const br of breaks) if (br.span <= sm) { part = br.part; partName = br.name ?? `${nameBase}.${br.part}`; }
    return { te, slat, part, partName, key: te.map((t) => t.name).join(',') + '|' + (slat?.name ?? '') + '|' + part };
  };
  interface Run { stations: Station[]; cfg: ReturnType<typeof configAt>; startBreak: boolean; endBreak: boolean }
  const runs: Run[] = [];
  for (let k = 0; k < sList.length - 1; k++) {
    const cfg = configAt(0.5 * (sList[k] + sList[k + 1]));
    const last = runs[runs.length - 1];
    if (last && last.cfg.key === cfg.key) last.stations.push(station(sList[k + 1]));
    else runs.push({ stations: [station(sList[k]), station(sList[k + 1])], cfg, startBreak: breakSet.has(sList[k]), endBreak: false });
  }
  for (let r = 0; r < runs.length - 1; r++) runs[r].endBreak = runs[r + 1].startBreak;
  if (extStations.length) {
    const lastCfg = configAt(1 - 1e-9);
    runs.push({ stations: [station(1), ...extStations], cfg: { te: [], slat: undefined, part: lastCfg.part, partName: lastCfg.partName, key: 'tip' }, startBreak: false, endBreak: false });
  }

  // ---- section polygon in chord coordinates
  const semi = Math.max(4, Math.round(m / 4));
  const thick = (st: Station, x: number) => { const y = ys(st, x); return y.yu - y.yl; };
  const noseCentre = (st: Station, xa: number) => {
    let xc = xa + thick(st, xa) / 2;
    xc = xa + thick(st, xc) / 2;
    xc = xa + thick(st, xc) / 2;
    return xc;
  };
  const piecePoints = (p: Piece) => Math.max(4, Math.round(m * Math.max(0.12, p.xb - p.xa)) + (p.front === 'le' ? 4 : 0));
  const polygon = (st: Station, p: Piece): V2[] => {
    const mm = piecePoints(p);
    const xa = p.front === 'round' ? noseCentre(st, p.xa) : p.xa;
    const xb = p.xb;
    const xs: number[] = [];
    for (let i = 0; i < mm; i++) {
      const f = i / (mm - 1);
      let g: number;
      if (p.front === 'le' && p.rear === 'te') g = 0.5 * (1 - Math.cos(Math.PI * f));
      else if (p.front === 'le') g = 1 - Math.cos((Math.PI / 2) * f);
      else if (p.rear === 'te') g = Math.sin((Math.PI / 2) * f);
      else g = f;
      xs.push(xa + (xb - xa) * g);
    }
    const pts: V2[] = [];
    for (let i = mm - 1; i >= 0; i--) {
      const y = ys(st, xs[i]);
      if (p.rear === 'te' && i === mm - 1) { pts.push([xs[i], y.mid]); continue; }
      if (p.front === 'le' && i === 0) { pts.push([xs[i], y.mid]); continue; }
      pts.push([xs[i], y.yu]);
    }
    if (p.front === 'round') {
      const y = ys(st, xa);
      const r = 0.5 * (y.yu - y.yl), cy = 0.5 * (y.yu + y.yl);
      for (let k = 1; k < semi; k++) {
        const a = Math.PI / 2 + (Math.PI * k) / semi;
        pts.push([xa + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
    }
    for (let i = 0; i < mm; i++) {
      if (p.front === 'le' && i === 0) continue;
      if (p.rear === 'te' && i === mm - 1) continue;
      pts.push([xs[i], ys(st, xs[i]).yl]);
    }
    return pts;
  };

  const buildPiece = (stations: Station[], p: Piece, startMat: Partial<Material> | null, endMat: Partial<Material> | null) => {
    const t0 = b.triangleCount;
    b.setPart(p.part);
    const polys = stations.map((st) => polygon(st, p));
    const n = polys[0].length;
    const rows: number[][] = [];
    stations.forEach((st, j) => {
      const row: number[] = [];
      let u = 0;
      for (let i = 0; i <= n; i++) {
        const q = polys[j][i % n];
        if (i > 0) { const q0 = polys[j][(i - 1) % n]; u += Math.hypot(q[0] - q0[0], q[1] - q0[1]) * st.chord; }
        const P = place(st, q[0], q[1]);
        row.push(b.vertex(P[0], P[1], P[2], 0, 1, 0, u, st.sp));
      }
      rows.push(row);
    });
    // rear wall in front of a control surface (the hinge gap): own darker material so the gap reads as a slot
    const wallEdge = p.rear === 'wall' ? n - 1 : -1;
    for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < n; i++) if (i !== wallEdge) b.quad(rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]);
    if (wallEdge >= 0) {
      const keep = b.material;
      b.setMaterial(coveMat);
      const dup = (v: number) => b.vertex(b.pos[v * 3], b.pos[v * 3 + 1], b.pos[v * 3 + 2], 0, 1, 0, b.uv[v * 2], b.uv[v * 2 + 1]);
      for (let j = 0; j < rows.length - 1; j++) {
        const i = wallEdge;
        b.quad(dup(rows[j][i]), dup(rows[j][i + 1]), dup(rows[j + 1][i + 1]), dup(rows[j + 1][i]));
      }
      b.material = keep;
    }
    const cap = (j: number, reverse: boolean, mat: Partial<Material> | null) => {
      if (mat) b.setMaterial(mat);
      const st = stations[j];
      const ids = polys[j].map((q) => { const P = place(st, q[0], q[1]); return b.vertex(P[0], P[1], P[2], 0, 1, 0, q[0] * st.chord, q[1] * st.chord); });
      for (const [a, c, d] of earClip(polys[j])) { if (reverse) b.tri(ids[a], ids[d], ids[c]); else b.tri(ids[a], ids[c], ids[d]); }
      b.material = { ...baseMat, color: [...baseMat.color] as Material['color'] };
      if (p.mat) b.setMaterial(p.mat);
    };
    if (p.mat) b.setMaterial(p.mat);
    cap(0, true, startMat);
    cap(stations.length - 1, false, endMat);
    b.markChunk(`${nameBase}:${p.name}`, t0, true);
    b.computeNormals(spec.smoothAngle ?? 50, t0);
    b.material = { ...baseMat, color: [...baseMat.color] as Material['color'] };
    b.setPart(fixedPart);
  };

  const torn = MATERIALS.torn();
  const hingeInfo = new Map<string, { a: V3; b: V3; aft: V3[]; chords: number[] }>();
  for (const run of runs) {
    const { te, slat, part, partName } = run.cfg;
    const pieces: Piece[] = [];
    let x0 = 0, front: Front = 'le';
    if (slat) {
      pieces.push({ xa: 0, xb: slat.chord, front: 'le', rear: 'wall', part: slat.part, name: slat.name, surface: slat });
      x0 = slat.chord + (slat.gap ?? 0.012); front = 'round';
    }
    const fixedEnd = te.length ? 1 - te[0].chord : 1;
    pieces.push({ xa: x0, xb: fixedEnd, front, rear: te.length ? 'wall' : 'te', part, name: partName });
    te.forEach((sf, k) => {
      const xb = k + 1 < te.length ? 1 - te[k + 1].chord : 1;
      pieces.push({ xa: 1 - sf.chord + (sf.gap ?? 0.012), xb, front: 'round', rear: k + 1 < te.length ? 'wall' : 'te', part: sf.part, name: sf.name, surface: sf });
    });
    for (const p of pieces) {
      const isFixed = !p.surface;
      buildPiece(run.stations, p, isFixed && run.startBreak ? torn : null, isFixed && run.endBreak ? torn : null);
      if (p.surface) {
        const sf = p.surface;
        const first = run.stations[0], last = run.stations[run.stations.length - 1];
        const hingeAt = (st: Station): V3 => {
          if (sf.kind === 'slat') { const y = ys(st, sf.chord); return place(st, sf.chord, y.yl); }
          const xc = noseCentre(st, p.xa);
          return place(st, xc, ys(st, xc).mid);
        };
        const aftAt = (st: Station) => vNorm(vSub(place(st, 1, ys(st, 1).mid), place(st, 0, ys(st, 0).mid)));
        const h = hingeInfo.get(sf.name);
        if (!h) hingeInfo.set(sf.name, { a: hingeAt(first), b: hingeAt(last), aft: [aftAt(first), aftAt(last)], chords: [first.chord * sf.chord, last.chord * sf.chord] });
        else { h.b = hingeAt(last); h.aft.push(aftAt(last)); h.chords.push(last.chord * sf.chord); }
      }
    }
  }

  const hinges: SurfaceHinge[] = [];
  for (const sf of surfaces) {
    const h = hingeInfo.get(sf.name);
    if (!h) continue;
    let ax = 0, ay = 0, az = 0;
    for (const a of h.aft) { ax += a[0]; ay += a[1]; az += a[2]; }
    hinges.push({ name: sf.name, kind: sf.kind, part: sf.part, hingeA: h.a, hingeB: h.b, pivot: vLerp(h.a, h.b, 0.5), axis: vNorm(vSub(h.b, h.a)), aft: vNorm([ax, ay, az]), chord: h.chords.reduce((s, c) => s + c, 0) / h.chords.length });
  }

  const stAt = (s: number): Station => {
    if (s <= 1 || !extStations.length) return station(Math.min(Math.max(s, 0), 1));
    for (let k = 0; k < extStations.length; k++) {
      const e = extStations[k];
      if (s <= e.s) {
        const prev = k === 0 ? tip : extStations[k - 1];
        const t = (s - prev.s) / (e.s - prev.s);
        return { ...e, s, sp: prev.sp + (e.sp - prev.sp) * t, le: prev.le + (e.le - prev.le) * t, chord: prev.chord + (e.chord - prev.chord) * t, tScale: prev.tScale + (e.tScale - prev.tScale) * t };
      }
    }
    return extStations[extStations.length - 1];
  };
  const point = (s: number, x: number, side: 'upper' | 'lower' | 'camber' = 'camber'): V3 => {
    const st = stAt(s);
    const y = ys(st, x);
    return place(st, x, side === 'upper' ? y.yu : side === 'lower' ? y.yl : y.mid);
  };

  // winglet
  if (tipShape === 'winglet') {
    b.scope(() => {
      wing(b, {
        name: nameBase + '.winglet', root: place(tip, 0.15, ys(tip, 0.15).mid), rootChord: tip.chord * 0.8, tipChord: tip.chord * 0.4, span: tipLen,
        sweepLE: 35, dihedral: 80, airfoilRoot: afTip, sections: 3, chordPoints: Math.max(8, m >> 1), tipShape: 'square',
      });
    });
  }

  return {
    surfaces: hinges,
    point,
    chordAt: (s) => stAt(s).chord,
    tipLE: point(1, 0), tipTE: point(1, 1), rootLE: point(0, 0), rootTE: point(0, 1),
    spanDir: [cG, sG, 0], upDir: [-sG, cG, 0],
  };
}
