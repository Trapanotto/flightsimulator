// Per-frame context shared by all life sub-modules + a tile tracker for vector-tile driven content.
import type { ParticleSystem } from '../../aircraft/render/particles';
import { sphereInFrustum, type Vec3 } from '../../core/math';
import type { FrameState } from '../../engine/types';
import type { VectorTileService } from '../vector/service';
import type { VectorTile } from '../vector/types';
import type { MeshRenderer, SpriteBatch, SpriteRenderer } from './render/renderer';

export interface LifeContext {
  frame: FrameState;
  cam: Vec3;
  /** Life clock (s): starts at the time of day, advances with frame.dt. Fixed-phase motion uses it. */
  clock: number;
  dt: number;
  hour: number;
  day: number;
  /** sin(sun elevation). */
  sunY: number;
  /** Global street/vehicle lights level 0..1. */
  lights: number;
  /** Camera height above ground (m). */
  camAgl: number;
  meshes: MeshRenderer;
  sprites: SpriteBatch;
  spriteRenderer: SpriteRenderer;
  particles: ParticleSystem | null;
  vector: VectorTileService | null;
  /** Vector zoom in use for content (14 fine, 12 coarse). */
  zoom: number;
  /** Terrain height (null if not loaded). Callers doing bulk sampling must respect and decrement `heightBudget`. */
  height(x: number, z: number): number | null;
  /** Same as height(), for rare one-off queries (spawn decisions). */
  heightNow(x: number, z: number): number | null;
  /** Remaining heightAt budget this frame (shared by all modules). */
  heightBudget: number;
  /** Seconds of CPU left for time-sliced work this frame (performance.now() deadline). */
  deadline: number;
  /** Frustum test in rel space. */
  visible(rx: number, ry: number, rz: number, radius: number): boolean;
  /** Wind (world m/s). */
  wind: Vec3;
}

export const tileKey = (z: number, x: number, y: number) => z * 4294967296 + x * 32768 + y;
export const keyOf = (t: VectorTile) => tileKey(t.z, t.x, t.y);

export function makeVisible(planes: Float32Array) {
  return (rx: number, ry: number, rz: number, radius: number) => sphereInFrustum(planes, rx, ry, rz, radius);
}

export const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Tracks loaded vector tiles of one zoom within a radius of the camera. sync() returns the tiles that
 * entered / left since the last call (polling; cheap, rate-limited by the caller).
 */
export class TileTracker {
  readonly tiles = new Map<number, VectorTile>();
  readonly added: VectorTile[] = [];
  readonly removed: VectorTile[] = [];
  zoom = 14;

  sync(svc: VectorTileService, x: number, z: number, radius: number, zoom: number) {
    this.added.length = 0; this.removed.length = 0;
    if (zoom !== this.zoom) {
      for (const t of this.tiles.values()) this.removed.push(t);
      this.tiles.clear();
      this.zoom = zoom;
    }
    const list = svc.tilesInArea(x - radius, z - radius, x + radius, z + radius, zoom);
    const seen = new Set<number>();
    for (const t of list) {
      const b = t.bounds;
      const dx = Math.max(b.minX - x, 0, x - b.maxX), dz = Math.max(b.minZ - z, 0, z - b.maxZ);
      if (dx * dx + dz * dz > radius * radius) continue;
      const k = keyOf(t);
      seen.add(k);
      const old = this.tiles.get(k);
      if (old === t) continue;
      if (old) this.removed.push(old);
      this.tiles.set(k, t);
      this.added.push(t);
    }
    for (const [k, t] of this.tiles) {
      if (seen.has(k)) continue;
      // keep tiles slightly beyond the radius (hysteresis) while they are still cached
      const b = t.bounds;
      const dx = Math.max(b.minX - x, 0, x - b.maxX), dz = Math.max(b.minZ - z, 0, z - b.maxZ);
      const r2 = radius * 1.25;
      if (dx * dx + dz * dz < r2 * r2 && svc.getTile(t.z, t.x, t.y) === t) continue;
      this.tiles.delete(k);
      this.removed.push(t);
    }
    // nearest first
    this.added.sort((a, b) => dist2(a, x, z) - dist2(b, x, z));
  }

  clear() { this.tiles.clear(); this.added.length = 0; this.removed.length = 0; }
}

function dist2(t: VectorTile, x: number, z: number) {
  const cx = (t.bounds.minX + t.bounds.maxX) / 2 - x, cz = (t.bounds.minZ + t.bounds.maxZ) / 2 - z;
  return cx * cx + cz * cz;
}
