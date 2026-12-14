/**
 * Responsive visual coverage for the public surfaces and crawlable Nearby landings.
 * The no-JS snapshots (32-public-nojs-snapshots.spec.js) cover only pages whose no-JS render differs:
 * the terms and contribute pages are static either way, and a tree selection has no dedicated no-JS
 * page because its detail panel is app-only.
 */

const path = require("node:path");
const { test, expect } = require("@playwright/test");

const { setup, settleMapIconsAndDraw } = require("./helpers");
const { buildTownPageContexts, renderTownPage } = require("../../scripts/generate-town-pages.js");

const FIXTURES_DIR = path.join(__dirname, "fixtures");
const LEDGER_FIXTURE_DATE = "10 January 2026";
const LEDGER_FIXTURE_EDITION = "/reports/epping-forest-ledger-2026-01-10.html";

// The homepage fills its Ledger preview from the latest real edition after first paint, so its height
// and content would change with every new edition (and race the fetch). Pin it to fixed fixture pages.
async function pinLedgerPreview(page) {
  await page.route("**/reports/", route => route.fulfill({
    contentType: "text/html",
    path: path.join(FIXTURES_DIR, "ledger-preview-index.html"),
  }));
  await page.route(`**${LEDGER_FIXTURE_EDITION}`, route => route.fulfill({
    contentType: "text/html",
    path: path.join(FIXTURES_DIR, "ledger-preview-edition.html"),
  }));
}

// The preview must be in its final state before the screenshot, never hidden or half-filled.
async function expectLedgerPreviewSettled(page) {
  const preview = page.locator("#ledgerLatest");
  await expect(preview).toBeVisible();
  await expect(preview.locator(".ledger-latest-date")).toHaveText(LEDGER_FIXTURE_DATE);
  await expect(preview.locator(".ledger-story")).toHaveCount(3);
}

const PUBLIC_SNAPSHOTS = [
  { name: "homepage", path: "/", ready: "main", prepare: pinLedgerPreview, settled: expectLedgerPreviewSettled },
  { name: "ledger-index", path: "/reports/", ready: ".report-list" },
  { name: "ledger-edition", path: "/reports/epping-forest-ledger-2026-10-03.html", ready: "#businesses" },
  { name: "terms", path: "/terms.html", ready: "h1" },
  { name: "contribute", path: "/contribute", ready: "h1" },
];

const CATEGORY_SNAPSHOTS = [
  { name: "nearby-food", path: "/nearby/food/" },
  { name: "nearby-pubs", path: "/nearby/pubs/" },
];

// The town pages (/towns/<slug>/) are standalone static pages with no script, so one render covers JS on and off.
// Each state a visitor can reach has its own snapshot: a full page with a parish border; an approximate border
// with its note; a town with no walks and no nearby taxis or cycle parking. A town with a sourced story needs
// its own snapshot the day the first story is written (no town has one yet, so that state cannot be reached).
const TOWN_PAGE_SNAPSHOTS = [
  { name: "town-page-loughton", label: "town page, Loughton", path: "/towns/loughton/", town: "Loughton", note: "Loughton parish border", walks: true },
  { name: "town-page-approximate-border", label: "town page, approximate border", path: "/towns/chingford/", town: "Chingford", note: "Approximate boundary", walks: true },
  { name: "town-page-no-walks", label: "town page, no walks", path: "/towns/theydon-bois/", town: "Theydon Bois", note: "Theydon Bois parish border", walks: false },
  // The one town with no station inside it: its card is "Nearest station", measured from the town centre.
  { name: "town-page-nearest-station", label: "town page, nearest station", path: "/towns/high-beach/", town: "High Beach", note: "Approximate boundary", walks: true, nearestStation: true },
];

async function settlePublicPage(page) {
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
    for (let y = 0; y <= document.documentElement.scrollHeight; y += innerHeight) {
      window.scrollTo(0, y);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
  });
  await expect.poll(() => page.locator("img").evaluateAll(images => images
    .filter(image => !image.complete || image.naturalWidth === 0)
    .map(image => image.currentSrc || image.src)
  )).toEqual([]);
  await page.evaluate(() => window.scrollTo(0, 0));
}

for (const snapshot of PUBLIC_SNAPSHOTS) {
  test(`snapshot: ${snapshot.name}`, async ({ page }) => {
    await snapshot.prepare?.(page);
    await page.goto(snapshot.path);
    await expect(page.locator(snapshot.ready)).toBeVisible();
    await snapshot.settled?.(page);
    await settlePublicPage(page);
    await expect(page).toHaveScreenshot(`${snapshot.name}.png`, { fullPage: true });
  });
}

for (const snapshot of TOWN_PAGE_SNAPSHOTS) {
  test(`snapshot: ${snapshot.label}`, async ({ page }) => {
    await page.goto(snapshot.path);
    await expect(page.getByRole("heading", { level: 1, name: snapshot.town })).toBeVisible();
    await expect(page.getByRole("img", { name: new RegExp(`^Map of ${snapshot.town}`) })).toBeVisible();
    await expect(page.getByText(snapshot.note, { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: `Nearby in ${snapshot.town}` })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Walks starting here" })).toHaveCount(snapshot.walks ? 1 : 0);
    await expect(page.getByRole("heading", { name: "Getting there" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Nearest station" })).toHaveCount(snapshot.nearestStation ? 1 : 0);
    await expect(page.getByRole("heading", { name: "Station", exact: true })).toHaveCount(snapshot.nearestStation ? 0 : 1);
    await expect(page.getByRole("heading", { name: "Train", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Open in the app" })).toHaveAttribute("href", `/towns/${snapshot.path.split("/")[2]}/walks/`);
    await settlePublicPage(page);
    await expect(page).toHaveScreenshot(`${snapshot.name}.png`, { fullPage: true });
  });
}

// Behaviour of the town pages that a screenshot cannot prove: reflow, touch targets, focus order and focus ring.
// They set their own viewport, so one project is enough, and they take no screenshot.
const TOWN_SLUGS = ["loughton", "epping", "buckhurst-hill", "theydon-bois", "chingford", "woodford", "wanstead", "leytonstone", "high-beach"];

function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const parseRgb = (css) => css.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);

test.describe("town page behaviour", () => {
  test("no town page scrolls sideways at 320px wide, at larger text sizes, or on a desktop", async ({ page }) => {
    for (const [width, height] of [[320, 640], [1280, 800]]) {
      await page.setViewportSize({ width, height });
      for (const slug of TOWN_SLUGS) {
        await page.goto(`/towns/${slug}/`);
        for (const size of ["100%", "150%", "200%"]) {
          await page.evaluate((value) => { document.documentElement.style.fontSize = value; }, size);
          const { scrollWidth, clientWidth } = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
          }));
          expect(scrollWidth, `${slug} at ${width}px, text ${size}`).toBeLessThanOrEqual(clientWidth);
        }
      }
    }
  });

  test("links and disclosure controls are at least 44px tall, and each walk's Stops control shows a chevron", async ({ page }) => {
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/towns/loughton/");
      const targets = page.locator("a:visible, summary:visible");
      expect(await targets.count()).toBeGreaterThan(20);
      const small = await targets.evaluateAll((els) => els
        .map((el) => ({ name: (el.getAttribute("aria-label") || el.textContent).trim().slice(0, 40), rect: el.getBoundingClientRect() }))
        .filter(({ rect }) => rect.height < 43.5)
        .map(({ name, rect }) => `${name} (${Math.round(rect.width)}x${Math.round(rect.height)})`));
      expect(small, `${width}px wide`).toEqual([]);
      const summaries = page.locator(".walk-stops > summary");
      expect(await summaries.count()).toBeGreaterThan(0);
      for (const box of await summaries.evaluateAll((els) => els.map((el) => {
        const chev = el.querySelector(".chev").getBoundingClientRect();
        const rect = el.getBoundingClientRect();
        return { width: rect.width, height: rect.height, chevron: chev.width, marker: getComputedStyle(el).listStyleType };
      }))) {
        expect(box.chevron).toBeGreaterThan(5);
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.marker).toBe("none");
      }
    }
  });

  test("Tab moves through the page in the order a sighted reader sees it, on a phone and on a desktop", async ({ page }) => {
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/towns/loughton/");
      const count = await page.locator("a:visible, summary:visible").count();
      const stops = [];
      for (let i = 0; i < count; i += 1) {
        await page.keyboard.press("Tab");
        stops.push(await page.evaluate(() => {
          const el = document.activeElement;
          const rect = el.getBoundingClientRect();
          const region = el.closest("header") || el.classList.contains("skip-link") ? 0 : el.closest("footer") ? 4 : el.closest(".col-a") ? 1 : el.closest(".col-b") ? 2 : 3;
          return { region, top: rect.top + window.scrollY, left: rect.left, name: (el.getAttribute("aria-label") || el.textContent).trim().slice(0, 30) };
        }));
      }
      expect(new Set(stops.map((stop) => stop.name + stop.top)).size, "every control is reached once").toBe(count);
      for (let i = 1; i < stops.length; i += 1) {
        const [before, now] = [stops[i - 1], stops[i]];
        // Phone: one column, so the order is simply top to bottom. Desktop: header, left column, right column, the
        // full-width rows, the footer; inside a column top to bottom and, on a shared row, left to right.
        const sameFlow = width < 960 ? true : now.region === before.region;
        if (width >= 960) expect(now.region, `${before.name} then ${now.name}`).toBeGreaterThanOrEqual(before.region);
        if (sameFlow) {
          const rowsApart = now.top - before.top;
          expect(rowsApart > 2 || (Math.abs(rowsApart) <= 2 && now.left >= before.left), `${before.name} (${Math.round(before.top)},${Math.round(before.left)}) then ${now.name} (${Math.round(now.top)},${Math.round(now.left)}) at ${width}px`).toBe(true);
        }
      }
    }
  });

  test("focusing a button or link keeps its shape", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto("/towns/loughton/");
    for (const selector of [".site-head .open-btn", ".count-btn", ".cta-row .open-btn", ".brand"]) {
      const target = page.locator(selector).first();
      const radius = () => target.evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
      const before = await radius();
      await page.keyboard.press("Tab");
      await target.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(target).toBeFocused();
      expect(await radius(), selector).toBe(before);
      expect(await target.evaluate((el) => getComputedStyle(el).outlineStyle), `${selector} shows a focus ring`).not.toBe("none");
    }
  });

  test("a count button's edge is a visible boundary, at least 3:1 against the page and against a white card", async ({ page }) => {
    await page.goto("/towns/loughton/");
    const { border, width, page: pageBg } = await page.locator(".count-btn").first().evaluate((el) => ({
      border: getComputedStyle(el).borderTopColor, width: parseFloat(getComputedStyle(el).borderTopWidth),
      page: getComputedStyle(document.body).backgroundColor,
    }));
    expect(width).toBeGreaterThanOrEqual(1);
    expect(contrast(parseRgb(border), parseRgb(pageBg))).toBeGreaterThanOrEqual(3);
    expect(contrast(parseRgb(border), [255, 255, 255])).toBeGreaterThanOrEqual(3);
  });

  test("the map is announced once, and its link names the town", async ({ page }) => {
    await page.goto("/towns/loughton/");
    await expect(page.getByRole("img", { name: /^Map of Loughton/ })).toHaveCount(1);
    await expect(page.getByRole("region", { name: /^Map of/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Open the map of Loughton in the app" })).toHaveAttribute("href", "/towns/loughton/walks/");
    await expect(page.getByRole("link", { name: /^Open in the app/ })).toHaveAccessibleName("Open in the app: Loughton");
  });

  test("a town story reads in full beside a Read more control that expands it", async ({ page }) => {
    const entry = buildTownPageContexts().find(({ town }) => town.slug === "loughton");
    const story = {
      text: "A sourced paragraph about the town. ".repeat(12).trim(),
      sources: [{ label: "A source", url: "https://example.org/source" }],
    };
    await page.setViewportSize({ width: 390, height: 800 });
    await page.setContent(renderTownPage({ ...entry.town, story }, entry.context));
    const text = page.locator(".story-text");
    const summary = page.locator(".story-details > summary");
    await expect(summary).toHaveText("Read more", { useInnerText: true });
    await expect(summary.locator(".chev")).toHaveAttribute("aria-hidden", "true");
    const lineHeight = await text.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    const closed = (await text.boundingBox()).height;
    expect(closed).toBeLessThanOrEqual(lineHeight * 2 + 1);
    await summary.click();
    await expect(summary).toHaveText("Show less", { useInnerText: true });
    expect((await text.boundingBox()).height).toBeGreaterThan(closed);
    await expect(page.getByRole("link", { name: "A source" })).toBeVisible();
  });
});

for (const snapshot of CATEGORY_SNAPSHOTS) {
  test(`snapshot: ${snapshot.name}`, async ({ page }) => {
    await setup(page, snapshot.path);
    await expect(page.locator("#inspectorTitle")).toBeVisible();
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot(`${snapshot.name}.png`, { fullPage: false });
  });
}

test("snapshot: public page shows the cookie banner on first visit", async ({ page }) => {
  // The config pre-grants consent for every other spec; this one starts undecided.
  await page.addInitScript(() => localStorage.removeItem("ff-cookie-consent"));
  await page.goto("/terms.html");
  await expect(page.getByRole("region", { name: "Cookie consent" })).toBeVisible();
  await settlePublicPage(page);
  await expect(page).toHaveScreenshot("public-cookie-banner-first-visit.png");
});
