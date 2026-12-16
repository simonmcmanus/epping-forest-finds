// @ts-check
// Every inspector panel wears the same header: Nearby, Places, Walks, a town sheet, a walk and a place share one set of
// paddings, and the icon, title and subtitle are centred on one line (spec/spec-data-rendering.md "Panel header").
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
    signSize: signBox ? Math.round(signBox.width) : null,
    subtitleText: type && type.getClientRects().length ? type.textContent.trim() : "",
    headerClipped: kids.some((k) => k.top < head.top - 1 || k.bottom > head.bottom + 1) || Boolean(rail && rail.getBoundingClientRect().top < head.bottom - 1),
    paddingLeft: parseFloat(css.paddingLeft),
    paddingTop: parseFloat(css.paddingTop),
    paddingBottom: parseFloat(css.paddingBottom),
    iconCentre: icon ? icon.top + icon.height / 2 : null,
    textCentre: (title.top + (subtitle ? subtitle.bottom : title.bottom)) / 2,
    iconLeft: icon ? icon.left - head.left : null,
    titleLeftGap: icon ? title.left - icon.right : null,
  };
}

test.describe("panel header", () => {
  for (const [label, path, act, shown] of PANELS) {
    test(`${label} uses the shared header spacing and centres its icon on its text`, async ({ page }) => {
      await open(page, path);
      if (act) {
        await page.evaluate(act);
        await expect(page.locator(`.inspector-screen:not(.inspector-screen-ghost) ${shown}`)).toBeVisible();
        await waitForUiToSettle(page);
      }
      await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
      const m = await page.evaluate(measureHeader);
      expect(m.paddingLeft, "side padding is the large spacing step").toBe(16);
      expect(m.paddingTop, "top padding is the large spacing step").toBe(16);
      expect(m.paddingBottom, "bottom padding is the medium spacing step").toBe(12);
      expect(m.iconLeft, "the icon sits at the side padding").toBe(16);
      expect(m.titleLeftGap, "the title sits one medium step from the icon").toBe(12);
      if (m.signSize != null) expect(m.signSize, "every header sign is the same size as the walk badge").toBe(84);
      if (m.townSheet) expect(m.subtitleText, "a town sheet carries its one-line tagline").not.toBe("");
      expect(m.headerClipped, "the header is not cut off by what follows it").toBe(false);
      expect(Math.abs(m.iconCentre - m.textCentre), "icon and text share a centre line").toBeLessThanOrEqual(1.5);
    });
  }

  test("every header has the same icon size and height", async ({ page }) => {
    const sizes = [];
    for (const [label, path] of [["Nearby", "/nearby"], ["a town sheet", "/places/epping/nearby/"], ["a walk", "/walks/save-the-forest"], ["Settings", "/settings"]]) {
      await open(page, path);
      await expect(page.locator("#inspectorTitleEmoji")).toBeVisible();
      const box = await page.locator("#inspectorTitleEmoji").boundingBox();
      const head = await page.locator(".inspector-screen:not(.inspector-screen-ghost) .inspector-title-section").first().boundingBox();
      sizes.push({ label, icon: [Math.round(box.width), Math.round(box.height)], height: Math.round(head.height) });
    }
    for (const s of sizes) {
      expect(s.icon, `${s.label} icon box`).toEqual([84, 84]);
      expect(s.height, `${s.label} header height`).toBe(sizes[0].height);
    }
  });
});
