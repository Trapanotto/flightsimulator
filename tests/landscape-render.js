// A completely local test plot. No map, image or vegetation tiles are fetched.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline } from './offline.js'

assert.ok(offline.proxy)
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4817, hmr: false, strictPort: true },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'msedge', headless: true, ...offline })
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, serviceWorkers: 'block' })
  const base = server.resolvedUrls.local[0],
    errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()))
  await page.route(base + 'plot', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<body style="margin:0"><canvas width="960" height="540"></canvas></body>',
    }),
  )
  await page.goto(base + 'plot')
  await page.evaluate(async () => {
    const { Atmosphere, viewGLSL } = await import('/src/sky.js')
    const { vegetation, forestShader } = await import('/src/forest.js')
    const { copseVertex, copseFragment } = await import('/src/district-shaders.js')
    const { program, mesh, texture } = await import('/src/gl.js')
    const { basis, cameraMatrix } = await import('/src/math.js')
    const { lighting } = await import('/src/weather.js')
    const gl = document
      .querySelector('canvas')
      .getContext('webgl2', { alpha: false, preserveDrawingBuffer: true })
    const sky = new Atmosphere(gl),
      forest = forestShader(gl)
    program(gl, viewGLSL + copseVertex, viewGLSL + copseFragment)
    const pixel = (r, g, b) => texture(gl, new ImageData(new Uint8ClampedArray([r, g, b, 255]), 1, 1))
    const grass = pixel(85, 117, 49),
      rock = pixel(112, 107, 109),
      snow = pixel(226, 238, 242),
      mask = pixel(0, 0, 0)
    const points = []
    for (let i = 0; i < 2200; i++) {
      const x = 313 * Math.sin(i * 76.17),
        z = 720 * Math.sin(i * 17.13) - 325
      if (Math.abs(x) > 17) points.push(x, 500, z, 14 + 7 * Math.cos(i * 13.7))
    }
    const trees = vegetation(gl, new Float32Array(points))
    const env = { quality: 1, weather: 1, hour: 16, wind: 4 }
    window.plot = (mode) => {
      const ground = mode === 2 ? 3650 : 500
      const slope = mode === 1 ? 2.4 : mode === 2 ? 0.43 : 0
      const norm = Math.hypot(slope, 1)
      const cam = { pos: [0, ground + 24, 10], tan: 0.49, aspect: 960 / 540, ...basis(0, -0.15) }
      const geometry = [-1500, 20, 1500, 20, -1500, -2100, 1500, -2100]
      const v = []
      for (let i = 0; i < geometry.length; i += 2)
        v.push(
          geometry[i],
          ground - geometry[i + 1] * slope,
          geometry[i + 1],
          0,
          1 / norm,
          slope / norm,
        )
      const plane = mesh(gl, new Float32Array(v), new Uint16Array([0, 1, 2, 2, 1, 3]), [3, 3])
      const day = lighting(env, ground)
      const u = {
        ...day,
        ...sky.sunMaps.update({ casters: [], grid: {} }, null, cam, env, day.sun, ground),
        eye: cam.pos,
        time: 3,
        view: cameraMatrix(cam),
        lens: [cam.tan * cam.aspect, cam.tan],
        viewport: [960, 540],
        noiseTex: 1,
        cloudTex: 9,
        skyMap: 5,
        rangeMap: 10,
        waterLine: -12000,
        frontMap: 21,
        frontMotion: sky.weatherMap.state(env, 3, cam.pos),
        tile: [0, 0, 0.001, 0.001],
        ortho: 0,
        parentMap: 0,
        detailMix: 1,
        lakeMask: 11,
        strip: [-10000, 0, 1, 0],
        dimensions: [2000, 35],
      }
      for (let i = 0; i < 5; i++)
        sky.layers.render({ ...u, frame: i }, i < 3 ? 480 : 392, i < 3 ? 270 : 220, 'plot')
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, 960, 540)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      sky.backdrop.use(u)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.enable(gl.DEPTH_TEST)
      gl.activeTexture(gl.TEXTURE11)
      gl.bindTexture(gl.TEXTURE_2D, mask)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, [grass, rock, snow][mode])
      sky.ground.use({ ...u, noiseTex: 6 })
      plane.draw()
      if (mode === 0) {
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
        forest.use({ ...u, detailRange: 365, urbanRange: 1700, reveal: 1 })
        trees.draw(false, cam, 1700, 365)
        gl.disable(gl.BLEND)
        gl.colorMask(false, false, false, false)
        sky.sunMaps.trees.use({ opacity: 1 })
        trees.cast()
        gl.colorMask(true, true, true, true)
      }
      const row = new Uint8Array(960 * 4)
      gl.readPixels(0, 104, 960, 1, gl.RGBA, gl.UNSIGNED_BYTE, row)
      plane.dispose()
      return { error: gl.getError(), values: new Set(row.filter((_, i) => i % 4 === 1)).size }
    }
  })
  for (const [i, label] of ['forest', 'rock', 'snow'].entries()) {
    const state = await page.evaluate((i) => window.plot(i), i)
    console.log(label, state)
    await page.screenshot({ path: '.playwright/plot-' + label + '.jpg', quality: 92 })
    assert.equal(state.error, 0)
    assert.ok(state.values >= 6)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
