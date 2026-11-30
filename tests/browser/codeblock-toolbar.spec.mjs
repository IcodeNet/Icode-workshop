// Lesson code blocks: the Wrap and Copy toolbar has its own row, so it never covers a line of code, at a
// laptop width and a phone width, wrapped or not. Every state of its buttons (rest, hover, pressed, held
// down, keyboard focus) has an opaque background in every theme, so code never shows through a button.
import { test, expect } from "@playwright/test";
import { shot } from "./screenshots.mjs";

const THEMES = ["dark", "light", "high-contrast"];
const DEFAULT_UI = { theme: "dark", uiScale: 100, editorFont: "system-mono", editorFontSize: 12, motion: "system", restoreScroll: true, softWrap: false, dismissedWarnings: [], shortcuts: {}, layout: {} };
const WIDTHS = [
  { name: "1366", viewport: { width: 1366, height: 768 } },
  { name: "390", viewport: { width: 390, height: 844 } },
];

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
async function start(page, ui = {}) {
  await page.goto("/");
  await page.evaluate(() => (localStorage.clear(), sessionStorage.clear()));
  await putPreferences(page, { ...DEFAULT_UI, tourDone: true, ...ui });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#pane-steps button.exercise"));
  const expand = page.getByRole("button", { name: "Expand steps", exact: true });
  if (await expand.isVisible()) await expand.click();
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /W1\.1 Wide content/ }).click();
  await expect(page.locator(".lesson-html h1").first()).toHaveText("Wide content");
}

/** Every code block in the lesson: does its toolbar overlap any visible piece of code text? */
const overlaps = (page) =>
  page.evaluate(() => {
    const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const found = [];
    for (const block of document.querySelectorAll("#pane-lesson .code-block")) {
      const tools = block.querySelector(".code-tools");
      const pre = block.querySelector("pre");
      if (!tools || !pre || !pre.offsetParent) continue;
      const bar = tools.getBoundingClientRect();
      const view = pre.getBoundingClientRect();
      const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.nodeValue.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) {
          // Only the part of the line the block shows (it scrolls sideways).
          const seen = { left: Math.max(r.left, view.left), right: Math.min(r.right, view.right), top: Math.max(r.top, view.top), bottom: Math.min(r.bottom, view.bottom) };
          if (seen.right <= seen.left || seen.bottom <= seen.top) continue;
          if (hit(seen, bar)) found.push(node.nodeValue.slice(0, 40));
        }
      }
    }
    return found;
  });
const alpha = (locator) =>
  locator.evaluate((n) => {
    const c = getComputedStyle(n).backgroundColor;
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return 0;
    const parts = m[1].split(/[,\s/]+/).filter(Boolean);
    return parts.length === 4 ? Number(parts[3]) : 1;
  });

for (const width of WIDTHS) {
  test.describe(`code block toolbar at ${width.name} wide`, () => {
    test.use({ viewport: width.viewport });

    test("the toolbar never covers code, wrapped or not", async ({ page }) => {
      await start(page);
      const block = page.locator("#pane-lesson .code-block").filter({ hasText: "LONG-LINE-END" });
      await block.scrollIntoViewIfNeeded();
      await expect(block.locator(".code-tools")).toBeVisible();
      const unwrapped = await overlaps(page);
      const wrap = block.getByRole("button", { name: "Wrap long lines" });
      await wrap.click();
      await expect(wrap).toHaveAttribute("aria-pressed", "true");
      await wrap.hover();
      await page.screenshot({ path: shot(`lesson-code-toolbar-${width.name}.png`) });
      expect(unwrapped, "unwrapped").toEqual([]);
      expect(await overlaps(page), "wrapped").toEqual([]);
    });

    for (const theme of THEMES)
      test(`every button state has an opaque background (${theme})`, async ({ page }) => {
        await start(page, { theme });
        const block = page.locator("#pane-lesson .code-block").filter({ hasText: "LONG-LINE-END" });
        await block.scrollIntoViewIfNeeded();
        const wrap = block.getByRole("button", { name: "Wrap long lines" });
        const copy = block.getByRole("button", { name: "Copy code" });
        for (const button of [wrap, copy]) {
          await page.mouse.move(0, 0);
          expect(await alpha(button), "rest").toBe(1);
          await button.hover();
          expect(await alpha(button), "hover").toBe(1);
          const box = await button.boundingBox();
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.down();
          expect(await alpha(button), "held down").toBe(1);
          await page.mouse.up();
          await page.mouse.move(0, 0);
          await button.focus();
          await page.keyboard.press("Shift");
          expect(await alpha(button), "focus").toBe(1);
        }
        // Pressed (Wrap on), at rest and under the pointer; the keyboard still toggles it.
        await wrap.focus();
        if ((await wrap.getAttribute("aria-pressed")) !== "true") await page.keyboard.press("Enter");
        await expect(wrap).toHaveAttribute("aria-pressed", "true");
        await expect(wrap).toBeFocused();
        expect(await alpha(wrap), "pressed").toBe(1);
        await wrap.hover();
        expect(await alpha(wrap), "pressed and hovered").toBe(1);
        await page.keyboard.press(" ");
        await expect(wrap).toHaveAttribute("aria-pressed", "false");
      });
  });
}
