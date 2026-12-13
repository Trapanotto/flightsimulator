import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
// Fixed inspection angles are injected only into this test server.
const server = await createServer({
  server: { host: '127.0.0.1', port: 4186, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'inspection',
      enforce: 'pre',
      transform(source, id) {
        if (!id.endsWith('/src/main.js')) return
        return (
          source.replace(
            'function cameras(aspect, dt) {',
            `function cameras(aspect, dt) {
      if(window.pose){
       const [anchor,heading,pitch,distance,tan]=window.pose
       const dir=basis(app.flight.heading)
       const cam={...basis(app.flight.heading+heading,pitch),aspect,tan}
       cam.pos=sub(add(app.flight.pos,orient(dir,anchor)),mul(cam.f,distance))
       return {cam,dir}
      }
   `,
          ) +
          `
      window.inspectAirframe=([index,...pose])=>{
       app.spec=fleet[index];app.still=true;app.reset()
       app.flight.gearPos=pose[0][1]<-1&&index===0?1:0
       app.flight.systems.nav=true
       app.flight.systems.spool=.8
       settings.quality=1;settings.traffic=false
       window.pose=pose
       return gl.getParameter(gl.SAMPLES)
      }
   `
        )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('.playwright/inspection-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1080, height: 660 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const page = browser.pages()[0],
  errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => {
  if (/GL_INVALID|INVALID_OPERATION|WebGL:/.test(m.text())) errors.push(m.text())
})
try {
  await page.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype
    const bind = proto.bindTexture,
      discard = proto.deleteTexture
    const removed = new WeakSet()
    proto.deleteTexture = function (t) {
      if (t) removed.add(t)
      return discard.call(this, t)
    }
    proto.bindTexture = function (k, t) {
      if (t && removed.has(t)) throw new Error('Freigegebene Textur: ' + new Error().stack)
      return bind.call(this, k, t)
    }
  })
  await page.goto('http://127.0.0.1:4186')
  await page.waitForSelector('#load', { state: 'hidden' })
  await page.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  const look = async (name, ...args) => {
    const samples = await page.evaluate((args) => window.inspectAirframe(args), args)
    await page.waitForTimeout(1150)
    await page.screenshot({ path: '.playwright/' + name + '.jpg', quality: 96 })
    if (name === 'cross' || name === 'fin') {
      const png = await page.screenshot()
      const [w, h] = await page.evaluate(
        async ([bytes, x, y]) => {
          const img = new Image()
          img.src = 'data:image/png;base64,' + bytes
          await img.decode()
          const ctx = new OffscreenCanvas(img.width, img.height).getContext('2d')
          ctx.drawImage(img, 0, 0)
          const pixels = ctx.getImageData(0, 0, img.width, img.height).data
          const white = (delta) => {
            const i = 4 * (y * img.width + x + delta)
            return pixels[i + 1] > 122 && pixels[i + 2] > 132 && pixels[i + 1] > 0.82 * pixels[i]
          }
          const measure = (stride) => {
            let lo = 0,
              hi = 0
            while (white((lo - 1) * stride)) lo--
            while (white((hi + 1) * stride)) hi++
            return hi - lo + 1
          }
          return [measure(1), measure(img.width)]
        },
        [png.toString('base64'), name === 'cross' ? 492 : 438, 309],
      )
      console.log('Schweizerkreuz', name, w, h, 'px')
      assert.ok(w > 160 && Math.abs(w - h) <= w * 0.018)
    }
    console.log(name, 'MSAA', samples)
  }
  await look('wing', 0, [5.67, 0.07, -0.26], -2.44, -0.36, 3.8, 0.21)
  await look('cross', 0, [5.434, 0.023, -0.322], 0, -Math.PI / 2, 5, 0.155)
  await look('fin', 0, [0, 0.96, 3.9], -Math.PI / 2, 0, 5, 0.241)
  await look('gear', 0, [1.56, -1.26, 0.387], -1.968, -0.039, 2.51, 0.257)
  await look('nose', 0, [0, 0, -0.52], -2.33, -0.104, 15, 0.303)
  await look('wingtip', 5, [16.19, 1.32, 5.54], -2.57, -0.2, 9, 0.261)
  await look('intake', 5, [4.9, -1.72, -1.28], -2.63, -0.018, 13, 0.267)
  await look('liner', 5, [0, 0, 0], -2.28, -0.121, 51, 0.278)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
