// Nothing floats see-through over content. On the key screens (course home, a lesson with code blocks, the
// workbench with its code scrolled, Compare, the output, the lesson search with its results, the narrow steps
// overlay and the command palette), in every theme and at 1366, 1360 and 390 wide,
// every scroll container is scrolled part way, and then every positioned element (sticky, fixed or
// absolute) that is painted over content must:
// - have an opaque background: its own, or one of its ancestors' that paints above that content;
// - be on top: elementFromPoint at its text lands on it;
// - inside a lesson, never cover the text of the lesson itself (a toolbar takes its own space).
import { test, expect } from "@playwright/test";
import { shot } from "./screenshots.mjs";
import { audit } from "./overlay-audit.mjs";

const THEMES = ["dark", "light", "high-contrast"];
const WIDTHS = [
  { name: "1366", viewport: { width: 1366, height: 768 } },
  { name: "1360", viewport: { width: 1360, height: 768 } },
  { name: "390", viewport: { width: 390, height: 844 } },
];
const DEFAULT_UI = { theme: "dark", uiScale: 100, editorFont: "system-mono", editorFontSize: 12, motion: "reduce", restoreScroll: false, softWrap: false, dismissedWarnings: [], shortcuts: {}, layout: {}, tourDone: true };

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
async function start(page, ui) {
  await page.goto("/");
  await page.evaluate(() => (localStorage.clear(), sessionStorage.clear()));
  await putPreferences(page, { ...DEFAULT_UI, ...ui });
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#pane-steps button.exercise"));
}
async function openStep(page, label, title) {
  const expand = page.getByRole("button", { name: "Expand steps", exact: true });
  if (await expand.isVisible()) await expand.click();
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: label }).click();
  await expect(page.locator(".step-heading h1, .heading h1").first()).toHaveText(title);
  await page.waitForFunction(() => !document.querySelector(".app [aria-busy='true']"));
}
/** On a phone width the panes are tabs: show one. */
async function showPane(page, name) {
  const tabs = page.getByRole("tablist", { name: "Panes" });
  if (await tabs.isVisible()) await tabs.getByRole("tab", { name: new RegExp("^" + name) }).click();
}

/** The audit at the top of every scroll container and again part way down (each pass scrolls first). */
const runAudit = async (page, where) => {
  if (process.env.OVERLAY_DEBUG) console.log("audit", where, new Date().toISOString().slice(11, 19));
  const problems = [];
  let checked = 0;
  for (const fraction of [0, 0.4]) {
    await page.evaluate(audit, fraction);
    await page.waitForTimeout(150);
    const pass = await page.evaluate(audit, fraction);
    problems.push(...pass.problems.map((p) => (fraction ? "scrolled: " : "top: ") + p));
    if (process.env.OVERLAY_DEBUG) console.log("  pass", fraction, pass.ms + " ms", pass.checked);
    checked += pass.checked;
  }
  return { where, problems: [...new Set(problems)], checked };
};

for (const width of WIDTHS) {
  test.describe(`floating elements at ${width.name} wide`, () => {
    test.use({ viewport: width.viewport });
    for (const theme of THEMES)
      test(`nothing floats see-through over content (${theme})`, async ({ page }) => {
        test.setTimeout(120000);
        const reports = [];
        await start(page, { theme, softWrap: true });
        // Course home.
        // Course home: what a fresh start shows.
        await expect(page.locator(".lesson-html").first()).toBeVisible();
        reports.push(await runAudit(page, "home"));
        // A lesson with code blocks (blocks start wrapped, so Wrap is pressed).
        await openStep(page, /W1\.1 Wide content/, "Wide content");
        await showPane(page, "Lesson");
        reports.push(await runAudit(page, "lesson with code"));
        // A long lesson beside a long file, both scrolled.
        await openStep(page, /Pane layout/, "Pane layout");
        reports.push(await runAudit(page, "lesson scrolled"));
        await showPane(page, "Your code");
        reports.push(await runAudit(page, "workbench with code scrolled"));
        // Compare.
        await page.getByRole("tablist", { name: "Code view" }).getByRole("tab", { name: /Compare/ }).click();
        reports.push(await runAudit(page, "compare"));
        // Output after a run.
        await showPane(page, "Your code");
        await page.getByRole("button", { name: "Run tests", exact: true }).first().click();
        await showPane(page, "Output");
        await expect(page.locator("#pane-output, [data-ui='output']").first()).toBeVisible();
        await page.waitForTimeout(1500);
        reports.push(await runAudit(page, "output"));
        // Layers that open over everything: the steps overlay (narrow), the command palette, the More menu.
        const expand = page.getByRole("button", { name: "Expand steps", exact: true });
        if (await expand.isVisible()) {
          await expand.click();
          reports.push(await runAudit(page, "steps overlay"));
          await page.keyboard.press("Escape");
          const collapse = page.getByRole("button", { name: "Collapse steps", exact: true }).first();
          if (await collapse.isVisible()) await collapse.click();
        }
        // The lesson search and its results list in the steps pane (over the step list as it scrolls).
        const expandForSearch = page.getByRole("button", { name: "Expand steps", exact: true });
        if (await expandForSearch.isVisible()) await expandForSearch.click();
        const search = page.getByRole("combobox", { name: "Search lesson text" });
        await search.fill("approved");
        const results = page.getByRole("listbox", { name: "Search results" });
        await expect(results.getByRole("option").first()).toBeVisible();
        await search.press("ArrowDown");
        reports.push(await runAudit(page, "lesson search results"));
        // The list and its selected row are opaque themselves: they open over the step list.
        for (const part of [results, results.locator("[aria-selected='true']")])
          expect(await part.evaluate((n) => { const m = getComputedStyle(n).backgroundColor.match(/rgba?\(([^)]+)\)/); const p = m ? m[1].split(/[,\s/]+/).filter(Boolean) : []; return p.length >= 4 ? Number(p[3]) : m ? 1 : 0; }), "search results background").toBe(1);
        await search.press("Escape");
        await search.press("Escape");
        const collapseAfterSearch = page.getByRole("button", { name: "Collapse steps", exact: true }).first();
        if (await page.getByRole("tablist", { name: "Panes" }).isVisible() && (await collapseAfterSearch.isVisible())) await collapseAfterSearch.click();
        // The palette's "Search lesson text" row.
        await page.keyboard.press("ControlOrMeta+k");
        await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("step");
        reports.push(await runAudit(page, "command palette"));
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog", { name: "Command palette" })).toHaveCount(0);
        if (theme === "dark") await page.screenshot({ path: shot(`overlays-${width.name}.png`) });
        const failures = reports.filter((r) => r.problems.length).map((r) => r.where + ": " + r.problems.join("; "));
        expect(failures).toEqual([]);
        expect(reports.reduce((n, r) => n + r.checked, 0), "the audit found floating elements to check").toBeGreaterThan(0);
      });
  });
}
