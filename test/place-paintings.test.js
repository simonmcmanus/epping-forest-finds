"use strict";
// Which places have a painting of their own as their icon, and the pictures (scripts/build-place-pictures.js, `npm run icons:places`).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { engine } = require("../scripts/build-places-map.js");
const { withTable } = require("../scripts/build-place-pictures.js");
const webpSize = require("../scripts/lib/webp-size.js");

const ROOT = path.join(__dirname, "..");
const SOURCE = fs.readFileSync(path.join(ROOT, "js/categories.js"), "utf8");
const { root, maxSide, maxFileBytes, maxTotalBytes } = require("../scripts/image-budgets.json").placePaintings;
const RUN = "run npm run icons:places (with -- --paint for a new or changed painting)";

const context = { console, projectLonLat: () => null };
vm.createContext(context);
for (const file of ["js/categories.js", "js/normalize.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), context, { filename: file });
const app = vm.runInContext("({ PLACE_PAINTINGS, placePainting, placePaintingHtml, placeIconSlug, iconPath, matchesPlaceFilter })", context);
const { places } = JSON.parse(fs.readFileSync(path.join(ROOT, "data/boot-places.json"), "utf8"));
const painted = Object.values(app.PLACE_PAINTINGS).map(([id]) => id);

test("the app's table of painted places is the 3D Places map's landmarks", async () => {
  const { MARKS: forest, LOCALS } = await engine("monuments.js");
  // Those of the whole forest, and the pubs and churches, those of a raised town and those that only have an icon.
  const MARKS = [...forest, ...LOCALS.filter((m) => !m.fountain)];
  assert.equal(withTable(SOURCE, MARKS), SOURCE, RUN);
  // Every landmark but the one that opens its town, which is no place.
  assert.deepEqual([...painted].sort(), MARKS.filter(({ link }) => !link.startsWith("/places/")).map(({ id }) => id).sort());
  // A landmark that is added, or opens another page, makes it out of date.
  const [first, ...others] = MARKS;
  assert.notEqual(withTable(SOURCE, [...MARKS, { ...first, id: "new", link: "/find/new/" }]), SOURCE);
  assert.notEqual(withTable(SOURCE, [{ ...first, link: "/find/elsewhere/" }, ...others]), SOURCE);
});

test("each painting is the icon of one place in the app, and no other place has one", () => {
  const having = places.filter((place) => app.placePainting(place));
  assert.deepEqual(having.map((place) => app.placePainting(place).id).sort(), [...painted].sort());
  const named = Object.fromEntries(having.map((place) => [app.placePainting(place).id, place.name]));
  assert.match(named["church-loughton"], /St John the Baptist/);
  assert.match(named.churchill, /Winston Churchill/);
  assert.match(named["station-loughton"], /Loughton/);
  assert.match(named["hunting-lodge"], /Hunting Lodge/);
  // The same place under an id it has from another source.
  assert.equal(app.placePainting({ id: "manual/other", aliasIds: ["manual/lopping-hall"] }).id, "lopping-hall");
  const plain = places.find((place) => app.matchesPlaceFilter(place, "churches") && !app.placePainting(place));
  assert.equal(app.placePaintingHtml(plain, "data/icons/church.png"), "", "a church without a painting has its kind's icon");
  assert.equal(app.placePainting(null), null);
});

test("a painted place's icon is its painting, with its kind's icon in the box until that has come", () => {
  const church = places.find((place) => app.placePainting(place)?.id === "church-loughton");
  // A pub that only its raised town has on the map, and one that is on no town at all, have theirs too.
  for (const id of ["pub-gunmakers-arms", "pub-golden-fleece"]) assert.ok(places.some((place) => app.placePainting(place)?.id === id), id);
  const html = app.placePaintingHtml(church, app.iconPath(app.placeIconSlug(church)));
  assert.match(html, /^<img [^>]*src="data\/icons\/places\/church-loughton\.webp"/);
  assert.match(html, /background-image:url\(data\/icons\/church\.png\)/);
  assert.match(html, /alt=""/, "the name is beside it");
  assert.match(html, /loading="lazy"/, "asked for only where it is shown");
});

test("the Prince of Wales, The Owl, The Theydon Oak and the Railway Tavern have their paintings as their icons", () => {
  for (const [name, id] of [["Prince of Wales", "pub-prince-of-wales-leyton"], ["The Owl", "pub-the-owl"], ["The Theydon Oak", "pub-theydon-oak"], ["Railway Tavern", "pub-railway-tavern"]]) {
    assert.equal(app.placePainting(places.find((place) => place.name === name))?.id, id, name);
  }
});

test("the pictures are there for each of them, and small", () => {
  const files = fs.readdirSync(path.join(ROOT, root)).sort();
  assert.deepEqual(files, painted.map((id) => `${id}.webp`).sort(), RUN);
  let total = 0;
  for (const file of files) {
    const bytes = fs.readFileSync(path.join(ROOT, root, file));
    const { width, height } = webpSize(bytes);
    total += bytes.length;
    assert.equal(Math.max(width, height), maxSide, `${file} is as sharp as it is shown`);
    assert.ok(bytes.length <= maxFileBytes, `${file} is ${bytes.length} bytes, over ${maxFileBytes}`);
  }
  assert.ok(total <= maxTotalBytes, `${total} bytes together, over ${maxTotalBytes}`);
});

test("what fills a pin's face is a part of the picture", () => {
  for (const id of painted) {
    const { face } = [...places].map((place) => app.placePainting(place)).find((painting) => painting?.id === id);
    const [left, top, right, bottom] = face;
    assert.ok(left >= 0 && top >= 0 && right <= 1 && bottom <= 1 && right - left > 0.5 && bottom - top > 0.5, `${id}: ${face}`);
  }
});
