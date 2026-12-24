import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const hook = `
app.place=places.find(t=>t.name===window.loc)
Object.assign(settings,{quality:1,sound:false,weather:1,wind:3,hour:13})
reset()
app.showcase.update=()=>{}
app.view=2
// The menu does not draw the scene.
window.ready=()=>{
 if(graphicsReady)app.state='paused'
 return graphicsReady&&world.ready&&app.lod>=10
}
window.point=([heading,pitch,alt,weather,hour])=>{
 Object.assign(settings,{weather,hour})
 app.flight.pos[1]=alt
 window.direction=basis(heading*Math.PI/180,pitch)
 window.frames=[]
}
window.point(window.preset)
requestAnimationFrame(render)`
const server = await createServer({
  cacheDir: 'node_modules/.vite-weather',
  server: { host: '127.0.0.1', port: 4283, hmr: false, strictPort: true },
  plugins: [
    {
      name: 'weather',
      enforce: 'pre',
      transform(source, id) {
        if (!id.endsWith('/src/main.js')) return
        return source
          .replace(/reset\(\)\s*requestAnimationFrame\(render\)/, hook)
          .replace(
            'function cameras(aspect, dt) {',
            `function cameras(aspect,dt){
       return {cam:{...window.direction,pos:app.flight.pos,aspect,tan:.475},dir:window.direction}
     }
     function originalCameras(aspect,dt){`,
          )
          .replace('  simulate(dt, ts)', '  simulate(dt, ts);now=12;window.frames.push(ts);')
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1280, height: 720 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const page = browser.pages()[0],
  errors = []
if (process.env.DEBUG_GL)
  await page.addInitScript(() => {
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const proto = WebGL2RenderingContext.prototype,
        fn = proto[name]
      let checking = 40
      proto[name] = function (...args) {
        const result = fn.call(this, ...args)
        if (checking-- > 0 && this.getError()) console.warn('probeGL ' + new Error().stack)
        return result
      }
    }
  })
page.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e.message)
})
page.on('console', (m) => {
  if (/GL_INVALID|INVALID_OPERATION|WebGL:|probeGL/.test(m.text())) {
    console.error(m.text())
    errors.push(m.text())
  }
})
try {
  for (const [place, views] of [
    [
      'Interlaken',
      [
        ['cumulus', 151, 0.046, 2510, 1, 16.5],
        ['towers', 186, 0.081, 3210, 4, 17.5],
        ['high', 270, -0.2, 5250, 4, 18.25],
        ['stratus', 101, -0.069, 1740, 2, 7.25],
        ['storm', 236, -0.02, 1540, 5, 16],
        ['night', 290, -0.09, 2160, 1, 22.5],
      ],
    ],
    [
      'Samedan',
      [
        ['valley', 35, -0.1, 2320, 1, 7.15],
        ['clear', 35, -0.09, 2320, 0, 7.15],
        ['rain', 35, -0.09, 1980, 3, 12],
      ],
    ],
  ]) {
    await page.addInitScript(
      ([loc, preset]) => Object.assign(window, { loc, preset }),
      [place, views[0].slice(1)],
    )
    await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
    await page.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
    await page.waitForFunction(() => window.ready?.(), undefined, { timeout: 24000 })
    await page.waitForTimeout(2200)
    for (const [name, ...preset] of views) {
      await page.evaluate((p) => window.point(p), preset)
      await page.waitForTimeout(1150)
      const stats = await page.evaluate(() => {
        const frames = window.frames
          .slice(1)
          .map((t, i) => t - window.frames[i])
          .sort((a, b) => a - b)
        const at = (q) => Math.round(10 * frames[Math.floor(q * frames.length)]) / 10
        const gl = document.querySelector('#scene').getContext('webgl2')
        return {
          n: frames.length,
          median: at(0.5),
          p95: at(0.95),
          loc: window.loc,
          ok: !gl.isContextLost() && !gl.getError(),
        }
      })
      console.log(name, stats)
      assert.equal(stats.loc, place)
      assert.ok(stats.n > 0 && stats.ok)
      await page.screenshot({
        path: '.playwright/weather-' + (process.env.PREFIX || '') + name + '.jpg',
        quality: 95,
      })
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
