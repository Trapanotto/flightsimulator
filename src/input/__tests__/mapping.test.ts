import { describe, expect, it } from 'vitest';
import { DEFAULT_PAD_OPTIONS, PadMapper, type PadLike } from '../mapping';

const btn = (pressed = false, value = pressed ? 1 : 0) => ({ pressed, value });
function std(axes: number[] = [0, 0, 0, 0], buttons: Array<{ pressed: boolean; value: number }> = []): PadLike {
  const b = Array.from({ length: 16 }, (_, i) => buttons[i] ?? btn());
  return { id: 'xbox', mapping: 'standard', axes, buttons: b };
}
function generic(axes: number[], buttons: boolean[] = []): PadLike {
  return { id: 'stick', mapping: '', axes, buttons: buttons.map((p) => btn(p)) };
}

describe('standard gamepad mapping', () => {
  it('left stick back = nose up, right = roll right', () => {
    const m = new PadMapper();
    const f = m.read(std([1, 1]), DEFAULT_PAD_OPTIONS)!;
    expect(f.roll).toBe(1);
    expect(f.pitch).toBe(1);
  });
  it('returns null inside the deadzone so the keyboard value is used', () => {
    const m = new PadMapper();
    const f = m.read(std([0.02, -0.03]), DEFAULT_PAD_OPTIONS)!;
    expect(f.roll).toBeNull();
    expect(f.pitch).toBeNull();
  });
  it('triggers give rudder RT minus LT', () => {
    const m = new PadMapper();
    const f = m.read(std([], [btn(false, 0), btn(false, 0), btn(false, 0), btn(false, 0), btn(false, 0), btn(false, 0), btn(false, 0.5), btn(false, 1)]), DEFAULT_PAD_OPTIONS)!;
    expect(f.yaw).toBeCloseTo(DEFAULT_PAD_OPTIONS.expo === 0.3 ? 0.3584273234254452 : 0, 9);
  });
  it('right stick is look (up = +)', () => {
    const m = new PadMapper();
    const f = m.read(std([0, 0, 1, -1]), DEFAULT_PAD_OPTIONS)!;
    expect(f.lookX).toBe(1);
    expect(f.lookY).toBe(1);
  });
  it('A is a held brake, B an edge toggling gear, edges fire once', () => {
    const m = new PadMapper();
    const press = (b: Array<{ pressed: boolean; value: number }>) => m.read(std([], b), DEFAULT_PAD_OPTIONS)!;
    let f = press([btn(true), btn(true)]);
    expect(f.held).toEqual([{ type: 'hold', control: 'brake' }]);
    expect(f.edges).toEqual([{ type: 'toggle', control: 'gearDown' }]);
    f = press([btn(true), btn(true)]);
    expect(f.edges).toEqual([]);
    expect(f.held.length).toBe(1);
    f = press([]);
    expect(f.held).toEqual([]);
  });
  it('d-pad up/down are held trim, d-pad left is camera.next', () => {
    const m = new PadMapper();
    const bs: Array<{ pressed: boolean; value: number }> = [];
    bs[12] = btn(true);
    bs[14] = btn(true);
    const f = m.read(std([], bs), DEFAULT_PAD_OPTIONS)!;
    expect(f.held).toEqual([{ type: 'trim', dir: 1 }]);
    expect(f.edges).toEqual([{ type: 'event', name: 'camera.next' }]);
  });
  it('returns null when no pad', () => {
    expect(new PadMapper().read(null, DEFAULT_PAD_OPTIONS)).toBeNull();
  });
});

describe('generic joystick / HOTAS mapping', () => {
  it('axis 0 roll, axis 1 pitch (pull back = +), twist on axis 2 when 4 axes', () => {
    const m = new PadMapper();
    const f = m.read(generic([0.5, 0.5, 0.8, 0]), DEFAULT_PAD_OPTIONS)!;
    expect(f.roll).toBeGreaterThan(0);
    expect(f.pitch).toBeGreaterThan(0);
    expect(f.yaw).toBeGreaterThan(0);
  });
  it('throttle lever is only absolute after it has moved', () => {
    const m = new PadMapper();
    // Lever at rest at +1 (idle): no throttle override yet
    let f = m.read(generic([0, 0, 0, 1]), DEFAULT_PAD_OPTIONS)!;
    expect(f.throttle).toBeNull();
    f = m.read(generic([0, 0, 0, 1]), DEFAULT_PAD_OPTIONS)!;
    expect(f.throttle).toBeNull();
    // Move to -1 (full): latches and maps to 1
    f = m.read(generic([0, 0, 0, -1]), DEFAULT_PAD_OPTIONS)!;
    expect(f.throttle).toBe(1);
  });
  it('a joystick that never moves never overrides the throttle', () => {
    const m = new PadMapper();
    for (let i = 0; i < 5; i++) expect(m.read(generic([0, 0, 0, 0.2]), DEFAULT_PAD_OPTIONS)!.throttle).toBeNull();
  });
  it('button 0 brake hold, 1 gear, 2/3 flaps', () => {
    const m = new PadMapper();
    const f = m.read(generic([0, 0, 0, 0], [true, true, true, true]), DEFAULT_PAD_OPTIONS)!;
    expect(f.held).toEqual([{ type: 'hold', control: 'brake' }]);
    expect(f.edges).toEqual([
      { type: 'toggle', control: 'gearDown' },
      { type: 'flaps', dir: 'down' },
      { type: 'flaps', dir: 'up' },
    ]);
  });
  it('hat on axis 9 drives look', () => {
    const m = new PadMapper();
    const axes = [0, 0, 0, 0, 0, 0, 0, 0, 0, -1];
    const f = m.read(generic(axes), DEFAULT_PAD_OPTIONS)!;
    expect(f.lookX).toBe(0);
    expect(f.lookY).toBe(1);
  });
  it('resets the throttle latch when the device changes', () => {
    const m = new PadMapper();
    m.read(generic([0, 0, 0, 0]), DEFAULT_PAD_OPTIONS);
    m.read(generic([0, 0, 0, -1]), DEFAULT_PAD_OPTIONS);
    const other: PadLike = { id: 'other', mapping: '', axes: [0, 0, 0, 1], buttons: [] };
    expect(m.read(other, DEFAULT_PAD_OPTIONS)!.throttle).toBeNull();
  });
});
