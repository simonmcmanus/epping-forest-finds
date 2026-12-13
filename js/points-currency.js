// To rename the points currency, change POINTS_CURRENCY (the words and the icon shapes) and nothing else.
// The one place for the name and icon of what a person earns for checking trees; every user-visible count uses these.
const POINTS_CURRENCY = {
  singular: "coin",
  plural: "coins",
  // A coin from Dick Turpin's hoard: a rim with a leaf stamped in the centre. SVG shapes for
  // a 24x24 viewBox; the stroke is currentColor and the CSS fills the whole glyph with the reward gold.
  iconShapes: '<circle cx="12" cy="12" r="9.5"/><path d="M8.5 15.5c-.4-4 1.6-6.7 6.8-7 .3 4.600-2.200 6.900-6.800 7Z" fill="none"/><path d="M8.5 15.5l4-4" fill="none"/>',
};

// "coin" for exactly 1, otherwise "coins".
function pointsCurrencyWord(n) {
  return Number(n) === 1 ? POINTS_CURRENCY.singular : POINTS_CURRENCY.plural;
}

// "1 coin", "12 coins". `formatted` lets a caller keep its own number formatting (e.g. "1,234").
function pointsCurrencyPhrase(n, formatted = n) {
  return `${formatted} ${pointsCurrencyWord(n)}`;
}

// The one icon, decorative: the number or label beside it carries the meaning.
function pointsCurrencyIconHtml(className = "") {
  const cls = className ? ` class="${className}"` : "";
  return `<svg${cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${POINTS_CURRENCY.iconShapes}</svg>`;
}
