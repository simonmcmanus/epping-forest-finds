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

// One coin face as a decorative image: the number or label beside it carries the meaning. `size` is its CSS size in
// pixels (the image's width and height attributes, so the page does not shift as it loads); the file is picked to
// match, with a 2x file for sharp screens when the stored sizes have a bigger one.
function pointsCurrencyFaceHtml(face, className = "", size = 16) {
  const px = Math.max(1, Math.round(Number(size) || 16));
  const src = pointsCurrencyImageSrc(face, px);
  const retina = pointsCurrencyImageSrc(face, px * 2);
  const cls = className ? ` class="${className}"` : "";
  const srcset = retina !== src ? ` srcset="${src} 1x, ${retina} 2x"` : "";
  return `<img${cls} src="${src}"${srcset} alt="" aria-hidden="true" width="${px}" height="${px}" decoding="async" draggable="false">`;
}

// The one coin icon: its front face.
function pointsCurrencyIconHtml(className = "", size = 16) {
  return pointsCurrencyFaceHtml("front", className, size);
}

// The same coin with its shimmer frame: cross-fade this over the icon to make it glint (the pack's baked shimmer).
function pointsCurrencyShimmerHtml(className = "", size = 16) {
  return pointsCurrencyFaceHtml("shimmer", className, size);
}

// The reverse of the coin, for a flip.
function pointsCurrencyBackHtml(className = "", size = 16) {
  return pointsCurrencyFaceHtml("back", className, size);
}

// A coin that tumbles in flight: front, reverse and a glint that cross-fades over the front, one 3D object.
function pointsCurrencyFlightIconHtml(className = "", size = 28, glintStyle = "") {
  const style = glintStyle ? ` style="${glintStyle}"` : "";
  const glint = pointsCurrencyShimmerHtml("points-hud-flight-face points-hud-flight-glint", size).replace("<img", `<img${style}`);
  return `<span class="${className}">${pointsCurrencyFaceHtml("front", "points-hud-flight-face", size)}${pointsCurrencyBackHtml("points-hud-flight-face points-hud-flight-back", size)}${glint}</span>`;
}
