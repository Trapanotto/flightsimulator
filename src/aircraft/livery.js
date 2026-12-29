import { texture } from '../engine/gl.js'

export const brand = 'Trapanotto Flight Simulator'

// One small title on each aft fuselage flank, clear of the glazing.
// Positions are relative to a ten-unit hull (aft, up, width, height).
// The height sign selects light letters on lacquer or dark letters on pearl.
const pearl = '#f8faff',
  ink = '#091b34'
export const schemes = {
  falcon: { colour: '#de1031', trim: '#6e0825', accent: '#ffce8b', label: [2.32, 0.404, 1.55, 0.105] },
  sport: { colour: '#1460d3', trim: '#092753', accent: '#52dcff', label: [1.01, 0.21, 1.4, -0.094] },
  jet: { colour: '#244886', trim: '#071831', accent: '#ffc66a', label: [1.475, 0.355, 0.56, 0.038] },
  heli: { colour: '#ffae06', trim: '#172431', accent: '#ff5716', label: [-0.48, 0.53, 1.01, 0.068] },
  sail: { colour: '#00b5cb', trim: '#043860', accent: '#92edc7', label: [1.97, 0.203, 1.58, -0.107] },
  liner: { colour: '#005783', trim: '#0c2650', accent: '#10cabb', label: [3.665, 0.187, 0.82, 0.055] },
  twin: { colour: '#006451', trim: '#062e32', accent: '#e9bd6a', label: [3.119, 0.375, 0.974, -0.066] },
  bi: { colour: '#fb5717', trim: '#142744', accent: '#ffd148', label: [2.567, 0.295, 0.985, 0.067] },
  extra: { colour: '#7529bb', trim: '#250f4a', accent: '#ff489c', label: [2.39, 0.245, 1.46, 0.099] },
}
/**
 * Three selectable liveries per aircraft id: index 0 matches the original
 * reference scheme exactly; 1 and 2 offer Swiss/Alpine alternates.
 */
export const LIVERY_VARIANTS = {
  falcon: [
    { name: 'Standard', ...schemes.falcon },
    {
      name: 'Nachtblau',
      colour: '#153a6e',
      trim: '#08182e',
      accent: '#69d9ff',
      label: schemes.falcon.label,
    },
    {
      name: 'Alpingold',
      colour: '#1f5446',
      trim: '#0c2620',
      accent: '#f3c35c',
      label: schemes.falcon.label,
    },
  ],
  sport: [
    { name: 'Standard', ...schemes.sport },
    {
      name: 'Alpenrot',
      colour: '#d11c2b',
      trim: '#590b15',
      accent: '#f6d17a',
      label: schemes.sport.label,
    },
    {
      name: 'Gletscher',
      colour: '#0f6a72',
      trim: '#072c36',
      accent: '#8df0d0',
      label: schemes.sport.label,
    },
  ],
  jet: [
    { name: 'Standard', ...schemes.jet },
    {
      name: 'Alpenrot',
      colour: '#b8172c',
      trim: '#1b1d28',
      accent: '#f0f4f8',
      label: schemes.jet.label,
    },
    {
      name: 'Executive',
      colour: '#2f3948',
      trim: '#0e141c',
      accent: '#e5b963',
      label: schemes.jet.label,
    },
  ],
  heli: [
    { name: 'Standard', ...schemes.heli },
    {
      name: 'Rega-Stil',
      colour: '#e0162b',
      trim: '#f2f5fa',
      accent: '#1d2733',
      label: schemes.heli.label,
    },
    {
      name: 'Gletscher',
      colour: '#1e5b8a',
      trim: '#0c2238',
      accent: '#84e4ff',
      label: schemes.heli.label,
    },
  ],
  sail: [
    { name: 'Standard', ...schemes.sail },
    {
      name: 'Alpenrot',
      colour: '#dc2032',
      trim: '#5c0c14',
      accent: '#ffd985',
      label: schemes.sail.label,
    },
    {
      name: 'Nachtblau',
      colour: '#1b3f73',
      trim: '#0a1c38',
      accent: '#8ad8ff',
      label: schemes.sail.label,
    },
  ],
  liner: [
    { name: 'Standard', ...schemes.liner },
    {
      name: 'Edelweiss',
      colour: '#d61c2e',
      trim: '#16263b',
      accent: '#f8fafc',
      label: schemes.liner.label,
    },
    {
      name: 'Nachtblau',
      colour: '#102b54',
      trim: '#081529',
      accent: '#e5bf69',
      label: schemes.liner.label,
    },
  ],
  twin: [
    { name: 'Standard', ...schemes.twin },
    {
      name: 'Alpenrot',
      colour: '#b81a2a',
      trim: '#1a202c',
      accent: '#f2d38a',
      label: schemes.twin.label,
    },
    {
      name: 'Gletscher',
      colour: '#1b4f78',
      trim: '#0a2034',
      accent: '#7ce2f4',
      label: schemes.twin.label,
    },
  ],
  bi: [
    { name: 'Standard', ...schemes.bi },
    {
      name: 'Patrouille',
      colour: '#d61428',
      trim: '#0f1f3d',
      accent: '#f8faff',
      label: schemes.bi.label,
    },
    {
      name: 'Alpingold',
      colour: '#c98810',
      trim: '#1d222e',
      accent: '#fff0b8',
      label: schemes.bi.label,
    },
  ],
  extra: [
    { name: 'Standard', ...schemes.extra },
    {
      name: 'Patrouille',
      colour: '#dc1429',
      trim: '#162033',
      accent: '#ffffff',
      label: schemes.extra.label,
    },
    {
      name: 'Gletscher',
      colour: '#0c7fa6',
      trim: '#06263b',
      accent: '#6cf2d8',
      label: schemes.extra.label,
    },
  ],
}
export function liveryOptions(id) {
  return LIVERY_VARIANTS[id] ?? LIVERY_VARIANTS.falcon
}
export function schemeFor(id, variant = 0) {
  const list = liveryOptions(id)
  const idx = Math.max(0, Math.min(list.length - 1, Math.trunc(Number(variant) || 0)))
  return list[idx]
}
export const pigment = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
export function hullUV(scale) {
  return (u, v, [, y, z]) => [
    1024 + (200 * z) / scale,
    Math.max(5, Math.min(507, 296 - (191 * y) / scale)),
  ]
}
export function livery(gl, a, size = 2048, variant = 0) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const c = canvas.getContext('2d')
  c.scale(size / 2048, size / 2048)
  const { colour, trim, accent } = schemeFor(a.id, variant)
  const fill = (x, y, w, h, col) => {
    c.fillStyle = col
    c.fillRect(x, y, w, h)
  }
  const stroke = (path, col, width) => {
    c.strokeStyle = col
    c.lineWidth = width
    c.stroke(new Path2D(path))
  }
  const shape = (path, col) => {
    c.fillStyle = col
    c.fill(new Path2D(path))
  }
  // Draw a single wordmark with a common baseline and cap height. The atlas
  // stores a high-resolution mask, also used on the far side of the fuselage.
  const title = (name, x, y, width, height, col) => {
    c.save()
    c.fillStyle = col
    c.font = '900 100px Arial'
    c.textAlign = 'center'
    const t = name.toUpperCase(),
      m = c.measureText(t)
    c.translate(x, y)
    c.scale(
      (width - 0.22 * height) / m.width,
      height / (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent),
    )
    c.transform(1, 0, -0.23, 1, 0, 0)
    c.fillText(t, -8, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) * 0.5)
    c.restore()
  }
  fill(0, 0, 2048, 2048, pearl)
  c.save()
  c.beginPath()
  c.rect(0, 0, 2048, 512)
  c.clip()
  const band = (path, col) => {
    shape(path + ' L2050 515 H-2Z', col)
  }
  const sweep = (path, primary, secondary, edge) => {
    band(path, primary)
    stroke(path, secondary, 26)
    stroke(path, edge, 6)
  }
  // Coordinates map to the side elevation, independent of the station spacing.
  switch (a.id) {
    case 'falcon':
      fill(0, 0, 2048, 512, colour)
      band('M-2 283 C620 327 1150 335 1490 290 S1830 180 2050 155', trim)
      sweep('M-2 289 C620 337 1180 343 1500 299 S1850 193 2050 168', pearl, ink, accent)
      break
    case 'jet':
      fill(0, 0, 2048, 512, trim)
      band('M-2 215 Q970 24 2050 208', colour)
      band('M-2 251 C670 169 1140 365 2050 110', trim)
      sweep('M-2 301 C700 337 1250 361 2050 171', pearl, accent, trim)
      band('M-2 350 Q1120 460 2050 183', trim)
      break
    case 'heli':
      fill(0, 0, 2048, 512, colour)
      shape('M0 0H2048V240L1090 186L889 291H0Z', trim)
      sweep('M-2 375 H909 C1038 378 1016 199 1273 223 L2050 239', trim, pearl, accent)
      break
    case 'sport':
      sweep('M-2 306 C780 356 1158 309 2050 191', colour, trim, accent)
      band('M-2 344 Q780 411 2050 205', trim)
      shape('M1150 259 Q1480 172 2050 112 L2050 181Z', colour)
      break
    case 'twin':
      sweep('M-2 313 C954 346 1464 322 2050 190', colour, trim, accent)
      band('M-2 358 Q1400 388 2050 211', trim)
      shape('M925 29 Q1520 73 2050 211 V0 H925Z', colour)
      break
    case 'liner':
      band('M-2 309 Q1110 427 2050 47', trim)
      band('M-2 319 C1230 464 1542 269 2050 28', colour)
      shape('M1070 319 Q1370 281 1757 77 Q1416 321 1070 319', accent)
      stroke('M-2 300 Q1110 418 2050 38', accent, 5)
      break
    case 'sail':
      sweep('M-2 286 Q916 385 2050 219', colour, trim, accent)
      shape('M54 0 H250 L165 246 L268 512 H0Z', colour)
      break
    case 'bi':
      fill(0, 0, 2048, 512, colour)
      sweep('M-2 272 L705 340 L1430 321 L2050 147', trim, pearl, accent)
      for (let i = 0; i < 11; i++)
        for (let j = 0; j < 5; j++)
          if ((i + j) % 2 === 0) fill(60 + i * 37, 157 + j * 37, 37, 37, pearl)
      break
    case 'extra':
      fill(0, 0, 2048, 512, trim)
      shape('M0 124 L942 261 L602 161 L1580 302 L1100 326 L0 310Z', colour)
      shape('M0 307 L977 329 L807 366 L2050 159 L1051 512 H0Z', accent)
      shape('M0 329 L867 357 L789 381 L1580 290 L1014 512 H0Z', pearl)
      break
  }
  // Restrained panel joints with paired dark and light fastener edges.
  for (let i = 52; i < 2048; i += 144) {
    fill(i, 0, 1.5, 512, '#030f2327')
    fill(i + 1.5, 0, 1, 512, '#ffffff22')
    for (let j = 9; j < 512; j += 18) {
      fill(i + 6, j, 3, 2, '#0210214c')
      fill(i + 6, j + 2, 3, 1, '#ffffff66')
    }
  }
  for (const j of [141, 233, 364, 443]) fill(0, j, 2048, 1, '#07132b2c')
  c.restore()
  for (const side of [0, 1]) {
    c.save()
    c.translate(side * 1024, 512)
    const racing = a.id === 'extra' || a.id === 'bi'
    shape('M0 0 H1024 V512 H789 L694 85 L0 49Z', trim)
    shape('M0 0 H1024 V512 H822 L720 53 L0 27Z', colour)
    stroke('M0 40 L708 68 L805 512', accent, 8)
    if (racing) {
      shape('M0 512 L726 314 L370 512Z', colour)
      stroke('M0 476 L707 308', accent, 8)
    }
    for (const x of [171, 345, 518, 692]) fill(x, 0, 2, 511, '#00193d2e')
    fill(0, 395, 1024, 2, '#0710238a')
    fill(510, 395, 2, 117, '#071023a6')
    for (let i = 8; i < 1010; i += 14) fill(i, 402, 3, 2, '#09204755')
    if (side) {
      const inner = a.id === 'twin' || a.id === 'liner' ? 328 : 150
      const width = 708 - inner
      title(a.reg, inner + width / 2, 222, width * 0.77, 112, ink)
    }
    c.restore()
  }
  fill(0, 1024, 1024, 1024, colour)
  shape('M0 1024 H1024 V1139 Q390 1160 0 1420Z', trim)
  stroke('M0 1441 Q390 1180 1024 1160', accent, 16)
  shape('M0 1940 Q486 1886 1024 1632 V2048 H0Z', trim)
  stroke('M0 1918 Q486 1863 1024 1611', accent, 16)
  fill(832, 1024, 4, 1024, '#060c263e')
  // Reserve 1280..1792 x 1728..1856 for apron registrations.
  fill(1024, 1024, 1024, 1024, 'black')
  title(brand, 1536, 1280, 981, 130, 'white')
  return texture(gl, canvas)
}
