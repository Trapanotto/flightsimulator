// Pavement queries: is a point on a runway / taxiway / apron, and how high is the pavement top surface there?
// Same geometry and heights as buildGeo.ts (terrain height + a few cm), so other systems can stand / roll on it.
import type { Airport } from './data';
import { RunwayFrame, resamplePath, smoothPath, distPointSeg, type P2, type Resampled } from './geom';
import { PAVE_LIFT } from './buildGeo';
import type { AirportLayout } from './layout';

type Ground = (x: number, z: number) => number | null;
interface Cached { taxi: { r: Resampled; hw: number }[]; frames: { fr: RunwayFrame; hw: number; over: number }[] }
const CACHE = new WeakMap<AirportLayout, Cached>();

function prepare(ap: Airport, layout: AirportLayout): Cached {
  let c = CACHE.get(layout);
  if (c) return c;
  c = {
    taxi: layout.taxiways.map((t) => ({ r: resamplePath(smoothPath(t.pts, t.radius), 10), hw: t.width / 2 + t.shoulder })),
    frames: ap.runways.filter((r) => r.surface !== 'grass' && r.surface !== 'gravel').map((rw) => {
      const instrument = rw.length >= 1200;
      return { fr: new RunwayFrame(rw), hw: rw.width / 2 + (instrument ? 7.5 : rw.length >= 900 ? 3 : 1.5), over: instrument ? 60 : 0 };
    }),
  };
  CACHE.set(layout, c);
  return c;
}

/** Kind of pavement under (x, z): 'runway' | 'taxiway' | 'apron' | null. Runways win over taxiways over aprons. */
export function pavementAt(ap: Airport, layout: AirportLayout, x: number, z: number): 'runway' | 'taxiway' | 'apron' | null {
  const c = prepare(ap, layout);
  for (const f of c.frames) {
    const [s, l] = f.fr.to(x, z);
    if (s >= -f.over && s <= f.fr.L + f.over && Math.abs(l) <= f.hw) return 'runway';
  }
  for (const t of c.taxi) {
    for (let i = 1; i < t.r.p.length; i++) {
      if (distPointSeg(x, z, t.r.p[i - 1], t.r.p[i]) <= t.hw) return 'taxiway';
    }
  }
  for (const a of layout.aprons) {
    const dx = x - a.cx, dz = z - a.cz;
    const u = dx * Math.sin(a.heading) - dz * Math.cos(a.heading), v = dx * Math.cos(a.heading) + dz * Math.sin(a.heading);
    if (Math.abs(u) <= a.len / 2 && Math.abs(v) <= a.wid / 2) return 'apron';
  }
  return null;
}

/** Pavement top surface height (m AMSL) at (x, z), or null when the point is not on pavement / the terrain is unknown. */
export function surfaceHeight(ap: Airport, layout: AirportLayout, ground: Ground, x: number, z: number): number | null {
  if (Math.hypot(x - ap.position[0], z - ap.position[2]) > ap.radius + 600) return null;
  const k = pavementAt(ap, layout, x, z);
  if (!k) return null;
  const g = ground(x, z);
  return g === null ? null : g + PAVE_LIFT[k === 'runway' ? 'runway' : k === 'taxiway' ? 'taxiway' : 'apron'];
}
export type { P2 };
