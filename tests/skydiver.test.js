import test from 'node:test'
import assert from 'node:assert/strict'
import { dot, sub } from '../src/engine/math.js'
import { jumpPose } from '../src/flight/skydiver-pose.js'

const distance = (a, b) => Math.hypot(...sub(a.pos, b.pos))
test('Springer · fester Gelenkabstand und stetige Bewegung beim Öffnen und Kurvenflug', () => {
  for (const bank of [-0.49, 0, 0.49]) {
    let last
    for (let frame = 0; frame <= 120; frame++) {
      const pose = jumpPose({ time: 3 + frame / 80, inflation: frame / 120, bank })
      for (const [i, side] of pose.sides.entries()) {
        assert.ok(Math.abs(distance(side.arm, side.forearm) - 0.309) < 1e-6)
        assert.ok(Math.abs(distance(side.forearm, side.glove) - 0.261) < 1e-6)
        assert.ok(Math.abs(distance(side.thigh, side.shin) - 0.42) < 1e-6)
        assert.ok(Math.abs(distance(side.shin, side.boot) - 0.397) < 1e-6)
        for (const [name, bone] of Object.entries(side)) {
          for (const axis of ['u', 'r', 'f']) {
            assert.ok(Math.abs(dot(bone[axis], bone[axis]) - 1) < 1e-6)
            if (last) assert.ok(dot(bone[axis], last.sides[i][name][axis]) > 0.99)
          }
        }
      }
      last = pose
    }
  }
})
test('Springer · Rückenlage des Packs, steigende Schultern und einseitige Zugleine', () => {
  const pose = (inflation, bank = 0) => jumpPose({ time: 4, inflation, bank })
  const fall = pose(0)
  const open = pose(1)
  assert.ok(fall.helmet.pos[2] < -0.47)
  assert.ok(open.helmet.pos[1] > 0.5)
  assert.ok(fall.anchors[0][1] < open.anchors[0][1] - 0.3)
  assert.ok(fall.anchors[2][0] < -0.52 && fall.anchors[3][0] > 0.52)
  assert.ok(pose(1, 0.49).anchors[3][1] < open.anchors[3][1] - 0.1)
  assert.ok(pose(1, -0.49).anchors[2][1] < open.anchors[2][1] - 0.1)
})
