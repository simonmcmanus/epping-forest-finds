#!/usr/bin/env node
"use strict";

/**
 * Generates one crawlable page per individual business/location --
 * find/the-forresters/index.html, served at /find/the-forresters/ -- plus
 * one events index page (find/events/). Templates off the real app.html,
 * exactly like generate-find-pages.js's category pages: same DOM, same
 * <script src> list, same CSS, so a crawler sees real content and js/app.js
 * then boots the real interactive map underneath it.
 *
 * Reads data/business-slugs.json (committed, built by
 * scripts/regenerate-business-slugs.js) rather than reclassifying places
 * itself -- the live app and the Ledger renderer link to these same slugs,
 * so the page generator must never compute a different one.
 *
 * Run directly: node scripts/generate-business-pages.js
 * Wired into `npm run build` alongside generate-find-pages.js.
 */

const fs = require("node:fs");
const path = require("node:path");

const { loadAppRules } = require("./report/map-inventory.js");
const { loadMapReach } = require("./lib/map-reach.js");
const { escapeHtml, replaceOnce, customizeConsentBannerText, DESCRIPTION_MAX, pageTitle, clampDescription, withoutShellNoscript } = require("./lib/html-template.js");
const { loadTowns } = require("./lib/towns.js");
const { townForPoint } = require("../js/towns.js");
const { staticNearestTileHtml } = require("./lib/static-nearest-tile.js");
const { nearestTileHtml, detailFieldIconHtml, detailNoteHtml, sourcesSectionHtml, PLACE_SINGULAR_LABELS } = require("../js/shared.js");
const { royalFactMarkup, royalSourcesMarkup } = require("../js/towns.js");

const SITE_ORIGIN = "https://www.eppingforestfinds.uk";
const SITE_NAME = "Epping Forest Finds";
const BUSINESS_DIR_NAME = "find";
const APP_HTML_NAME = "app.html";
const { readReleaseVersion, stampAssetUrls } = require("./release-version");
// app.html with this release's version in every script and stylesheet URL (scripts/release-version.js), so every page templated off it carries it.
function readAppHtml(siteRoot) {
  return stampAssetUrls(fs.readFileSync(path.join(siteRoot, APP_HTML_NAME), "utf8"), readReleaseVersion(siteRoot));
}
const BUSINESS_SLUGS_PATH = path.join(__dirname, "..", "data", "business-slugs.json");
const PLAQUE_SLUGS_PATH = path.join(__dirname, "..", "data", "plaque-slugs.json");
const PLAQUE_DIR_NAME = "plaques";
const FOREST_EVENTS_PATH = path.join(__dirname, "..", "data", "forest-events.json");
const SAMPLE_EVENTS_PATH = path.join(__dirname, "..", "data", "events.json");

// "events" is reserved for the events index below -- a business can never
// slug to it (regenerate-business-slugs.js's slugify would have to produce
// exactly "events" from a name, astronomically unlikely, but checked at
// build time anyway per the same discipline generate-find-pages.js uses for
// RESERVED_SLUGS).
const RESERVED_SLUGS = new Set(["events"]);

const APP_TITLE = "<title>Nearby | Epping Forest Finds</title>";
const APP_DESCRIPTION_META =
  '<meta name="description" content="A free offline map of Epping Forest. Find veteran trees, pubs, cafés, car parks, toilets, paths and stations near you, see where the forest\'s grazing cattle are, and keep working with no phone signal.">';
const APP_CANONICAL = '<link rel="canonical" href="https://www.eppingforestfinds.uk/nearby">';
const APP_OG_TITLE = '<meta property="og:title" content="Epping Forest Finds — offline map of Epping Forest">';
const APP_OG_DESCRIPTION =
  '<meta property="og:description" content="A free offline map of Epping Forest: veteran trees, pubs and cafés, paths, car parks and the forest\'s grazing cattle — working with no phone signal.">';
const APP_OG_URL = '<meta property="og:url" content="https://www.eppingforestfinds.uk/nearby">';
const APP_EMPTY_STATE =
  '<p class="empty" hidden>All veteran trees are shown. Use your location to mark yourself on the map and select the nearest tree, cow, or place.</p>';

// The same glyphs the live inspector's top row uses (SHARE_ICON_SVG, MAP_PIN_ICON_SVG, js/inspector.js),
// so the first render and the live render draw identical icon buttons.
const SHARE_ICON_SVG = '<svg class="detail-map-icon-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3v12M8 7l4-4 4 4M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const MAP_PIN_ICON_SVG = '<svg class="detail-map-icon-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="9.5" r="2.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
const APP_INSPECTOR_TOOLS = '<div class="inspector-tools tools-empty">';
const APP_INSPECTOR_TITLE ='<h1 id="inspectorTitle">Epping Forest Finds</h1>';
const APP_INSPECTOR_TYPE = '<p id="inspectorType" class="type"></p>';
const APP_INSPECTOR_EMOJI = '<span id="inspectorTitleEmoji" class="inspector-title-emoji" aria-hidden="true" hidden></span>';

// schema.org type per subfilter, for the per-page LocalBusiness JSON-LD.
const SCHEMA_TYPE = {
  pubs: "BarOrPub",
  restaurants: "Restaurant",
  cafes: "CafeOrCoffeeShop",
  shops: "Store",
  churches: "Church",
  education: "School",
  medicine: "MedicalClinic",
  campsites: "Campground",
  courts: "Courthouse",
  gyms: "ExerciseGym",
  leisure: "TouristAttraction",
  plaques: "LandmarksOrHistoricalBuildings",
};

function loadBusinessIndex() {
  if (!fs.existsSync(BUSINESS_SLUGS_PATH)) return [];
  const withinReach = loadMapReach();
  // A place beyond the map's reach (scripts/lib/map-reach.js) is not on the map, so it gets no page.
  return JSON.parse(fs.readFileSync(BUSINESS_SLUGS_PATH, "utf8")).entries.filter((entry) => withinReach(entry.lon, entry.lat));
}

/** Every plaque with its own /plaques/<slug>/ page, within the map's reach. The committed data/plaque-slugs.json is only the
 * slim slug index the app loads; the page details (subject, inscription, sources...) are rebuilt here from the folklore data
 * by the same buildPlaqueIndex the slug index comes from, so the app never downloads them. */
function loadPlaqueIndex() {
  if (!fs.existsSync(PLAQUE_SLUGS_PATH)) return [];
  const withinReach = loadMapReach();
  const slugById = new Map(JSON.parse(fs.readFileSync(PLAQUE_SLUGS_PATH, "utf8")).entries.map((entry) => [entry.id, entry.slug]));
  return require("./regenerate-business-slugs.js").buildPlaqueIndex().entries
    .filter((entry) => slugById.has(entry.id))
    .map((entry) => ({ ...entry, slug: slugById.get(entry.id) }))
    .filter((entry) => withinReach(entry.lon, entry.lat));
}

/** Businesses and plaques together: what category pages list and "Places close by" draws from. */
function loadPageIndex() {
  return [...loadBusinessIndex(), ...loadPlaqueIndex()];
}

/** The site path of a place's own page: /plaques/<slug>/ for a plaque, /find/<slug>/ for anything else. */
function entryPagePath(entry) {
  return entry.plaque ? `/${PLAQUE_DIR_NAME}/${entry.slug}/` : `/${BUSINESS_DIR_NAME}/${entry.slug}/`;
}

function slugForFilterKey(key) {
  return key.replace(/_/g, "-");
}

/** Every business belonging to a subfilter key ("pubs") or a group key
 * ("food") -- used both to render a category page's real listing
 * (generate-find-pages.js) and, here, a business's own up-links. */
function listBusinessesForFilterKey(key, index = loadPageIndex()) {
  return index
    .filter((entry) => entry.key === key || entry.groupKey === key)
    .sort((a, b) => a.name.localeCompare(b.name));
}

const EARTH_RADIUS_METRES = 6371000;
function haversineMetres(a, b) {
  if (a.lat == null || a.lon == null || b.lat == null || b.lon == null) return Infinity;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLon * sinLon;
  return 2 * EARTH_RADIUS_METRES * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The nearest `limit` other businesses by real distance -- genuinely unique
 * per page (see spec-marketing.md discussion in PR), never a copy-pasted list. */
function nearestBusinesses(entry, index, limit = 6) {
  return index
    .filter((other) => other.slug !== entry.slug)
    .map((other) => ({ other, metres: haversineMetres(entry, other) }))
    .sort((a, b) => a.metres - b.metres)
    .slice(0, limit)
    .map(({ other, metres }) => ({ ...other, metres: Math.round(metres) }));
}

function formatMetres(metres) {
  return metres >= 1000 ? `${(metres / 1000).toFixed(1)}km` : `${metres}m`;
}

function singularFor(entry) {
  if (!entry.plaque) return PLACE_SINGULAR_LABELS[entry.key] || "place";
  return entry.plaque.blue ? "blue plaque" : "plaque";
}

/** A page title's leads, most informative first (see pageTitle). `where` tells apart places that share a name. A
 * plaque drops its town, then the "blue plaque" words, before it runs over. */
function titleLeads(entry, where) {
  if (entry.plaque) {
    const subject = entry.plaque.subject || String(entry.name).replace(/^blue plaque:\s*/i, "").trim() || entry.name;
    const kind = singularFor(entry);
    if (where) return [`${subject} ${kind}, ${where}`, `${subject}, ${where}`];
    return [`${subject} ${kind}${entry.plaque.town ? `, ${entry.plaque.town}` : ""}`, `${subject} ${kind}`, subject];
  }
  const name = where ? `${entry.name}, ${where}` : entry.name;
  return [`${name} – ${singularFor(entry)}`, name];
}

const POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
let towns;

/** The ways to say where a place is, friendliest first: its town or district, postcode area, street, street and
 * number, full postcode. An entry is null where the data cannot say. */
function whereOptions(entry) {
  const address = String(entry.address || "");
  const parts = address.split(",").map((part) => part.replace(POSTCODE, "").trim()).filter(Boolean);
  const district = parts.slice(1).filter((part) => !/^(London|Essex)$/i.test(part) && !/\d/.test(part)).pop();
  towns = towns || loadTowns();
  const town = district || (entry.lat != null && entry.lon != null ? townForPoint(towns, entry.lon, entry.lat)?.name : null);
  const postcode = POSTCODE.exec(address);
  const street = parts[0] && parts[0] !== town ? parts[0] : null;
  const road = street && street.replace(/^[\d\s\-–/]+[a-z]?\s+/i, "");
  return [
    town || null,
    postcode ? postcode[1].toUpperCase() : null,
    road ? [road, town].filter(Boolean).join(", ") : null,
    street ? [street, town].filter(Boolean).join(", ") : null,
    postcode ? `${postcode[1]} ${postcode[2]}`.toUpperCase() : null,
  ];
}

const uniqueTitleCache = new WeakMap();

/** entry -> <title>, with no two alike across `index`: places that would share one are told apart by where they are,
 * and only those the data cannot tell apart are numbered. */
function uniqueTitles(index) {
  if (uniqueTitleCache.has(index)) return uniqueTitleCache.get(index);
  const titles = new Map();
  const groups = new Map();
  for (const entry of index) {
    const title = pageTitle(...titleLeads(entry));
    titles.set(entry, title);
    const key = title.toLowerCase();
    groups.set(key, [...(groups.get(key) || []), entry]);
  }
  const taken = new Set([...groups].filter(([, group]) => group.length === 1).map(([key]) => key));
  const claim = (entry, title) => {
    titles.set(entry, title);
    taken.add(title.toLowerCase());
  };
  for (const [key, group] of groups) {
    if (group.length === 1) continue;
    let left = [...group].sort((a, b) => entryPagePath(a).localeCompare(entryPagePath(b)));
    const options = new Map(left.map((entry) => [entry, whereOptions(entry)]));
    for (let level = 0; level < 5 && left.length; level += 1) {
      const candidates = left.map((entry) => {
        const where = options.get(entry)[level];
        return { entry, title: where ? pageTitle(...titleLeads(entry, where)) : null };
      });
      const count = (title) => candidates.filter((other) => other.title && other.title.toLowerCase() === title.toLowerCase()).length;
      const settled = candidates.filter(({ title }) => title && count(title) === 1 && !taken.has(title.toLowerCase()));
      settled.forEach(({ entry, title }) => claim(entry, title));
      left = left.filter((entry) => !settled.some((done) => done.entry === entry));
    }
    // Whatever is left has nothing to tell it apart: one may keep the plain title, the rest are numbered.
    for (const entry of left) {
      const [lead] = titleLeads(entry);
      let title = titles.get(entry);
      for (let n = 2; taken.has(title.toLowerCase()); n += 1) title = pageTitle(`${lead} (${n})`, `${entry.name} (${n})`);
      claim(entry, title);
    }
  }
  uniqueTitleCache.set(index, titles);
  return titles;
}

/** A place's meta description: the facts, then as much of the invitation as fits. */
function businessDescription(entry, singular, distancePhrase) {
  const article = /^[aeiou]/i.test(singular) ? "an" : "a";
  const facts = `${entry.name} is ${article} ${singular} ${distancePhrase}${entry.address ? `, at ${entry.address}` : ""}.`;
  const tails = [
    " Find it on the free offline Epping Forest Finds map, with walking directions and what else is nearby.",
    " Find it on the free offline Epping Forest Finds map.",
    " See it on our free offline map.",
    "",
  ];
  return clampDescription(tails.map((tail) => facts + tail).find((text) => text.length <= DESCRIPTION_MAX) || facts);
}

/** A plaque's page copy: the subject, not the "Blue Plaque:" record name, leads, and the description is built from the
 * plaque's own inscription, scheme and address rather than a distance phrase every plaque would share. */
function plaquePageCopy(entry) {
  const plaque = entry.plaque;
  const subject = plaque.subject || String(entry.name).replace(/^blue plaque:\s*/i, "").trim() || entry.name;
  const kind = plaque.blue ? "blue plaque" : "plaque";
  const titleTag = pageTitle(...titleLeads(entry));
  const sentence = (text) => (/[.!?]$/.test(text) ? text : `${text}.`);
  const address = entry.address ? `, at ${entry.address}` : "";
  const scheme = plaque.scheme ? `, from the ${plaque.scheme}` : "";
  const subjectLine = (withScheme) => `${plaque.blue ? "Blue plaque" : "Plaque"} for ${subject}${withScheme ? scheme : ""}${address}.`;
  const inscription = plaque.inscription ? sentence(plaque.inscription) : `A ${kind} for ${subject}.`;
  // Search snippets cut near 160 characters: keep the inscription and address, drop the tail, then the scheme, and trim the
  // inscription (at a word boundary, with an ellipsis) only as a last resort.
  const tail = "Find it on the free offline Epping Forest Finds map.";
  const candidates = [[inscription, subjectLine(true), tail], [inscription, subjectLine(true)], [inscription, subjectLine(false)]]
    .map((parts) => parts.join(" "));
  let description = candidates.find((text) => text.length <= DESCRIPTION_MAX);
  if (!description) {
    const room = DESCRIPTION_MAX - subjectLine(false).length - 1;
    const words = inscription.split(" ");
    let kept = "";
    for (const word of words) {
      const next = kept ? `${kept} ${word}` : word;
      if (next.length > room - 1) break;
      kept = next;
    }
    kept = kept.replace(/[\s.,;:!?-]+$/, "");
    description = `${kept}… ${subjectLine(false)}`;
  }
  return { subject, kind, titleTag, description: clampDescription(description) };
}

function renderBusinessPage(entry, appHtml, rules, index) {
  const canonical = `${SITE_ORIGIN}${entryPagePath(entry)}`;
  const plaqueCopy = entry.plaque ? plaquePageCopy(entry) : null;
  const displayName = plaqueCopy ? plaqueCopy.subject : entry.name;
  const singular = plaqueCopy ? plaqueCopy.kind : (PLACE_SINGULAR_LABELS[entry.key] || "place");
  const titleTag = uniqueTitles(index).get(entry) || pageTitle(...titleLeads(entry));
  const distancePhrase =
    entry.distanceToForestBoundaryMetres != null
      ? `${formatMetres(Math.round(entry.distanceToForestBoundaryMetres))} from the forest boundary`
      : "near Epping Forest";
  const description = plaqueCopy
    ? plaqueCopy.description
    : businessDescription(entry, singular, distancePhrase);

  const group = rules.FILTER_GROUPS.find((g) => g.key === entry.groupKey);
  const subfilter = group && group.subfilters.find((s) => s.key === entry.key);
  const subfilterSlug = slugForFilterKey(entry.key);
  const groupSlug = slugForFilterKey(entry.groupKey);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": SCHEMA_TYPE[entry.key] || "LocalBusiness",
    name: plaqueCopy ? `${plaqueCopy.subject} ${plaqueCopy.kind}` : entry.name,
    ...(plaqueCopy ? { description } : {}),
    url: canonical,
    ...(entry.address ? { address: { "@type": "PostalAddress", streetAddress: entry.address } } : {}),
    ...(entry.lat != null && entry.lon != null ? { geo: { "@type": "GeoCoordinates", latitude: entry.lat, longitude: entry.lon } } : {}),
    ...(entry.phone ? { telephone: entry.phone } : {}),
    ...(entry.website ? { sameAs: entry.website } : {}),
    ...(entry.openingHours ? { openingHours: entry.openingHours } : {}),
  };

  const singularLabel = singular.charAt(0).toUpperCase() + singular.slice(1);
  const rulesSubfilter = (key) => {
    for (const g of rules.FILTER_GROUPS) {
      const found = g.subfilters.find((s) => s.key === key);
      if (found) return found;
    }
    return null;
  };
  const iconFor = (name) => rules.appIconHtml(name);
  // A place with a painting of its own has that, as it has in the app ("Painted places" in spec/spec-icons.md).
  const placeIcon = (place, name) => rules.placePaintingHtml({ id: place.id, findSlug: place.slug }, rules.iconPath(name), { meanwhile: false }) || iconFor(name);

  // The same rows the live inspector's detailsHtml() renders for a place (js/inspector.js): a
  // website shows its hostname, a phone number is a tel: link.
  const websiteLabel = (value) => {
    try {
      return new URL(value).hostname.replace(/^www\./, "");
    } catch (_) {
      return value;
    }
  };
  const detailValue = (label, value) => {
    if (label === "Website") return `<a href="${escapeHtml(value)}" target="_blank" rel="noreferrer">${escapeHtml(websiteLabel(value))}</a>`;
    if (label === "Phone") return `<a href="tel:${escapeHtml(value)}">${escapeHtml(value)}</a>`;
    return escapeHtml(value);
  };
  const detailRowsHtml = [
    ["Address", entry.address],
    ["Website", entry.website],
    ["Phone", entry.phone],
    ["Opening hours", entry.openingHours],
  ]
    .filter(([, value]) => value)
    .map(([label, value]) => {
      const icon = detailFieldIconHtml(label);
      return `<div class="row row--value-only${icon ? " row--with-icon" : ""}">${icon}<dd>${detailValue(label, value)}</dd></div>`;
    })
    .join("");

  // A folklore-sourced record's own narrative -- genuinely unique text, not computed from the
  // same name/address/category fields every other page already shows. Only ~1% of entries have
  // one, so this is additive, never a gap on the other 99%.
  const summaryHtml = entry.summary ? detailNoteHtml(entry.summary, escapeHtml) : "";
  const royalHtml = royalFactMarkup(entry, escapeHtml, iconFor);
  // A plaque's own Sources block, as the live folkloreSourceSectionsHtml draws it: one "Sources" section, then "External links".
  const plaqueLinks = (links, heading) => sourcesSectionHtml(
    (links || []).filter((link) => link && /^https?:\/\//i.test(String(link.url || ""))).map((link) => ({ url: link.url, title: link.title })),
    { heading }
  );
  const plaqueSourcesHtml = plaqueCopy
    ? plaqueLinks(entry.plaque.sources, "Sources") + plaqueLinks(entry.plaque.externalLinks, "External links")
    : "";

  // Walk times are not computed here (the reader's position is unknown without JS, and cattle move),
  // so these cards name each category without a distance. Once JS boots, the live inspector swaps
  // them for its own walk-time cards (nearbySectionsHtml, js/inspector.js) -- same .nearest-item card
  // shape and section headings. Each link carries this place's own position through the target
  // page's existing "near=<lat>,<lon>" anchor route (nearbyAnchorRouteValue, js/app.js -- same format,
  // reproduced here since this runs in Node, not the browser).
  const anchorHash = entry.lat != null && entry.lon != null
    ? `#near=${entry.lat.toFixed(6)}%2C${entry.lon.toFixed(6)}`
    : "";
  const cardHtml = (href, icon, name, copy) => `<li>${nearestTileHtml({
    tag: "a", href, classes: "nearby-link", iconHtml: icon, name, metaParts: copy ? [escapeHtml(copy)] : [], escape: escapeHtml,
  })}</li>`;

  // Names only, as the live cards read once they are walk-timed: the static page has no walk time or
  // count to add, so no footer sentence either.
  const treesSub = rulesSubfilter("trees");
  const cowsSub = rulesSubfilter("cows");
  const nearestHtml =
    `<h3 class="detail-section-heading">Nearby</h3><ul class="nearest-list related-cards">` +
    (treesSub ? cardHtml(`/nearby/trees/${anchorHash}`, iconFor(treesSub.icon), "Nearest veteran tree", "") : "") +
    (cowsSub ? cardHtml(`/nearby/cows/${anchorHash}`, iconFor(cowsSub.icon), "The grazing cattle", "") : "") +
    cardHtml(`/nearby/${anchorHash}`, iconFor("walking"), "Everything nearby", "") +
    `</ul>`;

  const relatedHtml = subfilter && group
    ? `<h3 class="detail-section-heading">Related</h3><ul class="nearest-list related-cards">` +
      cardHtml(`/nearby/${subfilterSlug}/`, iconFor(subfilter.icon), subfilter.label, "") +
      cardHtml(`/nearby/${groupSlug}/`, iconFor(group.icon), group.label, "") +
      `</ul>`
    : "";

  const nearby = nearestBusinesses(entry, index).filter((n) => n.metres <= 1000);
  const nearbyHtml = nearby.length
    ? `<h3 class="detail-section-heading">Places close by</h3><ul class="nearest-list related-cards">${nearby
        .map((n) => {
          const sub = rulesSubfilter(n.key);
          // The live "Places close by" tile: walk chip, category and direction arrow too (bearing from the Forest centre, as the other static cards).
          return `<li>${staticNearestTileHtml(rules, entryPagePath(n), sub ? placeIcon(n, sub.icon) : "", n.name, n.metres, {
            typeLabel: sub ? sub.label : "", latitude: n.lat, longitude: n.lon
          })}</li>`;
        })
        .join("")}</ul>`
    : "";

  const mapsHtml = entry.lat != null && entry.lon != null
    ? `<a class="detail-map-link detail-map-link--icon" href="https://maps.google.com/?q=${entry.lat.toFixed(6)},${entry.lon.toFixed(6)}" target="_blank" rel="noreferrer" aria-label="Open in Maps" title="Open in Maps">${MAP_PIN_ICON_SVG}</a>`
    : "";

  // The live panel shows no intro paragraph: the description sits in the page's meta tags, and the
  // visible body is the place's own details and its sections.
  const seoContent =
    // The live top row's Share button needs JS, so on first render it is inert until the live panel
    // boots. The walking-time pill needs the reader's own position, so it appears only with JS too.
    (mapsHtml ? `<div class="detail-top-row"><span class="detail-top-actions">${mapsHtml}<button class="detail-map-link detail-map-link--icon" type="button" data-action="share-location" aria-label="Share link" title="Share link">${SHARE_ICON_SVG}</button></span></div>` : "") +
    summaryHtml +
    (detailRowsHtml ? `<dl>${detailRowsHtml}</dl>` : "") +
    royalHtml +
    nearbyHtml +
    nearestHtml +
    relatedHtml +
    (plaqueCopy ? plaqueSourcesHtml : royalSourcesMarkup(entry));
  const headerIconHtml = subfilter ? placeIcon(entry, subfilter.icon) : "";

  let html = withoutShellNoscript(appHtml);
  html = replaceOnce(html, APP_TITLE, `<title>${escapeHtml(titleTag)}</title>`, "title");
  html = replaceOnce(html, APP_DESCRIPTION_META, `<meta name="description" content="${escapeHtml(description)}">`, "meta description");
  html = replaceOnce(html, APP_CANONICAL, `<link rel="canonical" href="${canonical}">`, "canonical link");
  html = replaceOnce(html, APP_OG_TITLE, `<meta property="og:title" content="${escapeHtml(titleTag)}">`, "og:title");
  html = replaceOnce(html, APP_OG_DESCRIPTION, `<meta property="og:description" content="${escapeHtml(description)}">`, "og:description");
  html = replaceOnce(html, APP_OG_URL, `<meta property="og:url" content="${canonical}">`, "og:url");
  // No separate inline origin script: landing on this page's own URL already selects this exact
  // business through the ordinary deep-link boot path (applySelectionFromHash ->
  // routeValueFromLocation's /find/<slug>/ and /plaques/<slug>/ cases, js/router.js) -- a second, build-time-only
  // "anchor near here" mechanism would only ever get immediately overwritten by that selection
  // (showRoutedSelection clears state.nearbyAnchor), so it was dead weight.
  html = replaceOnce(
    html,
    "</head>",
    `  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>\n</head>`,
    "</head>"
  );
  // The live place view hides the tools bar (its rule above the title, showLandmarkDetails); the
  // static panel has to hide it too, or that rule vanishes the moment the live view takes over.
  html = replaceOnce(html, APP_INSPECTOR_TOOLS, '<div class="inspector-tools tools-empty" hidden>', "inspector tools bar");
  // The header the live page sets through setInspectorSelectionChrome() and detail views: the
  // business's own name, its category, and its category icon -- not the app's generic title.
  html = replaceOnce(html, APP_INSPECTOR_TITLE, `<h1 id="inspectorTitle">${escapeHtml(displayName)}</h1>`, "inspector title");
  html = replaceOnce(html, APP_INSPECTOR_TYPE, `<p id="inspectorType" class="type">${escapeHtml(singularLabel)}</p>`, "inspector type");
  if (headerIconHtml) {
    html = replaceOnce(html, APP_INSPECTOR_EMOJI, `<span id="inspectorTitleEmoji" class="inspector-title-emoji" aria-hidden="true">${headerIconHtml}</span>`, "inspector title emoji");
  }
  html = replaceOnce(html, APP_EMPTY_STATE, seoContent, "initial inspector empty-state paragraph");
  // Unlike every other /find/<slug>/ page, /find/events/ itself is excluded from
  // isLandingPageArrival() (js/app.js -- "events" is the one /find/ path that isn't a business
  // of its own), so it never shows the app consent card live and must keep app.html's own
  // hidden default, not get this treatment.
  // A place is not one of the nav tabs: the live place view clears the current tab (setNavScreenActive(null),
  // js/app.js), so the static page must not declare Nearby current either, or boot would flip it.
  html = replaceOnce(
    html,
    '<a id="nearbyToggle" href="/nearby" class="close nearby-toggle screen-active" aria-current="page">',
    '<a id="nearbyToggle" href="/nearby" class="close nearby-toggle">',
    "nearby tab current state"
  );
  html = customizeConsentBannerText(html, `Enable location to get walking directions and see how far you are from ${escapeHtml(displayName)}`);
  return html;
}

function renderEventsIndexPage(appHtml, events) {
  const canonical = `${SITE_ORIGIN}/find/events/`;
  const titleTag = pageTitle("Events near Epping Forest");
  const description = clampDescription(`${events.length} upcoming and recent events in and around Epping Forest, from guided walks to litter picks and local fairs.`);
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Events near Epping Forest",
    description,
    url: canonical,
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: `${SITE_ORIGIN}/` },
  };
  const itemsHtml = events.length
    ? `<ul>${events
        .map((e) => {
          const when = e.date || (e.recurring ? "Recurring" : "Date to be confirmed");
          const place = e.place ? ` — ${escapeHtml(e.place)}` : "";
          const link = e.sourceUrl ? ` <a href="${escapeHtml(e.sourceUrl)}" rel="noopener">More info</a>` : "";
          return `<li><strong>${escapeHtml(e.title)}</strong> (${escapeHtml(when)})${place}: ${escapeHtml(e.body || "")}${link}</li>`;
        })
        .join("")}</ul>`
    : `<p>No events are currently listed.</p>`;
  const seoContent = `<p>${escapeHtml(description)}</p>${itemsHtml}`;

  let html = withoutShellNoscript(appHtml);
  html = replaceOnce(html, APP_TITLE, `<title>${escapeHtml(titleTag)}</title>`, "title");
  html = replaceOnce(html, APP_DESCRIPTION_META, `<meta name="description" content="${escapeHtml(description)}">`, "meta description");
  html = replaceOnce(html, APP_CANONICAL, `<link rel="canonical" href="${canonical}">`, "canonical link");
  html = replaceOnce(html, APP_OG_TITLE, `<meta property="og:title" content="${escapeHtml(titleTag)}">`, "og:title");
  html = replaceOnce(html, APP_OG_DESCRIPTION, `<meta property="og:description" content="${escapeHtml(description)}">`, "og:description");
  html = replaceOnce(html, APP_OG_URL, `<meta property="og:url" content="${canonical}">`, "og:url");
  html = replaceOnce(html, "</head>", `  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>\n</head>`, "</head>");
  html = replaceOnce(html, APP_INSPECTOR_TITLE, `<h1 id="inspectorTitle">Epping Forest Finds</h1>`, "inspector title");
  html = replaceOnce(html, APP_EMPTY_STATE, seoContent, "initial inspector empty-state paragraph");
  return html;
}

function loadEvents(root) {
  const events = [];
  const forestEventsPath = path.join(root, "data", "forest-events.json");
  if (fs.existsSync(forestEventsPath)) {
    const data = JSON.parse(fs.readFileSync(forestEventsPath, "utf8"));
    for (const e of data.entries || []) events.push({ title: e.title, date: e.date, place: e.place, body: e.body, recurring: e.recurring, sourceUrl: e.sources && e.sources[0] && e.sources[0].url });
  }
  const sampleEventsPath = path.join(root, "data", "events.json");
  if (fs.existsSync(sampleEventsPath)) {
    const data = JSON.parse(fs.readFileSync(sampleEventsPath, "utf8"));
    for (const e of data.events || []) events.push({ title: e.name, date: e.startsAt && e.startsAt.slice(0, 10), place: null, body: e.description, sourceUrl: e.sourceUrl });
  }
  return events.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

function generate(siteRoot = path.join(__dirname, ".."), index = loadBusinessIndex(), plaqueIndex = loadPlaqueIndex()) {
  const rules = loadAppRules();
  const appHtml = readAppHtml(siteRoot);
  const businessDir = path.join(siteRoot, BUSINESS_DIR_NAME);
  fs.mkdirSync(businessDir, { recursive: true });

  const pageIndex = [...index, ...plaqueIndex];
  const pages = [];
  for (const entry of index) {
    if (RESERVED_SLUGS.has(entry.slug)) {
      throw new Error(`[generate-business-pages] slug "${entry.slug}" collides with a reserved /find/ page`);
    }
    const pageDir = path.join(businessDir, entry.slug);
    fs.mkdirSync(pageDir, { recursive: true });
    fs.writeFileSync(path.join(pageDir, "index.html"), renderBusinessPage(entry, appHtml, rules, pageIndex), "utf8");
    pages.push(entry.slug);
  }

  // Plaques have their own /plaques/<slug>/ pages: same template, never under /find/.
  const plaqueDir = path.join(siteRoot, PLAQUE_DIR_NAME);
  fs.mkdirSync(plaqueDir, { recursive: true });
  for (const entry of plaqueIndex) {
    const pageDir = path.join(plaqueDir, entry.slug);
    fs.mkdirSync(pageDir, { recursive: true });
    fs.writeFileSync(path.join(pageDir, "index.html"), renderBusinessPage(entry, appHtml, rules, pageIndex), "utf8");
  }

  const events = loadEvents(siteRoot);
  const eventsDir = path.join(businessDir, "events");
  fs.mkdirSync(eventsDir, { recursive: true });
  fs.writeFileSync(path.join(eventsDir, "index.html"), renderEventsIndexPage(appHtml, events), "utf8");
  pages.push("events");

  return pages;
}

function listBusinessSlugs(siteRoot) {
  const businessDir = path.join(siteRoot, BUSINESS_DIR_NAME);
  if (!fs.existsSync(businessDir)) return [];
  return fs
    .readdirSync(businessDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter((entry) => fs.existsSync(path.join(businessDir, entry.name, "index.html")))
    .map((entry) => entry.name)
    .sort();
}

/** The slugs of every generated /plaques/<slug>/ page under siteRoot. */
function listPlaqueSlugs(siteRoot) {
  const plaqueDir = path.join(siteRoot, PLAQUE_DIR_NAME);
  if (!fs.existsSync(plaqueDir)) return [];
  return fs
    .readdirSync(plaqueDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(plaqueDir, entry.name, "index.html")))
    .map((entry) => entry.name)
    .sort();
}

module.exports = {
  plaquePageCopy,
  loadBusinessIndex,
  loadPlaqueIndex,
  loadPageIndex,
  entryPagePath,
  listPlaqueSlugs,
  PLAQUE_DIR_NAME,
  listBusinessesForFilterKey,
  nearestBusinesses,
  haversineMetres,
  renderBusinessPage,
  renderEventsIndexPage,
  loadEvents,
  generate,
  listBusinessSlugs,
  BUSINESS_DIR_NAME,
  RESERVED_SLUGS,
};

if (require.main === module) {
  const pages = generate();
  console.log(`[generate-business-pages] wrote ${pages.length} page(s) under find/ and plaques/.`);
}
