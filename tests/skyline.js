// Compare both depth orders against the SAME terrain, sun, camera and cached meshes.
// Change only the arrival envelope between the two samples of each pair.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
mkdirSync('.playwright', { recursive: true })

function sample(gl, target, city, camera, uniforms, run) {
  const { w, h, frame } = target
  if (!target.enabled) throw Error('Missing colour/depth framebuffer')
  const mask = gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT
  if (!run.base) {
    run.base = gl.createFramebuffer()
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, run.base)
    for (const [attachment, format] of [
      [gl.COLOR_ATTACHMENT0, gl.RGBA8],
      [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24],
    ]) {
      const buf = gl.createRenderbuffer()
      gl.bindRenderbuffer(gl.RENDERBUFFER, buf)
      gl.renderbufferStorage(gl.RENDERBUFFER, format, w, h)
      gl.framebufferRenderbuffer(gl.DRAW_FRAMEBUFFER, attachment, gl.RENDERBUFFER, buf)
      run.buffers.push(buf)
    }
    if (gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error('Base incomplete')
    run.rgba = Array.from({ length: 2 }, () => new Uint8Array(w * h * 4))
  }
  const copy = (from, to) => {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to)
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, mask, gl.NEAREST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
  }
  copy(frame, run.base)
  const values = run.tiles.map((t) => t.reveal)
  const frameIndex = run.index
  const measure = (old) => {
    window.legacyDepth = old
    for (let j = 0; j < 2; j++) {
      copy(run.base, frame)
      for (const [i, tile] of run.tiles.entries()) {
        const x = Math.max(0, Math.min(1, (frameIndex + j - run.delay[i]) / 56))
        tile.reveal = x * x * (3 - 2 * x)
      }
      city.draw(camera, uniforms, 1, false, target)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, run.rgba[j])
    }
    const [a, b] = run.rgba
    let count = 0,
      peak = 0,
      energy = 0
    for (let i = 0; i < a.length; i += 4) {
      const diff = Math.max(
        Math.abs(a[i] - b[i]),
        Math.abs(a[i + 1] - b[i + 1]),
        Math.abs(a[i + 2] - b[i + 2]),
      )
      if (diff > 24) count++
      peak = Math.max(peak, diff)
      energy += diff * diff
    }
    return { count, peak, energy }
  }
  run.frames.push({ legacy: measure(true), current: measure(false) })
  copy(run.base, frame)
  run.tiles.forEach((t, i) => (t.reveal = values[i]))
  if (++run.index === run.count) {
    gl.deleteFramebuffer(run.base)
    for (const r of run.buffers) gl.deleteRenderbuffer(r)
    window.result = { w, h, tiles: values.length, frames: run.frames, err: gl.getError() }
    window.run = null
  }
}
const server = await createServer({
  server: { host: '127.0.0.1', port: 4624, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'moving-skyline',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/world/city.js')) {
          assert.ok(src.includes('if (fading.length)'))
          return src
            .replaceAll('if (fading.length)', 'if (fading.length && !window.legacyDepth)')
            .replace(
              '    if (separate) this.roofDepth.merge()',
              '    if(!window.legacyDepth && separate)this.roofDepth.merge()',
            )
            .replace(
              'else resolve(houses)',
              'else resolve(houses); if(window.legacyDepth && separate)this.roofDepth.merge()',
            )
            .replace(
              'uniform float urbanRange,reveal,clipLevel;',
              'flat in vec4 style;uniform float singleDepth;uniform float urbanRange,reveal,clipLevel;',
            )
            .replace(
              'smoothstep(0.,.77,reveal)',
              'smoothstep(.23*style.x*singleDepth,.77+.23*style.x*singleDepth,reveal)',
            )
            .replace(
              'shader.use(uniforms)',
              "shader.use(uniforms);shader.set('singleDepth',+!!window.legacyDepth)",
            )
        }
        if (!id.endsWith('/src/main.js')) return
        const anchor = '  buildings.draw(cam, uniforms, settings.quality, false, sky.optics)'
        assert.ok(src.includes(anchor))
        return (
          src
            .replace(
              anchor,
              `  if(window.run)(${sample.toString()})(gl,sky.optics,buildings,cam,uniforms,window.run)\n` +
                anchor,
            )
            .replace(
              'function cameras(aspect, dt) {',
              `function cameras(aspect, dt) {
      if(window.survey){
        const d=window.run?window.run.index*90*1.38/56:0
        const yaw=-.435
        const cam={...basis(yaw+window.turn,-.165),aspect,tan:.415,pos:[-32+d*Math.sin(yaw),469,-66-d*Math.cos(yaw)]}
        return {cam,dir:cam}
      }`,
            ) +
          `
    window.startSurvey=()=>{
      app.place={...places.find(t=>t.name==='Zürichsee'),lon:8.5434,lat:47.3684,alt:495,heading:335}
      Object.assign(settings,{quality:1,sound:false,wind:0,weather:0,hour:15.2})
      app.still=true;app.reset();app.view=2;app.showcase.update=()=>{}
      app.flight.pos[1]=469
      window.turn=0
      window.survey=true
    }
    window.candidates=()=>Array.from(buildings.tiles.values()).filter(t=>t.reveal>.999&&t.buildings&&t.radius)
    window.readyCount=()=>window.candidates().length
    window.reverse=(yaw,hour)=>{settings.hour=hour;window.turn=yaw}
    window.testArrival=(staggered)=>{
      window.result=null
      const tiles=window.candidates().filter(t=>{
        const [x,y,z]=t.mid
        return Math.hypot(x+32,z+66)<560&&z<0&&z>-510
      })
      const delay=tiles.map(t=>staggered?Math.round(Math.abs(t.mid[0]*7+t.mid[2]*11))%29:0)
      window.run={tiles,delay,frames:[],buffers:[],index:0,count:56+(staggered?28:0)}
    }`
        )
      },
    },
  ],
})
await server.listen()
const context = await chromium.launchPersistentContext('.playwright/skyline-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 800, height: 480 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const p = context.pages()[0]
const errors = []
p.on('pageerror', (e) => {
  errors.push(e.message)
  console.log(e.message)
})
const report = []
try {
  const cdp = await context.newCDPSession(p)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 52,
    downloadThroughput: 4500000,
    uploadThroughput: 1800000,
  })
  await p.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  await p.waitForFunction(() => !!window.startSurvey)
  await p.evaluate(() => window.startSurvey())
  for (const staggered of [false, true])
    for (const hour of [15.2, 21.6]) {
      if (report.length) {
        await p.evaluate((h) => window.reverse(Math.PI, h), hour)
        await p.waitForTimeout(2200)
        await p.evaluate((h) => window.reverse(0, h), hour)
      }
      await p.waitForFunction(() => window.readyCount() >= 80, undefined, { timeout: 50000 })
      await p.waitForTimeout(2400)
      console.log('Geladene Gebäudekacheln', await p.evaluate(() => window.readyCount()))
      await p.evaluate((s) => window.testArrival(s), staggered)
      await p.waitForFunction(() => window.result, undefined, { timeout: 65000 })
      const result = await p.evaluate(() => window.result)
      assert.equal(result.err, 0)
      assert.ok(result.tiles > 0)
      const stats = (key) => {
        const frames = result.frames.map((r) => r[key])
        return {
          maxPixels: Math.max(...frames.map((r) => r.count)),
          totalPixels: frames.reduce((s, r) => s + r.count, 0),
          peak: Math.max(...frames.map((r) => r.peak)),
          energy: frames.reduce((s, r) => s + r.energy, 0),
        }
      }
      const summary = {
        hour,
        staggered,
        tiles: result.tiles,
        legacy: stats('legacy'),
        current: stats('current'),
      }
      report.push({ ...result, ...summary })
      console.log(summary)
      writeFileSync('.playwright/skyline.json', JSON.stringify(report, null, 2))
    }
  assert.deepEqual(errors, [])
  for (const s of report) {
    assert.ok(s.legacy.totalPixels > 0)
    assert.ok(s.current.totalPixels < s.legacy.totalPixels)
    assert.ok(s.current.maxPixels <= s.legacy.maxPixels)
  }
} finally {
  await context.close()
  await server.close()
}
