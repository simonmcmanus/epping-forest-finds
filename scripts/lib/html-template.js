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

// Search results cut descriptions at about 160 characters; the title rule lives in js/shared.js, which the app runs too
// (spec-marketing.md, section 6).
const { pageTitle, TITLE_MAX } = require("../../js/shared.js");
const DESCRIPTION_MAX = 160;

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

module.exports = { TITLE_MAX, DESCRIPTION_MAX, pageTitle, clampDescription, withoutShellNoscript, escapeHtml, replaceOnce };
