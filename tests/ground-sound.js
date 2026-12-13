import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4372, strictPort: true, hmr: false },
})
await server.listen()
const context = await chromium.launchPersistentContext('', {
  channel: 'msedge',
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
  viewport: { width: 1280, height: 780 },
})
const p = context.pages()[0],
  errors = []
p.on('pageerror', (e) => {
  console.error(e)
  errors.push(e.message)
})
p.on('console', (m) => {
  if (/CONTEXT_LOST|GL_INVALID|INVALID_OPERATION|WebGL:|Shader/.test(m.text())) {
    console.error(m.text())
    errors.push(m.text())
  }
})
await p.addInitScript(() => {
  window.historyFrames = []
  window.AudioWorkletNode = class extends AudioWorkletNode {
    constructor(...args) {
      super(...args)
      this.addEventListener('processorerror', () => (window.failed = true))
      const send = this.port.postMessage.bind(this.port)
      this.port.postMessage = (message) => {
        window.historyFrames.push(message)
        send(message)
      }
    }
  }
  window.AudioContext = class extends AudioContext {
    createDynamicsCompressor() {
      const compressor = super.createDynamicsCompressor()
      const meter = this.createAnalyser()
      meter.fftSize = 4096
      compressor.connect(meter)
      window.level = () => {
        const data = new Float32Array(4096)
        meter.getFloatTimeDomainData(data)
        return {
          peak: Math.max(...data.map(Math.abs)),
          rms: Math.sqrt(data.reduce((s, x) => s + x * x, 0) / data.length),
        }
      }
      return compressor
    }
  }
})
const key = (k) => p.keyboard.press(k),
  wait = (t) => p.waitForTimeout(t)
const snapshot = async (name, ms) => {
  await wait(ms)
  const data = await p.evaluate(() => {
    const frames = window.historyFrames.splice(0)
    const events = frames.flatMap((f) => f.events).map((e) => e.type)
    const packet = frames.at(-1)
    return {
      events,
      inside: packet?.inside,
      shaft: packet?.shaft,
      hatch: packet?.hatch,
      roll: packet?.roll,
      flap: frames.some((f) => f.flapDrive),
      brake: frames.some((f) => f.brake),
      failed: window.failed,
      ...window.level(),
    }
  })
  console.log(name, data)
  assert.ok(!data.failed && data.peak < 1)
  return data
}
try {
  await p.goto(server.resolvedUrls.local[0])
  await p.click('#start')
  await p.getByRole('button', { name: /^Vorfeld Zürich/ }).click()
  await p.click('#fly')
  await p.waitForSelector('#checklist')
  const cold = await snapshot('Standplatz', 1200)
  assert.ok(cold.inside === 1 && cold.shaft === 0)
  await key('u')
  const walk = await snapshot('Aussen', 4780)
  assert.equal(walk.hatch, 1)
  assert.ok(walk.events.includes('step') && walk.events.includes('latch') && walk.rms > cold.rms)
  await key('e')
  const shut = await snapshot('Tür', 1140)
  assert.equal(shut.hatch, 0)
  assert.ok(shut.events.includes('stop') && shut.events.includes('latch'))
  await key('u')
  await p.waitForSelector('#checklist')
  for (const k of ['1', '2', '3']) await key(k)
  const crank = await snapshot('Anlasser', 1700)
  const idle = await snapshot('Leerlauf', 2510)
  assert.ok(idle.shaft > crank.shaft && idle.rms > 0.006)
  await key('f')
  const flap = await snapshot('Klappe', 600)
  assert.ok(flap.flap)
  await key('8')
  await p.keyboard.down('w')
  await wait(1540)
  await p.keyboard.up('w')
  const drive = await snapshot('Rollen', 1860)
  assert.ok(drive.roll > 0 && drive.shaft > idle.shaft && drive.rms > cold.rms)
  await p.keyboard.down('b')
  const brake = await snapshot('Bremsen', 452)
  await p.keyboard.up('b')
  assert.ok(brake.brake)
  await key('o')
  const muted = await snapshot('Stumm', 828)
  assert.ok(muted.peak < 0.0001)
  assert.deepEqual(errors, [])
  writeFileSync(
    '.playwright/ground-sound.json',
    JSON.stringify({ cold, walk, shut, crank, idle, flap, drive, brake, muted }, null, 2),
  )
} finally {
  await context.close()
  await server.close()
}
