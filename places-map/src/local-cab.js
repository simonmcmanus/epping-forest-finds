/* A fictional, decorative London taxi on the three residential roads only.
   Coordinates are the mapped public street centrelines, not anybody's address.
   No link, name, tracking or real vehicle/person is represented. */
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { METRE } from './plan.js';
import { lerp, smooth, xy } from './util.js';

// Sedley Rise northbound, Harwater Drive eastbound, then Millsmead Way westbound.
export const CAB_ROUTE = [
  [0.063083,51.656974],[0.063152,51.657636],[0.063169,51.657757],
  [0.064505,51.657574],[0.065163,51.657449],[0.066396,51.656899],
  [0.066439,51.65683],[0.066164,51.656553],
  [0.065769,51.656159],[0.064276,51.656814],[0.063898,51.656894],
  [0.063083,51.656974],
].map(q=>xy(...q));
const lengths=[0];
for(let i=1;i<CAB_ROUTE.length;i++) lengths.push(lengths[i-1]+Math.hypot(...CAB_ROUTE[i].map((v,k)=>v-CAB_ROUTE[i-1][k]))/METRE);
export const CAB_LENGTH=lengths.at(-1);
const SPEED=6.1, PULL=1.2, CLEAN=5.5, PAUSE=PULL*2+CLEAN;
// Mid-block stops are illustrative, never a depiction of an identified residence.
const STOPS=[lengths[1]*.55,lerp(lengths[3],lengths[4],.45),lerp(lengths[9],lengths[10],.48)];
export const CAB_CYCLE=CAB_LENGTH/SPEED+STOPS.length*PAUSE;
const wrap=d=>((d%CAB_LENGTH)+CAB_LENGTH)%CAB_LENGTH;
function along(metres){
  const at=wrap(metres);
  let i=1;
  while(i<lengths.length-1 && lengths[i]<at)i++;
  const f=(at-lengths[i-1])/(lengths[i]-lengths[i-1]);
  return CAB_ROUTE[i-1].map((v,k)=>lerp(v,CAB_ROUTE[i][k],f));
}
export function cabPose(seconds){
  let time=((seconds%CAB_CYCLE)+CAB_CYCLE)%CAB_CYCLE;
  let previous=0,d=0,park=0,wipe=0,cleaning=false;
  for(const stop of [...STOPS,CAB_LENGTH]){
    const travel=(stop-previous)/SPEED;
    if(time<travel){d=previous+time*SPEED;break;}
    time-=travel;d=stop;
    if(stop===CAB_LENGTH) break;
    if(time<PAUSE){
      park=time<PULL?smooth(0,PULL,time):time<PULL+CLEAN?1:1-smooth(PULL+CLEAN,PAUSE,time);
      cleaning=time>=PULL && time<PULL+CLEAN;
      wipe=cleaning?Math.sin((time-PULL)*Math.PI*2*1.3):0;
      break;
    }
    time-=PAUSE;previous=stop;
  }
  const at=along(d),a=along(d-2),b=along(d+2);
  const dx=b[0]-a[0],dz=b[1]-a[1],norm=Math.hypot(dx,dz)||1;
  // Drive on the left and pull towards the kerb, staying within the residential street.
  const side=lerp(1.15,2.0,park)*METRE;
  return {at:[at[0]+dz/norm*side,at[1]-dx/norm*side],heading:-Math.atan2(dz,dx),centre:at,distance:d,cleaning,wipe};
}
export const CAB_START=STOPS[0]/SPEED-3.5; // the first clean can be seen without waiting a whole lap
export const cabVisible=(ppu,detail,diving,inView)=>ppu>=95 && detail>.9 && !diving && inView;

export function makeLocalCab(){
  const group=new T.Group();
  group.name='decorative-local-black-cab';group.scale.setScalar(METRE);group.visible=false;
  const mat={
    black:new T.MeshPhongMaterial({color:'#17191a',shininess:25,specular:0x55595b}),
    tyre:new T.MeshLambertMaterial({color:'#292929'}),
    glass:new T.MeshPhongMaterial({color:'#394a53',shininess:65,specular:0x8c9ca1}),
    chrome:new T.MeshLambertMaterial({color:'#b9b8ad'}),
    white:new T.MeshLambertMaterial({color:'#ece6d3'}),
    amber:new T.MeshLambertMaterial({color:'#e3b653'}),
    red:new T.MeshLambertMaterial({color:'#a42a24'}),
    shirt:new T.MeshLambertMaterial({color:'#697c80'}),
    skin:new T.MeshLambertMaterial({color:'#cfaa8b'}),
    trousers:new T.MeshLambertMaterial({color:'#374147'}),
  };
  function part(parent,kind,geometry,x,y,z,ry=0){
    const mesh=new T.Mesh(geometry,mat[kind]);mesh.position.set(x,y,z);mesh.rotation.y=ry;
    mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;
  }
  const box=(p,m,w,h,d,x,y,z,r=.05)=>part(p,m,new RoundedBoxGeometry(w,h,d,2,r),x,y,z);
  // Tall rear passenger compartment and the recognisable short rounded bonnet.
  box(group,'black',4.66,.71,1.83,0,.67,0,.19);
  box(group,'black',2.86,1.06,1.73,-.47,1.27,0,.18);
  box(group,'black',1.25,.34,1.70,1.55,.98,0,.11);
  box(group,'black',2.67,.16,1.69,-.47,1.85,0,.075);
  for(const z of [-.876,.876]){
    box(group,'glass',.82,.51,.04,.43,1.42,z,.02);
    box(group,'glass',.86,.51,.04,-.52,1.42,z,.02);
    box(group,'glass',.55,.51,.04,-1.35,1.42,z,.02);
    box(group,'chrome',.24,.025,.025,-.50,1.05,z,.008);
    for(const x of [-1.46,1.38]){
      part(group,'tyre',new T.CylinderGeometry(.37,.37,.19,14).rotateX(Math.PI/2),x,.37,z);
      part(group,'chrome',new T.CylinderGeometry(.18,.18,.02,12).rotateX(Math.PI/2),x,.37,z+Math.sign(z)*.102);
    }
  }
  box(group,'glass',.035,.51,1.37,.97,1.43,0,.015);
  box(group,'glass',.035,.52,1.28,-1.9,1.43,0,.015);
  box(group,'chrome',.05,.30,.61,2.33,.78,0,.02);
  box(group,'chrome',.08,.08,1.55,2.30,.41,0,.025);
  box(group,'white',.03,.10,.42,2.36,.44,0,.015);
  box(group,'amber',.03,.10,.42,-2.34,.46,0,.015);
  for(const z of [-.63,.63]){
    part(group,'white',new T.SphereGeometry(.13,10,8).scale(.36,1,1),2.25,.82,z);
    box(group,'red',.04,.19,.19,-2.30,.78,z,.025);
  }
  box(group,'amber',.51,.17,.29,.16,1.98,0,.04);
  // A generic bald miniature, seen only during the cleaning pause.
  const person=new T.Group();person.position.set(-.31,0,-1.33);group.add(person);person.visible=false;
  for(const x of [-.11,.11]){
    part(person,'trousers',new T.CylinderGeometry(.095,.074,.78,8),x,.43,0);
    box(person,'tyre',.16,.12,.25,x,.07,.04,.035);
  }
  box(person,'shirt',.43,.68,.28,0,1.10,0,.10);
  part(person,'skin',new T.SphereGeometry(.145,12,8).scale(.88,1.15,.86),0,1.61,0);
  const arm=new T.Group();arm.position.set(.21,1.31,.04);person.add(arm);
  part(arm,'shirt',new T.CylinderGeometry(.077,.07,.31,8).rotateX(Math.PI/2),0,-.03,.12);
  part(arm,'skin',new T.SphereGeometry(.071,8,6),0,-.035,.30);
  box(arm,'white',.13,.11,.08,0,-.035,.35,.025); // small cloth
  part(person,'shirt',new T.CylinderGeometry(.073,.066,.46,8),-.24,1.04,.015,.1);
  // One draw per material rather than per door, wheel or window. The
  // cleaner and scrubbing arm stay separate for their brief motion.
  function mergeParts(parent){
    const batches=new Map();
    for(const mesh of [...parent.children]){
      if(!mesh.isMesh)continue;
      mesh.updateMatrix();
      const geometry=mesh.geometry.index?mesh.geometry.toNonIndexed():mesh.geometry.clone();
      geometry.applyMatrix4(mesh.matrix);
      if(!batches.has(mesh.material))batches.set(mesh.material,[]);
      batches.get(mesh.material).push(geometry);
      parent.remove(mesh);mesh.geometry.dispose();
    }
    for(const [material,parts] of batches){
      const combined=mergeGeometries(parts);
      for(const g of parts)g.dispose();
      const mesh=new T.Mesh(combined,material);
      mesh.castShadow=mesh.receiveShadow=true;
      parent.add(mesh);
    }
  }
  for(const parent of [group,person,arm])mergeParts(parent);
  function pose(value){
    group.position.set(value.at[0],.006,value.at[1]);group.rotation.y=value.heading;
    person.visible=value.cleaning;
    arm.rotation.y=.12+value.wipe*.48;arm.rotation.x=-.23+value.wipe*.14;
  }
  return {group,pose,person};
}
