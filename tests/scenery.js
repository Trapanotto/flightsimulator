import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4285, strictPort: false, hmr: false },
  plugins: [
    {
      name: 'scenery',
      enforce: 'pre',
      transform(src, id) {
        if (!id.endsWith('/src/main.js')) return
        return (
          src.replace(
            'function cameras(aspect, dt) {',
            `function cameras(aspect, dt) {
 if(window.testAngle){
   const dir=basis(app.flight.heading)
   const [heading,pitch]=window.testAngle
   const cam={...basis(heading,pitch),aspect,tan:.46,pos:app.flight.pos}
   return {cam,dir}
 }
 `,
          ) +
          `
 window.sceneOptions=([alt,hour,weather,quality=1,offset=0])=>{
  const runway=alt===0
  app.place=places.find(p=>p.name===(runway?'Zürich':'Brienzersee'))
  app.start=runway?1:0;app.still=true;app.reset()
  Object.assign(settings,{hour,weather,quality,sound:false,wind:2})
  app.view=2
  if(alt)app.flight.pos[1]=563.78+alt
  window.testAngle=[app.flight.heading+offset,-.019-Math.atan(alt/4350)]
  window.viewStamp=performance.now()
 }
 window.stats=()=>({surface:world.visibleSurface(app.flight.pos)?.h,aircraft:app.flight.pos[1],loaded:world.loaded,tiles:world.drawList.length,masks:world.drawList.filter(t=>t.waterTex).length,level:sky.mirror.previous?.level,
 shadows:sky.sunMaps.maps.map(m=>m.size),grass:lights.detail.count,err:gl.getError(),z:app.lod})
 `
        )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('.playwright/scenery-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1190, height: 724 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const page = browser.pages()[0],
  errors = []
page.on('pageerror', (e) => {
  console.log(e)
  errors.push(e.message)
})
page.on('console', (m) => {
  if (/INVALID_OPERATION|GL_INVALID|WebGL:/.test(m.text())) errors.push(m.text())
})
try {
  await page.goto(server.resolvedUrls.local[0])
  await page.waitForFunction(() => !!window.sceneOptions)
  await page.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  async function see(alt, hr, wx, quality = 1, offset = 0) {
    await page.evaluate((args) => window.sceneOptions(args), [alt, hr, wx, quality, offset])
    await page.waitForFunction((a) => (a ? window.stats().masks > 0 : window.stats().grass > 0), alt, {
      timeout: 20000,
    })
    await page.waitForTimeout(hr === 13 ? (alt === 30 || alt === 0 ? 5650 : 1800) : 915)
    const stats = await page.evaluate(() => window.stats())
    console.log(alt, hr, wx, quality, stats.loaded, stats.level, stats.shadows)
    if (alt && quality) assert.ok(Math.abs(stats.level - 563.78) < 0.05)
    assert.ok(quality ? stats.shadows[0] > 1000 : stats.shadows[0] === 1)
    assert.equal(stats.err, 0)
    if (!alt)
      assert.ok(stats.aircraft >= stats.surface - 0.02, 'Pistenhöhe und Flugzeug müssen übereinstimmen')
    await page.screenshot({
      path: '.playwright/scene-' + [alt, hr, wx, quality].join('-') + '.jpg',
      quality: 94,
    })
  }
  for (const alt of [30, 200, 1200]) {
    await see(alt, 13, 0)
    await see(alt, 18.75, 4)
    await see(alt, 12, 3)
  }
  await see(200, 14, 1, 0, 0.25)
  await see(200, 14, 1, 2, -0.31)
  await see(0, 13, 0)
  await see(0, 19, 3)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
