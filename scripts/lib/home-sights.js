"use strict";
/**
 * The buildings that a card of the homepage's story tells of (`data-sight`, index.html) and that stand on the map as a 3D shape. Each has a picture of that shape on its row,
 * assets/home/story/sight-<id>.webp, drawn by `npm run picture:places-map -- sight` and old once the shape is another (places-map-stamps.js). One without a shape has its painting.
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "../..");
const SIGHTS = "assets/home/story";
const told = (page = fs.readFileSync(path.join(ROOT, "index.html"), "utf8")) => [...page.matchAll(/data-sight="([\w-]+)"/g)].map(([, id]) => id);

module.exports = { SIGHTS, told };
