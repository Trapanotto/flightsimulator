// A completely local test plot. No map, image or vegetation tiles are fetched.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline } from './offline.js'

assert.ok(offline.proxy)
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  cacheDir: 'node_modules/.vite-landscape',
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
    const { Atmosphere, viewGLSL } = await import('/src/engine/sky.js')
    const { vegetation, forestShader } = await import('/src/world/forest.js')
    const { copseVertex, copseFragment } = await import('/src/world/district-shaders.js')
    const { program, mesh, texture } = await import('/src/engine/gl.js')
    const { basis, cameraMatrix } = await import('/src/engine/math.js')
    const { lighting } = await import('/src/engine/weather.js')
    const { massif } = await import('/tests/alpine-profile.js')
    const gl = document
      .querySelector('canvas')
      .getContext('webgl2', { alpha: false, preserveDrawingBuffer: true })
    const sky = new Atmosphere(gl),
      forest = forestShader(gl)
    const { speciesGLSL } = await import('/src/world/forest-species.js')
    program(gl, viewGLSL + speciesGLSL + copseVertex, viewGLSL + copseFragment)
    const pixel = (r, g, b) => texture(gl, new ImageData(new Uint8ClampedArray([r, g, b, 255]), 1, 1))
    const grass = pixel(85, 117, 49),
      rock = pixel(112, 107, 109),
      snow = pixel(226, 238, 242),
      mask = pixel(0, 0, 0)
    const beach = new Uint8ClampedArray(512 * 4)
    for (let i = 0; i < 512; i++) {
      const inland = (i + 0.5 - 256) / 8
      beach.set([inland > 0 ? 0 : 255, 255 * (1 - Math.abs(inland) / 21), 0, 255], i * 4)
    }
    const lake = texture(gl, new ImageData(beach, 512, 1))
    const points = []
    for (let i = 0; i < 2200; i++) {
      const x = 313 * Math.sin(i * 76.17),
        z = 720 * Math.sin(i * 17.13) - 325
      if (Math.abs(x) > 17) points.push(x, 500, z, 14 + 7 * Math.cos(i * 13.7))
    }
    const trees = vegetation(gl, new Float32Array(points))
    const env = { quality: 1, weather: 1, hour: 16, wind: 4 }
    window.plot = (mode) => {
      const ground = [500, 540, 3650, 1280, 2080, 540, 3570, 1740, 3010][mode]
      const slope = [0, 2.4, 0.43, 0, 0.48, 0, 0.52, 0, 0][mode]
      const norm = Math.hypot(slope, 1)
      const cam = {
        pos: [mode === 5 ? 1 : 0, ground + [24, 24, 24, 1.8, 4, 4, 248, 24, 24][mode], 10],
        tan: 0.49,
        aspect: 960 / 540,
        ...basis(0, mode === 8 ? -0.046 : mode === 6 ? -0.52 : mode === 5 ? -0.45 : -0.15),
      }
      const half = mode === 8 ? 6000 : mode === 5 ? 32 : 1500
      const geometry = [0, 80, 2 * half, 80, 0, 0, 2 * half, 0]
      if (mode !== 5) geometry[1] = geometry[3] = mode === 8 ? 12000 : 2180
      const depth = geometry[1]
      const v = []
      for (let i = 0; i < geometry.length; i += 2)
        v.push(
          geometry[i],
          ground - (geometry[i + 1] + 44 - depth) * slope,
          geometry[i + 1],
          0,
          1 / norm,
          slope / norm,
        )
      const terrain =
        mode === 8
          ? massif()
          : {
              v: new Float32Array(v),
              indices: new Uint16Array([0, 1, 2, 2, 1, 3]),
              count: 6,
              high: ground + depth * slope,
              low: ground - 44 * slope,
            }
      const plane = mesh(gl, terrain.v, terrain.indices, [3, 3])
      const scene = mode === 8 ? { ...env, hour: 18.5 } : env
      const day = lighting(scene, ground)
      const tile = {
        terrain,
        gpu: plane,
        x0: -half,
        z0: 44 - depth,
        z: mode === 8 ? 12 : 16,
        w: 2 * half,
        h: depth,
        waterTex: mode === 5 ? lake : mask,
        tex: [grass, rock, snow, grass, rock, rock, snow, grass, rock][mode],
      }
      const u = {
        ...day,
        ...sky.sunMaps.update(
          { casters: mode === 8 ? [tile] : [], grid: {} },
          null,
          cam,
          scene,
          day.sun,
          ground,
        ),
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
        tile: [-half, 44 - depth, 1 / (2 * half), 1 / depth],
        ortho: 0,
        parentMap: 0,
        detailMix: 1,
        lakeMask: 11,
        fractures: 23,
        strip: [-10000, 0, 1, 0],
        dimensions: [2000, 35],
      }
      sky.environment.update({}, u, 0, 'plot', false)
      for (let i = 0; i < 5; i++)
        sky.layers.render({ ...u, frame: i }, i < 3 ? 480 : 392, i < 3 ? 270 : 220, 'plot')
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, 960, 540)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      sky.backdrop.use(u)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.enable(gl.DEPTH_TEST)
      function draw() {
        gl.activeTexture(gl.TEXTURE11)
        gl.bindTexture(gl.TEXTURE_2D, tile.waterTex)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, tile.tex)
        sky.ground.use({ ...u, noiseTex: 6 })
        plane.draw()
        sky.groundCover?.draw({ drawList: [tile], dry: mask }, u, 2)
      }
      draw()
      if (mode === 0 || mode === 7) {
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
        forest.use({ ...u, detailRange: 365, urbanRange: 1700, reveal: 1 })
        const grove =
          mode === 7
            ? vegetation(
                gl,
                Float32Array.from(points, (x, i) => (i % 4 === 1 ? ground : x)),
              )
            : trees
        grove.draw(false, cam, 1700, 365)
        gl.disable(gl.BLEND)
        gl.colorMask(false, false, false, false)
        sky.sunMaps.trees.use({ opacity: 1 })
        grove.cast()
        if (grove !== trees) grove.dispose()
        gl.colorMask(true, true, true, true)
      }
      const row = new Uint8Array(960 * 4)
      gl.readPixels(0, 104, 960, 1, gl.RGBA, gl.UNSIGNED_BYTE, row)
      const times = []
      if ([3, 4, 8].includes(mode))
        for (let i = 0; i < 7; i++) {
          const t = performance.now()
          gl.clear(gl.DEPTH_BUFFER_BIT)
          draw()
          gl.readPixels(0, 104, 960, 1, gl.RGBA, gl.UNSIGNED_BYTE, row)
          times.push(performance.now() - t)
        }
      plane.dispose()
      return {
        error: gl.getError(),
        values: new Set(row.filter((_, i) => i % 4 === 1)).size,
        medianMs: times.sort((a, b) => a - b)[3],
      }
    }
  })
  for (const [i, label] of [
    'forest',
    'rock',
    'snow',
    'alpine',
    'talus',
    'lake',
    'ice',
    'timber',
    'massif',
  ].entries()) {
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
