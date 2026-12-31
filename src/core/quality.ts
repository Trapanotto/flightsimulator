import type { Quality, Tier } from './contracts.ts'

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
    cloudScale: 2,
    treeRange: 4500,
    buildingRange: 8000,
    viewDistance: 200000,
  },
]

export const isTouch = () => matchMedia('(pointer: coarse)').matches

export interface Device {
  touch: boolean
  /** navigator.deviceMemory, at most 8; Safari and Firefox do not tell. */
  memory: number
  cores: number
  /** Shorter edge of the screen in CSS pixels. */
  edge: number
}

/** First guess from the GPU name and device class. */
export function classify(renderer: string, { touch, memory, cores, edge }: Device): Tier {
  const gpu = renderer.toLowerCase()
  const is = (r: RegExp) => r.test(gpu)
  if (is(/swiftshader|llvmpipe|software|basic render/)) return 0
  if (touch) {
    if (is(/apple/)) {
      // Safari hides the model, and iPhones report few cores. The screen tells the generation:
      // 375 and 414 are iPhones up to the 11, 768 is an old iPad, eight cores mean an M chip or A12X.
      if (edge < 390 || edge === 414 || edge === 768) return 0
      return is(/apple m\d/) || (edge >= 820 && cores >= 8) ? 2 : 1
    }
    if (memory <= 3 || cores <= 4) return 0
    return is(
      /adreno.*(7[3-9]\d|8[2-9]\d)|immortalis|mali-g7[1-9]\d|xclipse|dxt-48|iris|arc|radeon|geforce/,
    )
      ? 1
      : 0
  }
  if (is(/rtx|radeon.*(rx|pro w) ?[5-9]\d{3}|apple m\d+ (pro|max|ultra)|arc.*[ab][57]\d0(?!m)/))
    return 3
  if (
    is(
      /apple|gtx (9[5-9]|1[0-9]\d)\d|titan|quadro [ptg]v?\d{4}|radeon.*(rx|vega (5|6|frontier)|pro|r9)|arc.*[ab]\d{3}/,
    )
  )
    return cores <= 4 && is(/apple gpu/) ? 1 : 2
  // Office graphics up to 2015, or a small machine.
  if (memory <= 4 || cores <= 2 || is(/intel.* hd graphics|radeon hd|gma|geforce (gt |[2-9]\d{2}m)/))
    return 0
  return 1
}

export function guessTier(gl: WebGL2RenderingContext): Tier {
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  return classify(String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)), {
    touch: isTouch(),
    memory: (navigator as { deviceMemory?: number }).deviceMemory ?? 8,
    cores: navigator.hardwareConcurrency || 4,
    edge: Math.min(screen.width, screen.height),
  })
}
