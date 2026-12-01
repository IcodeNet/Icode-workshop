// The header at 390 and 1366 wide: the activity bar ("Ready") sits below the
// header actions, never under them, and the section links beside lesson
// headings are 24 × 24 targets (WCAG 2.2 target size). axe runs on both.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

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
async function openStep(page, label) {
  await page.goto("/");
  await putPreferences(page, { theme: "dark", uiScale: 100, density: "comfortable", layout: {}, tourDone: true });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#pane-steps button.exercise"));
  const expand = page.getByRole("button", { name: "Expand steps", exact: true });
  if (await expand.isVisible()) await expand.click();
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: label }).first().click();
  await expect(page.locator(".lesson-html .heading-anchor").first()).toBeAttached();
}
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

for (const viewport of [{ width: 390, height: 844 }, { width: 1366, height: 768 }])
  test.describe(`${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });

    test("the activity bar sits below every header action; section links are 24 × 24 targets; axe passes", async ({ page }) => {
      await openStep(page, /^1\.1 /);
      const bar = page.getByRole("log", { name: "Workshop activity" });
      await expect(bar).toHaveText("Ready");
      const barBox = await bar.boundingBox();
      const actions = await page.locator(".topbar .top-actions > *:visible, .topbar .brand").all();
      expect(actions.length).toBeGreaterThan(3);
      for (const action of actions) {
        const box = await action.boundingBox();
        const name = (await action.getAttribute("aria-label")) || (await action.textContent()).trim().slice(0, 30);
        expect(overlap(box, barBox), name + " overlaps the activity bar").toBe(false);
        expect(box.y + box.height, name + " ends above the activity bar").toBeLessThanOrEqual(barBox.y + 0.5);
      }
      // The text "Ready" is on top where it is drawn.
      const top = await bar.evaluate((n) => {
        const r = n.getBoundingClientRect();
        return n.contains(document.elementFromPoint(r.left + 24, r.top + r.height / 2));
      });
      expect(top, "nothing covers the activity bar").toBe(true);

      // Every section link: at least 24 × 24, and on top at its centre once focused.
      const anchors = page.locator(".lesson-html .heading-anchor");
      expect(await anchors.count()).toBeGreaterThan(0);
      for (const anchor of (await anchors.all()).slice(0, 4)) {
        const box = await anchor.evaluate((n) => { const r = n.getBoundingClientRect(); return { width: r.width, height: r.height }; });
        expect(box.width, "target width").toBeGreaterThanOrEqual(24);
        expect(box.height, "target height").toBeGreaterThanOrEqual(24);
      }
      const first = anchors.first();
      await first.focus();
      await expect(first).toHaveCSS("opacity", "0.8");
      expect(
        await first.evaluate((n) => {
          const r = n.getBoundingClientRect();
          return n.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        }),
        "the focused section link is on top at its centre",
      ).toBe(true);

      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).options({ iframes: false }).analyze();
      expect(results.violations.map((v) => v.id + ": " + v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | "))).toEqual([]);
    });
  });
