"use strict";
// The still pictures of the 3D Places map, and its painted ground, are drawn by commands that somebody runs by hand. These say which of them
// were drawn from other data than there is now (scripts/lib/places-map-stamps.js), and that a change reaches the pictures it is in and no others.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { commands, drawn, gather, stale, stampsOf } = require("../scripts/lib/places-map-stamps.js");

const STILLS = path.join(__dirname, "../data/places-map/still");
const SIGHTS = path.join(__dirname, "../assets/home/story");
const all = gather();

test("every still picture of the 3D map, and its painted ground, is as new as the data that is in it", async (t) => {
  const now = stampsOf(await all);
  const then = drawn();
  const old = stale(now, then, { owner: false });
  assert.deepEqual(old, [], `\n${old.length} of the 3D map's still pictures are older than their data:\n  ${old.join("\n  ")}\n
Draw only those, look at them, and commit them with places-map/data/still-stamps.json, js/places-map.js and js/places-town-still.js:
  npm run build:places-map\n  ${commands(old).join("\n  ")}\n
This goes by data alone. After a change of how the engine draws (places-map/src/) draw them all: npm run ground:places-map && npm run picture:places-map\n`);
  const owners = stale(now, then);
  if (owners.length) t.diagnostic(`only the owner's sizes and places (data/places-map/buildings.json) have changed for ${owners.join(", ")}: ${commands(owners).at(-1)}`);
});

test("every still picture that is served has a stamp, and none has one without a picture", async () => {
  const pictures = Object.keys(stampsOf(await all)).filter((name) => !/^(ground|sight)-|-(finger|mouse)$/.test(name));
  assert.deepEqual(pictures.map((name) => `${name}.webp`).sort(), fs.readdirSync(STILLS).sort());
});

test("each building that a card of the homepage tells of has a picture of its 3D shape there, where it has one, and none has a picture without that", async () => {
  const { shapes, told } = await all;
  const drawn = Object.keys(stampsOf(await all)).filter((name) => name.startsWith("sight-")).sort();
  assert.ok(drawn.length > 0);
  assert.deepEqual(drawn, told.filter((id) => shapes[id]).map((id) => `sight-${id}`).sort());
  assert.deepEqual(fs.readdirSync(SIGHTS).filter((name) => name.startsWith("sight-")).sort(), drawn.map((name) => `${name}.webp`));
  const page = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
  for (const id of told) assert.equal(page.match(new RegExp(`data-sight="${id}"><img src="/?([^"]+)"`))?.[1], shapes[id] ? `assets/home/story/sight-${id}.webp` : `data/places-map/${id}.webp`);
  const [id] = told.filter((v) => shapes[v]);
  assert.ok((await after((d) => { d.shapes[id] = "another"; })).includes(`sight-${id}`));
  assert.ok((await after((d) => { d.pictures[`shaped/${id}.webp`] = "another"; })).includes(`sight-${id}`));
  assert.ok(!(await after((d) => { d.pictures[`${id}.webp`] = "another"; })).includes(`sight-${id}`));
});

// The names, without their endings, of what is old once this has been changed.
async function after(change) {
  const before = await all;
  const data = structuredClone(before);
  change(data);
  return [...new Set(stale(stampsOf(data), stampsOf(before)).map((name) => name.replace(/-(phone|wide|tall)(-(light|dark))?$|-(finger|mouse)$/, "")))].sort();
}

test("a pub makes only the pictures of its own town old: when it moves, turns or is painted again", async () => {
  const { locals } = await all;
  const pub = locals.find((m) => m.t === "loughton" && m.id.startsWith("pub-"));
  assert.ok(pub);
  assert.deepEqual(await after((d) => { (d.spots[pub.id] ||= [0, 0, 1])[0] += 0.1; }), ["town-loughton"]);
  assert.deepEqual(await after((d) => { d.shapes[pub.id] = "another"; }), ["town-loughton"]);
  assert.deepEqual(await after((d) => { d.pictures[`${pub.pic}.webp`] = "another"; }), ["town-loughton"]);
  assert.deepEqual(await after((d) => { d.owner.buildings[pub.id] = { scale: 1.2 }; }), ["town-loughton"]);
});

test("a main building or a main station makes those of the whole forest and of its own town old, and a platform only its town's", async () => {
  const { marks, platforms } = await all;
  const station = marks.find((m) => m.over);
  const church = marks.find((m) => m.id === "church-epping");
  assert.deepEqual(await after((d) => { d.shapes[station.id] = "another"; }), ["forest", `town-${station.t}`]);
  assert.deepEqual(await after((d) => { d.pictures[`${church.id}.webp`] = "another"; }), ["forest", "town-epping"]);
  assert.ok(platforms["station-epping"]);
  assert.deepEqual(await after((d) => { d.platforms["station-epping"].long += 1; }), ["town-epping"]);
});

test("the painted ground makes the forest's pictures of its own width old, and a town's file the ground and that town's", async () => {
  const before = await all;
  const wide = structuredClone(before);
  wide.pictures["ground/wide.webp"] = "another";
  const old = stale(stampsOf(wide), stampsOf(before));
  assert.deepEqual(old.filter((name) => name.endsWith("-light")).sort(), ["forest-tall-light", "forest-wide-light", "land-tall-light", "land-wide-light"]);
  assert.deepEqual(await after((d) => { d.pictures["towns/epping.bin"] = "another"; }), ["ground", "town-epping"]);
});

test("what only the owner's sizes and places have changed is old, and does not count as a fault", async () => {
  const before = await all;
  const data = structuredClone(before);
  data.owner.sizes.closeUp += 0.1;
  const [now, then] = [stampsOf(data), stampsOf(before)];
  assert.ok(stale(now, then).length > 0);
  assert.deepEqual(stale(now, then, { owner: false }), []);
});

test("the commands name the ground first and each picture's own words after it", () => {
  assert.deepEqual(commands([]), []);
  const [ground, stills] = commands(["ground-wide", "forest-tall-light", "forest-tall-dark", "town-high-beach-phone-light", "town-high-beach-mouse"]);
  assert.equal(ground, "npm run ground:places-map -- wide");
  assert.match(stills, /^npm run picture:places-map -- stale .*-- forest tall, -- town high-beach\)$/);
});
