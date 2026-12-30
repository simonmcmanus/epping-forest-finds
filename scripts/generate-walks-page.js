#!/usr/bin/env node
"use strict";

/**
 * Generates walks-index.html, served at /walks (netlify.toml, server.js): the app page with the walk list written into it, so a beta
 * member still has the list when the walk data is slow or fails. The list is hidden until js/walks-static.js finds the beta on this
 * device. Walks are a beta feature, so the page is behind the alpha gate, noindex and in no sitemap. It sits at the root, not under
 * walks/, so it never claims a walk's own URL (/walks/<id>). The cards are the app's own (walkCardMarkup, js/walks.js), as links.
 *
 * Run after generate-find-pages.js, from the same app.html: node scripts/generate-walks-page.js (part of `npm run build`).
 */

const fs = require("node:fs");
const path = require("node:path");

const { loadAppRules } = require("./report/map-inventory.js");
const { escapeHtml, replaceOnce, pageTitle } = require("./lib/html-template.js");
const { readReleaseVersion, stampAssetUrls } = require("./release-version");
const { forestHeadingHtml } = require("./generate-find-pages.js");
const { sectionTabsMarkup } = require("../js/section-tabs.js");
const walkRules = require("../js/walks.js");
const { checkpointsFor } = require("../js/walk-checkpoints.js");

const WALKS_PAGE_FILE_NAME = "walks-index.html";

// Search results and link previews name the walks, not Nearby. The <title> is the one the running app gives /walks, where the
// walks filter is the one selected (updateDocumentTitle, js/app.js), so the tab title does not change as it starts.
const WALKS_PAGE_TITLE = pageTitle("Walks near Epping Forest");
const WALKS_PAGE_DESCRIPTION = "Walks in Epping Forest, town by town, each with its route, length and stops.";
const WALKS_PAGE_META = {
  "name=\"description\"": WALKS_PAGE_DESCRIPTION,
  "property=\"og:title\"": "Walks in Epping Forest — Epping Forest Finds",
  "property=\"og:description\"": WALKS_PAGE_DESCRIPTION,
  "property=\"og:url\"": "https://www.eppingforestfinds.uk/walks",
};

function readJson(siteRoot, file) {
  return JSON.parse(fs.readFileSync(path.join(siteRoot, "data", file), "utf8"));
}

/** The walks the app lists: both files, the ones it can draw, without the start markers. */
function listedWalks(siteRoot) {
  walkRules.setLoadedWalks({ walks: [...readJson(siteRoot, "walks.json").walks, ...readJson(siteRoot, "walks-trails.json").walks] });
  return walkRules.loadedWalks() || [];
}

// The world the app's cards are drawn in (projectLonLat, js/app.js), so the preview does not turn over when the app redraws it.
function mapWorldPoint([lon, lat]) {
  return [lon, -Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180 / Math.PI];
}

function walkCardLink(walk, all, checkpoints, rules) {
  const journey = walkRules.walkJourneyOf(walk, checkpointsFor(walk.id, checkpoints));
  const summary = walkRules.walkSummaryText(walk, rules.distanceMetres, rules.walkingDistanceToMetres(1), journey ? journey.length : walk.stops.length);
  const card = walkRules.walkCardMarkup(walk, null, summary, escapeHtml, {
    iconHtml: rules.appIconHtml(walk.icon, "app-icon walk-card-app-icon"),
    colour: walkRules.walkColourFor(walk, all),
    project: mapWorldPoint,
    reserveChips: walkRules.walkCheckpointCoinTotal(walkRules.walkCoinCheckpoints(walk, checkpointsFor(walk.id, checkpoints))) > 0,
  });
  // A link, not a button: it opens the walk before the app has started.
  return replaceOnce(
    replaceOnce(card, '<button class="walk-card" type="button"', `<a class="walk-card" href="/walks/${encodeURIComponent(walk.id)}"`, "walk card button"),
    "</button></li>", "</a></li>", "walk card button end");
}

function renderWalksPage(appHtml, { walks, towns, checkpoints, rules }) {
  const list = walks.filter((walk) => !walkRules.isStartOnlyWalk(walk));
  const cards = (inGroup) => `<ul class="walk-list">${inGroup.map((walk) => walkCardLink(walk, walks, checkpoints, rules)).join("")}</ul>`;
  const tabs = sectionTabsMarkup({ current: "walks", hrefs: { places: "/places/", nearby: "/nearby", walks: "/walks" }, label: "Epping Forest sections", scope: "forest", walks: true, escape: escapeHtml });
  const section = walkRules.walksSectionMarkup("Walks in Epping Forest", walkRules.walksTownGroupsMarkup(list, towns, escapeHtml, cards) || cards(list), escapeHtml);
  const content = `<div data-server-rendered-walks hidden>${tabs}${section}</div><script src="js/walks-static.js"></script>`;

  let html = forestHeadingHtml(appHtml, rules, "Walks");
  html = replaceOnce(html, '<link rel="canonical" href="https://www.eppingforestfinds.uk/nearby">', '<link rel="canonical" href="https://www.eppingforestfinds.uk/walks">\n  <meta name="robots" content="noindex">', "canonical link");
  const title = appHtml.match(/<title>[^<]*<\/title>/);
  if (!title) throw new Error("[generate-walks-page] app.html has no <title>");
  html = replaceOnce(html, title[0], `<title>${escapeHtml(WALKS_PAGE_TITLE)}</title>`, "title");
  for (const [attribute, value] of Object.entries(WALKS_PAGE_META)) {
    const tag = appHtml.match(new RegExp(`<meta ${attribute} content="[^"]*">`));
    if (!tag) throw new Error(`[generate-walks-page] app.html has no <meta ${attribute}>`);
    html = replaceOnce(html, tag[0], `<meta ${attribute} content="${escapeHtml(value)}">`, `${attribute} meta`);
  }
  // After the shell's own placeholder, which the app removes when this list is shown.
  html = replaceOnce(html, '<div id="inspectorBody" class="inspector-body">', `<div id="inspectorBody" class="inspector-body">${content}`, "inspector body");
  return html;
}

function generate(siteRoot = path.join(__dirname, "..")) {
  const appHtml = fs.readFileSync(path.join(siteRoot, "app.html"), "utf8");
  const walks = listedWalks(siteRoot);
  const html = renderWalksPage(appHtml, { walks, towns: readJson(siteRoot, "towns.json").towns, checkpoints: readJson(siteRoot, "walk-checkpoints.json"), rules: loadAppRules() });
  fs.writeFileSync(path.join(siteRoot, WALKS_PAGE_FILE_NAME), stampAssetUrls(html, readReleaseVersion(siteRoot)), "utf8");
  // The start markers are loaded but not listed.
  return walks.filter((walk) => !walkRules.isStartOnlyWalk(walk)).length;
}

module.exports = { generate, renderWalksPage, WALKS_PAGE_FILE_NAME };

if (require.main === module) {
  console.log(`[generate-walks-page] wrote ${WALKS_PAGE_FILE_NAME} with ${generate()} walks.`);
}
