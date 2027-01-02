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
// Drawn larger than life, so that it and its cleaner can be made out.
const SIZE=1.6;
export const CAB_LENGTH=lengths.at(-1);
const SPEED=6.1, PULL=1.2, CLEAN=12, PAUSE=PULL*2+CLEAN;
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
  group.name='decorative-local-black-cab';group.scale.setScalar(SIZE*METRE);group.visible=false;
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
    mesh.receiveShadow=true;parent.add(mesh);return mesh;
  }
  const box=(p,m,w,h,d,x,y,z,r=.05)=>part(p,m,new RoundedBoxGeometry(w,h,d,2,r),x,y,z);
  /* LEVC TX-inspired silhouette, sculpted from its upright chrome grille,
     round LED lamps, swept bonnet, broad glazing and gently curved cabin.
     Reference: https://www.levc.com/new-models/tx-taxi-overview/
     Original geometry, no downloaded imagery or vehicle livery. */
  const surface=(points,faces)=>{
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(points.flat(),3));
    g.setAttribute('uv',new T.Float32BufferAttribute(new Array(points.length*2).fill(0),2));
    g.setIndex(faces.flat());g.computeVertexNormals();return g;
  };
  // Transverse sections produce a continuous shell rather than stacked boxes.
  function loft(sections,ring){
    const points=sections.flatMap(([x,w,low,top])=>ring(w,low,top).map(([y,z])=>[x,y,z]));
    const n=points.length/sections.length,faces=[];
    for(let i=0;i<sections.length-1;i++) for(let j=0;j<n;j++){
      const a=i*n+j,b=i*n+(j+1)%n,c=(i+1)*n+(j+1)%n,d=(i+1)*n+j;
      faces.push([a,b,c],[a,c,d]);
    }
    const last=(sections.length-1)*n;
    for(let j=1;j<n-1;j++)faces.push([0,j+1,j],[last,last+j,last+j+1]);
    return surface(points,faces);
  }
  const lower=[
    [-2.43,.61,.35,.85],[-2.35,.81,.32,.99],[-2.10,.93,.31,1.04],
    [-1.45,.935,.31,1.045],[.50,.935,.31,1.045],[1.45,.935,.32,1.085],
    [2.10,.925,.33,1.045],[2.32,.83,.30,1.03],[2.43,.70,.28,1.005],
  ];
  const bodyRing=(w,l,h)=>[[l,-w*.73],[l+.06,-w*.93],[h-.20,-w],[h-.065,-w*.96],[h,-w*.74],[h,w*.74],[h-.065,w*.96],[h-.20,w],[l+.06,w*.93],[l,w*.73]];
  part(group,'black',loft(lower,bodyRing),0,0,0);
  const upper=[
    [-2.29,.77,.98,1.19],[-2.17,.82,.98,1.61],[-1.98,.86,.98,1.81],
    [-1.73,.87,.98,1.88],[-.85,.88,.98,1.89],[.43,.87,.98,1.87],
    [.73,.85,.98,1.82],[1.23,.87,.98,1.07],
  ];
  const topRing=(w,l,h)=>[[l,-w],[lerp(l,h,.30),-w*.995],[lerp(l,h,.84),-w*.905],[h-.018,-w*.68],[h,-w*.47],[h,w*.47],[h-.018,w*.68],[lerp(l,h,.84),w*.905],[lerp(l,h,.30),w*.995],[l,w]];
  part(group,'black',loft(upper,topRing),0,0,0);
  const sideAt=(x,y)=>{
    let i=1;
    while(i<upper.length-1&&upper[i][0]<x)i++;
    const [a,b]=[upper[i-1],upper[i]],f=(x-a[0])/(b[0]-a[0]),w=lerp(a[1],b[1],f),l=lerp(a[2],b[2],f),h=lerp(a[3],b[3],f);
    const v=Math.max(0,Math.min(.84,(y-l)/(h-l)));
    return w*(v<.30?lerp(1,.995,v/.30):lerp(.995,.905,(v-.30)/.54))+.052;
  };
  const windowPanel=(outline,side)=>{
    // Subdivide the glazing over the curved shell, so it does not disappear
    // into the round pillars when a view is turned or seen from above.
    const xs=[...new Set(outline.map(q=>q[0]))].sort((a,b)=>a-b),stations=[];
    for(let i=1;i<xs.length;i++){
      const n=Math.max(1,Math.ceil((xs[i]-xs[i-1])/.12));
      for(let k=0;k<n;k++)stations.push(lerp(xs[i-1],xs[i],k/n));
    }
    stations.push(xs.at(-1));
    const points=[],faces=[],rows=6;
    for(const x of stations){
      const ys=[];
      for(let j=0;j<outline.length;j++){
        const [a,b]=[outline[j],outline[(j+1)%outline.length]];
        if(x<Math.min(a[0],b[0])-1e-6||x>Math.max(a[0],b[0])+1e-6)continue;
        if(Math.abs(a[0]-b[0])<1e-6){ys.push(a[1],b[1]);continue;}
        ys.push(lerp(a[1],b[1],(x-a[0])/(b[0]-a[0])));
      }
      for(let j=0;j<=rows;j++){
        const y=lerp(Math.min(...ys),Math.max(...ys),j/rows);
        points.push([x,y,side*sideAt(x,y)]);
      }
    }
    for(let i=1;i<stations.length;i++) for(let j=0;j<rows;j++){
      const a=(i-1)*(rows+1)+j,b=a+1,c=i*(rows+1)+j,d=c+1;
      faces.push(side>0?[a,c,d]:[a,d,c],side>0?[a,d,b]:[a,b,d]);
    }
    part(group,'glass',surface(points,faces),0,0,0);
  };
  for(const side of [-1,1]){
    // The long side window ribbon, upright pillars and rear quarter glazing.
    for(const outline of [
      [[-2.13,1.08],[-2.07,1.55],[-1.92,1.73],[-1.43,1.75],[-1.43,1.08]],
      [[-1.35,1.08],[-1.35,1.75],[-.35,1.75],[-.35,1.08]],
      [[-.27,1.08],[-.27,1.75],[.65,1.72],[1.09,1.08]],
    ]) windowPanel(outline,side);
    const z=side*.912;
    box(group,'chrome',3.23,.045,.035,-.51,1.045,z,.012);
    box(group,'chrome',.30,.037,.04,-.49,.925,z,.012);
    box(group,'chrome',.26,.037,.04,-.82,.925,z,.012);
    box(group,'chrome',3.35,.055,.04,-.25,.38,z,.012);
    box(group,'black',.26,.16,.20,.94,1.19,side*.99,.07);
    // Modern steel wheels and their bright centre discs.
    for(const x of [-1.46,1.49]){
      part(group,'tyre',new T.CylinderGeometry(.376,.376,.21,16).rotateX(Math.PI/2),x,.376,side*.852);
      part(group,'chrome',new T.CylinderGeometry(.245,.245,.023,16).rotateX(Math.PI/2),x,.376,side*.966);
      part(group,'tyre',new T.CylinderGeometry(.155,.155,.026,12).rotateX(Math.PI/2),x,.376,side*.984);
      part(group,'chrome',new T.CylinderGeometry(.095,.095,.026,12).rotateX(Math.PI/2),x,.376,side*1.00);
    }
  }
  mat.glass.side=T.DoubleSide;
  // Swept broad screen with a slim chrome lower edge; the glass is on the
  // actual slope of the passenger shell, not a vertical block.
  part(group,'glass',surface([[1.27,1.09,-.76],[1.27,1.09,.76],[.855,1.765,.71],[.855,1.765,-.71]],[[0,1,2],[0,2,3]]),0,0,0);
  box(group,'chrome',.045,.025,1.52,1.272,1.09,0,.009);
  part(group,'glass',surface([[-2.34,1.22,-.65],[-2.34,1.22,.65],[-2.13,1.73,.67],[-2.13,1.73,-.67]],[[0,2,1],[0,3,2]]),0,0,0);
  // The tall shield-like grille and round LED running lights are the most
  // characteristic TX cues at miniature scale.
  box(group,'chrome',.078,.60,.81,2.431,.72,0,.033);
  box(group,'tyre',.04,.52,.72,2.478,.72,0,.02);
  for(let i=-4;i<=4;i++) box(group,'chrome',.018,.46,.018,2.503,.72,i*.074,.007);
  for(const z of [-.655,.655]){
    part(group,'glass',new T.SphereGeometry(.175,14,10).scale(.30,.93,1.14),2.325,.86,z);
    part(group,'white',new T.TorusGeometry(.112,.021,6,16).rotateY(Math.PI/2),2.416,.86,z);
    part(group,'chrome',new T.SphereGeometry(.06,10,8).scale(.30,1,1),2.418,.86,z);
    box(group,'chrome',.045,.052,.37,2.365,.47,z*.92,.02);
    box(group,'red',.065,.34,.13,-2.365,.83,z,.03);
  }
  box(group,'white',.028,.125,.47,2.486,.36,0,.01);
  box(group,'amber',.028,.125,.47,-2.43,.52,0,.01);
  box(group,'black',.29,.14,.61,.47,1.93,0,.065);
  box(group,'amber',.17,.09,.49,.61,1.945,0,.04);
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
  // His bucket of soapy water, on the ground beside him.
  const bucket=new T.Group();bucket.name='bucket';bucket.position.set(.5,0,.05);person.add(bucket);
  part(bucket,'red',new T.CylinderGeometry(.19,.14,.32,12),0,.16,0);
  part(bucket,'white',new T.SphereGeometry(.17,10,6).scale(1,.4,1),0,.32,0); // suds
  part(bucket,'chrome',new T.TorusGeometry(.19,.012,5,12,Math.PI),0,.32,0);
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
      // The shadows are drawn again only when the land changes: one of a moving cab's would stay behind on the road.
      mesh.receiveShadow=true;
      parent.add(mesh);
    }
  }
  for(const parent of [group,person,arm,bucket])mergeParts(parent);
  function pose(value){
    group.position.set(value.at[0],.006,value.at[1]);group.rotation.y=value.heading;
    person.visible=value.cleaning;
    arm.rotation.y=.12+value.wipe*.48;arm.rotation.x=-.23+value.wipe*.14;
  }
  return {group,pose,person};
}
