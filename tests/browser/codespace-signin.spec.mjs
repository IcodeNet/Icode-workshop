// GitHub Codespaces: every sandbox frame and image waits for the private preview port's sign-in. The sandbox is
// faked at an https origin: until "signed in", each request there gets GitHub's sign-in page, which never reports.
import { test, expect } from "@playwright/test";

const FAKE = "https://fluffy-space-4318.app.github.dev";
const SANDBOX = "http://127.0.0.1:4318";
const UI = "http://127.0.0.1:5173";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
// The UI's CSP names the real local sandbox; this spec moves it to the fake origin.
test.use({ bypassCSP: true });

async function fakeCodespace(page) {
  const state = { signedIn: false };
  const rewrite = async (route) => {
    const response = await route.fetch();
    let body = (await response.text()).replaceAll(SANDBOX, FAKE);
    const json = JSON.parse(body);
    if (json.lesson?.html) json.lesson.html += `<p><img src="${FAKE}/asset/x.png" alt="Course image"></p>`;
    delete json.sandboxGeneration;
    await route.fulfill({ response, json });
  };
  await page.route("**/api/content/**", rewrite);
  await page.route("**/api/exercise?id=04", rewrite);
  await page.route(FAKE + "/**", async (route) => {
    const url = new URL(route.request().url());
    if (!state.signedIn)
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Sign in to GitHub</title>",
      });
    if (url.pathname === "/__icode/signed-in")
      return route.fulfill({
        contentType: "text/html",
        body: `<script>parent.postMessage({ type: "icode:sandbox-ready" }, ${JSON.stringify(UI)})</script>`,
      });
    if (url.pathname === "/asset/x.png") return route.fulfill({ contentType: "image/png", body: PNG });
    const headers = Object.fromEntries(Object.entries(route.request().headers()).filter(([k]) => !k.startsWith("sec-fetch-") && k !== "host"));
    await route.fulfill({
      response: await route.fetch({
        url: SANDBOX + url.pathname + url.search,
        headers,
      }),
    });
  });
  return state;
}

test("in a codespace, the preview, browser tests, diagrams and images wait for the port sign-in, and Retry brings them back without a reload", async ({ page }) => {
  const state = await fakeCodespace(page);
  await page.goto("/");
  await page
    .getByRole("button", { name: /2\.2 A counter/ })
    .first()
    .click();
  const lesson = page.locator(".lesson-panel").first();
  await expect(lesson.getByRole("alert")).toContainText("This lesson's diagrams and images can't load yet.", { timeout: 15000 });
  await expect(lesson.locator("figure.mermaid-diagram iframe")).toHaveCount(0);
  await page.getByRole("link", { name: "Open the app" }).click();
  const preview = page.locator(".app-browser");
  await expect(preview.getByRole("alert")).toContainText("The preview can't load yet.", { timeout: 15000 });
  await expect(preview.getByRole("link", { name: "Open preview in new tab" })).toHaveAttribute("href", FAKE + "/__icode/signed-in");
  await expect(page.getByRole("button", { name: "Run browser tests" })).toBeDisabled();
  await expect(page.locator(".browser-tests").getByRole("alert")).toContainText("Browser tests can't run yet.");

  await page.evaluate(() => (window.__samePage = true));
  state.signedIn = true;
  await preview.getByRole("button", { name: "Retry" }).click();
  const app = page.frameLocator('iframe[title="App preview 04"]');
  await expect(app.getByRole("button", { name: "Count: 0" })).toBeVisible();
  // One success clears every prompt on the page.
  await expect(page.getByRole("alert").filter({ hasText: "can't" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Run browser tests" })).toBeEnabled();
  await expect(lesson.locator("figure.mermaid-diagram")).toHaveClass(/mermaid-rendered/, { timeout: 20000 });
  await expect.poll(() => lesson.locator('img[alt="Course image"]').evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);

  // Remembered: the preview comes back with no "Connecting" flash.
  await page.evaluate(() => {
    window.__flash = false;
    new MutationObserver(() => document.body.innerText.includes("Connecting to the preview port") && (window.__flash = true)).observe(document.body, { subtree: true, childList: true });
  });
  await page.getByRole("tab", { name: "Console" }).click();
  await page.getByRole("tab", { name: "Preview" }).click();
  await expect(app.getByRole("button", { name: "Count: 0" })).toBeVisible();
  expect(await page.evaluate(() => window.__flash)).toBe(false);

  // The sign-in runs out: the reloaded frame lands on GitHub's sign-in page, the prompt returns, and Retry works.
  state.signedIn = false;
  await page.getByRole("button", { name: "Reload app" }).click();
  await expect(preview.getByRole("alert")).toContainText("The preview can't load yet.", { timeout: 20000 });
  state.signedIn = true;
  await preview.getByRole("button", { name: "Retry" }).click();
  await expect(app.getByRole("button", { name: "Count: 0" })).toBeVisible();
  expect(await page.evaluate(() => window.__samePage)).toBe(true);
});
