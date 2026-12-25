// Header banners (server not reachable, cost, setup check, course notifications) answer after the first paint. None of
// them may move the page, and none may cover a control, at phone, tablet and laptop widths, also while a test run is
// busy. Each banner is held back until the test has measured the page, then let in; the page must not have moved.
import { test, expect } from "@playwright/test";
import { fillEditor, moreAction } from "./editor.mjs";

const VIEWPORTS = [
  { width: 390, height: 800 },
  { width: 768, height: 900 },
  { width: 1366, height: 768 },
];
const COST = { path: ".icode-deployed", level: "danger", message: "Demo resources are running and incur cost." };
const SETUP = { name: "Course dependencies (node)", ok: false, message: "Packages are missing.", fix: "pnpm install" };
const NOTE = { id: "banner-test-note", type: "info", title: "Banner test notice", html: "<p>A short course notice.</p>", link: null };

const box = (locator) => locator.evaluate((n) => { const r = n.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), height: Math.round(r.height) }; });
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
/** Everything a late banner could push: the app header and the panes. */
async function layout(page) {
  return {
    header: await box(page.locator(".app-header")),
    shell: await box(page.locator(".shell")),
    sidebar: await box(page.locator(".shell .sidebar")),
    activity: await box(page.getByLabel("Workshop activity")),
  };
}
/** Collapsed, the dock lies inside the activity row: above the panes, so it covers none of their controls. */
async function expectDockInRow(page) {
  const [dock, row, shell] = [await box(page.locator(".notice-dock")), await box(page.locator(".activity-row")), await box(page.locator(".shell"))];
  expect(dock.top, "the dock starts inside the activity row").toBeGreaterThanOrEqual(row.top);
  expect(dock.bottom, "the dock ends inside the activity row").toBeLessThanOrEqual(row.bottom);
  expect(dock.bottom, "the dock stays above the panes").toBeLessThanOrEqual(shell.top);
}
/** Every button in the banner dock can be seen in full and is the thing under its own centre (nothing covers it). */
async function expectReachable(page, buttons) {
  for (const button of buttons) {
    await expect(button).toBeInViewport({ ratio: 1 });
    const hit = await button.evaluate((n) => { const r = n.getBoundingClientRect(); return n.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); });
    expect(hit, "the button is not covered").toBe(true);
  }
}
/** Answer every notice with "nothing to show" except the ones in `held`, which wait until `release()`. */
async function routeNotices(page, held = {}) {
  let release;
  const gate = new Promise((done) => (release = done));
  const answers = {
    "/api/update": { behind: 0 },
    "/api/doctor": { checks: [] },
    "/api/notifications": { notifications: [] },
    "/api/warnings": { warnings: [] },
    "/api/indicators": { indicators: [] },
  };
  for (const [path, json] of Object.entries(answers)) {
    await page.route("**" + path, async (route) => {
      if (route.request().method() !== "GET" || !(path in held)) return route.fulfill({ json });
      await gate;
      return route.fulfill({ json: held[path] });
    });
  }
  return async () => {
    const seen = Object.keys(held).map((path) => page.waitForResponse((r) => new URL(r.url()).pathname === path, { timeout: 10000 }));
    release();
    await Promise.all(seen);
    await frames(page);
  };
}
async function openFirstStep(page) {
  await page.waitForFunction(() => document.querySelector("#pane-steps button.exercise"));
  const expand = page.getByRole("button", { name: "Expand steps", exact: true });
  if (await expand.isVisible()) await expand.click();
}

for (const viewport of VIEWPORTS) {
  test.describe(`late banners at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("cost banner: shown over the page, nothing moves, details open and close", async ({ page }) => {
      const answer = await routeNotices(page, { "/api/indicators": { indicators: [COST] } });
      await page.goto("/");
      await expect(page.getByLabel("Workshop activity")).toContainText("Ready");
      const before = await layout(page);
      await answer();
      const banner = page.getByRole("region", { name: "Course status" });
      await expect(banner).toBeVisible();
      await expect(banner).toContainText("Cost alert");
      expect(await layout(page), "the cost banner moved the page").toEqual(before);
      await expectDockInRow(page);
      const toggle = page.locator(".notice-dock-toggle");
      await expectReachable(page, [toggle]);
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(banner).toContainText(COST.message);
      await expect(banner.getByText(COST.message)).toBeVisible();
      expect(await layout(page), "opening the details moved the page").toEqual(before);
      await page.keyboard.press("Escape");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
    });

    test("setup banner: Check again can be pressed and nothing moves", async ({ page }) => {
      const answer = await routeNotices(page, { "/api/doctor": { checks: [SETUP] } });
      await page.goto("/");
      await expect(page.getByLabel("Workshop activity")).toContainText("Ready");
      const before = await layout(page);
      await answer();
      const banner = page.getByRole("region", { name: "Setup check" });
      await expect(banner).toBeVisible();
      expect(await layout(page), "the setup banner moved the page").toEqual(before);
      await expectDockInRow(page);
      const again = banner.getByRole("button", { name: "Check again" });
      await expectReachable(page, [again]);
      const asked = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/doctor");
      await again.click();
      await asked;
      expect(await layout(page)).toEqual(before);
    });

    test("notifications: Dismiss can be pressed and nothing moves", async ({ page }) => {
      const answer = await routeNotices(page, { "/api/notifications": { notifications: [NOTE] } });
      await page.route("**/api/notifications/mute", (route) => route.fulfill({ json: { ok: true } }));
      await page.goto("/");
      await expect(page.getByLabel("Workshop activity")).toContainText("Ready");
      const before = await layout(page);
      await answer();
      const banner = page.getByRole("region", { name: "Workshop notifications" });
      await expect(banner).toBeVisible();
      expect(await layout(page), "the notification moved the page").toEqual(before);
      await expectDockInRow(page);
      const dismiss = banner.getByRole("button", { name: "Dismiss " + NOTE.title });
      await expectReachable(page, [dismiss]);
      await dismiss.click();
      await expect(banner).toHaveCount(0);
      expect(await layout(page)).toEqual(before);
    });

    test("server not reachable: shown over the page, nothing moves, Retry now can be pressed", async ({ page }) => {
      await routeNotices(page);
      await page.goto("/");
      await expect(page.getByLabel("Workshop activity")).toContainText("Ready");
      const before = await layout(page);
      const failed = page.waitForEvent("requestfailed", { predicate: (r) => new URL(r.url()).pathname === "/api/health", timeout: 0 });
      await page.route("**/api/health", (route) => route.abort());
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await failed;
      const banner = page.getByRole("region", { name: "The workshop server is not reachable." });
      await expect(banner).toBeVisible();
      await frames(page);
      expect(await layout(page), "the server banner moved the page").toEqual(before);
      await expectDockInRow(page);
      const retry = banner.getByRole("button", { name: "Retry now" });
      await expectReachable(page, [retry]);
      const checked = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/health");
      await retry.click();
      await checked;
      expect(await layout(page)).toEqual(before);
    });

    test("several banners at once move nothing and cover no control", async ({ page }) => {
      const answer = await routeNotices(page, {
        "/api/indicators": { indicators: [COST] },
        "/api/doctor": { checks: [SETUP] },
        "/api/notifications": { notifications: [NOTE] },
      });
      await page.goto("/");
      await expect(page.getByLabel("Workshop activity")).toContainText("Ready");
      const before = await layout(page);
      await answer();
      const failed = page.waitForEvent("requestfailed", { predicate: (r) => new URL(r.url()).pathname === "/api/health", timeout: 0 });
      await page.route("**/api/health", (route) => route.abort());
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await failed;
      await frames(page);
      expect(await layout(page), "stacked banners moved the page").toEqual(before);
      await expectDockInRow(page);
      const retry = page.getByRole("button", { name: "Retry now" });
      const toggle = page.locator(".notice-dock-toggle");
      await expectReachable(page, [retry, toggle]);
      if (viewport.width <= 700) {
        // One summary line names the most urgent notice and is read in full; the others wait in the details.
        const summary = page.getByTestId("notice-summary");
        await expect(summary).toBeVisible();
        await expect(summary).toHaveText("Server down and 3 more");
        expect(await summary.evaluate((n) => n.scrollWidth <= n.clientWidth), "the summary is not cut off").toBe(true);
      } else {
        for (const name of ["Course status", "Setup check", "Workshop notifications"]) await expect(page.getByRole("region", { name })).toBeVisible();
      }
      // No two controls in the dock overlap.
      const boxes = await Promise.all([retry, toggle].map((b) => box(b)));
      expect(boxes[0].right <= boxes[1].left || boxes[1].right <= boxes[0].left, "Retry now and Notice details do not overlap").toBe(true);
      const checked = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/health");
      await retry.click();
      await checked;
      expect(await layout(page)).toEqual(before);
      // The details hold every notice in full.
      await toggle.click();
      for (const name of ["Course status", "Setup check", "Workshop notifications"]) await expect(page.getByRole("region", { name })).toBeVisible();
    });
  });
}

for (const viewport of VIEWPORTS) {
  test.describe(`banners during a test run at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("banners never move the page or cover Cancel test run", async ({ page }) => {
      try {
        const answer = await routeNotices(page, {
          "/api/indicators": { indicators: [COST] },
          "/api/doctor": { checks: [SETUP] },
          "/api/notifications": { notifications: [NOTE] },
        });
        await page.goto("/");
        const panes = page.getByRole("tablist", { name: "Panes" });
        const narrow = viewport.width <= 800;
        await openFirstStep(page);
        await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /1\.1 Approved/ }).click();
        if (narrow) {
          await panes.getByRole("tab", { name: /^Your code/ }).click();
          await expect(panes.getByRole("tab", { name: /^Your code/ })).toHaveAttribute("aria-selected", "true");
        }
        const inner = page.getByRole("tab", { name: "Your code", exact: true });
        if ((await inner.count()) && (await inner.first().isVisible())) await inner.first().click();
        page.once("dialog", (d) => d.accept("banner-slow.test.mjs"));
        await (await moreAction(page, "New file")).click();
        await fillEditor(page, 'import test from "node:test"; test("slow", async () => { await new Promise(r => setTimeout(r, 10000)); });');
        await page.getByLabel("Your code editor").press("Control+s");
        await page.getByRole("button", { name: "Run tests", exact: true }).click();
        await expect(page.getByLabel("Workshop activity")).toContainText("Running playground tests");
        const cancel = page.getByRole("button", { name: "Cancel test run" });
        await expect(cancel).toBeVisible();
        const before = await layout(page);
        // The banners arrive in the middle of the run, and the server goes away too.
        await answer();
        const failed = page.waitForEvent("requestfailed", { predicate: (r) => new URL(r.url()).pathname === "/api/health", timeout: 0 });
        await page.route("**/api/health", (route) => route.abort());
        await page.evaluate(() => window.dispatchEvent(new Event("online")));
        await failed;
        await frames(page);
        expect(await layout(page), "a banner moved the page during the run").toEqual(before);
        await expect(page.getByRole("region", { name: "Course status" }), "banners wait while a run is busy").toBeHidden();
        await expectReachable(page, [cancel]);
        await cancel.click({ timeout: 3000 });
        await expect(page.getByLabel("Workshop activity")).toContainText("Ready");
        // After the run the banners show again, still without moving anything.
        await expect(page.locator(".notice-dock-toggle")).toBeVisible();
        await expectDockInRow(page);
      } finally {
        // Pass or fail: stop any run, then remove the slow file so later specs sharing this course never run it.
        await page.unroute("**/api/health").catch(() => {});
        await page.getByRole("button", { name: "Cancel test run" }).click({ timeout: 1000 }).catch(() => {});
        await expect.poll(async () => (await page.request.delete("/api/file", { data: { id: "01", name: "banner-slow.test.mjs" } })).ok() || (await page.request.get("/api/file?id=01&name=banner-slow.test.mjs")).status() >= 400, { timeout: 15000 }).toBe(true);
      }
    });
  });
}

for (const viewport of VIEWPORTS) {
  test.describe(`server down during a test run at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("a short marker stays in sight and Cancel test run can still be clicked", async ({ page }) => {
      try {
        await routeNotices(page);
        await page.goto("/");
        await openFirstStep(page);
        await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /1\.1 Approved/ }).click();
        if (viewport.width <= 800) await page.getByRole("tablist", { name: "Panes" }).getByRole("tab", { name: /^Your code/ }).click();
        const inner = page.getByRole("tab", { name: "Your code", exact: true });
        if ((await inner.count()) && (await inner.first().isVisible())) await inner.first().click();
        page.once("dialog", (d) => d.accept("banner-slow.test.mjs"));
        await (await moreAction(page, "New file")).click();
        await fillEditor(page, 'import test from "node:test"; test("slow", async () => { await new Promise(r => setTimeout(r, 10000)); });');
        await page.getByLabel("Your code editor").press("Control+s");
        await page.getByRole("button", { name: "Run tests", exact: true }).click();
        await expect(page.getByLabel("Workshop activity")).toContainText("Running playground tests");
        const cancel = page.getByRole("button", { name: "Cancel test run" });
        await expect(cancel).toBeVisible();
        const before = await layout(page);
        const failed = page.waitForEvent("requestfailed", { predicate: (r) => new URL(r.url()).pathname === "/api/health", timeout: 0 });
        await page.route("**/api/health", (route) => route.abort());
        await page.evaluate(() => window.dispatchEvent(new Event("online")));
        await failed;
        await frames(page);
        const marker = page.getByTestId("notice-marker");
        await expect(marker).toBeVisible();
        await expect(marker).toHaveText("Server down");
        expect(await marker.evaluate((n) => n.scrollWidth <= n.clientWidth), "the marker is not cut off").toBe(true);
        expect(await layout(page), "the marker moved the page").toEqual(before);
        const [m, c] = [await box(marker), await box(cancel)];
        expect(m.right <= c.left || c.right <= m.left || m.bottom <= c.top || c.bottom <= m.top, "the marker does not overlap Cancel").toBe(true);
        await expectReachable(page, [cancel]);
        await cancel.click({ timeout: 3000 });
        await expect(page.getByLabel("Workshop activity")).toContainText("Ready");
      } finally {
        await page.unroute("**/api/health").catch(() => {});
        await page.getByRole("button", { name: "Cancel test run" }).click({ timeout: 1000 }).catch(() => {});
        await expect.poll(async () => (await page.request.delete("/api/file", { data: { id: "01", name: "banner-slow.test.mjs" } })).ok() || (await page.request.get("/api/file?id=01&name=banner-slow.test.mjs")).status() >= 400, { timeout: 15000 }).toBe(true);
      }
    });
  });
}

// The phone summary line counts what the learner sees: every different notice once, nothing twice.
test.describe("notice summary count at 390px", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  const WARNING = { id: "summary-test-warning", key: "k1", title: "Files changed outside the editor", message: "A file changed on disk.", paths: ["a.txt"], more: 0 };
  async function open(page, held, serverDown) {
    const answer = await routeNotices(page, held);
    await page.goto("/");
    await expect(page.getByLabel("Workshop activity")).toContainText("Ready");
    await answer();
    if (serverDown) {
      const failed = page.waitForEvent("requestfailed", { predicate: (r) => new URL(r.url()).pathname === "/api/health", timeout: 0 });
      await page.route("**/api/health", (route) => route.abort());
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await failed;
    }
    await frames(page);
  }

  test("four different notices read 'Server down and 3 more'", async ({ page }) => {
    await open(page, { "/api/indicators": { indicators: [COST] }, "/api/warnings": { warnings: [WARNING] }, "/api/notifications": { notifications: [NOTE] } }, true);
    await expect(page.getByTestId("notice-summary")).toHaveText("Server down and 3 more");
  });

  test("two notices read 'Cost alert and 1 more'", async ({ page }) => {
    await open(page, { "/api/indicators": { indicators: [COST] }, "/api/doctor": { checks: [SETUP] } }, false);
    await expect(page.getByTestId("notice-summary")).toHaveText("Cost alert and 1 more");
  });

  test("server down with one other notice reads 'Server down and 1 more'", async ({ page }) => {
    await open(page, { "/api/notifications": { notifications: [NOTE] } }, true);
    await expect(page.getByTestId("notice-summary")).toHaveText("Server down and 1 more");
  });
});
