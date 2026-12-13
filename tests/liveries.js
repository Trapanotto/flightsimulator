// Isolated, fixed-light aircraft review. No terrain service is involved.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { offline } from './offline.js'
import { fleet } from '../src/data.js'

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
    const { Aircraft } = await import('/src/aircraft.js')
    const { basis, cameraMatrix, mul, sub, norm } = await import('/src/math.js')
    const { fleet } = await import('/src/data.js')
    const gl = document
      .querySelector('canvas')
      .getContext('webgl2', { alpha: true, antialias: true, preserveDrawingBuffer: true })
    const model = new Aircraft(gl)
    const dir = basis(0),
      aspect = gl.drawingBufferWidth / gl.drawingBufferHeight
    window.paintPlane = ([index, angle, pitch, zoom, center]) => {
      const spec = fleet[index],
        size = spec.length
      const f = {
        spec,
        pos: [0, 0, 0],
        ground: -3000,
        gearPos: 0,
        spin: 0.17,
        systems: { spool: 0.8, roll: 0, pitch: 0, yaw: 0, flapPosition: 0 },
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
        ...shadow,
      })
      return gl.getError()
    }
  })
  const shot = async (name, i, angle, pitch, zoom, center = [0, 0.38, 0]) => {
    const code = await page.evaluate((args) => window.paintPlane(args), [i, angle, pitch, zoom, center])
    assert.equal(code, 0, name)
    await page.screenshot({ path: '.playwright/paint-' + name + '.jpg', quality: 96 })
  }
  for (const [i, { id }] of fleet.entries()) {
    if (process.env.PLANES && !process.env.PLANES.split(',').includes(id)) continue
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
