// Coordinates in metres relative to each building. Stable across streaming,
// camera movement and different local coordinate origins.
import { roomGLSL } from './street-windows.js'
import { landmarkMaterials } from './old-town.js'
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
export const buildingFragment = `
${landmarkMaterials}
${roomGLSL}
in vec3 p,local;
flat in vec4 style;
flat in float kind;
uniform float reveal,urbanRange,clipLevel;
out vec4 frag;
float pick(float s){return fract(s*81.173+.372);}
vec3 plaster(float s){
 if(s<.137)return vec3(.673,.612,.527);
 if(s<.269)return vec3(.866,.791,.63);
 if(s<.392)return vec3(.76,.644,.55);
 if(s<.505)return vec3(.663,.681,.678);
 if(s<.61)return vec3(.882,.855,.794);
 if(s<.689)return vec3(.706,.746,.664);
 if(s<.787)return vec3(.576,.535,.485);
 return vec3(.8,.774,.726);
}
vec3 roofTone(float s){
 if(s<.222)return vec3(.277,.297,.319);
 if(s<.357)return vec3(.412,.363,.322);
 if(s<.51)return vec3(.519,.26,.174);
 if(s<.652)return vec3(.629,.324,.199);
 if(s<.73)return vec3(.361,.425,.422);
 if(s<.86)return vec3(.443,.205,.155);
 return vec3(.408,.418,.414);
}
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
 vec3 ambient=light*(vec3(.483,.51,.56)+vec3(.59,.556,.51)*direct);
 vec3 col;
 if(kind>7.5){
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
 }else if(kind>3.5){
   col=oldTown(n,local,kind,ambient,d);
 }else if(kind>.5){
   col=kind<1.5?vec3(.545,.365,.29):kind<2.5?vec3(.126,.206,.281):vec3(.503,.509,.482);
   if(kind>1.5&&kind<2.5)col=mix(col,airColor(reflection),.36);
   col*=ambient;
 }else if(abs(n.y)>.255){
   bool flatRoof=abs(n.y)>.992;
   vec3 base=flatRoof?mix(vec3(.318,.318,.303),vec3(.682,.66,.615),v):roofTone(t);
   vec2 plane=flatRoof?local.xz:vec2(dot(local.xz,normalize(vec2(n.z,-n.x))),local.y/max(.22,length(n.xz)));
   vec2 tile=plane*vec2(3.72,2.8);
   tile.x+=mod(floor(tile.y),2.)*.5;
   vec2 edge=abs(fract(tile)-.5);
   float tiles=.069*sin(tile.x*6.28)-.15*smoothstep(.36,.5,max(edge.x,edge.y));
   float grain=noise3(vec3(local.xz*.421,s*153.));
   float streaks=noise3(vec3(plane*vec2(.55,.153),s*232.));
   float seam=smoothstep(.46,.5,abs(fract(plane.x*1.5)-.5));
   float surface=flatRoof?.12*noise3(local*3.4):t<.22?-.23*seam:tiles;
   col=base*(.792+.15*grain+.213*streaks+surface*fine)*ambient;
   if(kind>=0.&&!flatRoof&&v>.74&&width>10.&&n.z>-.12&&n.y>.59){
     vec2 r=abs(plane-vec2(0.,height+1.83));
     float solar=1.-smoothstep(-.07,.024,max(r.x-min(4.23,width*.231),r.y-1.52));
     float frame=smoothstep(.454,.499,max(abs(fract(plane.x*.94)-.5),abs(fract(plane.y*.691)-.5)));
     col=mix(col,(vec3(.087,.128,.196)+.19*frame*fine)*ambient+.155*airColor(reflection),solar);
   }
   col+=vec3(.445,.406,.343)*pow(max(.0,dot(reflection,sun)),46.)*(.037+rain*.224)*(1.-shade)*light;
 }else{
   float historic=step(.5,-kind);
   float bern=step(1.5,-kind);
   float office=(1.-historic)*step(.62,v)*smoothstep(17.,32.,max(height,width*.57));
   float wood=(1.-historic)*(1.-office)*step(s,.085+.69*smoothstep(590.,1420.,style.y))*step(height,16.);
   vec3 base=mix(plaster(s),vec3(.39,.441,.463),office);
   base=mix(base,mix(vec3(.54,.524,.434),vec3(.705,.687,.595),s),bern);
   vec3 stonework=mix(vec3(.689,.631,.519),vec3(.452,.45,.393),v);
   float x=dot(local.xz,normalize(vec2(n.z,-n.x)));
   float floors=max(1.,floor(height/(2.88+t*.56)+.5));
   float floorH=clamp(height/floors,2.65,3.74);
   float street=historic*step(0.,local.y)*(1.-step(floorH*1.064,local.y))*step(7.,height);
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
   vec3 lamp=mix(vec3(1.,.584,.236),vec3(.866,.934,1.),max(office*.8,smoothstep(.729,.916,pattern)));
   vec3 pane=mix(vec3(.046,.069,.101),airColor(reflection),.188+.28*pattern+office*.137);
   vec3 interior=vec3(.624,.584,.555);
   float parallax=1.-smoothstep(95.,265.,d);
   if (glass>.002 && d<265.){
     interior=roomLight(-toEye,n,cell,vec2(pitch,floorH),roomSeed,max(office,street),aa);
     vec3 reflected=airColor(reflection)*(.32+.23*pattern)*smoothstep(-.24,.55,reflection.y);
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
   float foundation=1.-smoothstep(.33,.52,local.y);
   float band=smoothstep(.424,.482,win.y);
   float slats=smoothstep(.413,.492,abs(fract(local.y*4.78)-.5));
   vec3 timber=mix(vec3(.288,.165,.097),vec3(.512,.346,.228),v);
   base=mix(base,timber*(1.-.226*slats*fine),wood*smoothstep(1.8,2.25,local.y));
   base*=.88+.13*noise3(local*.44)+.09*noise3(local*2.7)*fine;
   base*=1.-.18*foundation-.19*attic-.136*band*close*step(.48,t);
   float shutter=(1.-street)*(1.-office)*step(.32-.18*historic,s)*(1.-smoothstep(.116,.143+aa,box.x))*(1.-smoothstep(.0,.046+aa,box.y));
   vec3 paint=t<.37?vec3(.168,.275,.222):t<.69?vec3(.435,.19,.125):vec3(.213,.291,.354);
   float hinge=(1.-smoothstep(.008,.019+aa,abs(win.y-.172)))*smoothstep(.07,.114,box.x);
   vec3 wall=mix(base,paint*(1.-slats*.28*fine-.42*hinge*fine),shutter);
   wall*=1.-.24*exp(-max(0.,rim)*26.)*fine;
   frame=max(frame,(1.-smoothstep(.035,.046+aa,abs(off.y-.342)))*step(win.x,ext.x+.065)*historic*(1.-street)*.59);
   wall=mix(wall,mix(vec3(.235,.224,.204),vec3(.857,.836,.773),step(.52,v)),frame);
   wall=mix(wall,pane,glass)+vec3(.123,.11,.09)*lintel;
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
   float ao=.61+.39*smoothstep(-.28,2.31,local.y);
   col=mix(base*.81,wall,close)*ambient*ao;
   vec3 transmit=mix(vec3(1.),interior*1.48,parallax);
   float bulb=(1.-plinth)*max(dusk*.64,night)*max(awake,street*.52);
   col+=lamp*bulb*(transmit*glass*(1.-.56*blind)+.122*exp(-max(.0,rim)*8.))*(.26+.74*close);
   float glint=pow(max(0.,dot(reflection,sun)),226.);
   col+=vec3(1.,.84,.57)*glint*glass*direct*1.78*light;
 }
 frag=vec4(atmosphere(col,p),alpha);
}`
