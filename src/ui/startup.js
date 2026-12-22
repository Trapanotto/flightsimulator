import { previewCoverage } from '../flight/preview-coverage.js'

const indicator = document.getElementById('startup')
const progress = indicator.querySelector('progress')
const status = indicator.querySelector('[role=status]')
const menu = document.getElementById('hangar')
let failed = false
let graphics = 0
let coverage = 0

function report(label, state = 'loading') {
  if (failed) return
  const value = Math.round(100 * (0.28 * graphics + 0.72 * coverage))
  if (progress.value !== value) progress.value = value
  if (status.textContent !== label) status.textContent = label
  if (indicator.dataset.state !== state) indicator.dataset.state = state
}

export function prepare(fraction, label = 'Grafik wird vorbereitet') {
  graphics = fraction
  report(label)
  // Keep the selection usable between shader batches.
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
}

export function selectRegion() {
  coverage = 0
  report('Startgebiet wird geladen')
}

export function menuProgress(world, lod, now) {
  const current = previewCoverage(world, lod, now)
  coverage = current.ready ? 1 : Math.min(0.97, Math.max(coverage, current.fraction))
  if (world.blocked) report('Geodaten eingeschränkt', 'warning')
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
