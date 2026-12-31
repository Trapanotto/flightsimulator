import { previewCoverage } from '../flight/preview-coverage.js'
import { easeProgress, loadFraction } from './load-progress.js'

const indicator = document.getElementById('startup')
const progress = indicator.querySelector('progress')
const percent = indicator.querySelector('.percent')
const status = indicator.querySelector('[role=status]')
const menu = document.getElementById('hangar')
let failed = false
let blocked = false
let graphics = 0
let coverage = 0
let shown = 0
let painted = 0
let lastYield = 0

function report(label, state = 'loading') {
  if (failed) return
  const now = performance.now()
  shown = easeProgress(
    shown,
    100 * loadFraction(graphics, coverage),
    Math.min(0.5, (now - painted) / 1000),
  )
  painted = now
  const value = Math.floor(shown)
  if (progress.value !== value) {
    progress.value = value
    percent.textContent = value + ' %'
  }
  if (status.textContent !== label) status.textContent = label
  if (indicator.dataset.state !== state) indicator.dataset.state = state
}

export function prepare(fraction, label = 'Grafik wird vorbereitet') {
  graphics = fraction
  // A warning stays while the remaining shaders are compiled.
  if (blocked) report('Geodaten eingeschränkt', 'warning')
  else report(label)
  const now = performance.now()
  if (fraction < 1 && now - lastYield < 6) return Promise.resolve()
  lastYield = now
  // Keep the selection usable between shader batches.
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
}

export function selectRegion() {
  coverage = 0
  shown = Math.min(shown, 100 * loadFraction(graphics, 0))
  report('Startgebiet wird geladen')
}

export function menuProgress(world, lod, now) {
  const current = previewCoverage(world, lod, now)
  coverage = current.ready ? 1 : Math.min(0.97, Math.max(coverage, current.fraction))
  blocked = !!world.blocked
  if (blocked) report('Geodaten eingeschränkt', 'warning')
  else if (graphics < 1) report('Grafik wird vorbereitet')
  else if (current.ready) report('Startgebiet bereit', 'ready')
  else if (world.stream.cooldown) report('Geodienst pausiert', 'warning')
  else report(current.ground ? 'Luftbilder werden geladen' : 'Gelände wird geladen')
  return graphics === 1 && current.ready
}

export function startupError(message) {
  failed = true
  menu.inert = true
  indicator.hidden = true
  const error = document.getElementById('error')
  const link = document.createElement('a')
  link.href = ''
  link.textContent = 'Erneut laden'
  error.replaceChildren(message, link)
  error.hidden = false
}
export function moduleError(error) {
  console.error(error)
  if (!failed) startupError('Der Simulator konnte nicht gestartet werden.')
}
