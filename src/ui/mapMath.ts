// Moving-map projection math and label collision (pure).
export interface MapView {
  /** World centre of the map (x east, z south). */
  cx: number; cz: number;
  /** Metres per CSS pixel. */
  mpp: number;
  /** Rotation in rad: 0 = north up; track-up uses rotation = heading. */
  rot: number;
  /** Viewport size in CSS pixels. */
  w: number; h: number;
}

/** World -> screen. With rot = heading the heading direction points up. */
export function worldToScreen(v: MapView, x: number, z: number, out: [number, number] = [0, 0]): [number, number] {
  const dx = (x - v.cx) / v.mpp, dz = (z - v.cz) / v.mpp; // dz: +south
  const c = Math.cos(v.rot), s = Math.sin(v.rot);
  // rotate by -rot so that direction `rot` (clockwise from north) maps to screen-up
  out[0] = v.w / 2 + dx * c + dz * s;
  out[1] = v.h / 2 + dz * c - dx * s;
  return out;
}
export function screenToWorld(v: MapView, sx: number, sy: number, out: [number, number] = [0, 0]): [number, number] {
  const px = sx - v.w / 2, py = sy - v.h / 2;
  const c = Math.cos(v.rot), s = Math.sin(v.rot);
  // inverse of the rotation above
  const dx = px * c - py * s, dz = px * s + py * c;
  out[0] = v.cx + dx * v.mpp;
  out[1] = v.cz + dz * v.mpp;
  return out;
}

/** Zoom about a screen point keeping the world point under the cursor fixed. */
export function zoomAt(v: MapView, sx: number, sy: number, factor: number, minMpp = 5, maxMpp = 400): MapView {
  const [wx, wz] = screenToWorld(v, sx, sy);
  const mpp = Math.min(maxMpp, Math.max(minMpp, v.mpp * factor));
  const nv = { ...v, mpp };
  const [nx, nz] = screenToWorld(nv, sx, sy);
  return { ...nv, cx: v.cx + (wx - nx), cz: v.cz + (wz - nz) };
}

/** 1-2-5 "nice" scale length (m) that is about `targetPx` wide at `mpp`. */
export function niceScale(mpp: number, targetPx: number): { meters: number; px: number } {
  const raw = mpp * targetPx;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  const n = f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10;
  const meters = n * p;
  return { meters, px: meters / mpp };
}

export interface LabelBox { x: number; y: number; w: number; h: number }
export const boxesOverlap = (a: LabelBox, b: LabelBox, pad = 2) =>
  a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;

/** Greedy label placement in priority order; returns accepted indices. */
export function placeLabels(boxes: LabelBox[], bounds: { w: number; h: number }): number[] {
  const placed: LabelBox[] = [];
  const ok: number[] = [];
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (b.x < 0 || b.y < 0 || b.x + b.w > bounds.w || b.y + b.h > bounds.h) continue;
    let hit = false;
    for (const p of placed) if (boxesOverlap(b, p)) { hit = true; break; }
    if (hit) continue;
    placed.push(b); ok.push(i);
  }
  return ok;
}

/** World bounds (axis aligned) visible in a view (conservative for rotation). */
export function viewBounds(v: MapView): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const r = (Math.hypot(v.w, v.h) / 2) * v.mpp;
  return { minX: v.cx - r, maxX: v.cx + r, minZ: v.cz - r, maxZ: v.cz + r };
}
