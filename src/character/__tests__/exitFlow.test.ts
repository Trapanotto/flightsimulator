import { describe, expect, it } from 'vitest';
import { CLIMB_TIME, CLOSE_TIME, ExitFlow, OPEN_TIME, type FlowEvent } from '../exitFlow';

function run(f: ExitFlow, seconds: number): FlowEvent[] {
  const ev: FlowEvent[] = [];
  for (let t = 0; t < seconds; t += 1 / 60) { const e = f.update(1 / 60); if (e) ev.push(e); }
  return ev;
}

describe('exit / entry state machine', () => {
  it('ground exit: canopy opens over 1.5 s, climb out, then outside', () => {
    const f = new ExitFlow();
    expect(f.pilotInControl).toBe(true);
    expect(f.requestExit({ airborne: false, groundSpeed: 0.5, ejectionSeat: true })).toEqual({ ok: true, kind: 'ground' });
    expect(f.phase).toBe('opening');
    expect(f.pilotInControl).toBe(false);
    run(f, OPEN_TIME * 0.5);
    expect(f.channel).toBeGreaterThan(0.4);
    expect(f.channel).toBeLessThan(0.6);
    const ev = run(f, OPEN_TIME * 0.5 + CLIMB_TIME + 0.1);
    expect(ev).toEqual(['climbOutStart', 'outside']);
    expect(f.phase).toBe('outside');
    expect(f.channel).toBe(1);
    expect(f.characterOut).toBe(true);
  });
  it('refuses a ground exit while rolling faster than 2 m/s', () => {
    const f = new ExitFlow();
    const r = f.requestExit({ airborne: false, groundSpeed: 8, ejectionSeat: false });
    expect(r.ok).toBe(false);
    expect(f.phase).toBe('seated');
  });
  it('in flight: ejection seat jettisons the canopy quickly and launches', () => {
    const f = new ExitFlow();
    expect(f.requestExit({ airborne: true, groundSpeed: 120, ejectionSeat: true }).kind).toBe('eject');
    const ev = run(f, 0.4);
    expect(ev).toEqual(['launch']);
    expect(f.channel).toBe(1);
    expect(f.phase).toBe('outside');
  });
  it('in flight: door aircraft – door opens, then the jumper leaves', () => {
    const f = new ExitFlow();
    expect(f.requestExit({ airborne: true, groundSpeed: 50, ejectionSeat: false }).kind).toBe('door');
    expect(run(f, 0.7)).toEqual(['jump']);
  });
  it('re-entry: climb in, seated, canopy closes', () => {
    const f = new ExitFlow();
    f.reset('outside');
    expect(f.requestEnter()).toBe(true);
    expect(f.requestEnter()).toBe(false);
    const ev = run(f, CLIMB_TIME + CLOSE_TIME + 0.2);
    expect(ev).toEqual(['seated', 'closed']);
    expect(f.phase).toBe('seated');
    expect(f.channel).toBe(0);
    // cannot enter while seated, cannot exit while busy
    expect(f.requestEnter()).toBe(false);
    f.requestExit({ airborne: false, groundSpeed: 0, ejectionSeat: false });
    expect(f.requestExit({ airborne: false, groundSpeed: 0, ejectionSeat: false }).ok).toBe(false);
  });
});
