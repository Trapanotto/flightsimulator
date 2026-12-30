// Local WebGL fixture with a flat test surface. No geodata request is allowed.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline } from './offline.js'

assert.ok(offline.proxy, 'Run with --profile')
mkdirSync('.playwright/living', { recursive: true })
const server = await createServer({
  cacheDir: 'node_modules/.vite-living',
  server: { host: '127.0.0.1', port: 4867, strictPort: true, hmr: false },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'msedge', headless: true, ...offline })
  const page = await browser.newPage({
    viewport: { width: 1120, height: 630 },
    serviceWorkers: 'block',
  })
  const base = server.resolvedUrls.local[0]
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (/GL_INVALID|GL_ERROR|WebGL:/.test(m.text())) errors.push(m.text())
  })
  await page.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()))
  await page.route(base + 'life', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<body style="margin:0"><canvas width="1120" height="630"></canvas></body>',
    }),
  )
  await page.goto(base + 'life')
  await page.evaluate(async () => {
    const { Atmosphere, viewGLSL } = await import('/src/engine/sky.js')
    const { SurfaceTraffic } = await import('/src/world/vehicles.js')
    const { railTrack, railway, pastures, monuments, serviceCars } =
      await import('/src/world/living-motion.js')
    const { routePoint } = await import('/src/world/routes.js')
    const { runway } = await import('/src/world/runway.js')
    const { program } = await import('/src/engine/gl.js')
    const { basis, cameraMatrix, localGrid } = await import('/src/engine/math.js')
    const { lighting } = await import('/src/engine/weather.js')
    const { riverFrame } = await import('/src/world/limmat.js')
    const gl = document
      .querySelector('canvas')
      .getContext('webgl2', { alpha: false, preserveDrawingBuffer: true })
    const sky = new Atmosphere(gl)
    const street = new SurfaceTraffic(gl)
    await street.network.ready
    const ground = program(
      gl,
      viewGLSL +
        `
      uniform float base;
      out vec3 v;
      void main(){
        vec2 xz=vec2(gl_VertexID%2,gl_VertexID/2)*9000.-4500.;
        v=vec3(xz.x,base-eye.y,xz.y);
        gl_Position=project(v,1.,99000.);
      }`,
      viewGLSL +
        `
      in vec3 v;
      uniform vec3 tint;
      uniform float water;
      out vec4 frag;
      void main(){
        vec3 p=v+eye;
        float t=.75+.46*noise3(p*.03)+.25*noise3(p*.45)+.2*noise3(p*2.33);
        vec3 c=tint*t*light;
        frag=vec4(mix(c,airColor(normalize(v)),smoothstep(43.,2600.,length(v))),1.-water);
      }`,
    )
    window.living = (type, time, hour, off) => {
      const monument = monuments.find((r) => r[0] === type)
      const water = ['jet', 'chapel', 'bridgeTower', 'ferry', 'river'].includes(type)
      const [lon, lat] = monument
        ? monument.slice(1, 3)
        : type === 'rail'
          ? railway[0][1][2]
          : type === 'service'
            ? [7.490825, 46.91931]
            : type === 'ferry'
              ? [8.5459, 47.346]
              : type === 'river'
                ? [8.54251, 47.3696]
                : pastures[0]
      const grid = localGrid(lon, lat)
      const base = monument?.[4] ?? (water ? 405.94 : 480)
      const world = {
        grid,
        loaded: 1,
        elevation: () => ({ h: base, z: 16 }),
        runway: type === 'service' ? runway(grid, 'LSZB') : null,
      }
      let x = 0,
        z = 0,
        y = 0
      let dist = 24,
        height = 6,
        heading = 0.11
      if (type === 'rail') {
        const track = railTrack(grid, railway[0])
        ;[x, z] = routePoint(track, track.length * 0.5 + 21)
        dist = 48
        height = 10
        heading = -0.63
      } else if (type === 'cow') {
        height = 3.6
        dist = 17
        heading = 0.16
      } else if (type === 'bird') {
        height = 119
        dist = 128
        y = 95
        heading = 0.32
      } else if (type === 'jet') {
        height = 90
        dist = 222
        y = 63
      } else if (type === 'river') {
        height = 5.3
        dist = 15
      } else if (type === 'service') {
        const a = serviceCars(world.runway, 0)[0]
        x = a.x
        z = a.z
        height = 3.2
        dist = 13
        heading = 0.52
      } else if (type === 'ferry') {
        street.network.update(
          world,
          { pos: [0, base + 15, 0], f: [0, 0, -1] },
          { ships: true, roadTraffic: false, quality: 2 },
          time,
        )
        const first = street.network.vehicles.find((v) => v.ship)
        if (first) {
          x = first.x
          z = first.z
        }
        height = 14
        dist = 83
        heading = 0.86
      } else if (monument) {
        height = type === 'tower' ? 105 : 39
        dist = type === 'tower' ? 210 : 129
        y = type === 'tower' ? 61 : 15
        heading = -0.31
      }
      const cam = {
        pos: [x - Math.sin(heading) * dist, base + height, z + Math.cos(heading) * dist],
        tan: 0.407,
        aspect: 1120 / 630,
        ...basis(heading, -Math.atan2(height - y, dist)),
      }
      const settings = {
        quality: 2,
        weather: 1,
        hour,
        wind: 3,
        buildings: !off,
        traffic: !off,
        ships: !off,
        roadTraffic: !off && type === 'rail',
      }
      const l = lighting(settings, base)
      const frame = riverFrame(grid)
      const u = {
        ...l,
        ...sky.sunMaps.update({ casters: [], grid }, null, cam, settings, l.sun, base),
        time,
        eye: cam.pos,
        lens: [cam.tan * cam.aspect, cam.tan],
        view: cameraMatrix(cam),
        viewport: [1120, 630],
        frontMap: 21,
        frontMotion: sky.weatherMap.state(settings, time, cam.pos),
        noiseTex: 1,
        cloudTex: 9,
        skyMap: 5,
        rangeMap: 10,
        shadowColumns: 24,
        environmentMap: 28,
        mistMap: 5,
        mistRange: 10,
        surfaceMaps: 27,
        environmentPower: 0,
        columnPlane: [0, 0, 0, 0],
        columnWind: [0, 0],
        waterLine: -12000,
        frame: 1,
        mirrorLevel: -99999,
        streamOrigin: [frame.x, frame.z, frame.k],
        surfaceWind: [0.98, 0.2],
        hdrSky: sky.optics.response.hdr,
      }
      for (let i = 0; i < 3; i++) sky.layers.render({ ...u, frame: i }, 560, 315, type + hour)
      sky.optics.begin(1120, 630, 2, u, type + hour + time)
      gl.viewport(0, 0, 1120, 630)
      gl.disable(gl.DEPTH_TEST)
      sky.backdrop.use(u)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.enable(gl.DEPTH_TEST)
      ground.use({
        ...u,
        water: +water,
        base,
        tint: water
          ? [0.079, 0.209, 0.297]
          : type === 'service'
            ? [0.34, 0.34, 0.34]
            : [0.317, 0.395, 0.197],
      })
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      street.draw(world, cam, settings, u)
      sky.optics.finish(u, 2)
      const row = new Uint8Array(1120 * 4)
      gl.readPixels(0, 310, 1120, 1, gl.RGBA, gl.UNSIGNED_BYTE, row)
      return {
        error: gl.getError(),
        actors: street.stats,
        boats: street.boats,
        n: new Set(row.filter((_, i) => i % 4 === 1)).size,
      }
    }
  })
  const scenes = [
    ['rail', 0, 15, true],
    ['rail', 0, 15],
    ['rail', 10, 21],
    ['cow', 2, 15],
    ['bird', 2, 15],
    ['service', 0, 15],
    ['service', 0, 21],
    ['jet', 5, 17],
    ['palace', 0, 17],
    ['tower', 0, 17],
    ['sphinx', 0, 15],
    ['chapel', 0, 15],
    ['river', 2, 15],
    ['river', 4, 15],
    ['ferry', 2, 16],
  ]
  for (const scene of scenes) {
    if (process.env.LIFE && !process.env.LIFE.split(',').includes(scene[0])) continue
    const report = await page.evaluate((args) => window.living(...args), scene)
    console.log(scene, report)
    assert.equal(report.error, 0)
    assert.ok(report.n >= 4)
    if (scene[3]) assert.deepEqual(report.actors, {})
    else if (scene[0] === 'rail')
      assert.ok(report.actors.rails > 40 && report.actors.express >= 2 && report.actors.walk > 1)
    else if (scene[0] === 'service') assert.ok(report.actors.follow)
    else if (scene[0] === 'ferry') assert.ok(report.boats > 0)
    else if (scene[0] !== 'river') assert.ok(report.actors[scene[0]] > 0, scene[0])
    await page.screenshot({ path: '.playwright/living/' + scene.join('-') + '.jpg', quality: 94 })
    assert.deepEqual(errors, [])
  }
} finally {
  await browser?.close()
  await server.close()
}
