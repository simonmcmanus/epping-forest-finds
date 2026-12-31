/**
 * The marketing homepage at / — the public front door.
 *
 * The alpha gate itself is a Netlify edge function and does not exist under
 * server.js, so these specs cover what the homepage does, not who may reach
 * the app. See spec/spec-alpha-access.md section 3.4.
 */

const { test, expect } = require("@playwright/test");
const { skipOnboarding, gotoAndWaitForMap } = require("./helpers");

// Resolve a CSS colour the way the page would: through a probe element's computed colour.
const pageColour = (page, css) => page.evaluate((value) => {
  const probe = document.createElement("span");
  probe.style.color = value;
  document.body.appendChild(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  return resolved;
}, css);
const token = (page, name) => pageColour(page, `var(--${name})`);
const transparent = (page) => pageColour(page, "transparent");
const { buildInventory } = require("../../scripts/report/map-inventory.js");
const { formatCount, readCounts } = require("../../scripts/count-datasets.js");

test.describe("the marketing homepage", () => {
  test("marketing pages use self-hosted Fraunces for the homepage hero and Roboto Slab for other headings, and never call Google Fonts", async ({ page }) => {
    const external = [];
    page.on("request", (request) => {
      const host = new URL(request.url()).hostname;
      if (/(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(host)) external.push(request.url());
    });
    for (const path of ["/", "/terms.html", "/contribute", "/beta.html"]) {
      await page.goto(path);
      await page.evaluate(() => document.fonts.ready);
      const heading = page.locator("h1").first();
      const family = await heading.evaluate((el) => getComputedStyle(el).fontFamily);
      if (path === "/") {
        expect(family, path).toMatch(/^"?Fraunces"?,/);
        expect(await page.evaluate(() => document.fonts.check('600 1em "Fraunces"')), path).toBe(true);
        const h2 = await page.locator("h2").first().evaluate((el) => getComputedStyle(el).fontFamily);
        expect(h2, "homepage h2").toMatch(/^"?Roboto Slab"?,/);
      } else {
        expect(family, path).toMatch(/^"?Roboto Slab"?,/);
      }
      expect(await page.evaluate(() => document.fonts.check('700 1em "Roboto Slab"')), path).toBe(true);
    }
    expect(external).toEqual([]);
  });

  test("links directly to every FAQ answer without requiring JavaScript", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    try {
      for (const key of ["offline", "free", "tree-data", "cattle", "coverage"]) {
        await page.goto("/#faq-" + key);
        const answer = page.locator("#faq-" + key);
        await expect(answer).toBeInViewport();
        // The linked answer is highlighted: it differs from an answer nobody linked to.
        const other = await page.locator(".faq-item[id]:not(#faq-" + key + ")").first().evaluate(el => getComputedStyle(el).backgroundColor);
        await expect(answer).not.toHaveCSS("background-color", other);
        await expect(answer.locator("dt a")).toHaveAttribute("href", "#faq-" + key);
      }
      await page.goto("/");
      await page.locator("#faq-tree-data dt a").click();
      await expect(page).toHaveURL(/#faq-tree-data$/);
      await expect(page.locator("#faq-tree-data")).toBeInViewport();
    } finally {
      await context.close();
    }
  });

  test("keyboard focus rings reach 3:1 against the page, the dark hero and the footer", async ({ page }) => {
    await page.goto("/");
    const ratios = await page.evaluate(() => {
      const parse = (css) => {
        const m = css.match(/[\d.]+/g).map(Number);
        return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 };
      };
      const lum = ({ r, g, b }) => {
        const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      // The first opaque background walking up from the element is what the ring is drawn against.
      const backdrop = (el) => {
        for (let n = el; n; n = n.parentElement) {
          const c = parse(getComputedStyle(n).backgroundColor);
          if (c.a === 1) return c;
        }
        return { r: 255, g: 255, b: 255, a: 1 };
      };
      const targets = [".hero a, .hero button", ".site-head a", ".site-foot a", ".cta-panel a, .cta-panel button", ".inventory-details summary"];
      return targets.map((sel) => {
        // The first one actually shown (the inventory summaries are hidden where the groups are always open).
        const el = [...document.querySelectorAll(sel)].find((n) => n.getClientRects().length);
        if (!el) return { sel, missing: true };
        el.focus({ focusVisible: true });
        const style = getComputedStyle(el);
        const ring = parse(style.outlineColor);
        const bg = backdrop(el.parentElement);
        const [hi, lo] = [lum(ring), lum(bg)].sort((x, y) => y - x);
        return { sel, ringAlpha: ring.a, style: style.outlineStyle, ratio: (hi + 0.05) / (lo + 0.05) };
      });
    });
    for (const r of ratios.filter((x) => !x.missing)) {
      expect(r.style, r.sel).toBe("solid");
      expect(r.ringAlpha, r.sel + " ring is opaque").toBe(1);
      expect(r.ratio, r.sel).toBeGreaterThanOrEqual(3);
    }
    expect(ratios.filter((x) => !x.missing).length).toBeGreaterThanOrEqual(3);
    // Where the inventory summaries are shown (phones), they are checked too.
    if (test.info().project.name === "mobile") expect(ratios.find((x) => x.sel === ".inventory-details summary")?.missing, "summary checked on phones").toBeFalsy();
  });

  test("explains tree-data limitations and the feedback to the City of London", async ({ page }) => {
    await page.goto("/");
    const answer = page.locator(".faq-item").filter({ hasText: "Where does the tree data come from?" }).locator("dd");
    await expect(answer).toContainText("provided by the City of London");
    await expect(answer).toContainText("some of the data may not be completely accurate");
    await expect(answer).toContainText("We’re working to understand the issues and improve the data");
    await expect(answer).not.toContainText("trial");
    await expect(answer).toContainText("report our findings back to the City of London");
    await expect(answer).toContainText("not associated with the City of London");
    await expect(answer).toContainText("has not confirmed");
    const data = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
    const question = data["@graph"].find(item => item["@type"] === "FAQPage").mainEntity
      .find(item => item.name === "Where does the tree data come from?");
    await expect(answer).toHaveText(question.acceptedAnswer.text);
  });

  test("gives search engines every FAQ answer word for word", async ({ page }) => {
    await page.goto("/");
    const data = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
    const listed = data["@graph"].find(item => item["@type"] === "FAQPage").mainEntity;
    const items = page.locator(".faq-item[id]");
    await expect(items).toHaveCount(listed.length);
    for (const question of listed) {
      const item = items.filter({ has: page.locator("dt", { hasText: question.name }) });
      await expect(item.locator("dd")).toHaveText(question.acceptedAnswer.text);
    }
  });

  test("links every map category and subcategory to its filtered Nearby page", { tag: "@desktop" }, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 }); // wide screens show the lists open
    await page.goto("/");
    const inventory = buildInventory();
    for (const group of inventory.groups) {
      await expect(page.locator(`[data-inventory-group="${group.key}"] h3 > a`)).toHaveAttribute("href", `/nearby/${group.key}/`);
      for (const subfilter of group.subfilters) {
        await expect(page.locator(`[data-inventory-key="${subfilter.key}"] dt > a`)).toHaveAttribute("href", `/nearby/${subfilter.key.replace(/_/g, "-")}/`);
      }
    }
    // On a wide screen the categories are always open: nothing to expand, and no per-place lists.
    await expect(page.getByRole("link", { name: "Pubs & bars" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Pubs & bars" })).toHaveAttribute("href", "/nearby/pubs/");
    await expect(page.locator(".inventory-details summary").first()).toBeHidden();
    await expect(page.locator(".inventory-toggle, .inventory-items")).toHaveCount(0);
  });

  test("on a phone the categories start collapsed and a tap opens one", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const food = page.locator('[data-inventory-group="food"]');
    await expect(food.getByRole("link", { name: "Pubs & bars" })).toBeHidden();
    await food.locator("summary").click();
    await expect(food.getByRole("link", { name: "Pubs & bars" })).toBeVisible();

    // Growing to a wide screen opens everything and removes the control.
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(page.locator('[data-inventory-group="nature"]').getByRole("link", { name: "Trees" })).toBeVisible();
    await expect(page.locator(".inventory-details summary").first()).toBeHidden();
  });

  test("each category count on the homepage is the number of items the map shows for it", async ({ page, request }) => {
    const html = await (await request.get("/")).text();
    const quoted = [...html.matchAll(/<div data-inventory-key="([a-z_]+)"[^>]*><dt>.*?<\/dt><dd>([\d,]+)<\/dd>/g)]
      .map((match) => [match[1], Number(match[2].replace(/,/g, ""))]);
    expect(quoted.length, "the homepage lists categories with counts").toBeGreaterThan(15);

    await skipOnboarding(page);
    await gotoAndWaitForMap(page, "/nearby");
    await page.waitForFunction(() => state.dataLoaded && state.trees.length > 0 && state.landmarks.length > 0);
    const onMap = await page.evaluate((keys) => Object.fromEntries(keys.map((key) => [
      key,
      key === "trees" ? state.trees.length
        : key === "ponds_streams" ? state.waterFeatures.length
        : state.landmarks.filter((place) => placeLabelFilterKey(place) === key).length,
    ])), quoted.map(([key]) => key));

    // The register lists a few trees that have no recorded location, so they cannot be drawn. The
    // homepage quotes the register's size; the gap must be exactly those records and nothing else.
    const root = require("node:path").join(__dirname, "..", "..");
    const index = JSON.parse(require("node:fs").readFileSync(require("node:path").join(root, "data/trees/index.json"), "utf8"));
    let withoutLocation = 0;
    for (const chunk of index.chunks) {
      const { trees } = JSON.parse(require("node:fs").readFileSync(require("node:path").join(root, chunk.url), "utf8"));
      for (const tree of trees) {
        const point = tree.location && tree.location.wgs84;
        const lat = point && Number(point.latitude);
        const lon = point && Number(point.longitude);
        if (!(Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0))) withoutLocation += 1;
      }
    }

    for (const [key, count] of quoted) {
      const expected = key === "trees" ? onMap[key] + withoutLocation : onMap[key];
      expect(expected, `${key}: the homepage quotes what the map shows`).toBe(count);
    }
  });

  test("expands categories without JavaScript and hides empty categories", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    try {
      await page.goto("/");
      const stories = page.locator('[data-inventory-group="stories"]');
      await expect(stories.locator('a[href="/nearby/legends/"]')).toBeHidden();
      await stories.locator("summary").focus();
      await page.keyboard.press("Enter");
      await expect(stories.locator('a[href="/nearby/legends/"]')).toBeVisible();
      await expect(stories.locator('[data-inventory-key="literature"]')).toBeHidden();
      await expect(page.locator(".hero .cta-note")).toHaveText("Free to use, with no account needed. Want the weekly Ledger by email? Tick the box when you sign up below.");
    } finally { await context.close(); }
  });

  test("shows a preview of the latest Ledger edition and points the Ledger links at it", async ({ page }) => {
    await page.route("**/reports/", (route) => route.fulfill({
      contentType: "text/html",
      body: '<a class="report-link" href="epping-forest-ledger-2026-10-24.html"><span class="report-name">24 October 2026</span></a>',
    }));
    await page.route("**/reports/epping-forest-ledger-2026-10-24.html", (route) => route.fulfill({
      contentType: "text/html",
      body: `<div class="banner">Two new places this week.</div>
        <section id="businesses"><div class="card"><h3>The Test Arms</h3><span class="status-label">New</span><span class="addr">High Road</span></div></section>`,
    }));
    await page.goto("/");
    const preview = page.locator("#ledgerLatest");
    await expect(preview.locator(".ledger-latest-date")).toHaveText("24 October 2026");
    await expect(preview.locator(".ledger-latest-summary")).toContainText("Two new places this week.");
    await expect(preview.getByRole("link", { name: "The Test Arms" })).toHaveAttribute("href", "/reports/epping-forest-ledger-2026-10-24.html#businesses");
    await expect(page.locator("#latestLedgerLink")).toHaveAttribute("href", "/reports/epping-forest-ledger-2026-10-24.html");
    await expect(page.getByRole("link", { name: "See an example Ledger", exact: true }))
      .toHaveAttribute("href", "/reports/epping-forest-ledger-2026-10-24.html");
  });

  test("hides the Ledger preview rather than showing a broken one when the latest edition cannot be loaded", async ({ page }) => {
    await page.route("**/reports/", (route) => route.fulfill({ status: 500, body: "down" }));
    await page.goto("/");
    await expect(page.locator("#ledgerLatest")).toBeHidden();
    await expect(page.locator("#latestLedgerLink")).toHaveAttribute("href", "/reports/");
  });

  test("omits the Ledger placeholder without JavaScript and keeps the Ledger link working", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    try {
      await page.goto("/");
      // The placeholder text is only ever a stand-in while a real edition loads, so a visitor who
      // gets no script sees the Ledger card's own link and nothing that could go stale.
      await expect(page.locator("#ledgerLatest")).toBeHidden();
      await expect(page.locator("#latestLedgerLink")).toBeVisible();
      await expect(page.locator("#latestLedgerLink")).toHaveAttribute("href", "/reports/");
    } finally { await context.close(); }
  });

  test("offers one filled call to action in the hero, with the Ledger link secondary", async ({ page }) => {
    await page.goto("/");
    const hero = page.locator(".hero .cta-btn");
    await expect(hero).toHaveCount(2);
    const none = await transparent(page);
    const filled = await hero.evaluateAll((buttons, none) =>
      buttons.filter((button) => getComputedStyle(button).backgroundColor !== none).length, none);
    expect(filled).toBe(1);
    await expect(hero.filter({ hasText: "Open the map" })).toHaveCSS("background-color", await token(page, "surface"));
    await expect(hero.filter({ hasText: "Read the latest Ledger" })).toHaveCSS("background-color", await transparent(page));
  });

  test("explains what the app is without needing JavaScript", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/");

    await expect(page.locator("h1")).toHaveText("Your guide to Epping Forest.No Signal Necessary.");
    const trees = formatCount(readCounts(require("node:path").join(__dirname, "..", "..")).trees);
    await expect(page.getByText(trees, { exact: false }).first()).toBeVisible();
    await expect(page.locator(".hero-sub")).toHaveText(`A free, offline map of Epping Forest, open to everyone. Find ${trees} notable trees, forest paths, pubs and grazing cattle. It covers the towns around the forest, from Epping in the north to Leyton in the south.`);
    await expect(page.locator("#signupForm")).toBeVisible();
    await expect(page.locator("#find-trees")).toContainText("Search veteran trees by tag, common or Latin name");
    await expect(page.locator("#signup")).not.toContainText("Want in early?");
    await expect(page.locator(".hero").getByRole("link", { name: "Open the map" })).toHaveAttribute("href", "/nearby");

    await context.close();
  });

  test("lets a keyboard user skip the header straight to the content", async ({ page }) => {
    await page.goto("/");

    const skipLink = page.locator(".skip-link");
    await expect(skipLink).toHaveAttribute("href", "#main");

    await page.keyboard.press("Tab");
    await expect(skipLink).toBeFocused();

    await skipLink.press("Enter");
    await expect(page.locator("#main")).toBeFocused();
  });

  test("states the offline promise, the trees and the cattle", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { name: /Works where your phone doesn’t/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Get to know the old trees/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Follow the longhorns/i })).toBeVisible();
    await expect(page.locator(".hero + .counts + .ledger + .signup + .pillars + #find-trees")).toHaveCount(1);
    await expect(page.locator("#find-trees + #community")).toHaveCount(1);
    for (const card of await page.locator(".pillars article").all()) {
      const centred = await card.evaluate(el => {
        const cardRect = el.getBoundingClientRect();
        const iconRect = el.querySelector("img").getBoundingClientRect();
        return Math.abs(iconRect.x + iconRect.width / 2 - cardRect.x - cardRect.width / 2) < 1;
      });
      expect(centred).toBe(true);
    }
  });

  test("groups the map inventory like the app filters and uses the oak-leaf brand mark", { tag: "@desktop" }, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 }); // wide screens show the lists open
    await page.goto("/");

    await expect(page.locator(".brand-mark")).toHaveAttribute("src", "assets/home/map-icons/oak.png");
    const brandWidth = parseFloat(await page.locator(".brand-mark").evaluate(el => getComputedStyle(el).width));
    expect(brandWidth).toBeGreaterThanOrEqual(36);
    const headerOnOneLine = await page.locator(".site-head").evaluate(head =>
      [...head.querySelectorAll(".brand span, .head-link")].every(el => el.getClientRects().length === 1 && el.getBoundingClientRect().height < 32));
    expect(headerOnOneLine).toBe(true);
    await expect(page.locator(".hero-copy > :first-child")).toHaveJSProperty("tagName", "H1");
    await expect(page.locator(".hero .eyebrow")).toHaveCount(0);
    // Counts come from the data, as the sync script writes them, so a data
    // change does not need this spec edited by hand.
    const inventory = buildInventory();
    await expect(page.locator(".inventory-total")).toContainText(formatCount(inventory.total));
    const totalIcon = page.locator(".inventory-total img");
    await expect(totalIcon).toHaveAttribute("src", "assets/home/map-icons/all-finds.png");
    const iconLeftOfTotal = await page.locator(".inventory-total").evaluate(total => {
      const icon = total.querySelector("img").getBoundingClientRect();
      const count = total.querySelector("strong").getBoundingClientRect();
      return icon.right <= count.left && icon.bottom > count.top && icon.top < count.bottom;
    });
    expect(iconLeftOfTotal).toBe(true);
    await expect(page.locator(".inventory-group h3")).toContainText(
      inventory.groups.map(group => `${group.label}${formatCount(group.count)}`)
    );
    await expect(page.locator(".inventory-group h3 img")).toHaveCount(inventory.groups.length);
    await expect(page.locator(".inventory-group dt img")).toHaveCount(inventory.groups.reduce((sum, group) => sum + group.subfilters.length, 0));
    const iconAlignment = await page.locator(".inventory-group").evaluateAll(groups => groups.map(group => {
      const parent = group.querySelector("h3 img").getBoundingClientRect();
      return [...group.querySelectorAll("[data-inventory-key]:not([hidden]) dt img")].every(icon => {
        const child = icon.getBoundingClientRect();
        return Math.abs(parent.x + parent.width / 2 - child.x - child.width / 2) < 1;
      });
    }));
    expect(iconAlignment.every(Boolean)).toBe(true);
    await expect(page.locator(".inventory-always")).toContainText("Gates, benches & other facilities");
    await expect(page.locator(".inventory-always")).toContainText(formatCount(inventory.alwaysShown.count));
  });

  for (const colorScheme of ["light", "dark"]) {
    test(`keeps each inventory count beside its label at tablet and desktop widths (${colorScheme})`, { tag: "@desktop" }, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      for (const width of [760, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto("/");
        await expect(page.locator('[data-inventory-key="ponds_streams"]')).toBeVisible();
        const astray = await page.locator("[data-inventory-key]:visible").evaluateAll(rows => rows.filter(row => {
          const label = row.querySelector("dt").getBoundingClientRect();
          const count = row.querySelector("dd").getBoundingClientRect();
          return Math.abs(count.top - label.top) >= 1 || count.left < label.right;
        }).map(row => row.dataset.inventoryKey));
        expect(astray, `${width}px`).toEqual([]);
      }
    });
  }

  test("explains finding a specific tree by its tag and treating its age as an estimate", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    const trees = page.locator("#find-trees");
    await expect(trees.getByRole("heading", { name: "What’s with the tree tags?" })).toBeVisible();
    await expect(trees).toContainText("Search veteran trees by tag, common or Latin name");
    await expect(trees).toContainText("Find your way there.");
    await expect(trees).toContainText("Some of the data may not be completely accurate.");
    await expect(trees).toContainText("we’ll pass them on to the City of London.");
    await expect(trees).toContainText("recorded girth and species");
    await expect(trees).toContainText("not an exact birthday");
    await expect(trees.locator(".tag-story figcaption")).toHaveText([
      "1. Look it up. Search veteran trees by tag, common or Latin name — or find places by name or category. Results are ranked by relevance and nearby distance.",
      "2. Find your way there. Get a route that aims to favour forest paths and alleyways. Check the tag when you arrive.",
      "3. See its estimated age. An estimate from recorded girth and species, where available — not an exact birthday."
    ]);
    // Pinned to light above; each phone shows exactly one of its two images.
    const visibleShots = trees.locator(".app-shot img:visible");
    await expect(visibleShots).toHaveCount(3);
    const shots = await visibleShots.evaluateAll(images => images.map(img => img.getAttribute("src")));
    expect(shots).toEqual(["assets/home/app-search-720.webp", "assets/home/app-nearby-route-720.webp", "assets/home/app-tree-age-720.webp"]);
    for (const figure of await trees.locator(".app-shot").all()) {
      const tucked = await figure.evaluate(el => {
        const phone = [...el.querySelectorAll("img")].find(img => img.getClientRects().length).getBoundingClientRect();
        const caption = el.querySelector("figcaption").getBoundingClientRect();
        return caption.top < phone.bottom && caption.bottom > phone.bottom
          && Math.abs(caption.width - phone.width) < 1 && Math.abs(caption.left - phone.left) < 1;
      });
      expect(tucked).toBe(true);
    }
    await expect(trees.locator(".steps")).toHaveCount(0);
  });

  for (const [scheme, files] of [
    ["light", ["app-search-720.webp", "app-nearby-route-720.webp", "app-tree-age-720.webp"]],
    ["dark", ["app-search-dark-720.webp", "app-nearby-route-dark-720.webp", "app-tree-age-dark-720.webp"]],
  ]) {
    test(`shows the ${scheme} app screenshots to a visitor whose colour scheme is ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/");
      const visible = page.locator("#find-trees .app-shot img:visible");
      await expect(visible).toHaveCount(3);
      expect(await visible.evaluateAll(images => images.map(img => img.getAttribute("src"))))
        .toEqual(files.map(file => "assets/home/" + file));
      // The hidden twin is out of the accessibility tree: one named image per phone, whichever scheme.
      await expect(page.locator("#find-trees .app-shot").getByRole("img", { name: /^The app’s/ })).toHaveCount(3);
    });
  }

  // WCAG contrast of every piece of visible text against what is painted behind it, plus the email box's edge.
  const readContrast = (page) => page.evaluate(() => {
    const parse = (css) => { const m = css.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m.length > 3 ? m[3] : 1]; };
    const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
    const lum = (c) => c.slice(0, 3).map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
    const backdrop = (el) => {
      const layers = [];
      for (let n = el; n; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] === 1) break;
      }
      return layers.reverse().reduce((under, c) => over(c, under), [255, 255, 255, 1]);
    };
    const low = [];
    for (const el of document.querySelectorAll("body *")) {
      const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join("");
      if (!text || !el.getClientRects().length || el.closest(".hp, .skip-link, script")) continue;
      const bg = backdrop(el);
      const value = ratio(over(parse(getComputedStyle(el).color), bg), bg);
      if (value < 4.5) low.push(`${text.slice(0, 40)}: ${value.toFixed(2)}`);
    }
    const field = document.querySelector("#email");
    return {
      low,
      fieldEdge: ratio(parse(getComputedStyle(field).borderTopColor), backdrop(field)),
      pageLuminance: lum(backdrop(document.body)),
      scheme: getComputedStyle(document.documentElement).colorScheme,
    };
  });

  for (const scheme of ["light", "dark"]) {
    test(`the homepage is ${scheme}, with readable text, for a visitor whose colour scheme is ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/");
      await page.getByRole("button", { name: "Join the waiting list" }).click(); // the error message is text too
      await expect(page.locator("#formMsg")).toContainText("Please enter your email address.");
      await page.locator("#email").blur();
      const seen = await readContrast(page);
      expect(seen.scheme).toBe(scheme);
      if (scheme === "dark") expect(seen.pageLuminance).toBeLessThan(0.05);
      else expect(seen.pageLuminance).toBeGreaterThan(0.8);
      expect(seen.low).toEqual([]);
      if (scheme === "dark") expect(seen.fieldEdge).toBeGreaterThanOrEqual(3);
    });
  }

  test("the browser chrome colour follows the visitor's colour scheme", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator('meta[name="theme-color"][media="(prefers-color-scheme: light)"]')).toHaveAttribute("content", "#24382f");
    await expect(page.locator('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]')).toHaveAttribute("content", "#12160f");
  });

  test("the first-visit cookie banner is dark for a dark-scheme visitor", async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: "dark", storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    try {
      await page.goto("/");
      const banner = page.getByRole("region", { name: "Cookie consent" });
      await expect(banner).toBeVisible();
      const channels = await banner.evaluate((el) => getComputedStyle(el).backgroundColor.match(/\d+/g).slice(0, 3).map(Number));
      expect(Math.max(...channels)).toBeLessThan(80);
    } finally { await context.close(); }
  });

  test("snapshot: homepage tag story, dark colour scheme", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
    await page.goto("/");
    const story = page.locator("#find-trees .tag-story");
    await story.scrollIntoViewIfNeeded();
    const shots = story.locator(".app-shot img:visible");
    await expect(shots).toHaveCount(3);
    await expect(shots.first()).toHaveAttribute("src", "assets/home/app-search-dark-720.webp");
    await expect.poll(() => shots.evaluateAll(images => images.every(i => i.complete && i.naturalWidth > 0))).toBe(true);
    await expect(story).toHaveScreenshot("homepage-tag-story-dark.png");
  });

  test("places the circular tag beside the introduction on desktop and above it on mobile", { tag: "@desktop" }, async ({ page }) => {
    await page.goto("/");
    const feature = page.locator(".tag-feature");
    const photo = feature.locator("img");
    await expect(photo).toHaveAttribute("alt", /metal tree tag stamped with the number 27400/i);
    await expect(feature.locator("figcaption")).toHaveCount(0);
    await expect(feature).toHaveText("");
    await photo.scrollIntoViewIfNeeded();
    await expect(photo).toHaveCSS("border-radius", "50%");
    const geometry = await photo.evaluate(img => {
      const box = img.getBoundingClientRect();
      const section = img.closest(".tag-feature").getBoundingClientRect();
      return {
        square: Math.abs(box.width - box.height) < 1,
        centred: Math.abs(box.x + box.width / 2 - section.x - section.width / 2) < 1
      };
    });
    expect(geometry).toEqual({ square: true, centred: true });
    await expect(page.locator("#find-trees .tag-intro .tag-feature")).toHaveCount(1);
    const layout = await page.locator(".tag-intro").evaluate(intro => {
      const copy = intro.querySelector(".tag-copy").getBoundingClientRect();
      const photo = intro.querySelector(".tag-feature").getBoundingClientRect();
      return innerWidth >= 640
        ? photo.right <= copy.left && photo.top < copy.bottom && photo.bottom > copy.top
        : photo.bottom <= copy.top;
    });
    expect(layout).toBe(true);
    await expect(page.locator("#find-trees > .tag-intro + .tag-story")).toHaveCount(1);
  });

  test("downloads a small copy of the tree tag photo, not the full-size original", async ({ page }) => {
    await page.goto("/");
    const photo = page.locator(".tag-feature img");
    await photo.scrollIntoViewIfNeeded();
    await expect.poll(() => photo.evaluate((img) => /** @type {HTMLImageElement} */ (img).complete && /** @type {HTMLImageElement} */ (img).naturalWidth > 0)).toBe(true);
    expect(await photo.evaluate((img) => /** @type {HTMLImageElement} */ (img).currentSrc)).toMatch(/tree-tag-example-(560|813)\.webp$/);
  });

  test("hero offers everyone a way to open the map", async ({ page }) => {
    await page.goto("/");
    const link = page.locator(".hero").getByRole("link", { name: "Open the map", exact: true });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/nearby");
    expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(24);
    await expect(page.locator("main")).not.toContainText(/invite|waitlist|\btrial\b|keep me in the loop/i);
    // The one mention of a beta is the sign-up form's waiting list; nothing else calls the map a beta.
    const outsideSignUp = await page.locator("main > :not(#signup)").allInnerTexts();
    expect(outsideSignUp.join("\n")).not.toMatch(/\bbeta\b/i);
  });

  test("snapshot: homepage hero with access links", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.locator(".hero").getByRole("link", { name: "Open the map" })).toBeVisible();
    await expect.poll(() => page.locator(".hero img").first().evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);
    await expect(page.locator(".hero")).toHaveScreenshot("homepage-hero-access-links.png");
  });

  test("snapshot: homepage what's on the map counts", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "What’s on the map" })).toBeVisible();
    await page.locator(".counts").scrollIntoViewIfNeeded();
    await expect.poll(() => page.locator(".counts img").evaluateAll((imgs) => imgs.every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
    await expect(page.locator(".counts")).toHaveScreenshot("homepage-map-counts.png");
  });

  test("says the map can be browsed by town, without a picture of the town map", async ({ page }) => {
    await page.goto("/");
    const line = page.locator(".counts p", { hasText: "Browse by town" });
    await expect(line).toHaveText("Browse by town: Loughton, Epping, Chingford, Wanstead, High Beach and more. See all the towns →");
    const link = line.getByRole("link", { name: "See all the towns" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/places/");
    await expect(link).toHaveCSS("text-decoration-line", "underline");
    await expect(page.locator(".counts figure")).toHaveCount(0);
    await expect(page.getByRole("img", { name: /map of the towns/i })).toHaveCount(0);
    // The line stands clear of the card above it rather than touching its border.
    const gap = await line.evaluate((p) => {
      const range = document.createRange();
      range.selectNodeContents(p);
      return range.getBoundingClientRect().top - p.previousElementSibling.getBoundingClientRect().bottom;
    });
    expect(gap).toBeGreaterThanOrEqual(12);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test("the privacy page says what Google is used for, including the watch relay and map links", async ({ page }) => {
    await page.goto("/terms.html");
    const google = page.locator("#recipient-list li").filter({ has: page.getByText("Google", { exact: true }) });
    await expect(google).toContainText("Google Analytics");
    await expect(google).toContainText("Wear OS watch");
    await expect(google).toContainText("Google Maps");
  });

  test("says the map is free and open, and offers the weekly Ledger by email", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".cta-note")).toHaveText("Free to use, with no account needed. Want the weekly Ledger by email? Tick the box when you sign up below.");
    const signUp = page.locator(".cta-note").getByRole("link", { name: "sign up below", exact: true });
    // The link must be readable on the dark hero: it takes the note's own colour.
    await expect(signUp).toHaveCSS("color", await page.locator(".cta-note").evaluate((el) => getComputedStyle(el).color));
    await signUp.click();
    await expect(page).toHaveURL(/#signup$/);
    await expect(page.locator("#signupForm")).toBeInViewport();
    await expect(page.locator("main")).not.toContainText(/launch news|early tester|when they launch/i);
    await expect(page.locator("#signup").getByRole("heading", { level: 2, name: "Join the beta waiting list" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Join the waiting list" })).toBeVisible();
    await expect(page.locator("#signupConsent")).toHaveText("We’ll email you about the beta. Unsubscribe from any email.");
    const ledger = page.getByRole("checkbox", { name: "I’d also like to receive weekly ledger updates about the forest", exact: true });
    await expect(ledger).not.toBeChecked();
    // The label is the whole ask: no help text, and the box sits under the email field and button.
    await expect(page.locator("#signup")).not.toContainText("Tick to also get");
    const bottom = await page.locator("#signupForm .signup-row").evaluate((el) => el.getBoundingClientRect().bottom);
    expect((await ledger.boundingBox()).y).toBeGreaterThanOrEqual(bottom);
    await page.getByText("I’d also like to receive weekly ledger updates about the forest").click();
    await expect(ledger).toBeChecked();
    // An example to read sits under the box's label, and opens in the same tab.
    const example = page.locator("#signup").getByRole("link", { name: "See an example Ledger", exact: true });
    await expect(example).toBeVisible();
    await expect(example).toHaveAttribute("href", /^\/reports\//);
    await expect(example).not.toHaveAttribute("target", /.*/);
    const label = await page.locator('label[for="ledger"]').boundingBox();
    expect((await example.boundingBox()).y).toBeGreaterThanOrEqual(label.y + label.height - 1);
  });

  test("highlights the map inventory then the Ledger before signup", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".hero + .counts + .ledger + .signup")).toHaveCount(1);
    await expect(page.locator(".signup .card-icon")).toHaveAttribute("src", "assets/home/mail.png");
    await expect(page.locator(".ledger .card-icon")).toHaveAttribute("src", "assets/home/ledger.png");
    await expect(page.locator(".tag-copy .card-icon")).toHaveAttribute("src", "assets/home/tree-tag.png");
    await expect(page.locator(".offline-how .card-icon")).toHaveAttribute("src", "assets/home/offline.png");
    await expect(page.locator(".faq .card-icon")).toHaveAttribute("src", "assets/home/faq.png");
    await expect(page.locator("#signupEntry .eyebrow")).toHaveCount(0);
    // Icons remain centred beside their headings; only the Ledger has an eyebrow.
    const iconAlignment = await page.locator(".signup .card-head, .ledger .card-head").evaluateAll(heads => heads.map(head => {
      const icon = head.querySelector(".card-icon").getBoundingClientRect();
      const heading = head.querySelector("h2").getBoundingClientRect();
      const eyebrow = head.previousElementSibling?.getBoundingClientRect();
      return {
        besideTitle: icon.right <= heading.left,
        centredOnTitle: Math.abs(icon.top + icon.height / 2 - (heading.top + heading.height / 2)) < 1,
        flushWithEyebrow: eyebrow ? Math.abs(icon.left - eyebrow.left) < 1 && eyebrow.bottom <= icon.top : null
      };
    }));
    expect(iconAlignment).toEqual([
      { besideTitle: true, centredOnTitle: true, flushWithEyebrow: true },
      { besideTitle: true, centredOnTitle: true, flushWithEyebrow: null }
    ]);
    await expect(page.locator(".ledger").getByRole("link", { name: "Read the latest edition →" })).toBeVisible();
    await expect(page.locator("main > section:last-child")).toHaveClass(/\bfaq\b/);
    await expect(page.locator(".faq")).not.toContainText("Does it drain my battery?");
    await expect(page.locator(".site-foot")).not.toContainText("Map data ©");
    await expect(page.locator(".offline-note")).toContainText("Cattle locations offline");
    const signupWidths = await page.locator(".signup").evaluate(el => {
      const style = getComputedStyle(el);
      const available = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return [".signup-form"].map(selector =>
        Math.abs(el.querySelector(selector).getBoundingClientRect().width - available));
    });
    expect(signupWidths.every(difference => difference < 1)).toBe(true);
    const ledger = page.locator(".ledger");
    expect(await ledger.evaluate(el => parseFloat(getComputedStyle(el).paddingLeft))).toBeGreaterThanOrEqual(24);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test("presents the offline steps as one divided card and the questions as one divided card", { tag: "@desktop" }, async ({ page }) => {
    await page.goto("/");
    const panel = page.locator(".offline-how .offline-panel");
    const steps = panel.locator(".steps li");
    await expect(steps).toHaveCount(3);
    await expect(steps.locator("strong")).toHaveText(["Open it once", "It downloads", "Walk out of range"]);
    for (const step of await steps.all()) {
      await expect(step.locator("strong")).toBeVisible();
    }
    // Each step's title sits beside its badge, not on a row of its own.
    const titleBesideBadge = await steps.evaluateAll(items => items.map(el => {
      const title = el.querySelector("strong").getBoundingClientRect();
      const badge = el.getBoundingClientRect();
      return title.top - badge.top < 40;
    }));
    expect(titleBesideBadge).toEqual([true, true, true]);
    await expect(steps.nth(1)).toHaveCSS(await page.evaluate(() => innerWidth >= 640) ? "border-left-style" : "border-top-style", "solid");
    await expect(panel.locator(".offline-note")).toHaveCount(1);
    await expect(page.locator(".offline-note img")).toHaveAttribute("src", "assets/home/cow.png");

    const faq = page.locator(".faq-list");
    await expect(faq.locator(".faq-item")).toHaveCount(7);
    await expect(faq.locator(".faq-item + .faq-item").first()).toHaveCSS("border-top-style", "solid");
  });

  test("reveals sections gently as they scroll into view, then hands back to hover", { tag: "@desktop" }, async ({ page }) => {
    // The scroll reveal is skipped under reduced motion (the suite default).
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    const faq = page.locator(".faq-list");
    await expect(faq).toHaveClass(/\breveal\b/);
    await expect(faq).toHaveCSS("opacity", "0");
    await faq.scrollIntoViewIfNeeded();
    await expect(faq).toHaveCSS("opacity", "1");
    await expect(faq).not.toHaveClass(/\breveal\b/);

    // A screenshot's caption trails its phone, so the two read as separate objects.
    const shot = page.locator(".app-shot").last();
    const [phoneDelay, captionDelay] = await shot.evaluate(fig =>
      [[...fig.querySelectorAll("img")].find(i => i.getClientRects().length), fig.querySelector("figcaption")].map(el => parseFloat(el.style.transitionDelay) || 0));
    expect(captionDelay, "the caption trails the phone").toBeGreaterThan(phoneDelay);
    await shot.scrollIntoViewIfNeeded();
    await expect(shot.locator(".reveal")).toHaveCount(0);
    if (await page.evaluate(() => matchMedia("(hover: hover)").matches)) {
      await shot.hover();
      const lift = el => new DOMMatrix(getComputedStyle(el).transform).m42;
      await expect.poll(() => shot.locator("img:visible").evaluate(lift)).toBeLessThan(0);
      await expect.poll(() => shot.locator("figcaption").evaluate(lift)).toBeLessThan(0);
    }

    const card = page.locator(".pillars article").first();
    await card.scrollIntoViewIfNeeded();
    await expect(card).not.toHaveClass(/\breveal\b/);
    if (await page.evaluate(() => matchMedia("(hover: hover)").matches)) {
      await card.hover();
      await expect(card).not.toHaveCSS("transform", "none");
    }
  });

  test("keeps everything still and shown for visitors who ask for reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.locator(".reveal")).toHaveCount(0);
    await expect(page.locator(".faq-list")).toHaveCSS("opacity", "1");
    await expect(page.locator(".hero-copy h1")).toHaveCSS("animation-name", "none");
  });

  test("explains periodic network requests and stale offline cow positions in copy and search data", async ({ page }) => {
    await page.goto("/");
    const cattle = page.locator(".pillars article").filter({ hasText: "Follow the longhorns" });
    await expect(cattle).toContainText("Positions refresh while online");
    await expect(cattle).toContainText("last saved positions");
    await expect(page.locator(".how").filter({ hasText: "No signal? Here’s the plan" })).toContainText("offline positions may be out of date");
    const faqs = await page.locator('script[type="application/ld+json"]').textContent();
    const questions = JSON.parse(faqs)["@graph"].find(item => item["@type"] === "FAQPage").mainEntity;
    for (const name of ["Does it really work without a phone signal?", "How do you know where the cattle are?"]) {
      const question = questions.find(item => item.name === name);
      await expect(page.locator(".faq dd").filter({ hasText: question.acceptedAnswer.text })).toBeVisible();
      expect(question.acceptedAnswer.text).toContain("last saved positions");
    }
    await expect(page.locator(".faq")).not.toContainText("makes no network requests");
  });

  test("uses the longhorn photograph as the accessible hero", async ({ page }) => {
    await page.goto("/");

    await expect(page.locator(".hero-photo img")).toHaveAttribute(
      "alt",
      /GPS-collared English Longhorn cattle grazing in Epping Forest/i
    );
    const [headline, tagline] = await page.locator("h1").evaluate(h1 => [
      parseFloat(getComputedStyle(h1).fontSize),
      parseFloat(getComputedStyle(h1.querySelector(".h1-tagline")).fontSize)
    ]);
    expect(tagline).toBeLessThan(headline);
    const captionFlush = await page.locator(".hero-photo").evaluate(figure => {
      const photo = figure.querySelector("img").getBoundingClientRect();
      const caption = figure.querySelector("figcaption").getBoundingClientRect();
      return [caption.left - photo.left, photo.right - caption.right, photo.bottom - caption.bottom].every(gap => Math.abs(gap) < 1);
    });
    expect(captionFlush).toBe(true);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      /assets\/home\/epping-longhorns-social\.jpg$/
    );
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");
  });

  test("does not load the app's code or offer the app as an installable page", async ({ page }) => {
    await page.goto("/");

    const appScripts = await page.locator('script[src*="js/app.js"]').count();
    expect(appScripts).toBe(0);

    const baseStylesheet = await page.locator('link[href*="css/base.css"]').count();
    expect(baseStylesheet).toBe(0);

    // Linking the manifest here would let visitors install the marketing page
    // as a PWA instead of the app.
    const manifest = await page.locator('link[rel="manifest"]').count();
    expect(manifest).toBe(0);
  });

  test("loads its own assets without fetching app code, icons or data", async ({ page }) => {
    const requests = [];
    page.on("request", request => requests.push(new URL(request.url()).pathname));
    await page.goto("/");

    const localAssets = await page.locator('script[src], link[rel="stylesheet"], link[rel="icon"], img').evaluateAll(
      elements => elements.map(el => el.src || el.href)
        .filter(url => new URL(url).origin === location.origin)
    );
    expect(localAssets.length).toBeGreaterThan(0);
    for (const url of localAssets) {
      const pathname = new URL(url).pathname;
      // cookie-consent.js is the one deliberate exception: a small shared, non-app file at the
      // site root (not under css/js, which stay app-only) that every page loads alike -- see
      // spec.md "Google tag (gtag.js) and the cookie-consent banner".
      expect(pathname === "/cookie-consent.js" || /^\/assets\/home\//.test(pathname)).toBe(true);
    }
    await expect(page.locator(".hero-photo img")).toBeVisible();
    // Only rendered images: the app screenshot for the other colour scheme is display:none and never fetched.
    for (const image of await page.locator('img[loading="lazy"]:visible').all()) {
      await image.scrollIntoViewIfNeeded();
      await expect.poll(() => image.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
    }
    await expect.poll(() => page.locator("img:visible").evaluateAll(images => images.every(img => img.complete && img.naturalWidth > 0))).toBe(true);
    expect(requests.filter(path => /^\/(js|css|data)\//.test(path))).toEqual([]);
  });

  test("points search engines at itself and links onward to the app and the ledger", async ({ page }) => {
    await page.goto("/");

    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://www.eppingforestfinds.uk/"
    );
    await expect(page.locator('a[href="/reports/"]').first()).toBeVisible();
    await expect(page.locator('a[href="/terms.html"]').first()).toBeVisible();
  });

  test("summarises and links directly to the latest Ledger edition", async ({ page }) => {
    await page.route("**/reports/", route => route.fulfill({ contentType: "text/html", body: `
      <a class="report-link" href="./epping-forest-ledger-2026-10-11.html"><span class="report-name">11 October 2026</span></a>
    ` }));
    await page.route("**/reports/epping-forest-ledger-2026-10-11.html", route => route.fulfill({ contentType: "text/html", body: `
      <p class="banner">This week’s useful forest news. No event updates are included this week beyond the listings below.</p>
      <section id="businesses"><div class="card"><h3>The Belgian Brewer</h3><span class="status-label">Already trading</span><p class="addr">Epping High Street</p><p>A new local pub find.</p></div></section>
      <section id="road"><div class="card"><h3>Water mains replacement</h3><span class="status-label">Ongoing</span><p class="addr">Loughton</p><p>Plan ahead for road works.</p></div></section>
      <section id="event"><div class="card"><h3>Apple Day</h3><span class="status-label">Saturday 18 October</span><p class="addr">Copped Hall</p><p>A family day out.</p></div></section>
    ` }));
    const requests = [];
    page.on("request", request => { if (request.url().includes("/reports/")) requests.push(request.url()); });
    await page.goto("/");

    const preview = page.locator("#ledgerLatest");
    await expect(preview).toContainText("11 October 2026");
    await expect(preview).toContainText("The Belgian Brewer");
    await expect(preview).toContainText("Water mains replacement");
    await expect(preview).toContainText("Apple Day");
    await expect(preview).toContainText("This week’s Ledger: This week’s useful forest news.");
    await expect(preview).toContainText("Read the full edition for the complete round-up.");
    await expect(preview).not.toContainText("listings below");
    await expect(preview).toContainText("Saturday 18 October");
    await expect(preview).not.toContainText("A family day out.");
    await expect(page.locator("#latestLedgerLink")).toHaveAttribute("href", "/reports/epping-forest-ledger-2026-10-11.html");
    await expect(page.locator(".ledger-archive-link")).toHaveAttribute("href", "/reports/");
    await expect(page.locator(".hero-ledger-link")).toHaveAttribute("href", "/reports/epping-forest-ledger-2026-10-11.html");
    for (const [title, section] of [["The Belgian Brewer", "businesses"], ["Water mains replacement", "road"], ["Apple Day", "event"]]) {
      await expect(preview.getByRole("link", { name: title })).toHaveAttribute("href", `/reports/epping-forest-ledger-2026-10-11.html#${section}`);
    }
    expect(requests).toHaveLength(2);
  });

  test("snapshot: homepage sign-up, beta waiting list confirmation", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/api/subscribe", route => route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' }));
    await page.goto("/");
    await page.fill("#email", "walker@example.com");
    await page.getByRole("button", { name: "Join the waiting list" }).click();
    const heading = page.locator("#confirmationHeading");
    await expect(heading).toBeVisible();
    await expect(heading).toHaveText("You\u2019re signed up");
    await expect(page.locator("#signupConfirmation")).not.toContainText("inbox");
    await expect(page.locator("#signupConfirmation")).toContainText("We’ll be in touch soon.");
    await expect(page.locator("#signupConfirmation")).not.toContainText("Ledger", { useInnerText: true });
    await expect.poll(() => page.locator("#signup").evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.playState === "running" || a.pending).length)).toBe(0);
    await expect(page.locator("#signup")).toHaveScreenshot("homepage-signup-confirmation.png");
  });

  test("snapshot: homepage sign-up, Ledger updates ticked", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("checkbox", { name: "I’d also like to receive weekly ledger updates about the forest" }).check();
    await expect(page.getByRole("checkbox", { name: "I’d also like to receive weekly ledger updates about the forest" })).toBeChecked();
    await page.locator("#signup").scrollIntoViewIfNeeded();
    await signupMessageShot(page, "homepage-signup-ledger-ticked.png");
  });

  test("snapshot: homepage sign-up, confirmation with Ledger updates", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    let payload;
    await page.route("**/api/subscribe", route => {
      payload = route.request().postDataJSON();
      return route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' });
    });
    await page.goto("/");
    await page.fill("#email", "walker@example.com");
    await page.getByRole("checkbox", { name: "I’d also like to receive weekly ledger updates about the forest" }).check();
    await page.getByRole("button", { name: "Join the waiting list" }).click();
    const confirmation = page.locator("#signupConfirmation");
    await expect(confirmation).toContainText("You’re on the list, and you’ll get the weekly Epping Forest Ledger too.");
    await expect(confirmation).not.toContainText("We’ll be in touch soon.", { useInnerText: true });
    expect(payload).toEqual({ email: "walker@example.com", consent: true, website: "", ledger: true });
    await signupMessageShot(page, "homepage-signup-confirmation-ledger.png");
  });

  // The message under the sign-up button for each answer the form can give before the confirmation. The
  // signup card is captured with the cursor and any caret hidden, so the shot does not move.
  async function signupMessageShot(page, name) {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => page.locator("#signup").evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.playState === "running" || a.pending).length)).toBe(0);
    await expect(page.locator("#signup")).toHaveScreenshot(name, { caret: "hide" });
  }

  test("snapshot: homepage sign-up, empty email", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Join the waiting list" }).click();
    await expect(page.locator("#formMsg")).toHaveText("Please enter your email address.");
    await signupMessageShot(page, "homepage-signup-empty-email.png");
  });

  test("snapshot: homepage sign-up, invalid email", async ({ page }) => {
    await page.goto("/");
    await page.fill("#email", "not-an-email");
    await page.getByRole("button", { name: "Join the waiting list" }).click();
    await expect(page.locator("#formMsg")).toHaveText("Please enter a valid email address.");
    await signupMessageShot(page, "homepage-signup-invalid-email.png");
  });

  test("snapshot: homepage sign-up, sending", async ({ page }) => {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route("**/api/subscribe", async route => {
      await held;
      await route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' });
    });
    try {
      await page.goto("/");
      await page.fill("#email", "walker@example.com");
      await page.getByRole("button", { name: "Join the waiting list" }).click();
      await expect(page.locator("#formMsg")).toHaveText("Sending…");
      await expect(page.locator("#signupForm")).toHaveAttribute("aria-busy", "true");
      await signupMessageShot(page, "homepage-signup-sending.png");
    } finally {
      release();
    }
  });

  test("snapshot: homepage sign-up, server error", async ({ page }) => {
    await page.route("**/api/subscribe", route => route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"Something went wrong. Please try again."}' }));
    await page.goto("/");
    await page.fill("#email", "walker@example.com");
    await page.getByRole("button", { name: "Join the waiting list" }).click();
    await expect(page.locator("#formMsg")).toHaveText("Something went wrong. Please try again.");
    await expect(page.locator("#signupForm")).not.toHaveAttribute("aria-busy", "true");
    await signupMessageShot(page, "homepage-signup-server-error.png");
  });

  test("snapshot: homepage sign-up, network error", async ({ page }) => {
    await page.route("**/api/subscribe", route => route.abort("failed"));
    await page.goto("/");
    await page.fill("#email", "walker@example.com");
    await page.getByRole("button", { name: "Join the waiting list" }).click();
    await expect(page.locator("#formMsg")).toHaveText("Couldn't reach the server. Please try again.");
    await signupMessageShot(page, "homepage-signup-network-error.png");
  });

  for (const reducedMotion of ["reduce", "no-preference"]) {
    test(`replaces the signup form with a focused "You’re signed up" confirmation (motion: ${reducedMotion})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      let payload;
      await page.route("**/api/subscribe", route => {
        payload = route.request().postDataJSON();
        return route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' });
      });
      await page.goto("/");
      await page.fill("#email", "walker@example.com");
      await page.getByRole("button", { name: "Join the waiting list" }).click();

      const confirmation = page.locator("#signupConfirmation");
      await expect(confirmation).toBeVisible();
      await expect(page.locator("#signupEntry")).toBeHidden();
      await expect(page.locator("#signupForm")).toBeHidden();
      await expect(page.locator("#confirmationHeading")).toBeFocused();
      await expect(page.locator("#confirmationHeading")).toHaveText("You’re signed up");
      await expect(confirmation).toContainText("You’re on the list. We’ll be in touch soon.");
      await expect(confirmation).not.toContainText("Step 2 of 2");
      await expect(confirmation).not.toContainText("Confirm my email");
      await expect(confirmation.locator("a")).toHaveCount(0);
      await expect(confirmation).toBeInViewport();
      expect(payload).toEqual({ email: "walker@example.com", consent: true, website: "" });
      const iconMotion = await confirmation.locator("img").evaluate(el => ({
        name: getComputedStyle(el).animationName,
        iterations: getComputedStyle(el).animationIterationCount
      }));
      expect(iconMotion.name).toBe(reducedMotion === "reduce" ? "none" : "inbox-arrive");
      if (reducedMotion !== "reduce") expect(iconMotion.iterations).toBe("1");
      await expect.poll(() => page.locator("#signup").evaluate(el => el.getAnimations({ subtree: true }).filter(animation => animation.playState === "running" || animation.pending).length)).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }

  test("keeps the form while sending and prevents duplicate submissions", async ({ page }) => {
    let finishRequest;
    let calls = 0;
    const responseReady = new Promise(resolve => { finishRequest = resolve; });
    await page.route("**/api/subscribe", async route => {
      calls++;
      await responseReady;
      await route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' });
    });
    await page.goto("/");
    await page.fill("#email", "walker@example.com");
    await page.getByRole("button", { name: "Join the waiting list" }).click();
    await expect(page.locator("#signupForm")).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("#signupForm button")).toBeDisabled();
    await expect(page.locator("#signupConfirmation")).toBeHidden();
    await page.locator("#signupForm").evaluate(form => form.requestSubmit());
    expect(calls).toBe(1);
    finishRequest();
    await expect(page.locator("#signupConfirmation")).toBeVisible();
  });

  test("keeps the form available after a network error and allows a retry", async ({ page }) => {
    await page.route("**/api/subscribe", route => route.abort());
    await page.goto("/");
    await page.fill("#email", "walker@example.com");
    await page.getByRole("button", { name: "Join the waiting list" }).click();
    await expect(page.locator("#formMsg")).toContainText("Couldn't reach the server");
    await expect(page.locator("#signupForm")).toBeVisible();
    await expect(page.locator("#email")).toHaveValue("walker@example.com");
    await expect(page.locator("#signupForm button")).toBeEnabled();
    await expect(page.locator("#signupForm")).not.toHaveAttribute("aria-busy", "true");
    await page.route("**/api/subscribe", route => route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' }));
    await page.getByRole("button", { name: "Join the waiting list" }).click();
    await expect(page.locator("#signupConfirmation")).toBeVisible();
  });

  test("surfaces the error the endpoint returns", async ({ page }) => {
    await page.route("**/api/subscribe", (route) =>
      route.fulfill({
        status: 502,
        contentType: "application/json",
        body: JSON.stringify({ error: "Sign-up is temporarily unavailable. Please try again later." }),
      })
    );

    await page.goto("/");
    await page.fill("#email", "walker@example.com");
    await page.click("#signupForm button[type=submit]");

    await expect(page.locator("#formMsg")).toContainText(/temporarily unavailable/i);
  });
});

test.describe("the app's own URL", () => {
  test("serves the map at /nearby", async ({ page }) => {
    await page.goto("/nearby");
    await expect(page.locator("#mapCanvas")).toBeAttached();
  });

  test("/app redirects to /nearby, the app's new entry point", async ({ page }) => {
    await page.goto("/app");
    await expect(page).toHaveURL(/\/nearby$/);
    await expect(page.locator("#mapCanvas")).toBeAttached();
  });
});

for (const [label, url] of [["homepage", "/"], ["ledger", "/reports/epping-forest-ledger-2026-10-10.html"]]) {
  for (const [screen, width, deviceScaleFactor, candidate] of [["phone", 390, 1, 480], ["retina desktop", 1280, 2, 960]]) {
    test(`${label} downloads one appropriately sized cow photo on ${screen}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor });
      const page = await context.newPage();
      const photos = [];
      page.on("request", request => {
        if (/epping-longhorns.*\.(jpg|webp)$/.test(request.url())) photos.push(request.url());
      });
      await page.goto(url);
      const photo = page.locator(".hero-photo img");
      await expect(photo).toBeVisible();
      await expect.poll(() => photo.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
      expect(await photo.evaluate(img => img.currentSrc)).toContain(`epping-longhorns-${candidate}.webp`);
      expect(photos).toHaveLength(1);
      const bytes = await page.evaluate(url => performance.getEntriesByName(url)[0].encodedBodySize, photos[0]);
      expect(bytes).toBeGreaterThan(0);
      expect(bytes).toBeLessThan(200_000);
      await expect(photo).toHaveAttribute("src", /epping-longhorns\.jpg$/);
      // The picture wrapper must preserve the existing full-width crop.
      expect(await photo.evaluate(img => Math.abs(img.getBoundingClientRect().width - img.closest("figure").getBoundingClientRect().width))).toBeLessThan(1);
      await context.close();
    });
  }
}

test.describe("homepage community section", () => {
  test("the homepage explains community checks briefly and links to the full explanation", async ({ page }) => {
    await page.goto("/");
    const section = page.locator("#community");
    await expect(section.locator("h2")).toHaveText("Help keep the map right");
    await expect(section.locator(".community-points li")).toHaveCount(3);
    await expect(section.locator("a.cta-btn")).toHaveAttribute("href", "/contribute");
    // the visible FAQ answer and its JSON-LD say the same thing
    const faq = page.locator("#faq-correct");
    await expect(faq.locator("dt")).toContainText("Can I correct something that’s wrong?");
    const data = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
    const entries = (data["@graph"] || [data]).flatMap((node) => node.mainEntity || []);
    const entry = entries.find((q) => q.name === "Can I correct something that’s wrong?");
    expect(entry).toBeTruthy();
    expect((await faq.locator("dd").innerText()).replace(/\s+/g, " ").trim()).toBe(entry.acceptedAnswer.text);
  });
});

test.describe("contribute and community icons", () => {
  // Each item shows one icon picture that has loaded, and no two items share a picture.
  // Decorative icons are not announced: the card exposes no image role to assistive tech.
  async function expectOwnIconPerItem(page, items, count) {
    await expect(items).toHaveCount(count);
    for (const item of await items.all()) {
      await expect(item.locator("img.icon-art")).toHaveCount(1);
    }
    const icons = items.locator("img.icon-art");
    for (let index = 0; index < count; index += 1) {
      const icon = icons.nth(index);
      await icon.scrollIntoViewIfNeeded(); // pictures below the fold load lazily
      await expect(icon).toBeVisible();
      await expect.poll(() => icon.evaluate(img => (img.complete ? img.naturalWidth : 0))).toBeGreaterThan(0);
    }
    const sources = await icons.evaluateAll(imgs => imgs.map(img => img.currentSrc));
    expect(new Set(sources).size).toBe(count);
    await expect(items.getByRole("img")).toHaveCount(0);
  }

  test("every contribute card and community point shows its own icon", async ({ page }) => {
    await page.goto("/contribute");
    await expectOwnIconPerItem(page, page.locator("main .info-card"), 12);
    await page.goto("/");
    await expectOwnIconPerItem(page, page.locator("#community .community-points li"), 3);
  });

  test("contribute shows seven hero coins and ten badges, each a distinct loaded picture", async ({ page }) => {
    await page.goto("/contribute");
    async function expectDistinctLoaded(images, count) {
      await expect(images).toHaveCount(count);
      for (let index = 0; index < count; index += 1) {
        const image = images.nth(index);
        await image.scrollIntoViewIfNeeded(); // pictures below the fold load lazily
        await expect(image).toBeVisible();
        await expect.poll(() => image.evaluate(img => (img.complete ? img.naturalWidth : 0))).toBeGreaterThan(0);
      }
      const sources = await images.evaluateAll(imgs => imgs.map(img => img.currentSrc));
      expect(new Set(sources).size).toBe(count);
    }
    await expectDistinctLoaded(page.locator(".page-hero .coin-fan img"), 7);
    const badges = page.getByRole("region", { name: "Badges" });
    await expect(badges.getByRole("heading", { level: 3 })).toHaveCount(10);
    await expectDistinctLoaded(badges.locator("img"), 10);
    await expect(badges.getByRole("img")).toHaveCount(0); // decorative: the name and how-earned text are visible
    for (const width of [360, 320]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  });
});

// The form posted by the browser itself (no script): the page it lands on is the endpoint's own HTML.
for (const [state, status, answer, colorScheme] of [
  ["signed up", 200, { ok: true }, "light"],
  ["signed up", 200, { ok: true }, "dark"],
  ["refused", 400, { error: "Please enter a valid email address." }, "light"],
]) {
  const dark = colorScheme === "dark";
  test(`snapshot: homepage sign-up without JavaScript, ${state}${dark ? " (dark)" : ""}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, baseURL, colorScheme });
    const page = await context.newPage();
    try {
      // The dev server does not run the sign-up function, so the real handler answers in its place.
      await page.route("**/api/subscribe", async (route) => {
        const request = route.request();
        const { handler } = require("../../netlify/functions/subscribe.js");
        const event = { httpMethod: "POST", headers: await request.allHeaders(), body: request.postData() };
        // Signed up: the honeypot path answers as a success without any mail service.
        if (status === 200) event.body = event.body.replace("website=", "website=filled");
        const result = await handler(event, {});
        await route.fulfill({ status: result.statusCode, headers: result.headers, body: result.body });
      });
      await page.goto("/");
      await page.fill("#email", status === 200 ? "walker@example.com" : "not-an-email");
      await page.getByRole("button", { name: "Join the waiting list" }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(answer.ok ? "You’re signed up" : "Join the beta waiting list");
      if (answer.error) await expect(page.getByRole("alert")).toHaveText(answer.error);
      await expect(page.getByRole("link", { name: "Back to the homepage" })).toBeVisible();
      await expect(page).toHaveScreenshot(`homepage-signup-nojs-${state.replace(" ", "-")}${dark ? "-dark" : ""}.png`, { fullPage: true });
    } finally {
      await context.close();
    }
  });
}
