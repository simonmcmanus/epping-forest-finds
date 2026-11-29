// @ts-check
// BDD: a walker beside something that is not on the Nearby list can say so from the list itself.
const { test, expect } = require("@playwright/test");
const { setup } = require("./helpers");

test.describe("Nearby: something missing from here", () => {
  test.use({
    geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 },
    permissions: ["geolocation"],
  });

  test("a walker reports a missing tree from the Nearby list", async ({ page }) => {
    /** @type {any[]} */
    const sent = [];
    await page.route("**/.netlify/functions/report-missing-data", async (route) => {
      sent.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

    await page.getByRole("button", { name: "Something missing from here?" }).click();
    await expect(page.getByText("What's missing?")).toBeVisible();
    await page.getByRole("radio", { name: "Tree" }).check();
    await expect(page.locator(".nearby-missing-location")).toContainText(/current location/);

    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    expect(sent).toHaveLength(1);
    expect(sent[0].reportType).toBe("missing-from-nearby");
  });

  test("Cancel returns to the control", async ({ page }) => {
    await setup(page);
    await page.getByRole("button", { name: "Something missing from here?" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "Something missing from here?" })).toBeFocused();
  });
});
