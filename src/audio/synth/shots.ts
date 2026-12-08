// One-shot synth voices (fire-and-forget): bursts, tones, clicks, bells, chirps, thumps, plus the named registry.
import { noiseBuffer, type NoiseKind } from './noise';

export interface Out { ctx: AudioContext; dest: AudioNode }
export interface ShotOpts { volume?: number; pitch?: number; pan?: number; delay?: number; distance?: number }

function tail(o: Out, node: AudioNode, pan?: number): AudioNode {
  if (pan && Math.abs(pan) > 0.01 && (o.ctx as any).createStereoPanner) {
    const p = o.ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); node.connect(p); return p;
  }
  return node;
}
function envelope(g: GainNode, t: number, peak: number, attack: number, decay: number) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

export interface BurstP { kind?: NoiseKind; filter?: BiquadFilterType; f0: number; f1?: number; q?: number; attack?: number; decay: number; gain: number; pan?: number; rate?: number }
/** Filtered noise burst with optional filter sweep f0 -> f1. */
export function burst(o: Out, t: number, p: BurstP) {
  const { ctx } = o;
  const s = ctx.createBufferSource(); s.buffer = noiseBuffer(ctx, p.kind ?? 'white'); s.loop = true; s.playbackRate.value = p.rate ?? 1;
  const f = ctx.createBiquadFilter(); f.type = p.filter ?? 'bandpass'; f.Q.value = p.q ?? 1;
  f.frequency.setValueAtTime(p.f0, t);
  if (p.f1) f.frequency.exponentialRampToValueAtTime(Math.max(20, p.f1), t + (p.attack ?? 0.002) + p.decay);
  const g = ctx.createGain(); envelope(g, t, p.gain, p.attack ?? 0.002, p.decay);
  s.connect(f); f.connect(g); tail(o, g, p.pan).connect(o.dest);
  const dur = (p.attack ?? 0.002) + p.decay + 0.05;
  s.start(t, Math.random() * 3); s.stop(t + dur);
}

export interface ToneP { type?: OscillatorType; f0: number; f1?: number; attack?: number; decay: number; gain: number; pan?: number; fmRatio?: number; fmDepth?: number; lp?: number }
export function tone(o: Out, t: number, p: ToneP) {
  const { ctx } = o;
  const osc = ctx.createOscillator(); osc.type = p.type ?? 'sine';
  osc.frequency.setValueAtTime(p.f0, t);
  if (p.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(10, p.f1), t + (p.attack ?? 0.005) + p.decay);
  const g = ctx.createGain(); envelope(g, t, p.gain, p.attack ?? 0.005, p.decay);
  let last: AudioNode = osc;
  if (p.lp) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = p.lp; last.connect(lp); last = lp; }
  last.connect(g); tail(o, g, p.pan).connect(o.dest);
  const dur = (p.attack ?? 0.005) + p.decay + 0.05;
  osc.start(t); osc.stop(t + dur);
  if (p.fmRatio && p.fmDepth) {
    const m = ctx.createOscillator(); m.frequency.setValueAtTime(p.f0 * p.fmRatio, t);
    if (p.f1) m.frequency.exponentialRampToValueAtTime(Math.max(10, p.f1 * p.fmRatio), t + (p.attack ?? 0.005) + p.decay);
    const mg = ctx.createGain(); mg.gain.setValueAtTime(p.fmDepth, t); mg.gain.exponentialRampToValueAtTime(1, t + dur);
    m.connect(mg); mg.connect(osc.frequency); m.start(t); m.stop(t + dur);
  }
}

/** Mechanical click: noise tick + tiny resonant ping. */
export function click(o: Out, t: number, pitch = 1, gain = 0.4, pan?: number) {
  burst(o, t, { filter: 'highpass', f0: 1800 * pitch, q: 0.7, decay: 0.012, gain, pan });
  tone(o, t, { type: 'square', f0: 2300 * pitch, f1: 1500 * pitch, decay: 0.01, gain: gain * 0.25, pan, lp: 5000 });
}
/** Dull low thump. */
export function thump(o: Out, t: number, f0 = 110, gain = 0.6, decay = 0.18, pan?: number) {
  tone(o, t, { f0, f1: f0 * 0.4, decay, gain, pan });
  burst(o, t, { filter: 'lowpass', kind: 'brown', f0: f0 * 4, f1: f0, decay: decay * 0.8, gain: gain * 0.8, pan });
}
/** Inharmonic bell (cow/church). */
export function bell(o: Out, t: number, f0: number, gain = 0.2, decay = 1.2, pan?: number, lp = 6000) {
  const ratios = [1, 2.76, 5.4, 8.93], amps = [1, 0.6, 0.35, 0.15];
  const bus = o.ctx.createGain(); const f = o.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp;
  bus.connect(f); tail(o, f, pan).connect(o.dest);
  const sub: Out = { ctx: o.ctx, dest: bus };
  for (let i = 0; i < 4; i++) tone(sub, t, { f0: f0 * ratios[i] * (1 + (Math.random() - 0.5) * 0.004), decay: decay / (1 + i * 0.7), gain: gain * amps[i], attack: 0.002 });
  burst(sub, t, { filter: 'bandpass', f0: f0 * 3, q: 3, decay: 0.03, gain: gain * 0.5 });
}
/** FM bird chirp. */
export function chirp(o: Out, t: number, f0: number, f1: number, dur: number, gain = 0.08, pan?: number) {
  tone(o, t, { f0, f1, attack: 0.008, decay: dur, gain, pan, fmRatio: 2.5, fmDepth: f0 * 0.5 });
}

// -------------------------------------------------------------- named registry
type Shot = (o: Out, t: number, p: Required<Pick<ShotOpts, 'volume' | 'pitch'>> & ShotOpts) => void;
const R = Math.random;

export const SHOTS: Record<string, Shot> = {
  // UI
  'ui.click': (o, t, p) => { tone(o, t, { f0: 1500 * p.pitch, f1: 1100 * p.pitch, decay: 0.035, gain: 0.18 * p.volume, type: 'triangle', pan: p.pan }); click(o, t, 1.3 * p.pitch, 0.1 * p.volume); },
  'ui.hover': (o, t, p) => { tone(o, t, { f0: 2200 * p.pitch, decay: 0.02, gain: 0.05 * p.volume }); },
  'ui.confirm': (o, t, p) => { tone(o, t, { f0: 660 * p.pitch, decay: 0.12, gain: 0.16 * p.volume, type: 'triangle' }); tone(o, t + 0.07, { f0: 990 * p.pitch, decay: 0.2, gain: 0.16 * p.volume, type: 'triangle' }); },
  'ui.back': (o, t, p) => { tone(o, t, { f0: 700 * p.pitch, f1: 480 * p.pitch, decay: 0.1, gain: 0.15 * p.volume, type: 'triangle' }); },
  'ui.error': (o, t, p) => { tone(o, t, { f0: 220 * p.pitch, decay: 0.2, gain: 0.18 * p.volume, type: 'square', lp: 900 }); },
  // cockpit
  click: (o, t, p) => click(o, t, p.pitch * (0.9 + R() * 0.2), 0.35 * p.volume, p.pan),
  switch: (o, t, p) => { click(o, t, 0.8 * p.pitch, 0.4 * p.volume); click(o, t + 0.045, 1.1 * p.pitch, 0.25 * p.volume); },
  lever: (o, t, p) => { thump(o, t, 150 * p.pitch, 0.35 * p.volume, 0.1); click(o, t + 0.02, 0.7 * p.pitch, 0.4 * p.volume); },
  detent: (o, t, p) => { click(o, t, 0.9 * p.pitch, 0.3 * p.volume); thump(o, t, 180 * p.pitch, 0.15 * p.volume, 0.06); },
  apDisconnect: (o, t, p) => { for (let i = 0; i < 3; i++) { tone(o, t + i * 0.28, { f0: 1000 * p.pitch, f1: 700 * p.pitch, decay: 0.2, gain: 0.2 * p.volume, type: 'sine', attack: 0.01 }); tone(o, t + i * 0.28, { f0: 2000 * p.pitch, f1: 1400 * p.pitch, decay: 0.15, gain: 0.05 * p.volume }); } },
  masterCaution: (o, t, p) => { for (let r = 0; r < 2; r++) for (let i = 0; i < 2; i++) tone(o, t + r * 0.62 + i * 0.16, { f0: (i ? 1000 : 1400) * p.pitch, decay: 0.13, gain: 0.2 * p.volume, type: 'square', lp: 2600, attack: 0.004 }); },
  igniter: (o, t, p) => { click(o, t, 1.5 * p.pitch, 0.35 * p.volume); burst(o, t, { filter: 'highpass', f0: 4500, decay: 0.01, gain: 0.2 * p.volume }); },
  engineCatch: (o, t, p) => { thump(o, t, 90, 0.8 * p.volume, 0.25); burst(o, t, { kind: 'brown', filter: 'lowpass', f0: 500, f1: 150, decay: 0.4, gain: 0.7 * p.volume }); },
  turbineLight: (o, t, p) => { burst(o, t, { kind: 'pink', filter: 'bandpass', f0: 300, f1: 900, q: 0.8, attack: 0.15, decay: 0.7, gain: 0.5 * p.volume }); thump(o, t, 70, 0.6 * p.volume, 0.35); },
  abLight: (o, t, p) => { thump(o, t, 55, 1.0 * p.volume, 0.45); burst(o, t, { kind: 'brown', filter: 'lowpass', f0: 900, f1: 120, decay: 0.8, gain: 0.9 * p.volume }); burst(o, t + 0.03, { kind: 'white', filter: 'highpass', f0: 1800, decay: 0.2, gain: 0.25 * p.volume }); },
  ptuBark: (o, t, p) => { for (let i = 0; i < 3; i++) { tone(o, t + i * 0.09, { type: 'sawtooth', f0: 110, f1: 80, attack: 0.01, decay: 0.07, gain: 0.35 * p.volume, lp: 500 }); burst(o, t + i * 0.09, { kind: 'pink', filter: 'bandpass', f0: 220, q: 2, decay: 0.08, gain: 0.35 * p.volume }); } },
  ding: (o, t, p) => { tone(o, t, { f0: 1175 * p.pitch, decay: 1.0, gain: 0.16 * p.volume, attack: 0.004 }); tone(o, t, { f0: 2350 * p.pitch, decay: 0.5, gain: 0.04 * p.volume }); },
  cavalry: (o, t, p) => { const n = [392, 523, 659, 784, 659, 784]; for (let r = 0; r < 2; r++) n.forEach((f, i) => tone(o, t + r * 1.1 + i * (i < 3 ? 0.11 : 0.2), { type: 'square', f0: f * p.pitch, decay: i < 3 ? 0.1 : 0.22, gain: 0.1 * p.volume, lp: 2400, attack: 0.005 })); },
  slide: (o, t, p) => { burst(o, t, { kind: 'pink', filter: 'bandpass', f0: 700, f1: 300, q: 0.6, attack: 0.05, decay: 1.0, gain: 0.55 * p.volume }); thump(o, t, 80, 0.4 * p.volume, 0.2); },
  tumble: (o, t, p) => { for (let i = 0; i < 4; i++) thump(o, t + i * 0.28 + Math.random() * 0.08, 90 - i * 8, (0.9 - i * 0.15) * p.volume, 0.2); burst(o, t, { kind: 'pink', filter: 'bandpass', f0: 600, q: 0.6, attack: 0.05, decay: 1.2, gain: 0.4 * p.volume }); },
  // gear / flaps
  gearMotor: (o, t, p) => { tone(o, t, { type: 'sawtooth', f0: 280 * p.pitch, f1: 340 * p.pitch, decay: 1.0, attack: 0.25, gain: 0.05 * p.volume, lp: 900 }); },
  thunk: (o, t, p) => { thump(o, t, 95 * p.pitch, 0.7 * p.volume, 0.14); burst(o, t, { filter: 'bandpass', f0: 600, q: 2, decay: 0.06, gain: 0.3 * p.volume }); },
  lock: (o, t, p) => { thump(o, t, 130 * p.pitch, 0.75 * p.volume, 0.1); click(o, t, 0.6 * p.pitch, 0.6 * p.volume); burst(o, t, { filter: 'bandpass', f0: 1200, q: 4, decay: 0.12, gain: 0.25 * p.volume }); },
  oleo: (o, t, p) => { thump(o, t, 70 * p.pitch, 0.8 * p.volume, 0.16); burst(o, t, { filter: 'bandpass', kind: 'pink', f0: 400, q: 1.5, decay: 0.12, gain: 0.4 * p.volume }); },
  screech: (o, t, p) => {
    const d = 0.18 + 0.3 * p.volume;
    burst(o, t, { filter: 'bandpass', f0: 1500 * p.pitch, f1: 2300 * p.pitch, q: 6, attack: 0.01, decay: d, gain: 0.25 * p.volume, pan: p.pan });
    burst(o, t, { filter: 'bandpass', f0: 3000 * p.pitch, f1: 2200 * p.pitch, q: 3, attack: 0.01, decay: d * 0.7, gain: 0.12 * p.volume });
  },
  // water
  splash: (o, t, p) => { burst(o, t, { kind: 'white', filter: 'lowpass', f0: 5000, f1: 500, q: 0.5, attack: 0.01, decay: 0.5 * (0.5 + p.volume), gain: 0.6 * p.volume, pan: p.pan }); thump(o, t, 80, 0.5 * p.volume, 0.3); },
  slap: (o, t, p) => { burst(o, t, { kind: 'pink', filter: 'bandpass', f0: 500 + R() * 400, q: 1.2, attack: 0.004, decay: 0.09, gain: 0.35 * p.volume, pan: p.pan }); },
  bigSplash: (o, t, p) => {
    burst(o, t, { kind: 'white', filter: 'lowpass', f0: 7000, f1: 300, attack: 0.02, decay: 2.2, gain: 1.0 * p.volume });
    thump(o, t, 60, 1.0 * p.volume, 0.8);
    for (let i = 0; i < 8; i++) burst(o, t + 0.3 + i * 0.25 + R() * 0.2, { kind: 'pink', filter: 'bandpass', f0: 400 + R() * 500, q: 2, decay: 0.2, gain: (0.3 - i * 0.03) * p.volume });
  },
  // character
  step: (o, t, p) => { burst(o, t, { kind: 'pink', filter: 'lowpass', f0: 1800 * p.pitch, q: 0.7, attack: 0.004, decay: 0.07, gain: 0.35 * p.volume, pan: p.pan }); thump(o, t, 100 * p.pitch, 0.18 * p.volume, 0.06); },
  stepGrass: (o, t, p) => { burst(o, t, { kind: 'pink', filter: 'bandpass', f0: 1500 * p.pitch, q: 0.6, attack: 0.012, decay: 0.12, gain: 0.3 * p.volume }); thump(o, t, 90, 0.15 * p.volume, 0.07); },
  stepSnow: (o, t, p) => { for (let i = 0; i < 4; i++) burst(o, t + i * 0.012, { kind: 'white', filter: 'bandpass', f0: 3500 + R() * 2000, q: 2, attack: 0.003, decay: 0.05, gain: 0.2 * p.volume }); thump(o, t, 80, 0.1 * p.volume, 0.08); },
  stepAsphalt: (o, t, p) => { burst(o, t, { kind: 'white', filter: 'bandpass', f0: 2800 * p.pitch, q: 0.8, attack: 0.002, decay: 0.04, gain: 0.35 * p.volume }); thump(o, t, 120, 0.22 * p.volume, 0.05); },
  stepMetal: (o, t, p) => { thump(o, t, 160 * p.pitch, 0.35 * p.volume, 0.07); tone(o, t, { f0: 420 * p.pitch * (0.9 + R() * 0.3), decay: 0.18, gain: 0.12 * p.volume, type: 'triangle' }); burst(o, t, { filter: 'bandpass', f0: 2600, q: 5, decay: 0.07, gain: 0.2 * p.volume }); },
  stepCabin: (o, t, p) => { thump(o, t, 100 * p.pitch, 0.3 * p.volume, 0.06); burst(o, t, { kind: 'pink', filter: 'lowpass', f0: 1000, decay: 0.05, gain: 0.2 * p.volume }); },
  landThud: (o, t, p) => { thump(o, t, 75, 0.9 * p.volume, 0.25); burst(o, t, { kind: 'brown', filter: 'lowpass', f0: 800, f1: 150, decay: 0.3, gain: 0.5 * p.volume }); },
  chuteWhump: (o, t, p) => { thump(o, t, 55, 1.0 * p.volume, 0.5); burst(o, t, { kind: 'pink', filter: 'bandpass', f0: 200, f1: 900, q: 0.6, attack: 0.08, decay: 0.5, gain: 0.7 * p.volume }); burst(o, t + 0.15, { kind: 'white', filter: 'bandpass', f0: 1200, q: 0.5, attack: 0.05, decay: 1.4, gain: 0.35 * p.volume }); },
  creak: (o, t, p) => { tone(o, t, { type: 'sawtooth', f0: (180 + R() * 220) * p.pitch, f1: (120 + R() * 200) * p.pitch, attack: 0.05, decay: 0.3 + R() * 0.35, gain: 0.07 * p.volume, lp: 700, pan: p.pan }); burst(o, t, { filter: 'bandpass', f0: 600 + R() * 700, q: 8, attack: 0.04, decay: 0.3, gain: 0.05 * p.volume }); },
  eject: (o, t, p) => { burst(o, t, { kind: 'white', filter: 'lowpass', f0: 6000, f1: 400, decay: 0.35, gain: 1.0 * p.volume }); thump(o, t, 70, 1.0 * p.volume, 0.3); burst(o, t + 0.12, { kind: 'pink', filter: 'bandpass', f0: 500, f1: 3000, q: 0.7, attack: 0.1, decay: 1.5, gain: 0.7 * p.volume }); },
  breath: (o, t, p) => { burst(o, t, { kind: 'pink', filter: 'bandpass', f0: 1000 * p.pitch, f1: 600, q: 1.2, attack: 0.06, decay: 0.4, gain: 0.22 * p.volume }); },
  hick: (o, t, p) => { burst(o, t, { kind: 'white', filter: 'bandpass', f0: 1600 * p.pitch, q: 2, attack: 0.004, decay: 0.07, gain: 0.3 * p.volume }); burst(o, t + 0.1, { kind: 'pink', filter: 'bandpass', f0: 800, f1: 500, q: 1, attack: 0.1, decay: 0.45, gain: 0.2 * p.volume }); },
  bump: (o, t, p) => { thump(o, t, 65 * p.pitch, 0.7 * p.volume, 0.2); burst(o, t, { kind: 'brown', filter: 'lowpass', f0: 300, decay: 0.3, gain: 0.5 * p.volume }); },
  sonicBoom: (o, t, p) => { for (let i = 0; i < 2; i++) { thump(o, t + i * 0.17, 45 - i * 6, 1.0 * p.volume, 0.35); burst(o, t + i * 0.17, { kind: 'white', filter: 'lowpass', f0: 4000, f1: 200, attack: 0.002, decay: 0.3, gain: 0.8 * p.volume }); } burst(o, t + 0.3, { kind: 'brown', filter: 'lowpass', f0: 250, f1: 60, decay: 2.5, gain: 0.5 * p.volume }); },
  thunder: (o, t, p) => {
    burst(o, t, { kind: 'white', filter: 'lowpass', f0: 2500, f1: 200, attack: 0.01, decay: 0.4, gain: 0.6 * p.volume }); // crack
    let at = t + 0.2;
    for (let i = 0; i < 9; i++) { const d = 0.8 + R() * 1.6; burst(o, at, { kind: 'brown', filter: 'lowpass', f0: 250 + R() * 250, f1: 70, attack: 0.1 + R() * 0.3, decay: d, gain: (0.9 - i * 0.07) * p.volume * (0.5 + R() * 0.5) }); at += 0.35 + R() * 0.9; }
  },
  // crash
  crunch: (o, t, p) => {
    for (let i = 0; i < 6; i++) { const at = t + i * 0.035 + R() * 0.03; burst(o, at, { kind: 'white', filter: 'bandpass', f0: 500 + R() * 4000, q: 8 + R() * 14, attack: 0.001, decay: 0.2 + R() * 0.3, gain: 0.35 * p.volume }); }
    burst(o, t, { kind: 'white', filter: 'highpass', f0: 1200, decay: 0.5, gain: 0.5 * p.volume });
    thump(o, t, 70, 1.0 * p.volume, 0.5);
  },
  explosion: (o, t, p) => {
    thump(o, t, 50, 1.0 * p.volume, 0.9);
    burst(o, t, { kind: 'white', filter: 'lowpass', f0: 6000, f1: 150, attack: 0.003, decay: 0.7, gain: 1.0 * p.volume });
    burst(o, t, { kind: 'brown', filter: 'lowpass', f0: 400, f1: 50, attack: 0.02, decay: 3.5, gain: 1.0 * p.volume });
    let at = t + 0.5; for (let i = 0; i < 7; i++) { burst(o, at, { kind: 'brown', filter: 'lowpass', f0: 200 + R() * 200, f1: 60, attack: 0.1, decay: 1.2 + R(), gain: (0.7 - i * 0.08) * p.volume * (0.5 + R() * 0.5) }); at += 0.4 + R() * 0.8; }
  },
  debris: (o, t, p) => { for (let i = 0; i < 28; i++) { const at = t + Math.pow(R(), 1.6) * 3.5; burst(o, at, { kind: 'white', filter: 'bandpass', f0: 800 + R() * 5000, q: 3 + R() * 10, attack: 0.001, decay: 0.03 + R() * 0.15, gain: (0.25 * (1 - (at - t) / 4)) * p.volume * (0.4 + R() * 0.6), pan: (R() - 0.5) * 1.2 }); } },
};

export function playShot(o: Out, name: string, opts: ShotOpts = {}): boolean {
  const fn = SHOTS[name];
  if (!fn) return false;
  const t = o.ctx.currentTime + 0.005 + (opts.delay ?? 0);
  fn(o, t, { ...opts, volume: opts.volume ?? 1, pitch: opts.pitch ?? 1 });
  return true;
}
