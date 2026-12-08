// Environmental ambience: mountain wind, birds, cowbells, church bells, lake lapping, crickets, rain, thunder.
import type { AudioFrame, Controller } from './types';
import type { Mixer } from './mixer';
import { Parts } from './synth/voice';
import { bell, chirp, playShot, type Out } from './synth/shots';
import {
  ambienceLevel, birdActivity, churchStrikes, clamp01, cowbellActivity, cricketActivity, interiorExteriorMix, mountainWind, rainLevel,
  smoothstep, thunderInterval, thunderPossible,
} from './mapping';

const DIRS = 8;

export class AmbienceController implements Controller {
  private p: Parts;
  private windBP; private windG; private rumG; private rainHP; private rainG; private rainLow; private lapG; private cricketG;
  private shotLP: BiquadFilterNode; private shotG: GainNode; private out: Out;
  private gust = 0.5; private gustT = 0;
  private birdT = 2; private bellT = 4; private thunderT = 20; private lakeT = 0; private lake = 0;
  private lastHour = -1; private strikes = 0; private strikeT = 0; private strikeN = 0;
  private townCache = { key: '', town: false };

  constructor(private m: Mixer) {
    const p = (this.p = new Parts(m.ctx)), bus = m.bus('world');
    const wn = p.noise('pink'); this.windBP = p.filt('bandpass', 400, 0.5); this.windG = p.gain(0); p.chain(wn, this.windBP, this.windG, bus);
    const bn = p.noise('brown'); const bl = p.filt('lowpass', 180, 0.7); this.rumG = p.gain(0); p.chain(bn, bl, this.rumG, bus);
    const rn = p.noise('white'); this.rainHP = p.filt('highpass', 1500, 0.5); const rl = p.filt('lowpass', 8000, 0.5); this.rainG = p.gain(0); p.chain(rn, this.rainHP, rl, this.rainG, bus);
    const rn2 = p.noise('pink'); const rb = p.filt('bandpass', 700, 0.4); this.rainLow = p.gain(0); p.chain(rn2, rb, this.rainLow, bus);
    const ln = p.noise('pink', 0.7); const lb = p.filt('bandpass', 560, 0.9); this.lapG = p.gain(0);
    const l1 = p.osc('sine', 0.19), l1a = p.gain(0.45); l1.connect(l1a); l1a.connect(this.lapG.gain);
    p.chain(ln, lb, this.lapG, bus);
    // crickets: two voices, each carrier x 32 Hz pulses x 2 Hz gate
    this.cricketG = p.gain(0); this.cricketG.connect(bus);
    for (const [fc, f1, f2] of [[4300, 31, 2.1], [4700, 35, 1.7]] as const) {
      const c = p.osc('sine', fc); const g1 = p.gain(0.5), g2 = p.gain(0.5);
      const o1 = p.osc('sine', f1), a1 = p.gain(0.5), o2 = p.osc('square', f2), a2 = p.gain(0.5);
      o1.connect(a1); a1.connect(g1.gain); o2.connect(a2); a2.connect(g2.gain); p.chain(c, g1, g2, this.cricketG);
    }
    this.shotG = p.gain(0); this.shotLP = p.filt('lowpass', 6000, 0.5); this.shotLP.connect(this.shotG); this.shotG.connect(bus);
    this.out = { ctx: m.ctx, dest: this.shotLP };
  }

  private hasTown(x: number, z: number): boolean {
    const cx = Math.floor(x / 6000), cz = Math.floor(z / 6000), key = cx + ',' + cz;
    if (key !== this.townCache.key) {
      let h = (cx * 374761393 + cz * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; h ^= h >>> 16;
      this.townCache = { key, town: (h & 0xff) < 100 };
    }
    return this.townCache.town;
  }

  update(f: AudioFrame) {
    const p = this.p, env = f.env, s = f.s;
    const onFoot = f.charMode === 'onfoot' || f.charMode === 'swimming';
    const free = f.charMode === 'freefall' || f.charMode === 'canopy';
    const eN = s && f.charMode === 'aircraft' ? s.engineN : 0;
    const mix = interiorExteriorMix(f.interior);
    let lvl = ambienceLevel(eN, f.interior, onFoot) * (free ? 0.25 : 1);
    if (f.silenced && s) lvl = 1;
    const alt = f.camPos[1], agl = f.engine.camera.heightAboveGround;
    const ws = Math.hypot(env.wind[0], env.wind[2]), sunY = env.sunDir[1];
    // mountain wind
    this.gustT -= f.dt;
    if (this.gustT <= 0) { this.gustT = 0.4; this.gust = clamp01(this.gust + (Math.random() - 0.5) * 0.5 * (0.3 + env.gustiness)); }
    const mw = mountainWind(ws, alt, env.gustiness) * (0.6 + 0.8 * this.gust);
    p.set(this.windG.gain, 0.22 * mw * lvl, 0.4); p.set(this.windBP.frequency, 260 + ws * 22 + 300 * this.gust, 0.4);
    p.set(this.rumG.gain, 0.2 * mw * lvl * smoothstep(5, 15, ws), 0.5);
    // rain
    const rl = rainLevel(env.precipitation) * lvl;
    p.set(this.rainG.gain, 0.17 * rl, 0.5); p.set(this.rainLow.gain, 0.12 * rl, 0.5);
    // lake lapping (terrain water query near the camera)
    this.lakeT -= f.dt;
    const terr = f.engine.terrain;
    if (this.lakeT <= 0) {
      this.lakeT = 0.6;
      if (terr?.isWater && agl < 200) {
        let n = 0;
        for (let i = 0; i < DIRS; i++) {
          const a = (i / DIRS) * Math.PI * 2;
          for (const r of [35, 110]) if (terr.isWater(f.camPos[0] + Math.cos(a) * r, f.camPos[2] + Math.sin(a) * r)) n += r === 35 ? 1.5 : 1;
        }
        this.lake = clamp01(n / (DIRS * 2.5) * 1.6);
      } else this.lake = 0;
    }
    p.set(this.lapG.gain, 0.4 * this.lake * lvl * (1 - smoothstep(40, 200, agl)), 0.6);
    // crickets
    p.set(this.cricketG.gain, 0.012 * cricketActivity(sunY, env.dayOfYear, alt, env.precipitation) * lvl * (1 - smoothstep(30, 200, agl)), 1.0);

    // discrete sounds
    p.set(this.shotG.gain, lvl, 0.2);
    p.set(this.shotLP.frequency, mix.int > 0.5 ? 1500 : 7000, 0.2);
    if (f.paused || lvl < 0.05) return;
    const lowAgl = 1 - smoothstep(150, 500, agl);
    const birds = birdActivity(sunY, env.dayOfYear, alt, env.precipitation, ws) * lowAgl;
    this.birdT -= f.dt;
    if (this.birdT <= 0) {
      this.birdT = birds > 0.03 ? (1.2 + Math.random() * 4.5) / birds : 2;
      if (birds > 0.03) this.birdSong(birds);
    }
    const cows = cowbellActivity(sunY, env.dayOfYear, alt, env.precipitation) * (1 - smoothstep(300, 900, agl));
    this.bellT -= f.dt;
    if (this.bellT <= 0) {
      this.bellT = cows > 0.03 ? (2.5 + Math.random() * 6) / cows : 3;
      if (cows > 0.03) this.cowbells(cows);
    }
    // church bells on the hour (a deterministic subset of 6x6 km cells has a village)
    const hour = Math.floor(env.timeOfDay);
    if (this.lastHour < 0) this.lastHour = hour;
    if (hour !== this.lastHour) {
      this.lastHour = hour;
      if (env.timeScale <= 60 && alt < 1800 && agl < 700 && this.hasTown(f.camPos[0], f.camPos[2])) { this.strikes = churchStrikes(hour); this.strikeN = 0; this.strikeT = Math.random() * 2; }
    }
    if (this.strikes > 0) {
      this.strikeT -= f.dt;
      if (this.strikeT <= 0) {
        this.strikeT = 2.4; this.strikes--;
        const d = 0.4 + 0.6 * (1 - smoothstep(0, 600, agl));
        bell({ ctx: this.m.ctx, dest: this.shotLP }, this.m.ctx.currentTime + 0.01, 262, 0.05 * d, 4, (Math.random() - 0.5) * 0.4, 2200);
        bell({ ctx: this.m.ctx, dest: this.shotLP }, this.m.ctx.currentTime + 0.01, 196, 0.03 * d, 5, 0.1, 1800);
      }
    }
    // thunder
    if (thunderPossible(env.precipitation, env.cloudCoverage)) {
      this.thunderT -= f.dt;
      if (this.thunderT <= 0) {
        this.thunderT = thunderInterval(env.precipitation) * (0.5 + Math.random());
        const dist = 0.3 + Math.random() * 0.7;
        playShot(this.out, 'thunder', { volume: 0.5 * (1.1 - dist * 0.6) , delay: 0.4 + dist * 6 });
      }
    } else this.thunderT = Math.max(this.thunderT, 8 + Math.random() * 10);
  }

  private birdSong(a: number) {
    const t0 = this.m.ctx.currentTime + 0.02, pan = (Math.random() - 0.5) * 1.6, kind = Math.random();
    const base = 2400 + Math.random() * 2600, n = 3 + Math.floor(Math.random() * 6), sp = 0.07 + Math.random() * 0.09;
    const g = 0.05 * (0.5 + a) * (0.5 + Math.random() * 0.5);
    for (let i = 0; i < n; i++) {
      const up = kind < 0.5 ? 1 : (i % 2 ? 1.3 : 0.75);
      chirp(this.out, t0 + i * sp, base * (kind < 0.5 ? 1 + i * 0.03 : 1), base * up * (0.8 + Math.random() * 0.5), 0.04 + Math.random() * 0.05, g, pan);
    }
  }
  private cowbells(a: number) {
    const t0 = this.m.ctx.currentTime + 0.02, pan = (Math.random() - 0.5) * 1.4, n = 2 + Math.floor(Math.random() * 4);
    const f0 = [420, 500, 610, 760][Math.floor(Math.random() * 4)] * (0.98 + Math.random() * 0.04);
    let t = t0;
    for (let i = 0; i < n; i++) { bell({ ctx: this.m.ctx, dest: this.shotLP }, t, f0, 0.035 * (0.5 + a * 0.5), 0.7 + Math.random() * 0.6, pan, 3500); t += 0.25 + Math.random() * 0.7; }
  }
  dispose() { this.p.dispose(); this.shotG.disconnect(); this.shotLP.disconnect(); }
}
