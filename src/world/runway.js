import { apronFor } from './apron-layout.js'
import { airports, ends } from '../flight/data.js'

import { texture } from '../engine/gl.js'

export function runway(grid, code) {
  const [name, number, lon, lat] = airports[code]
  const [toLon, toLat, width] = ends[code]
  const [x, , z] = grid.pos(lon, lat)
  const [tx, , tz] = grid.pos(toLon, toLat)
  const length = Math.hypot(tx - x, tz - z)
  const dx = (tx - x) / length,
    dz = (tz - z) / length
  return {
    code,
    apronID: apronFor(code)?.id ?? 0,
    name,
    number,
    x,
    z,
    dx,
    dz,
    length,
    width,
    heading: Math.atan2(dx, -dz),
    relative(px, pz) {
      const along = (px - x) * dx + (pz - z) * dz,
        side = (px - x) * -dz + (pz - z) * dx
      return { along, side, inside: along >= 0 && along <= length && Math.abs(side) <= width / 2 }
    },
  }
}
export function landingReport(f, rwy) {
  const { x, z, vs } = f.touchdown
  const { inside, side } = rwy.relative(x, z)
  return (
    (inside ? rwy.code + ' · Piste ' + rwy.number : 'Aussenlandung') +
    '   /   ' +
    Math.round(Math.abs(vs) * 196.85) +
    ' ft/min' +
    (inside ? '   /   ' + Math.abs(side).toFixed(1) + ' m zur Mittellinie' : '')
  )
}
export function numberTexture(gl, number) {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 256
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.font = '900 236px Arial'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(number, 128, 151, 243)
  ctx.fillText(String(((+number + 17) % 36) + 1).padStart(2, '0'), 384, 151, 243)
  return texture(gl, c)
}
export const pavementFunctions = `
uniform vec4 strip;
uniform vec2 dimensions;
uniform sampler2D numberTex;
float hash(vec2 p){
  vec3 p3=fract(vec3(p.xyx)*.1031);
  p3+=dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}
float rect(vec2 p,vec2 size,float aa){
  vec2 delta=abs(p)-size;
  return 1.-smoothstep(-aa,aa,max(delta.x,delta.y));
}
`
export const runwayShader =
  pavementFunctions +
  `
// The pixel footprint on the runway is very long and narrow near the horizon.
// Integrate paint over each projected axis, retaining the area of subpixel lines.
float paintBand(float offset,float halfSize,float span){
  return clamp((halfSize-abs(offset))/span+.5,0.,min(1.,2.*halfSize/span));
}
float paintDashes(float position,float span,float phase,float period,float painted,vec2 limits){
  vec2 tips=clamp(position+vec2(-.5,.5)*span,limits.x,limits.y)-phase;
  vec2 cycle=floor(tips/period);
  vec2 integral=cycle*painted+clamp(tips-cycle*period,0.,painted);
  return clamp((integral.y-integral.x)/span,0.,1.);
}
vec3 mirrorGround(vec3 ray){return environmentPower>.5?mirrored(ray,.12):airColor(ray);}
vec3 runwaySurface(vec3 original,vec3 p,float dist,vec3 rd,float shadow){
  vec2 rel=p.xz-strip.xy;
  float L=dimensions.x,hw=dimensions.y*.5;
  float side=dot(rel,vec2(-strip.w,strip.z));
  float along=dot(rel,strip.zw);
  float d=min(along,L-along),x=abs(side);
  vec2 coord=vec2(side,along);
  // Derivatives must be taken before the early exit, abs or any repetition.
  vec2 dx=dFdx(coord),dy=dFdy(coord);
  if(x>hw+17.||d< -8.||dist>11000.)return original;
  vec2 footprint=max(vec2(.012),1.14*sqrt(dx*dx+dy*dy));
  float across=footprint.x,forward=footprint.y;
  float asphalt=paintBand(side,hw,across)*paintBand(along-.5*L,.5*L,forward);
  float stripe=paintBand(x-hw+1.,.26,across);
  float center=paintBand(side,.32,across)*paintDashes(along,forward,14.,60.,30.,vec2(72.,L-72.));
  float threshold=paintDashes(x,across,hw*.0305,hw/8.,hw*.064,vec2(1.9,hw-1.7))*paintBand(d-18.,13.,forward);
  float target=paintBand(x-hw*.47,hw*.122,across)*paintBand(d-min(L*.18,315.),22.,forward);
  float touchdown=paintBand(x-hw*.48,hw*.075,across)*paintDashes(d,forward,-5.,150.,20.,vec2(100.,min(780.,L*.36)));
  float digit=paintBand(side,8.,across)*paintBand(d-51.,13.5,forward);
  if(digit>0.){
    vec2 scale=vec2(1./32.,-1./27.)*(along>L*.5?-1.:1.);
    vec2 uv=vec2(side*scale.x+(along>L*.5?.75:.25),.5-(d-51.)/27.);
    digit*=textureGrad(numberTex,uv,dx*scale,dy*scale).a;
  }
  float markings=max(max(max(stripe,center),max(threshold,target)),max(touchdown,digit));
  float close=1.-smoothstep(17.,220.,dist);
  float medium=1.-smoothstep(105.,1650.,dist);
  // Avoid replacing the aliasing of the paint with sparkling asphalt.
  // Interpolate the aggregate and roll off each band as it becomes subpixel.
  float span=max(across,forward);
  float coarse=(noise3(vec3(coord*.092,1.3))-.5)*(1.-smoothstep(6.,20.,span));
  float wear=mix(noise3(vec3(coord*vec2(1.7,.019),7.6)),.5,smoothstep(.65,2.,max(across*1.7,forward*.019)));
  float grain=(noise3(vec3(coord*49.,3.))-.5)*(1.-smoothstep(.013,.043,span));
  float fines=(noise3(vec3(coord*13.,9.))-.5)*(1.-smoothstep(.052,.158,span));
  float mottling=(noise3(vec3(coord*vec2(6.1,2.6),14.))-.5)*(1.-smoothstep(.65,2.,max(across*6.1,forward*2.6)));
  // Single stones and bitumen, one tone per cell, up to a size of two pixels.
  vec2 oblique=mat2(.819,.574,-.574,.819)*coord;
  float stones=(hash(floor(oblique*26.))-.5)*(1.-smoothstep(.022,.06,span))+
    (hash(floor(oblique.yx*15.7+.37))-.5)*.55*(1.-smoothstep(.035,.09,span));
  // Bitumen-filled cracks wander through older sections of the surface.
  float seal=0.,repair=0.;
  if(medium>.01){
    vec2 bent=coord*.21+.9*vec2(noise3(vec3(coord*.33,21.)),noise3(vec3(coord*.33,34.)));
    float vein=abs(noise3(vec3(bent,5.))-.5);
    float aged=smoothstep(.5,.66,noise3(vec3(coord*.019,77.)));
    seal=aged*(1.-smoothstep(.004,.004+.05*max(.13,span),vein))*min(1.,.09/max(.03,span));
    // Relaid rectangles, a little darker and finer than their surroundings.
    vec2 plot=coord/vec2(4.6,19.);
    float lot=hash(floor(plot)+3.);
    vec2 rim=(.5-abs(fract(plot)-.5-.07*vec2(lot-.5,.5-lot)))*vec2(4.6,19.);
    repair=step(.955,lot)*smoothstep(.0,.04+across,rim.x-.45)*smoothstep(.0,.04+forward,rim.y-1.7);
  }
  vec2 panel=coord/vec2(5.3,7.75);
  float slab=(hash(floor(panel))-.5)*.023*(1.-smoothstep(2.,8.,span));
  vec2 seam=abs(fract(panel+.5)-.5);
  float crack=max(paintBand(seam.x*5.3,.011,across),paintBand(seam.y*7.75,.015,forward))*.115*close;
  float rubber=(1.-smoothstep(.1,2.94,abs(x-2.52+coarse*.6)))*
    (.035+.21*wear+.07*mix(hash(vec2(floor(side*9.),.5)),.5,smoothstep(.07,.25,across)))*smoothstep(42.,265.,d)*(1.-smoothstep(510.,1280.,d));
  rubber+=.053*(1.-smoothstep(.0,1.3,abs(x-4.3)))*wear;
  float chip=smoothstep(.32,.56,grain+fines*.57+mottling*.22)*close;
  float stripeWear=(.036+.12*wear+.43*chip+.045*coarse);
  float aggregate=(grain*.09+fines*.075+mottling*.03+stones*mix(.075,.045,repair))*close+(.026*wear+.054*coarse)*medium;
  float grooves=.016*cos(along*98.)*close*(1.-smoothstep(.016,.038,forward));
  vec3 pavement=mix(vec3(.298,.305,.318)+slab,vec3(.963,.958,.88),markings*(1.-stripeWear));
  pavement+=aggregate-rubber-crack+grooves-(1.-markings)*(.06*seal+.034*repair)*medium;
  float stripEdge=(1.-smoothstep(hw+3.,hw+4.6+coarse,x))*smoothstep(-5.,-.5,d);
  vec3 shoulder=vec3(.348,.353,.362)+coarse*.10+slab+aggregate*.84;
  float band=step(0.,d)*(1.-smoothstep(hw+7.,hw+16.,x));
  vec3 turf=vec3(.348,.385,.211)*(.88+coarse*.26+.06*step(.5,fract(along*.124)))+aggregate;
  // Mown grass keeps most of the tone of the meadow beside it.
  turf=mix(turf*light,original*(.93+.35*coarse),.55);
  vec3 base=mix(original,turf,.7*band*(1.-smoothstep(750.,2600.,dist)));
  pavement=mix(shoulder,pavement,asphalt);
  float wet=rain*smoothstep(-.6,.5,.23+coarse+fines*.082+wear*.05);
  // The low sun grazes the flat strip, most of its light is then blue sky.
  float beam=.55*(1.-.5*warmth)*(1.-.8*shadow);
  vec3 lit=light*mix(mix(vec3(.96,1.,1.04),vec3(.88,.96,1.09),warmth),sunTint(),beam)*(1.-shadow*.22);
  // Water stands in shallow hollows and along the seams of the slabs.
  float pool=rain*smoothstep(-.02,.24,coarse+.12*mottling*close+.06*(wear-.5)+.25*crack);
  pavement*=lit*(1.-wet*.5);
  float grazing=pow(1.-abs(rd.y),4.);
  vec3 reflection=mirrorGround(reflect(rd,normalize(vec3(.029*grain*(1.-pool),1.,.047*fines*(1.-pool)))));
  pavement=mix(pavement,reflection,wet*clamp(.05+.62*grazing+.16*coarse+pool*(.07+.3*grazing),0.,.86));
  float glint=pow(max(.0,dot(reflect(rd,vec3(0.,1.,0.)),sun)),90.);
  if(environmentPower>.5){
    vec3 stones=normalize(vec3(.12*grain+.05*mottling,1.,.12*fines));
    pavement=sqrt(max(vec3(0.),pavement)*max(vec3(0.),pavement)+(1.-shadow)*sunGloss(stones,rd,mix(.52+.12*wear,.17,wet),1.-.7*rain));
  }else pavement+=sunTint()*glint*(.12+.22*wet)*(.57+wear*.6);
  if(wet>.06&&dist<900.){
    // Project the repeating runway lights through their reflected height.
    float period=L/ceil(L/56.);
    vec2 camera=vec2(dot(eye.xz-strip.xy,vec2(-strip.w,strip.z)),dot(eye.xz-strip.xy,strip.zw));
    float stretch=max(.42,eye.y-p.y);
    for(int row=0;row<2;row++){
      vec2 lamp=coord+(coord-camera)*(row==0?.085:.36)/stretch;
      float edge=row==0?abs(lamp.x-.55):abs(abs(lamp.x)-hw-.91);
      float dz=abs(mod(lamp.y+.5*period,period)-.5*period);
      float streak=exp(-dz/(.76+dist*.061))*exp(-edge/(.108+dist*.0067));
      vec3 hue=row==0?vec3(1.,.94,.769):vec3(1.,.769,.405);
      pavement+=hue*wet*streak*(.55+.58*fines+.33*grain)*(1.-smoothstep(150.,888.,dist));
    }
  }
  float studs=length(vec2(side-.6,mod(along,15.)-7.5));
  float studDetail=close*(1.-smoothstep(.075,.39,span));
  pavement=mix(pavement,vec3(.128,.136,.149),studDetail*(1.-smoothstep(.136,.161,studs)));
  pavement+=vec3(1.,.93,.78)*studDetail*(1.-smoothstep(.027,.091,studs));
  return mix(base,pavement,stripEdge);
}
`
