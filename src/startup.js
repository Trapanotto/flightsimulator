import { previewCoverage } from './preview-coverage.js'

let screen = document.getElementById('startup')
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
let firstFrame,
  stableFrame,
  progress = 0

function stage(value, label) {
  if (!screen || screen.classList.contains('failed')) return
  value = Math.max(value, progress)
  if (value === progress && screen.querySelector('[role="status"]').textContent === label) return
  progress = value
  screen.style.setProperty('--loaded', value + '%')
  screen.querySelector('[role="progressbar"]').setAttribute('aria-valuenow', value)
  screen.querySelector('.startup-percent').textContent = value + ' %'
  const status = screen.querySelector('[role="status"]')
  if (status.textContent !== label) status.textContent = label
}

// Shader setup can block the main thread on a cold driver cache. Give the
// browser a chance to paint each completed phase before starting the next.
export function prepare(value, label) {
  stage(value, label)
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
}

export function startupError(message) {
  if (!screen) return
  screen.classList.add('failed')
  screen.querySelector('button').hidden = true
  screen.querySelector('[role="status"]').textContent = message
  screen.querySelector('a').hidden = false
}

export function moduleError(error) {
  console.error(error)
  if (!screen || screen.classList.contains('failed')) return
  startupError('Der Simulator konnte nicht gestartet werden.')
}

function renderError(event) {
  moduleError(event.error)
}
window.addEventListener('error', renderError)

// Keep the preview camera fixed until the last frame of the crossfade.
export let previewLoading = true
export function previewFrame(world, lod) {
  if (!screen || screen.classList.contains('failed')) return
  const now = performance.now()
  firstFrame ??= now
  const coverage = previewCoverage(world, lod, now)
  if (!coverage.ready) stableFrame = null
  else {
    stableFrame ??= world.frame
    if (world.frame > stableFrame && (reduced || now > 1600)) return revealMenu()
  }

  const skip = screen.querySelector('button')
  if ((world.blocked || now - firstFrame > 4000) && skip.hidden) {
    skip.hidden = false
    skip.onclick = revealMenu
  }
  const { terrain, required, images, textured } = coverage
  const label = world.blocked
    ? 'Geodienst gesperrt. Die Landschaft ist unvollständig.'
    : coverage.ready || (coverage.ground && images === textured)
      ? 'Flugansicht wird fertiggestellt'
      : coverage.ground
        ? 'Luftbilder werden geladen · ' + textured + ' / ' + images
        : 'Gelände wird geladen · ' + terrain + ' / ' + required
  stage(50 + Math.floor(48 * coverage.fraction), label)
}

function revealMenu() {
  if (!screen) return
  screen.querySelector('button').hidden = true
  stage(100, 'Flugauswahl wird geöffnet')
  window.removeEventListener('error', renderError)
  const overlay = screen
  screen = null
  function reveal() {
    previewLoading = false
    document.getElementById('hangar').inert = false
    overlay.remove()
  }
  if (reduced) return reveal()
  overlay.classList.add('leaving')
  Promise.allSettled(overlay.getAnimations().map((animation) => animation.finished)).then(reveal)
}
