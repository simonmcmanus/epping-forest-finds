#!/usr/bin/env node
"use strict";
// Refit existing station meshes to independently mapped site dimensions,
// reusing all current elevation textures. Idempotent; no new art needed.
const fs=require("node:fs");
const path=require("node:path");
const ROOT=path.join(__dirname,"..");
const FILE=path.join(ROOT,"places-map/data/shapes.json");
const sites=require("../places-map/data/station-sites.json");
const {fittedStation}=require("./lib/station-shape.js");
const raw=fs.readFileSync(FILE,"utf8");
const given=JSON.parse(raw);
let next=raw;
for(const [id,site] of Object.entries(sites)){
  const old=given[id];
  if(!old)throw new Error(id+" has no existing shape");
  const fitted=fittedStation(old,site);
  // Shapes are one line per entry; leave every other asset unchanged.
  const pattern=new RegExp('^ '+JSON.stringify(id)+': .*?(,?)$','m');
  next=next.replace(pattern,(line,comma)=>' '+JSON.stringify(id)+': '+JSON.stringify(fitted)+comma);
}
JSON.parse(next);
fs.writeFileSync(FILE,next);
