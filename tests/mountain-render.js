// Local, untextured cliff, conifer stand and chalet. No application startup,
// external tiles or providers, even when the local browser has a warm cache.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline } from './offline.js'

assert.ok(offline.proxy)
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  cacheDir: 'node_modules/.vite-mountain',
  server: { host: '127.0.0.1', port: 4846, hmr: false, strictPort: true },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'msedge', headless: true, ...offline })
  const page = await browser.newPage({
    viewport: { width: 1184, height: 666 },
    serviceWorkers: 'block',
  })
  const base = server.resolvedUrls.local[0],
    errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()))
  await page.route(base + 'mountain', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<body style="margin:0"><canvas width="1184" height="666"></canvas></body>',
    }),
  )
  await page.goto(base + 'mountain')
  await page.evaluate(async () => {
    const { Atmosphere, viewGLSL } = await import('/src/engine/sky.js')
    const { landscapeGLSL } = await import('/src/engine/landlight.js')
    const { materialsGLSL } = await import('/src/engine/materials.js')
    const { photoGLSL } = await import('/src/world/photo-atlas.js')
    const { vegetation, forestShader } = await import('/src/world/forest.js')
    const { buildingVertex, buildingDepth, buildingFragment } = await import('/src/world/facades.js')
    const { architecture } = await import('/src/world/architecture.js')
    const { SnowCover } = await import('/src/engine/snow-cover.js')
    const { cliffMesh } = await import('/src/world/cliff-mesh.js')
    const { program, mesh, texture } = await import('/src/engine/gl.js')
    const { basis, cameraMatrix } = await import('/src/engine/math.js')
    const { lighting } = await import('/src/engine/weather.js')
    const gl = document
      .querySelector('canvas')
      .getContext('webgl2', { alpha: false, preserveDrawingBuffer: true })
    const sky = new Atmosphere(gl),
      forest = forestShader(gl)
    const building = program(
      gl,
      viewGLSL + buildingVertex,
      viewGLSL + landscapeGLSL + materialsGLSL + photoGLSL + buildingFragment,
    )
    const depth = program(gl, viewGLSL + buildingVertex, viewGLSL + buildingDepth)
    const pixel = (r, g, b) => texture(gl, new ImageData(new Uint8ClampedArray([r, g, b, 255]), 1, 1))
    const grass = pixel(88, 113, 59),
      rock = pixel(119, 115, 109),
      moss = pixel(31, 53, 23),
      mask = pixel(0, 0, 0)
    function chalet() {
      const points = [],
        indices = [],
        table = { EGID: [451207], GESAMTHOEHE: [10.1], DACH_MIN: [6.7], DACH_MAX: [10.1] }
      for (const z of [0, -12]) {
        for (const [x, y] of [
          [-8, 0],
          [8, 0],
          [8, 6.7],
          [0, 10.1],
          [-8, 6.7],
        ])
          points.push(x, 1470 + y, z, 0)
      }
      indices.push(0, 1, 2, 2, 4, 0, 2, 3, 4, 5, 7, 6, 5, 9, 7, 7, 9, 8)
      for (let i = 0; i < 5; i++) {
        const j = (i + 1) % 5
        indices.push(i, i + 5, j, i + 5, j + 5, j)
      }
      const data = architecture(points, indices, table, 'chalet')
      return mesh(gl, data.vertices, data.indices, [3, 4, 3])
    }
    const house = chalet()
    const points = []
    let seed = 939
    function rng() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 4294967296
    }
    for (let i = 0; i < 600; i++) {
      const x = (rng() - 0.5) * 103,
        z = rng() * 112 - 97
      if (Math.abs(x) > 0.8 + 1.4 * Math.sin(0.093 * z) && Math.hypot(x, z - 14) > 4.6)
        points.push(x, 1470, z, 10 + 15 * rng())
    }
    const trees = vegetation(gl, new Float32Array(points))
    function profile(steep) {
      const points = [],
        indices = []
      function elevation(x, z) {
        if (!steep) return 1470
        const edge = 17 + 6 * Math.sin(x * 0.13) - 7 * Math.cos(x * 0.082)
        const rise = Math.min(94 + 12 * Math.sin(x * 0.081), Math.max(0, (edge - z) * 3.7))
        return 1690 + rise + 0.71 * x + 1.75 * Math.sin(0.22 * x + 0.32 * z)
      }
      const step = 8
      for (let j = 0; j <= 20; j++)
        for (let i = 0; i <= 28; i++) {
          const x = i * step - 112,
            z = j * step - 112,
            l = points.length / 6
          const dx = elevation(x + 1, z) - elevation(x - 1, z),
            dz = elevation(x, z + 1) - elevation(x, z - 1)
          const length = Math.hypot(dx, 2, dz)
          points.push(i * step, elevation(x, z), j * step, -dx / length, 2 / length, -dz / length)
          if (i && j) indices.push(l - 1, l, l - 30, l - 30, l, l - 29)
        }
      return {
        v: new Float32Array(points),
        indices: new Uint16Array(indices),
        count: indices.length,
        low: steep ? 1590 : 1470,
        high: steep ? 1890 : 1470,
      }
    }
    window.survey = (scene) => {
      const steep = scene.startsWith('wall'),
        hamlet = scene.startsWith('house')
      const frozen = scene.endsWith('winter')
      const terrain = profile(steep)
      const t0 = performance.now()
      const cliffs = cliffMesh(terrain, 224, 160, 17)
      const meshTime = performance.now() - t0
      const plane = cliffs
        ? mesh(gl, cliffs.v, cliffs.indices, [3, 3, 1])
        : mesh(gl, terrain.v, terrain.indices, [3, 3])
      const ground = steep ? 1730 : 1470
      const cam = {
        pos: steep ? [48, 1742, 42] : hamlet ? [12, 1476, 15] : [0, 1471.76, 14],
        tan: steep ? 0.42 : hamlet ? 0.36 : 0.55,
        aspect: 1184 / 666,
        ...basis(steep ? -0.635 : hamlet ? -0.57 : 0.021, steep ? 0.29 : hamlet ? -0.059 : -0.178),
      }
      const tile = {
        terrain,
        gpu: plane,
        x0: -112,
        z0: -112,
        z: 17,
        w: 224,
        h: 160,
        waterTex: mask,
        tex: steep ? rock : hamlet ? grass : moss,
      }
      const env = { quality: 2, weather: 1, hour: hamlet ? 11 : 15.7, wind: 4, buildings: true }
      const day = lighting(env, ground)
      const snow = new SnowCover()
      const grid = {}
      snow.step(grid, env, 0)
      const climate = frozen
        ? { ...env, live: { temperature: -2.1, elevation: 1430, snow: true, rain: 0.79 } }
        : env
      const snowState = snow.step(grid, climate, 128)
      const structures = hamlet ? [house] : steep ? [] : [trees]
      for (const s of structures) Object.assign(s, { reveal: 1, mid: [0, ground, 0], radius: 178 })
      const world = { casters: [tile], drawList: [tile], dry: mask, grid }
      const u = {
        ...day,
        ...sky.sunMaps.update(world, { structures: () => structures }, cam, env, day.sun, ground),
        eye: cam.pos,
        view: cameraMatrix(cam),
        lens: [cam.tan * cam.aspect, cam.tan],
        time: 3,
        snowState,
        cliffReveal: 1,
        viewport: [1184, 666],
        noiseTex: 1,
        cloudTex: 9,
        skyMap: 5,
        rangeMap: 10,
        waterLine: -12000,
        frontMap: 21,
        frontMotion: sky.weatherMap.state(env, 3, cam.pos),
        tile: [-112, -112, 1 / 224, 1 / 160],
        ortho: 0,
        parentMap: 0,
        detailMix: 1,
        lakeMask: 11,
        fractures: 23,
        strip: [-10000, 0, 1, 0],
        dimensions: [2000, 35],
        urbanRange: 1400,
        reveal: 1,
        clipLevel: -12000,
        detailRange: 365,
      }
      sky.environment.update({}, u, 0, scene, false)
      for (let i = 0; i < 4; i++) sky.layers.render({ ...u, frame: i }, 592, 333, scene)
      const row = new Uint8Array(1184 * 4)
      function render() {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, 1184, 666)
        gl.clear(gl.DEPTH_BUFFER_BIT)
        gl.disable(gl.DEPTH_TEST)
        sky.backdrop.use(u)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        gl.enable(gl.DEPTH_TEST)
        gl.activeTexture(gl.TEXTURE11)
        gl.bindTexture(gl.TEXTURE_2D, mask)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, tile.tex)
        sky.ground.use({ ...u, noiseTex: 6 })
        plane.draw()
        sky.groundCover.draw(world, u, 2)
        if (hamlet) {
          gl.colorMask(false, false, false, false)
          depth.use(u)
          house.draw()
          gl.colorMask(true, true, true, true)
          gl.depthFunc(gl.EQUAL)
          building.use(u)
          house.draw()
          gl.depthFunc(gl.LESS)
        } else if (!steep) {
          gl.enable(gl.BLEND)
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
          forest.use(u)
          trees.draw(false, cam, 1400, 365)
          gl.disable(gl.BLEND)
        }
        gl.readPixels(0, 154, 1184, 1, gl.RGBA, gl.UNSIGNED_BYTE, row)
      }
      render()
      const times = []
      for (let i = 0; i < 7; i++) {
        const t = performance.now()
        render()
        times.push(performance.now() - t)
      }
      const green = row.filter((_, i) => i % 4 === 1)
      const mean = green.reduce((a, b) => a + b, 0) / green.length
      plane.dispose()
      return {
        scene,
        error: gl.getError(),
        levels: new Set(green).size,
        mean: Math.round(mean),
        terrain: (cliffs ?? terrain).indices.length / 3,
        median: +times.sort((a, b) => a - b)[3].toFixed(2),
        meshTime: +meshTime.toFixed(2),
      }
    }
  })
  const results = {}
  for (const scene of ['wall', 'wall-winter', 'forest', 'forest-winter', 'house', 'house-winter']) {
    const result = (results[scene] = await page.evaluate((id) => window.survey(id), scene))
    console.log(JSON.stringify(result))
    await page.screenshot({ path: '.playwright/mountain-' + scene + '.jpg', quality: 94 })
    assert.equal(result.error, 0)
    assert.ok(result.levels >= 12)
  }
  assert.ok(results.wall.terrain > 1120)
  assert.ok(results['forest-winter'].mean > results.forest.mean)
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
