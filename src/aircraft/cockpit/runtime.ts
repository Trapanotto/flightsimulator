// CPU-side runtime shared by the renderer and the tests: bone evaluation/packing, display update scheduling,
// day/night lighting levels. No GL here.
import { mIdentity, mMul, type M4 } from '../lib/xform';
import type { CockpitAnimCtx, CockpitDef } from './model';
import { dayNight, PHOTOMETRY } from '../render/emission';

/** Evaluate all bones (world = parent × local) and pack them as 3 row vec4s each (body space). */
export class BonePose {
  readonly local: M4[];
  readonly world: M4[];
  readonly packed: Float32Array;
  constructor(readonly def: CockpitDef, maxBones = 64) {
    const n = def.bones.length;
    if (n > maxBones) throw new Error(`cockpit ${def.id}: ${n} bones > ${maxBones}`);
    this.local = def.bones.map(() => mIdentity());
    this.world = def.bones.map(() => mIdentity());
    this.packed = new Float32Array(maxBones * 12);
    for (let i = 0; i < maxBones; i++) { this.packed[i * 12] = 1; this.packed[i * 12 + 5] = 1; this.packed[i * 12 + 10] = 1; }
  }
  evaluate(c: CockpitAnimCtx) {
    const bones = this.def.bones;
    for (let i = 0; i < bones.length; i++) {
      const b = bones[i];
      const L = mIdentity(this.local[i]);
      if (b.animate) {
        try { b.animate(c, L); } catch { mIdentity(L); }
        for (let k = 0; k < 16; k++) if (!Number.isFinite(L[k])) { mIdentity(L); break; }
      }
      if (b.parent >= 0 && b.parent < i) mMul(this.world[i], this.world[b.parent], L);
      else this.world[i].set(L);
      const W = this.world[i], o = i * 12;
      for (let r = 0; r < 3; r++) {
        this.packed[o + r * 4] = W[r];
        this.packed[o + r * 4 + 1] = W[4 + r];
        this.packed[o + r * 4 + 2] = W[8 + r];
        this.packed[o + r * 4 + 3] = W[12 + r];
      }
    }
    return this.packed;
  }
}

/**
 * Staggered display refresh: each display has its own rate; per frame at most `maxPerFrame` (most overdue
 * first) and the painting time budget is respected (always at least one when something is due).
 */
export class DisplayScheduler {
  private next: number[];
  constructor(readonly hz: number[], readonly maxPerFrame = 2) {
    // stagger initial phases so displays with equal rates do not refresh on the same frame
    this.next = hz.map((h, i) => (i / Math.max(1, hz.length)) / Math.max(1, h));
  }
  /** Indices to repaint now (sorted by lateness). */
  due(time: number, out: number[] = []): number[] {
    out.length = 0;
    for (let i = 0; i < this.next.length; i++) if (time >= this.next[i]) out.push(i);
    out.sort((a, b) => this.next[a] - this.next[b]);
    if (out.length > this.maxPerFrame) out.length = this.maxPerFrame;
    return out;
  }
  done(i: number, time: number) {
    const p = 1 / Math.max(0.5, this.hz[i]);
    // keep the phase but never schedule into the past (after stalls)
    this.next[i] = Math.max(this.next[i] + p, time + p * 0.5);
  }
  forceAll() { this.next.fill(-1); }
}

/** Lighting levels from the environment: 0 = day … 1 = night (sun elevation + ambient brightness). */
export function nightFactor(sunElevationRad: number, ambientSky: ArrayLike<number> | null) {
  const s = 1 - smooth((sunElevationRad - -0.08) / (0.16 - -0.08));
  if (!ambientSky) return s;
  const amb = (ambientSky[0] + ambientSky[1] + ambientSky[2]) / 3;
  // heavy overcast at dusk also wants instrument lighting
  const a = 1 - smooth((amb - 0.05) / (0.6 - 0.05));
  return Math.max(0, Math.min(1, Math.max(s, a * 0.8)));
}
function smooth(t: number) { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); }

export interface LightLevels {
  /** Legend backlighting dimmer 0..1. */
  back: number;
  /** Flood dimmer 0..1. */
  flood: number;
  /** Display white radiance (engine units; day ≈ 1.2 … dimmed night ≈ 2.4e-3, see PHOTOMETRY). */
  display: number;
  /** HUD symbology radiance (engine units). */
  hud: number;
  /** Lit annunciator / lamp legend radiance (engine units). */
  lamp: number;
}
/**
 * Cockpit lighting for a night factor 0..1: the crew dims displays, HUD and annunciators at night (geometric
 * interpolation of the physical day / night levels) and switches on panel backlighting and the weak warm flood.
 */
export function lightLevels(night: number, out: LightLevels = { back: 0, flood: 0, display: 1, hud: 1, lamp: 1 }): LightLevels {
  const n = Math.max(0, Math.min(1, Number.isFinite(night) ? night : 0));
  out.back = smooth((n - 0.15) / 0.6);
  out.flood = smooth((n - 0.35) / 0.6) * 0.8;
  const k = smooth(n);
  out.display = dayNight(PHOTOMETRY.displayDay, PHOTOMETRY.displayNight, k);
  out.hud = dayNight(PHOTOMETRY.hudDay, PHOTOMETRY.hudNight, k);
  out.lamp = dayNight(PHOTOMETRY.lampDay, PHOTOMETRY.lampNight, k);
  return out;
}
