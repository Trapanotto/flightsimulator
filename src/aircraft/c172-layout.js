// Panel coordinates in millimetres, positive down and towards the pilot.
// The dials, control travel and ray tests share these same datums.
export const width = 1100,
  height = 420,
  atlasHeight = 475
export const at = (x, y, z = 0) => [(x - 281) * 0.001, -0.158 - y * 0.001, -0.735 + z * 0.001]
/** @type {any[]} */
export const dials = [
  [165, 78, 49, 'speed'],
  [281, 78, 49, 'horizon'],
  [397, 78, 49, 'altimeter'],
  [509, 78, 47, 'vor'],
  [165, 191, 49, 'turn'],
  [281, 191, 49, 'direction'],
  [397, 191, 49, 'vertical'],
  [509, 191, 47, 'bearing'],
  [61, 53, 33, 'fuel'],
  [61, 135, 33, 'oil'],
  [61, 217, 33, 'amps'],
  [826, 77, 53, 'rpm'],
  [943, 77, 43, 'clock'],
  [1035, 77, 37, 'vacuum'],
]
/** @type {any[]} */
export const rockers = [
  [191, 'c172-alt', 'ALT'],
  [217, 'master', 'BAT'],
  [253, 'avionics', 'AVIONICS'],
  [312, 'nav', 'NAV'],
  [350, 'landing', 'LDG'],
  [388, 'c172-pitot', 'PITOT'],
  [426, 'panel', 'INST'],
]
/** @type {any[]} */
export const pairs = [
  [358, 118, 'baro-minus'],
  [436, 118, 'baro-plus'],
  [242, 231, 'hdg-minus'],
  [320, 231, 'hdg-plus'],
  [472, 118, 'obs-minus'],
  [546, 118, 'obs-plus'],
]
/** @type {any[]} */
export const radios = [
  [90, 'com'],
  [151, 'nav'],
]
// Shared by the panel engraving, physical buttons and ray intersections.
/** @type {any[]} */
export const pilotKeys = [
  ['ap', 'AP'],
  ['track', 'HDG'],
  ['sync', 'SYNC'],
  ['hold', 'ALT'],
  ['vertical', 'VS'],
  ['arm', 'ARM'],
].map(([id, legend], index) => [605 + 22 * index, 41, 'c172-' + id, legend])
export const encoderKeys = [
  [583, 33, 'c172-level-minus'],
  [738, 33, 'c172-level-plus'],
  [586, 202, 'c172-rate-minus'],
  [741, 202, 'c172-rate-plus'],
]
/** @type {any[]} */
export const xpdrKeys = Array.from({ length: 8 }, (_, n) => [
  603 + n * 16,
  269,
  'c172-code-' + n,
  '' + n,
])
/** @type {any[]} */
export const feedKeys = [
  [872, 262, 'c172-feed-left', 'LEFT', -1],
  [930, 262, 'c172-feed-both', 'BOTH', 0],
  [988, 262, 'c172-feed-right', 'RIGHT', 1],
]
export const travel = {
  parking: (s) => (s.parking ? 64 : 31),
  powerLever: (_, throttle) => 88 - throttle * 47,
  fuel: (s) => (s.fuel ? 44 : 86),
  flaps: (s) => 288 + 20 * s.flapPosition,
}
export const pulls = [
  [48, 317, 'parking'],
  [529, 315, 'powerLever'],
  [604, 315, 'fuel'],
]
export function targets(s, throttle) {
  return [
    ...pulls.map(([x, y, id]) => [x, y, travel[id](s, throttle), id, 28, 27]),
    [119, 317, 30, 'engine', 37, 36],
    [701, travel.flaps(s), 32, 'flaps', 30, 19],
    ...rockers.map(([x, id]) => [x, 313, 12, id, id === 'master' || id === 'c172-alt' ? 13 : 18, 31]),
    ...pairs.map(([x, y, id]) => [x, y, 21, 'c172-' + id, 15, 14]),
    ...radios.flatMap(([y, id]) => [
      [590, y, 25, 'c172-' + id + '-minus', 17, 22],
      [731, y, 25, 'c172-' + id + '-plus', 17, 22],
      [660, y, 12, 'c172-' + id + '-swap', 52, 20],
    ]),
    ...pilotKeys.map(([x, y, id]) => [x, y, 4, id, 10.9, 11]),
    ...encoderKeys.map(([x, y, id]) => [x, y, 14, id, 13, 19]),
    ...xpdrKeys.map(([x, y, id]) => [x, y, 4, id, 7.95, 7]),
    ...feedKeys.map(([x, y, id]) => [x, y, 5, id, 28, 12]),
    [659, 247, 4, 'c172-xpdr', 81, 14],
    [797, 196, 17, 'c172-timer', 20, 23],
    [160, 14, 1, 'c172-test', 35, 9],
    [476, 293, 22, 'c172-trim-plus', 17, 20],
    [476, 335, 22, 'c172-trim-minus', 17, 20],
  ]
}
export function pick172(head, ray, s, throttle) {
  let distance = Infinity,
    hit = null
  for (const [x, y, z, id, w, h] of targets(s, throttle)) {
    const center = at(x, y, z)
    const k = (center[2] - head[2]) / ray[2]
    if (
      k > 0 &&
      k < distance &&
      Math.abs(head[0] + k * ray[0] - center[0]) < w * 0.001 &&
      Math.abs(head[1] + k * ray[1] - center[1]) < h * 0.001
    ) {
      distance = k
      hit = id
    }
  }
  return hit
}
