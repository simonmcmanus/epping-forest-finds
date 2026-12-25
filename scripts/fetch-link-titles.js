#!/usr/bin/env node
// Fills `link_titles` (URL -> page title) in data/epping_forest_folklore_locations.json so the
// place panel can show each source and external link as the linked page's title (js/normalize.js,
// js/inspector.js folkloreNote). Run at data time, never in the app.
//
//   node scripts/fetch-link-titles.js               fetch titles for URLs not yet titled
//   node scripts/fetch-link-titles.js --refresh     re-fetch every URL
//   node scripts/fetch-link-titles.js --import f.json   merge a URL -> title map
//   node scripts/fetch-link-titles.js --no-fetch    Wikipedia + imported titles only, no network
const fs = require("node:fs");
const path = require("node:path");

const DATA_FILE = path.join(__dirname, "..", "data", "epping_forest_folklore_locations.json");
const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const TIMEOUT_MS = 15000;
const CONCURRENCY = 4;
const BAD_TITLE = /^(just a moment|one moment|checking your browser|please wait|verify you are (a )?human|verifying (device|your browser)|robot check|(vercel )?security checkpoint|access denied|attention required|403|404|page not found|not found|error)/i;
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", pound: "£", copy: "©", eacute: "é", egrave: "è", uuml: "ü", ouml: "ö", auml: "ä", middot: "·", bull: "•" };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body) => {
    if (body[0] === "#") {
      const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      try { return String.fromCodePoint(code); } catch (_) { return match; }
    }
    const named = ENTITIES[body.toLowerCase()];
    return named === undefined ? match : named;
  });
}

const SMALL_WORDS = new Set(["a", "an", "and", "at", "by", "for", "in", "of", "on", "or", "the", "to"]);

// For all-caps titles: 4+ letter words become Title case, short words stay upper case (BBC, UK,
// WW2) unless they are common small words, and the first word is always capitalised.
function titleCase(text) {
  let first = true;
  return text.replace(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu, (word, offset) => {
    // The first word, and the first word of a subtitle after a colon or dash, is capitalised.
    const isStart = first || /(?::|[–—]|\s-)\s*$/.test(text.slice(0, offset));
    first = false;
    const letters = (word.match(/\p{L}/gu) || []).length;
    const lower = word.toLowerCase();
    const cap = lower[0].toUpperCase() + lower.slice(1);
    if (letters >= 4 && !/\d/.test(word)) return cap;
    if (SMALL_WORDS.has(lower)) return isStart ? cap : lower;
    return word;
  });
}

// Returns a tidy title, or null when the text is empty or looks like a bot/error page.
function cleanTitle(raw) {
  if (typeof raw !== "string") return null;
  let title = decodeEntities(raw).replace(/\s+/g, " ").trim();
  if (!title || BAD_TITLE.test(title)) return null;
  const letters = title.match(/\p{L}/gu) || [];
  if (letters.length >= 3 && !/\p{Ll}/u.test(title)) title = titleCase(title);
  return title;
}

function extractTitle(html) {
  if (typeof html !== "string") return null;
  const tag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const fromTag = tag && cleanTitle(tag[1]);
  if (fromTag) return fromTag;
  for (const meta of html.match(/<meta\b[^>]*>/gi) || []) {
    if (!/\bproperty\s*=\s*["']og:title["']/i.test(meta)) continue;
    const content = meta.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const title = content && cleanTitle(content[1] !== undefined ? content[1] : content[2]);
    if (title) return title;
  }
  return null;
}

function wikipediaTitle(url) {
  let parsed;
  try { parsed = new URL(url); } catch (_) { return null; }
  if (parsed.hostname !== "en.wikipedia.org" || !parsed.pathname.startsWith("/wiki/")) return null;
  let article;
  try { article = decodeURIComponent(parsed.pathname.slice("/wiki/".length)); } catch (_) { return null; }
  article = article.replace(/_/g, " ").trim();
  return article ? `${article} - Wikipedia` : null;
}

function collectUrls(data) {
  const urls = new Set();
  const add = (value) => { if (typeof value === "string" && value.trim()) urls.add(value.trim()); };
  for (const location of Array.isArray(data && data.locations) ? data.locations : []) {
    for (const key of ["source_links", "sources"]) {
      if (Array.isArray(location[key])) location[key].forEach(add);
    }
    if (Array.isArray(location.external_links)) {
      for (const link of location.external_links) add(link && link.url);
    }
  }
  return urls;
}

async function fetchTitle(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: "follow", headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml" } });
    if (!response.ok || !/html/i.test(response.headers.get("content-type") || "")) return null;
    return extractTitle((await response.text()).slice(0, 500000));
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function mapLimit(items, limit, worker) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await worker(items[next++]);
  }));
}

async function main(argv) {
  const refresh = argv.includes("--refresh");
  const noFetch = argv.includes("--no-fetch");
  const importAt = argv.indexOf("--import");
  let importMap = null;
  if (importAt !== -1) {
    const file = argv[importAt + 1];
    if (!file || file.startsWith("--") || !fs.existsSync(file)) {
      console.error("usage: node scripts/fetch-link-titles.js --import <titles.json>  (a JSON file mapping URL to title)");
      process.exit(1);
    }
    importMap = JSON.parse(fs.readFileSync(file, "utf8"));
  }
  const raw = fs.readFileSync(DATA_FILE, "utf8");
  const data = JSON.parse(raw);
  const urls = collectUrls(data);
  const existing = data.link_titles && typeof data.link_titles === "object" ? data.link_titles : {};
  const titles = {};
  for (const url of urls) {
    const kept = refresh ? null : cleanTitle(existing[url]);
    const title = wikipediaTitle(url) || kept;
    if (title) titles[url] = title;
  }
  if (importMap) {
    for (const [url, value] of Object.entries(importMap)) {
      const title = cleanTitle(value);
      if (urls.has(url) && title && !wikipediaTitle(url)) titles[url] = title;
    }
  }
  if (!noFetch) {
    const todo = [...urls].filter((url) => !titles[url]);
    await mapLimit(todo, CONCURRENCY, async (url) => {
      const title = await fetchTitle(url);
      if (title) titles[url] = title;
    });
  }
  data.link_titles = Object.fromEntries(Object.keys(titles).sort().map((url) => [url, titles[url]]));
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2) + "\n");
  console.log(`link titles: ${Object.keys(data.link_titles).length} titled, ${urls.size - Object.keys(data.link_titles).length} missing (of ${urls.size} URLs)`);
}

module.exports = { cleanTitle, extractTitle, wikipediaTitle, collectUrls };

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => { console.error(error); process.exit(1); });
}
