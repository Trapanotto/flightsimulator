import { program } from '../engine/gl.js'
import { landscapeGLSL } from '../engine/landlight.js'
import { snowGLSL } from '../engine/snow-cover.js'
import { getQualityTier } from '../core/quality.js'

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
    // Half-open shared edges. A jittered point can fall exactly on the
    // diagonal of a square, especially in a flat tile with few triangles.
    const ownU = (-cz || -cx) > 0 === area > 0
    const ownW = (bz || bx) > 0 === area > 0
    const ownA = (cz - bz || cx - bx) > 0 === area > 0
    const by = v[b + 1] - v[a + 1],
      cy = v[c + 1] - v[a + 1]
    const dx = (by * cz - bz * cy) / area,
      dz = (bx * cy - by * cx) / area
    if (dx * dx + dz * dz > 2.1) continue
    const r1 = (radius + 1) * (radius + 1)
    for (let iz = zMin; iz < zMax; iz++) {
      const dz0 = iz - z0,
        dz2 = dz0 * dz0
      for (let ix = xMin; ix < xMax; ix++) {
        const dx0 = ix - x0,
          d2 = dx0 * dx0 + dz2
        const near = d2 < 484
        if (!near && d2 > r1) continue
        // Every fourth tuft is enough in the distance. The shader has faded
        // the others out before they are dropped here.
        if (d2 > 3600 && (ix & 1 || iz & 1)) continue
        for (let k = 0; k < (near ? 4 : 1); k++) {
          const corner = k ^ (hash(ix, iz) & 3)
          const seed = hash(ix * 2 + (corner & 1), iz * 2 + (corner >> 1))
          const x = ix + 0.5 * ((corner & 1) + ((seed & 255) + 0.5) / 256)
          const z = iz + 0.5 * ((corner >> 1) + (((seed >>> 8) & 255) + 0.5) / 256)
          const u = ((x - ax) * cz - (z - az) * cx) / area,
            w = ((z - az) * bx - (x - ax) * bz) / area
          if (u < 0 || w < 0 || u + w > 1) continue
          if ((!ownU && u === 0) || (!ownW && w === 0) || (!ownA && u + w === 1)) continue
          if (strip) {
            const along = (x - strip[0]) * strip[2] + (z - strip[1]) * strip[3]
            const side = (z - strip[1]) * strip[2] - (x - strip[0]) * strip[3]
            if (along >= -85 && along <= strip[4] + 85 && Math.abs(side) < strip[5] * 0.5 + 8) continue
            if (strip[6] === 1 && along > -85 && along < strip[4] + 85 && side < 0 && side > -400)
              continue
            if (strip[6] === 2 && along > -85 && along < strip[4] + 85 && side > -138 && side < 130)
              continue
          }
          result.push(x, v[a + 1] + by * u + cy * w, z, (seed >>> 16) / 65536 + (k ? 1 : 0), dx, dz)
        }
      }
    }
  }
  return new Float32Array(result)
}

const vertex =
  snowGLSL +
  `
layout(location=0) in vec4 root;
layout(location=1) in vec2 slope;
uniform vec4 tile;
uniform float reach;
uniform float arrival;
uniform sampler2D ortho,lakeMask;
out vec3 p,col;
out vec2 frond;
flat out float stone;
void main(){
  float r=length(root.xyz-eye);
  vec2 odd=fract(floor(root.xz)*.5);
  float limit=root.w>=1.?15.:odd.x+odd.y>.1?min(46.,reach):reach;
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
  float straw=smoothstep(.022,.06,raw.g-.5*(raw.r+raw.b))*smoothstep(.07,.15,raw.r-raw.b)*smoothstep(.3,.42,raw.g);
  float meadow=max(green,.8*straw)*smoothstep(.13,.32,raw.g)*(1.-smoothstep(2170.,2600.,root.y));
  float wood=smoothstep(.034,.108,raw.g)*green*(1.-smoothstep(.156,.307,raw.g))*
    (1.-smoothstep(1950.,2360.,root.y));
  float blanket=settledSnow(root.xyz,rain);
  meadow*=1.-smoothstep(.17,.82,blanket);
  wood*=1.-smoothstep(.35,.93,blanket);
  float s=length(slope);
  float grey=max(raw.r,max(raw.g,raw.b))-min(raw.g,min(raw.r,raw.b));
  float rock=max(.45*smoothstep(.81,.954,shore.g),smoothstep(.21,.51,s)*smoothstep(1120.,1880.,root.y))*
     (1.-smoothstep(.41,.75,raw.b))*(1.-smoothstep(.04,.156,grey));
  float patchiness=noise3(root.xyz*.18);
  float fade=1.-smoothstep(.66*limit,limit,r);
  fade*=1.+.7*smoothstep(28.,48.,r);
  fade*=(1.-smoothstep(.86,.99,night))*smoothstep(0.,1.,arrival);
  frond=vec2(0.);
  vec3 delta;
  int face=gl_VertexID/3, i=gl_VertexID%3;
  stone=step(max(wood,meadow),rock);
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
    if(face<6)col=mix(col,vec3(.817,.844,.893),blanket*.88);
  }else if(wood>meadow&&wood>.045){
    if(seed>patchiness+.26)return;
    // Four curved, serrated fern fronds per root. The central rib and
    // paired pinnae are sampled in leaf space as the stems sway.
    int blade=face/3;
    const int corners[9]=int[9](0,1,2,1,3,2,2,3,4);
    int k=corners[gl_VertexID%9];
    float angle=seed*6.283185+float(blade)*1.571;
    vec2 outward=vec2(cos(angle),sin(angle));
    vec2 side=vec2(-outward.y,outward.x);
    float leaf=fract(seed*12.7+.375*float(blade));
    float h=k<2?.0:k<4?.53:1.;
    float s=k==4?.0:float(k%2)*2.-1.;
    float size=wood*fade*(.29+patchiness*.65)*(.67+leaf*.52);
    radius=size*.925;
    float wave=.57+.37*sin(1.7*time+root.x*.72-root.z*.41+leaf);
    vec2 span=outward*(h*h*.46+.22*h)+s*side*mix(.028,.21,step(.12,h));
    span+=windAxis*wave*min(.19,.006*windSpeed)*h;
    delta=size*vec3(span.x,-.059+h*(1.39-.76*h-.17*leaf),span.y);
    col=mix(vec3(.124,.248,.062),vec3(.397,.499,.154),leaf)*(.42+.67*h);
    frond=vec2(s*(k<2?.13:1.),h);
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
    col=mix(raw,vec3(.664,.558,.213),.32*lean+.19*patchiness)*(.56+tip*.56);
    // Keep to the tone of the meadow the blades grow from.
    col=mix(col,raw*(.74+.34*tip),.62);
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
in vec2 frond;
flat in float stone;
out vec4 frag;
void main(){
  vec3 n=normalize(cross(dFdx(p),dFdy(p)));
  if(stone<0.){
    frag=vec4(.024,.039,.055,col.z*(1.-smoothstep(.05,1.,dot(col.xy,col.xy))));
    return;
  }
  float serration=1.;
  if(frond.y>.0){
    float side=abs(frond.x);
    float vein=fract(frond.y*10.53-.35*side);
    float cut=1.-smoothstep(4.,13.,length(p));
    if(cut*side>.16&&vein<cut*(.18+.49*side))discard;
    serration+=cut*(.21*(1.-smoothstep(.01,.067,side))+.133*sin(vein*6.283));
  }
  if(n.y<0.)n=-n;
  vec3 normal=normalize(mix(vec3(.0,1.,.0),n,.32+.68*stone));
  float lit=(1.-landShadow(p+eye,normal))*(1.-cloudShade(p+eye));
  float direct=mix(.65+.27*dot(normal,sun),max(.13,dot(normal,sun)),stone);
  vec3 diffuse=vec3(.55,.635,.747)*skyRatio(normal)+sunTint()*vec3(.71,.61,.5)*lit*direct*(1.-.76*rain);
  vec3 color=(diffuse*col*serration+vec3(.014,.022,.037))*light;
  if(stone>.5)color*=.87+.26*noise3((p+eye)*12.4);
  frag=vec4(atmosphere(color,p),1.);
}
`

export class GroundCover {
  constructor(gl, view) {
    this.gl = gl
    this.program = program(gl, view + vertex, view + landscapeGLSL + fragment)
    this.batches = new Map()
    this._u = {}
    this._tile = new Float32Array(4)
    this._strip = new Float32Array(7)
    this._visTiles = []
    this._visBatches = []
  }
  draw(world, u, quality, agl = 0) {
    const gl = this.gl
    const [x, y, z] = u.eye
    const reach = getQualityTier(quality).groundCoverReach || 60
    const cx = Math.round(x / 24) * 24,
      cz = Math.round(z / 24) * 24
    const radius = reach + 20
    const now = performance.now()
    const visTiles = this._visTiles
    const visBatches = this._visBatches
    visTiles.length = 0
    visBatches.length = 0
    let built = false
    for (const b of this.batches.values()) b.active = false
    if (quality && u.night < 0.99 && agl <= reach + 40 && world.drawList)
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
          batch = { vao: gl.createVertexArray(), buf: gl.createBuffer(), count: 0 }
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
          !built &&
          (batch.x !== cx || batch.z !== cz || batch.radius !== radius || batch.runway !== world.runway)
        ) {
          built = true
          const strip = this._strip
          strip[0] = u.strip[0]
          strip[1] = u.strip[1]
          strip[2] = u.strip[2]
          strip[3] = u.strip[3]
          strip[4] = u.dimensions[0]
          strip[5] = u.dimensions[1]
          strip[6] = u.apronID
          const seeds = groundSeeds(t, strip, cx, cz, radius)
          batch.x = cx
          batch.z = cz
          batch.radius = radius
          batch.runway = world.runway
          batch.count = seeds.length / 6
          gl.bindBuffer(gl.ARRAY_BUFFER, batch.buf)
          gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.DYNAMIC_DRAW)
        }
        if (!batch.count) continue
        visTiles.push(t)
        visBatches.push(batch)
      }
    const n = visTiles.length
    if (n) {
      Object.assign(this._u, u)
      this._u.reach = reach
      this.program.use(this._u)
      const tileVec = this._tile
      let lastWater = null
      let lastTex = null
      const bindTile = (t, batch) => {
        tileVec[0] = t.x0
        tileVec[1] = t.z0
        tileVec[2] = 1 / t.w
        tileVec[3] = 1 / t.h
        this.program.set('tile', tileVec)
        this.program.set('arrival', t.drawn ? (now - Math.max(t.drawn, t.photoTime ?? 0)) / 730 : 1)
        const water = t.waterTex ?? world.dry
        if (water !== lastWater) {
          lastWater = water
          gl.activeTexture(gl.TEXTURE11)
          gl.bindTexture(gl.TEXTURE_2D, water)
        }
        if (t.tex !== lastTex) {
          lastTex = t.tex
          gl.activeTexture(gl.TEXTURE0)
          gl.bindTexture(gl.TEXTURE_2D, t.tex)
        }
        gl.bindVertexArray(batch.vao)
      }
      // Pass 1: blended contact shadows across all visible tiles.
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE)
      gl.depthMask(false)
      for (let i = 0; i < n; i++) {
        const batch = visBatches[i]
        bindTile(visTiles[i], batch)
        gl.drawArraysInstanced(gl.TRIANGLES, 36, 6, batch.count)
      }
      // Pass 2: opaque blades, ferns, and stones across all visible tiles.
      gl.depthMask(true)
      gl.disable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      if (n === 1) {
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, visBatches[0].count)
      } else {
        for (let i = 0; i < n; i++) {
          const batch = visBatches[i]
          bindTile(visTiles[i], batch)
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, batch.count)
        }
      }
      visTiles.length = 0
      visBatches.length = 0
    }
    for (const [t, b] of this.batches)
      if (!b.active) {
        gl.deleteBuffer(b.buf)
        gl.deleteVertexArray(b.vao)
        this.batches.delete(t)
      }
  }
}
