import { basis, orient, add, sub, mul, clamp } from '../engine/math.js'
import { gearLayout } from '../aircraft/undercarriage.js'

export function detailViews(f) {
  const a = f.spec,
    s = a.length * 0.1,
    x = a.span * 0.5
  const result = []
  if (a.id === 'heli') {
    result.push(['Rotorkopf', [0, 1.59 * s, -1.82 * s], -2.24, -0.17, 4 * s, 0.25])
    result.push(['Landekufen', [0.824 * s, -1.174 * s, -1.64 * s], -1.84, -0.045, 3.47 * s, 0.226])
  } else {
    const z = { liner: 1.492, jet: 0.655, sail: -1.136, sport: -0.58, bi: -0.191 }[a.id] ?? -0.41
    const y = { liner: 0.24, sport: 0.854, bi: 0.664 }[a.id] ?? 0
    result.push(['Tragfläche', [0.853 * x, y * s, z * s], -2.46, -0.385, x * 0.684, 0.255])
    if (['liner', 'jet', 'twin'].includes(a.id)) {
      const [px, py, pz] =
        a.id === 'liner'
          ? [1.54, -0.718, -0.995]
          : a.id === 'jet'
            ? [1.025, 0.452, 2.39]
            : [2.33, -0.246, -1.91]
      result.push(['Triebwerk', [px * s, py * s, pz * s], -2.632, -0.046, 2.98 * s, 0.253])
    }
    if (f.gearPos > 0.72) {
      const { center, r } = gearLayout(a)
      result.push(['Fahrwerk', add(center, [0, r * 0.53, 0]), -1.968, -0.039, 8.62 * r, 0.257])
    }
    result.push([
      'Seitenleitwerk',
      [0, (a.id === 'liner' ? 1.15 : 0.94) * s, 3.886 * s],
      -1.394,
      -0.162,
      5.32 * s,
      0.267,
    ])
  }
  result.push(['Kabinenfenster', [0, 0.373 * s, -1.47 * s], 1.909, -0.094, 5.72 * s, 0.277])
  result.push(['Bug', [0, 0, -3.727 * s], -2.703, -0.142, 5.95 * s, 0.303])
  return result
}
export function inspectCamera(f, dir, index, aspect, zoom, yaw, tilt, world) {
  const views = detailViews(f)
  const [, target, h, p, d, tan] = views[index % views.length]
  const local = basis(h + yaw, clamp(p + tilt, -1.49, 1.49))
  const cam = {
    aspect,
    tan: (tan * zoom) / Math.min(1, aspect / 1.34),
    r: orient(dir, local.r),
    u: orient(dir, local.u),
    f: orient(dir, local.f),
  }
  cam.pos = sub(add(f.pos, orient(dir, target)), mul(cam.f, d))
  if (f.onGround) cam.pos[1] = Math.max(cam.pos[1], (world.elevation(cam.pos)?.h ?? f.ground) + 0.164)
  return cam
}
