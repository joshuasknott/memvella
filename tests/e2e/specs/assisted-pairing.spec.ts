import { test, expect } from "../fixtures/e2e";
import { bootstrapOrganiserSession, buildOrganiserCredentials } from "../helpers/auth";
import { createTestContext } from "../helpers/test-support";

test("owner can pair a companion tablet and revoke access", async ({
  browser,
  page,
}) => {
  const credentials = buildOrganiserCredentials("assisted-pairing");

  await bootstrapOrganiserSession(page, credentials);
  await page.goto("/circle/add-memory/text");
  await page.getByTestId("text-memory-title-input").fill("Orchard day");
  const excerpt = "We picked apples together.";
  await page.getByTestId("text-memory-story-input").fill(excerpt);
  await page.getByTestId("text-memory-save-button").click();
  await expect(page).toHaveURL(/\/circle\/memories$/);
  await page.goto("/circle/settings/pairing");
  await page.getByTestId("generate-pairing-code-button").click();
  const pairingCode = (await page.getByTestId("active-pairing-code").textContent())
    ?.replace(/\D/g, "");
  expect(pairingCode).toMatch(/^\d{6}$/);

  const tabletContext = await createTestContext(browser);
  const tabletPage = await tabletContext.newPage();
  await tabletPage.goto("/assisted/login");
  for (const digit of pairingCode ?? "") {
    await tabletPage.getByRole("button", { name: digit }).click();
  }
  await tabletPage.getByTestId("assisted-connect-button").click();

  await expect(tabletPage).toHaveURL(/\/assisted$/);
  await expect(tabletPage.getByText(credentials.seniorName)).toBeVisible();
  // Older pairings keep the device binding separately from the session.
  await tabletPage.evaluate(() => {
    const key = "memvella_assisted_senior_session";
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!saved || !localStorage.getItem("memvella_assisted_device_binding")) {
      throw new Error("Missing tablet fixture");
    }
    delete saved.deviceFingerprint;
    localStorage.setItem(key, JSON.stringify(saved));
  });
  await tabletPage.reload();
  await expect(tabletPage).toHaveURL(/\/assisted$/);
  await expect(tabletPage.getByText(credentials.seniorName)).toBeVisible();

  const story = tabletPage.getByText(excerpt, { exact: true });
  await expect(story).toBeVisible();
  await tabletContext.setOffline(true);
  await expect(story).toHaveCount(0);
  await expect(tabletPage.getByText("Orchard day")).toHaveCount(0);
  await expect(tabletPage.getByRole("button", { name: "Tap to talk" })).toBeVisible();
  await tabletContext.setOffline(false);
  await expect(story).toBeVisible();

  await tabletContext.setOffline(true);
  await expect(story).toHaveCount(0);
  await page.goto("/circle/settings/pairing");
  await page.getByTestId("revoke-all-pairing-access-button").click();
  await expect(page.getByText("No active companion tablet sessions")).toBeVisible();

  await tabletContext.setOffline(false);
  await expect(tabletPage.getByTestId("assisted-recovery-state")).toBeVisible();
  await expect(story).toHaveCount(0);
  await tabletPage.reload();
  await expect(tabletPage.getByTestId("assisted-recovery-state")).toBeVisible();

  await tabletContext.close();
});
