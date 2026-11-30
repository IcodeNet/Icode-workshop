// The workbench on a laptop screen: after a failed run the results open
// beside at least eight lines of Your code at 1366×768 (and stay usable at
// 1280×720), Run tests keeps the first row of the "What to do" strip, the
// results scroll inside their drawer, and every output tab can be reached.
import { test, expect } from "@playwright/test";
import { shot } from "./screenshots.mjs";

const SIZES = [
  { name: "1366×768", size: { width: 1366, height: 768 }, lines: 8 },
  { name: "1280×720", size: { width: 1280, height: 720 }, lines: 5 },
];
const OUTPUT_TABS = ["Preview", "Tools", "Console", "Test results", "Actions", "Processes", "Saved", "Update", "Tutor"];
const strip = (page) => page.getByRole("region", { name: "What to do" });

/** A learner's usual screen: no workshop update waiting and no course notices above the panes. */
async function openStep(page, size, label) {
  await page.setViewportSize(size);
  await page.route("**/api/update", (route) => route.fulfill({ json: { behind: 0 } }));
  await page.route("**/api/notifications", (route) => route.fulfill({ json: { notifications: [] } }));
  await page.goto("/");
  // The default pane layout, whatever an earlier spec stored on the shared fixture course.
  await page.evaluate(async () => {
    const { token } = await (await fetch("/api/session")).json();
    for (let i = 0; i < 20; i++) {
      const r = await fetch("/api/preferences", { method: "PUT", headers: { "content-type": "application/json", "x-icode-session": token }, body: JSON.stringify({ ui: { theme: "dark", layout: {} } }) });
      if (r.ok) return;
      await new Promise((res) => setTimeout(res, 250));
    }
    throw new Error("could not store preferences");
  });
  await page.reload();
  await page.getByRole("button", { name: label }).first().click();
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText("workspace is ready");
}

/** Lines of Your code in view: the editor's scroll box, clipped by the column and the pinned bar, in line heights. */
const editorLines = (page) =>
  page.evaluate(() => {
    const column = document.querySelector('[data-scroll-pane="workbench"]').getBoundingClientRect();
    const bar = document.querySelector(".workbench-bar").getBoundingClientRect();
    const box = document.querySelector("#workbench-view .cm-scroller").getBoundingClientRect();
    const line = document.querySelector("#workbench-view .cm-line").getBoundingClientRect().height;
    const top = Math.max(box.top, bar.bottom, column.top);
    const bottom = Math.min(box.bottom, column.bottom, innerHeight);
    return Math.max(0, bottom - top) / line;
  });

/** Whether `locator` lies wholly inside the workbench column, below the pinned bar. */
const inColumn = (locator) =>
  locator.evaluate((node) => {
    const column = document.querySelector('[data-scroll-pane="workbench"]').getBoundingClientRect();
    const bar = document.querySelector(".workbench-bar").getBoundingClientRect();
    const r = node.getBoundingClientRect();
    return r.height > 0 && r.top >= Math.max(column.top, bar.bottom) - 1 && r.bottom <= column.bottom + 1;
  });

for (const { name, size, lines } of SIZES) {
  test(`after a failed run Run tests keeps the strip's first row and ${lines}+ lines of Your code stay beside the results (${name})`, async ({ page }) => {
    test.setTimeout(60000);
    await openStep(page, size, /1\.1 Approved/);
    await strip(page).getByRole("button", { name: "Run tests", exact: true }).click();
    await expect(strip(page)).toContainText("✗ Tests fail");
    await expect(page.locator('[data-testid="test-output"]')).toContainText("not ok 1");
    await page.waitForTimeout(1200); // the reveal settles
    await page.mouse.move(1, 1);
    await page.screenshot({ path: shot("workbench-results-drawer-" + size.width + ".png") });
    // One row: "What to do", the task, the status, See what failed and Run tests share it.
    const row = await page.evaluate(() => {
      const mid = (s) => {
        const r = document.querySelector(s).getBoundingClientRect();
        return r.top + r.height / 2;
      };
      return { where: mid(".task-where"), failures: mid(".task-actions button.primary"), run: mid('[data-ui="run-tests"]'), height: document.querySelector(".task-strip").getBoundingClientRect().height };
    });
    expect(Math.abs(row.run - row.where), "Run tests sits on the first row").toBeLessThan(8);
    expect(Math.abs(row.failures - row.where), "See what failed sits on the first row").toBeLessThan(8);
    expect(row.height, "the strip is one row").toBeLessThan(72);
    // Your code and the results are in view together.
    expect(await editorLines(page), "lines of Your code in view").toBeGreaterThanOrEqual(lines);
    expect(await inColumn(page.locator("#workbench-view .cm-line").first()), "the code's first line is in view").toBe(true);
    expect(await inColumn(page.locator(".test-verdict")), "the verdict is in view").toBe(true);
    expect(await inColumn(page.getByRole("list", { name: "Failing tests" }).getByRole("listitem").first()), "the first failing test is in view").toBe(true);
    // The results scroll inside their drawer, down to the raw output.
    const body = page.locator("#pane-output .output-body");
    expect(await body.evaluate((n) => getComputedStyle(n).overflowY)).toBe("auto");
    expect(await body.evaluate((n) => n.scrollHeight > n.clientHeight), "more results than room: the drawer scrolls").toBe(true);
    await body.evaluate((n) => (n.scrollTop = n.scrollHeight));
    expect(await body.evaluate((n) => Math.abs(n.scrollHeight - n.clientHeight - n.scrollTop) <= 1), "scrolled to the end").toBe(true);
    expect(await editorLines(page), "the editor stays put while the results scroll").toBeGreaterThanOrEqual(lines);
    // Once the learner moves the splitter, it decides the editor's height again.
    const editor = page.locator("#workbench-view .code-editor");
    const drawn = (await editor.boundingBox()).height;
    await page.getByRole("separator", { name: "Resize the editor and the output" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect.poll(async () => (await editor.boundingBox()).height, "the splitter sizes the editor").toBeGreaterThan(drawn + 8);
  });

  test(`every output tab is in view or named by the overflow button, which brings it into view uncovered (${name})`, async ({ page }) => {
    await openStep(page, size, /1\.1 Approved/);
    const list = page.getByRole("tablist", { name: "Output panels" });
    await expect(list.getByRole("tab")).toHaveText(OUTPUT_TABS);
    /** Tabs shown whole inside the row and on top at their centre (nothing covers them). */
    const shown = () =>
      list.evaluate((node) => {
        const box = node.getBoundingClientRect();
        return [...node.querySelectorAll('[role="tab"]')]
          .filter((tab) => {
            const r = tab.getBoundingClientRect();
            if (r.left < box.left - 1 || r.right > box.right + 1) return false;
            return tab.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
          })
          .map((tab) => tab.textContent.trim());
      });
    await list.scrollIntoViewIfNeeded();
    await page.mouse.move(1, 1);
    const before = await shown();
    const hidden = OUTPUT_TABS.filter((tab) => !before.includes(tab));
    expect(hidden.length, "nine tabs do not fit at this width").toBeGreaterThan(0);
    const more = page.locator("#pane-output .tab-overflow");
    await expect(more).toBeVisible();
    await expect(more).toHaveText(hidden.length + " more");
    await expect(more).toHaveAccessibleName("Show " + hidden.length + " more panels: " + hidden.join(", "));
    await page.screenshot({ path: shot("workbench-output-tabs-" + size.width + ".png") });
    await more.click();
    const after = await shown();
    for (const tab of hidden) expect(after, tab + " is brought into view, uncovered").toContain(tab);
    // From the end of the row the button points back to the tabs now out of view at the start.
    const back = OUTPUT_TABS.filter((tab) => !after.includes(tab));
    await expect(more).toHaveAccessibleName("Show " + back.length + " more panels: " + back.join(", "));
    await more.click();
    expect(await shown()).toEqual(before);
    // Each tab still opens its panel.
    for (const tab of ["Saved", "Tutor"]) {
      await list.getByRole("tab", { name: tab, exact: true }).click();
      await expect(list.getByRole("tab", { name: tab, exact: true })).toHaveAttribute("aria-selected", "true");
    }
  });
}
