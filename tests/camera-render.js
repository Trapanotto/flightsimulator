import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline } from './offline.js'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
assert.ok(offline.proxy, 'Pass --profile for the local WebGL test')
mkdirSync('.playwright', { recursive: true })

const server = await createServer({
  cacheDir: 'node_modules/.vite-image',
  server: { host: '127.0.0.1', port: 4895, hmr: false, strictPort: true },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'msedge', headless: true, ...offline })
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
    serviceWorkers: 'block',
  })
  const base = server.resolvedUrls.local[0],
    errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => {
    if (/INVALID_|GL_ERROR|WebGL:/.test(m.text())) errors.push(m.text())
  })
  await page.route('**/*', (route) =>
    route.request().url().startsWith(base) ? route.continue() : route.abort(),
  )
  await page.route(base + 'ridge', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<style>body{margin:0}</style><canvas width="1280" height="720"></canvas>',
    }),
  )
  await page.goto(base + 'ridge')
  await page.evaluate(async (forceLDR) => {
    const { Atmosphere } = await import('/src/engine/sky.js')
    const { World } = await import('/src/world/world.js')
    const { massif } = await import('/tests/alpine-profile.js')
    const { Flight } = await import('/src/flight/flight.js')
    const { fleet } = await import('/src/flight/data.js')
    const { mesh, texture } = await import('/src/engine/gl.js')
    const { basis, localGrid } = await import('/src/engine/math.js')
    const canvas = document.querySelector('canvas')
    const gl = canvas.getContext('webgl2', { alpha: false, preserveDrawingBuffer: true })
    if (forceLDR) {
      const get = gl.getExtension.bind(gl)
      gl.getExtension = (name) => (name === 'EXT_color_buffer_float' ? null : get(name))
    }
    const sky = new Atmosphere(gl)
    const grid = localGrid(7.95, 46.6)
    const aircraft = { projectShadow: () => ({ shadowAmount: 0, mask: 3 }) }
    const f = new Flight(fleet[0], { alt: 2860, heading: 0 })
    // A deterministic local test mesh, lit through the production cascades.
    const terrain = massif()
    const pixels = new Uint8ClampedArray(385 * 385 * 4)
    const masks = new Uint8ClampedArray(pixels.length)
    const dry = texture(gl, new ImageData(1, 1))
    const lakes = 2200
    const plane = mesh(gl, terrain.v, terrain.indices, [3, 3])
    for (let i = 0; i < 385 * 385; i++) {
      const k = i * 6
      const y = terrain.v[k + 1],
        ny = terrain.v[k + 4]
      const snow = Math.min(
        1,
        Math.max(0, (y - 2900 + Math.sin(i * 9.75) * 38 + 174 * (ny - 0.5)) / 278),
      )
      const meadow =
        Math.min(1, Math.max(0, (ny - 0.7) * 5)) * Math.min(1, Math.max(0, (2220 - y) / 488))
      const tone = 119 + Math.sin(i * 3.657) * 7 + Math.sin(i * 0.0124) * 5
      pixels.set(
        [
          tone + snow * 71 - meadow * 32,
          tone + snow * 74 + meadow * 3,
          tone + snow * 79 - meadow * 56,
          255,
        ],
        i * 4,
      )
      if (y < lakes) {
        masks.set([255, Math.max(0, 255 - (lakes - y) * 5), 0, 255], i * 4)
        terrain.v[k + 1] = lakes
        terrain.v.set([0, 1, 0], k + 3)
      }
    }
    const tile = {
      x0: -6000,
      z0: -11956,
      w: 12000,
      h: 12000,
      z: 12,
      drawn: -10,
      photoTime: -11,
      terrain,
      gpu: plane,
      tex: texture(gl, new ImageData(pixels, 385, 385)),
      waterTex: dry,
    }
    const wet = {
      ...tile,
      gpu: mesh(gl, terrain.v, terrain.indices, [3, 3]),
      waterTex: texture(gl, new ImageData(masks, 385, 385)),
      water: { id: 'test', fraction: 0.24, level: lakes },
    }
    const world = {
      gl,
      grid,
      draw: World.prototype.draw,
      dry,
      visibleSurface: () => null,
      runway: { x: 50000, z: 0, dx: 0, dz: -1, number: 18, length: 2400, width: 45, apronID: 0 },
    }
    await fetch('/cumulus.bin').then((r) => r.arrayBuffer())
    let tick = 0
    window.scene = (args) => {
      const [weather, hour, alt, yaw, pitch, x, z, water = false, q = 2, moving = false] = args
      const settings = { weather, hour, wind: 6, quality: q, buildings: false }
      const cam = { pos: [x, alt, z], tan: 0.425, aspect: 1280 / 720, ...basis(yaw, pitch) }
      world.drawList = world.casters = [water ? wet : tile]
      const t0 = performance.now()
      const frames = moving ? 21 : 12
      let keep
      for (let i = 0; i < frames; i++) {
        if (moving) cam.pos[0] += 3
        f.pos = cam.pos.slice()
        const u = sky.render(cam, world, settings, f, basis(yaw), aircraft, 7 + tick++ / 60)
        sky.optics.finish(u, q)
        keep = sky.optics.response?.weight
      }
      const line = new Uint8Array(1280 * 4)
      gl.readPixels(0, 290, 1280, 1, gl.RGBA, gl.UNSIGNED_BYTE, line)
      const red = line.filter((_, i) => i % 4 === 0)
      const delta = Math.max(...red) - Math.min(...red)
      return {
        ms: (performance.now() - t0) / frames,
        err: gl.getError(),
        delta,
        keep,
        hdr: sky.optics.response?.hdr,
        mirror: sky.mirror.previous?.level,
      }
    }
  }, process.argv.includes('--ldr'))
  const scenes = {
    ridge: [1, 18.53, 3730, 0, 0.069, 0, 0],
    valley: [4, 15.99, 3540, 0, 0.19, 0, 0],
    sun: [1, 18.85, 4850, -1.93, 0.023, 5440, -8130],
    lake: [1, 16.89, 2300, 0.06, 0.22, 0, 0, true],
    tower: [4, 17.92, 5770, 1.93, 0.085, -500, -1300],
    storm: [5, 18.4, 4140, 2.0, -0.25, 2000, -11150, false, 1],
    moving: [1, 13, 4480, -0.09, -0.17, 500, 0, false, 2, true],
    night: [0, 22, 3760, 0, 0.166, 0, 0],
    economy: [1, 16, 3600, 0, 0.099, 0, 0, false, 0],
    restored: [4, 17.95, 5770, 1.93, 0.085, -500, -1300, false, 2],
    referenz: [4, 17.92, 5770, 1.93, 0.085, -500, -1300, true, 3, true],
  }
  for (const [name, args] of Object.entries(scenes)) {
    const result = await page.evaluate((args) => window.scene(args), args)
    console.log(name, JSON.stringify(result))
    assert.equal(result.err, 0)
    if (process.argv.includes('--ldr')) assert.equal(result.hdr, false)
    if (name === 'economy') assert.equal(result.keep, 0)
    assert.ok(result.delta >= 3)
    if (name === 'lake') assert.equal(result.mirror, 2200)
    if (name === 'moving' || name === 'restored') assert.ok(result.keep > 0.5)
    await page.screenshot({
      path: '.playwright/optics-' + (process.argv.includes('--ldr') ? 'ldr-' : '') + name + '.jpg',
      quality: 94,
    })
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
