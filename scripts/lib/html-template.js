"use strict";
// Shared by any generator that templates a page off another HTML file
// (generate-find-pages.js, generate-business-pages.js) -- kept in one place
// so both stay byte-for-byte consistent in how they escape and substitute.

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Replaces the one occurrence of `needle` in `html`, throwing if it's not there exactly once. */
function replaceOnce(html, needle, replacement, label) {
  const count = html.split(needle).length - 1;
  if (count !== 1) {
    throw new Error(
      `[html-template] expected exactly one "${label}" in the template, found ${count} -- ` +
        "the source file changed in a way the generator's template no longer matches."
    );
  }
  return html.replace(needle, replacement);
}

// Search results cut titles at about 60 characters and descriptions at about 160 (spec-marketing.md, section 6).
const TITLE_MAX = 60;
const DESCRIPTION_MAX = 160;
const TITLE_SUFFIX = " | Epping Forest Finds";

/** The <title> for the first lead (most informative first) that fits, with the brand when there is room. A name too
 * long for any of them is kept whole: the last lead. */
function pageTitle(...leads) {
  for (const lead of leads) {
    if (`${lead}${TITLE_SUFFIX}`.length <= TITLE_MAX) return `${lead}${TITLE_SUFFIX}`;
    if (lead.length <= TITLE_MAX) return lead;
  }
  return leads[leads.length - 1];
}

/** `text`, or its opening words and an ellipsis: a meta description is never cut mid-word. */
function clampDescription(text) {
  if (text.length <= DESCRIPTION_MAX) return text;
  const cut = text.slice(0, DESCRIPTION_MAX);
  return `${cut.slice(0, cut.lastIndexOf(" ")).replace(/[\s.,;:!?–—-]+$/, "")}…`;
}

/** app.html's "needs JavaScript" notice belongs to the bare app shell only: a generated page reads fine without it. */
function withoutShellNoscript(html) {
  return html.replace(/[ \t]*<noscript>[\s\S]*?<\/noscript>\n?/, "");
}

// app.html's own default copy inside #consentBanner's .consent-banner-copy -- generic, since the
// shared app shell has no page of its own to be specific about.
const APP_CONSENT_BANNER_TEXT =
  '<p id="consentBannerText">Shows nearby finds and their distance from you, and helps us understand how people use this site — enabling covers both. <a href="/terms.html" target="_blank" rel="noopener">Privacy Policy</a></p>';

// Swaps that generic copy for a page-specific lead phrase (e.g. "Enable location to get walking
// directions and see what's near pubs and bars") on a generated /nearby/<slug>/ or /find/<slug>/
// page. Generated landing pages use this replacement for their server-rendered location copy;
// the live first-run app card keeps its combined location and analytics action in js/app.js.
// Reported directly: the body's own separate "Enable location to..." sentence not only
// repeated what this banner already asks, but read as generic boilerplate once the real content sat
// right below it -- merging the two into the one ask on screen removes the repeat.
function customizeConsentBannerText(html, leadPhrase) {
  return replaceOnce(
    html,
    APP_CONSENT_BANNER_TEXT,
    `<p id="consentBannerText">${leadPhrase}. <a href="/terms.html" target="_blank" rel="noopener">Privacy Policy</a></p>`,
    "consent banner default copy"
  );
}

module.exports = { TITLE_MAX, DESCRIPTION_MAX, pageTitle, clampDescription, withoutShellNoscript, escapeHtml, replaceOnce, customizeConsentBannerText };
