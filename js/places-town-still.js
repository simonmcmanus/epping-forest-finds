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
  "loughton": {"phone":[726,663,70.1,70.8,655.9,592.5,100.5,"#dae3c9","#3b4a59",128.8,129.4,580.4,482.3],"wide":[1316,1154,127.5,127.5,1188.5,1026.5,179.4,"#dbe5cc","#364452"],"finger":[[0.322,0.8552,0.0514],[0.4201,0.8457,0.0511],[0.8805,0.8098,0.0494]],"mouse":[[0.322,0.8552,0.0514],[0.7471,0.8212,0.0498],[1.0767,0.7943,0.0487],[1.101,0.7925,0.0486]],"lean":[[664,0.8557,0.0503,0.6681],[740,0.8532,0.0502,0.6652],[844,0.8505,0.0501,0.6621],[932,0.8483,0.0502,0.66]]},
  "epping": {"phone":[730,644,70.8,70.3,659.2,572.9,112.1,"#dde4ce","#364351",181.3,78.5,589.8,453.3],"wide":[1316,1154,127,127.7,1189,1026.3,203.7,"#dfe7d2","#323f4b"],"finger":[[0.322,0.7865,0.0707],[0.4201,0.784,0.071],[0.8805,0.777,0.0715]],"mouse":[[0.322,0.7865,0.0707],[0.7471,0.7795,0.0714],[1.0767,0.7737,0.0716],[1.0959,0.7734,0.0716]],"lean":[[664,0.7943,0.0699,0.5919],[740,0.7946,0.0699,0.5918],[844,0.7911,0.0703,0.5883],[932,0.7896,0.0704,0.5867]]},
  "buckhurst-hill": {"phone":[676,594,65.1,65,610.9,529,117.1,"#d6dfc6","#3a4958",128,93.1,550.3,485.7],"wide":[1316,1178,127,127.6,1189,1050.4,266.6,"#dbe4cd","#35424f"],"finger":[[0.322,0.7605,0.0952],[0.4201,0.7563,0.0954],[0.8805,0.7395,0.0954]],"mouse":[[0.322,0.7605,0.1002],[0.7471,0.746,0.1196],[1.062,0.7369,0.1325],[1.0652,0.7368,0.1326]],"lean":[[664,0.7589,0.0949,0.6796],[740,0.7582,0.0949,0.6796],[844,0.7574,0.0949,0.6796],[932,0.7569,0.0949,0.6797]]},
  "theydon-bois": {"phone":[740,594,71.8,71.4,668.2,522,103,"#dce4cc","#3a4857",232.3,146.9,555.6,311.5],"wide":[1316,1038,127,127.5,1189,910.5,183.3,"#dee6cf","#374452"],"finger":[[0.322,0.7097,0.0532],[0.4201,0.7052,0.0532],[0.8805,0.6899,0.0527]],"mouse":[[0.322,0.7097,0.0532],[0.7471,0.6953,0.0527],[1.0767,0.683,0.0525],[1.2699,0.6771,0.0522]],"lean":[[664,0.7146,0.0516,0.3534],[740,0.7072,0.0526,0.3517],[844,0.703,0.053,0.3498],[932,0.7015,0.0532,0.3488]]},
  "chingford": {"phone":[510,589,49.7,49.8,460.3,539.3,79.7,"#d9e0c9","#3c4a58",66.5,49.8,482.8,466.9],"wide":[1014,1154,98.2,98,915.8,1056,190.4,"#dce4cd","#374553"],"finger":[[0.322,1.1223,0.0723],[0.4201,1.1063,0.0742],[0.8173,1.0495,0.0782]],"mouse":[[0.322,1.1223,0.1113],[0.7471,1.0639,0.1129],[0.7881,1.0585,0.113],[0.7907,1.0582,0.113]],"lean":[[664,1.1326,0.0705,0.9571],[740,1.1304,0.071,0.9547],[844,1.1275,0.0715,0.9516],[932,1.1256,0.0716,0.9498]]},
  "woodford": {"phone":[484,586,46.7,47.2,437.3,539.1,77.9,"#d9e0c8","#3c4a58",109.8,99.7,364.5,464.8],"wide":[980,1148,95,95.1,885,1052.9,155.7,"#dee5cd","#384653"],"finger":[[0.322,1.182,0.0786],[0.4201,1.1695,0.0783],[0.7602,1.1356,0.0768]],"mouse":[[0.322,1.182,0.0786],[0.7471,1.1369,0.0768],[0.7616,1.1354,0.0768],[0.7641,1.1352,0.0768]],"lean":[[664,1.195,0.078,1.0058],[740,1.1925,0.078,1.0031],[844,1.1898,0.0779,1.0002],[932,1.189,0.0778,0.9993]]},
  "wanstead": {"phone":[628,489,61.1,60.4,566.9,428.1,90,"#dbe3c8","#3c4b59",95.4,69.1,419.7,487],"wide":[1316,1017,127.1,127.1,1188.9,889.9,190.8,"#dce4cc","#364451"],"finger":[[0.322,0.6707,0.0582],[0.4201,0.668,0.0585],[0.8805,0.6606,0.0597]],"mouse":[[0.322,0.6706,0.0582],[0.7471,0.6636,0.0593],[1.0767,0.6576,0.0602],[1.1121,0.6571,0.0602]],"lean":[[664,0.6685,0.0584,0.7854],[740,0.6676,0.0586,0.7844],[844,0.6665,0.0587,0.7833],[932,0.6661,0.0588,0.7829]]},
  "leytonstone": {"phone":[550,618,53.6,53.4,496.4,564.7,90.3,"#dce3c9","#3c4a58",41.9,120.7,503.1,467],"wide":[1054,1162,102.3,102,951.7,1060,172.2,"#dee5cd","#364350"],"finger":[[0.322,1.0756,0.0833],[0.4201,1.0681,0.0833],[0.8171,1.0453,0.0826]],"mouse":[[0.322,1.0756,0.0833],[0.7471,1.0492,0.0827],[0.8186,1.0452,0.0826],[0.8212,1.0451,0.0826]],"lean":[[664,1.0858,0.0823,0.8665],[740,1.0843,0.0823,0.8646],[844,1.0838,0.0822,0.8638],[932,1.0835,0.0822,0.8633]]},
  "walthamstow": {"phone":[724,606,69.8,70.4,654.2,536.1,98.9,"#e0e7cc","#3d4c5b",89.6,152.6,590.9,387.8],"wide":[1316,1080,127.5,127.7,1188.5,952.3,179,"#dfe7ce","#384653"],"finger":[[0.322,0.7552,0.049],[0.4201,0.7505,0.049],[0.8805,0.7347,0.0484]],"mouse":[[0.322,0.7552,0.049],[0.7471,0.7404,0.0485],[1.0767,0.727,0.0483],[1.201,0.723,0.0481]],"lean":[[664,0.7627,0.0476,0.5041],[740,0.7576,0.0484,0.5012],[844,0.7525,0.0488,0.4976],[932,0.7503,0.049,0.4958]]},
  "leyton": {"phone":[734,514,71.1,70.8,662.9,442.6,108.4,"#dfe5cb","#3c4a59",140.6,77,650.8,373.1],"wide":[1316,896,127.1,127.6,1188.9,768.4,193.5,"#e2e8cf","#3a4755"],"finger":[[0.322,0.5692,0.0634],[0.4201,0.5664,0.0636],[0.8805,0.5572,0.0636]],"mouse":[[0.322,0.5661,0.063],[0.7471,0.5511,0.0624],[1.0767,0.5397,0.0619],[1.3194,0.5321,0.0615]],"lean":[[664,0.5658,0.0628,0.4502],[740,0.5613,0.0638,0.4434],[844,0.559,0.0642,0.4404],[932,0.5581,0.0644,0.4392]]},
  "waltham-abbey": {"phone":[686,654,66.3,66,619.7,587.1,91.9,"#dde5cd","#374553",131.1,148.2,419.5,473.1],"wide":[1216,1182,117.3,117.6,1098.7,1064.4,165.2,"#dde6d0","#33404d"],"finger":[[0.322,0.8864,0.0461],[0.4201,0.8912,0.0466],[0.8805,0.9172,0.0484]],"mouse":[[0.322,0.8864,0.0461],[0.7471,0.9127,0.0479],[0.9551,0.9167,0.0486],[0.9596,0.9165,0.0486]],"lean":[[664,0.904,0.0459,0.7001],[740,0.9061,0.0461,0.7007],[844,0.9084,0.0462,0.7013],[932,0.9099,0.0463,0.7016]]},
  "high-beach": {"phone":[522,557,50.6,50.9,471.4,506.8,68.2,"#dee6cd","#3a4957",119.3,90.1,410.8,458.9],"wide":[1070,1141,103.6,103.8,966.4,1037.4,139.6,"#dee6cf","#364451"],"finger":[[0.322,1.0427,0.0411],[0.4201,1.0411,0.0413],[0.8336,1.0427,0.0415]],"mouse":[[0.322,1.0427,0.0411],[0.7471,1.0439,0.0414],[0.8405,1.0417,0.0415],[0.8521,1.0401,0.0416]],"lean":[[664,1.0477,0.0409,0.9349],[740,1.0474,0.041,0.9342],[844,1.047,0.041,0.9333],[932,1.0467,0.041,0.9328]]},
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

// Why the flat map is kept on a device that could otherwise draw the 3D one, for Settings to say: "save-data", "slow-connection",
// "low-memory", "no-webgl", or "" where nothing holds it back.
let placesMapHeldBack = "";
// Kept by js/places-map-offline.js: the release, while what the 3D map draws from is saved on this device, so that it has nothing to
// download.
const PLACES_MAP_SAVED_KEY = "ff-3d-saved";
function placesMapSaved() {
  let of = null;
  try { of = localStorage.getItem(PLACES_MAP_SAVED_KEY); } catch {}
  // While saving data an update does not bring the engine along, so a mark from another release may not hold. The head does not
  // yet know which release this is.
  const older = navigator.connection?.saveData && typeof APP_CACHE_VERSION !== "undefined" && of !== APP_CACHE_VERSION;
  return Boolean(of) && !older;
}
// The 3D map comes on top of the flat one, only on a connection and a device that are good enough for it. What a browser does not
// say counts as good enough. A map that is saved (`here`) asks nothing of the connection.
function placesMapAffordable(here = placesMapSaved()) {
  const { deviceMemory } = navigator;
  const connection = here ? null : navigator.connection;
  if (connection && connection.saveData) placesMapHeldBack = "save-data";
  else if (connection && connection.effectiveType && connection.effectiveType !== "4g") placesMapHeldBack = "slow-connection";
  else placesMapHeldBack = deviceMemory < 4 ? "low-memory" : "";
  return !placesMapHeldBack;
}

// Affordable, and WebGL2 on real hardware.
function placesMapCanDraw(here) {
  if (!placesMapAffordable(here)) return false;
  if (window.__placesMap3dForce === true) return true;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    const info = gl && gl.getExtension("WEBGL_debug_renderer_info");
    const ok = Boolean(gl) && !PLACES_MAP_SOFTWARE_RENDERER.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
    const lose = gl && gl.getExtension("WEBGL_lose_context");
    if (lose) lose.loseContext();
    if (!ok) placesMapHeldBack = "no-webgl";
    return ok;
  } catch {
    placesMapHeldBack = "no-webgl";
    return false;
  }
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
  if (forest && placesMapAffordable()) {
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
