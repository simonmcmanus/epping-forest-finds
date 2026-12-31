/* A small decorative paddock in Loughton, traced from the supplied outline
   against the surrounding mapped roads. No visitor attraction, live tracking,
   address, or private place marker is created. All dimensions are in metres. */
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { METRE } from './plan.js';
import { distLine, inPoly, xy } from './util.js';

export const PADDOCK = [
  [0.0627857, 51.6556380],
  [0.0633513, 51.6554046],
  [0.0632112, 51.6552701],
  [0.0626567, 51.6555068],
].map(q => xy(...q));
export const CENTRE = PADDOCK.reduce((p, q) => p.map((v, i) => v + q[i] / PADDOCK.length), [0, 0]);
const between = (a, b, f) => a.map((v, i) => v + (b[i] - v) * f);
const inside = (along, across) => between(between(PADDOCK[0], PADDOCK[1], along), between(PADDOCK[3], PADDOCK[2], along), across);
/* The blue box in the owner's close aerial sits about 52% along and
   68% across their outlined fence. Its roof ridge is parallel to the long rail. */
export const SHELTER = {
  at: inside(0.524, 0.678),
  length: 6.8,
  depth: 5.7,
  heading: -Math.atan2(PADDOCK[1][1]-PADDOCK[0][1],PADDOCK[1][0]-PADDOCK[0][0]),
};
export const SHEEP = [
  { at: inside(0.34, 0.24), turn: -0.6, grazing: true },
  { at: inside(0.69, 0.28), turn: 2.1, grazing: false },
];
/* The marked field is open in the supplied aerial view. A narrow visual buffer
   also keeps crowns from hiding the sheep. Tree records, houses, roads, roadside
   rows and the scenery farther away remain intact. */
const TREE_CLEARANCE = 6.5 * METRE;
export function paddockTrees(slug, plan) {
  if (slug !== 'loughton' || !plan?.trees) return plan;
  const t = plan.trees;
  const kept = Array.from({ length: t.n }, (_, i) => i).filter(i => t.row?.[i] || (!inPoly(t.x[i], t.y[i], PADDOCK) && distLine(t.x[i], t.y[i], PADDOCK, true) > TREE_CLEARANCE));
  const trees = Object.fromEntries(Object.entries(t).map(([key, value]) => [key, value?.length === t.n ? (ArrayBuffer.isView(value) ? value.constructor.from(kept, i => value[i]) : kept.map(i => value[i])) : value]));
  trees.n = kept.length;
  trees.near = kept.filter(i => i < (t.near ?? t.n)).length;
  trees.first = kept.filter(i => i < (t.first ?? t.n)).length;
  return { ...plan, trees };
}
export const paddockVisible = (ppu, detail, diving, inView) => ppu >= 150 && detail > 0.9 && !diving && inView;

/* Fleece patches are actual surface colours, not floating spots. The breed
   has a dark face, black legs and dark piebald fleece with cream horns. */
const FLEECE = new T.Color('#eee6d0'), PATCH = new T.Color('#302c29');
function fleece(seed) {
  const g = new T.SphereGeometry(1, 24, 16);
  const p = g.attributes.position, rgb = new Float32Array(p.count * 3);
  const centres = [[-.57,.29,.77],[.5,-.23,-.83], [.72,.56,.35],[-.3,.85,-.43]].map(q => new T.Vector3(...q).normalize());
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const e = centres.some((q, j) => x * q.x + y * q.y + z * q.z > .71 + .07 * Math.sin(x * 13 + z * 9 + seed * 2 + j));
    const c = e ? PATCH : FLEECE;
    rgb.set([c.r, c.g, c.b], 3*i);
  }
  g.setAttribute('color', new T.BufferAttribute(rgb, 3));
  return g.scale(.63,.41,.32).translate(0,.75,0);
}

export function makePaddock() {
  const group = new T.Group();
  group.name = 'decorative-jacob-sheep-paddock';
  group.position.set(CENTRE[0], 0, CENTRE[1]);
  group.scale.setScalar(METRE);
  group.visible = false;
  const materials = {
    timber: new T.MeshLambertMaterial({color:'#8e7652'}),
    fleece: new T.MeshLambertMaterial({vertexColors:true}),
    dark: new T.MeshLambertMaterial({color:'#342d2a'}),
    horn: new T.MeshLambertMaterial({color:'#b9ac91'}),
    cream: new T.MeshLambertMaterial({color:'#ebe2cd'}),
    shelterWood:new T.MeshLambertMaterial({color:'#70533d'}),
    shelterRoof:new T.MeshLambertMaterial({color:'#45534e'}),
    shelterFloor:new T.MeshLambertMaterial({color:'#bfaa74'}),
  };
  const batches = Object.fromEntries(Object.keys(materials).map(k=>[k,[]]));
  const add = (kind, g) => {
    // All merged geometries have the same indexing/attribute contract per material.
    batches[kind].push(g);
  };
  const local = q => q.map((v,i)=>(v-CENTRE[i])/METRE);
  // Readable, weathered three-rail timber fencing. Every edge has its end post.
  for (let i=0;i<PADDOCK.length;i++) {
    const a = local(PADDOCK[i]), b = local(PADDOCK[(i+1)%PADDOCK.length]);
    const dx=b[0]-a[0], dz=b[1]-a[1], length=Math.hypot(dx,dz);
    const n=Math.ceil(length/2.6);
    for (let j=0;j<n;j++) {
      const [x,z]=between(a,b,j/n);
      add('timber',new T.BoxGeometry(.22,1.76,.22).translate(x,.88,z));
    }
    for (const h of [.48,.96,1.44]) {
      add('timber',new T.BoxGeometry(length,.16,.115).rotateY(-Math.atan2(dz,dx)).translate((a[0]+b[0])/2,h,(a[1]+b[1])/2));
    }
  }
  // A three-sided, weathered timber field shelter in the marked blue box.
  // The open front faces into the pen; all four edges follow the drawn fence.
  const [hx,hz]=local(SHELTER.at), [w,d]=[SHELTER.length,SHELTER.depth];
  const eave=2.30, ridge=3.05, rise=ridge-eave;
  const hut=(kind,g)=>add(kind,g.rotateY(SHELTER.heading).translate(hx,0,hz));
  const box=(kind,x,y,z,l,h,b)=>hut(kind,new T.BoxGeometry(l,h,b).translate(x,y,z));
  box('shelterFloor',0,.035,0,w,.07,d);
  box('shelterWood',0,eave/2,d/2,w,eave,.16);
  for(const side of [-1,1]){
    box('shelterWood',side*w/2,eave/2,0,.16,eave,d);
    // Short front returns frame a generous opening for both sheep.
    box('shelterWood',side*(w/2-.52),eave/2,-d/2,1.04,eave,.16);
    box('shelterWood',side*(w/2-1.04),eave/2,-d/2,.20,eave,.20);
    const x=side*w/2;
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute([x,eave,-d/2,x,ridge,0,x,eave,d/2],3));
    g.setAttribute('uv',new T.Float32BufferAttribute([0,0,.5,1,1,0],2));
    g.setIndex(side>0?[0,1,2]:[0,2,1]);g.computeVertexNormals();
    hut('shelterWood',g);
    // A long ridge and two slightly overhanging roof slopes.
    const half=d/2+.25,angle=Math.atan2(rise,d/2);
    const length=Math.hypot(half,half*Math.tan(angle));
    hut('shelterRoof',new T.BoxGeometry(w+.50,.12,length)
      .rotateX(side*angle).translate(0,ridge-half*Math.tan(angle)/2,side*half/2));
    // Small vertical battens pick out the field shelter's timber cladding.
    for(let z=-d/2+.35;z<d/2;z+=.55)
      box('shelterWood',side*(w/2+.095),eave/2,z,.055,eave,.055);
  }
  box('shelterWood',0,eave-.12,-d/2,w,.24,.21);
  for(let x=-w/2+.3;x<w/2;x+=.55)
    box('shelterWood',x,eave/2,d/2+.095,.055,eave,.055);
  for (const [index, sheep] of SHEEP.entries()) {
    const [tx,tz]=local(sheep.at);
    const put=(kind,g)=>add(kind,g.scale(1.65,1.65,1.65).rotateY(sheep.turn).translate(tx,0,tz));
    const oval=(kind,x,y,z,a,b,c)=>put(kind,new T.SphereGeometry(1,12,8).scale(a,b,c).translate(x,y,z));
    put('fleece',fleece(index));
    // A narrow shaggy rump and four dark lower legs, with a light woolly top.
    for(const x of [-.40,.40]) for(const z of [-.19,.19]) {
      put('dark',new T.CylinderGeometry(.052,.038,.49,6).translate(x,.255,z));
      oval('cream',x,.47,z,.09,.15,.10);
    }
    oval('cream',-.62,.72,0,.13,.14,.12);
    const hy=sheep.grazing?.38:.94, hx=sheep.grazing?.73:.64;
    // Neck, face, tapered muzzle and outstretched ears.
    oval('cream',.43,(.72+hy)/2,0,.27,.24,.22);
    oval('dark',hx,hy,0,.23,.19,.16);
    oval('dark',hx+.175,hy-.065,0,.16,.11,.105);
    oval('cream',hx+.075,hy+.09,0,.075,.10,.075);
    for (const side of [-1,1]) {
      oval('dark',hx-.02,hy+.01,side*.22,.10,.045,.16);
      // Jacob sheep may have four horns: two lifted and two short curled side horns.
      for (const curve of [
        [[hx-.12,hy+.12,side*.10],[hx-.20,hy+.30,side*.16],[hx-.13,hy+.46,side*.23],[hx+.05,hy+.42,side*.29]],
        [[hx-.09,hy+.07,side*.14],[hx-.20,hy+.12,side*.29],[hx-.28,hy-.02,side*.33],[hx-.18,hy-.09,side*.29]],
      ]) {
        const path = new T.CatmullRomCurve3(curve.map(q=>new T.Vector3(...q)));
        put('horn',new T.TubeGeometry(path,8,.025,5,false));
      }
    }
  }
  for(const [kind,parts] of Object.entries(batches)){
    const geometry=mergeGeometries(parts);
    for(const part of parts) part.dispose();
    const mesh=new T.Mesh(geometry,materials[kind]);
    mesh.name=`paddock-${kind}`;
    mesh.castShadow=true;
    mesh.receiveShadow=true;
    group.add(mesh);
  }
  return group;
}
