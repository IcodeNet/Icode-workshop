// A workbench that explains itself, at 1366×768: steps open on Your code, the
// code starts in the top half, every control says what it does, Compare names
// both sides, the "What to do" strip names the task and the next action, and
// reset and replace actions ask first, name unsaved edits and keep a backup.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { expectEditor, fillEditor, moreAction } from "./editor.mjs";
import { shot } from "./screenshots.mjs";
import { headerSettled, startFresh } from "./fresh-state.mjs";
import { UI_ORIGIN } from "../ports.mjs";

const THEMES = ["dark", "light", "high-contrast"];
test.use({ viewport: { width: 1366, height: 768 } });

async function openStep(page, label) {
  await page.getByRole("button", { name: label }).first().click();
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText("workspace is ready");
}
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
// Preferences are stored on the shared fixture course: put back the theme, the pane layout (a test may
// collapse panes) and the Compare layout, so later specs start from the default workbench.
test.afterEach(async ({ page }) => {
  if (page.url().startsWith(`${UI_ORIGIN}`)) await putPreferences(page, { theme: "dark", layout: {}, diffLayout: "auto" }).catch(() => {});
});
const workbench = (page) => page.locator("#pane-workbench");
const strip = (page) => page.getByRole("region", { name: "What to do" });

/** Every visible button and field in the workbench: name, description, tooltip on hover and focus. */
async function checkTips(page, where) {
  const controls = await workbench(page).locator("button:visible, select:visible, summary:visible, input:visible").all();
  expect(controls.length, where + ": controls").toBeGreaterThan(3);
  for (const control of controls) {
    const { name, description } = await control.evaluate((el) => {
      const text = (ids) => (ids || "").split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
      const labels = el.labels ? [...el.labels].map((l) => l.textContent).join(" ") : "";
      return { name: (el.getAttribute("aria-label") || text(el.getAttribute("aria-labelledby")) || el.textContent || labels).trim(), description: text(el.getAttribute("aria-describedby")) };
    });
    expect(name, where + ": accessible name").toBeTruthy();
    expect(description, where + ": tooltip of " + name).toBeTruthy();
    expect(description, where + ": tooltip of " + name + " says more than the label").not.toBe(name);
  }
  // Hover and keyboard focus show the same words as the description.
  const sample = workbench(page).locator(':is(button, select, summary, input)[data-tip]:visible:not([disabled])');
  for (const control of (await sample.all()).slice(0, 12)) {
    const id = await control.getAttribute("data-tip");
    const words = await page.locator("#" + CSS_escape(id)).textContent();
    // A scroll hides the tooltip: bring the control into view first.
    await control.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    await control.hover();
    await expect(page.locator(".tip-layer"), where + ": hover tooltip").toHaveText(words);
    await page.mouse.move(2, 2);
    await control.focus();
    await expect(page.locator(".tip-layer"), where + ": focus tooltip").toHaveText(words);
    await control.blur();
    await expect(page.locator(".tip-layer")).toHaveCount(0);
  }
}
const CSS_escape = (id) => id.replace(/([^a-zA-Z0-9_-])/g, "\\$1");

test("a step opens on Your code with the code in the top half, and each view says what it is", async ({ page }) => {
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  const yours = page.getByRole("tab", { name: "Your code", exact: true });
  await expect(yours).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tablist", { name: "Code view" }).getByRole("tab")).toHaveText(["Your code", "Starter", "Solution", "Compare"]);
  const editor = page.getByRole("textbox", { name: "Your code editor" });
  await expect(editor).toBeVisible();
  const pane = await workbench(page).boundingBox();
  const code = await editor.boundingBox();
  expect(code.y - pane.y, "code starts in the top half of the workbench").toBeLessThan(pane.height / 2);
  const line = page.locator(".tab-description");
  await expect(line).toContainText("Your code: where you write and run");
  await page.getByRole("tab", { name: "Starter", exact: true }).click();
  await expect(line).toContainText("Starter: what you began with, read-only");
  await page.getByRole("tab", { name: "Solution", exact: true }).click();
  await expect(line).toContainText("Solution: a reference answer, read-only");
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  await page.screenshot({ path: shot("workbench-your-code-1366.png") });
  // The tests panel explains itself before the first run.
  await page.getByRole("tablist", { name: "Output panels" }).getByRole("tab", { name: "Test results" }).click();
  await expect(page.locator("pre.notice")).toHaveText("No run yet — Run tests to see which checks fail.");
});

test("every workbench control has an accessible name and a tooltip on hover and focus", async ({ page }) => {
  test.setTimeout(90000);
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  await checkTips(page, "Your code");
  // Escape hides a tooltip.
  const starter = page.getByRole("tab", { name: "Starter", exact: true });
  await starter.scrollIntoViewIfNeeded();
  await page.waitForTimeout(100);
  await starter.focus();
  await expect(page.locator(".tip-layer")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".tip-layer")).toHaveCount(0);
  await (await moreAction(page, "Reset your code to the starter")).hover();
  await expect(page.locator(".tip-layer")).toContainText("Destructive");
  await page.screenshot({ path: shot("workbench-more-actions-1366.png") });
  await checkTips(page, "Your code with More actions open");
  await page.keyboard.press("Escape");
  for (const tab of ["Starter", "Solution", "Compare"]) {
    await page.getByRole("tab", { name: tab, exact: true }).click();
    if (tab === "Compare") await expect(page.getByLabel("Diff summary")).toBeVisible();
    await checkTips(page, tab);
  }
  // Destructive actions say so.
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  for (const name of ["Delete", "Reset this file to the starter", "Reset your code to the starter", "Start from your previous step's code"]) {
    const button = await moreAction(page, name);
    expect(await button.evaluate((el) => document.getElementById(el.getAttribute("data-tip")).textContent), name).toMatch(/Destructive/);
  }
});

test("Compare names both sides by source and file, and the picker chooses the two versions", async ({ page }) => {
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  await page.getByRole("tab", { name: "Compare", exact: true }).click();
  const left = page.getByLabel("Compare left version");
  const right = page.getByLabel("Compare right version");
  await expect(left.locator("option:checked")).toHaveText("Your code");
  await expect(right.locator("option:checked")).toHaveText("Solution");
  await expect(page.locator(".diff-explain")).toHaveText("Red lines are only in Your code. Green lines are only in Solution. Unchanged lines are in both.");
  await left.selectOption("problem");
  const head = page.getByRole("region", { name: "Diff of index.mjs" }).locator(".diff-side-head");
  // The workbench at 1366 is too narrow for two columns of code: Compare opens unified.
  await expect(head.locator("th")).toHaveText("− Starter · index.mjs + Solution · index.mjs");
  await expect(page.locator(".diff-explain")).toContainText("only in Starter");
  await page.screenshot({ path: shot("workbench-compare-1366.png") });
  await page.getByRole("button", { name: "Side by side", exact: true }).click();
  await expect(head.locator("th")).toHaveText(["Starter · index.mjs", "Solution · index.mjs"]);
  await page.getByRole("button", { name: "Swap sides", exact: true }).click();
  await expect(head.locator("th")).toHaveText(["Solution · index.mjs", "Starter · index.mjs"]);
  await right.selectOption("playground");
  await expect(head.locator("th")).toHaveText(["Solution · index.mjs", "Your code · index.mjs"]);
  await page.getByRole("button", { name: "Unified", exact: true }).click();
  await expect(head).toContainText("Solution · index.mjs");
  await expect(head).toContainText("Your code · index.mjs");
  // Another step's code is named with its step.
  await page.getByText("Other steps", { exact: true }).click();
  await page.getByLabel("Compare right step").selectOption("02");
  await expect(page.locator(".diff-explain")).toContainText("Step 1.2 · Your code");
});

test("Compare opens unified in a narrow pane and side by side in a wide one; a chosen layout is kept across reloads", async ({ page }) => {
  // Start with no layout chosen: an earlier test's choice (or a late write of it) would otherwise hold in the wide pane.
  await startFresh(page);
  await expect.poll(() => page.evaluate(async () => (await (await fetch("/api/preferences")).json()).ui.diffLayout)).toBe("auto");
  await openStep(page, /1\.1 Approved/);
  await page.getByRole("tab", { name: "Compare", exact: true }).click();
  const file = page.getByRole("region", { name: "Diff of index.mjs" });
  const sideBySide = page.getByRole("button", { name: "Side by side", exact: true });
  const unified = page.getByRole("button", { name: "Unified", exact: true });
  const width = () => page.locator(".diff-view").evaluate((n) => n.clientWidth);
  // Narrow pane (1366 wide window): unified, with every code line in one column.
  expect(await width()).toBeLessThan(700);
  await expect(file.locator("table.diff-table.unified")).toBeVisible();
  await expect(unified).toHaveAttribute("aria-pressed", "true");
  await expect(sideBySide).toHaveAttribute("aria-pressed", "false");
  // A wide pane (the workbench maximised) shows the two sides next to each other, and narrow again is unified.
  await page.getByRole("button", { name: "Maximise workbench", exact: true }).click();
  await expect.poll(width).toBeGreaterThanOrEqual(700);
  await expect(file.locator("table.diff-table.split")).toBeVisible();
  await expect(sideBySide).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: shot("workbench-compare-wide.png") });
  await page.getByRole("button", { name: "Restore layout", exact: true }).click();
  await expect.poll(width).toBeLessThan(700);
  await expect(file.locator("table.diff-table.unified")).toBeVisible();
  // No choice yet: links and the address carry no layout.
  await expect(page).not.toHaveURL(/view=/);

  // The learner's choice holds at any width and is kept in the preferences across a reload.
  await sideBySide.click();
  await expect(file.locator("table.diff-table.split")).toBeVisible();
  await expect(page).toHaveURL(/view=split/);
  await expect.poll(() => page.evaluate(async () => (await (await fetch("/api/preferences")).json()).ui.diffLayout)).toBe("split");
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  await page.getByRole("tab", { name: "Compare", exact: true }).click();
  await expect(file.locator("table.diff-table.split")).toBeVisible();
  await expect(sideBySide).toHaveAttribute("aria-pressed", "true");
  // Unified, chosen with the shortcut, holds in a wide pane too.
  await page.locator(".diff-summary").click();
  await page.keyboard.press("u");
  await expect(file.locator("table.diff-table.unified")).toBeVisible();
  await expect.poll(() => page.evaluate(async () => (await (await fetch("/api/preferences")).json()).ui.diffLayout)).toBe("unified");
  await page.reload();
  await expect(page.getByRole("tab", { name: "Compare", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Maximise workbench", exact: true }).click();
  await expect.poll(width).toBeGreaterThanOrEqual(700);
  await expect(file.locator("table.diff-table.unified")).toBeVisible();
});

test("a link's view applies to its own comparison only: a later link without one follows the pane width", async ({ page }) => {
  await page.setViewportSize({ width: 2400, height: 1100 });
  await page.goto("/?diff=01.problem..01.solution&view=unified&file=index.mjs");
  const file = page.getByRole("region", { name: "Diff of index.mjs" });
  expect(await page.locator(".diff-view").evaluate((n) => n.clientWidth)).toBeGreaterThanOrEqual(700);
  await expect(file.locator("table.diff-table.unified")).toBeVisible();
  // The lesson's own diff link carries no view: Compare stays open and shows the wide pane's side by side.
  await page.getByRole("article").getByRole("link", { name: "the step diff" }).click();
  await expect(page).not.toHaveURL(/view=/);
  await expect(file.locator("table.diff-table.split")).toBeVisible();
  await expect(page.getByRole("button", { name: "Side by side", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(file.locator("mark.word-change").first()).toBeVisible();
  // The link changed nothing in the preferences.
  expect(await page.evaluate(async () => (await (await fetch("/api/preferences")).json()).ui.diffLayout)).toBe("auto");
});

test("the What to do strip names the task, shows the test state and makes Run tests the primary action", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  // lab.json#task.
  await expect(strip(page).locator(".task-line")).toHaveText("Make approvedOnly in index.mjs return approved documents only, then run the tests.");
  await expect(strip(page)).toContainText("No run yet");
  // The whole task is on screen at 1366×768 (up to two lines), and is the line's tooltip.
  const line = strip(page).locator(".task-line");
  expect(await line.evaluate((n) => n.scrollHeight <= n.clientHeight + 1 && n.scrollWidth <= n.clientWidth + 1), "task line not cut off").toBe(true);
  await line.hover();
  await expect(page.locator(".tip-layer")).toHaveText(/^Make approvedOnly in index\.mjs return approved documents only, then run the tests\./);
  const run = strip(page).getByRole("button", { name: "Run tests", exact: true });
  await expect(run).toHaveClass(/primary/);
  await expect(page.getByRole("button", { name: "Run tests", exact: true })).toHaveCount(1);
  await run.click();
  await expect(strip(page)).toContainText("✗ Tests fail");
  const failures = strip(page).getByRole("button", { name: "See what failed", exact: true });
  await expect(failures).toHaveClass(/primary/);
  await expect(run).not.toHaveClass(/primary/);
  await failures.click();
  await expect(page.getByRole("tablist", { name: "Output panels" }).getByRole("tab", { name: "Test results" })).toHaveAttribute("aria-selected", "true");
  // Editing makes Run tests the next action again.
  await fillEditor(page, 'export const approvedOnly = (documents) => documents.filter((d) => d.approved)');
  await expect(strip(page)).toContainText("edited since the last run");
  await expect(run).toHaveClass(/primary/);
  // Without a task, the strip asks for passing tests in the entry file.
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: /2\.3 An export app/ }).first().click();
  await expect(strip(page).locator(".task-line")).toHaveText("Make the tests pass in index.mjs.");
});

test("the header chip and the What to do strip show one Your code state, after a reload and beside a Solution run", async ({ page }) => {
  test.setTimeout(90000);
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  const chip = page.locator(".step-heading .step-tests");
  const status = strip(page).locator(".task-status");
  await expect(chip).toHaveText("Your code: not run");
  await expect(status).toHaveText("No run yet");
  await strip(page).getByRole("button", { name: "Run tests", exact: true }).click();
  await expect(chip).toHaveText("Your code: failing", { timeout: 30000 });
  await expect(status).toHaveText("✗ Tests fail");
  // After a reload both read the saved result.
  await page.reload();
  await openStep(page, /1\.1 Approved/);
  await expect(chip).toHaveText("Your code: failing");
  await expect(status).toHaveText("✗ Tests fail");
  // A Solution run is named beside Your code and leaves the chip as it is.
  await page.getByRole("tab", { name: "Solution", exact: true }).click();
  await strip(page).getByRole("button", { name: "Run tests", exact: true }).click();
  await expect(status).toHaveText("✗ Tests fail · Solution: tests pass", { timeout: 30000 });
  await expect(chip).toHaveText("Your code: failing");
  await page.screenshot({ path: shot("workbench-one-test-state-1366.png") });
});

test("a run that does not finish never changes the saved Your code result and says why in the chip and the strip", async ({ page }) => {
  test.setTimeout(90000);
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  const chip = page.locator(".step-heading .step-tests");
  const status = strip(page).locator(".task-status");
  const run = strip(page).getByRole("button", { name: "Run tests", exact: true });
  await run.click();
  await expect(chip).toHaveText("Your code: failing", { timeout: 30000 });
  // The toolchain is missing for the next run.
  const message = ".NET SDK unavailable. Install/configure its toolchain before running this lab.";
  await page.route("**/api/test-stream", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body:
        JSON.stringify({ type: "started", variant: "playground" }) + "\n" +
        JSON.stringify({ type: "result", passed: false, status: "unavailable", runtime: "dotnet", output: message, summary: { status: "unavailable", runtime: "dotnet", durationMs: 4, exitCode: null, diagnostics: [{ level: "error", message }] } }) + "\n",
    }),
  );
  await run.click();
  await expect(status).toHaveText("✗ Tests fail · Tests did not finish: .NET SDK not found");
  await expect(chip).toHaveText("Your code: failing · last run did not finish");
  await expect(run).toHaveClass(/primary/);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("icode:step-state"))["01"].tests)).toBe("failing");
  await page.unroute("**/api/test-stream");
  await page.reload();
  await openStep(page, /1\.1 Approved/);
  await expect(chip).toHaveText("Your code: failing");
  await expect(status).toHaveText("✗ Tests fail");
});

test("a step without tests shows its task, offers no Run tests and no Tests chip, and never ends in a failing run", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/");
  const runs = [];
  page.on("request", (r) => ["/api/test", "/api/test-stream"].includes(new URL(r.url()).pathname) && runs.push(r.url()));
  const header = page.locator(".step-heading");
  // A recap step (isRecap: true).
  await openStep(page, /Recap: what we learned/);
  await expect(header.locator("h1")).toHaveText("Recap: what we learned");
  await expect(strip(page).locator(".task-line")).toHaveText("Read the recap, then go on.");
  await expect(strip(page).locator(".task-status")).toHaveText("No tests in this step");
  await expect(page.getByRole("button", { name: "Run tests", exact: true })).toHaveCount(0);
  await expect(header.locator(".step-tests")).toHaveCount(0);
  await expect(strip(page).getByRole("button", { name: "Next step →", exact: true })).toHaveClass(/primary/);
  // A one-step exercise has no "last step" card.
  await expect(page.getByRole("region", { name: "Exercise complete" })).toHaveCount(0);
  // The shortcut runs nothing either.
  await page.locator("body").press("ControlOrMeta+Enter");
  await page.waitForTimeout(300);
  await expect(strip(page).locator(".task-status")).toHaveText("No tests in this step");
  await page.getByRole("tablist", { name: "Output panels" }).getByRole("tab", { name: "Test results" }).click();
  await expect(page.locator("pre.notice")).toHaveText("This step has no tests. Read the lesson, then go on.");
  await expect(page.locator("body")).not.toContainText(/Tests failing|Tests: failing|no-tests/);
  await page.screenshot({ path: shot("workbench-recap-step-1366.png") });
  await page.getByRole("tablist", { name: "Output panels" }).getByRole("tab", { name: "Console" }).click();
  // A step whose starter has no test files.
  await openStep(page, /Code samples 2\b/);
  await expect(strip(page).locator(".task-line")).toHaveText("Read the lesson, then go on.");
  await expect(page.getByRole("button", { name: "Run tests", exact: true })).toHaveCount(0);
  await expect(header.locator(".step-tests")).toHaveCount(0);
  expect(runs, "no test run was requested").toEqual([]);
  // A step with tests still has both.
  await openStep(page, /1\.1 Approved/);
  await expect(page.getByRole("button", { name: "Run tests", exact: true })).toHaveCount(1);
  await expect(header.locator(".step-tests")).toHaveCount(1);
  // A failing run there, then the recap with Test results still open: nothing of that run stays.
  await strip(page).getByRole("button", { name: "Run tests", exact: true }).click();
  await expect(strip(page)).toContainText("✗ Tests fail", { timeout: 30000 });
  await expect(page.locator("#pane-output")).toContainText(/failing/);
  await page.getByRole("button", { name: /Recap: what we learned/ }).first().click();
  await expect(header.locator("h1")).toHaveText("Recap: what we learned");
  await expect(page.getByRole("tablist", { name: "Output panels" }).getByRole("tab", { name: "Test results" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("pre.notice")).toHaveText("This step has no tests. Read the lesson, then go on.");
  await expect(page.locator("#pane-output")).not.toContainText(/failing|FAILED|PASSED|passing/);
  await expect(page.locator("#pane-output .execution-summary")).toHaveCount(0);
});

test("reset, previous-step and replace actions ask first, name unsaved edits and keep a backup", async ({ page }) => {
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  await fillEditor(page, 'export const approvedOnly = () => "mine"');
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const dialogs = [];
  const all = [];
  const answer = (accept) => page.once("dialog", (d) => (dialogs.push(d.message()), all.push(d.message()), accept ? d.accept() : d.dismiss()));
  // Both "Reset your code to the starter" buttons run the same reset: one request, one confirmation.
  const resets = [];
  page.on("request", (r) => ["/api/reset", "/api/replace-workspace"].includes(new URL(r.url()).pathname) && resets.push(new URL(r.url()).pathname));
  await page.getByRole("tab", { name: "Starter", exact: true }).click();
  answer(false);
  await page.getByRole("button", { name: "Reset your code to the starter", exact: true }).click();
  const fromStarter = dialogs.pop();
  expect(fromStarter).toMatch(/^Reset your code to the starter\? .*backup/);
  expect(fromStarter).not.toMatch(/unsaved/);
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  await expectEditor(page).toBe('export const approvedOnly = () => "mine"');
  // The menu version warns about unsaved edits, and dismissing keeps them.
  await fillEditor(page, 'export const approvedOnly = () => "unsaved"');
  answer(false);
  await (await moreAction(page, "Reset your code to the starter")).click();
  const fromMenu = dialogs.pop();
  expect(fromMenu).toMatch(/^Reset your code to the starter\? .*backup/);
  expect(fromMenu).toMatch(/You have unsaved edits in index\.mjs\. They are lost\./);
  await expectEditor(page).toBe('export const approvedOnly = () => "unsaved"');
  // The Starter view's button gives the same warning, then resets through the same request.
  await page.getByRole("tab", { name: "Starter", exact: true }).click();
  answer(true);
  await page.getByRole("button", { name: "Reset your code to the starter", exact: true }).click();
  expect(dialogs.pop()).toBe(fromMenu);
  await expect(page.getByRole("tab", { name: "Your code", exact: true })).toHaveAttribute("aria-selected", "true");
  await expectEditor(page).toMatch(/TODO: filter to approved documents/);
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText("Backup:");
  expect(resets).toEqual(["/api/reset"]);
  // Replace your code with the solution asks first, in the same words as its button.
  await page.getByRole("tab", { name: "Solution", exact: true }).click();
  answer(false);
  await page.getByRole("button", { name: "Replace your code with the solution", exact: true }).click();
  expect(dialogs.pop()).toMatch(/^Replace your code with the solution\? Your current files are backed up first\.$/);
  // Bring your code from the previous step asks first (step 1.2 follows 1.1).
  await openStep(page, /^1\.2 /);
  answer(false);
  await (await moreAction(page, "Bring your code from the previous step")).click();
  expect(dialogs.pop()).toMatch(/^Bring your code from the previous step\?/);
  answer(false);
  await (await moreAction(page, "Start from your previous step's code")).click();
  expect(dialogs.pop()).toMatch(/^Start from your previous step's code\?/);
  expect(all.length).toBe(6);
  for (const message of all) expect(message).not.toMatch(/playground|problem|Migrate/);
  expect(resets).toEqual(["/api/reset"]);
});

for (const theme of THEMES)
  test(`axe: the workbench passes in the ${theme} theme, with the menu, a tooltip and Compare open`, async ({ page }) => {
    await page.goto("/");
    await putPreferences(page, { theme });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await openStep(page, /1\.1 Approved/);
    const axe = async (label) => {
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
      const results = await new AxeBuilder({ page }).include("#pane-workbench").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).options({ iframes: false }).analyze();
      expect(results.violations.map((v) => v.id + ": " + v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")), label).toEqual([]);
    };
    await axe("Your code");
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("group", { name: "More actions" }).getByRole("button", { name: "New file", exact: true }).hover();
    await expect(page.locator(".tip-layer")).toBeVisible();
    await axe("More actions and a tooltip");
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "Compare", exact: true }).click();
    await expect(page.getByLabel("Diff summary")).toBeVisible();
    await axe("Compare");
  });

test("after a failing run, Run tests and the code views stay in view, the results come into view and each failing test opens to expected and received", async ({ page }) => {
  test.setTimeout(60000);
  // A large window: the results have room to grow (workbench-fit covers 1366×768 and 1280×720).
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  const drawerBefore = (await page.locator("#pane-output").boundingBox()).height;
  const notice = page.locator('[data-testid="test-output"]');
  // The results in view: the part of the output drawer inside the workbench column.
  const inView = () =>
    page.evaluate(() => {
      const column = document.querySelector('[data-scroll-pane="workbench"]').getBoundingClientRect();
      const r = document.getElementById("pane-output").getBoundingClientRect();
      return Math.max(0, Math.min(r.bottom, column.bottom) - Math.max(r.top, column.top));
    });
  const before = await inView();
  await strip(page).getByRole("button", { name: "Run tests", exact: true }).click();
  await expect(strip(page)).toContainText("✗ Tests fail");
  await expect(notice).toContainText("not ok 1");
  await page.waitForTimeout(1200); // the reveal settles
  const column = await page.locator(".workspace-column").boundingBox();
  for (const control of [strip(page).getByRole("button", { name: "Run tests", exact: true }), page.getByRole("tablist", { name: "Code view" }), strip(page).locator(".task-line")]) {
    const box = await control.boundingBox();
    expect(box.y, "stays below the column top").toBeGreaterThanOrEqual(column.y - 1);
    expect(box.y + box.height, "stays above the column bottom").toBeLessThanOrEqual(column.y + column.height + 1);
  }
  const verdict = await page.locator(".test-verdict").boundingBox();
  expect(verdict.y + verdict.height).toBeLessThanOrEqual(column.y + column.height + 1);
  // The drawer comes wholly into view (it scrolls inside), and more of the results show than before the run.
  const shown = await inView();
  expect(shown, "the whole results drawer is in view").toBeGreaterThanOrEqual((await page.locator("#pane-output").boundingBox()).height - 1);
  expect(shown, "no less of the results is in view than before the run").toBeGreaterThanOrEqual(before - 1);
  expect((await page.locator("#pane-output").boundingBox()).height, "the results grow after a failure where there is room").toBeGreaterThan(drawerBefore + 60);
  const rows = page.getByRole("list", { name: "Failing tests" }).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator("summary")).toHaveText("returns only approved documents");
  await expect(rows.first().getByText("Expected", { exact: true })).toBeHidden();
  await rows.first().locator("summary").click();
  await expect(rows.first().getByText("Expected", { exact: true })).toBeVisible();
  await expect(rows.first().locator("dd pre").nth(1)).toContainText("status: 'draft'");
});

// A task long enough to need more than two lines in the strip.
const LONG_TASK = "Implement chunkShaper, northbankKnowledgeStore, reviewKnowledgeStore and projectTable in index.ts so that every chunk keeps its document key, its table name and its position, every store refuses a chunk without an approved source, and the review store keeps the reviewer's note beside each chunk; then run the tests.";
for (const [name, size, collapse] of [
  ["1366×768", { width: 1366, height: 768 }, false],
  ["1360×900 with the steps and lesson panes collapsed", { width: 1360, height: 900 }, true],
]) {
  test(`the pinned workbench bar is opaque and on top while the column scrolls under it (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.route("**/api/exercise?id=40", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), task: LONG_TASK } });
    });
    await startFresh(page);
    await openStep(page, /6\.1 Pane layout/);
    if (collapse) for (const label of ["Collapse steps", "Collapse lesson"]) await page.getByRole("button", { name: label }).first().click();
    await page.getByRole("tab", { name: "Starter", exact: true }).click();
    const column = page.locator('[data-scroll-pane="workbench"]');
    const bar = page.locator(".workbench-bar");
    // Late notices change the column's height, and a scroll made before they
    // arrive is clamped to the shorter overflow: scroll once the header is settled.
    await headerSettled(page);
    await column.evaluate((n) => n.scrollTo(0, 180));
    await expect.poll(() => column.evaluate((n) => n.scrollTop)).toBeGreaterThan(100);
    // Code really is under the bar now, so the checks below mean something.
    const under = await page.evaluate(() => {
      const b = document.querySelector(".workbench-bar").getBoundingClientRect();
      return [...document.querySelectorAll("#workbench-view .code, #workbench-view .cm-line, #workbench-view pre, #workbench-view textarea")].some((n) => {
        const r = n.getBoundingClientRect();
        return r.top < b.bottom && r.bottom > b.top && r.height > 0;
      });
    });
    expect(under, "code scrolled under the bar").toBe(true);
    // Opaque: its background colour has no transparency, so nothing shows through.
    expect(await bar.evaluate((n) => getComputedStyle(n).backgroundColor)).toMatch(/^rgb\(/);
    // On top: at the middle of every piece of text in the bar, the topmost element is part of the bar.
    const covered = await page.evaluate(() => {
      const bar = document.querySelector(".workbench-bar");
      const walker = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
      const misses = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        // Only the part of the text that is shown: a clamped line keeps its hidden lines' boxes.
        const box = node.parentElement.getBoundingClientRect();
        for (const r of range.getClientRects()) {
          if (!r.width || !r.height) continue;
          if (r.top + r.height / 2 > box.bottom || r.top + r.height / 2 < box.top) continue;
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!top || !bar.contains(top)) misses.push(node.textContent.trim().slice(0, 30) + " under " + (top?.className || top?.tagName));
        }
      }
      return misses;
    });
    expect(covered).toEqual([]);
    // The long task can be read in full: "Show all" expands it, "Show less" folds it.
    const line = strip(page).locator(".task-line");
    const more = strip(page).getByRole("button", { name: "Show all" });
    await expect(more).toHaveAttribute("aria-expanded", "false");
    expect(await line.evaluate((n) => n.scrollHeight > n.clientHeight + 1), "the task is clamped").toBe(true);
    await more.click();
    const less = strip(page).getByRole("button", { name: "Show less" });
    await expect(less).toHaveAttribute("aria-expanded", "true");
    expect(await line.evaluate((n) => n.scrollHeight <= n.clientHeight + 1), "the whole task shows").toBe(true);
    await expect(line).toHaveText(LONG_TASK);
    await less.click();
    await expect(strip(page).getByRole("button", { name: "Show all" })).toBeVisible();
  });
}

// A task that wraps to two lines in the strip at desktop widths.
const TWO_LINE_TASK = "Implement tokenize, analyze, buildIndex, matchAny and matchAll in index.mjs so that every term keeps its postings in order, then run the tests.";
for (const theme of THEMES)
  for (const width of [1740, 1366, 390])
    test(`nothing in Your code shows through the pinned workbench bar or covers it (${theme}, ${width} wide)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.route("**/api/exercise?id=40", async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, json: { ...(await response.json()), task: TWO_LINE_TASK } });
      });
      await startFresh(page, { theme });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      // On a phone the steps sit behind a button and the panes behind tabs.
      await page.waitForFunction(() => document.querySelector("#pane-steps button.exercise"));
      const expand = page.getByRole("button", { name: "Expand steps", exact: true });
      if (await expand.isVisible()) await expand.click();
      await page.getByRole("button", { name: /6\.1 Pane layout/ }).first().click();
      await expect(page.locator(".workbench-bar .task-line")).toHaveText(TWO_LINE_TASK);
      // Notices that load late (update check, setup checks, indicators, notifications) move the panes: they answer first.
      await expect
        .poll(() => page.evaluate(() => ["/api/update", "/api/doctor", "/api/indicators", "/api/notifications"].every((path) => performance.getEntriesByType("resource").some((e) => new URL(e.name).pathname === path))), { timeout: 15000 })
        .toBe(true);
      const paneTabs = page.getByRole("tablist", { name: "Panes" });
      if (await paneTabs.isVisible()) await paneTabs.getByRole("tab", { name: /^Your code/ }).click();
      const bar = page.locator(".workbench-bar");
      const strip = bar.locator(".task-strip");
      await expect(page.locator("#workbench-view .cm-content")).toBeVisible();
      if (width > 1000) {
        const lines = await strip.locator(".task-line").evaluate((n) => Math.round(n.clientHeight / parseFloat(getComputedStyle(n).lineHeight)));
        expect(lines, "the task wraps to two lines").toBe(2);
      }
      // The editor scrolls to its last lines, and its scroll container scrolls the editor up under the bar.
      await page.evaluate(() => {
        const bar = document.querySelector(".workbench-bar");
        const view = document.querySelector("#workbench-view");
        const code = view.querySelector(".cm-scroller");
        code.scrollTop = code.scrollHeight;
        let column = bar.parentElement;
        while (column && !(/(auto|scroll)/.test(getComputedStyle(column).overflowY) && column.scrollHeight > column.clientHeight)) column = column.parentElement;
        (column || document.scrollingElement).scrollTop += view.getBoundingClientRect().top - bar.getBoundingClientRect().top + 40;
      });
      await page.mouse.move(1, 1);
      const rows = await page.evaluate(() => {
        const bar = document.querySelector(".workbench-bar").getBoundingClientRect();
        const lines = [...document.querySelectorAll("#workbench-view .cm-line")].filter((n) => {
          const r = n.getBoundingClientRect();
          return r.height && r.top < bar.bottom && r.bottom > bar.top;
        });
        return lines.length;
      });
      expect(rows, "lines of code under the bar").toBeGreaterThan(1);
      // On top: at points across each row of the bar, the topmost element belongs to the bar.
      const misses = await page.evaluate(() => {
        const bar = document.querySelector(".workbench-bar");
        const out = [];
        for (const row of bar.querySelectorAll(".task-strip, .workbench-toolbar")) {
          const r = row.getBoundingClientRect();
          for (const x of [0.02, 0.25, 0.5, 0.75, 0.98])
            for (const y of [0.2, 0.5, 0.8]) {
              const top = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y);
              if (!top || !bar.contains(top)) out.push(row.className + " at " + x + "," + y + ": " + (top?.className || top?.tagName));
            }
        }
        return out;
      });
      expect(misses).toEqual([]);
      // Opaque: the bar looks the same with the code under it and with the code hidden.
      // A page screenshot clipped to the bar, once the bar has kept its place for a few frames (a notice
      // arriving above the panes moves it). An element screenshot could scroll the column first.
      const look = async () => {
        const clip = await page.evaluate(async () => {
          const rect = () => JSON.stringify(document.querySelector(".workbench-bar").getBoundingClientRect());
          const frame = () => new Promise((r) => requestAnimationFrame(r));
          let last = rect();
          for (let still = 0; still < 10; ) {
            await frame();
            const now = rect();
            still = now === last ? still + 1 : 0;
            last = now;
          }
          // Inside the rounded top corners, which show what is behind them by design.
          const { x, y, width, height } = JSON.parse(last);
          const inset = parseFloat(getComputedStyle(document.querySelector(".workbench-bar")).borderTopLeftRadius) || 0;
          return { x: x + inset, y, width: width - 2 * inset, height };
        });
        return { clip, png: await page.screenshot({ clip, animations: "disabled", caret: "hide" }) };
      };
      const withCode = await look();
      await page.addStyleTag({ content: "#workbench-view .cm-editor { visibility: hidden !important; }" });
      const withoutCode = await look();
      expect(withoutCode.clip, "the bar keeps its place").toEqual(withCode.clip);
      expect(withCode.png.equals(withoutCode.png), "the code shows through the bar").toBe(true);
    });

test("the end of a lesson offers one Next; only the last step of a multi-step exercise shows the exercise card", async ({ page }) => {
  await page.goto("/");
  const lessonPane = page.locator("#pane-lesson .lesson-panel");
  const nextControls = lessonPane.getByRole("button", { name: /^Next/ });
  const card = page.getByRole("region", { name: "Exercise complete" });
  // 2.1 is the only step of "Live applications": no card, one Next.
  await openStep(page, /^2\.1 /);
  await expect(lessonPane.locator(".lesson-nav")).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(lessonPane).not.toContainText("Last step of");
  await expect(nextControls).toHaveCount(1);
  await expect(nextControls).toHaveText("Next →");
  // 1.2 ends the two-step "Approval filtering": the card says so, with no Next of its own.
  await openStep(page, /^1\.2 /);
  await expect(card).toContainText("Last step of “Approval filtering”");
  await expect(card.getByRole("button")).toHaveCount(0);
  await expect(nextControls).toHaveCount(1);
  // 1.1 is not a last step: no card.
  await openStep(page, /^1\.1 /);
  await expect(card).toHaveCount(0);
  await expect(nextControls).toHaveCount(1);
});
