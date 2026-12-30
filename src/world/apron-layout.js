// Local game layouts in metres, traced against the sim's Swissimage backdrop.
// The lane bends and service bays are hand designed, not survey coordinates.
/** @type {Record<string, { id: number, lane: number, half: number, exits: number[], dock: number, width: number, spacing: number, depth: number, tag: string, radius: number }>} */
export const layouts = {
  LSZH: {
    id: 1,
    lane: -204,
    half: 13,
    exits: [24, 701, 1390, 1760],
    dock: 1758,
    width: 264,
    spacing: 40,
    depth: 82,
    tag: 'E',
    radius: 33,
  },
  LSZS: {
    id: 2,
    lane: 94,
    half: 7,
    exits: [48, 342, 941, 1748],
    dock: 342,
    width: 63,
    spacing: 33,
    depth: 54,
    tag: 'S',
    radius: 18,
  },
}

/** @param {string} code */
export function apronFor(code) {
  return layouts[code] ?? null
}

/** @param {string} code */
export function apronStart(code) {
  const v = apronFor(code)
  return v
    ? { along: v.dock + 0.72 * v.spacing, side: -v.width - v.depth * 0.53, turn: Math.PI * 0.5 }
    : null
}

/**
 * @param {{ x: number, z: number, dx: number, dz: number }} s
 * @param {number} a
 * @param {number} b
 * @returns {[number, number]}
 */
export function localPosition(s, a, b) {
  return [s.x + s.dx * a - s.dz * b, s.z + s.dz * a + s.dx * b]
}

/**
 * @param {{ code: string }} s
 * @param {number} a
 * @param {number} side
 */
export function crossings(s, a, side) {
  const v = apronFor(s.code)
  if (!v) return false
  if (Math.sign(side) === Math.sign(v.lane))
    return v.exits.some((e) => Math.abs(e - a) < v.half + v.radius)
  return Math.abs(v.dock - a) < v.half + v.radius
}
