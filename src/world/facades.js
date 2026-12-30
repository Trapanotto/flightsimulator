// Coordinates in metres relative to each building. Stable across streaming,
// camera movement and different local coordinate origins.
import { roomGLSL } from './street-windows.js'
import { wallLightGLSL } from './towns.js'
import { landmarkMaterials } from './old-town.js'
import { snowGLSL } from '../engine/snow-cover.js'
export const buildingVertex = `
invariant gl_Position;
layout(location=0) in vec3 point;
layout(location=1) in vec4 attributes;
layout(location=2) in vec3 anchor;
flat out vec4 style;
flat out float kind;
out vec3 p,local;
void main(){
  style=attributes;
  kind=anchor.z;
  local=point-vec3(anchor.x,attributes.y,anchor.y);
  p=point-eye;
  p.y-=dot(p.xz,p.xz)/12742000.;
  gl_Position=project(p,1.,99000.);
}`
// Alpha cutouts must be identical in the city depth prepass and colour pass.
// Otherwise the view through a rail shows terrain instead of the wall behind.
const openings = `
bool facadeGap(float kind,vec3 local,vec3 p,vec3 n){
  if(kind==18.){
    float x=dot(local.xz,normalize(vec2(n.z,-n.x)+vec2(.00001)));
    float lathe=abs(fract(5.13*x)-.5);
    float spindle=cos(local.y*25.)*.083+.304;
    return lathe>mix(spindle,.51,smoothstep(77.,167.,length(p)));
  }
  if(kind==19.){
    float leaves=noise3(local*vec3(7.84,11.,8.2));
    float blooms=noise3(local*vec3(25.,21.,26.));
    return leaves+.49*blooms<.418*(1.-smoothstep(63.,136.,length(p)));
  }
  return false;
}
`
export const buildingDepth = `
${openings}
in vec3 p,local;
flat in float kind;
uniform float urbanRange,reveal,clipLevel;
void main(){
  vec3 n=normalize(cross(dFdx(p),dFdy(p)));
  if(p.y+eye.y<clipLevel||smoothstep(0.,.77,reveal)*(1.-smoothstep(.65*urbanRange,urbanRange,length(p.xz)))<=.003)discard;
  if(facadeGap(kind,local,p,n))discard;
}
`
export const buildingFragment = `
${openings}
${snowGLSL}
${wallLightGLSL}
${landmarkMaterials}
${roomGLSL}
in vec3 p,local;
flat in vec4 style;
flat in float kind;
uniform float reveal,urbanRange,clipLevel,timberShare,lowPower;
out vec4 frag;
float pick(float s){return fract(s*81.173+.372);}
vec3 plaster(float s){
 if(s<.137)return vec3(.735,.69,.612);
 if(s<.269)return vec3(.862,.809,.69);
 if(s<.392)return vec3(.79,.707,.628);
 if(s<.505)return vec3(.745,.756,.747);
 if(s<.61)return vec3(.89,.873,.824);
 if(s<.689)return vec3(.752,.77,.711);
 if(s<.787)return vec3(.672,.641,.594);
 return vec3(.852,.835,.794);
}
// Only used until the aerial photograph of the quarter has arrived.
vec3 roofTone(float s){
 if(s<.222)return vec3(.316,.312,.311);
 if(s<.357)return vec3(.392,.351,.319);
 if(s<.51)return vec3(.402,.307,.259);
 if(s<.652)return vec3(.447,.347,.292);
 if(s<.73)return vec3(.362,.392,.387);
 if(s<.86)return vec3(.352,.272,.237);
 return vec3(.418,.415,.404);
}
// Sky, clouds and slopes in a pane, with the probe where there is one.
vec3 paneSky(vec3 ray){return environmentPower>.5?mirrored(ray,.08):airColor(ray);}
void main(){
 vec3 n=normalize(cross(dFdx(p),dFdy(p)));
 vec3 pos=p+eye;
 float s=style.x;
 float t=pick(s);
 float v=pick(t);
 float height=max(2.7,style.z-style.y);
 float width=style.w;
 float d=length(p);
 float alpha=smoothstep(.23*s,.77+.23*s,reveal)*(1.-smoothstep(.65*urbanRange,urbanRange,length(p.xz)));
 if(alpha<=.003||pos.y<clipLevel)discard;
 float close=1.-smoothstep(390.,1720.,d);
 float fine=1.-smoothstep(78.,425.,d);
 float shade=max(landShadow(pos,n),cloudShade(pos)*.78);
 float direct=max(0.,dot(n,sun))*(1.-shade);
 vec3 toEye=-normalize(p),reflection=reflect(-toEye,n);
 vec3 ambient=wallLight(n,direct);
 // Shared by glass, metal and solar panels. One call keeps compile time low.
 vec3 heaven=kind<3.5?paneSky(reflection):vec3(0.);
 vec3 glossFacing=n;
 float glossRough=.6,glossShare=0.;
 vec3 col;
 float snowCover=settledSnow(pos,rain);
 if(kind>15.5){
   if(facadeGap(kind,local,p,n))discard;
   float x=dot(local.xz,normalize(vec2(n.z,-n.x)+vec2(.00001)));
   float fibre=noise3(vec3(local.xz*.91,local.y*24.));
   vec3 timber=mix(vec3(.414,.212,.115),vec3(.598,.366,.192),v);
   timber*=.85+.37*fibre;
   if(kind==17.)timber*=vec3(.592,.622,.69);
   if(kind==18.){
     float lathe=abs(fract(5.13*x)-.5);
     timber*=mix(.64,1.18,smoothstep(.11,.25,lathe));
   }
   if(kind==19.){
     float clusters=noise3(local*vec3(7.84,11.,8.2));
     float buds=noise3(local*vec3(25.,21.,26.));
     float flower=smoothstep(.656,.938,clusters+.49*buds-.143)*(1.-smoothstep(.12,.55,snowCover));
     timber=mix(vec3(.139,.247,.079)*(.75+.64*buds),vec3(.872,.111,.141),flower);
     timber=mix(timber,vec3(.821,.864,.887),smoothstep(.33,.79,snowCover)*clusters);
   }
   if(kind==20.)timber=vec3(.274,.294,.321)*(.8+.36*fibre);
   float frost=smoothstep(.29,.75,n.y)*snowCover;
   col=mix(timber,vec3(.816,.856,.906),frost)*ambient;
 }else if(kind>7.5){
   float grain=noise3(local*3.1);
   vec3 tone=kind<8.5?vec3(.587,.525,.426):kind<9.5?vec3(.722,.689,.619):kind<10.5?vec3(.094,.116,.12):kind<11.5?vec3(.521,.498,.471):kind<12.5?vec3(.881,.82,.67):kind<13.5?vec3(.236,.237,.245):vec3(.91,.913,.921);
   vec2 uv=abs(n.y)>.55?local.xz:vec2(local.x+local.z,local.y);
   vec2 joint=abs(fract(uv*vec2(1.3,2.61)+vec2(floor(uv.y*2.61)*.5,0.))-.5);
   float seam=kind<9.5||abs(kind-11.)<.25?.183*smoothstep(.436,.495,max(joint.x,joint.y)):0.;
   if(kind==15.)tone=vec3(.442,.237,.103);
   if(kind==11.){
     vec2 tile=vec2(local.x*1.14,local.z*2.16);
     tile.x+=floor(tile.y)*.5;
     vec2 paver=abs(fract(tile)-.5);
     seam=.19*smoothstep(.434,.487,max(paver.x,paver.y));
     tone*=.87+.21*noise3(vec3(floor(tile)*1.47,1.5));
   }
   col=tone*(.86+grain*.27-fine*seam)*ambient*(.5+.5*smoothstep(-.5,1.65,local.y));
   if(kind==12.)col+=vec3(1.79,1.13,.476)*dusk;
   else{
     // Pools below the masts of the bridge, which stand at even intervals.
     float mast=abs(fract(local.x/28.87+.5)-.5)*28.87;
     col+=tone*vec3(1.,.82,.61)*max(night,.15*dusk*dusk)*(.2+.62*exp(-mast*mast/64.))*(.3+.7*step(.5,n.y));
   }
 }else if(kind>3.5){
   col=oldTown(n,local,kind,ambient,d,photoRoof(pos.xz,pos.xz,9.));
 }else if(kind>.5){
   col=kind<1.5?vec3(.545,.365,.29):kind<2.5?vec3(.126,.206,.281):vec3(.503,.509,.482);
   if(kind==1.){
     vec2 brick=vec2((local.x+local.z)*3.89,local.y*11.34);
     brick.x+=floor(brick.y)*.5;
     vec2 edge=abs(fract(brick)-.5);
     float mortar=smoothstep(.406,.493,max(edge.x,edge.y));
     col=mix(col*(.68+.41*noise3(vec3(floor(brick),s))),vec3(.621,.602,.552),mortar*fine);
   }
   if(kind>1.5&&kind<2.5)col=mix(col,heaven,.36);
   col=mix(col,vec3(.864,.893,.928),smoothstep(.48,.91,n.y)*snowCover);
   col*=ambient;
 }else if(abs(n.y)>.255){
   bool flatRoof=abs(n.y)>.992;
   vec3 base=flatRoof?mix(vec3(.318,.318,.303),vec3(.682,.66,.615),v):roofTone(t);
   vec4 seen=photoRoof(pos.xz-local.xz,pos.xz,width);
   base=mix(base,seen.rgb,.92*seen.a);
   vec2 plane=flatRoof?local.xz:vec2(dot(local.xz,normalize(vec2(n.z,-n.x))),local.y/max(.22,length(n.xz)));
   vec2 tile=plane*vec2(3.72,2.8);
   float tileScale=1.-smoothstep(.085,.43,d*.0018);
   tile.x+=mod(floor(tile.y),2.)*.5;
   vec2 edge=abs(fract(tile)-.5);
   float tiles=.069*sin(tile.x*6.28)-.15*smoothstep(.36,.5,max(edge.x,edge.y));
   // Subtle procedural normal perturbation for pitched roof tiles at close range.
   if(!flatRoof&&fine>.01){
     vec2 ridgeTilt=vec2(cos(tile.x*6.28)*tileScale,smoothstep(.38,.5,edge.y)-smoothstep(.38,.5,1.-edge.y));
     n=normalize(n+vec3(ridgeTilt.x*.06,0.,ridgeTilt.y*.05)*fine);
     direct=max(0.,dot(n,sun))*(1.-shade);
     ambient=wallLight(n,direct);
   }
   float grain=noise3(vec3(local.xz*.421,s*153.));
   float streaks=lowPower<.5?noise3(vec3(plane*vec2(.55,.153),s*232.)):.5;
   float seam=smoothstep(.46,.5,abs(fract(plane.x*1.5)-.5));
   float tileNoise=lowPower<.5?noise3(vec3(floor(tile),s*73.))-.5:0.;
   tiles+=.173*tileNoise;
   float surface=flatRoof?(lowPower<.5?.12*noise3(local*3.4):0.):t<.22?-.23*seam:tiles;
   surface*=tileScale;
   col=base*(.62+.2*grain+.25*streaks+surface*fine)*ambient;
   if(kind>=0.&&!flatRoof&&v>.74&&width>10.&&n.z>-.12&&n.y>.59){
     vec2 r=abs(plane-vec2(0.,height+1.83));
     float solar=1.-smoothstep(-.07,.024,max(r.x-min(4.23,width*.231),r.y-1.52));
     float frame=smoothstep(.454,.499,max(abs(fract(plane.x*.94)-.5),abs(fract(plane.y*.691)-.5)));
     col=mix(col,(vec3(.087,.128,.196)+.19*frame*fine)*ambient+.155*heaven,solar);
   }
   if(environmentPower>.5){glossFacing=n;glossRough=mix(.62,.3,rain);glossShare=1.;}
   else col+=vec3(.445,.406,.343)*pow(max(.0,dot(reflection,sun)),46.)*(.037+rain*.224)*(1.-shade)*light;
   float drifts=(.24*noise3(local*.599)+.26*grain-.204)+.18*dot(n.xz,windAxis);
   float frost=smoothstep(.11,.76,snowCover*(n.y+drifts));
   col=mix(col,vec3(.891,.92,.965)*ambient*(.94+.13*grain),frost);
   glossShare*=1.-frost;
 }else{
   float historic=step(.5,-kind);
   float bern=step(1.5,-kind);
   float office=(1.-historic)*step(.62,v)*smoothstep(17.,32.,max(height,width*.57));
   float wood=(1.-historic)*(1.-office)*step(s,(.085+.69*smoothstep(590.,1420.,style.y))*timberShare)*step(height,16.);
   vec3 base=mix(plaster(s),vec3(.39,.441,.463),office);
   base=mix(base,mix(vec3(.54,.524,.434),vec3(.705,.687,.595),s),bern);
   vec3 stonework=mix(vec3(.689,.631,.519),vec3(.452,.45,.393),v);
   float x=dot(local.xz,normalize(vec2(n.z,-n.x)));
   float floors=max(1.,floor(height/(2.88+t*.56)+.5));
   float floorH=clamp(height/floors,2.65,3.74);
   // Shops also fill the ground floor of many newer town houses.
   float shops=max(historic,(1.-office)*step(.45,v)*step(12.,height)*step(9.,width));
   float street=shops*step(0.,local.y)*(1.-step(floorH*1.064,local.y))*step(7.,height);
   float pitch=mix(mix(2.67+v*1.37,2.19+t*.922,historic),1.83,office);
   pitch*=1.+street*mix(.17,.37,bern);
   vec2 cell=vec2(x/pitch+s,local.y/floorH-.068);
   vec2 win=abs(fract(cell)-.5);
   float pattern=noise3(vec3(floor(cell),s*117.));
   float roomSeed=pick(pattern+s*33.);
   float openness=fract(s*14.17);
   vec2 off=fract(cell)-.5;
   float aa=clamp(d*.000267,.004,.124);
   vec2 ext=mix(vec2(.172+t*.069,.218+v*.042),vec2(.434,.385),office);
   ext=mix(ext,vec2(.154+.038*v,.26+t*.049),historic);
   ext=mix(ext,vec2(.352,.408),street);
   float arch=street*smoothstep(.02,.36,off.y)*mix(.31,.418,bern);
   vec2 box=win-ext;
   box.y+=arch*smoothstep(.08,.425,win.x);
   float rim=max(box.x,box.y);
   float frame=1.-smoothstep(.038-aa,.038+aa,rim);
   float glass=(1.-smoothstep(-aa,aa,rim))*mix(1.,smoothstep(.004,.024+aa,win.x),fine);
   float ledge=1.-smoothstep(.014,.045+aa,abs(fract(cell.y)-.22));
   float lintel=ledge*(1.-smoothstep(ext.x,ext.x+.08,win.x));
   float awake=smoothstep(.338,.692,pattern+.113*noise3(vec3(floor(cell)*.37,t*172.))-.131*s);
   vec3 lamp=mix(mix(vec3(1.,.62,.31),vec3(1.,.8,.56),pick(pattern)),vec3(.866,.934,1.),max(office*.8,smoothstep(.729,.916,pattern)));
   vec3 pane=mix(vec3(.046,.069,.101),heaven,.188+.28*pattern+office*.137);
   vec3 interior=vec3(.624,.584,.555);
   float parallax=1.-smoothstep(95.,265.,d);
   if (lowPower<.5 && glass>.002 && d<265.){
     interior=roomLight(-toEye,n,cell,vec2(pitch,floorH),roomSeed,max(office,street),aa);
     vec3 reflected=environmentPower>.5?heaven*(.6+.2*pattern):heaven*(.32+.23*pattern)*smoothstep(-.24,.55,reflection.y);
     float fresnel=pow(1.-clamp(abs(dot(n,toEye)),0.,1.),3.);
     vec3 day=interior*(.124+.28*direct)+reflected*(.21+.74*fresnel);
     pane=mix(pane,day+vec3(.039,.062,.09),parallax);
   }
   float blind=smoothstep(.54,.938,pattern)*step(1.-pattern*.64,fract(cell.y));
   float curtain=(1.-office)*(1.-street)*smoothstep(.4,.65,roomSeed)*smoothstep(ext.x*.56,ext.x,win.x);
   float silk=.78+.148*sin(off.x*157.);
   pane=mix(pane,vec3(.709,.678,.622)*silk,max(blind*.665,curtain*.88));
   interior=mix(interior,vec3(.58,.478,.371)*silk,curtain);
   float transom=1.-smoothstep(.006,.012+aa,abs(off.y-mix(.09,.136,street)));
   float smallBar=1.-smoothstep(.004,.009+aa,abs(win.x-ext.x*.56));
   glass*=1.-max(historic,street)*fine*max(transom,.7*smallBar*max(street,step(.46,openness)));
   if(historic>.5){
     vec2 blocks=vec2(x*.88,local.y*2.27);
     blocks.x+=floor(blocks.y)*.5;
     float seam=smoothstep(.417,.493,max(abs(fract(blocks.x)-.5),abs(fract(blocks.y)-.5)));
     base=mix(base,stonework*(.98-.21*seam*fine),max(street,.196*bern));
     float cornice=1.-smoothstep(.017,.032+aa,abs(off.y+.437));
     base*=1.+.251*cornice*close-.23*exp(-abs(off.y+.398)*36.)*close;
   }
   float attic=smoothstep(height-.26,height+.019,local.y);
   float gable=smoothstep(height-.07,height+.063,local.y);
   glass*=1.-gable;
   frame*=1.-gable;
   float foundation=1.-smoothstep(.33,.52,local.y);
   float band=smoothstep(.424,.482,win.y);
   float slats=smoothstep(.413,.492,abs(fract(local.y*4.78)-.5));
   vec3 timber=mix(vec3(.249,.176,.127),vec3(.447,.342,.252),v);
   if(wood>.5&&fine>.001){
     vec2 grainUV=vec2(x*.74,local.y*25.61);
     float plank=noise3(vec3(x*.19,floor(local.y*4.78),s*49.));
     float root=noise3(vec3(grainUV+plank,13.*s));
     timber*=1.+fine*(.34*(plank-.5)+.26*(root-.5));
     float moulding=1.-smoothstep(.027,.106,abs(local.y-2.12));
     base*=1.-.34*max(moulding,exp(-abs(local.y-2.09)*11.));
   }
   base=mix(base,timber*(1.-.226*slats*fine),wood*smoothstep(1.8,2.25,local.y));
   base*=.88+.13*noise3(local*.44)+(lowPower<.5&&fine>.001?.09*noise3(local*2.7)*fine:0.);
   base*=1.-.18*foundation-.19*attic-.136*band*close*step(.48,t);
   float shutter=(1.-street)*(1.-office)*step(.32-.18*historic,s)*(1.-smoothstep(.116,.143+aa,box.x))*(1.-smoothstep(.0,.046+aa,box.y));
   vec3 paint=t<.37?vec3(.168,.275,.222):t<.69?vec3(.435,.19,.125):vec3(.213,.291,.354);
   float hinge=(1.-smoothstep(.008,.019+aa,abs(win.y-.172)))*smoothstep(.07,.114,box.x);
   vec3 wall=mix(base,paint*(1.-slats*.28*fine-.42*hinge*fine),shutter);
   wall*=1.-.24*exp(-max(0.,rim)*26.)*fine;
   frame=max(frame,(1.-smoothstep(.035,.046+aa,abs(off.y-.342)))*step(win.x,ext.x+.065)*historic*(1.-street)*.59);
   wall=mix(wall,mix(vec3(.235,.224,.204),vec3(.8,.785,.735),step(.52,v)),frame*mix(.5,.85,t));
   wall=mix(wall,pane,glass)+vec3(.123,.11,.09)*lintel;
   if(gable>.0){
     float vents=1.-smoothstep(.372,.43,max(abs(x)*.56,abs(local.y-height-.996)));
     vec3 grille=mix(vec3(.076,.054,.038),vec3(.184,.136,.094),smoothstep(.31,.48,abs(fract(8.46*x)-.5)));
     wall=mix(wall,mix(base,grille,vents),gable);
   }
   if(s>.54&&office<.5&&local.y>3.&&height>6.){
     float rail=smoothstep(.438,.49,abs(fract(x*6.)-.5));
     float bal=1.-smoothstep(.13,.167+aa,abs(fract(cell.y)-.2));
     wall=mix(wall,vec3(.224,.193,.162),bal*(.26+.65*rail)*fine);
   }
   float plinth=1.-smoothstep(.02,.18,local.y);
   vec2 brick=vec2(x*.985,local.y*2.39);
   brick.x+=floor(brick.y)*.5;
   float mortar=smoothstep(.448,.498,max(abs(fract(brick.x)-.5),abs(fract(brick.y)-.5)));
   vec3 block=stonework*(.75-.17*mortar*fine+.122*noise3(vec3(floor(brick),s)));
   wall=mix(wall,block,plinth);
   if(n.z>=abs(n.x)&&historic<.5&&office<.5&&width>6.7&&local.y<2.88&&abs(cell.x-.5)<.49){
     vec2 door=vec2((cell.x-.5)*pitch,local.y-1.184);
     float edge=max(abs(door.x)-.672,abs(door.y)-1.183);
     float entrance=1.-smoothstep(.111,.137+aa,edge);
     float panels=smoothstep(.367,.499,max(abs(fract(door.x*1.68)-.5),abs(fract(door.y*1.6)-.5)));
     vec3 oak=vec3(.37,.189,.079)*(.978-.28*panels*fine+.14*noise3(local*4.));
     vec3 doorColor=mix(oak,vec3(.162,.118,.09),smoothstep(.0,.023+aa,edge));
     float paneTop=1.-smoothstep(.0,.028+aa,max(abs(door.x)-.485,abs(door.y-.646)-.364));
     doorColor=mix(doorColor,pane,paneTop);
     float handle=1.-smoothstep(.0,.035+aa,max(abs(door.x-.469)-.089,abs(door.y+.045)-.027));
     wall=mix(base,mix(doorColor,vec3(.966,.753,.288),handle),entrance);
     glass=paneTop*entrance;
   }
   float ao=.7+.3*smoothstep(-.28,2.31,local.y);
   // Trowel marks of the render and coarse stone in the raking light.
   if(lowPower<.5&&close>.01&&glass<.5){
     vec4 r=relief(local,n,5.,.55);
     n=normalize(n+(.32+.3*historic)*close*r.xyz);
     direct=max(0.,dot(n,sun))*(1.-shade);
     ambient=wallLight(n,direct);
   }
   // Grazing normal relief across masonry seams and timber cladding.
   if(lowPower<.5&&fine>.01&&glass<.5){
     float microRelief=sin(local.y*11.34*6.28)*step(.5,historic)+sin(local.y*4.78*6.28)*wood;
     float recess=max(0.,1.-smoothstep(.0,.06,rim))*frame;
     n=normalize(n+vec3(0.,(microRelief*.032+recess*.09)*fine,0.));
     direct=max(0.,dot(n,sun))*(1.-shade);
     ambient=wallLight(n,direct);
   }
   // Pale render outshines the roof above it, in the sun and in open shade.
   // Sunlit streets and squares throw warm light back onto every front.
   vec3 bounce=mix(vec3(.25,.232,.198),vec3(.1,.092,.088),warmth)*light*(1.-shade)*(1.-.6*rain);
   col=mix(base*.93,wall,close)*(ambient*1.2+bounce)*ao;
   vec3 transmit=mix(vec3(1.),interior*1.48,parallax);
   float bulb=(1.-plinth)*litWindows()*max(awake,street*.52);
   col+=lamp*bulb*(transmit*glass*(1.-.56*blind)+.122*exp(-max(.0,rim)*8.))*(.26+.74*close)*(.45+1.1*fract(pattern*17.3));
   // Lamps in the street light the lower storeys from below.
   col+=streetGlow(base,local.y,.42);
   // Each pane sits at a slightly different angle in its frame.
   if(environmentPower>.5){
     vec3 tilt=normalize(n+.018*vec3(pattern-.5,roomSeed-.5,pick(pattern)-.5));
     glossFacing=glass>.5?tilt:n;
     glossRough=glass>.5?.13:.72;
     glossShare=abs(2.*glass-1.);
   }else{
     float glint=pow(max(0.,dot(reflection,sun)),226.);
     col+=vec3(1.,.84,.57)*glint*glass*direct*1.78*light;
   }
 }
 if(glossShare>0.)col=sqrt(col*col+glossShare*sunGloss(glossFacing,-toEye,glossRough,1.-shade));
 frag=vec4(atmosphere(col,p),alpha);
}`
