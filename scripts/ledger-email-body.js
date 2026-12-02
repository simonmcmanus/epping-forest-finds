/**
 * Builds the HTML body of the Ledger email from a published edition page (reports/epping-forest-ledger-DATE.html).
 *
 * The edition page itself cannot be emailed (a <style> block, inline SVG, data: icons, 100KB+), so this reads
 * its content (headlines, cards, stats, sources) and re-lays it out as concise email-safe HTML: one 600px column
 * of tables, every style inline, absolute https links, a hosted PNG for the map. No dependencies.
 *
 * One fixed concise format, always: each card is its headline plus a lead of at most LEAD_SENTENCES whole
 * sentences (about LEAD_MAX_CHARS characters; the first sentence is always kept), linked to its section on the
 * edition page. The result must stay under EMAIL_SIZE_CAP bytes (Gmail clips near 102KB); if an edition has so
 * many cards that it would not, the leads are dropped and only headlines and links are sent.
 * See spec/spec-weekly-report.md "Ledger email".
 */

"use strict";

const EMAIL_SIZE_CAP = 90000;
const LEAD_SENTENCES = 2;
const LEAD_MAX_CHARS = 300;

// A full stop after one of these is not the end of a sentence.
const ABBREVIATION = /(?:^|\s)(?:St|Rd|Dr|Mt|Ave|Mr|Mrs|No)\.$/;

const UNSUBSCRIBE = "\u0000UNSUBSCRIBE\u0000";

const COLOURS = { warning: "#fab219", critical: "#d03b3b", event: "#4a3aa7", good: "#2e6b44", grazing: "#9c6b34" };
const INK = "#181c11";
const SOFT = "#52514e";
const PAPER = "#f4f4ec";
const CARD = "#ffffff";
const FOREST = "#1d4a2f";
const FONT = "font-family:Arial,Helvetica,sans-serif;";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** An absolute https link, or "" (relative site links are made absolute; any other scheme is dropped). */
function safeHref(href, base) {
  const h = String(href).trim();
  if (/^https:\/\//i.test(h)) return h;
  return h.startsWith("/") && !h.startsWith("//") ? base + h : "";
}

/** Control characters (NUL included) never belong in edition text; stripping them keeps the unsubscribe placeholder unforgeable. */
const stripControl = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");

/**
 * Brevo renders {{ ... }} and {% ... %} in the HTML, so none of the edition's text may carry them. Removes a
 * whole template block, and any stray delimiter pair (`{{`, `{%`, `%}`, `}}`) even when tags sit between its two characters, repeating
 * until none is left. Single braces and a lone "%" are ordinary text and stay.
 */
function neutralise(html) {
  let s = String(html);
  for (let prev = null; prev !== s;) {
    prev = s;
    s = s
      .replace(/\{(?:<[^>]*>)*\{[\s\S]*?\}(?:<[^>]*>)*\}/g, "")
      .replace(/\{(?:<[^>]*>)*%[\s\S]*?%(?:<[^>]*>)*\}/g, "")
      .replace(/\{((?:<[^>]*>)*)[{%]/g, "$1").replace(/[}%]((?:<[^>]*>)*)\}/g, "$1");
  }
  return s;
}

/** Inner HTML reduced to text plus <a href> and <strong>, with links made absolute. */
function cleanInline(html, base) {
  return neutralise(String(html)
    .replace(/<(?!\/?(?:a|strong)\b)[^>]*>/gi, "")
    .replace(/<a\b[^>]*?href="([^"]*)"[^>]*>/gi, (m, href) => {
      const abs = safeHref(href, base);
      return abs ? `<a href="${abs}" style="color:${FOREST};">` : "<a>";
    })
    .replace(/<strong\b[^>]*>/gi, "<strong>")
    .replace(/\s+/g, " ")
    .trim());
}
const plain = (html) =>
  neutralise(String(html)
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ").trim());
const first = (re, html) => { const m = re.exec(html); return m ? m[1] : ""; };

function parseCards(inner) {
  const out = [];
  const re = /<h3 class="event-subgroup-title">([\s\S]*?)<\/h3>|<div class="card ([^"]*)">([\s\S]*?)(?=<div class="card |<h3 class="event-subgroup-title"|$)/g;
  let m;
  while ((m = re.exec(inner))) {
    if (m[1] !== undefined) { out.push({ group: plain(m[1]) }); continue; }
    const body = m[3];
    const paragraphs = [];
    let src = "";
    const pre = /<p(?: class="([\w-]+)")?>([\s\S]*?)<\/p>/g;
    let p;
    let addr = "";
    while ((p = pre.exec(body))) {
      if (p[1] === "addr") addr = p[2];
      else if (p[1] === "src") src = p[2];
      else if (!p[1]) paragraphs.push(p[2]);
    }
    out.push({
      kind: (m[2].split(/\s+/).find((c) => c !== "empty") || "event"),
      empty: /\bempty\b/.test(m[2]),
      title: first(/<h3>([\s\S]*?)<\/h3>/, body),
      number: first(/<span class="pin-chip [^"]*">(\d+)<\/span>/, body),
      status: first(/<span class="status-label [^"]*">([\s\S]*?)<\/span>/, body),
      addr, paragraphs, src,
    });
  }
  return out;
}

/** Reads the edition page into plain pieces. Returns null if it has none of the expected sections. */
function parseEdition(rawHtml) {
  const html = neutralise(stripControl(rawHtml));
  const sections = [];
  const re = /<section id="(businesses|road|event|grazing)"[^>]*>([\s\S]*?)<\/section>/g;
  let m;
  while ((m = re.exec(html))) {
    sections.push({
      id: m[1],
      title: plain(first(/<h2 class="section-title">([\s\S]*?)<\/h2>/, m[2])),
      sub: first(/<p class="section-sub">([\s\S]*?)<\/p>/, m[2]),
      cards: parseCards(m[2]),
    });
  }
  if (!sections.length) return null;
  const mapSection = first(/<section id="map">([\s\S]*?)<\/section>/, html);
  const stats = [];
  const sre = /<div class="stat"><div class="n[^"]*">([\s\S]*?)<\/div><div class="lbl">([\s\S]*?)<\/div><\/div>/g;
  while ((m = sre.exec(html))) stats.push({ n: plain(m[1]), label: plain(m[2]) });
  const minis = [];
  const mre = /<span class="badge ([\w-]+)"[^>]*>(\d+)<\/span><div class="txt"><strong>([\s\S]*?)<\/strong><span>([\s\S]*?)<\/span>/g;
  while ((m = mre.exec(mapSection))) minis.push({ kind: m[1], n: m[2], title: m[3], place: m[4] });
  const app = first(/<section id="app"[^>]*>([\s\S]*?)<\/section>/, html);
  const appParas = [];
  const pre = /<p(?: class="[\w-]+")?>([\s\S]*?)<\/p>/g;
  while ((m = pre.exec(app))) appParas.push(m[1]);
  const sources = [];
  const srcBlock = first(/<footer class="sources">([\s\S]*?)<\/footer>/, html);
  const lre = /<a href="([^"]+)">([\s\S]*?)<\/a>/g;
  while ((m = lre.exec(srcBlock))) sources.push({ href: m[1], text: m[2] });
  const aiNote = first(/<aside class="ai-note">([\s\S]*?)<\/aside>/, html);
  const aiRe = /<p>([\s\S]*?)<\/p>/g;
  const ai = [];
  while ((m = aiRe.exec(aiNote))) ai.push(m[1]);
  return {
    heading: plain(first(/<h1 class="title">([\s\S]*?)<\/h1>/, html)),
    banner: first(/<p class="banner">([\s\S]*?)<\/p>/, html),
    stats, sections, mapSection: mapSection ? { title: plain(first(/<h2 class="section-title">([\s\S]*?)<\/h2>/, mapSection)), sub: first(/<p class="section-sub">([\s\S]*?)<\/p>/, mapSection), minis } : null,
    app: { title: plain(first(/<h2 class="section-title">([\s\S]*?)<\/h2>/, app)), paras: appParas, cta: first(/<a class="app-link" href="([^"]+)">([\s\S]*?)<\/a>/, app) },
    aboutNote: first(/<div class="about-note">([\s\S]*?)<\/div>/, html),
    sources, ai,
  };
}

/** The first LEAD_SENTENCES whole sentences, within LEAD_MAX_CHARS where possible (the first is always kept). */
function lead(text) {
  const t = plain(text);
  const parts = t.split(/(?<=[.!?])\s+/);
  const sentences = [];
  for (const part of parts) {
    const prev = sentences[sentences.length - 1];
    if (prev !== undefined && ABBREVIATION.test(prev)) sentences[sentences.length - 1] = `${prev} ${part}`;
    else sentences.push(part);
  }
  let out = "";
  for (const s of sentences.slice(0, LEAD_SENTENCES)) {
    const next = out ? `${out} ${s}` : s;
    if (out && next.length > LEAD_MAX_CHARS) break;
    out = next;
  }
  return out.trim();
}

function section(title, inner, link) {
  return `<tr><td bgcolor="${PAPER}" style="background:${PAPER};padding:20px 16px 4px 16px;${FONT}">` +
    `<h2 style="margin:0 0 6px 0;font-size:20px;line-height:1.25;color:${INK};${FONT}">${link ? `<a href="${link}" style="color:${INK};text-decoration:none;">${esc(title)}</a>` : esc(title)}</h2>${inner}</td></tr>`;
}

function renderCard(card, opts) {
  if (card.group) return `<h3 style="margin:16px 0 4px 0;font-size:15px;color:${SOFT};${FONT}">${esc(card.group)}</h3>`;
  const colour = COLOURS[card.kind] || COLOURS.event;
  const chip = card.number
    ? `<span style="display:inline-block;min-width:20px;padding:1px 6px;margin-right:6px;border-radius:10px;background:${colour};color:${card.kind === "warning" ? "#4a3200" : "#ffffff"};font-size:13px;font-weight:bold;text-align:center;">${esc(card.number)}</span>`
    : "";
  const status = card.status ? ` <span style="font-size:13px;color:${SOFT};">(${esc(plain(card.status))})</span>` : "";
  const text = opts.headlinesOnly ? "" : lead(card.paragraphs.map(plain).join(" "));
  const body = text ? `<p style="margin:6px 0 0 0;font-size:15px;line-height:1.5;color:${INK};${FONT}">${esc(text)}</p>` : "";
  const link = `${opts.pageUrl}#${opts.sectionId}`;
  const more = card.empty ? "" : `<p style="margin:6px 0 0 0;font-size:14px;${FONT}"><a href="${link}" style="color:${FOREST};">Read more</a></p>`;
  const src = "";
  const addr = card.addr ? `<p style="margin:2px 0 0 0;font-size:13px;color:${SOFT};${FONT}">${cleanInline(card.addr, opts.base)}</p>` : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0;"><tr>` +
    `<td width="5" bgcolor="${colour}" style="background:${colour};font-size:0;line-height:0;">&nbsp;</td>` +
    `<td bgcolor="${CARD}" style="background:${CARD};padding:10px 12px;${FONT}">` +
    `<h3 style="margin:0;font-size:17px;line-height:1.3;color:${INK};${FONT}">${chip}${card.empty ? esc(plain(card.title)) : `<a href="${opts.pageUrl}#${opts.sectionId}" style="color:${INK};text-decoration:none;">${esc(plain(card.title))}</a>`}${status}</h3>${addr}${body}${more}` +
    `</td></tr></table>`;
}

/** The first `n` cards, keeping the subgroup headings that sit among them. */
function keepFirst(cards, n) {
  let taken = 0;
  const kept = cards.filter((c) => c.group || taken++ < n);
  // A heading with no card after it (before the next heading or the end) is dropped.
  return kept.filter((c, i) => !c.group || (kept[i + 1] && !kept[i + 1].group));
}

function render(parsed, ctx, opts) {
  const { pageUrl, label, base, mapUrl } = ctx;
  const readOnline = `<a href="${pageUrl}" style="color:${FOREST};font-weight:bold;">Read online</a>`;
  const button = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0;"><tr><td bgcolor="${FOREST}" style="background:${FOREST};border-radius:6px;padding:12px 20px;${FONT}"><a href="${pageUrl}" style="color:#ffffff;font-size:17px;font-weight:bold;text-decoration:none;${FONT}">Read the full Ledger</a></td></tr></table>`;
  const rows = [];
  rows.push(`<tr><td bgcolor="${FOREST}" style="background:${FOREST};padding:20px 16px;${FONT}">` +
    `<p style="margin:0;font-size:13px;letter-spacing:1px;text-transform:uppercase;color:#cfe3d4;${FONT}">Epping Forest Ledger</p>` +
    `<h1 style="margin:4px 0 0 0;font-size:26px;line-height:1.2;color:#ffffff;${FONT}">${esc(parsed.heading || label)}</h1></td></tr>`);
  const banner = parsed.banner ? `<p style="margin:0 0 12px 0;font-size:16px;line-height:1.5;color:${INK};${FONT}">${cleanInline(parsed.banner, base)}</p>` : "";
  let stats = "";
  if (parsed.stats.length && !opts.noStats) {
    const cells = parsed.stats.map((s) => `<td width="33%" valign="top" bgcolor="${CARD}" style="background:${CARD};padding:8px;border:2px solid ${PAPER};text-align:center;${FONT}">` +
      `<div style="font-size:20px;font-weight:bold;color:${INK};${FONT}">${esc(s.n)}</div><div style="font-size:12px;line-height:1.3;color:${SOFT};${FONT}">${esc(s.label)}</div></td>`);
    const trs = [];
    for (let i = 0; i < cells.length; i += 3) {
      const row = cells.slice(i, i + 3);
      while (row.length < 3) row.push("<td></td>");
      trs.push(`<tr>${row.join("")}</tr>`);
    }
    stats = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${trs.join("")}</table>`;
  }
  rows.push(`<tr><td bgcolor="${PAPER}" style="background:${PAPER};padding:16px 16px 0 16px;${FONT}">${banner}${stats}` +
    `<p style="margin:12px 0 0 0;font-size:14px;color:${SOFT};${FONT}">A short summary of each item. ${readOnline} for the full text, sources and the interactive map.</p>${button}</td></tr>`);

  if (mapUrl && parsed.mapSection) {
    const minis = (opts.noAi ? [] : parsed.mapSection.minis).map((x) =>
      `<tr><td valign="top" style="padding:2px 8px 2px 0;font-size:14px;font-weight:bold;color:${INK};${FONT}">${esc(x.n)}</td>` +
      `<td style="padding:2px 0;font-size:14px;line-height:1.4;color:${INK};${FONT}">${plain(x.title) ? esc(plain(x.title)) : ""} <span style="color:${SOFT};">${esc(plain(x.place))}</span></td></tr>`).join("");
    const alt = "Map of Epping Forest and the surrounding towns with numbered pins for this week's items, listed below the map.";
    rows.push(section(parsed.mapSection.title,
      `<p style="margin:0 0 10px 0;font-size:14px;color:${SOFT};${FONT}">${cleanInline(parsed.mapSection.sub, base)}</p>` +
      `<a href="${pageUrl}#map"><img src="${mapUrl}" width="568" alt="${esc(alt)}" style="display:block;width:100%;max-width:568px;height:auto;border:0;"></a>` +
      (minis ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:10px;">${minis}</table>` : "") ));
  }

  // Events lead the email (the page keeps its own order); the sort is stable, so the rest stay in page order.
  const ordered = [...parsed.sections].sort((a, b) => (b.id === "event") - (a.id === "event"));
  for (const sec of ordered) {
    const cards = (opts.maxCards === undefined ? sec.cards : keepFirst(sec.cards, opts.maxCards)).map((c) => renderCard(c, { ...opts, base, pageUrl, sectionId: sec.id })).join("");
    rows.push(section(sec.title, `<p style="margin:0 0 6px 0;font-size:14px;color:${SOFT};${FONT}">${opts.noSub ? "" : cleanInline(sec.sub, base)}</p>${cards}`, `${pageUrl}#${sec.id}`));
  }

  if (parsed.app.title) {
    const cta = /^https?:/.test(parsed.app.cta) ? `<p style="margin:8px 0 0 0;font-size:15px;${FONT}"><a href="${parsed.app.cta}" style="color:${FOREST};font-weight:bold;">Get early access updates</a></p>` : "";
    rows.push(section(parsed.app.title, parsed.app.paras.slice(0, 2).map((p) => `<p style="margin:6px 0 0 0;font-size:15px;line-height:1.5;color:${INK};${FONT}">${cleanInline(p, base)}</p>`).join("") + cta));
  }
  if (parsed.sources.length && !opts.noSources) {
    const lis = parsed.sources.map((s) => {
      const href = safeHref(s.href, base);
      const label = esc(plain(s.text));
      return `<li style="margin:3px 0;">${href ? `<a href="${href}" style="color:${FOREST};">${label}</a>` : label}</li>`;
    }).join("");
    rows.push(section("Sources used in this report", `<ul style="margin:0 0 8px 0;padding-left:20px;font-size:13px;line-height:1.4;color:${INK};${FONT}">${lis}</ul>`));
  }
  const notes = (opts.noAi ? [] : [parsed.aboutNote, ...parsed.ai]).filter(Boolean).map((p) => `<p style="margin:6px 0 0 0;font-size:13px;line-height:1.4;color:${SOFT};${FONT}">${cleanInline(p, base)}</p>`).join("");
  rows.push(`<tr><td bgcolor="${PAPER}" style="background:${PAPER};padding:12px 16px;${FONT}">${notes}</td></tr>`);
  rows.push(`<tr><td bgcolor="${PAPER}" style="background:${PAPER};padding:12px 16px 24px 16px;${FONT}">` +
    `${button}<p style="margin:0;font-size:14px;${FONT}">${readOnline}: <a href="${pageUrl}" style="color:${FOREST};">${esc(label)}</a></p>` +
    `<p style="margin:10px 0 0 0;font-size:12px;color:${SOFT};${FONT}">You receive this because you signed up to Epping Forest Finds updates. <a href="${UNSUBSCRIBE}" style="color:${FOREST};">Unsubscribe</a></p></td></tr>`);

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>Epping Forest Ledger: ${esc(label)}</title></head>` +
    `<body bgcolor="${PAPER}" style="margin:0;padding:0;background:${PAPER};">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAPER}" style="background:${PAPER};"><tr><td align="center">` +
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAPER}" style="width:100%;max-width:600px;background:${PAPER};">${rows.join("")}</table>` +
    `</td></tr></table></body></html>`;
}

/** The finished email: everything derived from the edition is neutralised, then the one Brevo tag is added. */
function renderEmail(parsed, ctx, opts) {
  const html = neutralise(render(parsed, ctx, opts));
  // Fail safe: exactly one placeholder (the footer link), or no body (the caller sends the short email).
  if (html.split(UNSUBSCRIBE).length !== 2) throw new Error("unsubscribe placeholder not present exactly once");
  return html.replace(UNSUBSCRIBE, "{{ unsubscribe }}");
}

/**
 * @param {string} editionHtml published edition page
 * @param {{pageUrl:string,label:string,base:string,mapUrl?:string|null}} ctx
 * @returns {string|null} email HTML, or null if the page is not a recognisable edition
 */
function buildEmailBody(editionHtml, ctx) {
  const parsed = parseEdition(String(editionHtml));
  if (!parsed) return null;
  try {
    return reduceToFit(parsed, ctx).html;
  } catch {
    return null; // the caller sends the short email, which has its own unsubscribe link
  }
}

/**
 * Fixed order of reductions, stopping at the first that fits the cap: the full concise format; headlines
 * only; then also no stat strip; then also no Sources list; then also no AI note and no map key list; then
 * the first N cards of each section (the largest N that fits; subgroup headings, section titles and links,
 * the Read the full Ledger buttons, the map image and unsubscribe stay); and as a final guard no section sub
 * text. The cap is guaranteed for any realistic edition and best-effort beyond that.
 * @returns {{html:string, options:object, maxCards?:number, tried:object[]}} `tried` lists the steps that did not fit
 */
function reduceToFit(parsed, ctx) {
  const fits = (html) => Buffer.byteLength(html) <= EMAIL_SIZE_CAP;
  const steps = [{}, { headlinesOnly: true }, { headlinesOnly: true, noStats: true }, { headlinesOnly: true, noStats: true, noSources: true }, { headlinesOnly: true, noStats: true, noSources: true, noAi: true }];
  const tried = [];
  for (const options of steps) {
    const html = renderEmail(parsed, ctx, options);
    if (fits(html)) return { html, options, tried };
    tried.push(options);
  }
  const base = steps[steps.length - 1];
  let lo = 0;
  let hi = Math.max(0, ...parsed.sections.map((sec) => sec.cards.length));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(renderEmail(parsed, ctx, { ...base, maxCards: mid }))) lo = mid;
    else hi = mid - 1;
  }
  let options = { ...base, maxCards: lo };
  let html = renderEmail(parsed, ctx, options);
  if (!fits(html)) {
    options = { ...options, noSub: true };
    html = renderEmail(parsed, ctx, options);
  }
  return { html, options, maxCards: lo, tried };
}

module.exports = { buildEmailBody, reduceToFit, render, parseEdition, EMAIL_SIZE_CAP, LEAD_SENTENCES, LEAD_MAX_CHARS };
