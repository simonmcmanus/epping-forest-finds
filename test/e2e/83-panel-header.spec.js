// @ts-check
// Every inspector panel wears the same header: Nearby, Places, Walks, a town sheet, a walk and a place share one set of
// paddings, the icon is centred in the header and the title and subtitle end at the icon's foot (spec/spec-data-rendering.md "Panel header").
const { test, expect } = require("@playwright/test");
const { skipOnboarding, mockCowApi, gotoAndWaitForMap, waitForUiToSettle } = require("./helpers");

async function open(page, urlPath) {
  await skipOnboarding(page);
  await mockCowApi(page);
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
  await page.route("**/api/features**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ community: true }) }));
  await gotoAndWaitForMap(page, urlPath);
  await page.waitForFunction(() => loadedTowns() && loadedWalks());
  await waitForUiToSettle(page);
}

const PANELS = [
  ["Nearby", "/nearby", null],
  ["Places", "/places/", null],
  ["a town sheet", "/places/epping/nearby/", null],
  ["Walks in a town", "/places/loughton/walks/", null],
  ["All walks", "/walks", null],
  ["a walk", "/walks/save-the-forest", null],
  ["a place", "/places/loughton/walks/", () => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((place) => placeTitle(place) === "Carpenters Arms"))), ".place-detail"],
  ["a tree", "/nearby", () => { const tree = findTreeByHashKey("r17338"); state.selected = { type: "tree", item: tree }; showTreeDetails(tree, distanceFromUser(tree), "Tree record"); }, ".tree-detail"],
  ["a town's category page", "/places/loughton/pubs/", null, null],
  ["Settings", "/settings", null],
];

function measureHeader() {
  const header = document.querySelector(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section");
  const css = getComputedStyle(header);
  const box = (node) => (node ? node.getBoundingClientRect() : null);
  const icon = box(header.querySelector(".inspector-title-emoji:not([hidden])"));
  const title = box(header.querySelector("#inspectorTitle"));
  const type = header.querySelector("#inspectorType");
  const subtitle = type && type.getClientRects().length ? box(type) : null;
  const head = header.getBoundingClientRect();
  const sign = header.querySelector(".title-sign, .town-sheet-icon .app-icon");
  const signBox = sign ? sign.getBoundingClientRect() : null;
  const kids = [...header.querySelectorAll("#inspectorTitle, .inspector-title-emoji:not([hidden])")].map((n) => n.getBoundingClientRect());
  const rail = document.querySelector(".inspector-screen:not(.inspector-screen-ghost) .filter-rail");
  return {
    townSheet: Boolean(header.querySelector(".town-sheet-icon")),
    signSize: signBox && !header.querySelector(".title-board") ? Math.round(signBox.width) : null,
    subtitleText: type && type.getClientRects().length ? type.textContent.trim() : "",
    headerClipped: kids.some((k) => k.top < head.top - 1 || k.bottom > head.bottom + 1) || Boolean(rail && rail.getBoundingClientRect().top < head.bottom - 1),
    paddingLeft: parseFloat(css.paddingLeft),
    paddingTop: parseFloat(css.paddingTop),
    paddingBottom: parseFloat(css.paddingBottom),
    iconCentre: icon ? icon.top + icon.height / 2 : null,
    textCentre: (title.top + (subtitle ? subtitle.bottom : title.bottom)) / 2,
    hasSignOut: Boolean(header.querySelector(".community-signout:not([hidden])")),
    subtitleBottom: subtitle ? subtitle.bottom : null,
    pictureBottom: (() => { const pic = header.querySelector(".inspector-title-emoji:not([hidden]) .app-icon, .inspector-title-emoji:not([hidden]) img"); if (!pic) return null; const r = pic.getBoundingClientRect(); return pic.classList.contains("title-board") ? r.bottom - r.height * 26 / 256 : r.bottom; })(),
    iconLeft: icon ? icon.left - head.left : null,
    titleLeftGap: icon ? title.left - icon.right : null,
  };
}

test.describe("panel header", () => {
  for (const [label, path, act, shown] of PANELS) {
    test(`${label} uses the shared header spacing and ends its subtitle at the foot of its icon`, async ({ page }) => {
      await open(page, path);
      if (act) {
        await page.evaluate(act);
        await expect(page.locator(`.inspector-screen:not(.inspector-screen-ghost) ${shown}`)).toBeVisible();
        await waitForUiToSettle(page);
      }
      await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
      const m = await page.evaluate(measureHeader);
      if (m.subtitleText && !m.hasSignOut) {
        expect(Math.abs(m.subtitleBottom - m.pictureBottom), "the subtitle's bottom (its last line's box) meets the picture's bottom edge").toBeLessThanOrEqual(1);
      } else {
        expect(Math.abs(m.iconCentre - m.textCentre), "with no subtitle the title is centred on the icon").toBeLessThanOrEqual(1.5);
      }
      expect(m.paddingLeft, "left padding is the small spacing step").toBe(8);
      expect(m.paddingTop, "top padding is the small spacing step").toBe(8);
      expect(m.paddingBottom, "bottom padding is the small spacing step").toBe(8);
      expect(m.iconLeft, "the icon sits at the left padding").toBe(8);
      expect(m.titleLeftGap, "the title sits half a medium step from the icon").toBe(6);
      if (m.signSize != null) expect(m.signSize, "every header sign is the same size as the walk badge").toBe(84);
      if (m.townSheet) expect(m.subtitleText, "a town sheet carries its one-line tagline").not.toBe("");
      expect(m.headerClipped, "the header is not cut off by what follows it").toBe(false);
    });
  }

  test("a long title and subtitle grow the header by the text's own height and keep the icon centred", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 700 });
    await open(page, "/nearby");
    await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
    const m = await page.evaluate(() => {
      const header = document.querySelector(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section");
      header.querySelector("#inspectorTitle").textContent = "A very long title that wraps onto a second line";
      header.querySelector("#inspectorType").textContent = "A long subtitle that wraps onto a second line at this width";
      const head = header.getBoundingClientRect();
      const copy = header.querySelector(".inspector-title-copy").getBoundingClientRect();
      const icon = header.querySelector(".inspector-title-emoji").getBoundingClientRect();
      return { height: head.height, copyHeight: copy.height, iconCentre: icon.top + icon.height / 2 - head.top, copyBottom: copy.bottom - head.top, iconBottom: icon.bottom - head.top };
    });
    expect(m.height, "the header is only the text's height plus its padding").toBeLessThanOrEqual(m.copyHeight + 17);
    expect(Math.abs(m.copyBottom - m.iconBottom) <= 1 || m.copyHeight > 84, "the copy still ends at the icon's foot unless the text is taller than the icon").toBe(true);
  });

  test("every header has the same icon size and height", async ({ page }) => {
    const sizes = [];
    for (const [label, path] of [["Nearby", "/nearby"], ["a town sheet", "/places/epping/nearby/"], ["a walk", "/walks/save-the-forest"], ["Settings", "/settings"]]) {
      await open(page, path);
      await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
      const box = await page.locator("#inspectorTitleEmoji").boundingBox();
      const head = await page.locator(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section").first().boundingBox();
      sizes.push({ label, icon: [Math.round(box.width), Math.round(box.height)], height: Math.round(head.height) });
    }
    // The forest's board (Nearby) has no posts, so its box and header are shorter by the height the posts took; every other header is the shared 84px.
    const board = sizes.find((s) => s.label === "Nearby");
    const others = sizes.filter((s) => s.label !== "Nearby");
    expect(board.icon[0], "the board's box keeps the 84px width, so the title does not move").toBe(84);
    expect(board.icon[1], "the board's box is shorter than the posted sign's").toBeLessThan(84);
    expect(board.height, "the board's header is shorter than the others").toBeLessThan(others[0].height);
    for (const s of others) {
      expect(s.icon, `${s.label} icon box`).toEqual([84, 84]);
      expect(s.height, `${s.label} header height`).toBe(others[0].height);
    }
  });
  test("the header is only just taller than its picture on Search, Settings and a town", async ({ page }) => {
    for (const [label, path] of [["Search", "/nearby/search"], ["Settings", "/settings"], ["a town sheet", "/places/epping/nearby/"], ["Nearby", "/nearby"]]) {
      await open(page, path);
      await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
      const head = await page.locator(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section").first().boundingBox();
      expect(head.height, `${label} header is taller than the 84px picture`).toBeGreaterThan(84);
      expect(head.height, `${label} header is less than 24px taller than the picture`).toBeLessThan(84 + 24);
    }
  });
  test("at 360px a walk stop has the same header height as other panels", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await open(page, "/settings");
    await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
    const nearby = Math.round((await page.locator(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section").first().boundingBox()).height);
    await open(page, "/walks/save-the-forest");
    await page.locator('.walk-stop-row[data-walk-stop="0"]').click();
    await expect(page.locator("#inspector")).toHaveClass(/is-walk-stop/);
    await waitForUiToSettle(page);
    const head = await page.locator(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section").first().boundingBox();
    expect(Math.round(head.height), "a stop's header is as tall as the shared 84px header (Settings')").toBe(nearby);
    await open(page, "/nearby");
    await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
    const forest = await page.locator(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section").first().boundingBox();
    expect(Math.round(forest.height), "at 360px the forest's board header is shorter than the shared header").toBeLessThan(nearby);
    const sheet = await page.locator("#inspector").boundingBox();
    const action = await page.locator("#inspector .walk-panel button, #inspector [data-walk-here], #inspector .walk-here, #inspector button:has-text('check in')").last().boundingBox();
    expect(action.y + action.height, "the check-in action fits inside the sheet at 360x640").toBeLessThanOrEqual(sheet.y + sheet.height + 1);
    await page.screenshot({ path: "/tmp/panel-header-360-walk-stop.png" });
  });

  test("at 360px the Community title and subtitle clear the Sign out box", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.route("**/api/auth/me", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Simon McManus-Wellington", account: "acct-aaaa" }) }));
    await page.route("**/api/auth/link", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await open(page, "/community");
    const title = page.locator(".inspector-title-section");
    const signOut = title.getByRole("link", { name: "Sign out" });
    await expect(signOut).toBeVisible();
    await expect(page.locator("#inspectorType")).toContainText("Signed in as");
    await page.screenshot({ path: "/tmp/panel-header-360-community.png" });
    const out = await signOut.boundingBox();
    for (const sel of ["#inspectorTitle", "#inspectorType"]) {
      const lines = await page.locator(sel).evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return [...range.getClientRects()].map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }));
      });
      const overlaps = lines.some((text) => text.right > out.x && text.left < out.x + out.width && text.bottom > out.y && text.top < out.y + out.height);
      expect(overlaps, `${sel} does not run under Sign out`).toBe(false);
    }
  });

  test("at 360px a place with a compass keeps the shared header", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await open(page, "/places/loughton/walks/");
    await page.evaluate(() => focusOverviewItem("landmark", placeHashKey(state.landmarks.find((place) => placeTitle(place) === "Carpenters Arms"))));
    await expect(page.locator(".inspector-screen:not(.inspector-screen-ghost) .place-detail")).toBeVisible();
    await waitForUiToSettle(page);
    await page.screenshot({ path: "/tmp/panel-header-360-place.png" });
  });
});
