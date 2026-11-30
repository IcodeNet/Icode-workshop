// Lesson text that points at the UI: a reference reveals its control (opening
// a collapsed pane, the right view or the right output panel first), scrolls
// it into view, highlights it briefly and moves focus to it. A control that is
// not on the page gets a short note instead.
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
const lesson = (page) => page.locator(".lesson-panel .lesson-html").first();
const ref = (page, name) => lesson(page).getByRole("link", { name, exact: true });

async function openUiStep(page, ui = {}) {
  await page.goto("/");
  await putPreferences(page, { theme: "dark", layout: {}, tourDone: true, ...ui });
  await page.reload();
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /^U1\.1 UI references/ }).click();
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText("workspace is ready");
  await expect(ref(page, "Run tests")).toBeVisible();
}
/** The colour of an ordinary link in the lesson panel. */
const plainLinkColour = (page) => page.locator(".lesson-panel").first().getByRole("link", { name: "Give feedback on this exercise" }).evaluate((n) => getComputedStyle(n).color);
/** Clicking a reference focuses the control, marks it and scrolls it into view. */
async function expectRevealed(page, name, control) {
  await ref(page, name).click();
  await expect(control).toBeFocused();
  await expect(control).toHaveClass(/ui-highlight/);
  await expect(control).toBeInViewport();
}

test("references render as links; unknown targets and generic bold words stay plain bold", async ({ page }) => {
  await openUiStep(page);
  const html = lesson(page);
  await expect(html.locator("a.ui-ref")).toHaveCount(21);
  // **Run tests** links itself; **Tools** does not; an unknown target is bold text.
  await expect(ref(page, "Run tests")).toHaveAttribute("href", "#ui=run-tests");
  await expect(html.locator("strong", { hasText: "Tools" }).locator("xpath=ancestor::a")).toHaveCount(0);
  await expect(html.getByRole("link", { name: "Nowhere" })).toHaveCount(0);
  await expect(html.locator("strong", { hasText: "Nowhere" })).toHaveCount(1);
  // A link, not a chip: an underline, no border and no fill, in the colour of the lesson's other links.
  const plain = await plainLinkColour(page);
  const style = await ref(page, "Run tests").evaluate((n) => {
    const s = getComputedStyle(n);
    return { border: [s.borderTopStyle, s.borderRightStyle, s.borderBottomStyle, s.borderLeftStyle], fill: s.backgroundColor, underline: s.textDecorationLine, color: s.color };
  });
  expect(style).toEqual({ border: ["none", "none", "none", "none"], fill: "rgba(0, 0, 0, 0)", underline: "underline", color: plain });
});

for (const theme of THEMES)
  test(`a reference has the colour of the lesson's other links in the ${theme} theme`, async ({ page }) => {
    await openUiStep(page, { theme });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const colour = await ref(page, "Run tests").evaluate((n) => getComputedStyle(n).color);
    expect(colour).toBe(await plainLinkColour(page));
  });

test("each kind of target is revealed, highlighted and focused: workbench controls, views, output panels, header and sidebar", async ({ page }) => {
  await openUiStep(page);
  await expectRevealed(page, "Run tests", page.locator('[data-ui="run-tests"]'));
  await expectRevealed(page, "Your code", page.getByRole("tab", { name: "Your code", exact: true }));
  // A control inside another view: the view opens first.
  await expectRevealed(page, "Reset your code to the starter", page.getByRole("button", { name: "Reset your code to the starter", exact: true }));
  await expect(page.getByRole("tab", { name: "Starter", exact: true })).toHaveAttribute("aria-selected", "true");
  // An output panel: the tab is selected and its panel shows.
  await expectRevealed(page, "Actions", page.getByRole("tab", { name: /^Actions/ }));
  await expect(page.getByRole("tab", { name: /^Actions/ })).toHaveAttribute("aria-selected", "true");
  await expectRevealed(page, "Test results", page.getByRole("tab", { name: "Test results", exact: true }));
  await expectRevealed(page, "Next step", page.locator(".step-heading").getByRole("button", { name: "Next step" }));
  // A disabled control (nothing to save) is marked, with a note on why; focus stays on the link.
  await ref(page, "Save").click();
  await expect(page.locator('[data-ui="save"]')).toHaveClass(/ui-highlight/);
  await expect(page.locator(".ui-notice")).toHaveText("Nothing to save: your code matches your course folder.");
  await expect(ref(page, "Save")).toBeFocused();
  await expectRevealed(page, "Commands", page.locator(".topbar").getByRole("button", { name: "Commands", exact: true }));
  // A lesson target that is not a control: it takes focus for the reveal.
  await expectRevealed(page, "check questions", page.locator(".lesson-panel .check-question").first());
  // The highlight ends.
  await expect(page.locator(".ui-highlight")).toHaveCount(0, { timeout: 4000 });
});

test("targets inside collapsed panes: the pane opens first", async ({ page }) => {
  await openUiStep(page);
  // Collapse the steps pane and the output drawer.
  await page.keyboard.press("Control+b");
  await expect(page.locator("#pane-steps")).toBeHidden();
  await page.keyboard.press("Control+j");
  await expect(page.locator("#pane-output")).toHaveClass(/output-collapsed/);
  await expectRevealed(page, "Steps", page.locator("#pane-steps .step-list"));
  await expect(page.locator("#pane-steps")).toBeVisible();
  await expectRevealed(page, "Test results", page.getByRole("tab", { name: "Test results", exact: true }));
  await expect(page.locator("#pane-output")).not.toHaveClass(/output-collapsed/);
  // Collapse the workbench: a workbench control brings it back.
  await page.locator("#pane-workbench").getByRole("button", { name: /Collapse/ }).first().click();
  await expect(page.locator("#pane-workbench")).toBeHidden();
  await expectRevealed(page, "Compare", page.getByRole("tab", { name: "Compare", exact: true }));
  await expect(page.locator("#pane-workbench")).toBeVisible();
});

test("a target that is not on the page gets a note beside the link; focus stays on the link", async ({ page }) => {
  await openUiStep(page);
  const link = ref(page, "cost banner");
  await link.click();
  const note = page.locator(".ui-notice");
  await expect(note).toHaveText(/cost banner appears here while course resources are running/);
  await expect(page.locator(".ui-notice-region")).toHaveAttribute("aria-live", "polite");
  await expect(link).toBeFocused();
  const [a, n] = [await link.boundingBox(), await note.boundingBox()];
  expect(n.y).toBeGreaterThanOrEqual(a.y + a.height);
  await page.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
});

test("with reduced motion the control is marked without animating, and scrolling is instant", async ({ page }) => {
  await openUiStep(page, { motion: "reduce" });
  await ref(page, "Run tests").click();
  const control = page.locator('[data-ui="run-tests"]');
  await expect(control).toHaveClass(/ui-highlight/);
  const [duration, outline] = await control.evaluate((n) => [parseFloat(getComputedStyle(n).animationDuration), getComputedStyle(n).outlineStyle]);
  expect(duration).toBeLessThan(0.01);
  expect(outline).toBe("solid");
});

test("keyboard: Enter on a reference reveals its control", async ({ page }) => {
  await openUiStep(page);
  await ref(page, "Solution").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Solution", exact: true })).toBeFocused();
});

// Every reference whose control changes something when pressed.
const MUTATING = ["Run tests", "Reset your code to the starter", "Replace your code with the solution", "Save", "More actions", "Next step", "Previous step", "Next incomplete step", "Export progress", "Commands", "Shortcuts", "Preferences", "Compare", "Actions"];
const MUTATION = /\/api\/(test-stream|reset|replace-workspace|file|select|progress|playground|migrate)/;

/** Watches for anything a control press would do. */
function watch(page) {
  const seen = { requests: [], dialogs: [] };
  page.on("request", (r) => r.method() !== "GET" || /\/api\/progress/.test(r.url()) ? MUTATION.test(r.url()) && seen.requests.push(r.method() + " " + new URL(r.url()).pathname) : null);
  page.on("dialog", (d) => (seen.dialogs.push(d.message()), d.dismiss()));
  page.on("download", (d) => seen.requests.push("download " + d.suggestedFilename()));
  return seen;
}
async function expectNothingPressed(page, seen, name) {
  await page.waitForTimeout(150);
  expect(seen.requests, name + ": requests").toEqual([]);
  expect(seen.dialogs, name + ": confirmations").toEqual([]);
  await expect(page.getByRole("dialog"), name + ": dialogs").toHaveCount(0);
  await expect(page.locator(".heading h1"), name + ": still on the step").toHaveText("UI references");
  await expect(page.locator('[data-ui="more-actions"]'), name + ": menu").toHaveAttribute("aria-expanded", "false");
}

test("holding or repeating Enter or Space on a reference never presses the control it reveals", async ({ page }) => {
  test.setTimeout(120000);
  await openUiStep(page);
  const seen = watch(page);
  for (const name of MUTATING) {
    for (const key of ["Enter", " "]) {
      await ref(page, name).focus();
      // A held key: one press and its auto-repeats, then the release.
      for (let i = 0; i < 4; i++) await page.keyboard.down(key);
      await page.keyboard.up(key);
      await expectNothingPressed(page, seen, `${name} (${key === " " ? "Space" : key} held)`);
    }
  }
});

test("after the key is released, a separate deliberate press works", async ({ page }) => {
  await openUiStep(page);
  const seen = watch(page);
  // Run tests: revealed by Enter, focused on release, pressed on purpose.
  await ref(page, "Run tests").focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  const run = page.locator('[data-ui="run-tests"]');
  await expect(run).not.toBeFocused();
  await page.keyboard.up("Enter");
  await expect(run).toBeFocused();
  expect(seen.requests).toEqual([]);
  const request = page.waitForRequest((r) => r.url().includes("/api/test-stream"));
  await page.keyboard.press("Enter");
  await request;
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText(/PASS|FAIL/, { timeout: 30000 });
  // Reset: the destructive confirmation appears only for the deliberate press.
  await ref(page, "Reset your code to the starter").focus();
  for (let i = 0; i < 4; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  const reset = page.getByRole("button", { name: "Reset your code to the starter", exact: true });
  await expect(reset).toBeFocused();
  expect(seen.dialogs).toEqual([]);
  await page.keyboard.press("Enter");
  await expect.poll(() => seen.dialogs.length).toBe(1);
  expect(seen.dialogs[0]).toMatch(/^Reset your code to the starter\?/);
});

for (const theme of THEMES)
  test(`axe: references, a highlighted control and the note pass in the ${theme} theme`, async ({ page }) => {
    await openUiStep(page, { theme });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await ref(page, "Run tests").click();
    await expect(page.locator('[data-ui="run-tests"]')).toHaveClass(/ui-highlight/);
    await ref(page, "cost banner").click();
    await expect(page.locator(".ui-notice")).toBeVisible();
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
    const results = await new AxeBuilder({ page }).include(".lesson-panel").include(".ui-notice-region").include(".task-strip").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
  });
