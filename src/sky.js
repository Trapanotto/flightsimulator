import { groundLightGLSL, contactLight } from './ground-light.js'
import { townLights, townsGLSL } from './towns.js'
import { SunMaps, landscapeGLSL } from './landlight.js'
import { LakeMirror } from './mirror.js'
import { CloudPass } from './cloud-history.js'
import { Optics } from './optics.js'
import { program } from './gl.js'
import { runwayShader, numberTexture } from './runway.js'
import { airGLSL, cloudShader, lighting, weatherAt } from './weather.js'
import { WeatherMap, frontSun } from './weather-front.js'
import { Shower } from './weather-rain.js'
import { Windshield } from './windshield.js'
import { valleyFloor, valleyGradient } from './valley-floor.js'
import { cameraMatrix, norm } from './math.js'

export const viewGLSL = `
uniform vec3 eye;
uniform mat3 view;
uniform vec2 lens;
uniform vec3 sun;
uniform float time, warmth, light, cover, rain, visibility;
uniform highp sampler3D noiseTex;
vec4 project(vec3 p,float near,float far){
  vec3 v=view*p;
  return vec4(v.xy/lens, ((far+near)*v.z-2.*near*far)/(far-near),v.z);
}
${airGLSL}
`
const full = `
out vec2 uv;
void main(){
  uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.;
  gl_Position=vec4(uv,0.,1.);
}`
const backdrop =
  viewGLSL +
  `
in vec2 uv;
uniform sampler2D skyMap,rangeMap;
out vec4 frag;
void main(){
  vec2 u=uv*.5+.5;
  vec2 px=.62/vec2(textureSize(skyMap,0));
  vec4 centre=texture(skyMap,u);
  vec3 sky=centre.rgb*.376;
  sky+=.156*(texture(skyMap,u+px).rgb+texture(skyMap,u-px).rgb+texture(skyMap,u+vec2(px.x,-px.y)).rgb+texture(skyMap,u+vec2(-px.x,px.y)).rgb);
  vec3 ray=normalize(vec3(uv*lens,1.)*view);
  float clouds=centre.a;
  if(inversion.y>.036||frontMotion.w>0.){
    vec4 d=textureLod(rangeMap,u,0.);
    float metres=56000.*(d.y+d.w/255.);
    sky=valleyAir(sky,ray*mix(18900.,max(60.,metres),clouds));
  }
  // The mirror alpha masks sun glints behind hills and dense clouds.
  frag=vec4(sky,waterLine<-1000.?1.:clouds);
}`
const groundVert =
  viewGLSL +
  `
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
uniform vec4 tile;
out vec2 uv;
out vec3 vpos;
out vec3 N;
void main(){
  vpos=point+vec3(tile.x,0.,tile.y)-eye;
  vpos.y-=dot(vpos.xz,vpos.xz)/12742000.;
  gl_Position=project(vpos,1.,99000.);
  uv=point.xz*tile.zw;
  N=normal;
}`
const groundFrag =
  viewGLSL +
  landscapeGLSL +
  runwayShader +
  townsGLSL +
  groundLightGLSL +
  `
uniform sampler2D ortho,parentMap,skyMap,rangeMap,lakeMask;
uniform vec2 viewport;
uniform vec3 parentUV;
uniform float detailMix;
uniform float reflectionPass;
in vec2 uv;
in vec3 vpos,N;
out vec4 frag;
void main(){
  vec3 n=normalize(N);
  vec3 p=vpos+eye;
  vec3 rd=normalize(vpos);
  float dist=length(vpos);
  vec3 raw=texture(ortho,uv).rgb;
  if(detailMix<1.)raw=mix(texture(parentMap,uv*parentUV.z+parentUV.xy).rgb,raw,detailMix);
  float rough=1.-smoothstep(.01,.83,n.y);
  float near=1.-smoothstep(550.,8500.,dist);
  // Fracture planes and bedding follow local relief, independent of the
  // orthophoto orientation. Fade small details before they shimmer.
  float stone=0.;
  if(rough>.001&&near>.01){
    vec3 q=p+vec3(0.,p.x*.112-p.z*.063,0.);
    float warp=(noise3(q*.019)-.5)*6.1+(noise3(q*.076)-.5)*1.42;
    q.y+=warp;
    float strata=noise3(q*vec3(.091,.64,.083));
    float fold=abs(noise3(q*vec3(.29,.093,.235))-.46);
    float split=1.-smoothstep(.009,.091,fold);
    float ledge=1.-smoothstep(.008,.103,abs(strata-.438));
    float grain=noise3(q*.47)+.49*noise3(q*1.63)-.745;
    float local=1.-smoothstep(255.,2140.,dist);
    stone=(.41*(strata-.435)+(.42*grain-.182*split-.139*ledge)*local)*rough*near;
    vec3 shale=mix(vec3(.38,.383,.389),vec3(.624,.586,.539),noise3(q*.084));
    raw=mix(raw,shale,.224*rough*near*(1.-smoothstep(.48,.82,raw.b)));
    vec3 bump=vec3(noise3(q*.807)-.5,strata-.5,noise3(q*.69+3.5)-.5);
    n=normalize(n+.54*rough*local*bump);
  }
  float grey=dot(raw,vec3(.235,.664,.101));
  vec3 color=mix(vec3(grey),raw,1.16);
  color=max(vec3(.0),(color-.25)*1.11+.252);
  float exposure=clamp(dot(sun,n),-.5,1.);
  vec2 shore=texture(lakeMask,uv).rg;
  // Shore triangles can rise several metres through a nominally flat mask.
  // Reject oblique faces using the mesh slope before applying the wave normal.
  vec3 face=cross(dFdx(vpos),dFdy(vpos));
  float bank=shore.r*(1.-smoothstep(.71,.972,abs(face.y)/max(length(face),1e-11)));
  float water=shore.r-bank;
  if(bank>.001)color=mix(color,vec3(.469,.453,.403)*(.96+stone),bank);
  float pixelScale=max(length(dFdx(vpos)),length(dFdy(vpos)));
  float mountain=landShadow(p+vec3(0.,water*3.2,0.),n);
  float shadow=1.-(1.-cloudShade(p))*(1.-mountain);
  vec2 precip=frontMotion.w>0.?weatherCell(p.xz,0.).ga:vec2(rain);
  vec3 indirect=mix(vec3(.57,.67,.796),vec3(.534,.601,.77),warmth);
  vec3 diffuse=indirect*(.79+.21*n.y)+vec3(.67,.568,.415)*sunTint()*max(0.,exposure+.08)*(1.-.7*precip.x)*(1.-shadow*.83);
  diffuse=mix(diffuse,vec3(.784,.827,.902),precip.x*.57);
  if(frontMotion.w>0.)diffuse*=1.-.29*precip.x-.094*precip.y;
  color*=diffuse*light*(1.+stone)*(.926+.083*smoothstep(-.09,.05,exposure))*(1.-shadow*.114);
  color+=vec3(.015,.027,.048)*(1.-grey)*light;

  if(water<.05&&p.y>2320.){
     float ice=smoothstep(.48,.85,grey)*smoothstep(2250.,3160.,p.y)*smoothstep(.19,.70,n.y);
     float powder=noise3(p*.17)+.42*noise3(p*.91)-.71;
     color+=ice*(vec3(.97,.984,1.)*powder*.13*near+.087*pow(max(0.,dot(reflect(rd,n),sun)),29.))*light;
  }
  // Broken snow fields collect on benches and gullies. Sample in metres
  // across tile boundaries, with detail limited by the pixel footprint.
  float alpenglow=warmth*(1.-rain)*smoothstep(.025,.18,sun.y);
  if(water<.05 && p.y>1920.){
    vec3 q=p*vec3(.0042,.0027,.0042);
    float ridge=noise3(q)+.48*noise3(q*2.36)+.18*noise3(q*6.91)-.83;
    float rock=noise3(q*vec3(8.,2.,8.))-.5;
    float pack=smoothstep(2220.,3250.,p.y+ridge*470.+(n.z-.15)*190.);
    float slope=smoothstep(.18,.64,n.y+ridge*.39+rock*.28);
    float crag=noise3(q*vec3(2.43,6.51,3.61))-.5;
    // Bands of exposed rock interrupt the firn above the snow line.
    // The texture follows world space. Suppress frequencies below a pixel.
    float fine=1.-smoothstep(6.,33.,pixelScale);
    vec3 fissure=p*vec3(.023,.013,.027);
    fissure.y+=.21*fissure.x-.31*fissure.z+2.8*ridge+.44*rock;
    float strata=noise3(fissure*vec3(.27,2.8,.32))-.5;
    float comb=noise3(fissure*vec3(2.6,.62,1.75))-.5;
    float reliefNoise=(strata+.76*comb)*fine;
    float coverIce=smoothstep(.53,.845,pack*slope+.24*grey+ridge*.42+rock*.31+crag*.26+reliefNoise*.53);
    float cavities=.82+.24*n.y+.14*ridge+.12*rock;
    float sunlit=smoothstep(-.02,.52,exposure+rock*.19+reliefNoise*.31)*(1.-.88*shadow);
    sunlit*=mix(.49,1.,smoothstep(2490.,3500.,p.y+ridge*197.));
    vec3 cold=mix(vec3(.526,.682,.87),vec3(.40,.526,.729),alpenglow);
    vec3 warm=mix(vec3(1.11,1.115,1.14),vec3(1.69,.97,.604),alpenglow);
    vec3 snow=mix(cold,warm,sunlit)*cavities*light;
    float relief=.71+.41*grey+.16*rock+.14*crag+.23*reliefNoise;
    color*=1.+.33*reliefNoise*pack;
    color=mix(color,snow*relief,coverIce*.88);
    color+=vec3(.47,.172,.066)*sunlit*pack*alpenglow*(1.-coverIce)*light;
  }
  if(water<.05){
    float shade=1.-smoothstep(.03,.59,exposure)*(1.-shadow);
    color*=mix(vec3(1.),vec3(.61,.798,1.073),alpenglow*shade*.84);
    color+=vec3(.016,.041,.089)*alpenglow*shade;
  }
  if(water>.002){
    vec3 basin=mix(color,vec3(.055,.316,.375)*light,.29);
    if(shore.g>.001){
      // The second mask channel measures distance to land, in metres.
      float shoreMetres=21.*(1.-shore.g);
      float runup=noise3(vec3(p.xz*.31,.172*time))-.5;
      float wash=(.22+.39*precip.x+.035*windSpeed)*sin(shoreMetres*2.3+1.58*time+runup*3.);
      float edge=max(.0,shoreMetres+wash+runup*.54);
      float shallow=1.-smoothstep(.26,19.7,edge);
      vec3 shoal=mix(vec3(.097,.456,.425),vec3(.311,.49,.384),exp(-edge*.437));
      basin=mix(basin,shoal*light*(1.-.33*shadow),.58*shallow);
      float lace=(1.-smoothstep(.08,1.14,edge))*smoothstep(-.36,.22,runup);
      basin+=vec3(.26,.35,.326)*light*lace*(.28+.31*precip.x+.019*windSpeed);
    }
    color=mix(color,basin,water);
  }
  if(water>.01&&reflectionPass<.5){
    float wave=noise3(vec3(p.xz*vec2(.062,.21),time*.14))-.5;
    float ripple=noise3(vec3(p.xz*.72,time*.45))-.5;
    vec3 nw=normalize(vec3(wave*.095,1.,ripple*.075));
    vec3 reflected=reflect(rd,nw);
    float spec=pow(max(0.,dot(reflected,sun)),450.);
    vec3 lake=mix(color*vec3(.76,1.04,1.13),airColor(reflected),.075+.59*pow(1.-abs(rd.y),4.));
    color=mix(color,lake+spec*vec3(1.,.89,.6)+wave*.033,water);
  }
  if(dist<290.&&water<.1){
    vec3 lp=vec3(p.xz*.52,.214);
    float a=noise3(lp),b=noise3(lp*5.2),c=noise3(lp*18.),d=noise3(lp*48.);
    float surface=.39*(a-.5)+.61*(b-.5)+.57*(c-.5)+.37*(d-.5);
    vec3 ground=mix(color,vec3(.206,.216,.119)*light,.135);
    ground*=1.+surface;
    ground+=vec3(.162,.132,.079)*smoothstep(.68,.92,c)*b*light;
    color=mix(color,ground,1.-smoothstep(46.,290.,dist));
  }
  color*=mix(vec3(1.),vec3(.711,.93,1.58),night);
  color+=cityLights(p,n,dist,water);
  color=runwaySurface(color,p,dist,rd,shadow);
  if(dist<1200.&&water<.1){
    float grass=smoothstep(.006,.055,raw.g-raw.r)*smoothstep(.004,.069,raw.g-raw.b);
    float grain=noise3(p*vec3(1.4,.32,1.4))-.5;
    float mottling=noise3(p*vec3(.14,.03,.14))-.5;
    color*=1.+grass*(.45*grain+.38*mottling)*(1.-smoothstep(60.,1200.,dist));
  }
  color=planeLighting(color,p);
  if(pulse>.001)color+=vec3(.36,.48,.99)*pulse*exp(-length(bolt-p)*.00061);
  vec4 sky=texture(skyMap,gl_FragCoord.xy/viewport);
  vec4 packedRange=texture(rangeMap,gl_FragCoord.xy/viewport);
  vec2 cloudRange=(packedRange.xy+packedRange.zw/255.)*56000.;
  vec4 atmospheric=cloudAtmosphere(color,vpos,sky,cloudRange);
  atmospheric.rgb+=vec3(.067,.085,.112)*alpenglow*exp(-abs(p.y-1330.)/490.)*smoothstep(1400.,9300.,dist)*(1.-atmospheric.a);
  // Thin, wind-advected ribbons of mist drift across saddles at dusk.
  if(alpenglow>.015 && dist>2600. && frontMotion.w==0. && waterLine<-1000.){
    float depth=0.;
    vec3 wind=vec3(windAxis.x,0.,windAxis.y)*time*windSpeed;
    float reach=min(dist,21000.);
    for(int j=0;j<5;j++){
      vec3 w=eye+vpos*((float(j)+.51)*.2*reach/dist)-wind;
      float field=noise3(w*vec3(.00042,.00086,.00053));
      float height=w.y-1880.-(field-.5)*1130.;
      float layer=1.-smoothstep(40.,311.,abs(height));
      if(layer>0.)depth+=layer*smoothstep(.52,.829,field+.17*(noise3(w*.0027)-.5));
    }
    float amount=(1.-exp(-reach*depth*.000057))*alpenglow*(1.-atmospheric.a);
    atmospheric.rgb=mix(atmospheric.rgb,mix(vec3(.475,.592,.756),vec3(1.,.71,.559),smoothstep(-.2,.78,dot(rd,sun))),amount*.78);
  }
  frag=vec4(atmospheric.rgb,1.-water*(1.-atmospheric.a));
}`
const rainFrag = `
uniform float time,rain,inCabin,slipstream,light,pulse,night;
in vec2 uv;
out vec4 frag;
float hash(vec2 p){return fract(sin(dot(mod(p,127.),vec2(119.5,81.41)))*4521.613);}
float streaks(vec2 v,float scale){
  vec2 ray=vec2(v.x+v.y*.178,v.y)*vec2(124.,14.)*scale;
  float seed=hash(vec2(floor(ray.x),4.2));
  ray.y+=time*(5.+seed*2.+slipstream*.055);
  vec2 cell=floor(ray);
  float rnd=hash(cell);
  vec2 delta=(fract(ray)-vec2(.2+.6*rnd,.5))*vec2(7.,1.);
  return (1.-smoothstep(.0,.34,length(delta)))*smoothstep(.42,.99,rnd);
}
void main(){
  float streak=.27*streaks(uv,.76)+.165*streaks(uv,1.43);
  vec3 colour=vec3(.82,.887,.96)*(.22+.78*light+.69*pulse);
  frag=vec4(colour,rain*streak*(1.-.49*inCabin));
}`
export class Atmosphere {
  constructor(gl) {
    this.gl = gl
    this.weatherMap = new WeatherMap(gl)
    this.shower = new Shower(gl)
    this.windshield = new Windshield(gl)
    townLights(gl)
    this.sunMaps = new SunMaps(gl)
    this.frame = 0
    this.optics = new Optics(gl, full, viewGLSL)
    this.sky = program(gl, full, viewGLSL + cloudShader)
    this.backdrop = program(gl, full, backdrop)
    this.layers = new CloudPass(gl, full, this.sky)
    this.mirror = new LakeMirror(gl, full, viewGLSL, groundVert, this.layers, this.backdrop)
    this.ground = program(gl, groundVert, groundFrag)
    this.drops = program(gl, full, rainFrag)
    const data = new Uint8Array(64 ** 3)
    let seed = 723
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      data[i] = seed >>> 24
    }
    gl.activeTexture(gl.TEXTURE1)
    const tex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_3D, tex)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, 64, 64, 64, 0, gl.RED, gl.UNSIGNED_BYTE, data)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    this.cloudVolume = gl.createTexture()
    const upload = (size, cells) => {
      gl.activeTexture(gl.TEXTURE9)
      gl.bindTexture(gl.TEXTURE_3D, this.cloudVolume)
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, size, size, size, 0, gl.RGB, gl.UNSIGNED_BYTE, cells)
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.activeTexture(gl.TEXTURE0)
    }
    upload(32, data.subarray(0, 3 * 32 ** 3))
    fetch(import.meta.env.BASE_URL + 'cumulus.bin')
      .then((r) => r.arrayBuffer())
      .then((buf) => {
        if (buf.byteLength !== 128 ** 3 * 3) throw Error('Unvollständiges Wolkenvolumen')
        upload(128, new Uint8Array(buf))
      })
      .catch((e) => console.warn('Wolken im Ersatzmodus', e))
    gl.activeTexture(gl.TEXTURE0)
  }
  render(
    cam,
    world,
    settings,
    flight,
    direction,
    aircraft,
    time,
    strike = { pulse: 0, bolt: [0, 0, 0] },
    buildings,
  ) {
    const gl = this.gl
    const strip = world.runway
    if (this.number !== strip.number) {
      if (this.digits) gl.deleteTexture(this.digits)
      this.number = strip.number
      this.digits = numberTexture(gl, strip.number)
    }
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.digits)
    gl.activeTexture(gl.TEXTURE0)
    const floor = valleyFloor(world.grid, cam.pos)
    const lightState = lighting(settings, floor)
    const { sun } = lightState
    const local = settings.weather === 6 ? weatherAt(settings, cam.pos, time, world.grid) : null
    const frontMotion = this.weatherMap.state(settings, time, cam.pos)
    this.airframe = flight
    this.direction = direction
    if (local || lightState.rain)
      this.shower.move(cam.pos, time, local?.wind ?? settings.wind, lightState.windAxis)
    const shade = aircraft.projectShadow(flight, direction, sun)
    const width = gl.drawingBufferWidth,
      height = gl.drawingBufferHeight
    const uniforms = {
      ...lightState,
      basin: valleyGradient(world.grid, cam.pos, floor),
      frontMotion,
      frontSun: frontSun(cam.pos, frontMotion, lightState, (p) => world.visibleSurface(p)),
      frontMap: 21,
      frontOrigin: this.weatherMap.origin ?? [0, 0],
      towns: 16,
      geoUV: [
        (world.grid.lon - 5.25) / 6,
        (48.1 - world.grid.lat) / 2.8,
        1 / (6 * world.grid.east),
        1 / (2.8 * world.grid.north),
      ],
      ...this.sunMaps.update(world, buildings, cam, settings, sun, flight.ground),
      ...strike,
      frame: this.frame++ % 256,
      skyMap: 5,
      mistMap: 5,
      mistRange: 10,
      aerialObjects: 0,
      waterLine: -12000,
      cloudTex: 9,
      rangeMap: 10,
      lakeMask: 11,
      parentMap: 4,
      viewport: [width, height],
      ...shade,
      view: cameraMatrix(cam),
      lens: [cam.tan * cam.aspect, cam.tan],
      eye: cam.pos,
      incident: +!!flight.wreck,
      firelight: flight.wreck?.ball ?? [0, 0, 0, 1],
      burnOrigin: flight.wreck?.fire ? [...flight.wreck.origin, flight.wreck.radius] : [0, 0, 0, 0],
      flash: flight.wreck?.flash ?? 0,
      fireGlow: flight.wreck?.glow ?? 0,
      aircraft: flight.pos,
      ...contactLight(flight, direction),
      lamp: flight.systems?.landing
        ? norm([direction.f[0], direction.f[1] - 0.093, direction.f[2]])
        : [0, 1, 0],
      sun,
      time,
      noiseTex: 1,
      ortho: 0,
      numberTex: 2,
      strip: [strip.x, strip.z, strip.dx, strip.dz],
      dimensions: [strip.length, strip.width],
      apronID: strip.apronID,
    }
    const scale = [0.48, 0.675, 0.88][settings.quality]
    const w = Math.round(width * scale),
      h = Math.round(height * scale)
    const revision = [
      settings.weather,
      settings.weather === 6 ? settings.frontOffset : 0,
      settings.weather === 6 ? settings.frontEpoch : 0,
      settings.hour,
      settings.wind,
      settings.live?.time,
      ...uniforms.cloudLayer,
      world.grid.lon,
      world.grid.lat,
    ].join('/')
    gl.clear(gl.DEPTH_BUFFER_BIT)
    this.layers.render(uniforms, w, h, revision)
    this.mirror.render(world, cam, uniforms, settings.quality, buildings, revision)
    this.optics.begin(width, height, settings.quality)
    uniforms.reflectionPass = +this.optics.enabled
    gl.viewport(0, 0, width, height)
    this.backdrop.use(uniforms)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.enable(gl.DEPTH_TEST)
    if (local) {
      // Pavement drains behind the cell. Streaks and drops in the
      // foreground use the current rain rate instead.
      uniforms.rain = local.wet
      uniforms.windSpeed = local.wind + 3
    }
    world.draw(this.ground, uniforms)
    if (local) uniforms.rain = local.rain
    // The terrain already composes the sky and water masks. Draw later
    // objects through the same extinction field as the ground behind them.
    uniforms.aerialObjects = 1
    return uniforms
  }
  cycleWiper(f) {
    this.windshield.select(f)
    return this.windshield.water.wiper.cycle(f.systems.master)
  }
  overlay(uniforms, inside, speed, cockpit) {
    const glass = this.windshield
    glass.update(this.airframe, this.direction, uniforms, inside)
    const showGlass = inside && (glass.water.count || glass.water.wiper.present)
    if (!uniforms.rain && !showGlass) return
    const gl = this.gl
    gl.disable(gl.DEPTH_TEST)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    const u = { ...uniforms, inCabin: +inside, slipstream: Math.min(160, speed) }
    gl.bindVertexArray(null)
    if (uniforms.rain) {
      if (this.optics.enabled) this.shower.draw(u)
      else {
        this.drops.use(u)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
    }
    if (showGlass) glass.draw(u, cockpit)
    gl.disable(gl.BLEND)
  }
}
