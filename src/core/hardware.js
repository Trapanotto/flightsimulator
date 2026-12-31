import { graphicsName, handheld, lowMemoryDevice, weakGraphics } from '../engine/pacing.js'

/**
 * Match discrete desktop and high-tier Apple Silicon GPUs capable of the Referenz tier.
 * @param {string} name
 */
export function highEndGraphics(name) {
  return /rtx\s*(30[6-9]0|40[6-9]0|50[6-9]0)|radeon\s+rx\s*(6[89]\d0|7[789]\d0|9070)|apple\s+m[2-9]\s*(pro|max|ultra)|apple\s+m[3-9]\b/i.test(
    name,
  )
}

/**
 * Detect metered or very slow network connections to suppress speculative prefetches.
 * @param {any} [nav]
 */
export function networkConstrained(nav = typeof navigator !== 'undefined' ? navigator : null) {
  const conn = nav?.connection
  if (!conn) return false
  if (conn.saveData === true) return true
  return /^(slow-2g|2g)$/.test(conn.effectiveType ?? '')
}

/**
 * Build a unified hardware and network profile from the active WebGL2 context.
 * @param {WebGL2RenderingContext | null} gl
 * @param {any} [nav]
 * @param {((query: string) => boolean) | undefined} [match]
 * @returns {import('../types').HardwareProfile}
 */
export function detectHardwareProfile(
  gl,
  nav = typeof navigator !== 'undefined' ? navigator : null,
  match = undefined,
) {
  const renderer = gl ? graphicsName(gl) : ''
  const mobile = match ? handheld(match) : handheld()
  const weakGpu = weakGraphics(renderer)
  const lowMemory = lowMemoryDevice(nav)
  const weakDevice = mobile || weakGpu || lowMemory
  const highEndGpu = !weakDevice && highEndGraphics(renderer)
  const saveData = networkConstrained(nav)
  const hdr = gl ? Boolean(gl.getExtension('EXT_color_buffer_float')) : false
  const parallelCompile = gl ? Boolean(gl.getExtension('KHR_parallel_shader_compile')) : false
  const maxTextureSize = gl ? Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096 : 4096
  const anisotropyCap = weakDevice ? 4 : 16
  const cores = Number(nav?.hardwareConcurrency) || 4
  const workerBudget = weakDevice ? 1 : Math.max(1, Math.min(3, Math.floor(cores / 3)))
  return {
    renderer,
    mobile,
    weakGpu,
    lowMemory,
    weakDevice,
    highEndGpu,
    saveData,
    hdr,
    parallelCompile,
    maxTextureSize,
    anisotropyCap,
    workerBudget,
  }
}
