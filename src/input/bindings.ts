// Binding data model + default key map. DOM-free.

export type Modifier = 'shift' | 'ctrl' | 'alt';
/** Continuous keyboard/pad axes. Positive look.y = look up, positive zoom = zoom in. */
export type AxisName = 'pitch' | 'roll' | 'yaw' | 'look.x' | 'look.y' | 'zoom';
export type HoldControl = 'brake' | 'speedBrake';
/** Boolean ControlInput fields flipped by a toggle. */
export type BoolControl = 'gearDown' | 'parkingBrake' | 'engineOn' | 'navLights' | 'landingLights' | 'strobes' | 'autopilot';
export type ToggleControl = BoolControl | 'speedBrake';

/**
 * What a binding does.
 * - axis / throttle / trim / hold: continuous while the key (or pad button) is held.
 * - toggle / flaps / throttleSet / event / mouseYoke: discrete, fired once per press.
 */
export type Action =
  | { type: 'axis'; axis: AxisName; dir: 1 | -1 }
  | { type: 'throttle'; dir: 1 | -1 }
  | { type: 'trim'; dir: 1 | -1 }
  | { type: 'hold'; control: HoldControl }
  | { type: 'toggle'; control: ToggleControl }
  | { type: 'flaps'; dir: 'down' | 'up' }
  | { type: 'throttleSet'; value: number }
  | { type: 'event'; name: string }
  | { type: 'mouseYoke' };

export interface KeyBinding {
  action: Action;
  /** Modifiers that must be held. Ctrl/Alt held but not listed prevent a match; Shift is ignored unless listed. */
  mods?: Modifier[];
}

/** Keyboard.code -> candidate bindings (most specific modifier set wins). */
export type Bindings = Record<string, KeyBinding[]>;

const axis = (a: AxisName, dir: 1 | -1): Action => ({ type: 'axis', axis: a, dir });
const throttle = (dir: 1 | -1): Action => ({ type: 'throttle', dir });
const trim = (dir: 1 | -1): Action => ({ type: 'trim', dir });
const hold = (control: HoldControl): Action => ({ type: 'hold', control });
const toggle = (control: ToggleControl): Action => ({ type: 'toggle', control });
const event = (name: string): Action => ({ type: 'event', name });

export const DEFAULT_BINDINGS: Bindings = {
  // Pitch: stick forward = nose down (-1), back = nose up (+1)
  ArrowUp: [{ action: axis('pitch', -1) }, { action: axis('look.y', 1), mods: ['alt'] }],
  ArrowDown: [{ action: axis('pitch', 1) }, { action: axis('look.y', -1), mods: ['alt'] }],
  KeyW: [{ action: axis('pitch', -1) }],
  KeyS: [{ action: axis('pitch', 1) }],
  // Roll
  ArrowLeft: [{ action: axis('roll', -1) }, { action: axis('look.x', -1), mods: ['alt'] }],
  ArrowRight: [{ action: axis('roll', 1) }, { action: axis('look.x', 1), mods: ['alt'] }],
  KeyA: [{ action: axis('roll', -1) }],
  KeyD: [{ action: axis('roll', 1) }],
  // Yaw (rudder)
  KeyQ: [{ action: axis('yaw', -1) }],
  KeyE: [{ action: axis('yaw', 1) }],
  KeyZ: [{ action: axis('yaw', -1) }],
  KeyX: [{ action: axis('yaw', 1) }],
  // View zoom
  Period: [{ action: axis('zoom', 1) }],
  Comma: [{ action: axis('zoom', -1) }],
  // Throttle
  PageUp: [{ action: throttle(1) }],
  PageDown: [{ action: throttle(-1) }],
  Equal: [{ action: throttle(1) }],
  Minus: [{ action: throttle(-1) }],
  F1: [{ action: { type: 'throttleSet', value: 0 } }],
  F4: [{ action: { type: 'throttleSet', value: 1 } }],
  // Flaps: F = one notch down (extend), Shift+F or V = one notch up
  KeyF: [{ action: { type: 'flaps', dir: 'down' } }, { action: { type: 'flaps', dir: 'up' }, mods: ['shift'] }],
  KeyV: [{ action: { type: 'flaps', dir: 'up' } }],
  // Gear
  KeyG: [{ action: toggle('gearDown') }],
  // Brakes: hold B / Space; Ctrl+B toggles parking brake
  KeyB: [{ action: hold('brake') }, { action: toggle('parkingBrake'), mods: ['ctrl'] }],
  Space: [{ action: hold('brake') }],
  // Speed brake: hold Slash, K toggles
  Slash: [{ action: hold('speedBrake') }],
  KeyK: [{ action: toggle('speedBrake') }],
  // Pitch trim: Home/Numpad7 = nose up, End/Numpad1 = nose down
  Home: [{ action: trim(1) }],
  End: [{ action: trim(-1) }],
  Numpad7: [{ action: trim(1) }],
  Numpad1: [{ action: trim(-1) }],
  // Systems
  KeyI: [{ action: toggle('engineOn') }],
  KeyL: [{ action: toggle('landingLights') }],
  KeyN: [{ action: toggle('navLights') }],
  KeyO: [{ action: toggle('strobes') }],
  KeyH: [{ action: toggle('autopilot') }],
  // Mouse yoke (pointer lock)
  KeyJ: [{ action: { type: 'mouseYoke' } }],
  // Discrete actions
  KeyC: [{ action: event('camera.next') }],
  Digit1: [{ action: event('camera.cockpit') }],
  Digit2: [{ action: event('camera.chase') }],
  Digit3: [{ action: event('camera.flyby') }],
  Digit4: [{ action: event('camera.free') }],
  KeyP: [{ action: event('pause') }],
  Escape: [{ action: event('menu') }],
  KeyM: [{ action: event('map') }],
  KeyU: [{ action: event('hud.toggle') }],
  Backspace: [{ action: event('reset'), mods: ['shift'] }],
  BracketRight: [{ action: event('time.faster') }],
  BracketLeft: [{ action: event('time.slower') }],
  Tab: [{ action: event('aircraft.next') }],
  // Character: exit / enter aircraft, deploy parachute, climb, sit (context-dependent interact key)
  Enter: [{ action: event('character.interact') }],
  NumpadEnter: [{ action: event('character.interact') }],
};

/**
 * Input context: 'aircraft' = flying (stick/throttle/toggles write the player's ControlInput);
 * 'character' = on foot / skydiving (the same keys/axes drive the character, aircraft controls untouched).
 */
export type InputContext = 'aircraft' | 'character';

export function isContinuous(a: Action): boolean {
  return a.type === 'axis' || a.type === 'throttle' || a.type === 'trim' || a.type === 'hold';
}
