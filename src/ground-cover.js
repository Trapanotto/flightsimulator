import { program } from './gl.js'
import { landscapeGLSL } from './landlight.js'

// Scatter on a jittered world grid. A triangle may be hundreds of metres
// across, so rasterise only the square around the observer. Exclude the
// vertical skirts. The same seed survives flight, a tile split or a reset.
function hash(x, z) {
  let n = Math.imul(x, 73856093) ^ Math.imul(z, 19349663)
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d)
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b)
  return (n ^ (n >>> 16)) >>> 0
}

export function groundSeeds(t, strip, x0, z0, radius) {
  const { v, indices, count } = t.terrain
  const result = []
  for (let i = 0; i < count; i += 3) {
    const a = 6 * indices[i],
      b = 6 * indices[i + 1],
      c = 6 * indices[i + 2]
    const ax = t.x0 + v[a],
      az = t.z0 + v[a + 2]
    const bx = v[b] - v[a],
      bz = v[b + 2] - v[a + 2]
    const cx = v[c] - v[a],
      cz = v[c + 2] - v[a + 2]
    const xMin = Math.max(x0 - radius, Math.floor(ax + Math.min(bx, cx, 0)))
    const xMax = Math.min(x0 + radius, Math.ceil(ax + Math.max(bx, cx, 0)))
    const zMin = Math.max(z0 - radius, Math.floor(az + Math.min(bz, cz, 0)))
    const zMax = Math.min(z0 + radius, Math.ceil(az + Math.max(bz, cz, 0)))
    if (xMin >= xMax || zMin >= zMax) continue
    const area = bx * cz - bz * cx
    if (Math.abs(area) < 1e-7) continue
    const by = v[b + 1] - v[a + 1],
      cy = v[c + 1] - v[a + 1]
    const dx = (by * cz - bz * cy) / area,
      dz = (bx * cy - by * cx) / area
    if (dx * dx + dz * dz > 2.1) continue
    for (let iz = zMin; iz < zMax; iz++)
      for (let ix = xMin; ix < xMax; ix++) {
        const near = (ix - x0) ** 2 + (iz - z0) ** 2 < 22 ** 2
        if (!near && (ix - x0) ** 2 + (iz - z0) ** 2 > (radius + 1) ** 2) continue
        for (let k = 0; k < (near ? 4 : 1); k++) {
          const corner = k ^ (hash(ix, iz) & 3)
          const seed = hash(ix * 2 + (corner & 1), iz * 2 + (corner >> 1))
          const x = ix + 0.5 * ((corner & 1) + ((seed & 255) + 0.5) / 256)
          const z = iz + 0.5 * ((corner >> 1) + (((seed >>> 8) & 255) + 0.5) / 256)
          const u = ((x - ax) * cz - (z - az) * cx) / area,
            w = ((z - az) * bx - (x - ax) * bz) / area
          if (u < 0 || w < 0 || u + w > 1) continue
          if (strip) {
            const along = (x - strip[0]) * strip[2] + (z - strip[1]) * strip[3]
            const side = (z - strip[1]) * strip[2] - (x - strip[0]) * strip[3]
            if (along >= -85 && along <= strip[4] + 85 && Math.abs(side) < strip[5] * 0.5 + 18) continue
            if (strip[6] === 1 && along > -85 && along < strip[4] + 85 && side < 0 && side > -400)
              continue
            if (strip[6] === 2 && along > -85 && along < strip[4] + 85 && side > -138 && side < 130)
              continue
          }
          result.push(x, v[a + 1] + by * u + cy * w, z, (seed >>> 16) / 65536 + (k ? 1 : 0), dx, dz)
        }
      }
  }
  return new Float32Array(result)
}

const vertex = `
layout(location=0) in vec4 root;
layout(location=1) in vec2 slope;
uniform vec4 tile;
uniform float reach;
uniform sampler2D ortho,lakeMask;
out vec3 p,col;
flat out float stone;
void main(){
  float r=length(root.xyz-eye);
  float limit=root.w>=1.?15.:reach;
  gl_Position=vec4(2.,2.,2.,1.);
  if(r>=limit)return;
  vec3 camera=view*(root.xyz-eye);
  if(camera.z<-.5||any(greaterThan(abs(camera.xy),max(0.,camera.z)*lens+vec2(1.45))))return;
  vec2 uv=(root.xz-tile.xy)*tile.zw;
  vec3 raw=textureLod(ortho,uv,0.).rgb;
  vec2 shore=textureLod(lakeMask,uv,0.).rg;
  if(shore.r>.035)return;
  float seed=fract(root.w);
  float green=smoothstep(.013,.065,raw.g-raw.r)*smoothstep(.032,.098,raw.g-raw.b);
  float meadow=green*smoothstep(.13,.32,raw.g)*(1.-smoothstep(2170.,2600.,root.y));
  float s=length(slope);
  float grey=max(raw.r,max(raw.g,raw.b))-min(raw.g,min(raw.r,raw.b));
  float rock=max(.45*smoothstep(.81,.954,shore.g),smoothstep(.21,.51,s)*smoothstep(1120.,1880.,root.y))*
     (1.-smoothstep(.41,.75,raw.b))*(1.-smoothstep(.04,.156,grey));
  float patchiness=noise3(root.xyz*.18);
  float fade=1.-smoothstep(.61*limit,limit,r);
  vec3 delta;
  int face=gl_VertexID/3, i=gl_VertexID%3;
  stone=step(meadow,rock);
  float radius;
  if(stone>.5){
    // Irregular six-sided chunks, wide bases set into the actual slope.
    if(rock<.035||seed>patchiness+.29)return;
    float size=(.062+.38*seed*seed+.41*pow(seed,13.))*rock*fade;
    radius=size*1.45;
    int a=face%6;
    int edge=(a+(i==1?1:0))%6;
    float angle=6.283185*(fract(16.*seed)+float(edge)/6.);
    float corner=fract(7.7*seed+.376*float(edge));
    vec2 radial=vec2(cos(angle),sin(angle))*(.74+.52*corner);
    float height=.12+.27*corner;
    if(i==2){
      radial=vec2(.33-seed,.2);
      height=face<6?.44+.36*fract(seed*8.53):-1.;
    }
    delta=size*vec3(radial.x,height+.74*dot(radial,slope),radial.y*(.54+.37*corner));
    col=mix(raw,vec3(.48,.45,.427),.35)*(.81+.53*fract(seed*13.1))*(face<6?1.:.77);
  }else{
    if(meadow<.03||patchiness<.156)return;
    float blade=float(face);
    float phase=6.283185*seed+2.4*blade;
    vec2 outward=vec2(cos(phase),sin(phase));
    vec2 side=vec2(-outward.y,outward.x);
    float tip=float(i==2);
    float lean=fract(11.91*seed+blade*.68);
    float size=fade*meadow*(.143+.386*patchiness)*(.5+.67*seed);
    radius=size*.86;
    float h=.43+.57*fract(7.3*seed+blade*.42);
    vec2 foot=outward*size*(.087+.59*lean);
    vec2 spread=foot+size*(outward*tip*(.17+.41*lean)+side*(1.-tip)*(float(i)-.5)*.121);
    float wave=.52+.29*sin(time*2.4+root.x*.93+root.z*.381)+.18*sin(time*4.1+phase);
    spread+=windAxis*size*tip*wave*min(1.,.031*windSpeed);
    delta=vec3(spread.x,size*mix(-.13,h,tip)+dot(foot,slope),spread.y);
    col=mix(raw,vec3(.664,.558,.213),.32*lean+.19*patchiness)*(.42+tip*.94);
    if(seed>.887&&patchiness>.43&&face>8){
      // Three small petals on a common stem, visible only at walking height.
      vec2 petals=(i==2?vec2(0.):outward*.12+side*.122*(float(i)-.5));
      vec2 swayed=windAxis*min(1.,.031*windSpeed)*(.52+.29*sin(time*2.4+root.x*.93+root.z*.381));
      delta=size*vec3(petals.x+swayed.x,1.03-.061*tip,petals.y+swayed.y);
      col=seed>.964?vec3(.85,.861,.81):vec3(.94,.659,.112);
    }else if(face==8&&seed>.887&&patchiness>.43){
      vec2 offset=tip*windAxis*min(1.,.031*windSpeed)*(.52+.29*sin(time*2.4+root.x*.93+root.z*.381));
      delta=size*vec3(offset.x+.054*(float(i)-.5)*(1.-tip),1.05*tip,offset.y);
    }
  }
  if(face>=12){
    // Soft contact shadows on the actual triangle tangent. Preserve the
    // underlying lake alpha, and never write depth from the shadow quad.
    const vec2 corners[6]=vec2[6](vec2(-1.),vec2(1.,-1.),vec2(-1.,1.),vec2(-1.,1.),vec2(1.,-1.),vec2(1.));
    vec2 corner=corners[gl_VertexID-36];
    vec2 footprint=radius*(corner-sun.xz*.28);
    delta=vec3(footprint.x,dot(footprint,slope)+.003,footprint.y);
    col=vec3(corner,mix(.289,.596,stone)*fade);
    stone=-1.;
  }
  p=(root.xyz-eye)+delta;
  gl_Position=project(p,1.,99000.);
}
`

const fragment = `
in vec3 p,col;
flat in float stone;
out vec4 frag;
void main(){
  vec3 n=normalize(cross(dFdx(p),dFdy(p)));
  if(stone<0.){
    frag=vec4(.024,.039,.055,col.z*(1.-smoothstep(.05,1.,dot(col.xy,col.xy))));
    return;
  }
  if(n.y<0.)n=-n;
  vec3 normal=normalize(mix(vec3(.0,1.,.0),n,.32+.68*stone));
  float lit=(1.-landShadow(p+eye,normal))*(1.-cloudShade(p+eye));
  float direct=mix(.65+.27*dot(normal,sun),max(.13,dot(normal,sun)),stone);
  vec3 diffuse=vec3(.55,.635,.747)+sunTint()*vec3(.71,.61,.5)*lit*direct*(1.-.76*rain);
  vec3 color=(diffuse*col+vec3(.014,.022,.037))*light;
  if(stone>.5)color*=.87+.26*noise3((p+eye)*12.4);
  frag=vec4(atmosphere(color,p),1.);
}
`

export class GroundCover {
  constructor(gl, view) {
    this.gl = gl
    this.program = program(gl, view + vertex, view + landscapeGLSL + fragment)
    this.batches = new Map()
  }
  draw(world, u, quality) {
    const gl = this.gl
    const [x, y, z] = u.eye
    const reach = quality === 2 ? 39 : 26
    const cx = Math.round(x / 8) * 8,
      cz = Math.round(z / 8) * 8
    const radius = reach + 7
    let started = false
    for (const b of this.batches.values()) b.active = false
    if (quality && u.night < 0.99 && world.drawList)
      for (const t of world.drawList) {
        if (
          t.z < 15 ||
          !t.tex ||
          !t.terrain ||
          y > t.terrain.high + reach ||
          y < t.terrain.low - 6 ||
          cx < t.x0 - radius ||
          cx > t.x0 + t.w + radius ||
          cz < t.z0 - radius ||
          cz > t.z0 + t.h + radius
        )
          continue
        let batch = this.batches.get(t)
        if (!batch) {
          batch = { vao: gl.createVertexArray(), buf: gl.createBuffer() }
          this.batches.set(t, batch)
          gl.bindVertexArray(batch.vao)
          gl.bindBuffer(gl.ARRAY_BUFFER, batch.buf)
          for (let i = 0; i < 2; i++) {
            gl.enableVertexAttribArray(i)
            gl.vertexAttribPointer(i, i === 0 ? 4 : 2, gl.FLOAT, false, 24, i * 16)
            gl.vertexAttribDivisor(i, 1)
          }
        }
        batch.active = true
        if (
          batch.x !== cx ||
          batch.z !== cz ||
          batch.radius !== radius ||
          batch.runway !== world.runway
        ) {
          const seeds = groundSeeds(t, [...u.strip, ...u.dimensions, u.apronID], cx, cz, radius)
          Object.assign(batch, { x: cx, z: cz, radius, runway: world.runway, count: seeds.length / 6 })
          gl.bindBuffer(gl.ARRAY_BUFFER, batch.buf)
          gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.DYNAMIC_DRAW)
        }
        if (!batch.count) continue
        if (!started) {
          this.program.use({ ...u, reach })
          started = true
        }
        this.program.set('tile', [t.x0, t.z0, 1 / t.w, 1 / t.h])
        gl.activeTexture(gl.TEXTURE11)
        gl.bindTexture(gl.TEXTURE_2D, t.waterTex ?? world.dry)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, t.tex)
        gl.bindVertexArray(batch.vao)
        gl.enable(gl.BLEND)
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE)
        gl.depthMask(false)
        gl.drawArraysInstanced(gl.TRIANGLES, 36, 6, batch.count)
        gl.depthMask(true)
        gl.disable(gl.BLEND)
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, batch.count)
      }
    for (const [t, b] of this.batches)
      if (!b.active) {
        gl.deleteBuffer(b.buf)
        gl.deleteVertexArray(b.vao)
        this.batches.delete(t)
      }
  }
}
