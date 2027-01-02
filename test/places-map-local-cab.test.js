const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {engine}=require('../scripts/build-places-map.js');

test('the cab stays on the closed three-road loop and repeatedly pulls over to clean',async()=>{
  const [{CAB_ROUTE,CAB_LENGTH,CAB_CYCLE,CAB_START,cabPose},{xy,distLine}]=await Promise.all(['local-cab.js','util.js'].map(engine));
  const roads=JSON.parse(fs.readFileSync(require.resolve('../data/local-roads.geojson'),'utf8')).features;
  const allowed=roads.filter(f=>['Sedley Rise','Harwater Drive','Millsmead Way'].includes(f.properties.name)).map(f=>f.geometry.coordinates.map(p=>xy(...p)));
  const main=roads.filter(f=>f.properties.name==='Church Hill').map(f=>f.geometry.coordinates.map(p=>xy(...p)));
  assert.deepEqual(CAB_ROUTE[0],CAB_ROUTE.at(-1));
  assert.ok(CAB_LENGTH>400 && CAB_LENGTH<900,'one loop of the three streets');
  let clean=0,driving=0,last=null,stops=new Set();
  for(let t=0;t<CAB_CYCLE;t+=.15){
    const p=cabPose(t);
    const distance=Math.min(...allowed.map(r=>distLine(...p.at,r,false)))*111.2;
    const offMain=Math.min(...main.map(r=>distLine(...p.at,r,false)))*111.2;
    assert.ok(distance<2.2,'within the residential road');
    assert.ok(offMain>35,'never joins Church Hill');
    if(p.cleaning){clean++;stops.add(p.distance.toFixed(3));}
    else if(last && Math.hypot(...p.at.map((v,k)=>v-last.at[k]))>.001){driving++;}
    last=p;
  }
  assert.equal(stops.size,3);
  assert.ok(clean*.15>=3*11 && driving>300, 'each stop is long enough for a really good clean');
  assert.deepEqual(cabPose(0),cabPose(CAB_CYCLE));
  assert.equal(cabPose(CAB_START).cleaning,false);
  assert.equal(cabPose(CAB_START+5).cleaning,true);
});

test('the miniature cleaner only appears parked, and the cab hides for distant or flat views',async()=>{
  const {makeLocalCab,cabPose,CAB_START,cabVisible}=await engine('local-cab.js');
  const cab=makeLocalCab();
  assert.equal(cab.group.visible,false);
  cab.pose(cabPose(CAB_START));
  assert.equal(cab.person.visible,false);
  cab.pose(cabPose(CAB_START+5));
  assert.equal(cab.person.visible,true);
  cab.pose(cabPose(CAB_START+15));
  assert.equal(cab.person.visible,true,'still cleaning');
  assert.ok(cab.person.getObjectByName('bucket'),'the cleaner has a bucket');
  const {METRE}=await engine('plan.js');
  assert.ok(cab.group.scale.x>=1.5*METRE,'big enough to be seen');
  cab.pose(cabPose(CAB_START+20));
  assert.equal(cab.person.visible,false);
  assert.ok(cab.group.children.length<12, "material-batched cab body");
  const outside=cab.group.children.filter(o=>o.isMesh).map(o=>{o.geometry.computeBoundingBox();return o.geometry.boundingBox;});
  const [front,back]=[Math.max(...outside.map(b=>b.max.x)),Math.min(...outside.map(b=>b.min.x))];
  assert.ok(front-back>4.7&&front-back<5.1,"modern taxi length");
  assert.ok(Math.max(...outside.map(b=>b.max.y))>1.86&&Math.max(...outside.map(b=>b.max.y))<2.15,"tall taxi profile");
  for(const mesh of cab.group.children.filter(o=>o.isMesh))assert.ok(mesh.geometry.attributes.position.count>0);
  assert.equal(cabVisible(95,1,false,true),true);
  assert.equal(cabVisible(10,1,false,true),false);
  assert.equal(cabVisible(200,1,true,true),false);
  assert.equal(cabVisible(200,1,false,false),false);
  cab.group.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
});

test('the moving cab throws no shadow, as one would be left behind on the road',async()=>{
  const {makeLocalCab}=await engine('local-cab.js');
  const cab=makeLocalCab();
  cab.group.traverse(o=>{if(o.isMesh)assert.equal(o.castShadow,false);});
  cab.group.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
});
