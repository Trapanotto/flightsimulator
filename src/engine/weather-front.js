import { clamp } from './math.js'
import { FrontAtlas } from './front-atlas.js'
import { valleyFloor } from './valley-floor.js'
import { windAtAltitude } from './wind-altitude.js'

// Local coordinates in metres. The same storm-relative field is sampled by
// the flight model and the GPU. The axis is skewed to favour eastbound
// crossings of the lakes. Each new region varies the spacing, width and
// orientation of its front. The original lake crossing stays intact.
const span = 36000
const frequency = (Math.PI * 2) / span
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
/**
 * @param {any} settings
 * @param {number} time
 * @param {number[] | Float32Array | null} [out]
 */
export function frontMotion(settings, time, out = null) {
  const speed = 7.6 + 0.73 * (settings.wind ?? 0)
  const drift = (time - (settings.frontEpoch ?? 0)) * speed
  const mx = (settings.frontOffset ?? 3) * 1000 + drift
  const mz = drift * 0.17
  if (out) {
    out[0] = mx
    out[1] = mz
    out[2] = drift
    out[3] = speed
    return out
  }
  return [mx, mz, drift, speed]
}

export function frontField(x, z) {
  const across = x + 0.26 * z,
    side = z - 0.26 * x
  const index = Math.floor(across / 44500 + 0.5)
  const phase = index * 2.3999632
  const local = across - index * 44500 - 3860 * Math.sin(phase)
  const weight = smooth(6400, 19600, Math.abs(side))
  const turn = weight * (0.42 * Math.sin(side * 0.000081 + phase) + 0.37 * Math.sin(side * 0.000151))
  const s = side * frequency + turn + 0.79 * phase
  const bow = 610 * Math.sin(3 * s) + 625 * Math.sin(5 * s) - 188 * Math.sin(12 * s)
  const d = local - bow - 2050 * weight * Math.sin(side * 0.000172 + phase)
  const cells = 0.5 + 0.34 * Math.cos(6 * s) + 0.16 * Math.cos(11 * s + 0.72)
  const spread = (780 + 876 * cells) * (1 + 0.225 * Math.sin(phase * 0.53))
  const core = 1 - smooth(0.15, 1.38, Math.abs(d) / spread)
  const band = 1 - smooth(0.44, 2.62, Math.abs(d + 211) / spread)
  // Detached trailing showers and a ragged cap ahead of the main band.
  const secondary =
    smooth(0.07, 0.92, Math.sin(5 * s + 1.73)) *
    (1 - smooth(218, 2010, Math.abs(d + 6750 - 886 * Math.cos(4 * s))))
  const cell = clamp(0.25 * band + core * (0.53 + 0.39 * cells) + 0.78 * secondary)
  const rain = smooth(0.19, 0.95, cell)
  const cloud = clamp(
    0.82 * band +
      0.24 * core +
      0.925 * secondary +
      0.42 * smooth(0.12, 0.93, Math.sin(4 * s - 1.1)) * (1 - smooth(110, 2200, Math.abs(d - 5520))),
  )
  const fog = clamp(
    0.54 * rain +
      0.73 * (1 - smooth(533, 2328, Math.abs(d + 1348))) * (0.94 - 0.38 * Math.sin(3 * s)) +
      0.46 * secondary,
  )
  const wet = Math.max(
    rain,
    0.93 * (1 - smooth(952, 5480, Math.abs(d + 1353))) * (0.75 + 0.25 * cells),
    secondary,
  )
  return { cell, rain, cloud, fog, wet, d }
}

/**
 * Smooth, spatially varying alpine micro-weather across Switzerland for
 * non-front, non-live weather states (1..5). Returns zero modulation for clear sky (0).
 * @param {any} settings
 * @param {number[]} pos
 * @param {number} time
 * @param {any} grid
 */
export function regionalWeather(settings, pos, time, grid) {
  const w = settings.weather ?? 0
  if (w <= 0 || w >= 6 || settings.live) {
    return { cell: 0, gust: 0, updraft: 0, valleyFog: 0, windDelta: 0 }
  }
  const wind = settings.wind ?? 0
  const drift = time * (2.2 + 0.35 * Math.abs(wind))
  const px = (pos?.[0] ?? 0) - drift
  const pz = (pos?.[2] ?? 0) - drift * 0.18
  // Two smooth large-scale cells (~28 km and ~17 km wavelength).
  const waveA = Math.sin(px * 0.000224 + pz * 0.00014) * Math.cos(pz * 0.000224 - px * 0.00009)
  const waveB = Math.sin(px * 0.00037 - pz * 0.00021 + 1.1)
  const cell = clamp(0.5 + 0.35 * waveA + 0.15 * waveB)
  const intensity = [0, 0.35, 0.6, 0.85, 0.72, 1.0][w] ?? 0.4

  const floor = valleyFloor(grid, pos)
  const aboveValley = Math.max(0, (pos?.[1] ?? 0) - floor)
  const hour = (((settings.hour ?? 12) % 24) + 24) % 24
  const twilightFactor =
    hour < 9.5 ? smooth(9.5, 6.0, hour) : hour > 18.5 ? smooth(18.5, 22.0, hour) : 0
  const valleyHeight = smooth(650, 1250, floor)
  const lowLayer = 1 - smooth(80, 650, aboveValley)
  const valleyFog = clamp(
    twilightFactor * valleyHeight * lowLayer * (0.18 + 0.22 * cell) * intensity,
    0,
    0.38,
  )

  const ridgeMask = 1 - smooth(1500, 2600, aboveValley)
  const updraft = clamp(
    (waveA * 1.15 + waveB * 0.55) * (0.35 + 0.1 * Math.abs(wind)) * ridgeMask * intensity,
    -1.4,
    1.8,
  )
  const gust = clamp(cell * 0.28 * intensity, 0, 0.28)
  const windDelta = 1.8 * waveA * intensity
  return { cell, gust, updraft, valleyFog, windDelta }
}

/**
 * Smooth alpine Foehn / lee-wave vertical air motion and rotor gustiness.
 * Active only when a local terrain grid is present and wind speed >= 6 m/s
 * in elevated alpine terrain (valley floor > 550 m).
 * @param {any} settings
 * @param {number[]} pos
 * @param {number} time
 * @param {any} grid
 */
export function foehnEffect(settings, pos, time, grid) {
  const wind = settings?.wind ?? 0
  if (!grid || Math.abs(wind) < 6) return { active: false, updraft: 0, gustDelta: 0 }
  const floor = valleyFloor(grid, pos)
  if (floor <= 550) return { active: false, updraft: 0, gustDelta: 0 }
  const agl = (pos?.[1] ?? floor) - floor
  const band = smooth(300, 750, agl) * (1 - smooth(2100, 2600, agl))
  if (band <= 0.001) return { active: false, updraft: 0, gustDelta: 0 }
  const axis = settings?.live?.axis ?? [1, 0.17]
  const len = Math.hypot(axis[0], axis[1]) || 1
  const ax = axis[0] / len
  const az = axis[1] / len
  const along = (pos?.[0] ?? 0) * ax + (pos?.[2] ?? 0) * az
  const strength = clamp((Math.abs(wind) - 6) / 10)
  const wave = Math.sin((along - time * 1.4) * ((Math.PI * 2) / 9000))
  const valleyGain = smooth(550, 1200, floor)
  const updraft = clamp(wave * (1.1 + 1.1 * strength) * band * valleyGain, -2.2, 2.2)
  const gustDelta = clamp(
    (0.06 + 0.12 * strength) * band * valleyGain * (0.5 + 0.5 * Math.abs(wave)),
    0,
    0.18,
  )
  return { active: true, updraft, gustDelta }
}

export function weatherAt(settings, pos, time, grid) {
  const wind = settings.wind ?? 0
  if (settings.live) {
    const { rain, gust, visibility } = settings.live
    if (grid) {
      const wAlt = windAtAltitude(settings.live, pos?.[1] ?? settings.live.elevation ?? 0)
      const fhn = foehnEffect({ ...settings, wind: wAlt.speed }, pos, time, grid)
      const snow = Boolean(
        settings.live.snow ||
        (rain > 0 && (pos?.[1] ?? 0) >= (settings.live.freezingLevelM ?? Infinity)),
      )
      return {
        wind: wAlt.speed,
        axis: wAlt.axis,
        rain,
        wet: rain,
        cell: rain,
        snow,
        fog: clamp(1 - visibility / 5000),
        gust: clamp(gust + fhn.gustDelta),
        updraft: fhn.updraft,
        visibility,
      }
    }
    return {
      wind,
      rain,
      wet: rain,
      cell: rain,
      fog: clamp(1 - visibility / 5000),
      gust,
      updraft: 0,
      visibility,
    }
  }
  if (settings.weather !== 6) {
    const rain = +(settings.weather === 3 || settings.weather === 5)
    const baseVis = [53000, 41500, 25900, 9100, 40100, 13400][settings.weather] ?? 41500
    if (grid && settings.weather >= 1 && settings.weather <= 5) {
      const reg = regionalWeather(settings, pos, time, grid)
      const fhn = foehnEffect(settings, pos, time, grid)
      return {
        wind: Math.max(0, wind + reg.windDelta),
        rain,
        wet: rain,
        cell: rain,
        fog: reg.valleyFog,
        gust: clamp(reg.gust + fhn.gustDelta),
        updraft: reg.updraft + fhn.updraft,
        visibility: 1 / (1 / baseVis + reg.valleyFog * 0.00028),
      }
    }
    return {
      wind,
      rain,
      wet: rain,
      cell: rain,
      fog: 0,
      gust: 0,
      updraft: 0,
      visibility: baseVis,
    }
  }
  const [x, z] = frontMotion(settings, time)
  const field = frontField(pos[0] - x, pos[2] - z)
  const base = 2880 + (settings.baseShift ?? 0)
  const below = 1 - smooth(base - 180, base + 620, pos[1])
  const storm = 1 - smooth(base + 1000, base + 6280 * (settings.cloudDepth ?? 1), pos[1])
  const gust = clamp(storm * (0.68 * field.cell + 0.29 * field.cloud + 0.17 * field.fog))
  const wave =
    Math.sin((pos[0] - x) * 0.00413 + time * 0.46) * Math.cos((pos[2] - z) * 0.00534 - time * 0.28)
  const rain = field.rain * below
  const fog = field.fog * (1 - smooth(800, 2120, pos[1] + 575 - valleyFloor(grid, pos)))
  const updraft = storm * (2.88 * field.cloud - 5.1 * field.rain + 1.32 * wave * gust)
  const visibility = 1 / (1 / 42500 + rain * 0.00088 + fog * 0.00049)
  return {
    cell: field.cell,
    rain,
    wet: field.wet,
    wind: wind + (7.5 + 2.24 * wave) * gust,
    gust,
    updraft,
    visibility,
    fog,
  }
}

export const fieldSize = 384
// Small CPU reference crop used only by the numerical tests. Rendering
// fills a larger moving window with FrontAtlas instead.
export function bakeFront(size = fieldSize) {
  const pixels = new Uint8Array(size * size * 4)
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const a = ((i + 0.5) / size - 0.5) * span,
        b = ((j + 0.5) / size - 0.5) * span
      const f = frontField((a - 0.26 * b) / 1.0676, (b + 0.26 * a) / 1.0676)
      const k = (i + j * size) * 4
      pixels[k] = Math.round(255 * f.cloud)
      pixels[k + 1] = Math.round(255 * f.rain)
      pixels[k + 2] = Math.round(255 * f.fog)
      pixels[k + 3] = Math.round(255 * f.wet)
    }
  return pixels
}
export class WeatherMap extends FrontAtlas {
  /** @type {Float32Array | null} */
  _zeroFront = null
  /** @type {Float32Array | null} */
  _motion = null
  state(settings, time, eye) {
    if (settings.weather !== 6) return (this._zeroFront ??= new Float32Array(4))
    const motion = frontMotion(settings, time, (this._motion ??= new Float32Array(4)))
    this.update(eye, motion)
    return motion
  }
}

const _sunP = new Float32Array(3)
// Approximate unobstructed incident sunlight on the viewer's side of the
// curtain. This uses the same terrain already selected for the flight.
export function frontSun(pos, motion, light, surfaceAt) {
  const { sun, night, cloudLayer } = light
  if (!motion[3] || night > 0 || sun[1] < 0.046) return 0
  const reach = clamp((cloudLayer[0] + 410 - pos[1]) / sun[1], 0, 13200)
  const source = frontField(pos[0] - motion[0], pos[2] - motion[1])
  let exposure = 1 - smooth(0.015, 0.72, source.rain)
  for (let i = 0; i < 10 && exposure > 0.001; i++) {
    const d = reach * (i + 1) * 0.1
    _sunP[0] = pos[0] + sun[0] * d
    _sunP[1] = pos[1] + sun[1] * d
    _sunP[2] = pos[2] + sun[2] * d
    const local = frontField(_sunP[0] - motion[0], _sunP[2] - motion[1])
    const height = surfaceAt?.(_sunP)?.h
    if (Number.isFinite(height)) exposure *= smooth(-46, 54, _sunP[1] - height)
    exposure *= 1 - local.cloud * (i < 8 ? 0.072 : 0.59)
  }
  return exposure * smooth(0.046, 0.19, sun[1])
}

export const frontGLSL = `
uniform sampler2D frontMap;
uniform vec2 frontOrigin;
uniform vec3 basin;
uniform vec4 frontMotion;
uniform float frontSun;
vec4 weatherCell(vec2 p,float lod){
 vec2 q=p-frontMotion.xy;
 vec2 axis=vec2(q.x+.26*q.y,q.y-.26*q.x);
 return textureLod(frontMap,.5+(axis-frontOrigin)/144000.,lod);
}
`

// Integrate the opacity along this particular line of sight. The ray only
// traverses the layer below the cloud base. Mips represent the area covered by
// a long integration step so narrow, distant rain shafts do not disappear.
export const curtainGLSL = `
vec3 frontAir(vec3 color,vec3 origin,vec3 p){
 float ceiling=cloudLayer.x+620.;
 if(min(origin.y,origin.y+p.y)>ceiling)return color;
 float cut=clamp((ceiling-origin.y)/(abs(p.y)<.001?.001:p.y),0.,1.);
 float start=p.y<0.?cut:0.,finish=p.y<0.?1.:cut;
 vec3 ray=p*(finish-start);
 float distanceThrough=length(ray);
 if(distanceThrough<1.)return color;
 vec3 a=origin+start*p;
 // Stable knot locations along the ray. Only the last interval changes
 // as a ridge comes closer. A sample count derived from the total path
 // caused conspicuous moving bands on slopes behind the front.
 vec3 dir=ray/distanceThrough;
 vec2 prevailing=vec2(1.,.17)*frontMotion.z;
 vec2 mass=vec2(0.);
 vec2 centre=vec2(0.);
 float textureMass=0.;
 float startD=0.;
 for(int i=0;i<24;i++){
   if(startD>=distanceThrough)break;
   float stepD=min(distanceThrough-startD,365.+float(i)*44.);
   float lod=clamp(log2(stepD*.0053),0.,3.2);
   vec3 q=a+dir*(startD+.5*stepD);
   startD+=stepD;
   vec2 mask=weatherCell(q.xz,lod).gb;
   if(mask.x+mask.y<.001)continue;
   float delta=basin.x+dot(q.xz-eye.xz,basin.yz);
   mask*=1.-smoothstep(vec2(cloudLayer.x-180.,800.),vec2(ceiling,2120.),vec2(q.y,q.y-delta));
   vec2 wind=q.xz-prevailing+vec2(.17,.04)*q.y;
   float grain=noise3(vec3(wind*vec2(.0026,.0034),.061*time+.00028*q.y));
   float filament=noise3(vec3(wind*vec2(.012,.017),.092*time+.00054*q.y));
   mask*=stepD*vec2(.235+1.12*grain+.41*filament,.64+.72*grain);
   mass+=mask;
   textureMass+=grain*(mask.x+mask.y);
   centre+=q.xz*(mask.x+mask.y);
 }
 float total=mass.x+mass.y;
 if(total<.001)return color;
 float grain=textureMass/total;
 float tau=dot(mass,vec2(.00088,.00049));
 vec3 shower=vec3(.177,.246,.33)+.163*grain;
 vec3 mist=mix(vec3(.697,.776,.855),vec3(.909,.722,.549),warmth*.58);
 vec3 scatter=mix(shower,mist,mass.y/total)*light;
 if(pulse>.001)scatter+=pulse*vec3(.45,.638,.986)*exp(-length(centre/total-bolt.xz)*.00063);
 vec3 result=mix(color,scatter,1.-exp(-tau));
 // Angular dispersion in the primary bow. Light only reaches it where
 // the visible segment contains droplets and the sun is behind the viewer.
 if(frontSun>.001&&mass.x>1.){
   float c=dot(-sun,dir);
   vec3 delta=(c-vec3(.7419,.7547,.7664))*vec3(86.,97.,102.);
   vec3 bow=exp(-delta*delta);
   float weight=frontSun*(1.-exp(-.00158*mass.x))*exp(-mass.y*.00027);
   result+=weight*(.173*bow+.031*smoothstep(.743,.784,c))*(1.-.44*result);
 }
 return result;
}
`
