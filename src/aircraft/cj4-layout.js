// Millimetres on the panel, origin at its upper left. All pick volumes,
// moving parts and backlit labels use these coordinates.
export const width = 1480,
  height = 446
export const screens = [43, 525, 1007],
  screenY = 81,
  screenW = 430,
  screenH = 252
export const seat = [-0.367, 1.13, -5.41]
export const at = (x, y, z = 0) => [(x - 373) * 0.001, -0.152 - y * 0.001, -0.909 + z * 0.001]
export const columns = [292, 1188]
/** @type {any[]} */
export const rockers = [
  [64, 'master', 'BAT'],
  [121, 'avionics', 'AVIO'],
  [181, 'cj4-l-gen', 'L GEN'],
  [239, 'cj4-r-gen', 'R GEN'],
  [327, 'cj4-l-fuel', 'L FUEL'],
  [480, 'cj4-r-fuel', 'R FUEL'],
  [558, 'nav', 'NAV'],
  [612, 'landing', 'LDG'],
  [666, 'panel', 'INST'],
]
/** @type {any[]} */
export const starters = [
  [382, 'cj4-l-start'],
  [426, 'cj4-r-start'],
]
/** @type {any[]} */
export const buttons = [
  [555, 33, 'cj4-sync', 'SYNC', 54],
  [625, 33, 'cj4-timer', 'TMR', 54],
  [695, 33, 'cj4-dim', 'DIM', 54],
  [770, 33, 'cj4-fd', 'FD', 40],
  [818, 33, 'cj4-ap', 'AP', 40],
  [870, 33, 'cj4-track', 'HDG', 46],
  [929, 33, 'cj4-hold', 'ALT', 46],
  [993, 33, 'cj4-arm', 'ARM', 46],
  [1004, 397, 'cj4-nav', 'MAP', 59],
  [1077, 397, 'cj4-bus', 'ELEC', 59],
  [1150, 397, 'cj4-check', 'LIST', 59],
  [1325, 399, 'cj4-com-swap', 'XFR', 46],
]
/** @type {any[]} */
export const knobs = [
  [184, 35, 'baro', 'BARO'],
  [313, 35, 'hdg', 'HDG'],
  [453, 35, 'alt', 'ALT'],
  [1052, 33, 'rate', 'VS'],
  [1211, 398, 'range', 'RANGE'],
  [1403, 398, 'com', 'COM 1'],
]
export const leverPivot = [0.367, -0.836, -0.456]
export const leverAngle = (t) => -0.51 + t * 1.27
export function leverPoint(t) {
  const a = leverAngle(t)
  return [leverPivot[0], leverPivot[1] + 0.213 * Math.cos(a), leverPivot[2] - 0.213 * Math.sin(a)]
}
export const flapY = (s) => 377 + 16 * s.flapPosition
export const gearY = (f) => (f.gear ? 419 : 381)
export const parkingZ = (s) => (s.parking ? 52 : 24)
export function isOn(s, id) {
  if (!id.startsWith('cj4-')) return s[id]
  const [, side, cmd] = id.split('-')
  const e = s.cj4.engines[side === 'l' ? 0 : 1]
  return cmd === 'gen' ? e.generator : cmd === 'fuel' ? e.fuel : e.state !== 'off'
}
export function targets(s, t, gear = true) {
  /** @type {any[]} */
  const list = [
    ...rockers.map(([x, id]) => [x, 401, 16, id, 25, 36]),
    ...starters.map(([x, id]) => [x, 402, 12, id, 22, 30]),
    ...buttons.map(([x, y, id, , w]) => [x, y, 13, id, w / 2 + 3, 21]),
    [737, 401, parkingZ(s), 'parking', 34, 34],
    [822, flapY(s), 35, 'flaps', 34, 35],
    [914, gear ? 419 : 381, 43, 'gear', 28, 39],
  ]
  for (const [x, y, kind] of knobs) {
    if (kind === 'range') list.push([x, y, 27, 'range', 25, 24])
    else
      for (const sign of [-1, 1])
        list.push([x + 12 * sign, y, 27, 'cj4-' + kind + (sign > 0 ? '-plus' : '-minus'), 12, 23])
  }
  return [
    ...list.map(([x, y, z, id, w, h]) => [at(x, y, z), id, w * 0.001, h * 0.001]),
    [leverPoint(t), 'powerLever', 0.082, 0.038],
  ]
}
export function pickCJ4(head, ray, s, t, gear) {
  let near = Infinity,
    hit = null
  for (const [[x, y, z], id, w, h] of targets(s, t, gear)) {
    const a = (z - head[2]) / ray[2]
    if (
      a > 0 &&
      a < near &&
      Math.abs(head[0] + ray[0] * a - x) <= w &&
      Math.abs(head[1] + ray[1] * a - y) < h
    ) {
      near = a
      hit = id
    }
  }
  return hit
}
