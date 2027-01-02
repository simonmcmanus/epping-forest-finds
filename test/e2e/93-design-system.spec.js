// @ts-check
const { test, expect } = require("@playwright/test");

const SECTIONS = [
  "Spacing", "Colours", "Typography", "Radii and shadows", "Motion", "Main navigation bar", "Search", "Report forms",
  "Settings rows", "Banners and notices", "The journey", "Celebrations", "Community screen",
  "Panel header", "Section tabs", "Nearby tile", "Walk tile", "Buttons", "Sheets and modals", "Tree photos and camera",
];

/** Every demo is drawn: the guide loads the icon inventory and a sandboxed stage, which is slow on a loaded runner. */
const ready = (page) => expect(page.locator("html[data-ds-ready]")).toBeAttached({ timeout: 20000 });

/** What a walker would see once each celebration has run, keyed by the accessible name of its Play button. */
const SHOWS = {
  "New badge card": ".badge-moment-card", "Rank-up card": ".badge-moment-coin", "Plaque collection card": ".badge-moment-card",
  "Patch cleared card": ".badge-moment-card", "Coin chip flying to the nav pill": "#navPoints:not([hidden])",
  "Big adventure reward": "#navPoints:not([hidden])", "Row reward on Nearby": ".community-thanks", "Walk stop reached": ".walk-stop-num",
  "Walk complete": ".walk-complete-title", "You've arrived": ".arrival-line span", "Badge close look": ".badge-look-overlay",
};

async function open(page, scheme) {
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto("/design-system/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // Demos are drawn by script; wait for the last section's real components.
  await ready(page);
  await page.evaluate(() => document.fonts && document.fonts.ready);
}

test.describe("Design system page", () => {
  test("shows a heading for every foundation and component section", async ({ page }) => {
    await open(page, "light");
    for (const name of SECTIONS) {
      // The guide's own section headings (demos draw the app's panel titles as h2 too).
      await expect(page.locator(".ds-main > section > h2").getByText(name, { exact: true })).toBeAttached();
    }
  });

  test("keeps the section tab labels on one line", async ({ page }) => {
    await open(page, "light");
    const tab = page.locator(".town-tab", { hasText: "Places" }).first();
    await tab.scrollIntoViewIfNeeded();
    const { height, lineHeight } = await tab.evaluate((el) => ({ height: el.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.5 }));
    // One line of text plus its padding: well under two lines' worth on top of the line itself.
    expect(height).toBeLessThan(lineHeight * 2.5);
  });

  test("the theme buttons switch the page between light and dark", async ({ page }) => {
    await open(page, "light");
    const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const light = page.getByRole("button", { name: "Light", exact: true });
    const dark = page.getByRole("button", { name: "Dark", exact: true });
    await light.click();
    await expect(light).toHaveAttribute("aria-pressed", "true");
    const lightBg = await background();
    await dark.click();
    await expect(dark).toHaveAttribute("aria-pressed", "true");
    await expect(light).toHaveAttribute("aria-pressed", "false");
    expect(await background()).not.toBe(lightBg);
  });

  test("a section shows one example until it is opened, and a deep link opens it", async ({ page }) => {
    await open(page, "light");
    const toggle = page.getByRole("button", { name: "Section tabs", exact: true });
    const demos = page.locator("#section-tabs .ds-demo");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(demos.first()).toBeVisible();
    await expect(demos.nth(1)).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(demos.nth(1)).toBeVisible();
    await page.getByRole("button", { name: "Collapse all" }).click();
    await expect(demos.nth(1)).toBeHidden();
    await page.goto("/design-system/#nearby-tile");
    await ready(page);
    await expect(page.getByRole("button", { name: "Nearby tile", exact: true })).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#nearby-tile .ds-demo").nth(1)).toBeVisible();
    await page.getByRole("button", { name: "Collapse all" }).click();
    await page.locator("#nearby-tile").getByRole("button", { name: /Show all \d+ variants/ }).click();
    await expect(page.locator("#nearby-tile .ds-demo").nth(1)).toBeVisible();
    await page.getByRole("button", { name: "Expand all" }).click();
    await expect(demos.nth(1)).toBeVisible();
  });

  test("the URL hash records the section in view and the open sections, and a refresh returns there", async ({ page }) => {
    await open(page, "light");
    await page.getByRole("button", { name: "Section tabs", exact: true }).click();
    await page.getByRole("button", { name: "Nearby tile", exact: true }).click();
    await page.evaluate(() => window.scrollTo(0, document.getElementById("walk-tile").getBoundingClientRect().top + window.scrollY + 150));
    await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/^#walk-tile&open=section-tabs,nearby-tile&y=\d+$/);
    const walkTop = () => page.evaluate(() => Math.round(document.getElementById("walk-tile").getBoundingClientRect().top));
    const before = await walkTop();
    const historyLength = await page.evaluate(() => history.length);
    await page.reload();
    await ready(page);
    await expect(page.getByRole("button", { name: "Section tabs", exact: true })).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("button", { name: "Nearby tile", exact: true })).toHaveAttribute("aria-expanded", "true");
    await expect.poll(walkTop).toBeGreaterThan(before - 3);
    expect(await walkTop()).toBeLessThan(before + 3);
    // A second refresh must not drift.
    await page.reload();
    await ready(page);
    await expect.poll(walkTop).toBeGreaterThan(before - 3);
    expect(await walkTop()).toBeLessThan(before + 3);
    expect(await page.evaluate(() => history.length)).toBe(historyLength);
    await page.getByRole("button", { name: "Collapse all" }).click();
    await expect.poll(() => page.evaluate(() => location.hash)).not.toContain("open=");
  });

  test("the Icons section opens from #icons and shows a known icon on both panels with where it is used", async ({ page }) => {
    await page.goto("/design-system/#icons");
    await ready(page);
    await expect(page.getByRole("button", { name: "Icons", exact: true })).toHaveAttribute("aria-expanded", "true");
    const group = page.getByRole("heading", { level: 3, name: /^Status and rewards/ });
    await expect(group).toBeVisible();
    await expect(page.locator("#icons .ds-icon-where", { hasText: "points coin beside every +N chip" })).toBeVisible();
    const card = page.locator('#icons .ds-icon-card[data-icon="data/icons/tick.png"]');
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator(".ds-icon-panel")).toHaveCount(2);
    await expect(card.locator("img").first()).toBeVisible();
    await expect.poll(() => card.locator("img").first().evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
    await expect(card).toContainText("Used in");
    // An inline SVG renders as markup, with its source file and where it is used.
    const rail = page.locator('#icons .ds-icon-card[data-icon="rail-chevron"]');
    await rail.scrollIntoViewIfNeeded();
    await expect(rail.locator(".ds-icon-panel svg")).toHaveCount(2);
    await expect(rail).toContainText("js/app.js");
    await expect(rail).toContainText("Nearby category chip");
  });

  test("Motion lists every duration token and Colours files the error and tint tokens by role", async ({ page }) => {
    await open(page, "light");
    await page.getByRole("button", { name: "Expand all" }).click();
    for (const token of ["fast", "base", "slow", "screen", "spin", "shimmer", "attention"]) {
      await expect(page.locator(`#motion .ds-motion-row [data-play="--motion-${token}"]`)).toBeVisible();
    }
    const group = (title) => page.locator("#colours .ds-demo", { has: page.getByRole("heading", { level: 3, name: title }) });
    await expect(group(/^Status/).getByText("--error-ink", { exact: true })).toBeVisible();
    await expect(group(/^Surface/).getByText("--disc-idle", { exact: true })).toBeVisible();
    await expect(group(/^Ink and lines/).getByText("--disabled-line", { exact: true })).toBeVisible();
    await expect(group(/^Walk map/).getByText("--walk-route", { exact: true })).toBeVisible();
  });

  // ---- Finding things ---------------------------------------------------------------------------------------------

  /** The contents, as the reader sees it at this width: the sidebar, or the menu opened from the header button. */
  async function contents(page) {
    const menu = page.getByRole("button", { name: /^Contents/ });
    if (await menu.isVisible()) await menu.click();
    return page.getByRole("navigation", { name: "Contents" });
  }

  test("searching by name or class narrows the contents, and Enter opens the first match", async ({ page }) => {
    await open(page, "light");
    const nav = await contents(page);
    const search = nav.getByRole("searchbox", { name: "Find a component" });
    await search.fill("settings");
    await expect(nav.getByRole("link", { name: /Settings rows/ })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Spacing" })).toBeHidden();
    await expect(nav.getByRole("heading", { name: "Foundations" })).toBeHidden();
    await search.fill(".walk-progress-ring");
    await expect(nav.getByRole("link", { name: /Walk tile/ })).toContainText(".walk-progress-ring");
    await expect(nav.getByRole("link", { name: /Settings rows/ })).toBeHidden();
    await search.fill("zzzz");
    await expect(nav.getByRole("status")).toContainText("Nothing matches");
    await search.fill(".walk-progress-ring");
    await search.press("Enter");
    await expect.poll(() => page.locator("#walk-tile").evaluate((el) => Math.abs(el.getBoundingClientRect().top))).toBeLessThan(300);
    await expect.poll(() => page.evaluate(() => location.hash)).toContain("#walk-tile");
  });

  test("the contents marks the section on screen", async ({ page }) => {
    await open(page, "light");
    await page.evaluate(() => document.getElementById("buttons").scrollIntoView());
    const nav = await contents(page);
    await expect(nav.locator("a[aria-current]")).toHaveText("Buttons");
  });

  test("on a phone the contents is a menu that closes on a choice or Escape", async ({ page, isMobile }) => {
    test.skip(!isMobile, "wide screens show the contents as a sidebar");
    await open(page, "light");
    const button = page.getByRole("button", { name: /^Contents/ });
    const nav = page.getByRole("navigation", { name: "Contents" });
    await expect(nav).toBeHidden();
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(nav.getByRole("searchbox")).toBeFocused();
    const link = nav.getByRole("link", { name: "Sources row" });
    expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Escape");
    await expect(nav).toBeHidden();
    await expect(button).toBeFocused();
    await button.click();
    await link.click();
    await expect(nav).toBeHidden();
    await expect(button).toContainText("Sources row");
  });

  // ---- Screens and gamification -----------------------------------------------------------------------------------

  test("every screen the guide borrows from the app is drawn, and the journey lists the app's ranks and badges", async ({ page }) => {
    await open(page, "light");
    await expect(page.locator("[data-ds-failed]")).toHaveCount(0);
    await expect(page.locator("#settings").getByRole("heading", { name: "Walking radius" })).toBeAttached();
    await expect(page.locator("#community-screen .community-log-item")).toHaveCount(3);
    const journey = page.locator("#journey");
    await expect(journey).toContainText("Master of the Forest");
    await expect(journey).toContainText("From 1000 total");
    await expect(journey).toContainText("Week streak");
    await expect(journey).toContainText("Plaque completist");
  });

  /** Everything a demo could leave behind on this origin. */
  const stored = (page) => page.evaluate(async () => ({
    local: Object.entries(localStorage).sort(),
    session: Object.entries(sessionStorage).sort(),
    cookie: document.cookie,
    databases: indexedDB.databases ? (await indexedDB.databases()).map((db) => db.name).sort() : [],
  }));

  test("the guide shows the shared banners, chips, headings, loading and empty states", async ({ page }) => {
    await open(page, "light");
    await page.getByRole("button", { name: "Expand all" }).click();
    const banners = page.locator("#banners .update-banner");
    const savedTick = page.locator("#banners .corner-tick");
    await expect(savedTick).toBeVisible();
    await expect(savedTick).toHaveText("Saved for offline");
    await expect(banners.getByText("Update ready")).toBeVisible();
    await expect(page.locator("#filters .chip", { hasText: "Base chip" })).toBeVisible();
    await expect(page.locator("#headings .section-heading")).toHaveCSS("text-transform", "uppercase");
    await expect(page.locator("#states .skel").first()).toHaveCSS("background-image", /linear-gradient/);
    await expect(page.locator("#states .walks-skeleton")).toBeAttached();
    await expect(page.locator("#states .walks-empty")).toBeVisible();
    await expect(page.locator("#sheets-modals .badge-moment-card .onboarding-close")).toBeVisible();
    const modes = '#settings input[name="settingsMap3d"]';
    await expect(page.locator(modes)).toHaveCount(3);
    await expect(page.locator(`${modes}[value="auto"]`)).toBeChecked();
    await expect(page.locator(`${modes}[value="always"]`)).toBeAttached();
    await expect(page.locator(`${modes}[value="off"]`)).toBeAttached();
    await expect(page.locator("[data-ds-failed]")).toHaveCount(0);
  });

  test("the Nearby loading demos draw their shimmering placeholder lines", async ({ page }) => {
    await open(page, "light");
    await page.getByRole("button", { name: "Expand all" }).click();
    for (const name of ["Loading: Nearby skeleton", "Loading: finding your location", "Loading: finding your location, still looking"]) {
      const demo = page.locator("#states .ds-demo", { has: page.getByRole("heading", { level: 3, name, exact: true }) });
      const lines = demo.locator(".nearby-skel-list .nearby-skel-line");
      expect(await lines.count(), name).toBeGreaterThan(0);
      for (const line of await lines.all()) await expect(line, name).toHaveCSS("background-image", /linear-gradient/);
    }
  });

  test("playing every celebration runs it and leaves storage untouched and the server uncalled", async ({ page }) => {
    test.setTimeout(120000);
    // A walker's real record, there before the guide is opened: neither opening it nor playing may add to or change it.
    const record = JSON.stringify({ points: 7, verified: 7, confirmed: 0, generatedAt: 1 });
    await page.addInitScript((value) => { if (window.top === window) localStorage.setItem("ff-community-score-v1", value); }, record);
    await open(page, "light");
    const before = await stored(page);
    expect(Object.fromEntries(before.local)["ff-community-score-v1"]).toBe(record);
    expect(before.local.map(([key]) => key).filter((key) => /^ff-(community|features)/.test(key))).toEqual(["ff-community-score-v1"]);
    const calls = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (request.method() !== "GET" || pathname.startsWith("/api/") || pathname.startsWith("/.netlify/")) calls.push(`${request.method()} ${pathname}`);
    });
    await page.getByRole("button", { name: "Expand all" }).click();
    const buttons = page.locator("#celebrations [data-celebrate]");
    const count = await buttons.count();
    expect(count).toBeGreaterThanOrEqual(11);
    const player = page.locator("dialog.ds-player");
    const stage = page.frameLocator("dialog.ds-player iframe");
    for (let i = 0; i < count; i += 1) {
      const title = await buttons.nth(i).getAttribute("data-title");
      await buttons.nth(i).click();
      await expect(player).toBeVisible();
      await expect(stage.locator("html[data-stage=ready]"), title).toBeAttached();
      await expect.soft(stage.locator(SHOWS[title]).first(), title).toBeVisible();
      if (title === "Coin chip flying to the nav pill") await expect(stage.locator("#navPoints .nav-points-num")).toHaveText("13");
      await player.getByRole("button", { name: "Close" }).click();
      await expect(player).toBeHidden();
    }
    expect(await stored(page)).toEqual(before);
    expect(calls).toEqual([]);
  });

  test("nothing tapped or run inside a celebration leaves the sandbox or touches the walker's storage", async ({ page, context }) => {
    const record = JSON.stringify({ points: 7, verified: 7, confirmed: 0, generatedAt: 1 });
    await page.addInitScript((value) => { if (window.top === window) localStorage.setItem("ff-community-score-v1", value); }, record);
    await open(page, "light");
    const before = await stored(page);
    await page.locator("#celebrations").getByRole("button", { name: "Play: Coin chip flying to the nav pill" }).click();
    const iframe = page.locator("dialog.ds-player iframe");
    const stage = page.frameLocator("dialog.ds-player iframe");
    await expect(stage.locator("html[data-stage=ready]")).toBeAttached();
    const frame = await (await iframe.elementHandle()).contentFrame();
    const url = frame.url();
    const popups = [];
    context.on("page", (popup) => popups.push(popup.url()));
    // A navigation is requested at once, so a short wait that sees none proves the stage stayed put.
    const navigated = page.waitForRequest((request) => request.isNavigationRequest(), { timeout: 2000 }).then((request) => request.url(), () => null);
    const nav = stage.locator(".ds-stage-nav");
    await nav.getByText("Settings", { exact: true }).click();
    await nav.getByText("Explore", { exact: true }).click();
    // The other ways app code could leave: script navigation, a new window and a form. (Skipped quietly if a tap already left.)
    await frame.evaluate(() => {
      window.open("/community");
      const form = document.body.appendChild(document.createElement("form"));
      form.action = "/settings";
      form.requestSubmit();
      form.submit();
      location.assign("/nearby");
    }).catch(() => {});
    expect(await navigated).toBeNull();
    expect(popups).toEqual([]);
    expect(frame.url()).toBe(url);
    await expect(stage.locator("html[data-stage=ready]")).toBeAttached();
    expect(await stored(page)).toEqual(before);
  });

  test("a celebration respects reduced motion as the app does", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "light");
    await page.locator("#celebrations").getByRole("button", { name: "Play: Coin chip flying to the nav pill" }).click();
    const stage = page.frameLocator("dialog.ds-player iframe");
    await expect(stage.locator("#navPoints .nav-points-num")).toHaveText("13");
    await expect(stage.locator(".points-hud-chip, .nav-points-piece")).toHaveCount(0);
  });

  /** Plays one celebration and waits until the walker would see it, with its pictures loaded. */
  async function playCelebration(page, title) {
    await page.locator("#celebrations").getByRole("button", { name: `Play: ${title}` }).click();
    const player = page.locator("dialog.ds-player");
    await expect(player).toBeVisible();
    const stage = page.frameLocator("dialog.ds-player iframe");
    await expect(stage.locator("html[data-stage=ready]")).toBeAttached();
    await expect(stage.locator(SHOWS[title]).first()).toBeVisible();
    await expect.poll(() => stage.locator("body").evaluate(() => [...document.images].every((img) => img.complete))).toBe(true);
    return stage;
  }

  for (const scheme of ["light", "dark"]) {
    const suffix = scheme === "dark" ? "-dark" : "";

    test(`snapshot: design system contents search results, ${scheme}`, async ({ page }) => {
      await open(page, scheme);
      const nav = await contents(page);
      await nav.getByRole("searchbox").fill(".walk-chip");
      await expect(nav.getByRole("status")).toHaveText(/^\d+ match(es)?$/);
      await expect(nav.getByRole("link", { name: "Spacing" })).toBeHidden();
      await expect(page).toHaveScreenshot(`design-system-contents-search${suffix}.png`);
    });

    test(`snapshot: design system contents menu, ${scheme}`, async ({ page, isMobile }) => {
      test.skip(!isMobile, "the menu only exists on a phone; the desktop sidebar is in the search snapshot");
      await open(page, scheme);
      const nav = await contents(page);
      await expect(page.getByRole("button", { name: /^Contents/ })).toHaveAttribute("aria-expanded", "true");
      await expect(nav.getByRole("searchbox")).toBeFocused();
      await expect(page).toHaveScreenshot(`design-system-contents-menu${suffix}.png`);
    });

    test(`snapshot: design system celebration player, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, scheme);
      const stage = await playCelebration(page, "New badge card");
      await expect(stage.getByRole("button", { name: "Keep exploring" })).toBeVisible();
      await expect(page).toHaveScreenshot(`design-system-celebration-player${suffix}.png`);
    });
  }

  for (const title of Object.keys(SHOWS).filter((name) => name !== "New badge card")) {
    const slug = title.toLowerCase().replace(/[^a-z]+/g, "-");
    test(`snapshot: design system celebration, ${title}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page, "light");
      const stage = await playCelebration(page, title);
      if (title === "Coin chip flying to the nav pill") await expect(stage.locator("#navPoints .nav-points-num")).toHaveText("13");
      await expect(page).toHaveScreenshot(`design-system-celebration-${slug}.png`);
    });
  }

  test("snapshot: design system contents search with no results", async ({ page }) => {
    await open(page, "light");
    const nav = await contents(page);
    await nav.getByRole("searchbox").fill("zzzz");
    await expect(nav.getByRole("status")).toContainText("Nothing matches");
    await expect(page).toHaveScreenshot("design-system-contents-no-results.png");
  });

  test("snapshot: design system demo that could not run", async ({ page }) => {
    await page.route("**/data/walks.json", (route) => route.fulfill({ status: 404, body: "" }));
    await open(page, "light");
    await page.locator("#celebrations").getByRole("button", { name: "Play: Walk stop reached" }).click();
    await expect(page.frameLocator("dialog.ds-player iframe").getByRole("alert")).toContainText("This demo could not run here");
    await expect(page).toHaveScreenshot("design-system-demo-failed.png");
  });

  test("snapshot: design system screens when the sandbox does not start", async ({ page }) => {
    await page.route("**/design-system/stage.js", (route) => route.fulfill({ contentType: "text/javascript", body: 'document.documentElement.dataset.stage = "error";' }));
    await open(page, "light");
    await expect(page.locator("#settings [data-ds-failed]")).toContainText("could not be drawn here: the sandbox did not start");
    await expect(page.locator("#journey")).toContainText("The sandbox did not start");
    await page.addStyleTag({ content: ".ds-top { position: static !important; }" });
    await expect(page.locator("#settings")).toHaveScreenshot("design-system-settings-not-drawn.png");
    await expect(page.locator("#journey")).toHaveScreenshot("design-system-journey-not-drawn.png");
  });

  test("snapshot: design system guide at rest", async ({ page }) => {
    await open(page, "light");
    await expect(page.locator("#ds-toc a[aria-current]")).toHaveCount(0);
    await expect(page).toHaveScreenshot("design-system-at-rest.png");
  });

  test("snapshot: design system guide scrolled to a section", async ({ page }) => {
    await open(page, "light");
    await page.evaluate(() => document.getElementById("buttons").scrollIntoView());
    await expect(page.locator("#ds-toc a[aria-current]")).toHaveText("Buttons");
    await expect(page).toHaveScreenshot("design-system-at-section.png");
  });

  const SNAPSHOT_SECTIONS = [
    "spacing", "colours", "typography", "radii-shadows", "motion", "panel-header", "section-tabs", "nearby-tile",
    "walk-tile", "stats", "filters", "buttons", "sheets-modals", "headings", "list-cta", "shields-badges", "icons", "states", "coins-to-earn", "ahead-hint",
    "nav-bar", "search", "forms", "settings", "banners", "journey", "celebrations", "community-screen", "tree-photos",
  ];
  for (const scheme of ["light", "dark"]) {
    for (const id of SNAPSHOT_SECTIONS) {
      test(`snapshot: design system sections, ${scheme}, ${id}`, async ({ page }) => {
        await open(page, scheme);
        await page.getByRole("button", { name: scheme === "dark" ? "Dark" : "Light", exact: true }).click();
        await ready(page);
        await page.getByRole("button", { name: "Expand all" }).click();
        const section = page.locator(`#${id}`);
        await section.scrollIntoViewIfNeeded();
        // The sticky header would otherwise be painted across the middle of a section taller than the screen.
        await page.addStyleTag({ content: ".ds-top { position: static !important; }" });
        await expect(section).toHaveScreenshot(`design-system-${id}-${scheme}.png`);
      });
    }
  }
});
