import { landscapeGLSL } from '../engine/landlight.js'
import { program } from '../engine/gl.js'
import { viewGLSL } from '../engine/sky-core.js'
import { partitionForest, drawStands } from './forest-batches.js'
import { snowGLSL } from '../engine/snow-cover.js'
import { speciesGLSL } from './forest-species.js'
import { foliageAtlas, foliageUnit } from './foliage-atlas.js'

// Both LODs share one closed crown. Near the camera the shell retreats into
// the crown as a dark core, and foliage cards grow out of it: clumps of
// leaves turned towards the viewer, or drooping whorls on conifers.
const sides = 7
const rings = 7
const tip = rings * sides
const clusters = 96
// Three rows per card: boughs sag in the middle and lift their tips.
const cardSize = 6
const saplings = 5
const cardStart = tip + 1
const rootStart = cardStart + (clusters + saplings) * cardSize
const indices = []
function ring(first) {
  for (let i = 0; i < sides; i++) {
    const a = first + i
    const b = first + ((i + 1) % sides)
    indices.push(a, b, a + sides, b, b + sides, a + sides)
  }
}
for (let k = 1; k < rings - 1; k++) ring(k * sides)
for (let i = 0; i < sides; i++)
  indices.push((rings - 1) * sides + i, (rings - 1) * sides + ((i + 1) % sides), tip)
const farCount = indices.length
ring(0)
for (let j = 0; j < clusters + saplings; j++) {
  const a = cardStart + j * cardSize
  for (const b of [a, a + 2]) indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2)
}
for (let j = 0; j < 5; j++) {
  const a = rootStart + j * 5
  indices.push(a, a + 1, a + 3, a + 3, a + 1, a + 4, a, a + 3, a + 2, a + 2, a + 3, a + 4)
}
const elements = new Uint16Array(indices)
const meshes = new WeakMap()

const vert =
  viewGLSL +
  speciesGLSL +
  `
layout(location=0) in vec4 tree;
uniform vec2 viewport;
uniform float detailRange;
out vec3 p,localPos,tint,normal;
out vec2 branch;
out float layer,depthShade;
// kind: 0 crown shell, 1 leaf cluster, 2 conifer branch, 3 low shrub, 4 bark
flat out float kind,pixels,detail,larch,seedOut,leafLayer;
out vec3 cardX,cardY;

const float heights[8]=float[8](-.05,.235,.25,.37,.55,.75,.91,1.);
const float leafy[8]=float[8](-.05,.15,.165,.29,.5,.73,.9,1.);
const float broad[8]=float[8](.018,.014,.2,.31,.325,.262,.15,0.);
const float fir[8]=float[8](.016,.01,.165,.147,.108,.066,.028,0.);
void main(){
  vec3 offset=tree.xyz-eye;
  float distanceToTree=length(offset);
  pixels=tree.w*viewport.y/(2.*lens.y*max(1.,distanceToTree));
  detail=1.-smoothstep(.5*detailRange,.96*detailRange,distanceToTree);
  int id=gl_VertexID;
  if(pixels<=1.35||(id>${tip}&&detail<=0.)){
    gl_Position=vec4(2.,2.,2.,1.);
    return;
  }
  vec3 key=treeKey(tree.xz);
  float stand=standTone(tree.xz);
  float pine=step(key.x,coniferShare(tree.y,stand));
  float variety=fract(key.z*9.37+key.x*2.73);
  float poplar=(1.-pine)*step(.8+.17*stand,variety)*(1.-smoothstep(630.,900.,tree.y));
  larch=pine*step(1.-larchShare(tree.y,stand),variety);
  float width=(.8+.42*key.z)*(1.-.5*poplar)*mix(1.,.94,larch)*mix(1.,.72+.42*fract(key.z*5.1+key.y),pine);
  float spin=key.y*6.2831853;
  // Trees inside a stand have shed their lower branches.
  float base=(key.y-.5)*.13;
  vec3 pos=vec3(0.);
  vec3 nrm=vec3(0.,1.,0.);
  branch=vec2(0.);
  kind=0.;
  seedOut=key.z;
  depthShade=1.;
  leafLayer=0.;
  cardX=vec3(1.,0.,0.);
  cardY=vec3(0.,1.,0.);
  if(id>=${rootStart}){
    // Taper the buttress below the terrain. No freestanding horizontal
    // root cards are visible when a trunk is rooted on a steep slope.
    int part=(id-${rootStart})%5;
    float j=float((id-${rootStart})/5);
    float seed=fract(j*.381966+key.z);
    float emerge=1.-smoothstep(39.,108.,distanceToTree);
    float angle=spin+j*1.256637+seed*.51;
    vec2 outward=vec2(cos(angle),sin(angle));
    vec2 side=vec2(outward.y,-outward.x);
    float along=part==0?.009:part==3?.042:part==4?.109:.014;
    float widthAt=part==1?-.018:part==2?.018:.002;
    vec2 xz=emerge*(outward*along*(.76+.45*seed)+side*widthAt);
    pos=vec3(xz.x,(part==0?.147:part==3?.017:part==4?-.073:-.024)*emerge,xz.y);
    nrm=normalize(vec3(outward.x,part==3?1.23:.18,outward.y));
    kind=4.;
  }else if(id<=${tip}){
    int k=id/${sides};
    float i=float(id%${sides});
    float angle=spin+(i+.5*float(k%2))*6.2831853/float(${sides});
    float bump=fract(key.y*12.7+float(k)*.382+i*.618+key.z*i)-.5;
    float y=mix(leafy[k],heights[k],pine)+(k>1&&k<6?base*(1.-heights[k])+.05*bump:0.);
    float radius=mix(broad[k],fir[k],pine)*width*(1.+bump*mix(.72,.36,pine));
    if(k<2){radius*=detail;kind=4.;}
    else{
      // Retreat behind the foliage, leaving a dense core in the shade.
      radius*=1.-detail*mix(.66,.9,pine);
      y=mix(y,mix(.55,.42,pine)+(y-mix(.55,.42,pine))*mix(.7,.84,pine),detail);
      depthShade=1.-.4*detail;
    }
    pos=vec3(cos(angle)*radius,y,sin(angle)*radius);
    // Broadleaf crowns consist of a few big limbs, never of a clean egg.
    float lobes=sin(angle*2.+key.x*17.)*.2+sin(angle*3.+y*7.+key.z*23.)*.17;
    pos.xz*=1.+(1.-pine)*lobes*step(1.5,float(k));
    pos.y+=(1.-pine)*step(2.5,float(k))*.09*sin(angle+key.y*31.)*(1.-.6*step(6.5,float(k)));
    float facing=k==7?3.:mix((y-.52)*3.1,.52,pine);
    nrm=normalize(vec3(cos(angle),facing,sin(angle)));
    if(k==7)nrm=vec3(0.,1.,0.);
    leafLayer=pine>.5?larch:2.;
  }else{
    int card=(id-${cardStart})/${cardSize};
    int corner=(id-${cardStart})%${cardSize};
    float j=float(card);
    vec2 uv=vec2(float(corner&1)*2.-1.,float(corner>>1)-1.);
    float seed=fract(j*.618034+key.z);
    float seed2=fract(j*.7548777+key.x);
    seedOut=fract(seed*7.13+key.y);
    branch=uv;
    if(card>=${clusters}){
      // Low whortleberry and young growth at sheltered roots.
      float angle=spin+j*2.39996;
      vec2 radial=vec2(cos(angle),sin(angle));
      float bush=detail*step(.52,key.y)*(.7+.5*key.x);
      pos=vec3(radial.x*.075,.018,radial.y*.075)*bush;
      pos+=bush*.047*(.7+.6*seed)*(vec3(radial.y,0.,-radial.x)*uv.x+vec3(0.,1.,0.)*(uv.y*.72+.5));
      nrm=normalize(vec3(radial.x*.4,.9,radial.y*.4));
      cardX=vec3(radial.y,0.,-radial.x);
      leafLayer=3.;
      kind=3.;
    }else if(pine>.5){
      // Six boughs per whorl, sixteen whorls. Young shoots at the top point
      // upwards, the long lower boughs hang down and lift their tips.
      float f=(floor(j/6.)+.9*seed)/16.;
      float angle=spin+mod(j,6.)*1.0472+floor(j/6.)*.47+.6*(seed2-.5);
      vec3 radial=vec3(cos(angle),0.,sin(angle));
      vec3 lateral=vec3(-radial.z,0.,radial.x);
      float reach=width*(.168*pow(1.-f,.86)+.025)*(.76+.46*seed2);
      float along=.5+.5*uv.y;
      float y=mix(.12+.5*base,.968,f);
      float droop=mix(.66,-.75,smoothstep(.3,1.,f))*(1.-.55*larch);
      pos=radial*reach*along*1.04;
      pos.y=y-reach*droop*along*(1.35-.52*along);
      // Tilt every bough about its own axis. A ring of level cards would
      // vanish when seen from the side at eye height.
      float roll=(fract(seed*3.71)-.5)*1.7;
      vec3 across=lateral*cos(roll)+vec3(0.,1.,0.)*sin(roll);
      pos+=across*uv.x*reach*(.66+.18*seed);
      cardX=across;
      cardY=normalize(radial-vec3(0.,droop*(1.35-1.04*along),0.));
      nrm=normalize(radial*(.3+.55*along)+vec3(0.,.86,0.)+across*uv.x*.3);
      depthShade=(.5+.62*along)*(.8+.24*f);
      leafLayer=larch;
      kind=2.;
    }else{
      // Eight limbs of unequal length, each with a dome of leaf clusters.
      // The gaps between them give the crown its outline and its shade.
      float m=mod(j,8.);
      vec3 own=fract(vec3(.618034,.7548777,.5698403)*(m+1.)+key.zxy);
      float limbY=m<1.?.92:.72-1.3*(m-1.)/7.;
      float limbAngle=spin+m*2.39996+.8*(own.x-.5);
      float limbOut=sqrt(max(0.,1.-limbY*limbY));
      vec3 bough=vec3(cos(limbAngle)*limbOut,limbY,sin(limbAngle)*limbOut);
      vec3 radii=vec3(.225*width,.3,.225*width)*(.74+.5*own.y);
      vec3 centre=vec3(0.,.55+.5*base,0.);
      float yy=1.-1.55*(floor(j/8.)+.5)/${(clusters / 8).toFixed(1)};
      float angle=j*2.39996+own.z*6.2831853;
      float around=sqrt(max(0.,1.-yy*yy));
      vec3 dome=vec3(cos(angle)*around,yy,sin(angle)*around);
      float limb=.5*yy+.5*dot(dome,bough);
      pos=centre+bough*radii+dome*(.105+.05*own.z)*(.86+.3*seed)*vec3(1.,.8,1.);
      vec3 dir=normalize(bough*.55+dome);
      vec3 view3=normalize(-(offset+tree.w*pos));
      vec3 face=normalize(mix(dir,view3,.68)+vec3(.001,.002,.0));
      vec3 across=normalize(cross(vec3(.03,1.,.02),face));
      vec3 upward=cross(face,across);
      float turn=seed2*6.2831853;
      vec3 a=across*cos(turn)+upward*sin(turn);
      vec3 b=upward*cos(turn)-across*sin(turn);
      float size=(.066+.054*seed2)*mix(1.,.76,poplar);
      cardX=a;
      cardY=b;
      leafLayer=2.+step(.5,fract(seed*5.3));
      vec3 puff=a*uv.x+b*uv.y;
      pos+=puff*size;
      // Bend the shading normal around each clump and the whole crown.
      nrm=normalize(dir+.62*puff);
      depthShade=(.62+.4*smoothstep(-.75,.62,bough.y))*(.6+.56*smoothstep(-.7,.6,limb+.3*(seed-.5)))*(.9+.2*own.x);
      kind=1.;
    }
    // Grow every card out of its own centre line at the handover.
    pos=mix(vec3(pos.x*.55,pos.y,pos.z*.55),pos,detail);
  }
  // Neighbouring broadleaf trees differ in height and rise unevenly.
  if(pine<.5&&kind<2.5&&pos.y>.1)pos.y*=.8+.34*fract(key.x*13.7+key.y);
  layer=pos.y;
  pos.xz+=vec2(key.z-.5,key.x-.5)*layer*layer*.07;
  // Sample leaf textures in the unbent branch frame, not sliding through
  // a volume in world space when the wind moves the top of the tree.
  localPos=tree.w*pos+key*49.;
  p=offset+tree.w*pos;
  float gust=sin(time*1.35+tree.x*.071+tree.z*.093)+.54*sin(time*2.7+spin);
  p.xz+=windAxis*gust*min(29.,windSpeed)*.00146*tree.w*layer*layer*detail;
  p.y-=dot(p.xz,p.xz)/12742000.;
  gl_Position=project(p,1.,99000.);
  normal=nrm;
  vec3 leaves=crownColor(pine,larch,stand*.45+key.z*.55)*(.88+.24*key.y);
  leaves*=mix(vec3(.98,1.,1.02),vec3(1.05,1.,.94),fract(key.y*5.7+key.x));
  if(kind==3.)leaves=vec3(.19,.232,.112)*(.78+.4*stand);
  tint=kind==4.?mix(vec3(.21,.185,.16),vec3(.205,.172,.146),pine):leaves;
}`
const frag =
  viewGLSL +
  snowGLSL +
  landscapeGLSL +
  `
in vec3 p,localPos,tint,normal;
in vec2 branch;
in float layer,depthShade;
in vec3 cardX,cardY;
flat in float kind,pixels,detail,larch,seedOut,leafLayer;
uniform highp sampler2DArray foliageTex;
uniform float incident,reveal,urbanRange,lowPower;
out vec4 frag;
void main(){
  float dist=length(p);
  if(incident>.5&&dist<11.)discard;
  // Projected height controls the handoff to the underlying orthophoto.
  // Avoid sparse, bright subpixel dots even directly below the camera.
  float resolved=smoothstep(1.35,10.,pixels);
  float alpha=reveal*resolved*(1.-smoothstep(.56*urbanRange,urbanRange,length(p.xz)));
  if(alpha<.006)discard;
  vec3 point=p+eye;
  vec3 n=normalize(normal);
  float scatter=0.;
  float occlusion=depthShade;
  // Suppress every frequency before it falls below the size of a pixel.
  float medium=smoothstep(9.,48.,pixels);
  // Whole limbs stay visible much longer than sprays of leaves.
  float coarse=smoothstep(5.,15.,pixels)*(1.-detail);
  float fine=smoothstep(110.,420.,pixels);
  if(kind>3.5){
    float bark=detail>.01?noise3(localPos*vec3(22.,1.86,22.)):.5;
    occlusion*=.55+.7*bark;
    if(lowPower<.5&&dist<86.){
      float groove=noise3(localPos*vec3(42.,3.1,42.)+.57*bark);
      float barkScale=1.-smoothstep(34.,86.,dist);
      occlusion*=1.+barkScale*((groove-.5)*.72-.28*(1.-smoothstep(.064,.149,abs(bark-.36))));
      n=normalize(n+barkScale*vec3(.3*(bark-.5),.144,.34*(groove-.5)));
    }
  }else if(kind<.5){
    occlusion*=mix(.6,.8,step(1.5,leafLayer))+mix(.4,.2,step(1.5,leafLayer))*smoothstep(.2,.86,layer);
    if(detail>.001&&leafLayer>1.5&&pixels>24.){
      // The core only fills the gaps between leaves: inner twigs in deep
      // shade with holes, never a smooth body.
      float inner=noise3(localPos*vec3(.95,1.15,.95)+2.);
      float sprig=texture(foliageTex,vec3(localPos.xy*.21+localPos.z*.13,leafLayer)).a;
      float edge=1.-abs(dot(p/dist,n));
      if(.55*inner+.45*sprig<detail*(.2+.42*edge))discard;
      occlusion*=mix(1.,.45+.75*inner+.35*sprig,detail);
    }
    if(coarse>.001&&leafLayer>1.5){
      float mass=noise3(localPos*vec3(.17,.23,.17)+3.)-.5;
      float bough=lowPower<.5?noise3(localPos*vec3(.36,.45,.36)+11.)-.5:0.;
      float relief=coarse*(mass+.75*bough*smoothstep(8.,22.,pixels));
      // Gaps between the limbs open the outline and lie in shade.
      float edge=1.-abs(dot(p/dist,n));
      if(relief+.62<edge*.86*smoothstep(7.,18.,pixels))discard;
      occlusion*=1.+1.5*relief;
      occlusion*=mix(1.,.62+.5*smoothstep(.3,.95,layer),coarse);
      n=normalize(n+coarse*vec3(mass-bough,.6*mass,mass+bough)*1.3);
    }
    if(coarse>.001&&leafLayer<1.5){
      // Whorls of a spruce: lit boughs above dark gaps, a ragged outline.
      float bough=noise3(localPos*vec3(.42,.85,.42)+5.)-.5;
      float relief=coarse*bough*smoothstep(7.,20.,pixels);
      if(relief+.5<(1.-abs(dot(p/dist,n)))*.72*smoothstep(8.,20.,pixels))discard;
      occlusion*=1.+1.5*relief;
      n=normalize(n+coarse*vec3(bough,.5*bough,-bough));
    }
    if(medium>.001){
      // Broadleaf crowns also show the shade between their limbs.
      float leafy=step(1.5,leafLayer);
      float clump=noise3(localPos*vec3(.52,.74,.52));
      float limb=lowPower<.5?leafy*(noise3(localPos*vec3(.27,.33,.27)+7.)-.5):0.;
      // Side views of the same leaf sprays give the closed shell its texture.
      float leaf=lowPower<.5?.5+.95*(.5*(texture(foliageTex,vec3(localPos.xy*.15,leafLayer)).r+
        texture(foliageTex,vec3(localPos.zy*.15,leafLayer)).r)-.42):.5+.95*(texture(foliageTex,vec3(localPos.xy*.15,leafLayer)).r-.42);
      // Break up the outline of the distant shell. The core behind nearby
      // foliage stays closed.
      float rim=1.-smoothstep(.06,.62,abs(dot(p/dist,n)));
      if(detail<.5&&.62*clump+.38*leaf+.5*limb<rim*mix(.72,.86,leafy)*smoothstep(mix(18.,9.,leafy),mix(60.,34.,leafy),pixels))discard;
      occlusion*=1.+medium*((clump-.5)*1.25+(leaf-.5)*.8+1.5*limb);
      n=normalize(n+medium*.8*vec3(clump-.5+limb,.2*(leaf-.5)+limb,leaf-.5-limb));
    }
  }else{
    vec2 leafUV=vec2(.5+.5*branch.x*(seedOut>.5?1.:-1.),.5-.5*branch.y);
    vec4 leaves=texture(foliageTex,vec3(leafUV,leafLayer),.35);
    // Close the gaps of small sprays and fade their edge over one texel.
    // Loose single pixels would crawl along the treetops.
    float leafy=step(1.5,leafLayer);
    float cover=leaves.a+mix(.2,.04,leafy)*(1.-smoothstep(120.,900.,pixels));
    // From afar the gaps between sprays remain visible, single leaves do not.
    float clump=lowPower<.5?leafy*medium*(noise3(localPos*vec3(1.15,1.4,1.15))-.5):0.;
    cover+=.34*clump;
    if(cover<.42)discard;
    alpha*=smoothstep(.3,.62,cover);
    // Individual needles only model the light once they span a pixel.
    float relief=mix(.45,1.,fine);
    occlusion*=mix(1.,leaves.r*2.15,.55+.45*medium)*(1.+1.1*clump);
    vec2 slope=(leaves.gb*2.-1.)*vec2(seedOut>.5?1.:-1.,-1.);
    n=normalize(n+.62*relief*(cardX*slope.x+cardY*slope.y));
    scatter=(.24+.3*fine)*(.35+1.3*leaves.r)*(1.+.4*larch);
  }
  occlusion=max(.06,occlusion);
  // Match the orthophoto's mountain shadow, blue skylight and warm sun.
  // Step out of the tree's own silhouette in the shadow map.
  float shadow=landShadow(point+sun*4.5,vec3(0.,1.,0.));
  float sunlight=(1.-shadow)*(1.-cloudShade(point));
  float exposure=max(0.,dot(n,sun)*.8+.2);
  float viewSun=max(0.,dot(p/max(.1,dist),sun));
  float rim=pow(viewSun,4.2)*scatter;
  vec3 sky=mix(vec3(.55,.63,.7),vec3(.534,.601,.77),warmth);
  vec3 sunLeaf=sunTint()*vec3(1.,.93,.8)*exposure+mix(vec3(.55,.6,.26),vec3(.96,.74,.32),warmth)*rim;
  vec3 diffuse=sky*skyRatio(n)*(.8+.26*n.y)+sunLeaf*sunlight*(1.-.74*rain);
  // Air between countless leaves takes the yellow out of a distant wood.
  vec3 foliage=mix(tint*mix(vec3(.89,.91,1.04),vec3(1.),smoothstep(20.,160.,pixels)),tint,step(3.5,kind));
  vec3 col=(foliage*diffuse*occlusion+vec3(.007,.012,.014))*light;
  float settling=settledSnow(point,rain);
  if(settling>.035&&kind<3.5){
    float patches=noise3(localPos*.83);
    float upward=smoothstep(-.1,.72,n.y+.28*patches+.17*layer);
    float frosted=smoothstep(.29,.82,settling*(upward+.29*patches));
    col=mix(col,vec3(.754,.801,.864)*diffuse*light*min(1.,occlusion),frosted*.82);
  }
  float duskShade=warmth*(1.-rain)*smoothstep(.025,.18,sun.y)*(1.-sunlight*smoothstep(.03,.58,exposure));
  col*=mix(vec3(1.),vec3(.69,.82,.98),duskShade);
  col+=vec3(.008,.02,.045)*duskShade;
  col*=mix(vec3(1.),vec3(.711,.93,1.58),night);
  frag=vec4(atmosphere(col,p),alpha);
}`
export function forestShader(gl) {
  const shader = program(gl, vert, frag)
  foliageAtlas(gl)
  const uniforms = {}
  return {
    ...shader,
    use(values) {
      Object.assign(uniforms, values)
      uniforms.foliageTex = foliageUnit
      shader.use(uniforms)
    },
  }
}
export function vegetation(gl, instances) {
  const { points, groups } = partitionForest(instances)
  const vao = gl.createVertexArray(),
    buf = gl.createBuffer(),
    count = instances.length / 4
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0)
  gl.vertexAttribDivisor(0, 1)
  let shared = meshes.get(gl)
  if (!shared) {
    shared = { buffer: gl.createBuffer(), users: 0 }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, shared.buffer)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, elements, gl.STATIC_DRAW)
    meshes.set(gl, shared)
  } else gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, shared.buffer)
  shared.users++
  gl.bindVertexArray(null)
  let offset = 0
  const position = (first) => {
    if (first === offset) return
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 16 * first)
    offset = first
  }
  const span = (first, n, far) => {
    position(first)
    gl.drawElementsInstanced(gl.TRIANGLES, far ? farCount : elements.length, gl.UNSIGNED_SHORT, 0, n)
  }
  return {
    trees: true,
    count,
    cast() {
      gl.bindVertexArray(vao)
      position(0)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 18, count)
    },
    draw(far, cam, range, detailRange) {
      gl.bindVertexArray(vao)
      if (groups && cam) drawStands(groups, cam, range, detailRange, span)
      else span(0, count, far)
    },
    dispose() {
      gl.deleteBuffer(buf)
      gl.deleteVertexArray(vao)
      if (!--shared.users) {
        gl.deleteBuffer(shared.buffer)
        meshes.delete(gl)
      }
    },
  }
}
