import { clamp } from './math.js'
import { frontGLSL, curtainGLSL } from './weather-front.js'
import { getQualityTier } from '../core/quality.js'
export { weatherAt } from './weather-front.js'

// One set of lighting parameters for the terrain, clouds, windows, aircraft and runway.
// base, summit, fraction covered, vertical convection, visibility, rain
export const skies = [
  [6800, 9100, 0, 0, 53000, 0],
  [3680, 8040, 0.27, 0.69, 49000, 0],
  [2480, 5730, 0.72, 0.32, 25900, 0],
  [2010, 5520, 0.951, 0.21, 9100, 1],
  [3270, 11100, 0.446, 1, 40100, 0],
  [1940, 10500, 0.672, 0.95, 13400, 1],
  [2880, 9160, 0.55, 0.88, 42500, 0],
]
// The local airfield provides a fixed basin elevation. Changing altitude or
// swapping terrain LOD must never make the inversion follow the aircraft.
export function valleyWeather(weather, hour, floor, bottom, wind, live = null, out = null) {
  let wet = [0, 0.3, 0.75, 0.96, 0.41, 0.87, 0.83][weather] ?? 0.3
  if (live) {
    const spread = Math.max(0, (live.temperature ?? 15) - (live.dewPoint ?? live.temperature ?? 10))
    const moist = clamp(1 - spread / 12)
    const lowLayer = live.layers?.low ?? live.cover ?? 0
    wet = clamp(Math.max(live.rain ?? 0, moist * 0.75, lowLayer * 0.8))
  }
  const sunrise = Math.exp(-(((hour - 6.65) / 2.42) ** 2))
  const calm = 1 / (1 + 0.0045 * wind * wind)
  const fog = calm * (wet * (0.4 * wet + sunrise * 2.65))
  const height = floor + 112 + wet * 265 + 118 * sunrise
  const low = Math.max(240, Math.min(bottom - 1150, floor + 560 + 445 * (1 - wet)))
  const high = Math.min(bottom - 75, low + 487 + wet * 425)
  const highVal = Math.max(low + 1, high)
  const broken = wet * clamp((high - low - 170) / 245)
  if (out) {
    out.inversion[0] = height
    out.inversion[1] = fog
    out.fractus[0] = low
    out.fractus[1] = highVal
    out.fractus[2] = broken
    return out
  }
  return { inversion: [height, fog], fractus: [low, highVal, broken] }
}
export function lighting(
  { hour, weather, wind, quality, live, baseShift = 0, cloudDepth = 1 },
  floor = 480,
  out = null,
) {
  const phase = ((hour - 6) / 14) * Math.PI
  const t = clamp(Math.max(6 - hour, hour - 20) / 1.51)
  const night = t * t * (3 - 2 * t)
  const angle = 1.131 + ((hour + 4) % 24) * 0.193
  const m0 = Math.sin(angle)
  const m1 = 0.18 + 0.293 * Math.sin(((hour + 4) % 24) * 0.304)
  const m2 = -Math.cos(angle)
  const mInv = 1 / (Math.hypot(m0, m1, m2) || 1)
  const moonX = m0 * mInv,
    moonY = m1 * mInv,
    moonZ = m2 * mInv
  const cosPhase = Math.cos(phase)
  const elevation = Math.sin(phase) * 0.95
  const dayY = Math.max(0.035, elevation)
  const s0 = cosPhase * (1 - night) + moonX * night
  const s1 = dayY * (1 - night) + moonY * night
  const s2 = 0.38 * (1 - night) + moonZ * night
  const sInv = 1 / (Math.hypot(s0, s1, s2) || 1)
  const sunX = s0 * sInv,
    sunY = s1 * sInv,
    sunZ = s2 * sInv
  const [base, summit, presetCover, convection, range, presetRain] = skies[weather] ?? skies[1]
  const cover = live?.cover ?? presetCover,
    rain = live?.rain ?? presetRain
  const dusk = Math.max(night, 1 - clamp((sunY - 0.04) / 0.31))
  const warmth = (1 - clamp((sunY - 0.09) / 0.59)) * (1 - 0.68 * rain)
  const bottom = live && cover > 0.02 ? live.base : Math.max(500, base + baseShift)
  // Keep the solar azimuth independent of the moon during the handover
  // from daylight to night. The last direct light leaves the cloud tops last.
  const twilight = Math.exp(-((elevation / 0.237) ** 2)) * (1 - 0.77 * rain)
  const solInv = 1 / (Math.hypot(cosPhase, elevation, 0.38) || 1)
  const solX = cosPhase * solInv,
    solY = elevation * solInv,
    solZ = 0.38 * solInv
  const layerScale = live?.layers
    ? 0.75 + 0.35 * (live.layers.high ?? 0.3) + 0.25 * (live.layers.mid ?? 0.5)
    : 1
  const lightVal =
    0.144 * night +
    (1 - night) * (1 - 0.44 * dusk - 0.055 * warmth) * (1 - 0.14 * rain) * (weather === 5 ? 0.795 : 1)
  const tier = getQualityTier(quality)
  const visibility = live?.visibility ?? range * tier.visibilityScale
  const cloudTop = bottom + (summit - base) * cloudDepth * layerScale
  const steps = tier.cloudSteps
  if (out) {
    valleyWeather(weather, hour, floor, bottom, wind, live, out)
    out.sun[0] = sunX
    out.sun[1] = sunY
    out.sun[2] = sunZ
    out.moon[0] = moonX
    out.moon[1] = moonY
    out.moon[2] = moonZ
    out.sunset[0] = solX
    out.sunset[1] = solY
    out.sunset[2] = solZ
    out.sunset[3] = twilight
    out.rain = rain
    out.dusk = dusk
    out.night = night
    out.warmth = warmth * (1 - night)
    out.cover = cover
    out.convection = convection
    out.storm = +(weather === 5)
    out.windSpeed = wind + 3
    if (live?.axis) {
      out.windAxis[0] = live.axis[0]
      out.windAxis[1] = live.axis[1]
    } else {
      out.windAxis[0] = 1
      out.windAxis[1] = 0.17
    }
    out.snow = +!!live?.snow
    out.light = lightVal
    out.visibility = visibility
    out.cloudLayer[0] = bottom
    out.cloudLayer[1] = cloudTop
    out.steps = steps
    return out
  }
  return {
    ...valleyWeather(weather, hour, floor, bottom, wind, live),
    sun: [sunX, sunY, sunZ],
    sunset: [solX, solY, solZ, twilight],
    rain,
    dusk,
    night,
    moon: [moonX, moonY, moonZ],
    warmth: warmth * (1 - night),
    cover,
    convection,
    storm: +(weather === 5),
    windSpeed: wind + 3,
    windAxis: live?.axis ?? [1, 0.17],
    snow: +!!live?.snow,
    light: lightVal,
    visibility,
    cloudLayer: [bottom, cloudTop],
    steps,
  }
}
export const airGLSL = `
uniform float night;
uniform vec4 sunset;
uniform vec3 moon;
uniform vec2 windAxis;
uniform float dusk,windSpeed,convection,storm,pulse;
uniform vec3 bolt;
uniform highp sampler3D cloudTex;
uniform vec2 cloudLayer,inversion;
uniform vec3 fractus;
uniform sampler2D mistMap,mistRange;
uniform float aerialObjects,waterLine;
float noise3(vec3 p){return textureLod(noiseTex,p/64.,0.).r;}
${frontGLSL}
${curtainGLSL}
vec3 sunTint(){return mix(vec3(1.,.963,.896),vec3(1.,.596,.296),warmth);}
vec3 horizonColor(vec3 rd){
  float ambientRain=frontMotion.w>0.?0.:rain;
  float glow=pow(max(0.,dot(rd,sun)),4.);
  vec3 sky=mix(vec3(.676,.795,.908),vec3(.893,.654,.467),warmth*.89);
  sky=mix(sky,vec3(.574,.646,.704),ambientRain*.82);
  vec3 day=sky*mix(light,1.,.19)+(.14+.22*dusk)*sunTint()*glow*(1.-ambientRain*.91);
  vec3 ambient=vec3(.093,.141,.234)+vec3(.11,.063,.018)*exp(-abs(rd.y)*11.);
  vec3 horizon=mix(day,ambient+vec3(.074,.099,.153)*glow,night);
  if(sunset.w>.001){
    // Amber scattering near the solar azimuth, blue air in Earth's
    // shadow under the pink antisolar band.
    float alignment=dot(rd,sunset.xyz);
    float facing=smoothstep(-.72,.95,alignment);
    float darkness=smoothstep(-.18,.14,-sunset.y);
    vec3 opposite=mix(vec3(.693,.537,.614),vec3(.221,.274,.474),darkness);
    vec3 west=mix(vec3(1.06,.593,.291),vec3(.86,.272,.203),darkness);
    float belt=exp(-abs(rd.y-.097+sunset.y*.21)*16.);
    vec3 rim=mix(opposite,west,facing*facing)+vec3(.41,.119,.054)*belt*(1.-facing);
    rim+=vec3(.371,.21,.083)*smoothstep(.79,.99,alignment);
    horizon=mix(horizon,rim,.68*sunset.w);
  }
  // The low sun lights a longer path of air on the sunward side.
  float side=smoothstep(-.32,.95,dot(sun,rd));
  float amber=smoothstep(.04,.28,sun.y)*warmth*(1.-ambientRain);
  horizon=mix(horizon,mix(vec3(.45,.607,.82),vec3(1.22,.663,.347),side)*light,amber*.79);
  return horizon;
}
vec3 airColor(vec3 rd){
  float ambientRain=frontMotion.w>0.?0.:rain;
  float mu=max(0.,dot(rd,sun));
  float h=max(0.,rd.y);
  vec3 zenith=mix(vec3(.042,.166,.396),vec3(.09,.177,.343),warmth)*light;
  vec3 horizon=horizonColor(rd);
  vec3 color=mix(horizon,zenith,1.-exp(-h*3.93));
  if(sunset.w>.001){
    float haze=smoothstep(.0,.27,h)*(1.-smoothstep(.27,.65,h));
    vec3 upper=mix(vec3(.179,.245,.467),vec3(.052,.107,.259),night);
    color=mix(color,upper,haze*sunset.w*.76);
  }
  float lateral=smoothstep(-.37,.62,dot(rd,sun));
  float lowSun=warmth*(1.-ambientRain)*smoothstep(.028,.215,sun.y);
  vec3 blue=mix(vec3(.37,.58,.796),vec3(.044,.24,.473),smoothstep(0.,.44,h));
  vec3 amber=mix(vec3(1.3,.736,.441),vec3(.494,.39,.584),smoothstep(.012,.49,h));
  color=mix(color,mix(blue,amber,lateral)*light,lowSun*.89);
  color=mix(color,vec3(.265,.342,.408)*light,ambientRain*.63);
  color+=sunTint()*(.145*pow(mu,9.)+.221*pow(mu,75.)+.34*pow(mu,760.)+1.6*smoothstep(.99992,.99998,mu))*(1.-ambientRain*.965);
  if(night>.001){
    float m=max(.0,dot(rd,moon));
    vec3 skyNight=mix(horizon,vec3(.009,.022,.069),1.-exp(-h*5.36));
    skyNight+=vec3(.233,.324,.527)*(pow(m,58.)*.38+pow(m,649.)*.62+smoothstep(.99986,.99992,m)*3.)*(1.-ambientRain*.95);
    color=mix(color,skyNight,night);
  }
  return color;
}
// Integrate a tapered inversion along the segment from the eye to the
// surface. Bias the moisture sample toward the lower end of the path.
// Using the intersection with the cap directly would stretch the eddies
// into visible horizontal lines on distant slopes.
vec3 fogSegment(vec3 color,vec3 origin,vec3 p) {
 if(frontMotion.w>0.)return frontAir(color,origin,p);
 float fade=1.-smoothstep(196.,358.,min(origin.y,origin.y+p.y)-inversion.x);
 if(inversion.y<.036||fade<.001)return color;
 float d=length(p);
 float reach=1./sqrt(1.+d*d/116640000.);
 float along=.5-.32*p.y*inversesqrt(1690000.+p.y*p.y);
 vec2 xz=(origin.xz+along*reach*p.xz)-vec2(.305,.22)*time*windSpeed;
 float pool=noise3(vec3(xz*.000331,8.4));
 float eddies=noise3(vec3(xz*.00148,13.1))+.34*noise3(vec3(xz*.00577,22.6));
 float top=inversion.x+dot(along*reach*p.xz,basin.yz)+reach*(283.*(pool-.5)+108.*(eddies-.67));
 vec2 depth=(top-origin.y-vec2(0.,p.y))/162.;
 // F'(x) is a smooth cap that turns linear in the dense lower valley.
 vec2 integral=.5*(depth+sqrt(depth*depth+.36));
 float occupancy=abs(p.y)<.5?.5+.5*depth.x/sqrt(depth.x*depth.x+.36):abs(integral.x-integral.y)*162./abs(p.y);
 float wet=smoothstep(.2,.74,pool+.32*(eddies-.67));
 // A long path crosses multiple moisture pockets. Fade local variation
 // before otherwise isolated holes turn into thin lines on the horizon.
 wet=mix(wet,.58,.78*smoothstep(6200.,17200.,d));
 float tau=occupancy*inversion.y*(.13+wet)*min(d,23000.)*.00064*fade;
 vec3 glow=mix(vec3(.745,.818,.896),vec3(1.,.779,.59),warmth*.61)*light;
 glow=mix(glow,horizonColor(p/max(d,.1)),.21+.52*rain+.24*night);
 return mix(color,glow,1.-exp(-tau));
}
vec3 valleyAir(vec3 color,vec3 p){
 if(inversion.y<.036&&frontMotion.w<=0.)return color;
 if(waterLine<-1000.)return fogSegment(color,eye,p);
 // Reflect the optical path, not the fog. The real eye-to-lake segment
 // descends, then the second one climbs towards the reflected ridge.
 float hit=clamp((waterLine-eye.y)/max(.001,p.y),0.,1.);
 vec3 surface=eye+p*hit;
 vec3 camera=vec3(eye.x,2.*waterLine-eye.y,eye.z);
 vec3 beyond=fogSegment(color,surface,p*(1.-hit));
 return fogSegment(beyond,camera,surface-camera);
}
vec4 cloudAtmosphere(vec3 base,vec3 p,vec4 mist,vec2 metres){
  float d=length(p);
  vec3 rd=p/max(.1,d);
  float valley=exp(-max(0.,p.y+eye.y-380.)/1670.);
  float clearFactor=(1.-smoothstep(.05,.35,rain))*(1.-smoothstep(.35,.75,cover));
  float haze=d/visibility*mix(.97+1.16*valley,.86+.98*valley,clearFactor);
  vec3 tint=mix(vec3(.403,.538,.683),vec3(.412,.46,.579),warmth);
  vec3 air=mix(tint*light,horizonColor(rd),.13+.87*smoothstep(0.,1.35,haze));
  air+=vec3(.16,.081,.034)*warmth*pow(max(0.,dot(rd,sun)),5.);
  // Clear evening air is blue under the inversion, amber near the sun.
  float glow=warmth*(1.-rain)*smoothstep(0.,.17,sun.y);
  float basin=exp(-max(0.,p.y+eye.y-510.)/1580.);
  float forward=pow(max(0.,dot(rd,sun)),4.);
  air=mix(air,vec3(.19,.32,.505)+forward*vec3(.59,.22,.076),glow*.78*(1.-smoothstep(.7,1.45,haze)));
  haze+=glow*basin*(1.-exp(-d*.00011))*.5;
  float coverage=mist.a*smoothstep(metres.x,max(metres.x+185.,2.*metres.y-metres.x),d);
  // Clear air scatters blue out of the view first: far snow turns warm and
  // far forest blue. Droplets in poor visibility treat all colours alike.
  vec3 loss=mix(vec3(1.),vec3(.83,1.,1.22),clearFactor);
  vec3 result=mix(mix(base,air,1.-exp(-haze*loss)),mist.rgb,coverage);
  // Stop at the cloud surface instead of putting a second fog layer
  // between an opaque cloud and the terrain it hides.
  float travel=mix(d,min(d,metres.y),coverage);
  return vec4(valleyAir(result,rd*travel),coverage);
}
vec3 atmosphere(vec3 base,vec3 p) {
  vec2 metres=vec2(56000.);
  vec4 mist=vec4(0.);
  if(aerialObjects>.5&&dot(p,p)>400.){
    vec3 clip=view*p;
    vec2 coord=.5+.5*clip.xy/(lens*max(1.,clip.z));
    vec4 bounds=textureLod(mistRange,coord,0.);
    metres=(bounds.xy+bounds.zw/255.)*56000.;
    mist=textureLod(mistMap,coord,0.);
  }
  return cloudAtmosphere(base,p,mist,metres).rgb;
}
// World coordinates in metres. The weather pattern, the shadow and the
// scattering pass share one wind field, including height-dependent shear.
vec3 cloudPoint(vec3 p){
 float wind=frontMotion.w>0.?frontMotion.z:time*windSpeed;
 return p-vec3(windAxis.x,0.,windAxis.y)*wind;
}
float band(vec3 w){
 vec2 p=w.xz*.000172+vec2(8.12,5.455);
 float n=noise3(vec3(p,31.5))*.66+noise3(vec3(p*2.21,13.5))*.235+noise3(vec3(p*4.8,5.5))*.105;
 if(frontMotion.w>0.){
   float mass=weatherCell(w.xz+vec2(1.,.17)*frontMotion.z,0.).r;
   return (n-.5)*1.31+(mass-.48)*1.085;
 }
 return (n-.5)*1.88+(cover-.48)*1.18;
}
uniform highp sampler2D shadowColumns;
uniform vec4 columnPlane;
uniform vec2 columnWind;
vec2 columnCoord(vec3 p){
 vec2 point=p.xz+sun.xz*(columnPlane.z-p.y)/max(.105,sun.y);
 return .5+.5*(point-columnPlane.xy-columnWind)/max(1.,columnPlane.w);
}
float shadowColumn(vec2 tc,float y){
 vec4 over=textureLod(shadowColumns,tc,0.);
 float layer=4.*(y-cloudLayer.x)/(cloudLayer.y-cloudLayer.x);
 vec4 through=1.-over*clamp(vec4(1.,2.,3.,4.)-layer,0.,1.);
 return 1.-through.x*through.y*through.z*through.w;
}
float cloudShade(vec3 p){
 float h=cloudLayer.x+.206*(cloudLayer.y-cloudLayer.x)-p.y;
 if(cover<.01||p.y>=cloudLayer.y)return 0.;
 if(columnPlane.w>1.){
   vec2 tc=columnCoord(p);
   float edge=max(abs(tc.x-.5),abs(tc.y-.5));
   if(edge<.5){
     float col=shadowColumn(tc,p.y);
     col*=.78+.16*cover;
     if(frontMotion.w>0.) col=max(col,.8*weatherCell(p.xz,0.).g);
     if(edge<.38)return col;
     float farValue=smoothstep(-.16,.173,band(cloudPoint(p+sun*max(0.,h)/max(.12,sun.y))))*(.51+cover*.478);
     return mix(col,farValue,smoothstep(.38,.5,edge));
   }
 }
 if(h<0.)return 0.;
 vec3 q=cloudPoint(p+sun*h/max(.12,sun.y));
 float n=band(q);
 float shadow=smoothstep(-.16,.173,n+.094*(noise3(q*.001)-.5))*(.51+cover*.478);
 if(frontMotion.w>0.){
  vec4 weather=weatherCell(p.xz,0.);
  shadow=max(.88*weather.g,shadow);
 }
 return shadow;
}
`
export const cloudDensity = `
const mat3 turn=mat3(.8,.60,0.,-.48,.64,.60,.36,-.48,.80);

// Condensation starts above a gently undulating base. Updrafts build high
// cauliflower heads. High wind spreads out their summits into an anvil.
float densityAt(vec3 p, float lod, out float margin){
 margin=-1.;
 float y=(p.y-cloudLayer.x)/(cloudLayer.y-cloudLayer.x);
 if(y<.0||y>1.)return 0.;
 vec3 w=cloudPoint(p);
 // Only mature convective tops fan out. Keep smaller clouds upright and
 // let neighbouring columns bend at different heights in the local wind.
 float flow=noise3(w*.00055);
 float head=smoothstep(.62+.07*flow,.99,y);
 w.xz-=windAxis*(y*(190.+windSpeed*34.)+head*convection*(465.+570.*flow));
 float f=band(w);
 float base=.011+.108*flow+.078*max(.0,-f);
 float updraft=smoothstep(-.135,.398,f+.29*(flow-.5));
 float roof=.247+.53*updraft+convection*(.093+.103*updraft)+.172*(flow-.5);
 float profile=.41*smoothstep(base-.054,base+.091,y)-.41-.38*smoothstep(roof*.64,roof,y);
 float body=f*.88+profile-.033-.058*y;
 if(body<-.315||y>roof+.09)return 0.;
 vec3 q=w*vec3(.000064,.000086-.000034*convection,.000064)+vec3(.412,.13,.791);
 q+=vec3(.018,.036,.029)*(flow-.5);
 // A coherent lift cycle deforms the inner billows. Bound the phase
 // displacement so long flights never stretch a cell into a sheet.
 q.y-=time*.000119;
 q.xz+=vec2(.059,-.073)*(flow-.5)*updraft;
 q.z+=.011*(flow-.5)*y;
 vec3 lobes=textureLod(cloudTex,q,0.).rgb;
 float shape=body+(.594*lobes.r+.406*lobes.g-.49)*1.42;
 margin=shape;
 if(shape<-.165)return 0.;
 // Torn shreds hang below the base instead of a clean, smooth edge.
 float scud=0.;
 if(lod>.06){
  // Nest small overturning cells in rising billows. Advect each octave
  // with the same air mass so a bank keeps its shape during a fly-by.
  vec3 r=turn*q*4.06+vec3(.036,.051,.04)*(lobes.gbr-.5)-vec3(.0,time*.00049,.0);
  vec3 curl=textureLod(cloudTex,r,0.).rgb;
  float erosion=(.15*lobes.g+.18*lobes.b+.34*curl.r+.21*curl.g+.12*curl.b-.502)*1.67;
  float fine=0.;
  vec3 detail=vec3(.5);
  if(lod>.22){
   detail=textureLod(cloudTex,turn*r*4.17+.046*(curl.brg-.5),0.).rgb;
   fine=dot(detail-.5,vec3(.235,.142,.079));
#ifdef TIER_MAX
   if(lod>.35){
    vec3 detail2=textureLod(cloudTex,turn*r*8.91+.03*(detail.brg-.5),0.).rgb;
    fine+=dot(detail2-.5,vec3(.095,.055,.03))*smoothstep(.35,.75,lod);
   }
#endif
  }
  scud=lod*(.2*(curl.r-.5)+.16*(detail.r-.5));
  shape+=lod*smoothstep(-.165,-.082,shape)*(erosion+fine*lod);
  // Evaporation frays the rim into wisps while the core stays dense.
  float rimWidth=1.-smoothstep(.02,.3,abs(shape-.06));
  shape-=lod*rimWidth*(.17*smoothstep(.42,.75,detail.g)+.12*smoothstep(.45,.8,detail.b)-.05);
 }
 float ragged=base+.142*(.5-lobes.g)+.11*(.5-lobes.b)+scud;
 return smoothstep(-.031,.23,shape)*smoothstep(-.067,.061,y-ragged)*smoothstep(0.,.06,y)*(1.-smoothstep(roof-.12,roof+.07,y));
}

float densityAt(vec3 p,float lod){float ignore;return densityAt(p,lod,ignore);}
`
/**
 * Build tier-specialized volumetric cloud GLSL.
 * - `low`: strips 3rd detail octave, cirrus 4-tap noise and lightning ray noise
 * - `std`: balanced volumetric dual-lobe HG scattering (Hoch & Ultra)
 * - `max`: wispy curl rim octave, 4th solar extinction sample, enhanced snow bounce & Mie silver lining
 * @param {'low' | 'std' | 'max'} [tier]
 */
export function buildCloudShader(tier = 'std') {
  const define = tier === 'low' ? '#define TIER_LOW 1\n' : tier === 'max' ? '#define TIER_MAX 1\n' : ''
  return (
    define +
    `
in vec2 uv;
layout(location=0) out vec4 frag;
layout(location=1) out vec4 depthRange;
uniform float steps,frame;
${cloudDensity}
vec3 scatter(vec3 p,float height,float den,float mu,float d,float lod){
  // Integrate extinction towards the sun in increasingly broad steps.
  float a=densityAt(p+sun*79.,lod*.48);
  float b=densityAt(p+sun*321.,.0);
  float c=a+b>1.35?1.:densityAt(p+sun*1090.,.0);
  float tau=.54*den+1.73*a+2.74*b+3.11*c;
#ifdef TIER_MAX
  float e=tau>2.4?1.:densityAt(p+sun*2250.,.0);
  tau+=1.85*e;
#endif
  float direct=exp(-tau);
  // Successive scattering orders broaden the forward lobe. Anisotropy
  // decreases while light penetrates further towards the cloud base.
  // Dual-lobe Henyey-Greenstein phase function (sharp forward silver-lining
  // plus gentle back-scatter) for crisp volumetric clouds in backlight.
  float hg1=(1.-.72*.72)/(4.*3.14159*pow(max(.001,1.+.72*.72-1.44*mu),1.5));
  float hg2=(1.-.28*.28)/(4.*3.14159*pow(max(.001,1.+.28*.28+.56*mu),1.5));
  float phaseHG=mix(hg2,hg1,.72);
  float angle2=mu*mu;
  float second=exp(-.515*tau)*(.49+.19*angle2+.22*phaseHG);
  float third=exp(-.201*tau)*(.208+.067*mu);
  float multiple=second+third+.093*exp(-.071*tau);
  float edge=pow(mu,8.)*.34+pow(mu,65.)*1.48+pow(mu,480.)*2.32;
#ifdef TIER_MAX
  edge+=pow(mu,120.)*.92*exp(-.8*tau);
#endif
  float powder=1.-exp(-den*3.7);
#ifdef TIER_MAX
  powder=mix(powder,1.-exp(-den*5.2),.35);
#endif
  float above=clamp(height*1.35+.13,0.,1.);

  vec3 low=mix(vec3(.027,.059,.116),vec3(.036,.048,.084),warmth);
  vec3 high=mix(vec3(.15,.238,.384),vec3(.165,.182,.258),warmth);
  vec3 ambient=mix(low,high,above)*(.57+.43*multiple);
  // Thin sun-facing skirts receive light through the edge. The same
  // optical depths attenuate it in a thick, shadowed core.
  float silver=pow(mu,4.)*direct*(1.-den)*(1.-.67*c);
  vec3 solar=mix(vec3(1.,.936,.801),vec3(1.,.423,.17),warmth);
  float columnRain=frontMotion.w>0.?weatherCell(p.xz,0.).g*(1.-smoothstep(.19,.78,height)):rain;
  float straight=direct*(.789+edge),strayed=multiple*(.44+.46*powder);
  float brightness=(straight+strayed)*(1.-.5*columnRain);
  brightness*=.69+.31*smoothstep(.025,.49,height)+.255*clamp(den-a,-1.,1.);
  float rim=clamp(.39*direct+.46*powder+.15*above,.0,1.);
  float glow=sunset.w*(.51+.32*rim);
  float sunlit=smoothstep(-.192,.05,sunset.y+height*.108);
  solar=mix(solar,vec3(1.157,.329,.108),glow);
  brightness*=mix(1.,.17+1.09*sunlit,sunset.w);
  // Only faces turned to the low sun glow. Deep inside and on the far side
  // the light has mixed with the blue of the sky.
  float evening=warmth*(1.-night)*(1.-columnRain);
  solar=mix(solar,mix(solar,vec3(.4,.41,.56),.82*evening),strayed/max(.001,straight+strayed));
  // Cool skylight penetrates the crown. Secondary ground bounce is
  // strongest at the base, particularly over bright alpine snow.
  float skyPath=clamp(.87-.35*den-.31*b+.32*height,.13,1.);
  vec3 skylight=vec3(.05,.086,.156)*skyPath*(.22+.78*above);
  vec3 bounce=mix(vec3(.039,.038,.026),vec3(.081,.105,.148),smoothstep(1900.,3800.,cloudLayer.x));
#ifdef TIER_MAX
  bounce*=1.38;
#endif
  vec3 radiance=(ambient+skylight+bounce*multiple*(1.-above))*(1.-.41*columnRain)+solar*brightness;
  radiance+=vec3(.040,.036,.060)*glow*(1.-direct)+silver*solar*.54;
  radiance*=1.-dusk*.31-storm*.14;
  float side=smoothstep(-.27,.6,dot(sun,normalize(p-eye)));
  radiance*=mix(vec3(1.),mix(vec3(.84,.86,.98),vec3(1.42,1.09,.80),side),evening);
  radiance+=vec3(.89,.271,.071)*evening*direct*side*side;
  // Convert from radiance to display colour with a soft shoulder.
  vec3 col=pow(1.-exp(-radiance*1.56),vec3(.58));
  col+=.105*direct*solar+.024*multiple+.08*silver;
  col+=(.19-.14*night)*glow*sunlit*vec3(.71,.169,.046)*above*(.2+.8*direct)*(1.-columnRain);
  col=clamp((col-.52)*(1.09+.11*evening)+.52,.0,1.28);
  col+=solar*silver*(.18+.59*pow(mu,24.))*(1.-columnRain);
  if(pulse>.001){
    vec3 origin=vec3(bolt.x,cloudLayer.x+904.,bolt.z);
    col+=pulse*vec3(.55,.674,1.)*exp(-length(p-origin)*.00058);
  }
  vec3 nocturnal=vec3(.052,.07,.108)+vec3(.125,.148,.198)*brightness+vec3(.034,.041,.055)*above;
  return mix(col,nocturnal+vec3(.088,.123,.207)*pulse,night);
}
vec3 cirrus(vec3 rd, vec3 sky){
#ifdef TIER_LOW
 return sky;
#else
 if(rd.y<.008||eye.y>12500.)return sky;
 vec3 p=cloudPoint(eye+rd*(12500.-eye.y)/rd.y);
 vec2 jetStream=mat2(.89,.454,-.454,.89)*p.xz;
 vec3 q=vec3(jetStream*vec2(.000128,.000415)+vec2(.0,time*.0023),44.);
 q.y+=4.92*noise3(q*vec3(.44,.19,.28))+1.55*noise3(q*.771);
 float jet=noise3(q*.44)*.48+noise3(q*1.8)*.28+noise3(q*4.31)*.16+(steps>30.?noise3(q*10.13)*.08:.04);
 return mix(sky,mix(vec3(.962,.977,1.),vec3(1.,.73,.51),warmth)*light,
   smoothstep(.542,.767,jet)*.238*smoothstep(.012,.173,rd.y)*(1.-rain));
#endif
}
void main(){
 vec3 rd=normalize(vec3(uv*lens,1.)*view);
 float mu=max(0.,dot(sun,rd));
 vec3 col=cirrus(rd,airColor(rd));
 vec3 farAir=horizonColor(rd);
 if(night>.01&&rd.y>.014&&rain<.7){
  vec2 equirect=vec2(atan(rd.z,rd.x),asin(clamp(rd.y,-1.,1.)))*126.;
  vec2 cell=floor(equirect);
  vec3 id=fract(cell.xyx*vec3(.1031,.11369,.13787));
  id+=dot(id,id.yzx+19.19);
  vec3 rnd=fract((id.xxy+id.yzz)*id.zyx);
  float r=length(fract(equirect)-.17-.66*rnd.xy);
  float star=exp(-r*r*105.)*smoothstep(.931,.999,rnd.z);
  col+=mix(vec3(.64,.799,1.),vec3(1.,.81,.647),rnd.x)*star*night*smoothstep(.015,.21,rd.y);
 }
 float first=56000.,moment=.0;
 float shafts=.0;
 vec4 cloud=vec4(0.);
 if(cover>.05&&cloudLayer.y>waterLine){
   float dy=abs(rd.y)<.0001?.0001:rd.y;
   vec2 times=(vec2(max(cloudLayer.x,waterLine),cloudLayer.y)-eye.yy)/dy;
   float start=max(.0,min(times.x,times.y)),finish=min(52000.,max(times.x,times.y));
   // Scramble the ray independently of the layer entry distance. A regular
   // sequence of coarse probes produces concentric rings along the horizon.
   uvec2 xy=uvec2(gl_FragCoord.xy);
   uint seed=xy.x*1664525u+xy.y*1013904223u;
   seed=(seed^(seed>>16u))*2246822519u;
   seed=(seed^(seed>>13u))*3266489917u;
   float jitter=fract(float(seed^(seed>>16u))*2.3283064e-10+frame*.618033989);
   float cursor=start;
   float growth=pow(72./steps,.78);
   float spacing=mix(.72,1.28,fract(jitter*19.157));
   float probe=0.;
   float margin;
   for(int i=0;i<124;i++){
     if(float(i)>=steps+10.||cloud.a>.985||cursor>=finish)break;
     float small=clamp(26.+cursor*.0047,27.,178.)*growth;
     float large=min(894.,98.+cursor*.033)*growth*spacing;
     float stride=min(finish-cursor,probe>0.?small:large);
     float d=cursor+stride*(.1+.8*fract(jitter+float(i)*.75487766));
     vec3 p=eye+rd*d;
     float height=(p.y-cloudLayer.x)/(cloudLayer.y-cloudLayer.x);
     float lod=1.-smoothstep(21000.,54000.,d);
     float sampleLod=probe>0.?lod:0.;
#ifdef TIER_LOW
     sampleLod=min(sampleLod,.21);
#endif
     float den=densityAt(p,sampleLod,margin);
     if(probe<=0.&&(den>.00035||margin>-.055)){
       // Revisit the whole interval and the preceding edge, even when
       // the first few samples are transparent.
       probe=cursor+stride+small;
       cursor=max(start,cursor-min(large*.32,small*1.7));
       continue;
     }
     cursor+=stride;
     if(den<.00035){if(cursor>=probe)probe=0.;continue;}
     probe=cursor+small*3.;
     float tail=(1.-smoothstep(39000.,52000.,d))*smoothstep(0.,7.,steps+10.-float(i));
     float extinction=1.-exp(-den*.0056*stride*tail);
     if(extinction>.04)first=min(first,max(.0,d-stride*.48));
     vec3 c=scatter(p,height,den,mu,d,lod);
     float haze=1.-exp(-d*(.57+rain*.56)/visibility);
     float distant=smoothstep(21000.,51000.,d);
     haze=mix(haze,1.,distant*.8);
     c=mix(c,mix(farAir,col,distant*.5),haze);
     float weight=extinction*(1.-cloud.a);
     cloud+=vec4(c,1.)*weight;
     moment+=weight*d;
   }
   col=col*(1.-cloud.a)+cloud.rgb;
   if(columnPlane.w<1.&&eye.y<cloudLayer.x&&mu>.36&&rain<.5&&night<.4){
     float reach=min(17000.,min(start,first));
     for(int i=0;i<9;i++){
       float h=(float(i)+jitter)*reach/9.;
       shafts+=1.-cloudShade(eye+rd*h);
     }
     col+=sunTint()*pow(mu,5.)*min(1.,reach*.00014)*(.029*shafts-.116);
   }
 }
 col=mix(col,farAir,rain*(1.-smoothstep(0.,.116,abs(rd.y)))*.54);
 float average=moment/max(.001,cloud.a);
 // Pack the entry and opacity-weighted distance into two 16-bit pairs.
#ifndef TIER_LOW
 if(pulse>.001){
   vec2 rel=bolt.xz-eye.xz;
   float along=dot(rel,rd.xz)/max(.001,dot(rd.xz,rd.xz));
   vec3 p=eye+rd*along;
   if(along>0.&&p.y>bolt.y&&p.y<max(cloudLayer.x+1420.,bolt.y+980.)){
     float t=p.y-bolt.y;
     float x=dot(p.xz-bolt.xz,normalize(vec2(-rel.y,rel.x)));
     float r=noise3(vec3(t*.004,bolt.xz*.022))-.5;
     r+=.294*(noise3(vec3(t*.022,bolt.xz*.024))-.5)+.125*(noise3(vec3(t*.06,bolt.xz*.026))-.5);
     float width=abs(x-r*216.-.064*t);
     float lightning=exp(-width/max(3.4,.0011*along))+exp(-width*.042)*.42+exp(-width*.003)*.119;
     col+=vec3(.72,.81,1.)*pulse*lightning*smoothstep(0.,230.,t);
   }
 }
#endif
 vec2 range=clamp(vec2(min(first,average),average)/56000.,0.,.9999);
 vec2 carry=fract(range*255.);
 depthRange=vec4(range-carry/255.,carry);
 frag=vec4(col,cloud.a);
}`
  )
}
export const cloudShader = buildCloudShader('std')
