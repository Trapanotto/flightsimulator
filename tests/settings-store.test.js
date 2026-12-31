import test from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_KEY, createSettings, loadSettings, saveSettings } from '../src/ui/settings-store.js'
import { DEFAULT_KEYBINDS } from '../src/flight/gamepad.js'

function withMocks(fn) {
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
    fn(store)
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage
    else Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prevStorage })
    if (prevMatch === undefined) delete globalThis.matchMedia
    else Object.defineProperty(globalThis, 'matchMedia', { configurable: true, value: prevMatch })
  }
}

test('SettingsStore · save/load roundtrip preserves user preferences and custom keybinds', () => {
  withMocks((store) => {
    const s = createSettings(() => 'falcon', false)
    s.quality = 2
    s.failureMode = 'realistic'
    s.volume = 0.42
    s.timeCycle = true
    s.keybinds = { ...DEFAULT_KEYBINDS, brake: 'KeyX' }
    saveSettings(s)
    assert.ok(store.has(SETTINGS_KEY))

    const loaded = createSettings(() => 'falcon', false)
    assert.equal(loaded.quality, 2)
    assert.equal(loaded.failureMode, 'realistic')
    assert.equal(loaded.volume, 0.42)
    assert.equal(loaded.timeCycle, true)
    assert.equal(loaded.keybinds.brake, 'KeyX')
    assert.equal(loaded.keybinds.rollLeft, DEFAULT_KEYBINDS.rollLeft)
  })
})

test('SettingsStore · migrates legacy assist flag and ignores corrupt JSON', () => {
  withMocks((store) => {
    store.set(
      SETTINGS_KEY,
      JSON.stringify({ quality: 1, assist: false, adaptive: false, keybinds: { brake: '' } }),
    )
    const migrated = createSettings(() => 'falcon', false)
    assert.equal(migrated.wingAssist, false)
    assert.equal(migrated.rotorAssist, false)
    // Legacy entries without `pacing` keep adaptive default true.
    assert.equal(migrated.adaptive, true)
    assert.equal(migrated.keybinds.brake, DEFAULT_KEYBINDS.brake)

    store.set(SETTINGS_KEY, '{not-valid-json')
    const safe = loadSettings(createSettings(() => 'sport', false))
    assert.equal(safe.quality, 1)
  })
})

test('SettingsStore · persists valid hudMode and migrates legacy defaults to minimal UI', () => {
  withMocks((store) => {
    const s = createSettings(() => 'falcon', false)
    assert.equal(s.hudMode, 'compact')
    assert.equal(s.minimap, false)
    s.hudMode = 'full'
    s.minimap = true
    saveSettings(s)
    const reloaded = createSettings(() => 'falcon', false)
    assert.equal(reloaded.hudMode, 'full')
    assert.equal(reloaded.minimap, true)

    s.hudMode = 'off'
    saveSettings(s)
    assert.equal(createSettings(() => 'falcon', false).hudMode, 'off')

    store.set(SETTINGS_KEY, JSON.stringify({ pacing: 2, minimalUi: 1, quality: 1, hudMode: 'bogus' }))
    assert.equal(createSettings(() => 'falcon', false).hudMode, 'compact')

    // One-time migration: pre-minimalUi entries reset hudMode and minimap to clean defaults.
    store.set(SETTINGS_KEY, JSON.stringify({ pacing: 2, quality: 1, hudMode: 'full', minimap: true }))
    const migrated = createSettings(() => 'falcon', false)
    assert.equal(migrated.hudMode, 'compact')
    assert.equal(migrated.minimap, false)
  })
})

test('SettingsStore · persists valid livery variants per aircraft and sanitizes invalid entries', () => {
  withMocks((store) => {
    const s = createSettings(() => 'heli', false)
    assert.deepEqual(s.liveries, {})
    s.liveries = { heli: 1, liner: 2, falcon: 0 }
    saveSettings(s)
    assert.deepEqual(createSettings(() => 'heli', false).liveries, { heli: 1, liner: 2, falcon: 0 })

    store.set(
      SETTINGS_KEY,
      JSON.stringify({
        pacing: 2,
        quality: 1,
        liveries: { heli: 2, bad: 9, neg: -1, str: '1' },
      }),
    )
    assert.deepEqual(createSettings(() => 'heli', false).liveries, { heli: 2 })
  })
})

test('SettingsStore · weak/mobile devices default to power-saving graphics and traffic off', () => {
  withMocks(() => {
    const s = createSettings(() => 'falcon', true)
    assert.equal(s.quality, 0)
    assert.equal(s.motionBlur, false)
    assert.equal(s.roadTraffic, false)
    assert.equal(s.ships, false)
  })
})
