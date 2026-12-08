// Scanline polygon rasterisation (even-odd per polygon, holes respected, union across polygons).
// Output layout: mask[row * size + col]; col increases with world +x (east), row increases with world +z (south),
// so row 0 is the NORTH edge (minZ) and col 0 the WEST edge (minX). Pixel centres are sampled. Covered = 255.
import { ForestClass, WaterClass } from './classes';
import type { PolygonSet, VectorTile } from './types';

export interface MaskSource {
  set: PolygonSet;
  /** Tile origin (world) of the set's coords. */
  originX: number;
  originZ: number;
  accept?: (cls: number) => boolean;
}

/** Built-in layer names for the mask helpers. */
export type MaskLayerName = 'water' | 'forest' | 'forestAll' | 'landcover' | 'landuse' | 'buildings';
export type LayerSelector = MaskLayerName | ((tile: VectorTile) => MaskSource[]);

const notPool = (c: number) => c !== WaterClass.POOL;
const denseForest = (c: number) => c === ForestClass.FOREST || c === ForestClass.LOOSE_FOREST || c === 0;

/** Sources of one tile for a layer selector. */
export function maskSources(tile: VectorTile, sel: LayerSelector): MaskSource[] {
  if (typeof sel === 'function') return sel(tile);
  const o = { originX: tile.originX, originZ: tile.originZ };
  switch (sel) {
    case 'water': return [{ set: tile.water, ...o, accept: notPool }];
    case 'forest': return [{ set: tile.forest, ...o, accept: denseForest }];
    case 'forestAll': return [{ set: tile.forest, ...o }];
    case 'landcover': return [{ set: tile.landcover, ...o }];
    case 'landuse': return [{ set: tile.landuse, ...o }];
    case 'buildings': return [{ set: tile.buildings, ...o }];
  }
}

/** Rasterise sources into `out` (size*size, not cleared) for the world rectangle. Returns `out`. */
export function rasterizeSources(sources: MaskSource[], minX: number, minZ: number, maxX: number, maxZ: number, size: number, out: Uint8Array = new Uint8Array(size * size)): Uint8Array {
  const sx = size / (maxX - minX), sz = size / (maxZ - minZ);
  const rows: number[][] = [];
  for (let i = 0; i < size; i++) rows.push([]);
  for (const src of sources) {
    const { set } = src;
    const c = set.coords;
    const np = set.polygonOffsets.length - 1;
    const offX = src.originX - minX, offZ = src.originZ - minZ;
    for (let p = 0; p < np; p++) {
      if (src.accept && !src.accept(set.classes[p])) continue;
      let r0 = size, r1 = -1;
      // gather crossings per row
      for (let r = set.polygonOffsets[p]; r < set.polygonOffsets[p + 1]; r++) {
        const s = set.ringOffsets[r], e = set.ringOffsets[r + 1];
        if (e - s < 3) continue;
        let px = (c[2 * (e - 1)] + offX) * sx, py = (c[2 * (e - 1) + 1] + offZ) * sz;
        for (let i = s; i < e; i++) {
          const qx = (c[2 * i] + offX) * sx, qy = (c[2 * i + 1] + offZ) * sz;
          if (py !== qy) {
            const ymin = py < qy ? py : qy, ymax = py < qy ? qy : py;
            let a = Math.ceil(ymin - 0.5), b = Math.ceil(ymax - 0.5) - 1;
            if (a < 0) a = 0; if (b > size - 1) b = size - 1;
            const k = (qx - px) / (qy - py);
            for (let row = a; row <= b; row++) {
              rows[row].push(px + (row + 0.5 - py) * k);
            }
            if (a <= b) { if (a < r0) r0 = a; if (b > r1) r1 = b; }
          }
          px = qx; py = qy;
        }
      }
      for (let row = r0; row <= r1; row++) {
        const xs = rows[row];
        if (xs.length > 1) {
          xs.sort((u, v) => u - v);
          for (let k = 0; k + 1 < xs.length; k += 2) {
            let a = Math.ceil(xs[k] - 0.5), b = Math.ceil(xs[k + 1] - 0.5) - 1;
            if (a < 0) a = 0; if (b > size - 1) b = size - 1;
            const base = row * size;
            for (let col = a; col <= b; col++) out[base + col] = 255;
          }
        }
        xs.length = 0;
      }
    }
  }
  return out;
}

/** Coverage mask of one tile's polygons over the tile's axis-aligned world bounds (tile.bounds). */
export function rasterizeMask(tile: VectorTile, layers: LayerSelector | LayerSelector[], size: number): Uint8Array {
  const b = tile.bounds;
  const sel = Array.isArray(layers) ? layers : [layers];
  const src: MaskSource[] = [];
  for (const s of sel) src.push(...maskSources(tile, s));
  return rasterizeSources(src, b.minX, b.minZ, b.maxX, b.maxZ, size);
}

/** Coverage mask of all given tiles' polygons in an axis-aligned world rectangle. */
export function rasterizeMaskWorld(tiles: Iterable<VectorTile>, minX: number, minZ: number, maxX: number, maxZ: number, size: number, layer: LayerSelector | LayerSelector[], out?: Uint8Array): Uint8Array {
  const sel = Array.isArray(layer) ? layer : [layer];
  const src: MaskSource[] = [];
  for (const t of tiles) {
    const b = t.bounds;
    if (b.maxX < minX || b.minX > maxX || b.maxZ < minZ || b.minZ > maxZ) continue;
    for (const s of sel) src.push(...maskSources(t, s));
  }
  return rasterizeSources(src, minX, minZ, maxX, maxZ, size, out);
}
