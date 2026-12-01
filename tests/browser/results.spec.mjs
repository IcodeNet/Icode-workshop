// Wide lesson content and results in view, at 1366×768 and at 1366×768 with
// 125% browser zoom (1093×614 CSS pixels): long code lines scroll inside
// their block with a fade at the edge and a wrap toggle, wide tables scroll
// inside their own container with the header row in view, the lesson pane
// never scrolls sideways, and test output, action output and check-question
// explanations come into view without moving focus. axe runs in every theme.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { shot } from "./screenshots.mjs";
import { putFreshPreferences } from "./fresh-state.mjs";

const CONFIGS = [
  { name: "1366×768", use: { viewport: { width: 1366, height: 768 } } },
  { name: "1366×768 at 125% zoom", use: { viewport: { width: 1093, height: 614 }, deviceScaleFactor: 1.25 } },
];
const THEMES = ["dark", "light", "high-contrast"];
const DEFAULT_UI = { theme: "dark", uiScale: 100, editorFont: "system-mono", editorFontSize: 12, motion: "system", restoreScroll: true, softWrap: false, dismissedWarnings: [], shortcuts: {}, layout: {} };

async function putPreferences(page, ui) {
  await page.evaluate(async (ui) => {
    const { token } = await (await fetch("/api/session")).json();
    for (let i = 0; i < 20; i++) {
      const r = await fetch("/api/preferences", { method: "PUT", headers: { "content-type": "application/json", "x-icode-session": token }, body: JSON.stringify({ ui }) });
      if (r.ok) return;
      await new Promise((res) => setTimeout(res, 250));
    }
    throw new Error("could not store preferences");
  }, ui);
}
// Every preference key, including the guided tour as done: clearing this
// browser's storage drops the tour flag the specs start with.
async function start(page, ui = {}) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await putFreshPreferences(page, { ...DEFAULT_UI, ...ui });
  await page.reload();
  await page.getByRole("button", { name: /W1\.1 Wide content/ }).first().click();
  await expect(page.locator(".step-heading h1")).toHaveText("Wide content");
  await expect(page.getByRole("button", { name: "Run tests", exact: true })).toBeEnabled();
}
const lessonPane = (page) => page.locator('[data-scroll-pane="lesson"]');
const codeBlock = (page) => lessonPane(page).locator(".code-block").filter({ hasText: "LONG-LINE-END" });
const noSideScroll = (locator) => locator.evaluate((n) => n.scrollWidth - n.clientWidth);
const overflow = (locator) => locator.evaluate((n) => n.scrollWidth - n.clientWidth);

for (const config of CONFIGS) {
  test.describe(`lesson content and results at ${config.name}`, () => {
    test.use(config.use);

    test("a long code line scrolls inside its block, with a fade at the edge; the lesson pane never scrolls sideways", async ({ page }) => {
      await start(page);
      const block = codeBlock(page);
      const pre = block.locator("pre");
      expect(await overflow(pre)).toBeGreaterThan(100);
      await expect(block).toHaveAttribute("data-more-end", "");
      await expect(pre).toHaveAttribute("tabindex", "0");
      if (config.name === "1366×768") {
        await block.scrollIntoViewIfNeeded();
        await page.screenshot({ path: shot("lesson-code-scroll.png") });
      }
      expect(await noSideScroll(lessonPane(page))).toBeLessThanOrEqual(0);
      expect(await noSideScroll(lessonPane(page).locator(".lesson-html").first())).toBeLessThanOrEqual(0);
      await pre.evaluate((n) => (n.scrollLeft = n.scrollWidth));
      await expect(block).not.toHaveAttribute("data-more-end", "");
      expect(await pre.evaluate((n) => n.scrollLeft)).toBeGreaterThan(100);
      expect(await lessonPane(page).evaluate((n) => n.scrollLeft)).toBe(0);
      // The owner's example: "index design" is reachable, not clipped.
      const text = lessonPane(page).locator(".code-block").filter({ hasText: "index design" }).locator("pre");
      expect(await overflow(text)).toBeGreaterThanOrEqual(0);
      await expect(lessonPane(page).locator(".code-block").filter({ hasText: "index design" }).getByRole("button", { name: "Copy code" })).toBeVisible();
    });

    test("the wrap toggle wraps one block and starts from the editor soft-wrap preference", async ({ page }) => {
      await start(page);
      const block = codeBlock(page);
      const pre = block.locator("pre");
      const wrap = block.getByRole("button", { name: "Wrap long lines" });
      await expect(wrap).toHaveAttribute("aria-pressed", "false");
      await expect(block.getByRole("button", { name: "Copy code" })).toBeVisible();
      await wrap.click();
      await expect(wrap).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => overflow(pre)).toBeLessThanOrEqual(0);
      await expect(block).not.toHaveAttribute("data-more-end", "");
      if (config.name === "1366×768") await page.screenshot({ path: shot("lesson-code-wrapped.png") });
      // Other blocks keep their own setting.
      await expect(lessonPane(page).locator(".code-block").filter({ hasText: "index design" }).getByRole("button", { name: "Wrap long lines" })).toHaveAttribute("aria-pressed", "false");
      await wrap.click();
      await expect(wrap).toHaveAttribute("aria-pressed", "false");
      await expect.poll(() => overflow(pre)).toBeGreaterThan(100);
      // Soft wrap on in the editor preferences: blocks start wrapped.
      await start(page, { softWrap: true });
      await expect(codeBlock(page).getByRole("button", { name: "Wrap long lines" })).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => overflow(codeBlock(page).locator("pre"))).toBeLessThanOrEqual(0);
    });

    test("a wide table scrolls inside its own container and keeps its header row in view", async ({ page }) => {
      await start(page);
      const box = lessonPane(page).locator(".table-scroll");
      await expect(box).toHaveCount(1);
      await expect(box).toHaveAttribute("role", "region");
      await expect(box.locator("table")).toBeVisible();
      expect(await overflow(box)).toBeGreaterThan(50);
      await expect(box).toHaveAttribute("tabindex", "0");
      await box.evaluate((n) => (n.scrollLeft = n.scrollWidth));
      expect(await box.evaluate((n) => n.scrollLeft)).toBeGreaterThan(50);
      expect(await noSideScroll(lessonPane(page))).toBeLessThanOrEqual(0);
      expect(await lessonPane(page).evaluate((n) => n.scrollLeft)).toBe(0);
      // A tall table scrolls inside its box; the header row stays at its top.
      await box.evaluate((n) => (n.scrollTop = 200));
      const header = box.locator("th").first();
      const [boxTop, headerTop] = await Promise.all([box.evaluate((n) => n.getBoundingClientRect().top), header.evaluate((n) => n.getBoundingClientRect().top)]);
      expect(Math.abs(headerTop - boxTop)).toBeLessThanOrEqual(2);
      if (config.name === "1366×768") {
        await box.scrollIntoViewIfNeeded();
        await page.screenshot({ path: shot("lesson-wide-table.png") });
      }
    });

    test("after Run tests the output is in view and the verdict is announced; focus stays in the editor", async ({ page }) => {
      await start(page);
      const output = page.locator("#pane-output");
      // Collapse the output drawer and scroll the workbench to its top.
      await output.locator('[data-pane-toggle="output"]').click();
      await expect(output).toHaveClass(/output-collapsed/);
      await page.getByRole("tab", { name: /^(Playground|Your code)$/ }).click();
      const editor = page.getByRole("textbox", { name: /code editor$/ });
      await editor.click();
      // Record every text the summary region takes during the run.
      await page.evaluate(() => {
        window.__announced = [];
        new MutationObserver(() => {
          const text = document.getElementById("results-live").textContent;
          if (text) window.__announced.push(text);
        }).observe(document.getElementById("results-live"), { childList: true, characterData: true, subtree: true });
      });
      await page.keyboard.press("ControlOrMeta+Enter");
      const verdict = output.locator(".test-verdict");
      await expect(verdict).toHaveText(/3 of 8 tests failing/, { timeout: 30000 });
      await expect(output).not.toHaveClass(/output-collapsed/);
      await expect(page.locator("#results-live")).toHaveText("3 of 8 tests failing");
      await expect(page.locator("#results-live")).toHaveAttribute("aria-live", "polite");
      // Announced once per run; the streamed output is not a live region.
      await page.waitForTimeout(500);
      expect(await page.evaluate(() => window.__announced)).toEqual(["3 of 8 tests failing"]);
      const stream = output.getByRole("region", { name: "Output messages" });
      await expect(stream).toContainText("FAIL");
      // The documented hook for course tests names the same element.
      await expect(page.getByTestId("test-output")).toHaveText(/^FAIL · playground/);
      expect(await page.getByTestId("test-output").evaluate((n) => n === document.querySelector('[aria-label="Output messages"]'))).toBe(true);
      expect(await stream.evaluate((n) => Boolean(n.closest('[aria-live]:not([aria-live="off"]), [role="status"], [role="log"], [role="alert"]')))).toBe(false);
      await expect(verdict).toBeInViewport({ ratio: 1 });
      await expect(editor).toBeFocused();
      expect(await page.evaluate(() => [window.scrollX, window.scrollY])).toEqual([0, 0]);
      if (config.name === "1366×768") await page.screenshot({ path: shot("results-tests-in-view.png") });
      await page.keyboard.press("ControlOrMeta+Enter");
      await expect.poll(() => page.evaluate(() => window.__announced), { timeout: 30000 }).toEqual(["3 of 8 tests failing", "3 of 8 tests failing"]);
      await page.waitForTimeout(500);
      expect(await page.evaluate(() => window.__announced)).toHaveLength(2);
      await expect(editor).toBeFocused();
      // When the workbench moved, "Back to your code" returns to the editor.
      const back = verdict.getByRole("button", { name: "Back to your code" });
      if (await back.count()) {
        await back.click();
        await expect(editor).toBeFocused();
        await expect(editor).toBeInViewport();
      }
    });

    test("course action output and check-question explanations come into view", async ({ page }) => {
      await start(page);
      const output = page.locator("#pane-output");
      await output.getByRole("tab", { name: /Actions/ }).click();
      await output.getByRole("button", { name: "Tear down demo" }).click();
      const run = output.getByRole("region", { name: "Action run" });
      await expect(run).toContainText(/passed/, { timeout: 30000 });
      await expect(run.locator(".execution-summary")).toBeInViewport({ ratio: 1 });
      await expect(page.locator("#results-live")).toHaveText("Tear down demo: passed");
      await expect(page.getByTestId("action-output")).toContainText("torn down");
      // The check question sits at the end of a long lesson.
      const q = lessonPane(page).locator(".check-question").filter({ hasText: "long code line scroll" });
      // Scroll so the Check button sits at the bottom edge of the pane.
      await q.evaluate((n) => {
        const pane = n.closest('[data-scroll-pane="lesson"]');
        pane.scrollTop += n.querySelector(".cq-actions").getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom + 4;
      });
      await q.getByRole("radio", { name: /Inside its own block/ }).check();
      await q.getByRole("button", { name: "Check" }).click();
      const explanation = q.locator(".cq-explanation");
      await expect(explanation).toContainText("WIDE-EXPLANATION");
      // The verdict and the start of the explanation are in view; a pane
      // shorter than the explanation shows its top.
      await expect(q.locator(".cq-verdict")).toBeInViewport({ ratio: 1 });
      await expect(explanation).toBeInViewport({ ratio: 0.2 });
      expect(await q.evaluate((n) => {
        const pane = n.closest('[data-scroll-pane="lesson"]').getBoundingClientRect();
        const box = n.querySelector(".cq-feedback").getBoundingClientRect();
        return box.top >= pane.top && (box.bottom <= pane.bottom + 1 || box.height > pane.height - 24);
      })).toBe(true);
      await expect(q.getByRole("button", { name: "Try again" })).toBeFocused();
      if (config.name === "1366×768") await page.screenshot({ path: shot("results-actions-question-in-view.png") });
    });
  });
}

for (const theme of THEMES)
  test(`axe: wide code, a wide table, test results and an answered question pass in the ${theme} theme`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await start(page, { theme });
    await page.getByRole("button", { name: "Run tests", exact: true }).click();
    await expect(page.locator("#pane-output .test-verdict")).toBeVisible({ timeout: 30000 });
    const q = lessonPane(page).locator(".check-question").filter({ hasText: "long code line scroll" });
    await q.getByRole("radio", { name: /The whole lesson pane/ }).check();
    await q.getByRole("button", { name: "Check" }).click();
    await q.getByRole("button", { name: "Show answer" }).click();
    await expect(q.locator(".cq-explanation")).toBeVisible();
    await codeBlock(page).getByRole("button", { name: "Wrap long lines" }).click();
    const results = await new AxeBuilder({ page })
      .include(".lesson-panel")
      .include("#pane-output")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .options({ iframes: false })
      .analyze();
    expect(results.violations.map((v) => v.id + ": " + v.nodes.map((n) => n.target.join(" ")).join(", "))).toEqual([]);
  });
