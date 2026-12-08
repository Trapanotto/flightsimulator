// Generates the light instances of one airport (pure, no GL). Positions are stored relative to the
// airport origin (ap.position x/z, y = ap.elevation) so they stay float32-friendly.
//
// Instance layout (16 floats = 4 x vec4):
//   a0 = (px, py, pz, physical radius m)
//   a1 = (front rgb, intensity = radiance at night)
//   a2 = (dirX, dirZ, lobe, kind)      dir = horizontal unit vector towards the viewers who see the FRONT colour
//   a3 = (back rgb, extra)             extra: strobe phase (0..1), PAPI threshold angle (deg)
// Directionality: c = dot(dir, viewerDirHoriz). colour = mix(back, front, smoothstep(c)); lobe > 0 narrows the beam: |c|^lobe.
import { PAPI_ANGLES_DEG } from './papi';
import { windsockSites, type Airport, type Runway, type RunwayEnd } from './data';
import { resamplePath, smoothPath } from './geom';
import { getLayout, type AirportLayout } from './layout';
import { EDGE_LOBE } from './shaders';

export const LIGHT_FLOATS = 16;
export const KIND = { steady: 0, strobe: 1, papi: 2, beacon: 3 } as const;

type C3 = readonly [number, number, number];
const WHITE: C3 = [1.0, 0.9, 0.72];
const WHITE_COOL: C3 = [1.0, 0.95, 0.88];
const YELLOW: C3 = [1.0, 0.5, 0.04];
const GREEN: C3 = [0.04, 1.0, 0.18];
const RED: C3 = [1.0, 0.04, 0.02];
const BLACK: C3 = [0, 0, 0];
const BLUE: C3 = [0.03, 0.12, 1.0];
const FLOOD: C3 = [1.0, 0.82, 0.55];

export const POLE_HEIGHT = 6.0;

export type GroundFn = (x: number, z: number) => number | null;

export interface AirportLights {
  data: Float32Array;
  count: number;
  /** Surface heights of the windsock bases (world y), same order as windsockSites(). */
  sockGround: number[];
}

class Builder {
  a: number[] = [];
  constructor(readonly ox: number, readonly oy: number, readonly oz: number) {}
  push(x: number, y: number, z: number, radius: number, front: C3, intensity: number, dx: number, dz: number, lobe: number, kind: number, back: C3, extra = 0) {
    this.a.push(x - this.ox, y - this.oy, z - this.oz, radius, front[0], front[1], front[2], intensity, dx, dz, lobe, kind, back[0], back[1], back[2], extra);
  }
  get count() { return this.a.length / LIGHT_FLOATS; }
}

/** Smooth height profile along a runway centreline sA (m from end 0), extended 1.1 km beyond both ends. */
export function runwayProfile(rw: Runway, ground: GroundFn): (sA: number) => number {
  const [a, b] = rw.ends;
  const L = rw.length, ext = 1100, step = 20;
  const n = Math.max(2, Math.ceil((L + 2 * ext) / step));
  const ux = (b.position[0] - a.position[0]) / L, uz = (b.position[2] - a.position[2]) / L;
  const fb = (s: number) => {
    const t = Math.min(Math.max(s / L, 0), 1);
    return a.elevation + (b.elevation - a.elevation) * t;
  };
  const ys = new Float32Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const s = -ext + ((L + 2 * ext) * i) / n;
    const g = ground(a.position[0] + ux * s, a.position[2] + uz * s);
    ys[i] = g ?? fb(s);
  }
  return (s: number) => {
    const f = ((s + ext) / (L + 2 * ext)) * n;
    const i = Math.min(Math.max(Math.floor(f), 0), n - 1);
    const t = Math.min(Math.max(f - i, 0), 1);
    return ys[i] + (ys[i + 1] - ys[i]) * t;
  };
}

export function buildAirportLights(ap: Airport, ground: GroundFn, layout: AirportLayout = getLayout(ap)): AirportLights {
  const B = new Builder(ap.position[0], ap.position[1], ap.position[2]);
  const large = ap.size === 'large';
  let anyLit = false;

  for (const rw of ap.runways) {
    if (!rw.lighted) continue;
    anyLit = true;
    const prof = runwayProfile(rw, ground);
    const [e0, e1] = rw.ends;
    const L = rw.length, W = rw.width;
    const ux = (e1.position[0] - e0.position[0]) / L, uz = (e1.position[2] - e0.position[2]) / L;
    const instrument = L >= 1200 && rw.surface !== 'grass';
    const hard = rw.surface !== 'grass';
    // point at s metres from end 0 along the runway, l metres to the left of the 0->1 direction
    const at = (s: number, l: number, h: number): [number, number, number] => {
      const x = e0.position[0] + ux * s + uz * l, z = e0.position[2] + uz * s - ux * l;
      return [x, (ground(x, z) ?? prof(s)) + h, z];
    };

    // ---- edge lights every 60 m (directional: side and rear views are much weaker, see LIGHT_VS lobeW), last 600 m amber (instrument runways)
    const nEdge = Math.max(1, Math.round(L / 60));
    for (let i = 0; i <= nEdge; i++) {
      const s = (L * i) / nEdge;
      // viewers on side 0 (looking towards end 1) are in direction -u from the light
      const frontAmber = instrument && s > L - 600, backAmber = instrument && s < 600;
      for (const side of [-1, 1]) {
        const p = at(s, side * (W / 2 + 2), 0.3);
        B.push(p[0], p[1], p[2], 0.15, frontAmber ? YELLOW : WHITE, 450, -ux, -uz, EDGE_LOBE, KIND.steady, backAmber ? YELLOW : WHITE);
      }
    }

    // ---- centreline (large airports, every 15 m, red/white in the last 900 m, red last 300 m)
    if (large && hard) {
      const nC = Math.floor(L / 15);
      for (let i = 0; i <= nC; i++) {
        const s = i * 15;
        const colFor = (rem: number): C3 => (rem < 300 ? RED : rem < 900 ? (i % 2 === 0 ? RED : WHITE_COOL) : WHITE_COOL);
        const p = at(s, 0, 0.1);
        // front: viewer on side 0 flying towards end 1 -> remaining distance = L - s
        B.push(p[0], p[1], p[2], 0.1, colFor(L - s), 380, -ux, -uz, 2.0, KIND.steady, colFor(s));
      }
    }

    // ---- per-end lights
    for (const e of [0, 1] as const) {
      const thr: RunwayEnd = rw.ends[e];
      const sgn = e === 0 ? 1 : -1;               // direction of landing along u
      const hx = ux * sgn, hz = uz * sgn;         // landing direction (into the runway)
      const sT = e === 0 ? 0 : L;                 // threshold position along u
      // position at distance d past the threshold (negative = before it), lateral l to the LEFT of the landing direction
      const pos = (d: number, l: number, h: number) => at(sT + sgn * d, sgn * l, h);

      // threshold bar (green towards the approach, red towards the runway = runway end lights)
      const nBar = Math.max(4, Math.round(W / 3));
      for (let i = 0; i <= nBar; i++) {
        const l = -W / 2 + (W * i) / nBar;
        const p = pos(0, l, 0.3);
        B.push(p[0], p[1], p[2], 0.2, GREEN, 500, -hx, -hz, 0.6, KIND.steady, RED);
      }
      // wing bars (green) either side of the threshold
      for (const sd of [-1, 1]) for (let k = 1; k <= 3; k++) {
        const p = pos(-1.5, sd * (W / 2 + 3 * k), 0.3);
        B.push(p[0], p[1], p[2], 0.2, GREEN, 500, -hx, -hz, 0.6, KIND.steady, BLACK);
      }

      // touchdown-zone barrettes (large airports)
      if (large && hard) {
        for (let d = 150; d <= 900; d += 150) for (const sd of [-1, 1]) for (let k = -1; k <= 1; k++) {
          const p = pos(d + k * 1.5, sd * 9, 0.1);
          B.push(p[0], p[1], p[2], 0.1, WHITE_COOL, 330, -hx, -hz, 3.0, KIND.steady, BLACK);
        }
      }

      // approach lighting
      if (instrument) {
        if (large) {
          // centreline barrettes every 30 m out to 900 m + crossbars at 300 / 600 m
          for (let d = 30; d <= 900; d += 30) {
            for (let k = -1; k <= 1; k++) {
              const p = pos(-d, k * 1.5, 1.0);
              B.push(p[0], p[1], p[2], 0.15, WHITE_COOL, 380, -hx, -hz, 2.5, KIND.steady, BLACK);
            }
          }
          for (const d of [300, 600]) for (const sd of [-1, 1]) for (let k = 1; k <= 5; k++) {
            const p = pos(-d, sd * (3 + 3 * k), 1.0);
            B.push(p[0], p[1], p[2], 0.15, WHITE_COOL, 380, -hx, -hz, 2.5, KIND.steady, BLACK);
          }
          // sequenced flashing strobes ("rabbit"), 21 units from 900 m (outermost) in to 300 m
          const nS = 21;
          for (let i = 0; i < nS; i++) {
            const d = 900 - i * 30;
            const p = pos(-d, 0, 1.3);
            B.push(p[0], p[1], p[2], 0.35, [1, 1, 1], 2500, -hx, -hz, 3.0, KIND.strobe, BLACK, (i / nS) * 0.9);
          }
        } else {
          // simple approach: row of white lights every 60 m to 420 m + crossbar at 300 m
          for (let d = 60; d <= 420; d += 60) {
            const p = pos(-d, 0, 1.0);
            B.push(p[0], p[1], p[2], 0.15, WHITE_COOL, 380, -hx, -hz, 2.0, KIND.steady, BLACK);
          }
          for (const sd of [-1, 1]) for (let k = 1; k <= 3; k++) {
            const p = pos(-300, sd * 3 * k, 1.0);
            B.push(p[0], p[1], p[2], 0.15, WHITE_COOL, 380, -hx, -hz, 2.0, KIND.steady, BLACK);
          }
          if (L >= 1800) {
            const nS = 6;
            for (let i = 0; i < nS; i++) {
              const p = pos(-(420 - i * 60), 0, 1.3);
              B.push(p[0], p[1], p[2], 0.3, [1, 1, 1], 2000, -hx, -hz, 3.0, KIND.strobe, BLACK, (i / nS) * 0.9);
            }
          }
        }
      }

      // PAPI: 4 units, left of the runway, ~300 m past the threshold, innermost unit = highest angle
      if (hard && L >= 900) {
        for (let i = 0; i < 4; i++) {
          const p = pos(300, W / 2 + 15 + 9 * i, 1.0);
          B.push(p[0], p[1], p[2], 0.45, [1, 1, 1], 1400, -hx, -hz, 60, KIND.papi, [1, 1, 1], PAPI_ANGLES_DEG[3 - i]);
        }
      }
    }
  }

  // ---- taxiways: blue edge lights + green centreline lights (lighted airports only)
  if (anyLit) {
    const lighted = ap.runways.some((r) => r.lighted && r.surface !== 'grass');
    for (const tw of layout.taxiways) {
      if (!lighted || !tw.lighted) continue;
      const path = smoothPath(tw.pts, tw.radius);
      if (large) {
        const r = resamplePath(path, 15);
        for (let i = 0; i < r.p.length; i++) {
          const g = ground(r.p[i][0], r.p[i][1]) ?? ap.elevation;
          B.push(r.p[i][0], g + 0.12, r.p[i][1], 0.07, GREEN, 170, 0, 0, 0, KIND.steady, GREEN);
        }
      }
      if (!large || tw.edge) {
        const r = resamplePath(path, large ? 30 : 38);
        const hw = tw.width / 2 + 0.6;
        for (let i = 0; i < r.p.length; i++) {
          const a = r.p[Math.max(0, i - 1)], b = r.p[Math.min(r.p.length - 1, i + 1)];
          const dl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          const nx = -(b[1] - a[1]) / dl, nz = (b[0] - a[0]) / dl;
          for (const sd of [-1, 1]) {
            const x = r.p[i][0] + nx * hw * sd, z = r.p[i][1] + nz * hw * sd;
            const g = ground(x, z) ?? ap.elevation;
            B.push(x, g + 0.25, z, 0.07, BLUE, 130, 0, 0, 0, KIND.steady, BLUE);
          }
        }
      }
    }
    // apron floodlight masts (4 heads each) and obstruction lights on the tallest structures
    for (const m of layout.masts) {
      const g = ground(m[0], m[1]) ?? ap.elevation;
      for (let k = 0; k < 4; k++) B.push(m[0] + (k % 2 ? 0.8 : -0.8), g + 24.2, m[1] + (k < 2 ? -0.4 : 0.4), 0.3, FLOOD, 900, 0, 0, 0, KIND.steady, FLOOD);
    }
    for (const st of layout.structs) {
      if (st.type === 'mast' && st.sy > 6 && st.y > 20) {
        const g = ground(st.x, st.z) ?? ap.elevation;
        B.push(st.x, g + st.y + st.sy + 0.2, st.z, 0.12, RED, 120, 0, 0, 0, KIND.steady, RED);
      }
    }
  }

  // ---- windsocks: obstruction light on top of the pole
  const sites = windsockSites(ap);
  const sockGround: number[] = [];
  for (const s of sites) {
    const g = ground(s.x, s.z) ?? s.ground;
    sockGround.push(g);
    if (anyLit) B.push(s.x, g + POLE_HEIGHT + 0.25, s.z, 0.12, RED, 90, 0, 0, 0, KIND.steady, RED);
  }

  // ---- aerodrome beacon (white/green rotating), on a 20 m tower at the reference point
  if (anyLit) {
    const g = ground(ap.position[0], ap.position[2]) ?? ap.elevation;
    B.push(ap.position[0], g + 20, ap.position[2], 0.5, [1, 1, 1], 5000, 0, 0, 0, KIND.beacon, [1, 1, 1]);
  }
  return { data: new Float32Array(B.a), count: B.count, sockGround };
}
