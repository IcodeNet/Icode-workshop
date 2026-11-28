// Course navigation at 1366×768: the step header stays in view while the
// lesson scrolls and counts steps within the module; the sidebar lists each
// step once, as a compact row, in modules that collapse and remember it; the
// current step is marked and kept in view; the arrow keys move through it.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const THEMES = ["dark", "light", "high-contrast"];
test.use({ viewport: { width: 1366, height: 768 } });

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
const steps = (page) => page.getByRole("navigation", { name: "Steps" });
const header = (page) => page.locator(".step-heading");
async function openStep(page, label) {
  await steps(page).getByRole("button", { name: label }).click();
  await expect(page.getByRole("status").first()).toContainText("workspace is ready");
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.removeItem("icode:collapsed-modules");
    localStorage.removeItem("icode:step-state");
  });
  await putPreferences(page, { theme: "dark", layout: {} });
  await page.reload();
});

test("the step header stays in view while the lesson scrolls, and counts steps within the module", async ({ page }) => {
  await openStep(page, /^02 Python/);
  const head = header(page);
  await expect(head.locator(".step-position")).toHaveText("01 · Trusted retrieval · step 2 of 2");
  await expect(head.getByRole("heading", { level: 1 })).toHaveText("Python approved documents");
  await expect(head).toContainText("Tests: not run");
  await expect(head.locator(".step-questions")).toHaveText(/^Questions 0\/\d+$/);
  await expect(head.getByRole("button", { name: "Previous step" })).toBeEnabled();
  // A module with one step counts one, whatever the step's id.
  await openStep(page, /^40 Pane layout/);
  await expect(head.locator(".step-position")).toHaveText("Learner layout · step 1 of 1");
  // Measured from the bottom of the app header: a notice that arrives late moves both.
  const place = () => head.evaluate((n) => { const r = n.getBoundingClientRect(); const h = document.querySelector(".app-header").getBoundingClientRect().bottom; return { top: Math.round(r.top - h), height: Math.round(r.height), left: Math.round(r.left) }; });
  const before = await place();
  const lesson = page.locator('[data-scroll-pane="lesson"]');
  await lesson.evaluate((n) => n.scrollTo(0, n.scrollHeight));
  expect(await lesson.evaluate((n) => n.scrollTop)).toBeGreaterThan(100);
  await expect(head.getByRole("heading", { level: 1 })).toBeInViewport({ ratio: 1 });
  expect(await place()).toEqual(before);
  // Previous and next say what they do and show their shortcut.
  await expect(head.getByRole("button", { name: "Next step" })).toBeDisabled();
  await head.getByRole("button", { name: "Previous step" }).focus();
  await expect(page.getByRole("tooltip").filter({ hasText: "Previous step" })).toBeVisible();
  await expect(page.getByRole("tooltip").filter({ hasText: "Previous step" }).locator("kbd").first()).toBeVisible();
  await head.getByRole("button", { name: "Previous step" }).click();
  await expect(head.getByRole("heading", { level: 1 })).not.toHaveText("Pane layout");
});

test("test results show in the step header and on the step's sidebar row", async ({ page }) => {
  await openStep(page, /^01 Approved/);
  await page.getByRole("tab", { name: "Playground", exact: true }).click();
  await page.getByRole("button", { name: "Run tests", exact: true }).click();
  await expect(header(page).locator(".step-tests")).toHaveText(/Tests: (passing|failing)/, { timeout: 30000 });
  const state = (await header(page).locator(".step-tests").textContent()).includes("passing") ? /Tests passing|Complete/ : /In progress/;
  await expect(steps(page).getByRole("button", { name: /^01 Approved/ })).toHaveAccessibleName(state);
});

test("the sidebar lists each step once in compact rows, in modules that collapse and remember it", async ({ page }) => {
  const nav = steps(page);
  const rows = nav.locator("button.exercise");
  await expect(rows.first()).toBeVisible();
  const titles = await rows.locator(".step-title").allTextContents();
  expect(new Set(titles).size).toBe(titles.length);
  // No heading in the sidebar repeats a step title.
  const headings = await page.locator(".sidebar").locator("h2, h3, h4").allTextContents();
  for (const t of titles) expect(headings.filter((h) => h.trim() === t.trim())).toEqual([]);
  // Rows are one line, no taller than 36 px, in one type size.
  const sizes = await rows.evaluateAll((list) => list.map((n) => [Math.round(n.getBoundingClientRect().height), getComputedStyle(n).fontSize, getComputedStyle(n.querySelector(".number")).fontSize, getComputedStyle(n.querySelector(".step-title")).fontSize]));
  for (const [height, ...fonts] of sizes) {
    expect(height).toBeLessThanOrEqual(36);
    expect(new Set(fonts).size).toBe(1);
  }
  // A cut-short title gets a tooltip with the full text; a title that fits gets none.
  const cut = await rows.evaluateAll((list) => list.findIndex((n) => { const t = n.querySelector(".step-title"); return t.scrollWidth > t.clientWidth; }));
  expect(cut, "a fixture title long enough to be cut short").toBeGreaterThanOrEqual(0);
  await rows.nth(cut).hover();
  await expect(rows.nth(cut)).toHaveAttribute("title", await rows.nth(cut).locator(".step-title").textContent());
  const fits = await rows.evaluateAll((list) => list.findIndex((n) => { const t = n.querySelector(".step-title"); return t.scrollWidth <= t.clientWidth; }));
  await rows.nth(fits).hover();
  await expect(rows.nth(fits)).toHaveAttribute("title", "");
  // Modules show progress and collapse; the choice survives a reload.
  const toggle = nav.getByRole("button", { name: /02 · Application workbench/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggle).toContainText("0/3");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(nav.getByRole("button", { name: /^03 Your first live preview/ })).toBeHidden();
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(nav.getByRole("button", { name: /^03 Your first live preview/ })).toBeVisible();
  // Next incomplete and export progress are icon buttons in the sidebar header.
  const bar = page.locator(".sidebar-bar");
  await expect(bar.getByRole("button", { name: "Next incomplete step" })).toBeVisible();
  await expect(bar.getByRole("link", { name: "Export progress" })).toBeVisible();
  expect((await bar.boundingBox()).height).toBeLessThanOrEqual(40);
});

test("the current step is marked, kept in view, and its module opens", async ({ page }) => {
  const nav = steps(page);
  const module = nav.getByRole("button", { name: /Learner layout/ });
  await module.click();
  await expect(module).toHaveAttribute("aria-expanded", "false");
  // Open step 40 from the palette while its module is closed.
  await page.keyboard.press("Control+Shift+P");
  await page.getByRole("combobox").fill("Pane layout");
  await page.keyboard.press("Enter");
  await expect(header(page).getByRole("heading", { level: 1 })).toHaveText("Pane layout");
  await expect(module).toHaveAttribute("aria-expanded", "true");
  const current = nav.locator('[aria-current="step"]');
  await expect(current).toHaveCount(1);
  await expect(current).toContainText("Pane layout");
  await expect(current).toBeInViewport({ ratio: 1 });
});

test("the arrow keys move through the step list; Enter opens a step; Left and Right close and open modules", async ({ page }) => {
  await openStep(page, /^01 Approved/);
  const nav = steps(page);
  const current = nav.locator('[aria-current="step"]');
  await current.focus();
  await page.keyboard.press("ArrowDown");
  await expect(nav.getByRole("button", { name: /^02 Python/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(header(page).getByRole("heading", { level: 1 })).toHaveText("Python approved documents");
  await expect(current).toContainText("Python approved documents");
  await current.focus();
  await page.keyboard.press("ArrowLeft");
  const toggle = nav.getByRole("button", { name: /01 · Trusted retrieval/ });
  await expect(toggle).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ArrowDown");
  await expect(nav.getByRole("button", { name: /02 · Application workbench/ })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowRight");
  await expect(nav.getByRole("button", { name: /^01 Approved/ })).toBeFocused();
  // One tab stop for the whole list.
  expect(await nav.locator('button[tabindex="0"]').count()).toBe(1);
});

test("the step list keeps exactly one Tab stop when the current step's module is closed", async ({ page }) => {
  await openStep(page, /^02 Python/);
  const nav = steps(page);
  const stops = nav.locator('button[tabindex="0"]');
  await expect(stops).toHaveCount(1);
  await expect(stops).toHaveAttribute("aria-current", "step");
  const toggle = nav.getByRole("button", { name: /01 · Trusted retrieval/ });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  // The closed module's header takes the stop, and Tab reaches it.
  await expect(stops).toHaveCount(1);
  await expect(stops).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("navigation", { name: "Course pages" }).getByRole("button", { name: "Preferences", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(stops).toHaveCount(1);
  await expect(stops).toHaveAttribute("aria-current", "step");
});

test("module counts and step states come from one source and agree", async ({ page }) => {
  await openStep(page, /^01 Approved/);
  await page.locator(".lesson-nav").getByRole("button", { name: "Mark complete" }).click();
  await expect(page.locator(".lesson-nav").getByRole("button", { name: "Mark incomplete" })).toBeVisible();
  const nav = steps(page);
  for (const section of await nav.locator("section.course-module").all()) {
    const names = await section.locator("button.exercise").evaluateAll((list) => list.map((n) => n.textContent));
    const complete = names.filter((n) => n.endsWith(", Complete")).length;
    await expect(section.locator(".module-progress [aria-hidden]")).toHaveText(`${complete}/${names.length}`);
  }
  await expect(nav.getByRole("button", { name: /01 · Trusted retrieval/ })).toContainText("1/2");
  await expect(nav.getByRole("button", { name: /^01 Approved/ })).toHaveAccessibleName(/Complete$/);
  // Mark it incomplete again so other tests start from a clean course.
  await page.locator(".lesson-nav").getByRole("button", { name: "Mark incomplete" }).click();
  await expect(nav.getByRole("button", { name: /01 · Trusted retrieval/ })).toContainText("0/2");
});

for (const theme of THEMES)
  test(`axe: the step header and the sidebar have no WCAG A/AA violations in the ${theme} theme`, async ({ page }) => {
    await putPreferences(page, { theme });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await openStep(page, /^40 Pane layout/);
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
    const results = await new AxeBuilder({ page }).include(".sidebar").include(".step-heading").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
  });
