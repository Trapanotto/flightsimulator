// Cockpit sounds: switch clicks, warning horns/tones, caution chimes, avionics hum.
import type { AudioFrame, Controller } from './types';
import type { Mixer } from './mixer';
import { Parts } from './synth/voice';
import { playShot } from './synth/shots';
import { EdgeDetector, SwitchTracker } from './events';
import { gearWarning, interiorExteriorMix, lowFuel, overspeedWarning, stallHornFreq, stallWarning, type WarnInput } from './mapping';

export class CockpitController implements Controller {
  private p: Parts;
  private horn; private hornLP; private hornG; private hornGate; private hornGateG;
  private synth; private synthG; private synthGate; private synthGateG;
  private gearT; private gearG; private gearGate; private gearGateG;
  private clack; private clackG; private clackGate; private clackGateG;
  private hum1; private humG;
  private shotG: GainNode; private out;
  private sw = new SwitchTracker(); private apEdge = new EdgeDetector(); private fuelEdge = new EdgeDetector(); private osEdge = new EdgeDetector(); private engEdge = new EdgeDetector();
  private dingT = 40; private stallOn = false; private lastId = '';

  constructor(private m: Mixer) {
    const p = (this.p = new Parts(m.ctx)), bus = m.bus('cockpit');
    this.shotG = p.gain(1); this.shotG.connect(bus); this.out = { ctx: m.ctx, dest: this.shotG as AudioNode };
    // C172 reed horn: raspy saw with a faint amplitude flutter
    this.horn = p.osc('sawtooth', 420); this.hornLP = p.filt('bandpass', 900, 0.8); this.hornG = p.gain(0);
    this.hornGate = p.osc('square', 38); this.hornGateG = p.gain(0); this.hornGate.connect(this.hornGateG); this.hornGateG.connect(this.hornG.gain);
    p.chain(this.horn, this.hornLP, this.hornG, bus);
    // synthetic stall tone: 3 Hz pulsed sine pair
    this.synth = p.osc('sine', 880); this.synthG = p.gain(0); this.synthGate = p.osc('square', 3); this.synthGateG = p.gain(0);
    this.synthGate.connect(this.synthGateG); this.synthGateG.connect(this.synthG.gain); p.chain(this.synth, this.synthG, bus);
    // gear warning: 1.6 Hz pulsed
    this.gearT = p.osc('triangle', 1250); this.gearG = p.gain(0); this.gearGate = p.osc('square', 1.6); this.gearGateG = p.gain(0);
    this.gearGate.connect(this.gearGateG); this.gearGateG.connect(this.gearG.gain); p.chain(this.gearT, this.gearG, bus);
    // overspeed clacker: ~9 Hz gated square
    this.clack = p.osc('square', 230); const cl = p.filt('lowpass', 1200, 0.7); this.clackG = p.gain(0); this.clackGate = p.osc('square', 9); this.clackGateG = p.gain(0);
    this.clackGate.connect(this.clackGateG); this.clackGateG.connect(this.clackG.gain); p.chain(this.clack, cl, this.clackG, bus);
    // avionics fan hum
    this.hum1 = p.osc('sine', 397); const hn = p.noise('pink'); const hb = p.filt('bandpass', 2400, 1.5); this.humG = p.gain(0);
    this.hum1.connect(this.humG); p.chain(hn, hb, this.humG, bus);
  }

  update(f: AudioFrame) {
    const s = f.s, p = this.p;
    const off = () => { for (const g of [this.hornG, this.synthG, this.gearG, this.clackG, this.humG]) p.set(g.gain, 0, 0.05); for (const g of [this.hornGateG, this.synthGateG, this.gearGateG, this.clackGateG]) p.set(g.gain, 0, 0.05); };
    if (!s || f.charMode !== 'aircraft') { off(); return; }
    const mix = interiorExteriorMix(f.interior), inside = mix.int * (f.silenced ? 0 : 1);
    const w: WarnInput = {
      id: s.id, onGround: s.onGround, stalled: s.stalled, buffet: s.buffet, gear: s.gear, flaps: s.flaps, throttle: s.throttle, agl: s.agl,
      verticalSpeed: s.verticalSpeed, overspeed: s.overspeed, engineRunning: s.engineRunning, occupied: s.occupied,
    };
    if (s.id !== this.lastId) { this.lastId = s.id; this.stallOn = false; }
    this.stallOn = stallWarning(w, this.stallOn);
    const c172 = s.id === 'c172' || s.id === 'c172f', a320 = s.id === 'a320';
    const os = overspeedWarning(w);
    const synthOn = (this.stallOn && !c172) || (a320 && os);
    // C172 reed horn
    p.set(this.hornG.gain, this.stallOn && c172 ? 0.14 * inside : 0, 0.03); p.set(this.hornGateG.gain, this.stallOn && c172 ? 0.04 * inside : 0, 0.03);
    p.set(this.horn.frequency, stallHornFreq(s.buffet), 0.1);
    p.set(this.synthG.gain, synthOn ? 0.07 * inside : 0, 0.02); p.set(this.synthGateG.gain, synthOn ? 0.07 * inside : 0, 0.02);
    p.set(this.synth.frequency, s.id === 'fa18' ? 1040 : a320 ? 1175 : 820, 0.1);
    const gw = gearWarning(w) && !this.stallOn;
    p.set(this.gearG.gain, gw ? 0.07 * inside : 0, 0.02); p.set(this.gearGateG.gain, gw ? 0.07 * inside : 0, 0.02);
    const clk = os && !a320;
    p.set(this.clackG.gain, clk ? 0.06 * inside : 0, 0.02); p.set(this.clackGateG.gain, clk ? 0.06 * inside : 0, 0.02);
    p.set(this.humG.gain, 0.012 * inside * (s.occupied ? 1 : 0), 0.4);
    p.set(this.shotG.gain, inside, 0.05);

    // switches / chimes (interior one-shots; external listeners cannot hear them)
    if (inside > 0.2 && !f.paused) {
      for (const e of this.sw.update(s.controls)) {
        switch (e) {
          case 'gear': playShot(this.out, 'lever', { volume: 0.9 }); if (a320) playShot(this.out, 'ding', { volume: 0.6, delay: 0.4 }); break;
          case 'flaps': playShot(this.out, 'detent', { volume: 0.9 }); if (a320) playShot(this.out, 'ding', { volume: 0.5, delay: 0.5 }); break;
          case 'speedBrake': case 'parkingBrake': playShot(this.out, 'lever', { volume: 0.6, pitch: 0.9 }); break;
          case 'autopilot': break;
          case 'engine': playShot(this.out, 'switch', { volume: 0.8, pitch: 0.8 }); break;
          default: playShot(this.out, 'switch', { volume: 0.7, pitch: 0.9 + Math.random() * 0.2 });
        }
      }
      if (this.apEdge.update(s.controls.autopilot) === -1 && s.occupied) playShot(this.out, a320 ? 'cavalry' : 'apDisconnect', { volume: 1 });
      const caution = s.id === 'fa18';
      if (a320 && f.cabin > 0.5 && !s.onGround) { this.dingT -= f.dt; if (this.dingT <= 0) { this.dingT = 70 + Math.random() * 60; playShot(this.out, 'ding', { volume: 0.5 }); } }
      const trig = (this.fuelEdge.update(lowFuel(s.fuel, s.fuelCapacity)) === 1) || (this.osEdge.update(os) === 1) || (this.engEdge.update(s.engineRunning || !s.controls.engineOn) === -1 && !s.onGround);
      if (trig && caution) playShot(this.out, 'masterCaution', { volume: 0.8 });
    } else { this.sw.update(s.controls); this.apEdge.update(s.controls.autopilot); this.fuelEdge.update(lowFuel(s.fuel, s.fuelCapacity)); this.osEdge.update(os); this.engEdge.update(s.engineRunning || !s.controls.engineOn); }
  }
  dispose() { this.p.dispose(); }
}
