import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// Test both GPU cloud decks and their temporal reconstruction without fetching terrain.
const server = await createServer({
  cacheDir: 'node_modules/.vite-skytest',
  server: { host: '127.0.0.1', port: 4698, hmr: false, strictPort: true },
})
await server.listen()
mkdirSync('.playwright', { recursive: true })
let browser
try {
  browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
    args: [
      '--disable-background-networking',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  const page = await browser.newPage({
    viewport: { width: 1040, height: 528 },
    serviceWorkers: 'block',
  })
  const base = server.resolvedUrls.local[0],
    errors = []
  await page.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()))
  await page.route(base + 'test-sky', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<body style="margin:0"><canvas width="1040" height="528"></canvas></body>',
    }),
  )
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (/error|WebGL:|GL_INVALID/i.test(m.text())) errors.push(m.text())
  })
  await page.goto(base + 'test-sky')
  await page.evaluate(async () => {
    const { Atmosphere } = await import('/src/engine/sky.js')
    const { lighting } = await import('/src/engine/weather.js')
    const { basis, cameraMatrix } = await import('/src/engine/math.js')
    const gl = document
      .querySelector('canvas')
      .getContext('webgl2', { alpha: false, preserveDrawingBuffer: true })
    // Hold the camera still until the production 128³ volume has replaced the fallback texture.
    const original = gl.texImage3D.bind(gl)
    let done
    const loaded = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Wolkenvolumen fehlt')), 12000)
      done = () => {
        clearTimeout(timeout)
        resolve()
      }
    })
    gl.texImage3D = (...args) => {
      original(...args)
      if (args[3] === 128) done()
    }
    const sky = new Atmosphere(gl)
    await loaded
    gl.texImage3D = original
    const width = gl.drawingBufferWidth,
      height = gl.drawingBufferHeight
    window.render = ([name, heading, pitch, altitude, weather, hour, tan = 0.39, quality = 1]) => {
      const settings = { weather, hour, quality, wind: 3 },
        scale = [0.48, 0.675, 0.88][quality]
      const eye = [0, altitude, 0]
      const start = performance.now()
      const frames = 12
      let previous
      for (let frame = 0; frame < frames; frame++) {
        const time = 12 + frame / 60
        const u = {
          ...lighting(settings, 424),
          eye,
          time,
          frame,
          view: cameraMatrix(basis((heading * Math.PI) / 180, pitch)),
          lens: [(tan * width) / height, tan],
          skyMap: 5,
          rangeMap: 10,
          frontMap: 21,
          waterLine: -12000,
          cloudTex: 9,
          noiseTex: 1,
          frontMotion: sky.weatherMap.state(settings, time, eye),
          frontOrigin: sky.weatherMap.origin ?? [0, 0],
        }
        sky.layers.render(u, Math.round(width * scale), Math.round(height * scale), name)
        gl.viewport(0, 0, width, height)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        sky.backdrop.use(u)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        if (frame === frames - 2) {
          previous = new Uint8Array(4 * width * height)
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, previous)
        }
      }
      const data = new Uint8Array(4 * width * height)
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data)
      const w = sky.layers.w,
        h = sky.layers.h
      const volume = new Uint8Array(w * h * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, sky.layers.history.frame)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, volume)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      let opacity = 0,
        flicker = 0
      for (let i = 3; i < volume.length; i += 4) opacity += volume[i] / 255
      let min = 255,
        max = 0
      for (let i = 0; i < data.length; i += 4) {
        min = Math.min(min, data[i])
        max = Math.max(max, data[i])
        flicker += Math.abs(data[i] - previous[i])
      }
      return {
        min,
        max,
        coverage: opacity / (w * h),
        flicker: flicker / (width * height),
        ms: Math.round((performance.now() - start) / frames),
        err: gl.getError(),
      }
    }
  })
  for (const args of [
    ['runway', 155, 0.12, 430, 1, 18.75, 0.217],
    ['alps', 151, 0.345, 2510, 1, 16.5, 0.39, 2],
    ['tower', 186, 0.29, 3210, 4, 17.5],
    ['evening', 151, 0.34, 2510, 1, 18.75],
    ['low', 111, 0.029, 1740, 2, 7.25, 0.39, 0],
    ['sun', 291, 0.275, 1240, 1, 19.75],
    ['clear', 151, 0.1, 2500, 0, 14],
    ['night', 280, 0.2, 2510, 1, 22.5],
    ['storm', 236, 0.14, 1540, 5, 16],
    ['front', 55, 0.07, 1490, 6, 15],
    ['rain', 240, 0.175, 1260, 3, 11],
  ]) {
    const n = args[0]

    const result = await page.evaluate((args) => window.render(args), args)
    console.log(n, result)
    assert.equal(result.err, 0)
    assert.ok(result.max - result.min > 20)
    assert.ok(result.flicker < 3, 'Temporal instability: ' + n)
    if (n === 'clear') assert.equal(result.coverage, 0)
    else assert.ok(result.coverage > 0.003, 'Missing clouds: ' + n)
    // Static preset thumbnails use the simulator's own sky, including its
    // temporal resolve. The start screen doesn't have to run a WebGL scene.
    if (
      process.argv.includes('--previews') &&
      ['clear', 'alps', 'low', 'rain', 'tower', 'storm', 'front'].includes(n)
    ) {
      const pixels = await page.evaluate(() => {
        const surface = document.createElement('canvas')
        surface.width = 400
        surface.height = 196
        const ctx = surface.getContext('2d')
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(document.querySelector('canvas'), 0, 0, surface.width, surface.height)
        return surface.toDataURL('image/webp', 0.88).split(',')[1]
      })
      mkdirSync('public/weather', { recursive: true })
      writeFileSync('public/weather/' + n + '.webp', Buffer.from(pixels, 'base64'))
    }
    await page.screenshot({
      path: '.playwright/sky-' + (process.env.PREFIX || '') + n + '.jpg',
      quality: 97,
    })
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
