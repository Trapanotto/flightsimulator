import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { decodeVectorTile } from '../build';
import { maybeGunzip } from '../gzip';
import { decodeMvt } from '../mvt';
import type { PolygonSet } from '../types';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

/** Lake/forest/wetland/roads fixture (z14 8477/5787, Vallee de Joux area). */
export const LAKE_TILE = { z: 14, x: 8477, y: 5787, file: 'z14_8477_5787.pbf.gz' };
/** Zurich airport fixture (z14 8581/5731): runway, buildings, roads. */
export const AIRPORT_TILE = { z: 14, x: 8581, y: 5731, file: 'z14_8581_5731.pbf.gz' };

export const fixtureBytes = (file: string) => new Uint8Array(readFileSync(join(dir, file)));
export async function fixtureRaw(file: string) { return maybeGunzip(fixtureBytes(file)); }
export async function fixtureMvt(file: string) { return decodeMvt(await fixtureRaw(file)); }
export async function fixtureTile(t: { z: number; x: number; y: number; file: string }) {
  return decodeVectorTile(await fixtureRaw(t.file), t.z, t.x, t.y);
}
/** Build a PolygonSet from [exterior, ...holes] ring lists; rings are re-oriented to exterior>0 / hole<0. */
export function makeSet(polys: number[][][], classes?: number[]): PolygonSet {
  const coords: number[] = [], ringOff = [0], polyOff = [0];
  const area = (r: number[]) => { let a = 0; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1]; return a / 2; };
  for (const rings of polys) {
    rings.forEach((r, k) => {
      let pts = r;
      const a = area(r);
      if ((k === 0) !== (a > 0)) { pts = []; for (let i = r.length - 2; i >= 0; i -= 2) pts.push(r[i], r[i + 1]); }
      coords.push(...pts);
      ringOff.push(coords.length / 2);
    });
    polyOff.push(ringOff.length - 1);
  }
  return { coords: Float32Array.from(coords), ringOffsets: Uint32Array.from(ringOff), polygonOffsets: Uint32Array.from(polyOff), classes: Uint8Array.from(classes ?? polys.map(() => 0)) };
}
