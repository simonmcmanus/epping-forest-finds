// To rename the points currency (e.g. to coins), change POINTS_CURRENCY (the words and the icon path) and nothing else.
// The one place for the name and icon of what a person earns for checking trees; every user-visible count uses these.
const POINTS_CURRENCY = {
  singular: "star",
  plural: "stars",
  iconPath: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.2l-5.6 3 1.1-6.2L3 9.6l6.2-.9Z",
};

// "star" for exactly 1, otherwise "stars".
function pointsCurrencyWord(n) {
  return Number(n) === 1 ? POINTS_CURRENCY.singular : POINTS_CURRENCY.plural;
}

// "1 star", "12 stars". `formatted` lets a caller keep its own number formatting (e.g. "1,234").
function pointsCurrencyPhrase(n, formatted = n) {
  return `${formatted} ${pointsCurrencyWord(n)}`;
}

// The one icon, decorative: the number or label beside it carries the meaning.
function pointsCurrencyIconHtml(className = "") {
  const cls = className ? ` class="${className}"` : "";
  return `<svg${cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${POINTS_CURRENCY.iconPath}"/></svg>`;
}
