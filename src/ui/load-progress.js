// Shaders take longer than the terrain on most devices.
export const loadFraction = (graphics, coverage) => 0.62 * graphics + 0.38 * coverage
// Follow the real value smoothly. During one long step the bar creeps on by
// a few percent, but never reaches 100 before everything is ready.
export function easeProgress(shown, target, seconds) {
  if (target >= 100) return 100
  if (target > shown) return shown + (target - shown) * (1 - Math.exp(-6 * seconds))
  const room = Math.min(99, target + 6) - shown
  return room > 0 ? shown + room * (1 - Math.exp(-0.18 * seconds)) : shown
}
