// The shared 64³ volume already supplies the weather and foliage noise.
// Keep its red channel byte-exact. Central differences in GBA give a
// coherent normal at each mip without six extra shader reads per layer.
export function gradientVolume(data) {
  const result = new Uint8Array(data.length * 4)
  for (let i = 0; i < data.length; i++) {
    result[4 * i] = data[i]
    for (let axis = 0; axis < 3; axis++) {
      const stride = 1 << (axis * 6),
        mask = 63 * stride
      const base = i & ~mask
      const a = data[base | ((i + stride) & mask)]
      const b = data[base | ((i - stride) & mask)]
      result[4 * i + axis + 1] = (256 + a - b) >> 1
    }
  }
  return result
}

export const materialGLSL = `
// Explicit footprint in metres. Ground pixels often span a large range of
// scales at grazing angles, even when they are only metres from the pilot.
vec4 reliefTap(vec3 q,float cells){
  vec4 v=textureLod(noiseTex,q/64.,clamp(log2(max(cells,1.)),0.,6.));
  return vec4(v.r-.5,v.gba-vec3(128./255.));
}
vec3 displacedNormal(vec3 n,vec3 grad){
  return normalize(n-(grad-n*dot(n,grad)));
}
float outcrop(vec3 p,float px,float weight,inout vec3 raw,inout vec3 n){
  if(weight<.006||px>19.)return 0.;
  vec3 q=p;
  q.y+=p.x*.112-p.z*.063;
  float warp=(noise3(q*.019)-.5)*6.1+(noise3(q*.076)-.5)*1.42;
  q.y+=warp;
  vec4 bed=reliefTap(q*vec3(.091,.64,.083),px*.54);
  vec4 joint=reliefTap(q*vec3(.29,.093,.235),px*.31);
  float split=1.-smoothstep(.009,.091,abs(joint.x+.04));
  float ledge=1.-smoothstep(.008,.103,abs(bed.x+.062));
  float local=1.-smoothstep(.6,6.,px);
  float face=1.-smoothstep(5.,19.,px);
  vec3 shale=mix(vec3(.346,.36,.384),vec3(.636,.59,.532),noise3(q*.084));
  raw=mix(raw,shale,.39*weight*face*(1.-smoothstep(.48,.82,raw.b)));
  // Weathered ledges and steep cross-cutting seams have different tangent
  // directions. Relief affects the sun term, not the shoreline or shadows.
  float stone=.41*bed.x;
  if(local>.001){
    vec4 grit=reliefTap(p*.74,px*.95);
    vec3 tilt=bed.yzw*vec3(.27,1.03,.24)+joint.yzw*vec3(.67,.31,.62);
    tilt+=grit.yzw*.59;
    float pores=0.;
    if(px<.39){
      vec4 chips=reliefTap(q*4.6,px*6.);
      float near=1.-smoothstep(.09,.39,px);
      tilt+=chips.yzw*.55*near;
      pores=.21*chips.x*near;
    }
    n=displacedNormal(n,weight*local*tilt);
    stone+=local*(.32*grit.x+pores-.183*split-.154*ledge);
  }
  return stone*weight*face;
}
vec3 pasture(vec3 p,vec3 n,float px,float dist,vec3 raw,vec3 color,float lit){
  float green=smoothstep(.009,.062,raw.g-raw.r)*smoothstep(.007,.071,raw.g-raw.b);
  float grass=green*smoothstep(.42,.90,n.y)*(1.-smoothstep(2170.,2680.,p.y));
  if(grass<.008||px>9.)return color;
  // Preserve the field boundaries in the source image. A dark woodland
  // pixel gets crowns and interlocking shadows instead of short grass.
  float woods=1.-smoothstep(.147,.325,raw.g);
  float canopy=woods*smoothstep(92.,487.,dist)*(1.-smoothstep(2.,9.,px));
  vec4 patches=reliefTap(p*vec3(.133,.047,.133),px*.17);
  float mottling=.27*patches.x;
  if(canopy>.01){
    vec4 crown=reliefTap(p*vec3(.27,.11,.27),px*.35);
    float facing=dot(sun.xz,crown.yw);
    float canopyLight=lit*facing*.63+crown.x*.49;
    mottling+=canopy*(canopyLight-.08);
  }
  if(px<1.35){
    vec4 tufts=reliefTap(p*vec3(1.55,.59,1.55),px*2.);
    mottling+=(1.-.86*woods)*(.36*tufts.x+.24*lit*dot(tufts.yw,sun.xz))*(1.-smoothstep(.26,1.35,px));
    if(px<.16){
      vec3 q=vec3(p.x+.71*p.z,p.y,p.z-.71*p.x);
      vec4 blades=reliefTap(q*vec3(17.,2.7,7.),px*21.);
      float tips=smoothstep(.109,.49,blades.x+.34*tufts.x);
      float fade=(1.-.81*woods)*(1.-smoothstep(.034,.16,px));
      mottling+=fade*blades.x*.52;
      color+=grass*fade*tips*vec3(.129,.12,.051)*(.24+.76*lit)*light;
    }
  }
  return color*(1.+grass*mottling*(1.-smoothstep(4.,9.,px)));
}
vec3 snowRelief(vec3 p,vec3 n,vec3 rd,float px,float sunlit,vec3 color){
  if(px>3.)return color;
  // Pack drifts in a fixed prevailing direction so changing wind while
  // paused does not spin existing snow patterns around the mountains.
  vec3 q=vec3(p.x+.46*p.z,p.y,p.z-.46*p.x);
  vec4 drifts=reliefTap(q*vec3(.157,.51,.78),px*.81);
  vec4 grain=reliefTap(p*1.8,px*2.2);
  vec3 tilt=drifts.yzw*vec3(.09,.19,.258)+grain.yzw*.16;
  vec3 micro=displacedNormal(n,tilt);
  float sheen=pow(max(0.,dot(reflect(rd,micro),sun)),42.);
  float glitter=(.067+.22*max(0.,grain.x))*sheen;
  float shade=.104*drifts.x+.078*grain.x+.45*(dot(micro,sun)-dot(n,sun))*sunlit;
  return (color*shade+vec3(.94,.971,1.)*glitter*sunlit*light)*(1.-smoothstep(.61,3.,px));
}
`
