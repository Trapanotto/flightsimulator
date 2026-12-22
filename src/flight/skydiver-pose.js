import { add, basis, clamp, cross, mix, mul, norm, orient, PI } from '../engine/math.js'

// All rig coordinates are metres in the banked harness frame. Limbs use +Y
// from proximal to distal joint, with +Z on the outside of the fabric.
const frame = (pos, rotation) => ({ pos, ...rotation })
const local = (bone, point) => add(bone.pos, orient(bone, point))
const mix3 = (a, b, k) => add(mul(a, 1 - k), mul(b, k))
function segment(pos, axis, back) {
  const u = norm(axis),
    r = norm(cross(u, back))
  return { pos, r, u, f: cross(u, r) }
}
// Angles rather than interpolated endpoints keep the knee pointing
// forward when the thigh swings from prone to seated.
function legBone(pos, angle, spread) {
  const y = Math.sin(angle),
    z = Math.cos(angle)
  return segment(pos, [spread, y, z], [0, z, -y])
}
function ease(x) {
  const k = clamp(x)
  return k * k * (3 - 2 * k)
}
export function jumpPose({ time, inflation, bank }) {
  const k = ease((inflation - 0.035) / 0.88)
  const stretch = ease(time / 1.18)
  const free = 1 - k
  const turn = clamp(bank / 0.49, -1, 1)
  const sway = Math.sin(time * 2.7)
  const flutter = Math.sin(time * 4.15 + 0.71)
  const arch = mix(-0.89, -1.17, stretch) + 0.039 * sway
  const pitch = mix(arch, 0.095 + 0.035 * sway, k) + 0.12 * Math.sin(k * Math.PI)
  const torso = frame(
    [0, -0.112 + 0.018 * free * flutter, 0.053 * free],
    basis(0, pitch, -0.038 * turn),
  )
  const helmet = frame(
    local(torso, [0, 0.654, 0.072 * free - 0.033 * k]),
    basis(
      0.28 * turn + 0.12 * Math.sin(time * 1.34),
      pitch + 0.81 * free - 0.125 * k + 0.067 * flutter,
      0.041 * sway,
    ),
  )
  const anchors = []
  const sides = [-1, 1].map((s, i) => {
    const effort = Math.max(0, turn * s)
    const motion = Math.sin(3.37 * time + s * 1.8)
    const hip = local(torso, [s * 0.102, 0.007, 0])
    const leg = mix(0.16 + 0.084 * motion - 0.157 * effort, -2.23 - 0.093 * motion, k)
    const thigh = legBone(hip, leg, s * mix(0.49 + 0.081 * motion, 0.198, k))
    const knee = local(thigh, [0, 0.42, 0])
    const bend = mix(0.793 + 0.169 * motion, -1.32 - 0.079 * motion, k)
    const shin = legBone(knee, bend, s * (0.094 + 0.054 * sway))
    const foot = local(shin, [0, 0.397, 0])
    const boot = frame(foot, basis(s * (-0.24 + 0.42 * k), -0.5 * PI - bend - 0.11 * free, s * 0.13))
    const shoulder = local(torso, [s * 0.196, 0.452, 0.002])
    const arm = segment(
      shoulder,
      mix3(
        [s * 0.318, 0.065 + 0.041 * motion - 0.105 * effort, 0.049 - 0.061 * stretch],
        [s * (0.214 - 0.03 * effort), -0.082 - 0.114 * effort, -0.15],
        k,
      ),
      [0, 1, 0.24],
    )
    const elbow = local(arm, [0, 0.309, 0])
    const forearm = segment(
      elbow,
      mix3(
        [s * (0.115 + 0.049 * motion), 0.083 + 0.026 * flutter, -0.226 + 0.05 * effort],
        [s * (-0.097 - 0.027 * effort), 0.238 - 0.088 * effort, 0.027 + 0.105 * effort],
        k,
      ),
      [0, free + 0.16, k],
    )
    const wrist = local(forearm, [0, 0.261, 0])
    const glove = segment(
      wrist,
      mix3([s * 0.38, 0.11 + 0.13 * motion, -1], [s * -0.34, 0.88, -0.36], k),
      [0, free + 0.16, k],
    )
    anchors[i] = local(torso, [s * 0.144, 0.522, -0.015])
    anchors[i + 2] = local(glove, [0, 0.087, -0.015])
    return { arm, forearm, glove, thigh, shin, boot }
  })
  return { torso, helmet, sides, anchors, k }
}
