// @ts-check
// BDD: a walker beside something that is not on the Nearby list can say so from the list itself.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

const HERE = { latitude: 51.66512345678, longitude: 0.04512345678, accuracy: 10 };
const toggle = (page) => page.getByRole("button", { name: "Something missing from here?" });

async function captureReports(page, status = 200) {
  /** @type {any[]} */
  const sent = [];
  await page.route("**/.netlify/functions/report-missing-data", async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
  return sent;
}

test.describe("Nearby: something missing from here", () => {
  test.use({ geolocation: HERE, permissions: ["geolocation"] });

  test("a walker reports a missing tree from the Nearby list", async ({ page }) => {
    const sent = await captureReports(page);
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

    await toggle(page).click();
    await expect(page.getByText("What's missing?")).toBeVisible();
    await page.getByRole("radio", { name: "Tree" }).check();
    await expect(page.locator(".nearby-missing-location")).toContainText(/current location/);

    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    expect(sent).toHaveLength(1);
    expect(sent[0].reportType).toBe("missing-from-nearby");
    expect(sent[0].location.latitude).toBeCloseTo(51.665123, 5);
    expect(sent[0].location.longitude).toBeCloseTo(0.045123, 5);
    expect(sent[0].locationContext.type).toBe("nearby");
    expect(typeof sent[0].locationContext.name).toBe("string");
    expect(sent[0].locationContext.name.length).toBeGreaterThan(0);
  });

  test("the report names the active category filter", async ({ page }) => {
    const sent = await captureReports(page);
    await setup(page);
    await expect(page.locator("#inspectorBody .filter-rail")).toBeVisible();
    const pressed = await page.locator("#inspectorBody [data-rail-key][aria-pressed='true'] .rail-label, #inspectorBody [data-rail-key][aria-pressed='true']").first().innerText();
    await toggle(page).click();
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    expect(sent[0].locationContext.type).toBe("nearby");
    expect(sent[0].locationContext.name).not.toBe("all");
    expect(pressed.length).toBeGreaterThan(0);
  });

  test("without a usable fix nothing is sent and the form says why", async ({ page, context }) => {
    const sent = await captureReports(page);
    await context.clearPermissions();
    await setup(page);
    await toggle(page).click();
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/accurate location/);
    expect(sent).toHaveLength(0);
  });

  test("Cancel returns to the control", async ({ page }) => {
    await setup(page);
    await toggle(page).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(toggle(page)).toBeFocused();
  });

  test("the footer control is a comfortable touch target", async ({ page }) => {
    await setup(page);
    const box = await toggle(page).boundingBox();
    expect(box && box.height).toBeGreaterThanOrEqual(44);
  });

  test("an open form keeps its text, choice and focus when a rail tap changes the list", async ({ page }) => {
    await setup(page, "/nearby?filters=false");
    await expect(page.locator("#inspectorBody .filter-rail")).toBeVisible();
    await toggle(page).click();
    await page.getByRole("radio", { name: "Something else" }).check();
    const details = page.locator(".nearby-missing .report-textarea");
    await details.fill("A bench with a plaque");
    await details.focus();

    await page.locator("#inspectorBody [data-rail-key='food']").click();
    await expect(page.locator("#inspectorBody [data-rail-key='food']")).toHaveAttribute("aria-pressed", "true");

    await expect(details).toHaveValue("A bench with a plaque");
    await expect(page.getByRole("radio", { name: "Something else" })).toBeChecked();
    await expect(page.getByRole("button", { name: "Send report" })).toBeVisible();
    await expect(page.locator(".nearby-missing")).toHaveCount(1);
  });

  test("an open form survives a location update that reorders the list", async ({ page, context }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await toggle(page).click();
    const details = page.locator(".nearby-missing .report-textarea");
    await details.fill("Old gate post");
    await details.focus();
    const before = await page.locator("#inspectorBody .nearest-list").first().innerText();

    await context.setGeolocation({ latitude: 51.6712, longitude: 0.0302, accuracy: 10 });
    await expect.poll(async () => page.locator("#inspectorBody .nearest-list").first().innerText(), { timeout: 15000 }).not.toBe(before);

    await expect(details).toHaveValue("Old gate post");
    await expect(details).toBeFocused();
    await expect(page.locator(".nearby-missing")).toHaveCount(1);
  });

  test("a second press after a successful send files nothing more and Cancel reads Close", async ({ page }) => {
    const sent = await captureReports(page);
    await setup(page);
    await toggle(page).click();
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    await expect(page.getByRole("button", { name: "Send report" })).toBeDisabled();
    await page.getByRole("button", { name: "Send report" }).click({ force: true });
    await page.waitForTimeout(300);
    expect(sent).toHaveLength(1);
    await expect(page.getByRole("button", { name: "Close" })).toBeVisible();
  });

  test("a walker can close the form after a send and report a second missing item", async ({ page }) => {
    const sent = await captureReports(page);
    await setup(page);
    await toggle(page).click();
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    expect(sent).toHaveLength(1);

    await page.getByRole("button", { name: "Close" }).click();
    await toggle(page).click();
    await page.getByRole("radio", { name: "Something else" }).check();
    await page.locator(".nearby-missing .report-textarea").fill("A second thing, an old gate post");
    await expect(page.getByRole("button", { name: "Send report" })).toBeEnabled();
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    expect(sent).toHaveLength(2);
    expect(sent[1].details).toContain("old gate post");
    expect(sent[1].requestId).toBeTruthy();
    expect(sent[1].requestId).not.toBe(sent[0].requestId);
  });

  test("the location line follows the fix while the form is open", async ({ page, context }) => {
    await context.setGeolocation({ latitude: 51.665, longitude: 0.045, accuracy: 300 });
    await setup(page);
    await toggle(page).click();
    const line = page.locator(".nearby-missing-location");
    await expect(line).toContainText(/only accurate to/);
    await context.setGeolocation({ latitude: 51.6655, longitude: 0.0457, accuracy: 6 });
    await expect(line).toContainText(/accurate to about 6 m/, { timeout: 15000 });
  });

  test("an empty Something else report focuses the details and marks them invalid", async ({ page }) => {
    await setup(page);
    await toggle(page).click();
    await page.getByRole("radio", { name: "Something else" }).check();
    await page.getByRole("button", { name: "Send report" }).click();
    const details = page.locator(".nearby-missing .report-textarea");
    await expect(details).toBeFocused();
    await expect(details).toHaveAttribute("aria-invalid", "true");
    const describedBy = await details.getAttribute("aria-describedby");
    await expect(page.locator(`#${describedBy}`)).toContainText(/say what is missing/i);
  });

  test("the correction button's disabled hint is never dimmed below readable contrast", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(() => {
      const host = document.createElement("div");
      host.style.background = "#fff";
      host.innerHTML = '<button class="community-chip community-correct" type="button" aria-disabled="true"><span class="community-chip-icon"></span><span class="community-chip-label"><strong>I\'m standing next to this tree</strong><small>Turn on location, then stand next to the tree</small></span></button>';
      document.body.appendChild(host);
      const button = host.querySelector("button");
      const small = host.querySelector("small");
      const lum = (rgb) => {
        const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map(Number).map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const fg = lum(getComputedStyle(small).color);
      const bg = lum(getComputedStyle(button).backgroundColor === "rgba(0, 0, 0, 0)" ? "rgb(255,255,255)" : getComputedStyle(button).backgroundColor);
      const opacity = Number(getComputedStyle(button).opacity);
      const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      host.remove();
      return { opacity, ratio };
    });
    expect(result.opacity).toBe(1);
    expect(result.ratio).toBeGreaterThanOrEqual(4.5);
  });
});
