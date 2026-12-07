// Course navigation at 1366×768: the step header stays in view while the
// lesson scrolls and counts steps within the module; the sidebar lists each
// step once, as a compact row, in modules that collapse and remember it; the
// current step is marked and kept in view; the arrow keys move through it.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { shot } from "./screenshots.mjs";
import { UI_ORIGIN } from "../ports.mjs";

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
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText("workspace is ready");
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.removeItem("icode:step-state"));
  await putPreferences(page, { theme: "dark", layout: {} });
  await openAllModules(page);
  await page.reload();
});
// Module choices live in the course preferences, shared by every spec: each test starts and ends with every module open.
async function openAllModules(page) {
  const ids = await page.locator(".step-list [data-module]").evaluateAll((list) => [...new Set(list.map((n) => n.dataset.module))]);
  await putPreferences(page, { modules: Object.fromEntries(ids.map((id) => [id, true])) });
}
test.afterEach(async ({ page }) => {
  if (page.url().startsWith(`${UI_ORIGIN}`)) await openAllModules(page).catch(() => {});
});
async function modulePrefs(page) {
  return page.evaluate(async () => (await (await fetch("/api/preferences")).json()).ui.modules);
}
const toggles = (page) => steps(page).locator(".module-toggle");

test("the step header stays in view while the lesson scrolls, and counts steps within the module", async ({ page }) => {
  await openStep(page, /^1\.2 Python/);
  const head = header(page);
  await expect(head.locator(".step-position")).toHaveText("Step 1.2 · 01 · Trusted retrieval · 2 of 2");
  await expect(head.getByRole("heading", { level: 1 })).toHaveText("Python approved documents");
  await expect(head.locator(".step-tests")).toHaveText("Your code: not run");
  await expect(head.locator(".step-questions")).toHaveText(/^Questions 0\/\d+$/);
  await expect(head.getByRole("button", { name: "Previous step" })).toBeEnabled();
  // A module with one step counts one, whatever the step's id.
  await openStep(page, /^6\.1 Pane layout/);
  await expect(head.locator(".step-position")).toHaveText("Step 6.1 · Learner layout · 1 of 1");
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
  await openStep(page, /^1\.1 Approved/);
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  await page.getByRole("button", { name: "Run tests", exact: true }).click();
  await expect(header(page).locator(".step-tests")).toHaveText(/Your code: (passing|failing)/, { timeout: 30000 });
  const state = (await header(page).locator(".step-tests").textContent()).includes("passing") ? /Tests passing|Complete/ : /In progress/;
  await expect(steps(page).getByRole("button", { name: /^1\.1 Approved/ })).toHaveAccessibleName(state);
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
  // Rows are compact, in one type size; a title wraps to two lines at most.
  const sizes = await rows.evaluateAll((list) => list.map((n) => [Math.round(n.getBoundingClientRect().height), Math.round(n.querySelector(".step-title").getBoundingClientRect().height / parseFloat(getComputedStyle(n.querySelector(".step-title")).lineHeight)), getComputedStyle(n).fontSize, getComputedStyle(n.querySelector(".number")).fontSize, getComputedStyle(n.querySelector(".step-title")).fontSize]));
  for (const [height, lines, ...fonts] of sizes) {
    expect(height).toBeLessThanOrEqual(56);
    expect(lines).toBeLessThanOrEqual(2);
    expect(new Set(fonts).size).toBe(1);
  }
  // A title too long for one line wraps and shows in full instead of being cut at the row's width.
  const wrapped = sizes.findIndex(([, lines]) => lines === 2);
  expect(wrapped, "a fixture title long enough to wrap").toBeGreaterThanOrEqual(0);
  expect(await rows.nth(wrapped).locator(".step-title").evaluate((t) => t.scrollHeight <= t.clientHeight + 1), "a two-line title is not clipped").toBe(true);
  // A clipped title (more than two lines) gets a tooltip with the full text; a title that fits gets none.
  const cut = await rows.evaluateAll((list) => list.findIndex((n) => { const t = n.querySelector(".step-title"); return t.scrollHeight > t.clientHeight + 1; }));
  if (cut >= 0) {
    await rows.nth(cut).hover();
    await expect(rows.nth(cut)).toHaveAttribute("title", await rows.nth(cut).locator(".step-title").textContent());
  }
  const fits = await rows.evaluateAll((list) => list.findIndex((n) => { const t = n.querySelector(".step-title"); return t.scrollHeight <= t.clientHeight + 1; }));
  await rows.nth(fits).hover();
  await expect(rows.nth(fits)).toHaveAttribute("title", "");
  // Modules show progress and collapse; the choice survives a reload.
  const toggle = nav.getByRole("button", { name: /02 · Application workbench/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggle).toContainText("0/3");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(nav.getByRole("button", { name: /^2\.1 Your first live preview/ })).toBeHidden();
  const moduleId = (await toggle.getAttribute("aria-controls")).replace("module-steps-", "");
  await expect.poll(async () => (await modulePrefs(page))[moduleId]).toBe(false);
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(nav.getByRole("button", { name: /^2\.1 Your first live preview/ })).toBeVisible();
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
  await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("Pane layout");
  await page.keyboard.press("Enter");
  await expect(header(page).getByRole("heading", { level: 1 })).toHaveText("Pane layout");
  await expect(module).toHaveAttribute("aria-expanded", "true");
  const current = nav.locator('[aria-current="step"]');
  await expect(current).toHaveCount(1);
  await expect(current).toContainText("Pane layout");
  await expect(current).toBeInViewport({ ratio: 1 });
});

test("the arrow keys move through the step list; Enter opens a step; Left and Right close and open modules", async ({ page }) => {
  await openStep(page, /^1\.1 Approved/);
  const nav = steps(page);
  const current = nav.locator('[aria-current="step"]');
  await current.focus();
  await page.keyboard.press("ArrowDown");
  await expect(nav.getByRole("button", { name: /^1\.2 Python/ })).toBeFocused();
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
  await expect(nav.getByRole("button", { name: /^1\.1 Approved/ })).toBeFocused();
  // One tab stop for the whole list.
  expect(await nav.locator('button[tabindex="0"]').count()).toBe(1);
});

test("the step list keeps exactly one Tab stop when the current step's module is closed", async ({ page }) => {
  await openStep(page, /^1\.2 Python/);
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
  await openStep(page, /^1\.1 Approved/);
  await page.locator(".lesson-nav").getByRole("button", { name: "Mark complete" }).click();
  await expect(page.locator(".lesson-nav").getByRole("button", { name: "Mark incomplete" })).toBeVisible();
  const nav = steps(page);
  for (const section of await nav.locator("section.course-module").all()) {
    const names = await section.locator("button.exercise").evaluateAll((list) => list.map((n) => n.textContent));
    const complete = names.filter((n) => n.endsWith(", Complete")).length;
    await expect(section.locator(".module-progress [aria-hidden]")).toHaveText(`${complete}/${names.length}`);
  }
  await expect(nav.getByRole("button", { name: /01 · Trusted retrieval/ })).toContainText("1/2");
  await expect(nav.getByRole("button", { name: /^1\.1 Approved/ })).toHaveAccessibleName(/Complete$/);
  // Mark it incomplete again so other tests start from a clean course.
  await page.locator(".lesson-nav").getByRole("button", { name: "Mark incomplete" }).click();
  await expect(nav.getByRole("button", { name: /01 · Trusted retrieval/ })).toContainText("0/2");
});

test("learners see step numbers within each module; folder ids with gaps stay internal", async ({ page }) => {
  // The fixture's folders jump 08 → 09 … 18 → 40; the numbers shown do not.
  const nav = steps(page);
  await expect(nav.locator("button.exercise").first()).toBeVisible();
  const numbers = await nav.locator("button.exercise .number").allTextContents();
  expect(numbers.slice(0, 8)).toEqual(["1.1", "1.2", "2.1", "2.2", "2.3", "3.1", "3.2", "4.1"]);
  expect(numbers.slice(8, 18)).toEqual(Array.from({ length: 10 }, (_, i) => "5." + (i + 1)));
  expect(numbers.at(-1)).toBe("6.1");
  expect(numbers.filter((n) => /^\d\d$/.test(n))).toEqual([]);
  // The step header, the lesson and the palette use the same number.
  await openStep(page, /^6\.1 Pane layout/);
  await expect(header(page).locator(".step-position")).toContainText("Step 6.1");
  await expect(page.locator(".lesson-panel .eyebrow").first()).toHaveText("STEP · 6.1");
  await expect(page.getByRole("region", { name: "What to do" }).locator(".task-step")).toHaveText("Step 6.1");
  await page.keyboard.press("Control+Shift+P");
  await page.getByRole("dialog").getByRole("combobox").fill("#pane layout");
  await expect(page.getByRole("dialog").getByRole("option").first()).toContainText("6.1 Pane layout");
  await page.keyboard.press("Escape");
  // The course outline on the home page.
  await page.getByRole("navigation", { name: "Course pages" }).getByRole("button", { name: "Course home" }).click();
  const outline = page.getByRole("region", { name: "Course outline" });
  const row = outline.getByRole("button", { name: /^6\.1 · Pane layout/ });
  await expect(row.locator(".number")).toHaveText("6.1");
  await expect(row.locator(".step-title")).toHaveText("Pane layout");
  await expect(outline.locator(".exercise .number")).not.toContainText(["40"]);
  // Folder ids stay the key for saved state.
  expect(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("icode:step-state") || "{}")))).toContain("40");
});

test("the sidebar summary counts complete steps from the same states as the rows and modules", async ({ page }) => {
  const summary = page.locator(".sidebar .course-progress");
  const nav = steps(page);
  await expect(nav.locator("button.exercise").first()).toBeVisible();
  const total = await nav.locator("button.exercise").count();
  const counts = async () => ({
    summary: Number((await summary.textContent()).match(/^(\d+) of (\d+) steps complete$/)[1]),
    rows: await nav.locator("button.exercise").evaluateAll((list) => list.filter((n) => n.textContent.endsWith(", Complete")).length),
    modules: await nav.locator(".module-progress [aria-hidden]").evaluateAll((list) => list.reduce((sum, n) => sum + Number(n.textContent.split("/")[0]), 0)),
  });
  await expect(summary).toHaveText(new RegExp(` of ${total} steps complete$`));
  await openStep(page, /^1\.1 Approved/);
  const lessonNav = page.locator(".lesson-nav");
  if (await lessonNav.getByRole("button", { name: "Mark incomplete" }).isVisible()) await lessonNav.getByRole("button", { name: "Mark incomplete" }).click();
  await expect(lessonNav.getByRole("button", { name: "Mark complete" })).toBeVisible();
  const before = await counts();
  expect(before.rows).toBe(before.summary);
  expect(before.modules).toBe(before.summary);
  // Tests passing on a step with no check questions completes it in every count.
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("icode:step-state") || "{}");
    localStorage.setItem("icode:step-state", JSON.stringify({ ...state, "03": { visited: true, tests: "passing", questions: 0 } }));
  });
  await page.reload();
  await expect(summary).toHaveText(`${before.summary + 1} of ${total} steps complete`);
  await expect.poll(counts).toEqual({ summary: before.summary + 1, rows: before.summary + 1, modules: before.summary + 1 });
  await openStep(page, /^1\.1 Approved/);
  await lessonNav.getByRole("button", { name: "Mark complete" }).click();
  await expect(summary).toHaveText(`${before.summary + 2} of ${total} steps complete`);
  await expect.poll(counts).toEqual({ summary: before.summary + 2, rows: before.summary + 2, modules: before.summary + 2 });
  await lessonNav.getByRole("button", { name: "Mark incomplete" }).click();
  await expect(summary).toHaveText(`${before.summary + 1} of ${total} steps complete`);
});

for (const theme of THEMES)
  test(`axe: the step header and the sidebar have no WCAG A/AA violations in the ${theme} theme`, async ({ page }) => {
    await putPreferences(page, { theme });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await openStep(page, /^6\.1 Pane layout/);
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
    const results = await new AxeBuilder({ page }).include(".sidebar").include(".step-heading").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
  });

test("modules start closed except the one holding the current step, which opens and stays in view", async ({ page }) => {
  await putPreferences(page, { modules: {} });
  await page.reload();
  // With no choices, every module is closed until a step is open.
  for (const t of await toggles(page).all()) await expect(t).toHaveAttribute("aria-expanded", "false");
  await page.locator(".sidebar-bar").getByRole("button", { name: "Next incomplete step" }).click();
  await expect(header(page).getByRole("heading", { level: 1 })).toHaveText("Approved documents only");
  const nav = steps(page);
  await expect(nav.getByRole("button", { name: /01 · Trusted retrieval/ })).toHaveAttribute("aria-expanded", "true");
  for (const name of [/02 · Application workbench/, /03 · Hostile content/, /Learner layout/])
    await expect(nav.getByRole("button", { name })).toHaveAttribute("aria-expanded", "false");
  await expect(nav.locator('[aria-current="step"]')).toBeInViewport();
  // A module toggle is a disclosure button with a chevron.
  const toggle = nav.getByRole("button", { name: /02 · Application workbench/ });
  await expect(toggle).toHaveAttribute("aria-controls", /module-steps-/);
  await expect(toggle.locator("svg.icon")).toHaveCount(1);
});

test("module choices persist in the course preferences across reloads", async ({ page }) => {
  await openStep(page, /^1\.1 Approved/);
  await putPreferences(page, { modules: {} });
  await page.reload();
  const toggle = steps(page).getByRole("button", { name: /03 · Hostile content/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect.poll(async () => (await modulePrefs(page))[(await toggle.getAttribute("aria-controls")).replace("module-steps-", "")]).toBe(true);
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(steps(page).getByRole("button", { name: /^3\.1 Hostile content/ })).toBeVisible();
});

test("module toggles work from the keyboard: Enter and Space flip them", async ({ page }) => {
  const toggle = steps(page).getByRole("button", { name: /02 · Application workbench/ });
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggle).toBeFocused();
});

test("Expand all and Collapse all sit in the sidebar header and on the course home outline", async ({ page }) => {
  const bar = page.locator(".sidebar-bar");
  const collapse = bar.getByRole("button", { name: "Collapse all modules" });
  await collapse.hover();
  await expect(page.locator(".tip-layer, [role=tooltip]").filter({ hasText: "Collapse all modules" }).first()).toBeVisible();
  await collapse.click();
  for (const t of await toggles(page).all()) await expect(t).toHaveAttribute("aria-expanded", "false");
  await bar.getByRole("button", { name: "Expand all modules" }).click();
  for (const t of await toggles(page).all()) await expect(t).toHaveAttribute("aria-expanded", "true");
  // The course home outline uses the same rows and the same pair of buttons.
  await page.getByRole("navigation", { name: "Course pages" }).getByRole("button", { name: "Course home" }).click();
  const outline = page.getByRole("region", { name: "Course outline" });
  const list = outline.getByRole("navigation", { name: "Outline", exact: true });
  await outline.getByRole("button", { name: "Collapse all modules" }).click();
  for (const t of await list.locator(".module-toggle").all()) await expect(t).toHaveAttribute("aria-expanded", "false");
  await outline.getByRole("button", { name: "Expand all modules" }).click();
  const row = list.getByRole("button", { name: /^1\.1 · Approved/ });
  await expect(row).toBeVisible();
  // Step links are rows, not chips: no background at rest, a token background on hover and a visible focus ring.
  expect(await row.evaluate((n) => getComputedStyle(n).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  await list.getByRole("button", { name: /01 · Trusted retrieval/ }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(row).toBeFocused();
  expect(await row.evaluate((n) => getComputedStyle(n).outlineStyle)).not.toBe("none");
  await expect(row.locator(".step-mark")).toHaveCount(1);
  await page.screenshot({ path: shot("course-home-outline-1366.png") });
  // Keyboard: Left closes the outline module, Right opens it again.
  await row.focus();
  await page.keyboard.press("ArrowLeft");
  const outlineToggle = list.getByRole("button", { name: /01 · Trusted retrieval/ });
  await expect(outlineToggle).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(outlineToggle).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ArrowRight");
  await expect(outlineToggle).toHaveAttribute("aria-expanded", "true");
});
