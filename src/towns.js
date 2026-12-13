export async function readPacked(name) {
  const r = await fetch(import.meta.env.BASE_URL + name + '.bin')
  if (!r.ok) throw Error(name + ' ' + r.status)
  return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}
export function townLights(gl) {
  const tex = gl.createTexture()
  const upload = (w, h, data) => {
    gl.activeTexture(gl.TEXTURE0 + 16)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.activeTexture(gl.TEXTURE0)
  }
  upload(4, 4, new Uint8Array(16))
  readPacked('settlements')
    .then((b) => {
      if (b.byteLength !== 4096 * 3072) throw Error('Lichtdaten')
      upload(4096, 3072, new Uint8Array(b))
    })
    .catch((e) => console.warn('Siedlungen', e))
}
export const townsGLSL = `
uniform sampler2D towns;
uniform vec4 geoUV;
float pinHash(vec2 p){
 vec3 a=fract(p.xyx*vec3(.11473,.14313,.0973));
 a+=dot(a,a.yzx+39.38);
 return fract((a.x+a.y)*a.z);
}
vec3 cityLights(vec3 p,vec3 n,float d,float water){
 float awake=max(night,.6*dusk);
 if(awake<.01||water>.95||p.y>2980.)return vec3(0.);
 vec2 tc=p.xz*geoUV.zw+geoUV.xy;
 float settlement=textureLod(towns,tc,.13).r;
 float glow=textureLod(towns,tc,2.86).r;
 if(glow<.001&&settlement<.001)return vec3(0.);
 vec2 rot=mat2(.89,.456,-.456,.89)*p.xz;
 // Stagger points in metre-sized cells so lights stay fixed in a turn.
 vec2 cell=rot/vec2(16.6,21.8);
 vec2 block=floor(cell);
 float id=pinHash(block),seed=pinHash(block+16.);
 vec2 local=fract(cell)-.5+.61*(vec2(id,seed)-.5);
 float r=length(local);
 float lamp=smoothstep(.04,.23,settlement*.87+pinHash(block+32.)-.84);
 float radius=clamp(.035+d*.000008,.045,.19);
 float core=exp(-r*r/(radius*radius));
 float point=core*1.91+.62*exp(-r*7.15);
 vec3 tint=mix(vec3(1.,.546,.174),vec3(.761,.868,1.),smoothstep(.62,.98,id));
 vec3 lights=lamp*point*tint+vec3(.145,.078,.038)*settlement+vec3(.07,.042,.019)*glow;
 return lights*(1.-water)*awake*smoothstep(.39,.89,n.y)*(.37+.85*smoothstep(105.,1320.,d));
}`
