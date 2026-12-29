// Epping Forest Finds — the still picture of a town, there from the page's first paint (spec/spec-data-rendering.md, "A town's still picture").
//
// A blocking script in app.html's <head>. A page of a town that the 3D map (js/places-map.js) is going to raise has the picture of that town
// up as soon as the page has a place for it, long before the app's own scripts have run. js/places-map.js takes it over from here, and uses
// the same numbers and the same sums for every town's picture after it. Nothing here may need anything of the app: only js/theme.js is there.

// stills:start (written by scripts/render-places-map-stills.js; do not edit)
// width, height, and in that the town: left, top, right, bottom, the top of its land; the tones by day and at night.
// lean: its depth and its tallest building as shares of its width, as a phone sees it.
// finger, mouse: its width as a share of the screen's height, and its depth and its tallest building as shares of its width, on four screens
const PLACES_TOWN_STILLS = {
  "loughton": {"phone":[726,663,69.9,70.6,656.1,592.6,100.4,"#dae3c9","#3b4a59",115.8,129.2,572.2,482.2],"wide":[1316,1154,127.5,127.5,1188.5,1026.5,179.4,"#dbe5cc","#364452"],"finger":[[0.322,0.8552,0.0514],[0.4201,0.8457,0.0511],[0.8805,0.8098,0.0494]],"mouse":[[0.322,0.8552,0.0514],[0.7471,0.8212,0.0498],[1.0767,0.7943,0.0487],[1.101,0.7925,0.0486]],"lean":[[664,0.8557,0.0503,0.6677],[740,0.8532,0.0502,0.6648],[844,0.8505,0.0501,0.6617],[932,0.8483,0.0502,0.6596]]},
  "epping": {"phone":[730,644,70.8,70.3,659.2,572.9,112.1,"#dde4ce","#364351",172.3,77.5,589.8,453.4],"wide":[1316,1154,127,127.7,1189,1026.3,203.7,"#dfe7d2","#323f4b"],"finger":[[0.322,0.7865,0.0707],[0.4201,0.784,0.071],[0.8805,0.777,0.0715]],"mouse":[[0.322,0.7865,0.0707],[0.7471,0.7795,0.0714],[1.0767,0.7737,0.0716],[1.0959,0.7734,0.0716]],"lean":[[664,0.7942,0.0699,0.5921],[740,0.7946,0.0699,0.592],[844,0.7911,0.0703,0.5885],[932,0.7896,0.0704,0.5869]]},
  "buckhurst-hill": {"phone":[686,604,66.2,66.7,619.8,537.3,119.6,"#d7dfc7","#3a4958",107.9,100.8,548.9,486.4],"wide":[1316,1168,127,127.5,1189,1040.5,257.6,"#dbe4cd","#354350"],"finger":[[0.322,0.7605,0.0952],[0.4201,0.7563,0.0954],[0.8805,0.7395,0.0954]],"mouse":[[0.322,0.7605,0.0952],[0.7471,0.7453,0.1105],[1.073,0.7357,0.1247],[1.0762,0.7357,0.1248]],"lean":[[664,0.7593,0.0948,0.6678],[740,0.7585,0.0948,0.6677],[844,0.7578,0.0948,0.6677],[932,0.7573,0.0948,0.6677]]},
  "theydon-bois": {"phone":[740,594,71.8,71.4,668.2,522,103,"#dce4cc","#3a4857",232.6,149.9,563.4,300.4],"wide":[1316,1038,127,127.5,1189,910.5,183.3,"#dee6cf","#374452"],"finger":[[0.322,0.7097,0.0532],[0.4201,0.7052,0.0532],[0.8805,0.6899,0.0527]],"mouse":[[0.322,0.7097,0.0532],[0.7471,0.6953,0.0527],[1.0767,0.683,0.0525],[1.2699,0.6771,0.0522]],"lean":[[664,0.7146,0.0516,0.3367],[740,0.7072,0.0526,0.3339],[844,0.703,0.053,0.3314],[932,0.7015,0.0532,0.3302]]},
  "chingford": {"phone":[516,594,50.2,49.9,465.8,543.9,79.1,"#dae2c9","#3c4a5a",61.7,59.2,484.7,465.4],"wide":[1036,1158,100.6,100,935.4,1058,178.3,"#dde4cd","#384553"],"finger":[[0.322,1.1223,0.0704],[0.4201,1.1063,0.0698],[0.828,1.0463,0.0667]],"mouse":[[0.322,1.1223,0.0859],[0.7471,1.0612,0.0931],[0.8047,1.0535,0.0938],[0.8074,1.0532,0.0938]],"lean":[[664,1.1331,0.0698,0.9451],[740,1.131,0.0697,0.9427],[844,1.1278,0.0696,0.9393],[932,1.1257,0.0695,0.9372]]},
  "woodford": {"phone":[488,590,47,46.9,441,543.1,77.9,"#d9e1c8","#3c4a59",124.2,103.3,327.5,463.9],"wide":[980,1148,95,95.1,885,1052.9,155.7,"#dee5cd","#384653"],"finger":[[0.322,1.182,0.0786],[0.4201,1.1695,0.0783],[0.7602,1.1356,0.0768]],"mouse":[[0.322,1.182,0.0786],[0.7471,1.1369,0.0768],[0.7616,1.1354,0.0768],[0.7641,1.1352,0.0768]],"lean":[[664,1.1954,0.078,0.9956],[740,1.1929,0.0779,0.9929],[844,1.1903,0.0778,0.99],[932,1.1895,0.0778,0.9891]]},
  "wanstead": {"phone":[740,580,71.4,71.8,668.6,508.5,106.5,"#dbe3c8","#3c4b59",110.7,75.8,493,461.1],"wide":[1316,1030,127,127.5,1189,902.5,190.1,"#dce4cb","#384653"],"finger":[[0.322,0.6747,0.0577],[0.4201,0.6733,0.058],[0.8805,0.6713,0.0587]],"mouse":[[0.322,0.6747,0.0577],[0.7471,0.6729,0.0584],[1.0767,0.6707,0.059],[1.2697,0.6701,0.0592]],"lean":[[664,0.6762,0.0578,0.5975],[740,0.6755,0.0578,0.5969],[844,0.6717,0.0581,0.5923],[932,0.6704,0.0583,0.5907]]},
  "leytonstone": {"phone":[582,654,56.1,56,525.9,597.9,95.1,"#dde4ca","#3c4a59",43.4,116.7,534.6,454.6],"wide":[1054,1162,102.3,102,951.7,1060,172.2,"#dee5cd","#364350"],"finger":[[0.322,1.0756,0.0833],[0.4201,1.0681,0.0833],[0.8171,1.0453,0.0826]],"mouse":[[0.322,1.0756,0.0833],[0.7471,1.0492,0.0827],[0.8186,1.0452,0.0826],[0.8212,1.0451,0.0826]],"lean":[[664,1.0901,0.0817,0.7856],[740,1.0895,0.0817,0.784],[844,1.0875,0.0817,0.7818],[932,1.0853,0.0819,0.7796]]},
  "walthamstow": {"phone":[696,582,67.6,67.1,628.4,514.5,94.5,"#e0e7cc","#3d4c5b",76.1,146.8,579.4,359.7],"wide":[1316,1080,127.5,127.7,1188.5,952.3,179,"#dfe7ce","#384653"],"finger":[[0.322,0.7552,0.049],[0.4201,0.7505,0.049],[0.8805,0.7347,0.0484]],"mouse":[[0.322,0.7541,0.049],[0.7471,0.7404,0.0485],[1.0767,0.727,0.0483],[1.201,0.723,0.0481]],"lean":[[664,0.7643,0.0476,0.4814],[740,0.7561,0.0486,0.4777],[844,0.751,0.049,0.4744],[932,0.7487,0.0491,0.4724]]},
  "leyton": {"phone":[748,524,72.1,72.7,675.9,451.9,111.1,"#dfe5cb","#3c4a59",413.2,81.5,658.7,347.4],"wide":[1316,912,127,127.8,1189,784.2,195.3,"#e1e8cf","#3a4755"],"finger":[[0.322,0.5692,0.0634],[0.4201,0.5664,0.0636],[0.8805,0.5572,0.0636]],"mouse":[[0.322,0.5692,0.0634],[0.7471,0.5604,0.0635],[1.0767,0.5535,0.0636],[1.3194,0.5487,0.0635]],"lean":[[664,0.5662,0.0626,0.3934],[740,0.5616,0.0637,0.3885],[844,0.5594,0.0641,0.3861],[932,0.5584,0.0643,0.385]]},
  "waltham-abbey": {"phone":[712,680,68.6,69.1,643.4,610.9,96.1,"#dde5cd","#374553",162,271,441.1,474],"wide":[1216,1182,117.3,117.6,1098.7,1064.4,165.2,"#dde6d0","#33404d"],"finger":[[0.322,0.8864,0.0461],[0.4201,0.8912,0.0466],[0.8805,0.9172,0.0484]],"mouse":[[0.322,0.8864,0.0461],[0.7471,0.9127,0.0479],[0.9551,0.9167,0.0486],[0.9596,0.9165,0.0486]],"lean":[[664,0.9079,0.0459,0.6715],[740,0.9103,0.046,0.672],[844,0.9129,0.0461,0.6724],[932,0.9119,0.0462,0.6709]]},
  "high-beach": {"phone":[520,556,50,50.3,470,505.4,67.6,"#dee6cd","#3a4957",114.3,89.4,414.9,458.4],"wide":[1070,1141,103.6,103.8,966.4,1037.4,139.6,"#dee6cf","#364451"],"finger":[[0.322,1.0427,0.0411],[0.4201,1.0411,0.0413],[0.8336,1.0427,0.0415]],"mouse":[[0.322,1.0427,0.0411],[0.7471,1.0439,0.0414],[0.8405,1.0417,0.0415],[0.8521,1.0401,0.0416]],"lean":[[664,1.0476,0.0409,0.9367],[740,1.0472,0.041,0.9359],[844,1.0469,0.041,0.9351],[932,1.0466,0.041,0.9345]]},
};
// stills:end

// The share of the clear part of the map that a raised town takes, and the room above its land for pins, in pixels and as the most of the
// height, as the engine frames it (`frame` and `PINS`, places-map/src/map.js).
// A phone, narrower than `under`, has it closer, with its far edge at the top of that part (under `pins` of room) and the foot of its land
// behind the panel, and its painted buildings within `painted` of the part.
const PLACES_TOWN_STILL_FILLS = [0.95, 0.94];
const PLACES_TOWN_STILL_PHONE = { under: 600, fills: [1.14, 1.45], painted: [0.96, 0.98], pins: 22 };
const PLACES_TOWN_STILL_PINS = [43, 0.17];
const PLACES_MAP_SOFTWARE_RENDERER = /swiftshader|llvmpipe|software|basic render/i;

// WebGL2 on real hardware, and a reader who has not asked to save data.
function placesMapCanDraw() {
  if (navigator.connection && navigator.connection.saveData) return false;
  if (window.__placesMap3dForce === true) return true;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    const info = gl && gl.getExtension("WEBGL_debug_renderer_info");
    const ok = Boolean(gl) && !PLACES_MAP_SOFTWARE_RENDERER.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
    const lose = gl && gl.getExtension("WEBGL_lose_context");
    if (lose) lose.loseContext();
    return ok;
  } catch { return false; }
}
// The town that an address is a page of, if that has it raised: not for its walks or trails, which are lines on the 2D map.
function placesTownStillAddress(pathname) {
  const [, slug, part] = /^\/places\/([a-z0-9-]+)\/(?:([a-z0-9-]+)\/?)?$/.exec(pathname) || [];
  return slug && PLACES_TOWN_STILLS[slug] && !/^(walks|waymarked[-_]trails)$/.test(part) ? slug : null;
}
const placesTownStillDark = () => Boolean(window.ForestFindsTheme) && window.ForestFindsTheme.resolved() === "dark";
const placesTownStillSrc = (slug, kind) => `./data/places-map/still/town-${slug}-${kind}-${placesTownStillDark() ? "dark" : "light"}.webp`;
// How deep the land of a town looks, and how high its tallest building stands over it, both for its width. It was measured on a few screens:
// for a phone by the screen's height, and for a wider one by how wide the town is (a share of that height), as the wider it is, the nearer
// the camera is and the more the land draws together towards the back.
function placesTownStillLean(slug, at, phone) {
  const { lean, finger, mouse } = PLACES_TOWN_STILLS[slug];
  // Under a mouse the building has room to grow.
  const rows = phone ? lean : window.matchMedia("(hover: hover) and (pointer: fine)").matches ? mouse : finger;
  const next = Math.max(1, rows.findIndex(([of], i) => of >= at || i === rows.length - 1));
  const [[a, ...from], [b, ...to]] = [rows[next - 1], rows[next]];
  return from.map((v, i) => v + ((to[i] - v) * (at - a)) / (b - a || 1));
}
// A town by itself fills the width or the height of the clear part of the map (`area`), whichever it comes to first. `land`: where its land is,
// across and down.
function placesTownStillBox(slug, stage, area) {
  const kind = stage.width < 800 ? "phone" : "wide";
  const [w, h, x0, top, x1, y1, land] = PLACES_TOWN_STILLS[slug][kind];
  const close = stage.width < PLACES_TOWN_STILL_PHONE.under;
  const pins = Math.min(close ? PLACES_TOWN_STILL_PHONE.pins : PLACES_TOWN_STILL_PINS[0], area.h * PLACES_TOWN_STILL_PINS[1]);
  const fills = close ? PLACES_TOWN_STILL_PHONE.fills : PLACES_TOWN_STILL_FILLS;
  const tall = area.h * fills[1];
  let most = area.w * fills[0];
  // The painted buildings of it, for a phone: left, top, right, bottom in the picture. A town with none has no such numbers.
  const painted = close ? PLACES_TOWN_STILLS[slug][kind].slice(9) : [];
  const [across, down] = PLACES_TOWN_STILL_PHONE.painted;
  if (painted.length) most = Math.min(most, (area.w * across * (x1 - x0)) / (painted[2] - painted[0]));
  let [wide, deep, over, low] = [most, 0, 0];
  for (let i = 0; i < 4; i += 1) {
    // A phone has the town so close that it says for itself how it leans there.
    [deep, over, low] = placesTownStillLean(slug, close ? stage.height : wide / stage.height, close);
    wide = Math.min(most, tall / (deep + over), (tall - pins) / deep);
    // Its lowest painted building stays in the part, under the top of its land and what is above that.
    if (close && painted.length) wide = Math.min(wide, (area.h * down) / (low + over), (area.h * down - pins) / low);
  }
  // `k` across, and `d` down
  const k = wide / (x1 - x0);
  const d = (wide * deep) / (y1 - land);
  const head = land * d - Math.max(over * wide, pins);
  let x = area.x + area.w / 2 - ((x0 + x1) / 2) * k;
  // In the middle of the part, or on a phone at its top.
  const y = close ? area.y - head : area.y + area.h / 2 - (head + y1 * d) / 2;
  if (painted.length) {
    // moved across as far as it takes to have them all in
    const spare = (area.w * (1 - across)) / 2;
    const [least, high] = [area.x + spare - painted[0] * k, area.x + area.w - spare - painted[2] * k];
    x = least > high ? (least + high) / 2 : Math.min(high, Math.max(least, x));
  }
  return { kind, x, y, w: w * k, h: h * d, area, land: [x0 * k, land * d, x1 * k, y1 * d] };
}

// An arrival from the homepage's 3D forest (css/map-ui.css): the page is not painted until the town's picture can be, so that the browser keeps
// the homepage on the screen, and then the panel slides in, once. The wait ends by itself, so nothing that fails leaves the page hidden.
const PLACES_ARRIVAL_MS = 600;
let placesArrival = null;
function placesArrivalWait() {
  const root = document.documentElement;
  placesArrival = { timer: setTimeout(placesArrivalShow, PLACES_ARRIVAL_MS), side: "", decoded: false, placed: false };
  root.dataset.arrival = "wait";
  root.addEventListener("animationend", (event) => { if (event.animationName.startsWith("places-arrive")) delete root.dataset.arrival; });
}
function placesArrivalShow() {
  if (!placesArrival) return;
  clearTimeout(placesArrival.timer);
  const { side } = placesArrival;
  placesArrival = null;
  // With no panel to be seen yet there is nothing to slide.
  if (side) document.documentElement.dataset.arrival = side;
  else delete document.documentElement.dataset.arrival;
}
function placesArrivalReady(what) {
  if (!placesArrival) return;
  placesArrival[what] = true;
  if (placesArrival.decoded && placesArrival.placed) placesArrivalShow();
}
// The picture that the homepage left for this page, as data, or null.
function placesTownStillLeft(src) {
  try {
    const left = JSON.parse(sessionStorage.getItem("ff-from-forest-still"));
    return left && left.src === src.replace(/^\.\//, "") && String(left.data).startsWith("data:image/") ? left.data : null;
  } catch { return null; }
}

// The picture that is up before the app: { el, sharp, src, slug, and where it is }, until js/places-map.js has it (placesTownStillTake).
let placesTownStill = null;
let placesTownStillOver = false;
function placesTownStillTake() {
  const still = placesTownStill;
  placesTownStill = null;
  placesTownStillOver = true;
  return still;
}
// The page has the map and its panel, which stands from the start where it is going to stay: the town goes in the part that it leaves clear.
function placesTownStillUp(slug, sharp) {
  const el = document.getElementById("placesMapStage");
  const stage = el.getBoundingClientRect();
  const panel = document.getElementById("inspector").getBoundingClientRect();
  // The larger of what is left beside the panel and above it, as the app has it (bestVisibleCanvasRect, js/app.js).
  const beside = (panel.left - stage.left) * stage.height > stage.width * (panel.top - stage.top);
  const across = beside ? panel.left - stage.left : stage.width;
  const down = beside ? stage.height : panel.top - stage.top;
  const probe = el.appendChild(document.createElement("div"));
  probe.style.height = "var(--safe-top)";
  const safe = probe.getBoundingClientRect().height;
  probe.remove();
  const area = { x: 8, y: safe + 8, w: Math.max(80, across - 16), h: Math.max(80, down - safe - 16) };
  const box = placesTownStillBox(slug, stage, area);
  const picture = Object.assign(document.createElement("div"), { className: "places-map-still-picture" });
  for (const [side, value] of [["left", box.x], ["top", box.y], ["width", box.w], ["height", box.h]]) picture.style[side] = `${value}px`;
  const src = placesTownStillSrc(slug, box.kind);
  if (sharp.dataset.still !== src) Object.assign(sharp, { src }).dataset.still = src;
  picture.append(sharp);
  const still = Object.assign(document.createElement("div"), { className: "places-map-still is-up" });
  still.setAttribute("aria-hidden", "true");
  still.style.backgroundColor = PLACES_TOWN_STILLS[slug][box.kind][placesTownStillDark() ? 8 : 7];
  still.append(picture);
  el.prepend(still);
  el.dataset.mode = "still";
  placesTownStill = { el: still, sharp, src, slug, ...box };
  if (!placesArrival) return;
  // The panel is measured where it rests, before anything slides: it and its bar come from its side, or from below.
  const bar = document.querySelector(".inspector-actions");
  const edge = beside ? window.innerWidth - Math.min(panel.left, bar ? bar.getBoundingClientRect().left : panel.left) : window.innerHeight - panel.top;
  document.documentElement.style.setProperty("--arrival-distance", `${Math.ceil(edge)}px`);
  placesArrival.side = beside ? "side" : "below";
  placesArrivalReady("placed");
}

(function () {
  if (typeof document === "undefined" || typeof MutationObserver !== "function" || !document.documentElement) return;
  const slug = placesTownStillAddress(window.location.pathname);
  let forest = false;
  try {
    // Walks or trails are chosen, which the app may have on the 2D map, or 3D view is off in Settings (js/tilt.js).
    if (!slug || /[?&]show=[^&]*(walks|waymarked)/.test(window.location.search) || localStorage.getItem("ff-3d-off-v1") === "1") return;
    forest = sessionStorage.getItem("ff-from-forest") !== null;
  } catch { return; }
  // It is asked for at once and before other pictures, though not before the stylesheets that the first paint waits for: so it is there with it.
  const begin = () => {
    const src = placesTownStillSrc(slug, window.innerWidth < 800 ? "phone" : "wide");
    const sharp = Object.assign(new Image(), { alt: "", draggable: false, decoding: "sync", fetchPriority: "high", src: (forest && placesTownStillLeft(src)) || src });
    sharp.dataset.still = src;
    if (placesArrival) {
      const decoded = () => placesArrivalReady("decoded");
      sharp.decode().then(decoded, decoded);
    }
    const there = () => !placesTownStillOver && document.getElementById("inspector") && (placesTownStillUp(slug, sharp), true);
    if (placesTownStillOver || there()) return;
    const parsed = new MutationObserver(() => { if (placesTownStillOver || there()) parsed.disconnect(); });
    parsed.observe(document.documentElement, { childList: true, subtree: true });
  };
  // The homepage had its own 3D forest up, so there is nothing to find out about the device. Otherwise that takes a moment, which the first
  // paint does not wait for.
  if (forest && !(navigator.connection && navigator.connection.saveData)) {
    placesArrivalWait();
    begin();
  }
  else requestAnimationFrame(() => setTimeout(() => { if (!placesTownStillOver && placesMapCanDraw()) begin(); }));
})();

// /places/ (Explore) has a phone's sheet folded to the title and tabs: so it is from the first paint of the served page, whose list is
// otherwise open (without JavaScript it stays open). The fold is css for the sheet's layouts alone, so a panel beside the map is not
// touched by it. js/places-map.js takes it over. A tap or Enter on it opens it before then.
if (typeof document !== "undefined" && document.documentElement && typeof location !== "undefined" && /^\/places\/?$/.test(location.pathname)) {
  const root = document.documentElement;
  root.classList.add("places-folded-boot");
  const open = (event) => {
    if ((event.type === "click" || event.key === "Enter" || event.key === " ") && event.target.closest?.("#inspector")) root.classList.remove("places-folded-boot");
  };
  document.addEventListener("click", open, true);
  document.addEventListener("keydown", open, true);
}
