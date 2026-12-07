// GitHub Codespaces: every sandbox frame and image waits for the private preview port's sign-in. The sandbox is
// faked at an https origin: until "signed in", each request there gets GitHub's sign-in page, which never reports.
import { test, expect } from "@playwright/test";
import { SANDBOX_ORIGIN, UI_ORIGIN } from "../ports.mjs";

const FAKE = "https://fluffy-space-4318.app.github.dev";
const SANDBOX = `${SANDBOX_ORIGIN}`;
const UI = `${UI_ORIGIN}`;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
// The UI's CSP names the real local sandbox; this spec moves it to the fake origin.
test.use({ bypassCSP: true });
// A slow route may still be running when a test ends: drop it so it doesn't hold up the next test.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

async function fakeCodespace(page, { signedIn = false, slow = 0, extraTest } = {}) {
  // probes: requests for the sign-in page; tests: the browser test files the sandbox was asked for.
  const state = { signedIn, slow, probes: 0, tests: [] };
  const rewrite = async (route) => {
    const response = await route.fetch();
    let body = (await response.text()).replaceAll(SANDBOX, FAKE);
    const json = JSON.parse(body);
    if (json.lesson?.html) json.lesson.html += `<p><img src="${FAKE}/asset/x.png" alt="Course image"></p>`;
    delete json.sandboxGeneration;
    if (extraTest && json.browserTests) json.browserTests = [...json.browserTests, extraTest];
    await route.fulfill({ response, json });
  };
  await page.route("**/api/content/**", rewrite);
  await page.route("**/api/exercise?id=04", rewrite);
  await page.route(FAKE + "/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/__icode/signed-in") state.probes++;
    if (url.searchParams.has("__icode_test")) state.tests.push(url.searchParams.get("__icode_test"));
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
    // A slow image in the app page: the page reports its address (at script time and DOMContentLoaded) long before
    // the frame's load event.
    if (url.pathname === "/__slow.png") return setTimeout(() => route.fulfill({ contentType: "image/png", body: PNG }).catch(() => {}), state.slow);
    const headers = Object.fromEntries(Object.entries(route.request().headers()).filter(([k]) => !k.startsWith("sec-fetch-") && k !== "host"));
    const response = await route.fetch({ url: SANDBOX + url.pathname + url.search, headers });
    if (!state.slow || route.request().resourceType() !== "document" || !url.pathname.startsWith("/app/")) return route.fulfill({ response });
    await route.fulfill({ response, body: (await response.text()).replace("</body>", '<img src="/__slow.png" alt=""></body>') });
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

async function watchFlash(page) {
  await page.evaluate(() => {
    window.__flash = false;
    new MutationObserver(() => document.body.innerText.includes("Connecting to the preview port") && (window.__flash = true)).observe(document.body, { subtree: true, childList: true });
  });
}

test("a healthy signed-in load with a slow subresource checks the port once, and a later remount shows no Connecting", async ({ page }) => {
  const state = await fakeCodespace(page, { signedIn: true, slow: 1500 });
  await page.goto("/");
  await page
    .getByRole("button", { name: /2\.2 A counter/ })
    .first()
    .click();
  await page.getByRole("link", { name: "Open the app" }).click();
  const app = page.frameLocator('iframe[title="App preview 04"]');
  await expect(app.getByRole("button", { name: "Count: 0" })).toBeVisible();
  await page.waitForTimeout(1500 + 500); // the slow image, then the frame's load event
  const probes = state.probes;
  expect(probes).toBeGreaterThan(0);
  await page.waitForTimeout(3500); // past the 3 s silence check after load
  await watchFlash(page);
  await page.getByRole("tab", { name: "Console" }).click();
  await page.getByRole("tab", { name: "Preview" }).click();
  await expect(app.getByRole("button", { name: "Count: 0" })).toBeVisible();
  await page.waitForTimeout(1000);
  expect(state.probes, "no extra sign-in check").toBe(probes);
  expect(await page.evaluate(() => window.__flash)).toBe(false);
  await expect(page.getByRole("alert").filter({ hasText: "can't" })).toHaveCount(0);
});

test("after an in-app route change, a later full navigation in the frame that lands on the sign-in page is rechecked", async ({ page }) => {
  const state = await fakeCodespace(page, { signedIn: true });
  await page.goto("/");
  await page
    .getByRole("button", { name: /2\.2 A counter/ })
    .first()
    .click();
  await page.getByRole("link", { name: "Open the app" }).click();
  await expect(page.frameLocator('iframe[title="App preview 04"]').getByRole("button", { name: "Count: 0" })).toBeVisible();
  await page.waitForTimeout(1000);
  const frame = page.frames().find((f) => /fluffy-space-4318[^/]*\/(t\/[^/]+\/)?app\/04\//.test(f.url()));
  // A route change after load: the same document reports again, with no load event.
  await frame.evaluate(() => history.pushState({}, "", location.pathname + "#route"));
  await page.waitForTimeout(300);
  state.signedIn = false;
  const probes = state.probes;
  // A full navigation in the same frame element lands on GitHub's (silent) sign-in page.
  await frame.evaluate(() => (location.href = location.pathname + "?full=1"));
  await expect(page.locator(".app-browser").getByRole("alert")).toContainText("The preview can't load yet.", { timeout: 15000 });
  expect(state.probes - probes, "one recheck").toBe(1);
});

test("a browser test run stops with a message once the port's sign-in runs out, instead of timing out every file", async ({ page }) => {
  test.setTimeout(180000);
  const state = await fakeCodespace(page, { signedIn: true, extraTest: "second.browser.js" });
  await page.goto("/");
  await page
    .getByRole("button", { name: /2\.2 A counter/ })
    .first()
    .click();
  await page.getByRole("link", { name: "Open the app" }).click();
  await expect(page.frameLocator('iframe[title="App preview 04"]').getByRole("button", { name: "Count: 0" })).toBeVisible();
  const tests = page.locator(".browser-tests");
  // Run 1, signed in: both files get a result (the second one isn't a declared test, so it times out).
  await page.getByRole("button", { name: "Run browser tests" }).click();
  await expect(tests.locator(".browser-test").nth(1)).toContainText("timeout", { timeout: 60000 });
  await expect(tests.locator(".browser-test").first()).toContainText(/passed|failed/);
  state.tests = [];
  // Run 2: the sign-in has run out.
  state.signedIn = false;
  await page.getByRole("button", { name: "Run browser tests" }).click();
  await expect(tests.getByRole("status").filter({ hasText: "The run stopped" })).toContainText("The run stopped: this browser is no longer signed in to the preview port.", { timeout: 60000 });
  await expect(tests.locator(".browser-test").first()).toContainText("stopped");
  await expect(tests.locator(".browser-test").nth(1)).toContainText("not run");
  await expect(tests.getByRole("alert")).toContainText("Browser tests can't run yet.");
  expect(state.tests).toEqual(["counter.browser.js"]);
});

async function openSlowApp(page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: /2\.2 A counter/ })
    .first()
    .click();
  await page.getByRole("link", { name: "Open the app" }).click();
  // The page has reported (its script ran) while its slow image keeps the load event away.
  await expect(page.frameLocator('iframe[title="App preview 04"]').getByRole("button", { name: "Count: 0" })).toBeVisible();
  return page.frames().find((f) => /fluffy-space-4318[^/]*\/(t\/[^/]+\/)?app\/04\//.test(f.url()));
}

test("a page left before its load event does not count for the sign-in page that replaces it", async ({ page }) => {
  const state = await fakeCodespace(page, { signedIn: true, slow: 8000 });
  const frame = await openSlowApp(page);
  state.signedIn = false;
  const probes = state.probes;
  // An in-app link clicked while the image loads: the next document is GitHub's (silent) sign-in page.
  await frame.evaluate(() => (location.href = location.pathname + "?early=1"));
  await expect(page.locator(".app-browser").getByRole("alert")).toContainText("The preview can't load yet.", { timeout: 15000 });
  expect(state.probes - probes, "one recheck").toBe(1);
});

test("many documents' reports in one frame never make an old document's route change count as a load", async ({ page }) => {
  const state = await fakeCodespace(page, { signedIn: true, slow: 2500 });
  const frame = await openSlowApp(page);
  // Reports from 600 other documents (as from a long session in one frame), before this page's load event.
  await frame.evaluate((ui) => {
    for (let i = 0; i < 600; i++) parent.postMessage({ type: "icode:location", href: location.pathname, title: "", doc: "old" + i }, ui);
  }, UI);
  await page.waitForTimeout(2500 + 3500); // the slow image, the load event and its 3 s silence check
  // A route change in the current document, then a full navigation that lands on the sign-in page.
  await frame.evaluate(() => history.pushState({}, "", location.pathname + "#route"));
  await page.waitForTimeout(300);
  state.signedIn = false;
  const probes = state.probes;
  await frame.evaluate(() => (location.href = location.pathname + "?full=1"));
  await expect(page.locator(".app-browser").getByRole("alert")).toContainText("The preview can't load yet.", { timeout: 15000 });
  expect(state.probes - probes, "one recheck").toBe(1);
});
