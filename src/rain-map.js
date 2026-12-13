import { frontField, frontMotion, weatherAt } from './weather-front.js'

// Chart coordinates refer to the aircraft, not the camera (including escort view).
// Sample rain at the ground so a pilot above a cell still sees its extent.
const palette = [
  [28, 180, 228, 103],
  [47, 198, 141, 139],
  [244, 196, 47, 171],
  [244, 79, 37, 199],
  [187, 25, 74, 228],
]
export function rainColour(intensity) {
  return intensity < 0.036 ? null : palette[Math.min(4, Math.floor(intensity * 4.95))]
}
export class RainMap {
  constructor() {
    this.canvas = document.createElement('canvas')
    const w = (this.canvas.width = 144),
      h = (this.canvas.height = 120)
    this.c = this.canvas.getContext('2d')
    this.pixels = this.c.createImageData(w, h)
  }
  draw(ctx, app, cx, cy, width, height, dx, dz) {
    const { settings: s, flight: f, elapsed } = app
    const [ox, oz] = frontMotion(s, elapsed)
    const x = f.pos[0] - ox,
      z = f.pos[2] - oz
    const w = this.canvas.width,
      h = this.canvas.height
    const sx = (dx * width) / w,
      sz = (dz * height) / h
    // Keep sampled coordinates in the moving frame of the front and
    // scroll them between updates. A pause freezes both field and drift.
    if (
      !this.last ||
      this.last.sx !== sx ||
      this.last.sz !== sz ||
      Math.abs(this.last.x - x) > sx * 1.6 ||
      Math.abs(this.last.z - z) > sz * 1.6
    ) {
      const data = this.pixels.data
      data.fill(0)
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const { rain } = frontField(x + (i + 0.5 - w / 2) * sx, z + (j + 0.5 - h / 2) * sz)
          const rgba = rainColour(rain)
          if (rgba) data.set(rgba, (i + w * j) * 4)
        }
      this.c.putImageData(this.pixels, 0, 0)
      this.last = { x, z, sx, sz }
    }
    ctx.drawImage(
      this.canvas,
      cx - width / 2 + (this.last.x - x) / dx,
      cy - height / 2 + (this.last.z - z) / dz,
      width,
      height,
    )
    return weatherAt(s, f.pos, elapsed, app.world.grid)
  }
}
