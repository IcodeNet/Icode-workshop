// The guided tour at 1366×768: it starts once on the first step, walks the
// seven stops with a highlight on each, is keyboard-operable and skippable,
// remembers dismissal as a preference, replays from the palette and the help
// dialog, respects reduced motion and passes axe in every theme.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { shot } from "./screenshots.mjs";
import { UI_ORIGIN } from "../ports.mjs";

test.use({ viewport: { width: 1366, height: 768 }, storageState: { cookies: [], origins: [] } });

const TITLES = [
  "Read the lesson here",
  "Write your code here",
  "This line tells you what to do next",
  "Run the tests",
  "Read what failed",
  "Stuck? Look, then compare",
  "Check your understanding, then move on",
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
const storedTourDone = (page) => page.evaluate(async () => (await (await fetch("/api/preferences")).json()).ui.tourDone);
async function fresh(page, ui = {}) {
  await page.goto("/");
  await putPreferences(page, { theme: "dark", motion: "system", tourDone: false, ...ui });
  await page.evaluate(() => localStorage.clear());
  await page.reload();
}
async function openStep(page, label = /1\.1 Approved/) {
  await page.getByRole("button", { name: label }).first().click();
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText("workspace is ready");
}
const tour = (page) => page.getByRole("dialog", { name: /./ }).filter({ has: page.locator("#tour-title") });

test.afterEach(async ({ page }) => {
  if (page.url().startsWith(`${UI_ORIGIN}`)) await putPreferences(page, { theme: "dark", motion: "system", tourDone: true, logoAnimation: true }).catch(() => {});
});

test("the tour starts on the first step, highlights each stop, and moves with the keyboard", async ({ page }) => {
  await fresh(page);
  await expect(tour(page)).toHaveCount(0);
  await openStep(page);
  const dialog = tour(page);
  await expect(dialog).toBeVisible();
  for (const [i, title] of TITLES.entries()) {
    await expect(dialog.getByRole("heading", { level: 2 })).toHaveText(title);
    await expect(dialog).toContainText(i + 1 + " of 7");
    // Measured once the popover is placed against its settled target.
    await expect(dialog).toHaveAttribute("data-placed", "true");
    // Focus is on the stop, so it is announced and Enter works at once.
    await expect(dialog.locator("#tour-title")).toBeFocused();
    // Exactly one target is highlighted, it is on screen, and the popover does not cover it.
    const target = page.locator(".tour-target");
    await expect(target).toHaveCount(1);
    await expect(target).toBeInViewport();
    // Polled: a notice that arrives in the header moves the target, and the
    // popover follows a frame later (data-placed is false meanwhile).
    await expect
      .poll(async () => {
        if ((await dialog.getAttribute("data-placed")) !== "true") return "placing";
        const [t, d] = [await target.boundingBox(), await dialog.boundingBox()];
        if (!(d.x >= 0 && d.y >= 0 && d.x + d.width <= 1366 && d.y + d.height <= 768)) return "outside the window";
        if (t.width < 900 && t.height < 500 && !(d.x >= t.x + t.width || d.x + d.width <= t.x || d.y >= t.y + t.height || d.y + d.height <= t.y)) return "covers its target";
        return "beside";
      }, { message: title + ": popover inside the window and beside its target" })
      .toBe("beside");
    if (i === 1) await expect(page.getByRole("tab", { name: "Your code", exact: true })).toHaveAttribute("aria-selected", "true");
    if (i === 3) await expect(target).toHaveText("Run tests");
    if (i === 2) await page.screenshot({ path: shot("tour-1366.png") });
    // Shift+Enter goes back, Enter goes on.
    if (i === 2) {
      await page.keyboard.press("Shift+Enter");
      await expect(dialog.getByRole("heading", { level: 2 })).toHaveText(TITLES[1]);
      await page.keyboard.press("Enter");
      await expect(dialog.getByRole("heading", { level: 2 })).toHaveText(title);
    }
    await page.keyboard.press("Enter");
  }
  await expect(dialog.getByRole("heading", { level: 2 })).toHaveText("That is the whole loop");
  await expect(page.locator(".tour-target")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(tour(page)).toHaveCount(0);
  await expect.poll(() => storedTourDone(page)).toBe(true);
  // Finished: it does not start again, on another step or after a reload.
  await openStep(page, /^1\.2 Python/);
  await page.reload();
  await openStep(page);
  await page.waitForTimeout(500);
  await expect(tour(page)).toHaveCount(0);
});

test("the tour never blocks the page, can be skipped at any stop with Escape or Skip, and stays dismissed", async ({ page }) => {
  await fresh(page);
  await openStep(page);
  const dialog = tour(page);
  await expect(dialog).toBeVisible();
  // Not modal: the workbench stays usable while the tour is open.
  await expect(dialog).toHaveAttribute("aria-modal", "false");
  await expect(page.locator(".dialog-backdrop")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("tab", { name: "Starter", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Starter", exact: true })).toHaveAttribute("aria-selected", "true");
  // Skip from a middle stop.
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(dialog).toContainText("3 of 7");
  await dialog.getByRole("button", { name: "Skip tour", exact: true }).click();
  await expect(tour(page)).toHaveCount(0);
  await expect(page.locator(".tour-target")).toHaveCount(0);
  await expect.poll(() => storedTourDone(page)).toBe(true);
  // The preference alone keeps it dismissed in a browser that has not seen it.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await openStep(page);
  await page.waitForTimeout(500);
  await expect(tour(page)).toHaveCount(0);
  // Escape skips too.
  await fresh(page);
  await openStep(page);
  await expect(tour(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tour(page)).toHaveCount(0);
  await expect.poll(() => storedTourDone(page)).toBe(true);
});

test("the tour replays from the palette and from the keyboard shortcuts dialog", async ({ page }) => {
  await fresh(page, { tourDone: true });
  await openStep(page);
  await expect(tour(page)).toHaveCount(0);
  await page.keyboard.press("Control+Shift+P");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill(">start the tour");
  await expect(palette.getByRole("option").first()).toContainText("Start the tour");
  await page.keyboard.press("Enter");
  await expect(tour(page)).toContainText("1 of 7");
  await page.keyboard.press("Escape");
  await expect(tour(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Shortcuts", exact: true }).click();
  await page.getByRole("button", { name: "Start the tour", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
  await expect(tour(page)).toContainText("1 of 7");
  await expect(tour(page).locator("#tour-title")).toBeFocused();
});

test("on a step without tests the tour leaves out the Run tests stop", async ({ page }) => {
  await fresh(page, { tourDone: true });
  await openStep(page, /Recap: what we learned/);
  await page.keyboard.press("Control+Shift+P");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill(">start the tour");
  await expect(palette.getByRole("option").first()).toContainText("Start the tour");
  await page.keyboard.press("Enter");
  await expect(tour(page)).toContainText("1 of 6");
  const titles = [];
  for (let i = 0; i < 6; i++) {
    await expect(tour(page)).toContainText(i + 1 + " of 6");
    titles.push(await tour(page).getByRole("heading", { level: 2 }).textContent());
    await tour(page).locator("#tour-title").focus();
    await page.keyboard.press("Enter");
  }
  expect(titles).not.toContain("Run the tests");
  await page.keyboard.press("Escape");
});

test("with reduced motion the highlight does not animate", async ({ page }) => {
  await fresh(page, { motion: "reduce" });
  await openStep(page);
  await expect(page.locator(".tour-target")).toHaveCount(1);
  expect(await page.locator(".tour-target").evaluate((n) => getComputedStyle(n).animationName)).toBe("none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await putPreferences(page, { motion: "system", tourDone: false });
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await openStep(page);
  await expect(page.locator(".tour-target")).toHaveCount(1);
  expect(await page.locator(".tour-target").evaluate((n) => getComputedStyle(n).animationName)).toBe("none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(() => page.locator(".tour-target").evaluate((n) => getComputedStyle(n).animationName)).toBe("tour-pulse");
});

for (const theme of ["dark", "light", "high-contrast"])
  test(`axe: the tour passes in the ${theme} theme at every stop`, async ({ page }) => {
    await fresh(page, { theme });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await openStep(page);
    const dialog = tour(page);
    for (let i = 0; i <= 7; i++) {
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.animationName === "tour-pulse"));
      const results = await new AxeBuilder({ page }).include(".tour").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(results.violations.map((v) => v.id + ": " + v.nodes.map((n) => n.target.join(" ")).join(" | ")), theme + " stop " + (i + 1)).toEqual([]);
      if (i < 7) await dialog.getByRole("button", { name: i === 6 ? "Finish" : "Next", exact: true }).click();
    }
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).options({ iframes: false }).analyze();
    expect(results.violations.map((v) => v.id), theme + " whole page with the tour open").toEqual([]);
  });

test("focus: each stop takes it, Ctrl/Cmd+. brings it back, and ending the tour returns it", async ({ page }) => {
  await fresh(page);
  // Started on the first step: focus was on the step's row in the sidebar.
  const row = page.getByRole("button", { name: /1\.1 Approved/ }).first();
  await row.focus();
  await page.keyboard.press("Enter");
  const dialog = tour(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("role", "dialog");
  await expect(dialog).toHaveAttribute("aria-modal", "false");
  await expect(dialog).toHaveAccessibleName("Read the lesson here");
  await expect(dialog.locator("#tour-title")).toBeFocused();
  await expect(dialog.locator(".tour-hint")).toContainText(/(Ctrl|⌘) \. brings you back here; Escape ends the tour\./);
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(dialog.locator("#tour-title")).toBeFocused();
  // The learner tries something, then comes back with the shortcut, even from the editor.
  await page.getByRole("textbox", { name: "Your code editor" }).focus();
  await page.keyboard.press("ControlOrMeta+.");
  await expect(dialog.locator("#tour-title")).toBeFocused();
  await expect(dialog).toContainText("2 of 7");
  // Done returns focus to the row it started from.
  for (let i = 2; i <= 7; i++) await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(tour(page)).toHaveCount(0);
  await expect(row).toBeFocused();
  // Started from the palette while on the Starter tab: Escape ends it and
  // focus goes back to that tab, not to the palette that is gone.
  const starter = page.getByRole("tab", { name: "Starter", exact: true });
  await starter.focus();
  await page.keyboard.press("Control+Shift+P");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill(">start the tour");
  await expect(palette.getByRole("option").first()).toContainText("Start the tour");
  await page.keyboard.press("Enter");
  await expect(tour(page).locator("#tour-title")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(tour(page)).toHaveCount(0);
  await expect(starter).toBeFocused();
  // When that element is gone, focus goes to the step's primary control, Run tests.
  await page.keyboard.press("Control+Shift+P");
  await palette.getByRole("combobox").fill(">start the tour");
  await expect(palette.getByRole("option").first()).toContainText("Start the tour");
  await page.keyboard.press("Enter");
  await expect(tour(page).locator("#tour-title")).toBeFocused();
  await page.evaluate(() => document.querySelectorAll('[role="tablist"][aria-label="Code view"] [role="tab"]').forEach((t) => t.textContent === "Starter" && t.remove()));
  await page.keyboard.press("Escape");
  await expect(tour(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "What to do" }).getByRole("button", { name: "Run tests", exact: true })).toBeFocused();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
});

for (const [width, height] of [[600, 800], [390, 844]])
  test(`on a narrow screen (${width}×${height}) every stop opens its tab, highlights a visible target and places the popover beside it`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await fresh(page, { layout: {} });
    await page.waitForFunction(() => document.querySelector("#pane-steps button.exercise"));
    const row = page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /^1\.1 Approved/ });
    // The steps open over the content; choosing a step closes them.
    await expect(async () => {
      if (!(await row.isVisible())) await page.getByRole("button", { name: "Expand steps", exact: true }).click();
      await row.click({ timeout: 2000 });
      await expect(page.locator(".heading h1")).toHaveText("Approved documents only", { timeout: 2000 });
    }).toPass({ timeout: 20000 });
    const dialog = tour(page);
    await expect(dialog).toBeVisible();
    const tabs = page.getByRole("tablist", { name: "Panes" });
    const expectedTab = ["Lesson", "Your code", "Your code", "Your code", "Output", "Your code", null];
    for (const [i, title] of TITLES.entries()) {
      await expect(dialog.getByRole("heading", { level: 2 })).toHaveText(title);
      await expect(dialog).toHaveAttribute("data-placed", "true");
      if (expectedTab[i]) await expect(tabs.getByRole("tab", { name: new RegExp("^" + expectedTab[i]) })).toHaveAttribute("aria-selected", "true");
      const target = page.locator(".tour-target");
      await expect(target, title).toHaveCount(1);
      await expect(target, title).toBeVisible();
      await expect(target, title).toBeInViewport();
      // The popover is placed against its target, never centred, and beside it unless the target fills the screen.
      await expect(dialog, title + ": placed against its target").not.toHaveAttribute("data-side", "center");
      await expect
        .poll(async () => {
          const [t, d, side] = [await target.boundingBox(), await dialog.boundingBox(), await dialog.getAttribute("data-side")];
          if (side === "inside") return "inside";
          const overlap = !(d.x >= t.x + t.width - 1 || d.x + d.width <= t.x + 1 || d.y >= t.y + t.height - 1 || d.y + d.height <= t.y + 1);
          return overlap ? `covers its target (${side} t=${JSON.stringify(t)} d=${JSON.stringify(d)})` : "beside";
        }, { message: title + ": popover beside its target" })
        .toMatch(/^(beside|inside)$/);
      await dialog.getByRole("button", { name: i === TITLES.length - 1 ? "Finish" : "Next", exact: true }).click();
    }
  });

// The hippo in the corner of the tour and of the help dialog.
const mark = (scope) => scope.locator(".hippo-mark");
async function openHelp(page) {
  await page.locator(".heading h1").click();
  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help).toBeVisible();
  return help;
}

test("the hippo sits in the tour and in help, hidden from assistive technology and never focusable", async ({ page }) => {
  await fresh(page);
  await openStep(page);
  const dialog = tour(page);
  await expect(dialog).toHaveAttribute("data-placed", "true");
  for (const scope of [dialog]) {
    await expect(mark(scope)).toBeVisible();
    await expect(mark(scope)).toHaveAttribute("aria-hidden", "true");
    await expect(mark(scope).locator("img")).toHaveAttribute("alt", "");
    await expect(scope.getByRole("img")).toHaveCount(0);
  }
  // Top-left corner: left of and level with the stop count.
  const [m, count, box] = [await mark(dialog).boundingBox(), await dialog.locator(".tour-count").boundingBox(), await dialog.boundingBox()];
  expect(m.x - box.x).toBeLessThan(24);
  expect(m.y - box.y).toBeLessThan(24);
  expect(m.x + m.width).toBeLessThanOrEqual(count.x);
  // Never a Tab stop: Tab from the title goes to a button.
  await dialog.locator("#tour-title").focus();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => Boolean(document.activeElement.closest(".hippo-mark")))).toBe(false);
  }
  await dialog.getByRole("button", { name: "Skip tour", exact: true }).click();
  const help = await openHelp(page);
  await expect(mark(help)).toBeVisible();
  await expect(mark(help)).toHaveAttribute("aria-hidden", "true");
  await expect(help.getByRole("img")).toHaveCount(0);
  // The accessibility tree of both shows no image.
  expect(await help.ariaSnapshot()).not.toMatch(/img/);
});

// Resolves once the mark has shown no animation for 600 ms (a blink lasts
// about 260 ms). Used between blinks, so each cue starts from a still mark.
const quiet = (hippo, ms = 600) =>
  hippo.evaluate(
    (n, ms) =>
      new Promise((resolve) => {
        let timer;
        const check = () => {
          clearTimeout(timer);
          if (!n.dataset.anim) timer = setTimeout(done, ms);
        };
        const done = () => {
          observer.disconnect();
          resolve();
        };
        const observer = new MutationObserver(check);
        observer.observe(n, { attributes: true, attributeFilter: ["data-anim"] });
        check();
      }),
    ms,
  );

test("the hippo blinks when the stop changes and on hover, and is pleased on the last stop", async ({ page }) => {
  await fresh(page, { motion: "allow" });
  await openStep(page);
  const dialog = tour(page);
  const hippo = mark(dialog);
  await expect(hippo).toHaveAttribute("data-motion", "animated");
  // The mark blinks once as the tour opens. Let that finish first: a cue that
  // arrives while a blink is still showing leaves data-anim at "blink", which
  // is no change for the record below (slow runners, such as CI, hit this).
  await quiet(hippo);
  // A record of every animation the mark plays.
  await hippo.evaluate((n) => {
    window.__hippo = [];
    new MutationObserver(() => n.dataset.anim && window.__hippo.push(n.dataset.anim)).observe(n, { attributes: true, attributeFilter: ["data-anim"] });
  });
  const played = () => page.evaluate(() => window.__hippo.slice());
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect.poll(played).toContain("blink");
  await quiet(hippo);
  await page.evaluate(() => (window.__hippo.length = 0));
  await page.mouse.move(0, 0);
  await dialog.hover();
  await expect.poll(played).toContain("blink");
  for (let i = 2; i < 7; i++) await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(dialog).toContainText("7 of 7");
  await expect.poll(played).toContain("happy");
});

test("with reduced motion the hippo is still: no animation on hover or a new stop", async ({ page }) => {
  await fresh(page, { motion: "reduce" });
  await openStep(page);
  const dialog = tour(page);
  const hippo = mark(dialog);
  await expect(hippo).toHaveAttribute("data-motion", "static");
  await expect(hippo.locator("svg")).toBeHidden();
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await dialog.hover();
  await page.waitForTimeout(300);
  await expect(hippo).not.toHaveAttribute("data-anim", /./);
  expect(await hippo.evaluate((n) => getComputedStyle(n).animationName)).toBe("none");
  await dialog.getByRole("button", { name: "Skip tour", exact: true }).click();
  const help = await openHelp(page);
  await expect(mark(help)).toHaveAttribute("data-motion", "static");
});

test('with "Animate the logo" off the hippo is still too: no animation on hover or a new stop', async ({ page }) => {
  await fresh(page, { logoAnimation: false });
  await openStep(page);
  const dialog = tour(page);
  const hippo = mark(dialog);
  await expect(hippo).toHaveAttribute("data-motion", "static");
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await dialog.hover();
  await page.waitForTimeout(300);
  await expect(hippo).not.toHaveAttribute("data-anim", /./);
  expect(await hippo.evaluate((n) => getComputedStyle(n).animationName)).toBe("none");
  await dialog.getByRole("button", { name: "Skip tour", exact: true }).click();
  const help = await openHelp(page);
  await expect(mark(help)).toHaveAttribute("data-motion", "static");
});

test("at 390 px the hippo fits: no overflow in the tour or in help", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fresh(page, { layout: {} });
  await page.waitForFunction(() => document.querySelector("#pane-steps button.exercise"));
  const row = page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /^1\.1 Approved/ });
  await expect(async () => {
    if (!(await row.isVisible())) await page.getByRole("button", { name: "Expand steps", exact: true }).click();
    await row.click({ timeout: 2000 });
    await expect(page.locator(".heading h1")).toHaveText("Approved documents only", { timeout: 2000 });
  }).toPass({ timeout: 20000 });
  const dialog = tour(page);
  await expect(dialog).toHaveAttribute("data-placed", "true");
  const fits = (scope) => scope.evaluate((n) => [n.scrollWidth <= n.clientWidth, n.getBoundingClientRect().right <= innerWidth, document.documentElement.scrollWidth <= innerWidth]);
  expect(await fits(dialog)).toEqual([true, true, true]);
  expect(await mark(dialog).evaluate((n, d) => n.getBoundingClientRect().right <= d.getBoundingClientRect().right, await dialog.elementHandle())).toBe(true);
  await dialog.getByRole("button", { name: "Skip tour", exact: true }).click();
  const help = await openHelp(page);
  expect(await fits(help)).toEqual([true, true, true]);
});
