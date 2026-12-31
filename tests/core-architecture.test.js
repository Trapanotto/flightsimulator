import test from 'node:test'
import assert from 'node:assert/strict'
import { detectHardwareProfile, highEndGraphics, networkConstrained } from '../src/core/hardware.js'
import {
  MAX_QUALITY,
  QUALITY_NAMES,
  QUALITY_TIERS,
  clampQuality,
  getQualityTier,
} from '../src/core/quality.js'
import { lazyGlInstance, lazyImport, scheduleIdleTask } from '../src/core/module-loader.js'
import { buildLandscapeGLSL } from '../src/engine/landlight.js'
import { buildCloudShader } from '../src/engine/weather.js'
import { renderScale } from '../src/engine/pacing.js'
import { SETTINGS_KEY, createSettings, saveSettings } from '../src/ui/settings-store.js'

function mockGl(renderer, { hdr = true, parallel = true, maxTex = 8192 } = {}) {
  const debugExt = { UNMASKED_RENDERER_WEBGL: 0x9246 }
  return {
    RENDERER: 0x1f01,
    MAX_TEXTURE_SIZE: 0x0d33,
    getExtension(name) {
      if (name === 'WEBGL_debug_renderer_info') return debugExt
      if (name === 'EXT_color_buffer_float') return hdr ? {} : null
      if (name === 'KHR_parallel_shader_compile') return parallel ? {} : null
      return null
    },
    getParameter(pname) {
      if (pname === debugExt.UNMASKED_RENDERER_WEBGL) return renderer
      if (pname === 0x0d33) return maxTex
      return 0
    },
  }
}

test('Hardware · classifies weak, mobile, and high-end GPUs and network constraints', () => {
  assert.equal(highEndGraphics('NVIDIA GeForce RTX 4080'), true)
  assert.equal(highEndGraphics('AMD Radeon RX 7900 XTX'), true)
  assert.equal(highEndGraphics('Apple M4 Max'), true)
  assert.equal(highEndGraphics('Intel(R) UHD Graphics 620'), false)
  assert.equal(highEndGraphics('Mali-G78'), false)

  assert.equal(networkConstrained({ connection: { saveData: true } }), true)
  assert.equal(networkConstrained({ connection: { effectiveType: '2g' } }), true)
  assert.equal(networkConstrained({ connection: { effectiveType: '4g', saveData: false } }), false)
  assert.equal(networkConstrained(null), false)

  const weak = detectHardwareProfile(
    mockGl('Adreno (TM) 650', { hdr: false, parallel: false, maxTex: 4096 }),
    { deviceMemory: 4, hardwareConcurrency: 4, connection: { saveData: true } },
    (q) => q === '(pointer: coarse)',
  )
  assert.equal(weak.mobile, true)
  assert.equal(weak.weakDevice, true)
  assert.equal(weak.highEndGpu, false)
  assert.equal(weak.saveData, true)
  assert.equal(weak.anisotropyCap, 4)
  assert.equal(weak.workerBudget, 1)

  const flagship = detectHardwareProfile(
    mockGl('ANGLE (NVIDIA, NVIDIA GeForce RTX 4090 Direct3D11)'),
    { deviceMemory: 32, hardwareConcurrency: 16, connection: { effectiveType: '4g' } },
    () => false,
  )
  assert.equal(flagship.weakDevice, false)
  assert.equal(flagship.highEndGpu, true)
  assert.equal(flagship.anisotropyCap, 16)
  assert.equal(flagship.workerBudget, 3)
  assert.equal(flagship.hdr, true)
})

test('Quality · four tiers scale monotonically and preserve Tier 0..2 renderScale contracts', () => {
  assert.deepEqual([...QUALITY_NAMES], ['Leistung', 'Hoch', 'Ultra', 'Referenz'])
  assert.equal(MAX_QUALITY, 3)
  assert.equal(clampQuality(-1), 0)
  assert.equal(clampQuality(0), 0)
  assert.equal(clampQuality(1), 1)
  assert.equal(clampQuality(2), 2)
  assert.equal(clampQuality(3), 3)
  assert.equal(clampQuality(99), 3)
  assert.equal(clampQuality(undefined), 0)
  assert.equal(getQualityTier(3).name, 'Referenz')

  for (let i = 1; i < QUALITY_TIERS.length; i++) {
    const prev = QUALITY_TIERS[i - 1]
    const cur = QUALITY_TIERS[i]
    assert.ok(cur.maxWidth > prev.maxWidth, `maxWidth tier ${i}`)
    assert.ok(cur.mobilePixels > prev.mobilePixels, `mobilePixels tier ${i}`)
    assert.ok(cur.cloudSteps > prev.cloudSteps, `cloudSteps tier ${i}`)
    assert.ok(cur.cloudScale > prev.cloudScale, `cloudScale tier ${i}`)
    assert.ok(cur.terrainHorizon > prev.terrainHorizon, `terrainHorizon tier ${i}`)
    assert.ok(cur.cityRange > prev.cityRange, `cityRange tier ${i}`)
    assert.ok(cur.districtHorizon > prev.districtHorizon, `districtHorizon tier ${i}`)
    assert.ok(cur.shadowMainSize >= prev.shadowMainSize, `shadowMainSize tier ${i}`)
    assert.ok(cur.mirrorScale > prev.mirrorScale, `mirrorScale tier ${i}`)
    assert.ok(cur.casStrength >= prev.casStrength, `casStrength tier ${i}`)
  }

  assert.equal(
    renderScale({ width: 2560, height: 1440, density: 1, quality: 1, mobile: false }),
    2240 / 2560,
  )
  assert.equal(
    renderScale({ width: 3840, height: 2160, density: 2, quality: 3, mobile: false }),
    5120 / 3840,
  )
})

test('Shaders · compile-time tier specialization strips shadow samplers on low and adds Tier Max features', () => {
  const lowShadow = buildLandscapeGLSL('low')
  const stdShadow = buildLandscapeGLSL('std')
  const maxShadow = buildLandscapeGLSL('max')
  assert.equal(lowShadow.includes('sampler2DShadow'), false)
  assert.equal(stdShadow.includes('disk[8]'), true)
  assert.equal(maxShadow.includes('disk[12]'), true)

  const lowCloud = buildCloudShader('low')
  const stdCloud = buildCloudShader('std')
  const maxCloud = buildCloudShader('max')
  assert.equal(lowCloud.includes('#define TIER_LOW 1'), true)
  assert.equal(stdCloud.includes('#define TIER_LOW 1'), false)
  assert.equal(stdCloud.includes('#define TIER_MAX 1'), false)
  assert.equal(maxCloud.includes('#define TIER_MAX 1'), true)
  assert.equal(maxCloud.includes('detail2'), true)
})

test('ModuleLoader · lazyImport, lazyGlInstance, and saveData-aware scheduleIdleTask', async () => {
  let imports = 0
  const mod = lazyImport(async () => {
    imports++
    return 42
  })
  assert.equal(mod.value, null)
  const [a, b] = await Promise.all([mod.load(), mod.load()])
  assert.equal(a, 42)
  assert.equal(b, 42)
  assert.equal(imports, 1)
  assert.equal(mod.value, 42)

  class Dummy {
    constructor(gl, tag) {
      this.gl = gl
      this.tag = tag
    }
  }
  const inst = lazyGlInstance({ id: 7 }, async () => Dummy, 'ok')
  assert.equal(inst.ensure(), null)
  await inst.prefetch()
  const built = inst.ensure()
  assert.ok(built instanceof Dummy)
  assert.equal(built.tag, 'ok')
  assert.equal(inst.ensure(), built)

  let ran = false
  const cancel = scheduleIdleTask(
    () => {
      ran = true
    },
    { delayMs: 5, skip: true },
  )
  await new Promise((r) => setTimeout(r, 20))
  cancel()
  assert.equal(ran, false)
})

test('SettingsStore · persists Referenz quality tier 3', () => {
  const store = new Map()
  const prevStorage = globalThis.localStorage
  const prevMatch = globalThis.matchMedia
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
  })
  Object.defineProperty(globalThis, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false }),
  })
  try {
    const s = createSettings(() => 'falcon', false)
    s.quality = 3
    saveSettings(s)
    assert.ok(store.has(SETTINGS_KEY))
    assert.equal(createSettings(() => 'falcon', false).quality, 3)
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage
    else Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prevStorage })
    if (prevMatch === undefined) delete globalThis.matchMedia
    else Object.defineProperty(globalThis, 'matchMedia', { configurable: true, value: prevMatch })
  }
})
