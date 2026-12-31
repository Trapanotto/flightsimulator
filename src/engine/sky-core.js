import { riverFrame } from '../world/limmat.js'
import { groundLightGLSL, contactLight } from './ground-light.js'
import { townLights, townsGLSL } from '../world/towns.js'
import { SunMaps, buildLandscapeGLSL } from './landlight.js'
import { CloudPass } from './cloud-history.js'
import { CloudBudget } from './cloud-budget.js'
import { fractureTexture, gradientVolume, materialGLSL } from '../world/terrain-material.js'
import { cliffGLSL } from '../world/cliff-mesh.js'
import { SnowCover } from './snow-cover.js'
import { Environment, analyticSky, environmentUnit, skyFillGLSL, surfaceUnit } from './environment.js'
import { materialsGLSL, surfaceMaps } from './materials.js'
import { program } from './gl.js'
import { runwayShader, numberTexture } from '../world/runway.js'
import { airGLSL, buildCloudShader, lighting, weatherAt } from './weather.js'
import { WeatherMap, frontSun } from './weather-front.js'
import { valleyFloor, valleyGradient } from './valley-floor.js'
import { getQualityTier } from '../core/quality.js'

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
${skyFillGLSL}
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
uniform highp sampler2D skyMap,rangeMap;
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
  cliffGLSL +
  `
invariant gl_Position;
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
uniform vec4 tile;
uniform vec3 streamOrigin;
out vec2 uv;
out vec3 vpos;
out vec3 N;
void main(){
  vec3 here=point+vec3(tile.x,0.,tile.y);
  // The elevation model includes the old deck of the Quaibrücke. Lower it to
  // the lake, or its water mask shows through the modelled carriageway.
  vec2 deck=(here.xz-streamOrigin.xy)/vec2(max(.5,streamOrigin.z),1.)-vec2(-92.,179.7);
  float along=dot(deck,vec2(.9698,-.2438)),across=dot(deck,vec2(.2438,.9698));
  if(along>7.&&along<137.&&abs(across)<44.)here.y=min(here.y,405.94);
  N=normal;
  vpos=rockShape(here,here-eye,N);
  vpos.y-=dot(vpos.xz,vpos.xz)/12742000.;
  gl_Position=project(vpos,1.,99000.);
  uv=point.xz*tile.zw;
}`
/** @param {'low' | 'std' | 'max'} [tier] */
function buildGroundFrag(tier = 'std') {
  const define = tier === 'low' ? '#define TIER_LOW 1\n' : tier === 'max' ? '#define TIER_MAX 1\n' : ''
  return (
    define +
    viewGLSL +
    materialGLSL +
    buildLandscapeGLSL(tier) +
    materialsGLSL +
    'uniform float lowPower;\n' +
    runwayShader +
    townsGLSL +
    groundLightGLSL +
    `
uniform highp sampler2D ortho,parentMap,skyMap,rangeMap,lakeMask;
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
  vec3 materialPos=p+vec3(0.,dot(vpos.xz,vpos.xz)/12742000.,0.);
  float pixelScale=max(length(dFdx(materialPos)),length(dFdy(materialPos)));
  // Turf lies flat, so its footprint is long and narrow. The mean of both
  // axes keeps blades crisp ahead of the aircraft without shimmering.
  float turfScale=max(.45*pixelScale,1.25*sqrt(pixelScale*min(length(dFdx(materialPos)),length(dFdy(materialPos)))));
  vec3 surfaceNormal=n;
  vec3 raw=texture(ortho,uv).rgb;
  if(detailMix<1.)raw=mix(texture(parentMap,uv*parentUV.z+parentUV.xy).rgb,raw,detailMix);
  // Skylit shade in the photographs has a violet cast. Beneath the 3D trees
  // the picture still shows their crowns: glaring tops beside black gaps.
  // Even it out over about ten metres to leave a plausible forest floor.
  raw.g+=.85*max(0.,min(raw.r,raw.b)-raw.g);
#ifndef TIER_LOW
  float standNear=1.-smoothstep(900.,2600.,dist);
  if(standNear>.01){
    vec3 broadTone=textureLod(ortho,uv,max(0.,log2(float(textureSize(ortho,0).x))-4.)).rgb;
    float stock=(1.-smoothstep(.2,.31,dot(broadTone,vec3(.235,.664,.101))))*smoothstep(-.012,.02,broadTone.g-broadTone.r);
    vec3 floorTone=mix(vec3(dot(broadTone,vec3(.3333))),broadTone,.4)*vec3(1.06,1.,.8);
    raw=mix(raw,floorTone*(.72+.5*dot(raw,vec3(.3333))/max(.05,dot(broadTone,vec3(.3333)))*.56),.82*stock*standNear*detailMix);
  }
  // Beyond the last 3D tree the woods keep the tone and the rough grain of
  // their crowns instead of fading to the pale green of the photograph.
  float farWood=smoothstep(1500.,2600.,dist)*smoothstep(.0,.03,raw.g-max(raw.r,raw.b))*
    (1.-smoothstep(.27,.4,dot(raw,vec3(.235,.664,.101))));
  if(lowPower<.5&&farWood>.01){
    float crowns=noise3(materialPos*vec3(.075,.05,.075))-.5;
    crowns+=.6*(noise3(materialPos*vec3(.21,.13,.21))-.5)*(1.-smoothstep(3.,9.,pixelScale));
    crowns*=1.-smoothstep(9.,26.,pixelScale);
    raw=mix(raw,raw*vec3(.74,.77,.7)*(1.+1.1*crowns),farWood);
  }
#endif
  // Meadows between the summer hay cuts lean towards yellow.
  float sward=smoothstep(.02,.1,raw.g-max(raw.r,raw.b));
  raw.r+=.36*sward*(raw.g-raw.r);
  raw.g-=.05*sward*raw.g;
  float rough=1.-smoothstep(.01,.83,n.y);
  float near=1.-smoothstep(550.,8500.,dist);
  // Fracture planes and bedding follow local relief, independent of the
  // orthophoto orientation. Fade small details before they shimmer.
  float stone=lowPower<.5?outcrop(materialPos,pixelScale,rough*near,raw,n):
    (noise3(materialPos*.06)-.5)*.34*rough*near*(1.-smoothstep(8.,24.,pixelScale));
  float runnel=0.;
#ifndef TIER_LOW
  float massif=smoothstep(930.,2130.,materialPos.y)*(1.-smoothstep(.54,.98,surfaceNormal.y))*
    (1.-smoothstep(12.,65.,pixelScale));
  if(lowPower<.5&&massif>.002){
    // Eroded chutes run downhill through broad bands of uplifted rock.
    // These structures are tens of metres apart, still visible from cruise.
    vec3 cut=materialPos;
    cut.y+=.28*cut.x-.116*cut.z;
    vec4 bend=reliefTap(cut*vec3(.0057,.0082,.0047),pixelScale*.0082);
    vec4 gully=reliefTap(cut*vec3(.027,.006,.036)+.84*bend.yzw,pixelScale*.037);
    vec4 seam=reliefTap(cut*vec3(.009,.058,.013)+bend.xzw+.61*gully.yzw,pixelScale*.067);
    float fluting=1.-smoothstep(.021,.145,abs(gully.x+.19*seam.x));
    float bedrock=1.-smoothstep(.026,.124,abs(seam.x-.09));
    runnel=massif*(.49*gully.x+.34*seam.x+.21*bend.x-.23*fluting-.19*bedrock+.102);
    n=displacedNormal(n,massif*(gully.yzw*vec3(1.93,.57,1.84)+seam.yzw*vec3(.69,1.85,.64)));
    stone=clamp(stone+runnel,-.69,.64);
  }
#endif
  float grey=dot(raw,vec3(.235,.664,.101));
  // Photographed shade is bluish and nearly black. Stretching its contrast
  // turned woodland floors violet, so treat it as neutral, lifted soil.
  float deep=1.-smoothstep(.05,.27,grey);
  vec3 color=mix(vec3(grey),raw,1.06);
  color=mix(color,(grey*.82+.022)*vec3(.98,1.03,.9),.78*deep);
  color=max(color*.6,(color-.25)*mix(1.08,1.,deep)+.252);
  float exposure=clamp(dot(sun,n),-.5,1.);
  vec2 shore=texture(lakeMask,uv).rg;
  // Shore triangles can rise several metres through a nominally flat mask.
  // Reject oblique faces using the mesh slope before applying the wave normal.
  vec3 face=cross(dFdx(vpos),dFdy(vpos));
  float bank=shore.r*(1.-smoothstep(.71,.972,abs(face.y)/max(length(face),1e-11)));
  float water=shore.r-bank;
  if(bank>.001)color=mix(color,vec3(.469,.453,.403)*(.96+stone),bank);
  float mountain=landShadow(p+vec3(0.,water*3.2,0.),surfaceNormal);
  float cShade=cloudShade(p);
  float shadow=1.-(1.-cShade)*(1.-mountain);
  vec2 precip=frontMotion.w>0.?weatherCell(p.xz,0.).ga:vec2(rain);
  vec3 indirect=mix(vec3(.595,.67,.765),vec3(.545,.61,.735),warmth)*skyRatio(n);
  vec3 diffuse=indirect*(.79+.21*n.y)+vec3(.67,.568,.415)*sunTint()*max(0.,exposure+.08)*(1.-.7*precip.x)*(1.-shadow*.83);
  diffuse=mix(diffuse,vec3(.784,.827,.902),precip.x*.57);
  if(frontMotion.w>0.)diffuse*=1.-.29*precip.x-.094*precip.y;
  color*=diffuse*light*(1.+stone)*(.926+.083*smoothstep(-.09,.05,exposure))*(1.-shadow*.114);
  // Trees and houses also hide part of the sky from the ground they shade.
  color*=1.-.3*mountain*(1.-.6*cShade)*(1.-smoothstep(900.,3200.,dist))*(1.-.8*water);
  color+=vec3(.019,.025,.031)*(1.-grey)*light;
  if(water<.94&&pixelScale<4.&&(shore.g>.005||p.y>1090.)){
    float metres=21.*(1.-shore.g);
    float tilt=smoothstep(.61,.95,surfaceNormal.y);
    float edge=0.;
    if(metres<8.){
      float mottling=noise3(p*.47)-.5;
      float reach=metres+1.67*mottling;
      edge=(1.-smoothstep(.87,5.23,reach))*tilt*(1.-smoothstep(1.7,4.,pixelScale));
      float wet=1.-smoothstep(.12,1.97,reach+.27*sin(1.58*time+2.9*mottling));
      vec3 shingle=mix(vec3(.466,.441,.374),vec3(.24,.227,.208),wet)*diffuse*light;
      color=mix(color,shingle,.73*edge*(1.-.63*water));
    }
    if(lowPower<.5)color*=1.+rubble(materialPos,surfaceNormal,pixelScale,raw,1.-shadow,edge);
  }

  // Broken snow fields collect on benches and gullies. Sample in metres
  // across tile boundaries, with detail limited by the pixel footprint.
  float alpenglow=warmth*(1.-rain)*smoothstep(.025,.18,sun.y);
#ifdef TIER_LOW
  if(water<.05 && (p.y>1980.||(snowState.y>.01&&p.y>snowState.x-350.))){
    float ridge=noise3(materialPos*vec3(.0042,.0027,.0042))-.5;
    float pack=smoothstep(2220.,3220.,p.y+ridge*440.+(n.z-.15)*170.);
    float slope=smoothstep(.2,.68,surfaceNormal.y+ridge*.32);
    float deposited=settledSnow(materialPos,precip.x)*smoothstep(.35,.82,surfaceNormal.y);
    float coverIce=max(smoothstep(.36,.72,pack*slope+.22*grey+ridge*.28),deposited);
    float sunlit=smoothstep(-.02,.52,exposure)*(1.-.85*shadow);
    vec3 snow=mix(mix(vec3(.526,.682,.87),vec3(.388,.464,.584),alpenglow),mix(vec3(1.11,1.115,1.14),vec3(1.49,.899,.618),alpenglow),sunlit)*(.84+.16*n.y)*light;
    color=mix(color,snow,coverIce*mix(.88,.95,deposited));
  }
#else
  if(water<.05 && (p.y>1920.||(snowState.y>.01&&p.y>snowState.x-400.))){
    vec3 q=materialPos*vec3(.0042,.0027,.0042);
    float ridge=noise3(q)+.48*noise3(q*2.36)+(lowPower<.5?.18*noise3(q*6.91):.09)-.83;
    float rock=noise3(q*vec3(8.,2.,8.))-.5;
    float pack=smoothstep(2220.,3250.,p.y+ridge*470.+(n.z-.15)*190.);
    float slope=smoothstep(.18,.64,surfaceNormal.y+ridge*.39+rock*.28);
    float crag=noise3(q*vec3(2.43,6.51,3.61))-.5;
    // Bands of exposed rock interrupt the firn above the snow line.
    // The texture follows world space. Suppress frequencies below a pixel.
    float fine=1.-smoothstep(6.,33.,pixelScale);
    float reliefNoise=0.;
    if(lowPower<.5&&fine>.01){
      vec3 fissure=materialPos*vec3(.023,.013,.027);
      fissure.y+=.21*fissure.x-.31*fissure.z+2.8*ridge+.44*rock;
      float strata=noise3(fissure*vec3(.27,2.8,.32))-.5;
      float comb=noise3(fissure*vec3(2.6,.62,1.75))-.5;
      reliefNoise=(strata+.76*comb)*fine;
    }
    float coverIce=smoothstep(.561,.812,pack*slope+.24*grey+ridge*.42+rock*.31+crag*.26+reliefNoise*.53+runnel*.99);
    // Snow settles in lee pockets before the sun-facing shoulders.
    // Use the unperturbed slope so drifts stay on the same terrain.
    float lee=dot(surfaceNormal.xz,windAxis);
    float drift=ridge*.97+.62*rock-.68*runnel-.27*sun.y*max(0.,exposure);
    drift+=.52*lee*min(1.,windSpeed*.067)+.34*reliefNoise;
    float settled=settledSnow(materialPos+vec3(0.,205.*drift,0.),precip.x);
    float terrace=smoothstep(.33,.84,surfaceNormal.y+.28*drift);
    float deposited=smoothstep(.05,.89,settled*(1.11+.61*drift))*terrace;
    coverIce=max(coverIce*smoothstep(1920.,2210.,p.y),deposited);
    float cavities=.816+.206*n.y+.14*ridge+.12*rock+.38*runnel;
    float sunlit=smoothstep(-.02,.52,exposure+rock*.19+reliefNoise*.31)*(1.-.88*shadow);
    sunlit*=mix(.49,1.,max(deposited,smoothstep(2490.,3500.,p.y+ridge*197.)));
    vec3 cold=mix(vec3(.526,.682,.87),vec3(.388,.464,.584),alpenglow);
    vec3 warm=mix(vec3(1.11,1.115,1.14),vec3(1.49,.899,.618),alpenglow);
    vec3 snow=mix(cold,warm,sunlit)*cavities*light;
    float relief=.71+.41*grey+.16*rock+.14*crag+.23*reliefNoise+.31*runnel;
    color*=1.+.33*reliefNoise*pack;
    relief=mix(relief,.88+.14*rock+.15*reliefNoise+.156*runnel,deposited);
    color=mix(color,snow*relief,coverIce*mix(.88,.96,deposited));
    float ice=max(coverIce,smoothstep(.48,.85,grey)*pack*slope);
    color+=vec3(.47,.172,.066)*sunlit*pack*alpenglow*(1.-coverIce)*light;
    // Roll off the white shoulder before writing into the 8-bit scene.
    // Otherwise sunlit snow loses both its sky tint and its relief.
    float peak=max(color.r,max(color.g,color.b));
    float bright=max(0.,peak-.72);
    color*=mix(1.,min(1.,(.72+.28*bright/(.28+bright))/max(.001,peak)),max(deposited,smoothstep(1920.,2200.,p.y)));
    if(lowPower<.5&&ice>.002){
      color+=ice*snowRelief(materialPos,n,rd,pixelScale,sunlit,color);
      color=mix(color,iceFractures(materialPos,surfaceNormal,pixelScale,sunlit,color),ice);
#ifdef TIER_MAX
      float firn=pow(max(0.,dot(reflect(rd,n),sun)),96.)*sunlit*(1.-smoothstep(4.,24.,pixelScale));
      color+=sunTint()*firn*ice*.14*light;
#endif
    }
  }
#endif
  if(water<.05){
    float shade=1.-smoothstep(.03,.59,exposure)*(1.-shadow);
    color*=mix(vec3(1.),vec3(.69,.82,.98),alpenglow*shade*.84);
    color+=vec3(.008,.02,.045)*alpenglow*shade;
  }
  if(water>.002){
    vec3 basin=mix(color,vec3(.055,.316,.375)*light,.29);
    // Lake Zürich and the Limmat carry no glacial silt: dark, greyish green.
    basin=mix(basin,vec3(.115,.2,.18)*light,.8*(1.-smoothstep(407.5,411.,p.y)));
    if(shore.g>.001){
      // The second mask channel measures distance to land, in metres.
      float shoreMetres=21.*(1.-shore.g);
      float runup=noise3(vec3(p.xz*.31,.172*time))-.5;
      float wash=(.22+.39*precip.x+.035*windSpeed)*sin(shoreMetres*2.3+1.58*time+runup*3.);
      float edge=max(.0,shoreMetres+wash+runup*.54);
      float shallow=1.-smoothstep(.26,19.7,edge);
      vec3 shoal=mix(vec3(.112,.4,.385),vec3(.33,.45,.365),exp(-edge*.437));
      basin=mix(basin,shoal*light*(1.-.33*shadow),.58*shallow);
      if(lowPower<.5&&pixelScale<.72){
        vec2 bottom=p.xz+.24*vec2(runup,wash);
        vec4 ripple=reliefTap(p*4.69+vec3(.0,.32*time,.0),pixelScale*5.1);
        vec4 sand=facet(bottom*6.82+ripple.xy*.5,pixelScale*7.);
        float caustic=noise3(vec3(bottom*.86,time*.29))-.5;
        float pools=exp(-edge*.16)*(1.-smoothstep(.18,.72,pixelScale));
        basin*=1.+pools*(.27*sand.y+.36*caustic+.19*ripple.x-.16*(1.-smoothstep(.02,.27,sand.r)));
      }
      float lace=(1.-smoothstep(.08,1.14,edge))*smoothstep(-.36,.22,runup);
      float train=1.-smoothstep(.0,.42,abs(sin(edge*1.41+time*1.32+runup*2.43)));
      lace+=.42*train*exp(-edge*.41)*(1.-smoothstep(.14,.75,pixelScale));
      basin+=vec3(.26,.35,.326)*light*lace*(.28+.31*precip.x+.019*windSpeed);
    }
    color=mix(color,basin,water);
  }
  if(water>.01&&reflectionPass<.5){
    float wave=noise3(vec3(p.xz*vec2(.062,.21),time*.14))-.5;
#ifdef TIER_LOW
    vec3 nw=normalize(vec3(wave*.085,1.,wave*.055));
#else
    float ripple=noise3(vec3(p.xz*.72,time*.45))-.5;
    vec3 nw=normalize(vec3(wave*.095,1.,ripple*.075));
#endif
    vec3 reflected=reflect(rd,nw);
    float spec=pow(max(0.,dot(reflected,sun)),450.);
    vec3 lake=mix(color*vec3(.76,1.04,1.13),airColor(reflected),.075+.59*pow(1.-abs(rd.y),4.));
    color=mix(color,lake+spec*vec3(1.,.89,.6)+wave*.033,water);
  }
  if(lowPower<.5&&water<.05&&p.y<2680.)color=pasture(materialPos,surfaceNormal,turfScale,dist,raw,color,(1.-shadow)*(1.-.74*precip.x));
  color*=mix(vec3(1.),vec3(.711,.93,1.58),night);
  if(night>.004||dusk>.18)color+=cityLights(p,n,dist,water,raw);
  color=runwaySurface(color,p,dist,rd,shadow);
  color=planeLighting(color,p);
  if(pulse>.001)color+=vec3(.36,.48,.99)*pulse*exp(-length(bolt-p)*.00061);
  vec4 sky=texture(skyMap,gl_FragCoord.xy/viewport);
  vec4 packedRange=texture(rangeMap,gl_FragCoord.xy/viewport);
  vec2 cloudRange=(packedRange.xy+packedRange.zw/255.)*56000.;
  vec4 atmospheric=cloudAtmosphere(color,vpos,sky,cloudRange);
  atmospheric.rgb+=vec3(.067,.085,.112)*alpenglow*exp(-abs(p.y-1330.)/490.)*smoothstep(1400.,9300.,dist)*(1.-atmospheric.a);
  // Thin, wind-advected ribbons of mist drift across saddles at dusk.
#ifndef TIER_LOW
  if(lowPower<.5 && alpenglow>.015 && dist>2600. && frontMotion.w==0. && waterLine<-1000.){
    float depth=0.;
    vec3 wind=vec3(windAxis.x,0.,windAxis.y)*time*windSpeed;
    float reach=min(dist,21000.);
#ifdef TIER_MAX
    const int mistSteps=7;
#else
    const int mistSteps=5;
#endif
    for(int j=0;j<mistSteps;j++){
      vec3 w=eye+vpos*((float(j)+.51)/(float(mistSteps))*reach/dist)-wind;
      float field=noise3(w*vec3(.00042,.00086,.00053));
      float height=w.y-1880.-(field-.5)*1130.;
      float layer=1.-smoothstep(40.,311.,abs(height));
      if(layer>0.)depth+=layer*smoothstep(.52,.829,field+.17*(noise3(w*.0027)-.5));
    }
    float amount=(1.-exp(-reach*depth*(.000057*5./float(mistSteps))))*alpenglow*(1.-atmospheric.a);
    atmospheric.rgb=mix(atmospheric.rgb,mix(vec3(.475,.592,.756),vec3(1.,.71,.559),smoothstep(-.2,.78,dot(rd,sun))),amount*.78);
  }
#endif
  frag=vec4(atmospheric.rgb,1.-water*(1.-atmospheric.a));
}`
  )
}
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
function bindDummyTextures(gl) {
  for (const unit of [14, 15, 29]) {
    gl.activeTexture(gl.TEXTURE0 + unit)
    const tex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, 1, 1)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }
  const zero = new Uint8Array(4)
  for (const unit of [21, 24]) {
    gl.activeTexture(gl.TEXTURE0 + unit)
    const tex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, zero)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }
  gl.activeTexture(gl.TEXTURE0 + surfaceUnit)
  const arr = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, arr)
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, zero)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

  gl.activeTexture(gl.TEXTURE0 + environmentUnit)
  const cube = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, cube)
  for (let i = 0; i < 6; i++) {
    gl.texImage2D(
      gl.TEXTURE_CUBE_MAP_POSITIVE_X + i,
      0,
      gl.RGBA8,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      zero,
    )
  }
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.activeTexture(gl.TEXTURE0)
}
export class AtmosphereCore {
  constructor(gl, lowPower = false, hq = null) {
    this.gl = gl
    this.lowPower = lowPower
    this._hq = hq
    this._hqPromise = null
    this._groundUniforms = {}
    this._overlayUniforms = {}
    this.frame = 0
    this.snowCover = null
    this.cumulusRequested = false
    const initialTier = lowPower ? 'low' : 'std'
    this.loadTowns = townLights(gl, lowPower)
    this._skyPrograms = {
      [initialTier]: program(gl, full, viewGLSL + buildCloudShader(initialTier)),
    }
    this._groundPrograms = {
      [initialTier]: program(gl, groundVert, buildGroundFrag(initialTier)),
    }
    this._activeTier = initialTier
    this.sky = this._skyPrograms[initialTier]
    this.backdrop = program(gl, full, backdrop)
    this.layers = new CloudPass(gl, full, this.sky)
    this.cloudBudget = new CloudBudget(gl)
    this.ground = this._groundPrograms[initialTier]
    this._lastCloudRev = ''
    this._lastCloudEye = new Float32Array(3)
    this._lastCloudF = new Float32Array(3)
    this._lastCloudR = new Float32Array(3)
    this._lastCloudScale = 1
    this._lastCloudValid = false
    fractureTexture(gl, lowPower ? 128 : 256)
    this.drops = program(gl, full, rainFrag)
    this._uniforms = /** @type {any} */ ({})
    this._geoUV = new Float32Array(4)
    this._viewport = new Float32Array(2)
    this._lens = new Float32Array(2)
    this._strip = new Float32Array(4)
    this._dimensions = new Float32Array(2)
    this._streamOrigin = new Float32Array(3)
    this._burnOrigin = new Float32Array(4)
    this._lamp = new Float32Array(3)
    this._lightOut = {
      sun: new Float32Array(3),
      moon: new Float32Array(3),
      sunset: new Float32Array(4),
      inversion: new Float32Array(2),
      fractus: new Float32Array(3),
      cloudLayer: new Float32Array(2),
      windAxis: new Float32Array(2),
    }
    this._basin = new Float32Array(3)
    this._viewMat = new Float32Array(9)
    this._defaultStrike = { pulse: 0, bolt: [0, 0, 0] }
    this._defaultSunUniforms = {
      microSun: 29,
      nearSun: 14,
      farSun: 15,
      sunBasis: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      areas: [65, 810, 13200],
      shadowPass: 0,
    }
    this._defaultFront = [0, 0, 0, 0]
    this._defaultWind = [0.978, 0.208]
    this._defaultZero2 = [0, 0]
    this._defaultFire = [0, 0, 0, 1]
    this._defaultZero4 = [0, 0, 0, 0]
    this._defaultUp = [0, 1, 0]
    this._defaultStream = [1e6, 1e6, 1]
    if (lowPower || !hq) {
      bindDummyTextures(gl)
      this.weatherMap = null
      this.shower = null
      this.windshield = null
      this.sunMaps = null
      this.cloudShadow = null
      this.mirror = null
      this.environment = null
      this.surfaces = null
      this.groundCover = null
      this.optics = { enabled: false, response: { hdr: false }, begin() {}, resolve() {}, finish() {} }
      this._opticsReal = false
    } else {
      this.weatherMap = new WeatherMap(gl)
      this.shower = new hq.Shower(gl)
      this.windshield = new hq.Windshield(gl)
      this.sunMaps = new SunMaps(gl)
      this.optics = new hq.Optics(gl, full, viewGLSL)
      this._opticsReal = true
      this.cloudShadow = new hq.CloudShadow(gl, full, viewGLSL)
      this.mirror = new hq.LakeMirror(gl, full, viewGLSL, groundVert, this.layers, this.backdrop)
      this.environment = new Environment(gl, full, this.layers, this.backdrop, this.mirror.terrain)
      this.surfaces = surfaceMaps(gl, full)
      this.groundCover = new hq.GroundCover(gl, viewGLSL)
    }
    const noiseSize = lowPower ? 32 : 64
    const data = new Uint8Array(noiseSize ** 3)
    let seed = 723
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      data[i] = seed >>> 24
    }
    // Clouds sample the scalar field dozens of times per ray. Reserve
    // the larger, mipmapped gradient texture for the terrain pass only.
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_3D, gl.createTexture())
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.R8,
      noiseSize,
      noiseSize,
      noiseSize,
      0,
      gl.RED,
      gl.UNSIGNED_BYTE,
      data,
    )
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_3D, gl.createTexture())
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RGBA8,
      noiseSize,
      noiseSize,
      noiseSize,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      gradientVolume(data, noiseSize),
    )
    gl.generateMipmap(gl.TEXTURE_3D)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    this.cloudVolume = gl.createTexture()
    let cloudSeed = data
    if (cloudSeed.length < 3 * 32 ** 3) {
      cloudSeed = new Uint8Array(3 * 32 ** 3)
      cloudSeed.set(data, 0)
      cloudSeed.set(data, data.length)
      cloudSeed.set(data, data.length * 2)
    }
    this._uploadCloudVolume(32, cloudSeed.subarray(0, 3 * 32 ** 3))
    if (!lowPower) this.loadCumulus()
    gl.activeTexture(gl.TEXTURE0)
  }
  _uploadCloudVolume(size, cells) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE9)
    gl.bindTexture(gl.TEXTURE_3D, this.cloudVolume)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, size, size, size, 0, gl.RGB, gl.UNSIGNED_BYTE, cells)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.activeTexture(gl.TEXTURE0)
  }
  loadCumulus() {
    if (this.cumulusRequested) return
    this.cumulusRequested = true
    fetch(import.meta.env.BASE_URL + 'cumulus.bin', { priority: 'low' })
      .then((r) => r.arrayBuffer())
      .then((buf) => {
        if (buf.byteLength !== 128 ** 3 * 3) throw Error('Unvollständiges Wolkenvolumen')
        this._uploadCloudVolume(128, new Uint8Array(buf))
      })
      .catch((e) => console.warn('Wolken im Ersatzmodus', e))
  }
  loadHighQuality() {
    return (this._hqPromise ??= import('./sky-hq.js').then((m) => (this._hq = m)))
  }
  ensureHighQuality() {
    if (this._opticsReal) return
    if (!this._hq) {
      void this.loadHighQuality()
      return
    }
    const gl = this.gl
    const hq = this._hq
    this._opticsReal = true
    this.optics = new hq.Optics(gl, full, viewGLSL)
    this.sunMaps ??= new SunMaps(gl)
    this.cloudShadow ??= new hq.CloudShadow(gl, full, viewGLSL)
    this.mirror ??= new hq.LakeMirror(gl, full, viewGLSL, groundVert, this.layers, this.backdrop)
    this.environment ??= new Environment(gl, full, this.layers, this.backdrop, this.mirror.terrain)
    this.surfaces ??= surfaceMaps(gl, full)
    this.groundCover ??= new hq.GroundCover(gl, viewGLSL)
    this.shower ??= new hq.Shower(gl)
    this.loadCumulus()
    this.loadTowns?.()
  }
  render(cam, world, settings, flight, direction, aircraft, time, strike = null, buildings) {
    const s = strike ?? this._defaultStrike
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
    const lightState = lighting(settings, floor, this._lightOut)
    const qTier = getQualityTier(settings.quality)
    const wantedTier = qTier.shaderTier
    if (!this._groundPrograms[wantedTier]) {
      this._groundPrograms[wantedTier] = program(gl, groundVert, buildGroundFrag(wantedTier), true)
    }
    if (!this._skyPrograms[wantedTier]) {
      this._skyPrograms[wantedTier] = program(gl, full, viewGLSL + buildCloudShader(wantedTier), true)
    }
    const wantG = this._groundPrograms[wantedTier]
    const wantS = this._skyPrograms[wantedTier]
    if (wantG.ready() && wantS.ready()) {
      this.ground = wantG
      this.sky = wantS
      this.layers.shader = wantS
      this._activeTier = wantedTier
    }
    if (settings.quality > 0) this.ensureHighQuality()
    if (lightState.dusk > 0.05 || lightState.night > 0.05) this.loadTowns?.()
    const { sun } = lightState
    const local = settings.weather === 6 ? weatherAt(settings, cam.pos, time, world.grid) : null
    if (settings.weather === 6) this.weatherMap ??= new WeatherMap(gl)
    const frontMotion = this.weatherMap
      ? this.weatherMap.state(settings, time, cam.pos)
      : this._defaultFront
    this.airframe = flight
    this.direction = direction
    if (this.shower && (local || lightState.rain))
      this.shower.move(cam.pos, time, local?.wind ?? settings.wind, lightState.windAxis)
    const liveSnow = Boolean(
      settings.live &&
      (settings.live.snow ||
        (lightState.rain > 0 && cam.pos[1] >= (settings.live.freezingLevelM ?? Infinity))),
    )
    const shade = aircraft.projectShadow(
      flight,
      direction,
      sun,
      settings.liveries?.[flight.spec.id] ?? 0,
    )
    const width = gl.drawingBufferWidth,
      height = gl.drawingBufferHeight
    const river = world.grid.pos ? riverFrame(world.grid) : null
    const sunUniforms = this.sunMaps
      ? this.sunMaps.update(world, buildings, cam, settings, sun, flight.ground)
      : this._defaultSunUniforms
    let streamOrigin
    if (river) {
      streamOrigin = this._streamOrigin
      streamOrigin[0] = river.x
      streamOrigin[1] = river.z
      streamOrigin[2] = river.k
    } else streamOrigin = this._defaultStream
    const geoUV = this._geoUV
    geoUV[0] = (world.grid.lon - 5.25) / 6
    geoUV[1] = (48.1 - world.grid.lat) / 2.8
    geoUV[2] = 1 / (6 * world.grid.east)
    geoUV[3] = 1 / (2.8 * world.grid.north)
    const viewport = this._viewport
    viewport[0] = width
    viewport[1] = height
    const lens = this._lens
    lens[0] = cam.tan * cam.aspect
    lens[1] = cam.tan
    let burnOrigin
    if (flight.wreck?.fire) {
      burnOrigin = this._burnOrigin
      burnOrigin[0] = flight.wreck.origin[0]
      burnOrigin[1] = flight.wreck.origin[1]
      burnOrigin[2] = flight.wreck.origin[2]
      burnOrigin[3] = flight.wreck.radius
    } else burnOrigin = this._defaultZero4
    let lamp
    if (flight.systems?.landing) {
      const fx = direction.f[0],
        fy = direction.f[1] - 0.093,
        fz = direction.f[2]
      const inv = 1 / (Math.hypot(fx, fy, fz) || 1)
      lamp = this._lamp
      lamp[0] = fx * inv
      lamp[1] = fy * inv
      lamp[2] = fz * inv
    } else lamp = this._defaultUp
    const stripVec = this._strip
    stripVec[0] = strip.x
    stripVec[1] = strip.z
    stripVec[2] = strip.dx
    stripVec[3] = strip.dz
    const dims = this._dimensions
    dims[0] = strip.length
    dims[1] = strip.width
    const uniforms = this._uniforms
    Object.assign(uniforms, lightState, sunUniforms, s, shade, contactLight(flight, direction))
    uniforms.hdrSky = this.optics.response.hdr && settings.quality > 0
    uniforms.streamOrigin = streamOrigin
    uniforms.surfaceWind = settings.live?.axis ?? this._defaultWind
    uniforms.lowPower = +(settings.quality === 0)
    uniforms.snow = +liveSnow
    uniforms.snowState = (this.snowCover ??= new SnowCover()).step(world.grid, settings, time)
    uniforms.basin = valleyGradient(world.grid, cam.pos, floor, this._basin)
    uniforms.frontMotion = frontMotion
    uniforms.frontSun = frontMotion[3]
      ? frontSun(cam.pos, frontMotion, lightState, (p) => world.visibleSurface(p))
      : 0
    uniforms.frontMap = 21
    uniforms.frontOrigin = this.weatherMap?.origin ?? this._defaultZero2
    uniforms.towns = 16
    uniforms.geoUV = geoUV
    uniforms.frame = this.frame++ % 256
    uniforms.skyMap = 5
    uniforms.mistMap = 5
    uniforms.mistRange = 10
    uniforms.aerialObjects = 0
    uniforms.waterLine = -12000
    uniforms.cloudTex = 9
    uniforms.rangeMap = 10
    uniforms.lakeMask = 11
    uniforms.fractures = 23
    uniforms.parentMap = 4
    uniforms.viewport = viewport
    const vm = this._viewMat
    vm[0] = cam.r[0]
    vm[1] = cam.u[0]
    vm[2] = cam.f[0]
    vm[3] = cam.r[1]
    vm[4] = cam.u[1]
    vm[5] = cam.f[1]
    vm[6] = cam.r[2]
    vm[7] = cam.u[2]
    vm[8] = cam.f[2]
    uniforms.view = vm
    uniforms.lens = lens
    uniforms.eye = cam.pos
    uniforms.incident = +!!flight.wreck
    uniforms.firelight = flight.wreck?.ball ?? this._defaultFire
    uniforms.burnOrigin = burnOrigin
    uniforms.flash = flight.wreck?.flash ?? 0
    uniforms.fireGlow = flight.wreck?.glow ?? 0
    uniforms.aircraft = flight.pos
    uniforms.lamp = lamp
    uniforms.sun = sun
    uniforms.time = time
    uniforms.noiseTex = 1
    uniforms.ortho = 0
    uniforms.numberTex = 2
    uniforms.strip = stripVec
    uniforms.dimensions = dims
    uniforms.apronID = strip.apronID
    const hour = settings.hour ?? 12
    const dHour =
      this.revHour == null
        ? Infinity
        : Math.min(Math.abs(hour - this.revHour), 24 - Math.abs(hour - this.revHour))
    if (dHour > 0.08) {
      this.revHour = hour
      this.revHourEpoch = (this.revHourEpoch ?? 0) + 1
    }
    const blending = Boolean(settings.live?.blending)
    const fo = settings.weather === 6 ? settings.frontOffset : 0
    const fe = settings.weather === 6 ? settings.frontEpoch : 0
    const rw = blending ? 'blend' : settings.wind
    const lt = blending ? 'blend' : settings.live?.time
    const c0 = blending ? 'blend' : uniforms.cloudLayer[0]
    const c1 = blending ? 'blend' : uniforms.cloudLayer[1]
    const prevRev = this._revParts
    if (
      !prevRev ||
      prevRev[0] !== settings.weather ||
      prevRev[1] !== fo ||
      prevRev[2] !== fe ||
      prevRev[3] !== this.revHourEpoch ||
      prevRev[4] !== rw ||
      prevRev[5] !== lt ||
      prevRev[6] !== c0 ||
      prevRev[7] !== c1 ||
      prevRev[8] !== world.grid.lon ||
      prevRev[9] !== world.grid.lat
    ) {
      this._revParts = [
        settings.weather,
        fo,
        fe,
        this.revHourEpoch,
        rw,
        lt,
        c0,
        c1,
        world.grid.lon,
        world.grid.lat,
      ]
      this._revStr = this._revParts.join('/')
    }
    const revision = this._revStr
    gl.clear(gl.DEPTH_BUFFER_BIT)
    if (this.cloudShadow) this.cloudShadow.update(uniforms, settings.quality, revision)
    else {
      uniforms.shadowColumns = 24
      uniforms.columnPlane = this._defaultZero4
      uniforms.columnWind = this._defaultZero2
    }
    if (this.lowPower && qTier.id === 0) {
      uniforms.steps = qTier.cloudStepsLow
    }
    const cloudScaleBase = this.lowPower && qTier.id === 0 ? qTier.cloudScaleLow : qTier.cloudScale
    const canReuseClouds =
      this.lowPower &&
      qTier.id === 0 &&
      this._lastCloudValid &&
      this._lastCloudRev === revision &&
      (this.frame & 1) === 1 &&
      Math.hypot(
        cam.pos[0] - this._lastCloudEye[0],
        cam.pos[1] - this._lastCloudEye[1],
        cam.pos[2] - this._lastCloudEye[2],
      ) < 0.25 &&
      cam.f[0] * this._lastCloudF[0] + cam.f[1] * this._lastCloudF[1] + cam.f[2] * this._lastCloudF[2] >
        0.999998 &&
      cam.r[0] * this._lastCloudR[0] + cam.r[1] * this._lastCloudR[1] + cam.r[2] * this._lastCloudR[2] >
        0.999998
    if (canReuseClouds) {
      this.layers.history.bind()
    } else {
      this._lastCloudScale = this.cloudBudget.begin(settings.quality, uniforms.cover > 0.05, time)
      const scale = cloudScaleBase * this._lastCloudScale
      const w = Math.max(1, Math.round(width * scale)),
        h = Math.max(1, Math.round(height * scale))
      this.layers.render(uniforms, w, h, revision)
      this.cloudBudget.end()
      this._lastCloudRev = revision
      this._lastCloudEye[0] = cam.pos[0]
      this._lastCloudEye[1] = cam.pos[1]
      this._lastCloudEye[2] = cam.pos[2]
      this._lastCloudF[0] = cam.f[0]
      this._lastCloudF[1] = cam.f[1]
      this._lastCloudF[2] = cam.f[2]
      this._lastCloudR[0] = cam.r[0]
      this._lastCloudR[1] = cam.r[1]
      this._lastCloudR[2] = cam.r[2]
      this._lastCloudValid = true
    }
    if (settings.quality && this.surfaces) this.surfaces()
    uniforms.motionBlur = settings.motionBlur
    if (this.environment)
      this.environment.update(world, uniforms, settings.quality, revision, this.optics.response.hdr)
    else {
      uniforms.environmentMap = environmentUnit
      uniforms.surfaceMaps = surfaceUnit
      uniforms.environmentPower = 0
      uniforms['skyCube[0]'] = analyticSky(uniforms).flat()
    }
    this.mirror?.render(
      world,
      cam,
      uniforms,
      settings.quality,
      buildings,
      revision,
      this.optics.response.hdr,
    )
    this.optics.begin(width, height, settings.quality, uniforms, revision)
    if (!this.optics.enabled) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.bindVertexArray(null)
    }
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
    const gu = Object.assign(this._groundUniforms, uniforms)
    gu.noiseTex = 6
    world.draw(this.ground, gu)
    this.groundCover?.draw(world, uniforms, settings.quality, cam.pos[1] - flight.ground)
    if (local) uniforms.rain = local.rain
    // The terrain already composes the sky and water masks. Draw later
    // objects through the same extinction field as the ground behind them.
    uniforms.aerialObjects = 1
    return uniforms
  }
  cycleWiper(f) {
    if (!this.windshield) {
      if (!this._hq) {
        void this.loadHighQuality()
        return ''
      }
      this.windshield = new this._hq.Windshield(this.gl)
    }
    this.windshield.select(f)
    return this.windshield.water.wiper.cycle(f.systems.master)
  }
  overlay(uniforms, inside, speed, cockpit) {
    if (
      !this.windshield &&
      (uniforms.rain > 0 || (inside && ['liner', 'twin', 'heli'].includes(this.airframe?.spec?.id)))
    ) {
      if (this._hq) this.windshield = new this._hq.Windshield(this.gl)
      else void this.loadHighQuality()
    }
    const glass = this.windshield
    if (!glass && !uniforms.rain) return
    if (glass) glass.update(this.airframe, this.direction, uniforms, inside)
    const showGlass = glass && inside && (glass.water.count || glass.water.wiper.present)
    if (!uniforms.rain && !showGlass) return
    const gl = this.gl
    gl.disable(gl.DEPTH_TEST)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA)
    const u = Object.assign(this._overlayUniforms, uniforms)
    u.inCabin = +inside
    u.slipstream = Math.min(160, speed)
    gl.bindVertexArray(null)
    if (uniforms.rain) {
      if (this.optics.enabled && this.shower) this.shower.draw(u)
      else {
        this.drops.use(u)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
    }
    if (showGlass) glass.draw(u, cockpit)
    gl.disable(gl.BLEND)
  }
}
