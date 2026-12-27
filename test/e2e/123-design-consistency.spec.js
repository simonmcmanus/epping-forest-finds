/**
 * One look for buttons, chips, headings, placeholders, empty screens and confetti (spec/spec.md "Design system page").
 */
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle, setup } = require("./helpers");

async function open(page, urlPath) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, urlPath);
  await waitForUiToSettle(page);
}

const look = (locator) => locator.evaluate((el) => {
  const style = getComputedStyle(el);
  return { radius: style.borderTopLeftRadius, weight: style.fontWeight, fill: style.backgroundColor, height: el.getBoundingClientRect().height };
});

// What a declaration resolves to on this page, so the expectations follow the tokens rather than repeating them.
const resolved = (page, property, value) => page.evaluate(([name, wanted]) => {
  const probe = document.createElement("i");
  probe.style.setProperty(name, wanted);
  document.body.append(probe);
  const out = getComputedStyle(probe).getPropertyValue(name);
  probe.remove();
  return out;
}, [property, value]);
const chipRadius = (page) => resolved(page, "border-top-left-radius", "var(--stat-chip-radius)");

async function expectButton(page, locator, fill) {
  const actual = await look(locator);
  const shared = await page.evaluate(() => {
    const probe = document.createElement("button");
    probe.className = "button";
    document.body.append(probe);
    const style = getComputedStyle(probe);
    const out = { radius: style.borderTopLeftRadius, weight: style.fontWeight };
    probe.remove();
    return out;
  });
  expect({ radius: actual.radius, weight: actual.weight }).toEqual(shared);
  expect(actual.radius).not.toBe(await chipRadius(page));
  expect(actual.height).toBeGreaterThanOrEqual(44);
  expect(actual.fill).toBe(await resolved(page, "background-color", fill));
}

test.describe("one button style", () => {
  test("a walk's Start button is gold and its figures are square chips", async ({ page }) => {
    await open(page, "/walks/loughton-pub-crawl");
    const detail = page.locator("#inspectorBody .walk-detail");
    await expect(detail).toBeVisible();
    await expectButton(page, detail.locator("[data-walk-start]"), "var(--cta)");
    expect((await look(detail.locator(".walk-chip").first())).radius).toBe(await chipRadius(page));
  });

  test("Settings actions are ghost buttons", async ({ page }) => {
    await open(page, "/settings");
    await expectButton(page, page.locator("#settingsMapSetupButton"), "transparent");
  });
});

test.describe("empty screens share one layout", () => {
  async function expectEmpty(box, title, hint) {
    await expect(box.locator(".empty-state-title")).toHaveText(title);
    await expect(box.locator(".empty-state-hint")).toContainText(hint);
    const icon = box.locator(".empty-state-icon img");
    await expect(icon).toHaveAttribute("src", /epping-forest-sign/);
    const size = await icon.boundingBox();
    expect([Math.round(size.width), Math.round(size.height)]).toEqual([64, 64]);
    await expect(box).toHaveCSS("border-top-style", "none");
    await expect(box).toHaveCSS("text-align", "center");
  }

  test("a search with no matches", async ({ page }) => {
    await open(page, "/app");
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "zzzznothing");
    const box = page.locator("#mapSearchResults .empty-state");
    await expectEmpty(box, "No matches", "Nothing on the map matches “zzzznothing”.");
    await expect(box.getByRole("link", { name: "Browse by town" })).toBeVisible();
  });

  test("Community with no reports, under square headings", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-walk-progress-v1", JSON.stringify({ "loughton-pub-crawl": { reached: [0], startedAt: 1, completedAt: null } })));
    await open(page, "/community");
    await expectEmpty(page.locator("#communityLog .empty-state"), "No reports yet", "Help check");
    const heading = page.getByRole("heading", { name: "Your walks" });
    await expect(heading).toHaveCSS("text-transform", "uppercase");
    const shared = await page.evaluate(() => {
      const probe = document.createElement("h3");
      probe.className = "detail-section-heading";
      document.body.append(probe);
      const size = getComputedStyle(probe).fontSize;
      probe.remove();
      return size;
    });
    await expect(heading).toHaveCSS("font-size", shared);
  });
});

for (const theme of ["light", "dark"]) {
  test(`walk confetti uses the reward and forest tones with a near-white piece, ${theme} theme`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem("ff-theme", value), theme);
    await open(page, "/app");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const { confetti, tones } = await page.evaluate(() => {
      const resolve = (value) => { const probe = document.createElement("i"); probe.style.color = value; document.body.append(probe); const out = getComputedStyle(probe).color; probe.remove(); return out; };
      return { confetti: confettiColours().map(resolve), tones: ["--c-reward", "--forest", "--verified-green", "--on-fill"].map((name) => resolve(`var(${name})`)) };
    });
    expect(Math.min(...confetti[3].match(/\d+/g).slice(0, 3).map(Number)), `the pale piece is light: ${confetti[3]}`).toBeGreaterThanOrEqual(200);
    expect(confetti).toEqual(tones);
  });
}

test("Back to the walk has the same square corner as the other chips", async ({ page }) => {
  await open(page, "/app");
  const radius = await page.evaluate(() => {
    const probe = document.createElement("button");
    probe.className = "walk-back-button";
    document.body.append(probe);
    const out = getComputedStyle(probe).borderTopLeftRadius;
    probe.remove();
    return out;
  });
  expect(radius).toBe(await chipRadius(page));
});

test.describe("rounded text buttons are square like the chips", () => {
  const expectSquare = async (page, locator) => expect((await look(locator)).radius).toBe(await chipRadius(page));

  test("Back to route", async ({ page }) => {
    await open(page, "/app");
    // The button is always on the map and takes its own state back on the next frame: put it in its route shape and
    // read it in the same step.
    const radius = await page.evaluate(() => {
      setRecentreMapButtonLabel(true);
      els.recentreMapButton.hidden = false;
      return getComputedStyle(els.recentreMapButton).borderTopLeftRadius;
    });
    expect(radius).toBe(await chipRadius(page));
  });

  test("Something missing from here?", async ({ page }) => {
    await setup(page);
    await expectSquare(page, page.getByRole("button", { name: "Something missing from here?" }));
  });

  test("the tree guide's Explore and Close, and the photo viewer's buttons", async ({ page }) => {
    await page.route("**/api/community/overlay", (route) => route.abort("failed"));
    await setup(page, "/nearby#tree=r20647");
    const guide = page.locator("#inspectorBody .tree-guide");
    const toggle = guide.locator("> summary .tree-guide-toggle");
    await expectSquare(page, toggle);
    await toggle.click();
    await expect(guide).not.toHaveClass(/tree-guide-moving/);
    await expectSquare(page, toggle);
    await guide.locator('.tree-guide-row-btn[data-photo="bark"]').click();
    const viewer = page.locator(".tree-guide-viewer");
    await expectSquare(page, viewer.getByRole("button", { name: "Close" }));
    await expectSquare(page, viewer.locator(".tree-guide-viewer-other:visible").first());
  });
});

test("Community's sign-in is the shared gold button, across the panel", async ({ page }) => {
  await page.route("**/api/auth/me", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ signedIn: false }) }));
  await open(page, "/community");
  const signIn = page.getByRole("link", { name: /^Sign in to take your/ });
  await expectButton(page, signIn, "var(--cta)");
  await expect(signIn).toHaveCSS("color", await resolved(page, "color", "var(--cta-ink)"));
  const [button, line] = await Promise.all([signIn.boundingBox(), page.locator("#communityAccount [data-account=line]").boundingBox()]);
  expect(Math.round(button.width)).toBe(Math.round(line.width));
});

test("the Getting to the start heading adds no space of its own inside its card", async ({ page }) => {
  await open(page, "/app");
  const margin = await page.evaluate(() => {
    const holder = document.createElement("div");
    holder.innerHTML = walkStartCardMarkup({ start: { name: "Loughton station" } }, "", (text) => text);
    document.body.append(holder);
    const out = getComputedStyle(holder.querySelector(".detail-section-heading")).margin;
    holder.remove();
    return out;
  });
  expect(margin.split(" ").map(parseFloat).filter(Boolean)).toEqual([]);
});

test("Community placeholders shimmer in the same tints as Nearby's", async ({ page }) => {
  await open(page, "/app");
  const [community, nearby] = await page.evaluate(() => ["community-skel-text", "nearby-skel-line skel"].map((className) => {
    const probe = document.createElement("span");
    probe.className = className;
    document.body.append(probe);
    const image = getComputedStyle(probe).backgroundImage;
    probe.remove();
    return image;
  }));
  expect(community).toBe(nearby);
});
