import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { mkdirSync, readdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const server = process.env.URL
  ? null
  : await preview({ preview: { host: '127.0.0.1', port: 4217, strictPort: true } })
const browser = await chromium.launchPersistentContext('.playwright/sound-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1176, height: 742 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const p = browser.pages()[0]
const errors = []
p.on('pageerror', (e) => {
  console.error(e)
  errors.push(e.message)
})
p.on('console', (m) => {
  if (m.type() === 'error' || /GL_INVALID|INVALID_OPERATION|WebGL:/.test(m.text())) {
    console.error(m.text())
    errors.push(m.text())
  }
})
p.setDefaultTimeout(15000)
const key = (k) => p.keyboard.press(k)
const click = (selector) => p.locator(selector).first().click()
const mode = (s) => p.locator('#scene[aria-label^="' + s + '"]').waitFor()
const shot = (name) => p.screenshot({ path: '.playwright/' + name + '.jpg', quality: 94 })
await p.addInitScript(() => {
  localStorage.removeItem('alpine-flight-v1')
  window.AudioWorkletNode = class extends window.AudioWorkletNode {
    constructor(...args) {
      super(...args)
      window.engineNode = args[1]
      this.addEventListener('processorerror', () => (window.failed = true))
    }
  }
  const decoded = new WeakSet()
  window.sampledLoops = 0
  window.AudioContext = class extends window.AudioContext {
    async decodeAudioData(bytes) {
      const buffer = await super.decodeAudioData(bytes)
      decoded.add(buffer)
      return buffer
    }
    createBufferSource() {
      const src = super.createBufferSource()
      const start = src.start.bind(src)
      src.start = (...args) => {
        if (src.loop && decoded.has(src.buffer)) window.sampledLoops++
        start(...args)
      }
      return src
    }
    createDynamicsCompressor() {
      const limiter = super.createDynamicsCompressor()
      const meter = this.createAnalyser()
      meter.fftSize = 4096
      limiter.connect(meter)
      window.readMeter = () => {
        const buf = new Float32Array(4096)
        meter.getFloatTimeDomainData(buf)
        return {
          peak: Math.max(...buf.map(Math.abs)),
          rms: Math.sqrt(buf.reduce((sum, x) => sum + x * x, 0) / 4096),
          node: window.engineNode,
          failed: window.failed,
        }
      }
      return limiter
    }
  }
})
const meter = async () => {
  await p.waitForTimeout(1130)
  const result = await p.evaluate(() => window.readMeter())
  console.log(result)
  assert.equal(result.node, 'alpine-propulsion')
  assert.ok(!result.failed)
  assert.ok(result.peak < 1)
  return result.rms
}
try {
  await p.goto(process.env.URL || 'http://127.0.0.1:4217/')
  await p.waitForSelector('#load', { state: 'hidden' })

  await click('#fly')
  await mode('In der Luft')
  await p.waitForFunction(() => window.sampledLoops >= 3)
  await p.waitForTimeout(1450)
  const exterior = await meter()
  assert.ok(exterior > 0.018)
  await key('c')
  const enclosed = await meter()
  assert.ok(enclosed > 0.009 && enclosed < exterior * 1.08)
  await click('#flightSound')
  assert.ok((await meter()) < 0.0001)
  await key('o')
  assert.ok((await meter()) > 0.01)
  await key('Escape')
  assert.ok((await meter()) < 0.0001)
  await p.getByText('Einstellungen', { exact: true }).click()
  await p.getByText('Klangmischer', { exact: true }).click()
  await p.locator('#slider-volume').fill('0.45')
  await p.locator('#slider-motor').fill('0.55')
  await p.getByText('Fertig', { exact: true }).click()
  await p.getByText('Fertig', { exact: true }).click()
  await p.getByText('Weiterfliegen').click()
  const quiet = await meter()
  assert.ok(quiet > 0.001 && quiet < enclosed)
  // The fallback can mask a broken sample URL. Check every export including
  // aircraft, weather and ground events absent from the default flight.
  const files = readdirSync('public/audio').filter((file) => file.endsWith('.flac'))
  const invalid = await p.evaluate(async (names) => {
    const ctx = new OfflineAudioContext(2, 128, 48000)
    const failed = []
    for (const name of names) {
      const response = await fetch('audio/' + name)
      if (!response.ok) throw Error(name + ' HTTP ' + response.status)
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer())
      for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
        const samples = buffer.getChannelData(ch)
        let peak = 0
        for (const v of samples) peak = Math.max(peak, Math.abs(v))
        if (!(peak > 0.01 && peak < 1)) failed.push({ name, ch, peak })
      }
    }
    return failed
  }, files)
  assert.deepEqual(invalid, [])
  assert.deepEqual(errors, [])
} catch (e) {
  await shot('sound-error')
  console.log(await p.locator('body').innerText())
  throw e
} finally {
  await browser.close()
  await server?.close()
}
