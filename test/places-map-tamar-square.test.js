"use strict";
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const {engine} = require('../scripts/build-places-map.js');
const read = p => JSON.parse(fs.readFileSync(path.join(__dirname,'..',p)));
const ID='tamar-square-tower';
const source=read('docs/research/tamar-square/footprint.json');
const configs=read('data/places-map/buildings.json');
const shape=read('places-map/data/shapes.json')[ID];

test('Tamar Square is the distinct station-side tower, at its mapped exterior footprint',async()=>{
  const [{buildWorld},{adjust,parse,seat},{xy,inPoly},stature]=await Promise.all(['world.js','buildings.js','util.js','stature.js'].map(engine));
  const world=buildWorld();adjust(world,parse(configs));const tower=world.locals.find(m=>m.id===ID);assert.ok(tower);
  seat(world,tower);assert.equal(tower.town.slug,'woodford');
  assert.ok(inPoly(tower.x,tower.y,source.footprint));
  assert.ok(inPoly(...tower.p,tower.town.poly));
  assert.ok(Math.hypot(...xy(tower.x,tower.y).map((v,i)=>v-tower.p[i]))<.001);
  assert.ok(tower.replaceFootprint);
  const station=[...world.marks,...world.locals].find(m=>m.id==='station-woodford');
  assert.ok(station&&Math.hypot(...tower.p.map((v,i)=>v-station.p[i]))>1&&Math.hypot(...tower.p.map((v,i)=>v-station.p[i]))<2, 'near Woodford station but not on its footprint');
  assert.equal(tower.link,'/nearby#place=id:manual/'+ID);
  const record=read('data/boot-places.json').places.find(p=>p.id==='manual/'+ID);
  assert.ok(record);assert.equal(record.access,'private');assert.equal(record.category,'building');
  const config=configs.buildings.find(b=>b.id===ID);
  assert.deepEqual(config.surveyedSpot,read('places-map/data/spots.json')[ID]);
  // Physical width and height are surveyed footprint, estimated 39m tower.
  const unit=ppu=>stature.measuredSize(tower,1,ppu)*tower.H*tower.scale*stature.TOWN_POP*shape.size*111.2;
  assert.ok(Math.abs(unit(36)*shape.wide-config.realWidthMetres)<.01);
  assert.ok(Math.abs(unit(60)-source.estimatedHeightMetres)<.01);
  assert.equal(stature.towerHeight(tower,60),1);
  assert.ok(shape.wide<.51&&shape.deep<.49&&shape.high===1, 'tall compact tower, not a Broadmead slab');
  assert.ok(shape.faces.length>100,'separate pilotis, transfer beam, inset panels and upper facade');
  const verts=shape.faces.flatMap(f=>Array.from({length:(f.length-1)/5},(_,i)=>f.slice(1+i*5,4+i*5)));
  // Horizontal surfaces at both ends of the transfer beam and flat roof.
  assert.ok(verts.some(v=>Math.abs(v[1]-5/39)<.001));assert.ok(verts.some(v=>Math.abs(v[1]-6.2/39)<.001));
  assert.ok(verts.some(v=>v[1]===1));
  assert.ok(verts.every(v=>v[1]>=0&&v[1]<=1));
});
