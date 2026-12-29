import { snowGLSL } from '../engine/snow-cover.js'

// The shared 64³ volume already supplies the weather and foliage noise.
// Keep its red channel byte-exact. Central differences in GBA give a
// coherent normal at each mip without six extra shader reads per layer.
export function gradientVolume(data, size = 64) {
  const shift = Math.round(Math.log2(size))
  const result = new Uint8Array(data.length * 4)
  for (let i = 0; i < data.length; i++) {
    result[4 * i] = data[i]
    for (let axis = 0; axis < 3; axis++) {
      const stride = 1 << (axis * shift),
        mask = (size - 1) * stride
      const base = i & ~mask
      const a = data[base | ((i + stride) & mask)]
      const b = data[base | ((i - stride) & mask)]
      result[4 * i + axis + 1] = (256 + a - b) >> 1
    }
  }
  return result
}

// One periodic map for jointed rock, glacial fracture and river pebbles.
// The two nearest inclusions bound a cell wall. Store its distance and
// direction, plus an independent value per facet. Mipmap the result once
// rather than evaluating the neighbourhood along every camera ray.
export function fractureField(size = 256) {
  const cells = 16
  const field = new Uint8Array(4 * size * size)
  const seeds = new Float32Array(cells * cells * 3)
  let state = 0x6a09e667
  for (let i = 0; i < seeds.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    seeds[i] = state / 4294967296
  }
  for (let j = 0; j < size; j++) {
    const y = ((j + 0.5) * cells) / size
    for (let i = 0; i < size; i++) {
      const x = ((i + 0.5) * cells) / size
      let a = 10,
        b = 10,
        ax = 0,
        ay = 0,
        bx = 0,
        by = 0,
        random = 0
      for (let v = Math.floor(y) - 1; v <= Math.floor(y) + 1; v++) {
        for (let u = Math.floor(x) - 1; u <= Math.floor(x) + 1; u++) {
          const k = 3 * ((u & 15) + cells * (v & 15))
          const dx = u + 0.12 + 0.76 * seeds[k] - x
          const dy = v + 0.12 + 0.76 * seeds[k + 1] - y
          const d = dx * dx + dy * dy
          if (d < a) {
            b = a
            bx = ax
            by = ay
            a = d
            ax = dx
            ay = dy
            random = seeds[k + 2]
          } else if (d < b) {
            b = d
            bx = dx
            by = dy
          }
        }
      }
      const scale = 1 / Math.sqrt((ax - bx) ** 2 + (ay - by) ** 2)
      const index = 4 * (i + j * size)
      field[index] = Math.min(255, Math.round((b - a) * scale * 255))
      field[index + 1] = Math.round(random * 255)
      field[index + 2] = Math.round(127.5 + 127.5 * (ax - bx) * scale)
      field[index + 3] = Math.round(127.5 + 127.5 * (ay - by) * scale)
    }
  }
  return field
}

export function fractureTexture(gl, size = 256) {
  gl.activeTexture(gl.TEXTURE0 + 23)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    size,
    size,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    fractureField(size),
  )
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.activeTexture(gl.TEXTURE0)
}

export const materialGLSL = `
${snowGLSL}
uniform sampler2D fractures;
vec4 facet(vec2 p,float px){
  vec4 f=textureLod(fractures,p/16.,log2(max(1.,px*16.)));
  return vec4(f.r,f.g-.5,2.*f.ba-1.);
}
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
  // Stronger slope-based triplanar rock replacement on steep cliffs where
  // orthophotos stretch vertically.
  float cliffMask=1.-smoothstep(.35,.62,n.y);
  raw=mix(raw,shale,(.42+.48*cliffMask)*weight*face*(1.-smoothstep(.48,.82,raw.b)));
  // Weathered ledges and steep cross-cutting seams have different tangent
  // directions. Relief affects the sun term, not the shoreline or shadows.
  // The orthophoto stretches along near vertical surfaces. Project on two
  // crossing vertical planes there, matching the dip on either face.
  vec3 f=q*vec3(.043,.187,.051);
  f.xz+=vec2(.076,-.108)*f.y+joint.xy*.25;
  f.y+=.41*bed.x+.16*joint.z;
  float az=smoothstep(.19,.83,abs(n.z));
  vec4 slab=mix(facet(f.zy,px*.16),facet(f.xy,px*.16),az);
  float edge=(1.-smoothstep(.02,.19+px*.036,slab.x))*smoothstep(-.18,.15,bed.x+.37*joint.z);
  float cut=(1.-smoothstep(.4,5.3,px))*(.71+.44*joint.x);
  vec3 wall=vec3(slab.z*az,slab.w,slab.z*(1.-az));
  vec3 broken=mix(vec3(.322,.353,.391),vec3(.585,.539,.475),clamp(slab.y+.54+.47*bed.x,.0,1.));
  raw=mix(raw,broken,(.32+.28*cliffMask)*cut*weight*(1.-smoothstep(.48,.82,raw.b)));
  n=displacedNormal(n,wall*(.22+.5*edge)*cut*weight);
  float stone=.4*bed.x+cut*(.32*slab.y-.13*edge);
  if(local>.001){
    vec4 grit=reliefTap(p*.74,px*.95);
    vec3 tilt=bed.yzw*vec3(.27,1.03,.24)+joint.yzw*vec3(.67,.31,.62);
    tilt+=grit.yzw*.76;
    float pores=0.;
    if(px<.39){
      vec4 chips=reliefTap(q*4.6,px*6.);
      float near=1.-smoothstep(.09,.39,px);
      tilt+=chips.yzw*.68*near;
      pores=(.37*chips.x-.14*abs(chips.z))*near;
    }
    n=displacedNormal(n,weight*local*tilt);
    float chips=0.;
    if(px<.53){
      vec2 r=(q.xy+q.zy*vec2(-.51,.19))*vec2(.38,1.87)+grit.xy*.53;
      r.y+=grit.z*.97+.56*grit.w;
      vec4 seams=facet(r,px*1.9);
      float section=smoothstep(-.26,.13,grit.y+.7*grit.z+.75*joint.x);
      chips=(.3*seams.y-.12*section*(1.-smoothstep(.023,.16,seams.x)))*(1.-smoothstep(.13,.53,px));
    }
    stone+=local*(.34*grit.x+pores-.183*split-.154*ledge+chips);
  }
  return stone*weight*face;
}
float rubble(vec3 p,vec3 n,float px,vec3 raw,float lit,float strand){
  if(px>4.)return 0.;
  float grey=1.-smoothstep(.035,.154,max(raw.r,max(raw.g,raw.b))-min(raw.g,min(raw.r,raw.b)));
  float hill=smoothstep(1090.,1890.,p.y)*(1.-smoothstep(.81,.99,n.y));
  float weight=max(strand,grey*hill)*(1.-smoothstep(.45,.79,raw.b))*smoothstep(.36,.71,n.y);
  if(weight<.005)return 0.;
  vec2 pos=p.xz+vec2(.29,-.37)*p.y;
  vec4 drift=reliefTap(p*.093,px*.1);
  vec4 soil=reliefTap(p*.76,px*.83);
  float value=drift.x*.42+.37*soil.x;
  if(px<.51){
    vec4 debris=reliefTap(p*4.73,px*5.45);
    vec4 chips=facet(pos*vec2(2.61,3.37)+soil.xy*.84+debris.xy*.36,px*3.7);
    float edge=(1.-smoothstep(.012,.231,chips.x))*smoothstep(-.23,.21,debris.x+soil.y);
    float lobes=dot(chips.zw,sun.xz)*lit;
    value+=(.29*chips.y+.286*debris.x+(.113+.082*edge)*lobes-.23*edge)*(1.-smoothstep(.059,.51,px));
    if(px<.092){
      vec4 sand=facet(pos*11.8+p.zx*1.17+debris.xy*.73,px*13.);
      float gap=1.-smoothstep(.02,.166,sand.x);
      value+=(sand.y*.297-.235*gap+.19*dot(sand.zw,sun.xz)*lit)*(1.-smoothstep(.014,.092,px));
    }
  }
  return clamp(value,-.66,.59)*weight*(1.-smoothstep(1.,4.,px));
}
vec3 pasture(vec3 p,vec3 n,float px,float dist,vec3 raw,vec3 color,float lit){
  float green=smoothstep(.009,.062,raw.g-raw.r)*smoothstep(.007,.071,raw.g-raw.b);
  // Mown and sun-dried grass is straw yellow. Soil and roofs lack its green.
  float straw=smoothstep(.022,.06,raw.g-.5*(raw.r+raw.b))*smoothstep(.07,.15,raw.r-raw.b)*smoothstep(.3,.42,raw.g);
  green=max(green,straw);
  float grass=green*smoothstep(.42,.90,n.y)*(1.-smoothstep(2170.,2680.,p.y));
  grass*=1.-smoothstep(.26,.79,settledSnow(p,rain));
  if(grass<.008||px>9.)return color;
  // Preserve the field boundaries in the source image. A dark woodland
  // pixel gets crowns and interlocking shadows instead of short grass.
  float woods=1.-smoothstep(.147,.325,raw.g);
  if(woods>.035&&px<.43){
    float fine=1.-smoothstep(.122,.43,px);
    vec4 litter=reliefTap(p*vec3(1.76,.77,1.53),px*1.84);
    vec4 moss=reliefTap(p*.42,px*.55);
    vec4 flakes=facet(p.xz*vec2(5.7,9.1)+litter.xy*.71,px*9.7);
    vec3 soil=mix(vec3(.158,.103,.063),vec3(.239,.305,.127),smoothstep(-.22,.27,moss.x+.89*litter.x));
    soil*=light*(.72+.46*lit)*(.89+.66*flakes.y+.31*litter.x);
    color=mix(color,soil,.76*grass*woods*fine);
  }
  float canopy=woods*smoothstep(92.,487.,dist)*(1.-smoothstep(2.,9.,px));
  vec4 patches=reliefTap(p*vec3(.133,.047,.133),px*.17);
  vec4 meadow=reliefTap(p*vec3(.026,.014,.026),px*.031);
  float mottling=.32*patches.x+.18*meadow.x;
  // Alternating late-cut and flowering stands. Windrows only persist on
  // low gradients in the bright grass of the valley floor.
  float field=(1.-woods)*smoothstep(.93,.999,n.y)*(1.-smoothstep(820.,1420.,p.y));
  float ripe=smoothstep(-.14,.32,meadow.x+.52*patches.x);
  color=mix(color,color*vec3(1.07,1.01,.9),grass*ripe*(1.-woods)*(1.-smoothstep(4.,9.,px)));
  if(field>.015&&px<2.7){
    float course=dot(p.xz,vec2(.677,-.735))+meadow.x*2.35+patches.x*.31;
    float swath=cos(course*1.22);
    float stripe=1.-smoothstep(.51,2.7,px);
    mottling+=field*stripe*(.034*swath+.032*ripe*swath);
  }
  if(canopy>.01){
    vec4 crown=reliefTap(p*vec3(.27,.11,.27),px*.35);
    float facing=dot(sun.xz,crown.yw);
    vec4 tops=facet(p.xz*.193+meadow.xy+.12*crown.xz,px*.19);
    float clustering=.26*tops.y+.19*dot(tops.zw,sun.xz)*lit-.16*(1.-smoothstep(.04,.34,tops.x));
    float canopyLight=lit*facing*.63+crown.x*.49+clustering*(1.-smoothstep(.8,4.4,px));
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
      mottling+=fade*blades.x*.7;
      if(px<.05){
        // Single stems, and clover or buttercups scattered between them.
        vec4 stems=reliefTap(q*vec3(59.,8.,23.),px*62.);
        float crisp=fade*(1.-smoothstep(.012,.05,px));
        mottling+=crisp*(.85*stems.x+.5*lit*dot(stems.yw,sun.xz));
        float bloom=smoothstep(.2,.3,stems.x)*smoothstep(.04,.2,patches.x);
        color=mix(color,vec3(.72,.62,.2)*light*(.4+.6*lit),.5*grass*crisp*bloom);
      }
      color+=grass*fade*tips*vec3(.104,.097,.052)*(.24+.76*lit)*light;
    }
  }
  return color*(1.+grass*(mottling-.106*(1.-woods))*(1.-smoothstep(4.,9.,px)));
}
vec3 iceFractures(vec3 p,vec3 n,float px,float sunlit,vec3 color){
  if(px>9.)return color;
  float slope=smoothstep(.47,.76,n.y)*(1.-smoothstep(.938,.995,n.y));
  float weight=slope*smoothstep(2610.,3340.,p.y)*(1.-smoothstep(2.1,9.,px));
  if(weight<.001)return color;
  vec3 flow=vec3(.834*p.x-.551*p.z,p.y,.551*p.x+.834*p.z);
  vec4 drift=reliefTap(p*.013,px*.016);
  vec4 rill=reliefTap(p*.082,px*.099);
  float exposure=smoothstep(-.064,.245,drift.x+.58*rill.x);
  vec2 warp=vec2(.54*drift.x,.72*drift.z)+rill.xy*.23;
  vec4 plate=facet(vec2(.0148*flow.x,.068*flow.y+.029*flow.z)+warp,px*.081);
  float crack=1.-smoothstep(.014,.156,plate.x);
  float lip=smoothstep(.02,.186,plate.x)*(1.-smoothstep(.186,.39,plate.x));
  float side=dot(plate.zw,vec2(.834*sun.x-.551*sun.z,sun.y));
  vec3 blue=vec3(.119,.363,.512)*light*(.74+.26*sunlit);
  vec3 ice=mix(color,blue,crack*(.52+.25*side)*exposure);
  ice+=color*(.099*plate.y+.084*drift.x+.13*rill.x+.177*lip*side*sunlit);
  return mix(color,ice,weight);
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
  float glitter=(.067+.22*max(0.,grain.x))*sheen*(1.+.29*snowState.z);
  float shade=.128*drifts.x+.094*grain.x+.45*(dot(micro,sun)-dot(n,sun))*sunlit;
  if(px<.23){
    vec4 powder=reliefTap(p*7.74,px*8.12);
    shade+=powder.x*.083*(1.-smoothstep(.03,.23,px));
  }
  return (color*shade+vec3(.94,.971,1.)*glitter*sunlit*light)*(1.-smoothstep(.61,3.,px));
}
`
