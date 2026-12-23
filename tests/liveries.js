// Isolated, fixed-light aircraft review. No terrain service is involved.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { offline } from './offline.js'
import { fleet } from '../src/flight/data.js'

assert.ok(offline.proxy)
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4681, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'hangar',
      configureServer(server) {
        server.middlewares.use('/review', (_, res) => {
          res.setHeader('Content-Type', 'text/html')
          res.end(
            '<body style="margin:0;background:linear-gradient(#637f9d,#bbd1df 61%,#8b9fb1)"><canvas width="1440" height="580"></canvas>',
          )
        })
      },
    },
  ],
})
await server.listen()
let browser
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true, ...offline })
  const page = await browser.newPage({
    viewport: { width: 1440, height: 580 },
    serviceWorkers: 'block',
  })
  const origin = new URL(server.resolvedUrls.local[0]).origin
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (/WebGL:|GL_INVALID|INVALID_OPERATION/.test(m.text())) errors.push(m.text())
  })
  await page.route('**/*', (r) =>
    new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
  )
  await page.goto(origin + '/review')
  await page.evaluate(async () => {
    const { Aircraft } = await import('/src/aircraft/aircraft.js')
    const { environmentUnit, surfaceUnit } = await import('/src/engine/environment.js')
    const { basis, cameraMatrix, mul, sub, norm } = await import('/src/engine/math.js')
    const { fleet } = await import('/src/flight/data.js')
    const gl = document
      .querySelector('canvas')
      .getContext('webgl2', { alpha: true, antialias: true, preserveDrawingBuffer: true })
    const model = new Aircraft(gl)
    const dir = basis(0),
      aspect = gl.drawingBufferWidth / gl.drawingBufferHeight
    window.paintPlane = ([index, angle, pitch, zoom, center, catalogue = false]) => {
      const spec = fleet[index],
        size = spec.length
      const f = {
        spec,
        pos: [0, 0, 0],
        ground: -3000,
        gearPos: catalogue && !spec.retract ? 1 : 0,
        spin: catalogue ? 0.64 : 0.17,
        systems: { spool: catalogue ? 0 : 0.8, roll: 0, pitch: 0, yaw: 0, flapPosition: 0 },
      }
      const cam = basis(angle, pitch)
      cam.pos = sub(mul(center, size / 10), mul(cam.f, size * 2.16))
      const sun = norm([Math.sign(cam.pos[0]) * 0.48, 0.87, -0.32])
      const shadow = model.projectShadow(f, dir, sun)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      const lens = 0.112 * zoom
      model.draw(f, dir, cam, {
        view: cameraMatrix(cam),
        sun,
        lens: [aspect * lens, lens],
        light: 1,
        warmth: 0.11,
        noiseTex: 9,
        environmentMap: environmentUnit,
        surfaceMaps: surfaceUnit,
        microSun: 29,
        nearSun: 14,
        farSun: 15,
        cloudTex: 9,
        ...shadow,
      })
      return gl.getError()
    }
    // Frame each model by its rendered silhouette, including the fixed gear
    // and rotor tips. Build once, never instantiate a second WebGL scene in the menu.
    window.previewPlane = (index) => {
      const { id } = fleet[index]
      const angle = id === 'sail' ? -2.13 : -1.97
      const pitch = id === 'sail' ? -0.12 : -0.19
      const { width, height } = gl.canvas
      const pixels = new Uint8Array(width * height * 4)
      for (let zoom = 1; zoom <= 2.6; zoom += 0.16) {
        const error = window.paintPlane([index, angle, pitch, zoom, [0, 0.22, 0], true])
        if (error) throw Error(id + ' · GL ' + error)
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        let left = width,
          right = 0,
          top = height,
          bottom = 0
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            if (!pixels[4 * ((height - 1 - y) * width + x) + 3]) continue
            left = Math.min(left, x)
            right = Math.max(right, x)
            top = Math.min(top, y)
            bottom = Math.max(bottom, y)
          }
        }
        if (Math.min(left, top, width - right, height - bottom) < 6) continue
        const w = right - left + 9,
          h = bottom - top + 9
        if (w < 400 || h < 100) throw Error(id + ' · empty model')
        const exportCanvas = document.createElement('canvas')
        exportCanvas.width = Math.min(720, w)
        exportCanvas.height = Math.round((h * exportCanvas.width) / w)
        const ctx = exportCanvas.getContext('2d')
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(gl.canvas, left - 4, top - 4, w, h, 0, 0, exportCanvas.width, exportCanvas.height)
        return exportCanvas.toDataURL('image/webp', 0.94).split(',')[1]
      }
      throw Error(id + ' · clipping')
    }
  })
  const shot = async (name, i, angle, pitch, zoom, center = [0, 0.38, 0]) => {
    const code = await page.evaluate((args) => window.paintPlane(args), [i, angle, pitch, zoom, center])
    assert.equal(code, 0, name)
    await page.screenshot({ path: '.playwright/paint-' + name + '.jpg', quality: 96 })
  }
  for (const [i, { id }] of fleet.entries()) {
    if (process.env.PLANES && !process.env.PLANES.split(',').includes(id)) continue
    if (process.argv.includes('--previews')) {
      const image = await page.evaluate((i) => window.previewPlane(i), i)
      mkdirSync('public/fleet', { recursive: true })
      writeFileSync('public/fleet/' + id + '.webp', Buffer.from(image, 'base64'))
    }
    await shot(id, i, -1.4, -0.195, 1)
    if (i === 0) {
      await shot('nose', i, -1.24, -0.2, 0.397, [0, 0.5, -1.56])
      await shot('front', i, 2.45, -0.19, 0.445, [0, 0.5, -1.56])
    }
    await shot(id + '-port', i, Math.PI / 2, -0.025, 1)
    if (i !== 3) await shot(id + '-wing', i, 0, -1.48, Math.max(specSpan(i), 1.85))
  }
  function specSpan(i) {
    return fleet[i].span / fleet[i].length
  }
  assert.deepEqual(errors, [])
  console.log('Lackierungen und Verglasung aus mehreren Blickwinkeln geprüft.')
} finally {
  await browser?.close()
  await server.close()
}
