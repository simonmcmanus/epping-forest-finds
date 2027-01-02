const test = require('node:test');
const assert = require('node:assert/strict');
const { engine } = require('../scripts/build-places-map.js');

test('the outlined Loughton paddock has two horned sheep, a complete timber pen and an aligned field shelter', async () => {
  const [{PADDOCK,CENTRE,SHEEP,SHELTER,makePaddock,paddockVisible},{inPoly},{buildWorld}] =
    await Promise.all(['paddock.js','util.js','world.js'].map(engine));
  const W=buildWorld();
  assert.equal(W.townOf(CENTRE)?.slug,'loughton');
  assert.equal(SHEEP.length,2);
  for(const sheep of SHEEP) assert.ok(inPoly(...sheep.at,PADDOCK));
  assert.ok(Math.hypot(...SHEEP[0].at.map((v,i)=>v-SHEEP[1].at[i]))*111.2>5);
  const group=makePaddock();
  assert.equal(group.visible,false);
  assert.equal(group.children.length,8,'merged fence, sheep and shelter material batches');
  for(const mesh of group.children) {
    assert.ok(mesh.geometry.attributes.position.count>0);
    assert.ok(mesh.geometry.index.count>0);
    mesh.geometry.computeBoundingBox();
  }
  const fleece=group.children.find(o=>o.name==='paddock-fleece').geometry;
  fleece.computeBoundingBox();
  assert.ok(fleece.boundingBox.max.y>2.5,'sheep large enough to be seen: backs well over two metres as drawn');
  // Roof footprint fits inside the fence and its ridge follows the long edge.
  assert.ok(inPoly(...SHELTER.at,PADDOCK));
  const [a,b]=[PADDOCK[0],PADDOCK[1]];
  assert.ok(Math.abs(SHELTER.heading+Math.atan2(b[1]-a[1],b[0]-a[0]))<1e-9);
  const c=Math.cos(SHELTER.heading),s=Math.sin(SHELTER.heading);
  for(const x of [-SHELTER.length/2-.25,SHELTER.length/2+.25])for(const z of [-SHELTER.depth/2-.25,SHELTER.depth/2+.25]){
    assert.ok(inPoly(SHELTER.at[0]+(x*c+z*s)/111.2,SHELTER.at[1]+(-x*s+z*c)/111.2,PADDOCK),'overhanging roof inside fence');
  }
  for(const sheep of SHEEP)assert.ok(Math.hypot(...sheep.at.map((v,i)=>v-SHELTER.at[i]))*111.2>6,'the sheep have space in front of their hut');
  const roof=group.children.find(o=>o.name==='paddock-shelterRoof').geometry.boundingBox;
  assert.ok(roof.max.y>3 && roof.max.y<3.3,'low field shelter with pitched roof');
  const bounds=group.children[0].geometry.boundingBox;
  assert.ok(bounds.max.x-bounds.min.x>44 && bounds.max.x-bounds.min.x<52);
  assert.ok(bounds.max.y-bounds.min.y>1.65 && bounds.max.y-bounds.min.y<1.9);
  assert.equal(paddockVisible(8.5,1,false,true),false);
  assert.equal(paddockVisible(400,1,false,true),true);
  assert.equal(paddockVisible(400,1,true,true),false);
  assert.equal(paddockVisible(400,0.5,false,true),false);
  assert.equal(paddockVisible(400,1,false,false),false);
  group.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
});

test('only interior scenery trees make way for the paddock; the source plan, homes and roads survive', async () => {
  const {CENTRE,PADDOCK,paddockTrees}=await engine('paddock.js');
  const [x,y]=CENTRE;
  const plan={trees:{n:5,x:Float32Array.from([x,x,x,x+1,x+1]),y:Float32Array.from([y,y,y,y+1,y+1]),own:Float32Array.from([0,1,0,0,0]),row:Uint8Array.from([0,0,1,0,0]),first:4,near:5},homes:{n:1},ways:[{}],shapes:[{}]};
  const result=paddockTrees('loughton',plan);
  assert.equal(result.trees.n,3);
  assert.equal(result.trees.first,2);
  assert.equal(result.trees.near,3);
  assert.deepEqual([...result.trees.own],[0,0,0]);
  assert.deepEqual([...plan.trees.own],[0,1,0,0,0]);
  assert.deepEqual([...result.trees.row],[1,0,0]);
  assert.equal(result.homes,plan.homes);
  assert.equal(result.ways,plan.ways);
  assert.equal(result.shapes,plan.shapes);
  assert.equal(paddockTrees('epping',plan),plan);
  const vertex=PADDOCK[0],d=Math.hypot(...vertex.map((v,i)=>v-CENTRE[i]));
  const exterior=metres=>vertex.map((v,i)=>v+(v-CENTRE[i])/d*metres/111.2);
  const [near,far]=[exterior(3),exterior(12)];
  const buffer={trees:{n:2,x:Float32Array.from([near[0],far[0]]),y:Float32Array.from([near[1],far[1]]),own:Float32Array.from([1,1]),row:Uint8Array.from([0,0])}};
  assert.equal(paddockTrees('loughton',buffer).trees.n,1,'only the close crown-obstructing buffer is cleared');
});
