import type { Quality, Tier } from './contracts.ts'

export const TIER_NAMES = ['Leicht', 'Mittel', 'Hoch', 'Ultra'] as const

export const QUALITY: readonly Quality[] = [
  {
    tier: 0,
    maxPixels: 0.75e6,
    hdr: false,
    msaa: 0,
    bloom: false,
    gridSize: 16,
    terrainError: 5,
    maxHeightZ: 12,
    maxImageZ: 15,
    heightLayers: 96,
    imageLayers: 128,
    reliefSize: 256,
    reflections: false,
    cloudSteps: 0,
    cloudScale: 1,
    treeRange: 0,
    buildingRange: 0,
    viewDistance: 90000,
  },
  {
    tier: 1,
    maxPixels: 1.6e6,
    hdr: false,
    msaa: 0,
    bloom: false,
    gridSize: 32,
    terrainError: 4,
    maxHeightZ: 12,
    maxImageZ: 16,
    heightLayers: 160,
    imageLayers: 208,
    reliefSize: 512,
    reflections: false,
    cloudSteps: 0,
    cloudScale: 1,
    treeRange: 1200,
    buildingRange: 2500,
    viewDistance: 120000,
  },
  {
    tier: 2,
    maxPixels: 3.7e6,
    hdr: true,
    msaa: 4,
    bloom: true,
    gridSize: 32,
    terrainError: 2.5,
    maxHeightZ: 13,
    maxImageZ: 17,
    heightLayers: 256,
    imageLayers: 384,
    reliefSize: 1024,
    reflections: true,
    cloudSteps: 40,
    cloudScale: 3,
    treeRange: 2600,
    buildingRange: 5000,
    viewDistance: 160000,
  },
  {
    tier: 3,
    maxPixels: 8.3e6,
    hdr: true,
    msaa: 4,
    bloom: true,
    gridSize: 64,
    terrainError: 1.6,
    maxHeightZ: 13,
    maxImageZ: 17,
    heightLayers: 384,
    imageLayers: 512,
    reliefSize: 1024,
    reflections: true,
    cloudSteps: 72,
    cloudScale: 2,
    treeRange: 4500,
    buildingRange: 8000,
    viewDistance: 200000,
  },
]

export const isTouch = () => matchMedia('(pointer: coarse)').matches

/** First guess from the GPU name and device class; the adaptive controller corrects it in flight. */
export function guessTier(gl: WebGL2RenderingContext): Tier {
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  const gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)).toLowerCase()
  const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8
  const cores = navigator.hardwareConcurrency || 4
  if (/swiftshader|llvmpipe|software|basic render/.test(gpu)) return 0
  if (isTouch()) {
    if (/apple m\d/.test(gpu)) return 2
    if (memory <= 3 || cores <= 4) return 0
    if (/apple gpu|adreno.*(7[3-9]\d|8\d\d)|immortalis|mali-g7[1-9]\d|xclipse/.test(gpu)) return 1
    return 0
  }
  if (/rtx|radeon.*(rx|pro) ?[5-9]\d{2,3}|apple m\d+ (pro|max|ultra)|arc.*[ab]\d{3}/.test(gpu)) return 3
  if (/apple m\d|apple gpu|gtx|radeon rx|quadro|geforce/.test(gpu)) return 2
  if (memory <= 4 || cores <= 4) return 0
  return 1
}
