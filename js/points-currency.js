// To rename the points currency, change POINTS_CURRENCY (the words and the coin's picture folder) and nothing else.
// The one place for the name and image of what a person earns for checking trees; every user-visible count uses these.
const POINTS_CURRENCY = {
  singular: "coin",
  plural: "coins",
  // A coin from Dick Turpin's hoard: gold, an oak leaf and an acorn. Transparent PNGs in data/icons/coin/, named
  // coin-<face>-<size>.png for the faces below and the pixel sizes below (every one is precached in the service worker's DATA_CACHE_OPPORTUNISTIC, like the other app icons).
  imageFolder: "data/icons/coin",
  imageSizes: [16, 32, 64, 128],
  // front: the coin; back: its reverse (the flip); shimmer: the front with a baked glint (cross-faded over the front).
  faces: { front: "coin-front", back: "coin-back", shimmer: "coin-front-shimmer" },
  // One front picture per level (rank, COMMUNITY_RANKS in js/community.js, each with a `coin` id): data/icons/coin/levels/
  // <id>-front-<size>.png at these sizes (the bigger 256 is the Community hero's and the rank-up card's). A level has no
  // reverse or shimmer art: the flip keeps the generic reverse and the glint is drawn from the level's own front.
  levelFolder: "data/icons/coin/levels",
  levelSizes: [16, 32, 64, 128, 256],
  // The plain coin: no emblem, the same at every level. Only the Community hero's big total uses it, so the total reads as a
  // count and the level coin beside the rank name reads as the level. data/icons/coin/coin-simple-<size>.png at these sizes.
  simpleFace: "coin-simple",
  simpleSizes: [32, 64, 96, 128],
};

// "coin" for exactly 1, otherwise "coins".
function pointsCurrencyWord(n) {
  return Number(n) === 1 ? POINTS_CURRENCY.singular : POINTS_CURRENCY.plural;
}

// "1 coin", "12 coins". `formatted` lets a caller keep its own number formatting (e.g. "1,234").
function pointsCurrencyPhrase(n, formatted = n) {
  return `${formatted} ${pointsCurrencyWord(n)}`;
}

// The file for a face at the smallest stored size that is at least `px` pixels wide (the largest when none is).
function pointsCurrencyImageSrc(face, px) {
  const sizes = POINTS_CURRENCY.imageSizes;
  const size = sizes.find((s) => s >= px) || sizes[sizes.length - 1];
  return `${POINTS_CURRENCY.imageFolder}/${POINTS_CURRENCY.faces[face] || POINTS_CURRENCY.faces.front}-${size}.png`;
}

// The level coin id for a points total: the coin of the rank held ("" when ranks are not loaded). `keptRank` is the
// rank kept from before the targets were raised, read from the stored score unless given.
function pointsCurrencyLevelCoin(points, keptRank = pointsCurrencyKeptRank()) {
  if (typeof COMMUNITY_RANKS === "undefined" || !COMMUNITY_RANKS.length) return "";
  const total = Math.max(0, Number(points) || 0);
  return COMMUNITY_RANKS[communityRankIndex(total, keptRank)].coin || "";
}

function pointsCurrencyKeptRank() {
  return (typeof communityReadScore === "function" && communityReadScore()?.keptRank) || 0;
}

// The coin of the level the walker is at now, from the same total the nav pill shows ("" when it cannot be read).
function pointsCurrencyCurrentCoin() {
  try { return typeof pointsHudTotal === "function" ? pointsCurrencyLevelCoin(pointsHudTotal()) : ""; } catch { return ""; }
}

// The file for a level's front at the smallest stored size that is at least `px` wide (the largest when none is).
function pointsCurrencyLevelSrc(coin, px) {
  const sizes = POINTS_CURRENCY.levelSizes;
  const size = sizes.find((s) => s >= px) || sizes[sizes.length - 1];
  return `${POINTS_CURRENCY.levelFolder}/${coin}-front-${size}.png`;
}

// One coin face as a decorative image: the number or label beside it carries the meaning. `size` is its CSS size in
// pixels (the image's width and height attributes, so the page does not shift as it loads); the file is picked to
// match, with a 2x file for sharp screens when the stored sizes have a bigger one. The front shows a level's coin:
// `coin` is its id, or (left out) the walker's current level; "" asks for the generic coin. A level picture that
// fails to load is replaced by the generic coin (pointsCurrencyOnImageError), so a coin is never blank.
function pointsCurrencyFaceHtml(face, className = "", size = 16, coin = undefined) {
  const px = Math.max(1, Math.round(Number(size) || 16));
  const level = face === "front" || face === "levelGlint" ? (coin === undefined ? pointsCurrencyCurrentCoin() : coin) : "";
  const generic = pointsCurrencyImageSrc(face === "levelGlint" ? "front" : face, px);
  const cls = className ? ` class="${className}"` : "";
  if (level) {
    const src = pointsCurrencyLevelSrc(level, px);
    const retina = pointsCurrencyLevelSrc(level, px * 2);
    const srcset = retina !== src ? ` srcset="${src} 1x, ${retina} 2x"` : "";
    return `<img${cls} src="${src}"${srcset} data-coin-fallback="${generic}" data-coin="${level}" alt="" aria-hidden="true" width="${px}" height="${px}" decoding="async" draggable="false">`;
  }
  const retina = pointsCurrencyImageSrc(face, px * 2);
  const src = pointsCurrencyImageSrc(face, px);
  const srcset = retina !== src ? ` srcset="${src} 1x, ${retina} 2x"` : "";
  return `<img${cls} src="${src}"${srcset} alt="" aria-hidden="true" width="${px}" height="${px}" decoding="async" draggable="false">`;
}

// A level picture that cannot load (offline and not cached, a missing file) falls back to the generic coin.
function pointsCurrencyOnImageError(event) {
  const img = event && event.target;
  if (!img || img.tagName !== "IMG" || !img.dataset || !img.dataset.coinFallback) return;
  const fallback = img.dataset.coinFallback;
  delete img.dataset.coinFallback;
  img.removeAttribute("srcset");
  img.setAttribute("src", fallback);
}
// Image errors do not bubble, so one capturing listener on the document covers every coin ever drawn.
if (typeof document !== "undefined" && document && typeof document.addEventListener === "function") document.addEventListener("error", pointsCurrencyOnImageError, true);

// The plain coin as a decorative image, `size` CSS pixels wide, with a 2x file for sharp screens. A picture that fails to
// load is replaced by the generic coin (pointsCurrencyOnImageError), so it is never blank.
function pointsCurrencySimpleIconHtml(className = "", size = 16) {
  const px = Math.max(1, Math.round(Number(size) || 16));
  const file = (want) => {
    const sizes = POINTS_CURRENCY.simpleSizes;
    return `${POINTS_CURRENCY.imageFolder}/${POINTS_CURRENCY.simpleFace}-${sizes.find((n) => n >= want) || sizes[sizes.length - 1]}.png`;
  };
  const src = file(px);
  const retina = file(px * 2);
  const cls = className ? ` class="${className}"` : "";
  const srcset = retina !== src ? ` srcset="${src} 1x, ${retina} 2x"` : "";
  return `<img${cls} src="${src}"${srcset} data-coin-fallback="${pointsCurrencyImageSrc("front", px)}" alt="" aria-hidden="true" width="${px}" height="${px}" decoding="async" draggable="false">`;
}

// The one coin icon: its front face (the current level's coin unless `coin` names one).
function pointsCurrencyIconHtml(className = "", size = 16, coin = undefined) {
  return pointsCurrencyFaceHtml("front", className, size, coin);
}

// A glint to cross-fade over the icon (the pack's baked shimmer for the generic coin). A level coin has no baked
// frame, so its glint is the level's own front picture brightened in CSS (`.points-currency-level-glint`), which
// can never show another coin's face.
function pointsCurrencyShimmerHtml(className = "", size = 16, coin = undefined) {
  const level = coin === undefined ? pointsCurrencyCurrentCoin() : coin;
  if (!level) return pointsCurrencyFaceHtml("shimmer", className, size, "");
  return pointsCurrencyFaceHtml("levelGlint", `${className ? `${className} ` : ""}points-currency-level-glint`, size, level);
}

// The reverse of the coin, for a flip.
function pointsCurrencyBackHtml(className = "", size = 16) {
  return pointsCurrencyFaceHtml("back", className, size);
}

// A coin that tumbles in flight: front, reverse and a glint that cross-fades over the front, one 3D object.
function pointsCurrencyFlightIconHtml(className = "", size = 28, glintStyle = "", coin = undefined) {
  const style = glintStyle ? ` style="${glintStyle}"` : "";
  const level = coin === undefined ? pointsCurrencyCurrentCoin() : coin;
  const glint = pointsCurrencyShimmerHtml("points-hud-flight-face points-hud-flight-glint", size, level).replace("<img", `<img${style}`);
  return `<span class="${className}">${pointsCurrencyFaceHtml("front", "points-hud-flight-face", size, level)}${pointsCurrencyBackHtml("points-hud-flight-face points-hud-flight-back", size)}${glint}</span>`;
}

// --- Coins you can earn: the one format everywhere ---------------------------------------------------------------------
// An amount a person can EARN is always the coin icon followed by "+N" ([coin] +3), never words (the one exception is the
// owner-worded line under a visit stamp, communityVisitEarnHtml). The words ("earn 3
// coins", "earn up to 3 coins") live only in the accessible name and in plain-text places (a title, a notification).
// Totals already earned are a separate thing and keep their own displays.
const POINTS_EARN_SIZES = { sm: 14, md: 16, lg: 20 };

function pointsCurrencyEarnCount(n) {
  return Math.max(0, Math.floor(Number(n) || 0));
}

// "earn 3 coins", "earn 1 coin", "earn up to 2 coins": the plain-text twin of pointsCurrencyEarnHtml. `prefix: false` drops the
// leading "earn" for an amount inside a sentence that already carries the verb ("2 coins", "up to 2 coins"), so a screen reader
// never hears "earn earn 2 coins".
function pointsCurrencyEarnLabel(n, { upTo = false, prefix = true } = {}) {
  const count = pointsCurrencyEarnCount(n);
  return `${prefix ? "earn " : ""}${upTo ? "up to " : ""}${pointsCurrencyPhrase(count)}`;
}

// The earn amount as markup: a labelled image (role="img") holding the coin and "+N". `size` is sm, md or lg (the
// coin's pixels); `upTo` only changes the accessible name; `className` adds classes to the span; `coinHtml` swaps the
// coin for a caller's own (a shimmer, a differently sized coin); `prefix: false` leaves "earn" out of the accessible name
// for an amount in a sentence that already says it.
function pointsCurrencyEarnHtml(n, { size = "sm", upTo = false, className = "", coinHtml = "", prefix = true } = {}) {
  const count = pointsCurrencyEarnCount(n);
  const key = POINTS_EARN_SIZES[size] ? size : "sm";
  const coin = coinHtml || pointsCurrencyIconHtml("points-earn-coin", POINTS_EARN_SIZES[key]);
  const label = pointsCurrencyEarnLabel(count, { upTo, prefix }).replace(/"/g, "&quot;");
  return `<span class="points-earn points-earn--${key}${className ? ` ${className}` : ""}" role="img" aria-label="${label}">${coin}+${count}</span>`;
}
