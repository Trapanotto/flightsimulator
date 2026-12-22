import { add, basis, damp, orient } from '../engine/math.js'

// A small walking area in aircraft-local metres. Keep the camera outside
// the fuselage, propeller, wings and horizontal stabiliser.
export function accessible(x, z) {
  if (Math.hypot(x, z) > 24) return false
  const side = Math.abs(x)
  if (side < 1.18 && z > -5.65 && z < 5.5) return false
  if (side < 1.94 && z > -5.3 && z < -4.12) return false
  if (side < 5.94 && z > -1.96 && z < 1.72) return false
  if (side < 2.74 && z > 2.96 && z < 5.16) return false
  return true
}

// The high wing clears a walker. Its braces, the wheels and the sweep of
// the pilot door must remain clear even when the door is shut.
export function skyhawkWalk(x, z) {
  if (Math.hypot(x, z) > 24) return false
  const side = Math.abs(x)
  if (side < 0.92 && z > -4.25 && z < 4.44) return false
  if (side < 1.44 && z > -4.29 && z < -3.33) return false
  if (side < 2.45 && z > 2.32 && z < 4.25) return false
  if (side < 3.04 && Math.abs(z + 0.632 + side * 0.102) < 0.305) return false
  if (Math.hypot(side - 1.136, z - 0.325) < 0.55) return false
  if (x < 0 && side < 1.887 && z > -2.354 && z < -1.006) return false
  return true
}

export class Walk {
  constructor(spec) {
    this.kind = 'walk'
    this.skyhawk = spec?.id === 'sport'
    this.scale = spec ? Math.max(1, spec.length / 10.2, spec.span / 10.9) : 1
    this.x = -8.25 * this.scale
    this.z = -6.85 * this.scale
    this.startYaw = Math.atan2(-this.x, this.z)
    this.height = 1.66
    this.phase = 0
  }
  /**
   * @param {Set<string> | Map<string, any>} keys
   * @param {number} yaw
   * @param {number} dt
   * @param {(dx: number, dz: number) => boolean} [clear]
   */
  move(keys, yaw, dt, clear = () => true) {
    const axis = (a, b) => Number(keys.has(a)) - Number(keys.has(b))
    const forward = axis('KeyW', 'KeyS'),
      right = axis('KeyD', 'KeyA')
    const fast = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const speed = (dt * (fast ? 3.6 : 1.78)) / Math.max(1, Math.hypot(forward, right))
    const nextX = this.x + speed * (forward * Math.sin(yaw) + right * Math.cos(yaw))
    const nextZ = this.z + speed * (-forward * Math.cos(yaw) + right * Math.sin(yaw))
    const free = (x, z) =>
      this.skyhawk ? skyhawkWalk(x, z) : accessible(x / this.scale, z / this.scale)
    const x = free(nextX, this.z) && clear(nextX - this.x, 0) ? nextX : this.x
    const z = free(x, nextZ) && clear(x - this.x, nextZ - this.z) ? nextZ : this.z
    const distance = Math.hypot(x - this.x, z - this.z)
    this.phase += distance * 4.5
    this.height = damp(this.height, 1.66 + (distance ? 0.021 * Math.sin(this.phase) : 0), 14, dt)
    this.x = x
    this.z = z
  }
  camera(f, world, yaw, tilt, zoom, aspect) {
    const pos = add(f.pos, orient(basis(f.heading), [this.x, 0, this.z]))
    pos[1] = (world.visibleSurface?.(pos)?.h ?? world.elevation(pos)?.h ?? f.ground) + this.height
    return { ...basis(f.heading + yaw, tilt), pos, aspect, tan: 0.54 * zoom }
  }
}
