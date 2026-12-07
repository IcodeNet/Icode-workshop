// Pane shell: splitters with pointer, touch and keyboard, collapse and
// restore for every pane, maximise and restore, layouts saved per learner and
// per viewport class, reset, no page scroll and axe in every theme. Runs at
// 1366×768, at 1366×768 with 125% browser zoom (1093×614 CSS pixels) and at
// 1440×900.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { DEFAULT_LAYOUTS } from "../../packages/web/src/ux/layout.js";
import { UI_ORIGIN } from "../ports.mjs";

const CONFIGS = [
  { name: "1366×768", use: { viewport: { width: 1366, height: 768 } } },
  { name: "1366×768 at 125% zoom", use: { viewport: { width: 1093, height: 614 }, deviceScaleFactor: 1.25 } },
  { name: "1440×900", use: { viewport: { width: 1440, height: 900 } } },
];
const THEMES = ["dark", "light", "high-contrast"];
const DEFAULT_UI = { theme: "dark", uiScale: 100, editorFont: "system-mono", editorFontSize: 12, motion: "system", restoreScroll: true, dismissedWarnings: [], shortcuts: {}, layout: {} };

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
async function resetPreferences(page) {
  await page.evaluate(() => {
    localStorage.removeItem("icode:preferences");
    sessionStorage.clear();
  });
  await putPreferences(page, DEFAULT_UI);
}
const storedLayout = (page) => page.evaluate(async () => (await (await fetch("/api/preferences")).json()).ui.layout);
async function openStep(page) {
  await page.getByRole("button", { name: /6\.1 Pane layout/ }).first().click();
  await expect(page.locator(".step-heading h1")).toHaveText("Pane layout");
  await expect(page.getByRole("button", { name: "Run tests", exact: true })).toBeEnabled();
}
async function start(page) {
  await page.goto("/");
  await resetPreferences(page);
  await page.reload();
  await openStep(page);
  await settled(page);
}
// Notices that load late (update check, setup checks, indicators,
// notifications) change the height left for the panes: wait for them.
async function settled(page) {
  await expect
    .poll(() => page.evaluate(() => ["/api/update", "/api/doctor", "/api/indicators", "/api/notifications"].every((path) => performance.getEntriesByType("resource").some((e) => new URL(e.name).pathname === path))), { timeout: 15000 })
    .toBe(true)
    .catch(() => {});
  let last = "";
  for (let i = 0; i < 20; i++) {
    const now = await page.evaluate(() => String(document.querySelector(".app-header").getBoundingClientRect().height));
    if (now === last) return;
    last = now;
    await page.waitForTimeout(200);
  }
}
async function palette(page, query, option) {
  await page.keyboard.press("Control+Shift+P");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  await dialog.getByRole("combobox").fill(query);
  await expect(dialog.getByRole("option").first()).toContainText(option);
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
}
async function expectPageFixed(page) {
  const state = await page.evaluate(() => {
    window.scrollTo(0, 5000);
    return { y: Math.round(scrollY), tall: document.documentElement.scrollHeight - innerHeight, wide: document.documentElement.scrollWidth - innerWidth };
  });
  expect(state).toEqual({ y: 0, tall: 0, wide: 0 });
}
const rect = (locator) => locator.evaluate((n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; });
const value = async (locator) => Number(await locator.getAttribute("aria-valuenow"));
const separators = (page) => ({
  steps: page.getByRole("separator", { name: "Resize the steps pane" }),
  lesson: page.getByRole("separator", { name: "Resize the lesson and the workbench" }),
  editor: page.getByRole("separator", { name: "Resize the editor and the output" }),
});
const panes = (page) => ({
  steps: page.locator("#pane-steps"),
  lesson: page.locator("#pane-lesson"),
  workbench: page.locator("#pane-workbench"),
  output: page.locator("#pane-output"),
  notice: page.locator("#pane-output .notice"),
});
async function drag(page, locator, dx, dy) {
  const b = await locator.boundingBox();
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

test.afterEach(async ({ page }) => {
  if (page.url().startsWith(`${UI_ORIGIN}`)) await resetPreferences(page).catch(() => {});
});

for (const config of CONFIGS) {
  test.describe(`pane shell at ${config.name}`, () => {
    test.use(config.use);

    test(`lesson and workbench stay side by side, each scrolling on its own, with no page scroll (${config.name})`, async ({ page }) => {
      await start(page);
      const p = panes(page);
      const [lesson, work] = [await rect(p.lesson), await rect(p.workbench)];
      expect(lesson.right).toBeLessThanOrEqual(work.left);
      expect(Math.abs(lesson.top - work.top)).toBeLessThanOrEqual(1);
      expect(lesson.width).toBeGreaterThanOrEqual(320);
      expect(work.width).toBeGreaterThanOrEqual(420);
      for (const name of ["lesson", "workbench"])
        expect(await page.locator(`[data-scroll-pane="${name}"]`).evaluate((n) => getComputedStyle(n).overflowY)).toBe("auto");
      await expect(page.getByRole("button", { name: "Run tests", exact: true })).toBeInViewport({ ratio: 1 });
      await expectPageFixed(page);
    });

    test(`splitters resize with the mouse, touch and keyboard, keep minimum sizes, and reset on double-click (${config.name})`, async ({ page }) => {
      await start(page);
      const s = separators(page);
      const p = panes(page);
      await page.getByRole("tab", { name: "Your code", exact: true }).click();
      for (const sep of [s.steps, s.lesson, s.editor]) {
        await expect(sep).toBeVisible();
        for (const attr of ["aria-valuenow", "aria-valuemin", "aria-valuemax", "aria-controls", "aria-orientation"]) await expect(sep).toHaveAttribute(attr, /.+/);
        expect(await sep.getAttribute("tabindex")).toBe("0");
      }
      await expect(s.lesson).toHaveAttribute("aria-orientation", "vertical");
      await expect(s.editor).toHaveAttribute("aria-orientation", "horizontal");

      // Mouse: the lesson grows by the distance dragged.
      const w0 = (await rect(p.lesson)).width;
      const v0 = await value(s.lesson);
      await drag(page, s.lesson, 60, 0);
      await expect.poll(async () => Math.round((await rect(p.lesson)).width - w0)).toBeGreaterThanOrEqual(57);
      expect((await rect(p.lesson)).width - w0).toBeLessThanOrEqual(63);
      expect(await value(s.lesson)).toBeGreaterThan(v0);

      // Touch: pointer events from a finger move it too.
      const before = (await rect(p.lesson)).width;
      await s.lesson.evaluate((n) => {
        const r = n.getBoundingClientRect();
        const at = (type, x) => n.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 9, pointerType: "touch", isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: r.top + 40 }));
        const x = r.left + r.width / 2;
        at("pointerdown", x);
        at("pointermove", x - 20);
        at("pointermove", x - 40);
        at("pointerup", x - 40);
      });
      await expect.poll(async () => Math.round(before - (await rect(p.lesson)).width)).toBeGreaterThanOrEqual(37);

      // Keyboard: arrows move 16 px, Shift+arrow 64 px.
      await s.lesson.focus();
      let w = (await rect(p.lesson)).width;
      await page.keyboard.press("ArrowRight");
      await expect.poll(async () => Math.round((await rect(p.lesson)).width - w)).toBe(16);
      w = (await rect(p.lesson)).width;
      await page.keyboard.press("Shift+ArrowLeft");
      await expect.poll(async () => Math.round(w - (await rect(p.lesson)).width)).toBe(64);
      // Home and End go to the limits: the lesson at its minimum, then the workbench at its minimum.
      await page.keyboard.press("Home");
      await expect.poll(async () => Math.round((await rect(p.lesson)).width)).toBe(320);
      expect(await value(s.lesson)).toBe(Number(await s.lesson.getAttribute("aria-valuemin")));
      await page.keyboard.press("ArrowLeft");
      await expect.poll(async () => Math.round((await rect(p.lesson)).width)).toBe(320);
      await page.keyboard.press("End");
      await expect.poll(async () => Math.round((await rect(p.workbench)).width)).toBe(420);
      expect(await value(s.lesson)).toBe(Number(await s.lesson.getAttribute("aria-valuemax")));
      // Dragging past the limit stops at the minimum.
      await drag(page, s.lesson, 300, 0);
      expect(Math.round((await rect(p.workbench)).width)).toBe(420);
      await expectPageFixed(page);

      // Enter collapses the pane and restores it at the same size.
      await s.lesson.focus();
      await page.keyboard.press("Enter");
      await expect(p.lesson).toBeHidden();
      await expect(page.getByRole("button", { name: "Expand lesson" })).toBeVisible();
      await expect(s.lesson).toHaveAttribute("aria-valuenow", "0");
      await expect(s.lesson).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(p.lesson).toBeVisible();
      await expect.poll(async () => Math.round((await rect(p.workbench)).width)).toBe(420);

      // Double-click resets the default size.
      await s.lesson.dblclick();
      await expect.poll(() => value(s.lesson)).toBe(v0);

      // The steps pane resizes from the keyboard and keeps its minimum.
      const sw = (await rect(p.steps)).width;
      await s.steps.focus();
      await page.keyboard.press("ArrowRight");
      await expect.poll(async () => Math.round((await rect(p.steps)).width - sw)).toBe(16);
      await page.keyboard.press("Home");
      await expect.poll(async () => Math.round((await rect(p.steps)).width)).toBe(180);

      // Editor and output: dragging down grows the editor; ArrowUp shrinks it by 16 px.
      const editor = page.locator(".workbench");
      await s.editor.scrollIntoViewIfNeeded();
      const e0 = (await rect(editor)).height;
      // The editor can grow only up to its maximum: on a short window (125%
      // zoom, with notices in the header) that is less than the 40 px dragged.
      const room = await s.editor.evaluate((n) => {
        const column = document.querySelector('[data-scroll-pane="workbench"]').clientHeight;
        return Math.floor(((Number(n.getAttribute("aria-valuemax")) - Number(n.getAttribute("aria-valuenow"))) / 100) * column);
      });
      const grow = Math.min(40, room);
      expect(grow, "room for the editor to grow").toBeGreaterThan(8);
      await drag(page, s.editor, 0, 40);
      await expect.poll(async () => Math.round((await rect(editor)).height - e0)).toBeGreaterThanOrEqual(grow - 3);
      expect((await rect(editor)).height - e0).toBeLessThanOrEqual(42);
      await s.editor.focus();
      const e1 = (await rect(editor)).height;
      await page.keyboard.press("ArrowUp");
      await expect.poll(async () => Math.round(e1 - (await rect(editor)).height)).toBe(16);
      await page.keyboard.press("Enter");
      await expect(p.notice).toBeHidden();
      await page.keyboard.press("Enter");
      await expect(p.notice).toBeVisible();
      await expectPageFixed(page);
    });

    test(`every pane collapses from its header, restores from its rail, the palette and shortcuts (${config.name})`, async ({ page }) => {
      await start(page);
      const p = panes(page);
      for (const [name, label] of [["steps", "steps"], ["lesson", "lesson"], ["workbench", "workbench"]]) {
        const collapse = page.getByRole("button", { name: "Collapse " + label, exact: true });
        await expect(collapse).toHaveAttribute("aria-expanded", "true");
        await collapse.click();
        await expect(p[name]).toBeHidden();
        const rail = page.getByRole("button", { name: "Expand " + label, exact: true });
        await expect(rail).toBeVisible();
        await expect(rail).toBeFocused();
        await expectPageFixed(page);
        await rail.click();
        await expect(p[name]).toBeVisible();
        await expect(collapse).toBeFocused();
      }
      // The output drawer keeps its tabs: a tab or the expand control opens it again.
      await page.getByRole("button", { name: "Collapse output", exact: true }).click();
      await expect(p.notice).toBeHidden();
      await expect(page.getByRole("tablist", { name: "Output panels" })).toBeVisible();
      await page.getByRole("tab", { name: "Console", exact: true }).click();
      await expect(p.notice).toBeVisible();
      await page.getByRole("button", { name: "Collapse output", exact: true }).click();
      await page.getByRole("button", { name: "Expand output", exact: true }).click();
      await expect(p.notice).toBeVisible();

      // The lesson and the workbench are never both collapsed.
      await page.getByRole("button", { name: "Collapse lesson", exact: true }).click();
      await page.getByRole("button", { name: "Collapse workbench", exact: true }).click();
      await expect(p.workbench).toBeHidden();
      await expect(p.lesson).toBeVisible();
      await page.getByRole("button", { name: "Expand workbench", exact: true }).click();

      // A palette command for each pane.
      for (const [name, command] of [["steps", "Collapse or expand the steps pane"], ["lesson", "Collapse or expand the lesson pane"], ["workbench", "Collapse or expand the workbench"], ["output", "Collapse or expand the output drawer"]]) {
        const target = name === "output" ? p.notice : p[name];
        await palette(page, ">" + command, command);
        await expect(target).toBeHidden();
        await palette(page, ">" + command, command);
        await expect(target).toBeVisible();
      }
      // Shortcuts: Ctrl/Cmd+B for the steps, Ctrl/Cmd+J for the output, even while typing.
      await page.getByRole("tab", { name: "Your code", exact: true }).click();
      await page.getByRole("textbox", { name: "Your code editor" }).focus();
      await page.keyboard.press("ControlOrMeta+b");
      await expect(p.steps).toBeHidden();
      await page.keyboard.press("ControlOrMeta+j");
      await expect(p.notice).toBeHidden();
      await expect(page.getByRole("textbox", { name: "Your code editor" })).toBeFocused();
      await page.keyboard.press("ControlOrMeta+b");
      await page.keyboard.press("ControlOrMeta+j");
      await expect(p.steps).toBeVisible();
      await expect(p.notice).toBeVisible();
      // Running the tests opens a collapsed output drawer.
      await page.getByRole("button", { name: "Collapse output", exact: true }).click();
      await page.getByRole("button", { name: "Run tests", exact: true }).click();
      await expect(p.notice).toBeVisible();
      await expect(page.getByRole("tab", { name: "Test results" })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("button", { name: "Run tests", exact: true })).toBeEnabled({ timeout: 30000 });
      await expectPageFixed(page);
    });

    test(`one pane maximises and restores with its button, Escape, the shortcut and the palette (${config.name})`, async ({ page }) => {
      await start(page);
      const p = panes(page);
      const content = page.locator("main.content");
      const before = { lesson: await rect(p.lesson), work: await rect(p.workbench) };

      await page.getByRole("button", { name: "Maximise lesson", exact: true }).click();
      await expect(p.steps).toBeHidden();
      await expect(p.workbench).toBeHidden();
      const full = await rect(content);
      expect((await rect(p.lesson)).width).toBeGreaterThan(full.width - 48);
      const restore = page.getByRole("button", { name: "Restore layout", exact: true });
      await expect(restore).toHaveAttribute("aria-pressed", "true");
      await expectPageFixed(page);
      await page.keyboard.press("Escape");
      await expect(p.workbench).toBeVisible();
      await expect(p.steps).toBeVisible();
      const across = ({ left, width }) => ({ left, width });
      expect(across(await rect(p.lesson))).toEqual(across(before.lesson));

      // The button restores too.
      await page.getByRole("button", { name: "Maximise workbench", exact: true }).click();
      await expect(p.lesson).toBeHidden();
      await expect(p.output).toBeVisible();
      // Escape inside the editor belongs to the editor: the pane stays maximised.
      // Escape anywhere else restores the layout.
      await page.getByRole("tab", { name: "Your code", exact: true }).click();
      const code = page.getByRole("textbox", { name: "Your code editor" });
      await code.focus();
      await page.keyboard.press("Escape");
      await expect(code).toBeFocused();
      await expect(p.lesson).toBeHidden();
      await expect(page.getByRole("button", { name: "Restore layout", exact: true })).toBeVisible();
      await page.getByRole("tab", { name: "Console", exact: true }).focus();
      await page.keyboard.press("Escape");
      await expect(p.lesson).toBeVisible();
      await page.getByRole("button", { name: "Maximise workbench", exact: true }).click();
      await expect(p.lesson).toBeHidden();
      // The output drawer collapses and expands inside a maximised workbench.
      await page.getByRole("button", { name: "Collapse output", exact: true }).click();
      await expect(p.notice).toBeHidden();
      await expect(p.lesson).toBeHidden();
      await page.getByRole("button", { name: "Expand output", exact: true }).click();
      await expect(p.notice).toBeVisible();
      await page.getByRole("button", { name: "Restore layout", exact: true }).click();
      await expect(p.lesson).toBeVisible();
      expect(across(await rect(p.workbench))).toEqual(across(before.work));

      // Ctrl/Cmd+Shift+M maximises the pane with focus, and restores.
      await page.getByRole("button", { name: "Collapse lesson", exact: true }).focus();
      await page.keyboard.press("ControlOrMeta+Shift+M");
      await expect(p.workbench).toBeHidden();
      await page.keyboard.press("ControlOrMeta+Shift+M");
      await expect(p.workbench).toBeVisible();
      await page.getByRole("tab", { name: "Console", exact: true }).focus();
      await page.keyboard.press("ControlOrMeta+Shift+M");
      await expect(page.locator(".workbench")).toBeHidden();
      await expect(p.lesson).toBeHidden();
      await expect(p.notice).toBeVisible();
      expect((await rect(p.notice)).height).toBeGreaterThan(before.work.height * 0.6);
      await expectPageFixed(page);
      await page.keyboard.press("ControlOrMeta+Shift+M");
      await expect(page.locator(".workbench")).toBeVisible();

      // Palette commands.
      await palette(page, ">Maximise the output drawer", "Maximise the output drawer");
      await expect(page.locator(".workbench")).toBeHidden();
      await palette(page, ">Maximise the lesson pane", "Maximise the lesson pane");
      await expect(p.lesson).toBeVisible();
      await expect(p.workbench).toBeHidden();
      await palette(page, ">Maximise the focused pane", "Maximise the focused pane");
      await expect(p.workbench).toBeVisible();
      // Maximising is for the lesson view: a course page shows the whole shell.
      await page.getByRole("button", { name: "Maximise workbench", exact: true }).click();
      await palette(page, ">Open preferences", "Open preferences");
      await expect(p.steps).toBeVisible();
    });

    test(`the layout is saved per learner and per viewport class, survives reloads, and "Reset layout" restores the defaults (${config.name})`, async ({ page }) => {
      await start(page);
      const s = separators(page);
      const p = panes(page);
      const defaults = { steps: await value(s.steps), lesson: await value(s.lesson), editor: await value(s.editor) };
      await s.lesson.focus();
      await page.keyboard.press("End");
      await s.steps.focus();
      await page.keyboard.press("Shift+ArrowRight");
      await page.getByRole("button", { name: "Collapse output", exact: true }).click();
      const changed = { steps: await value(s.steps), lesson: await value(s.lesson) };
      expect(changed.lesson).toBeGreaterThan(defaults.lesson);
      expect(changed.steps).toBeGreaterThan(defaults.steps);
      // Saved through the preference API, with the laptop class only.
      await expect.poll(async () => (await storedLayout(page)).laptop?.collapsed).toEqual(["output"]);
      expect(Object.keys(await storedLayout(page))).toEqual(["laptop"]);

      // Reload, with the local mirror cleared: the server copy applies.
      await page.evaluate(() => localStorage.removeItem("icode:preferences"));
      await page.reload();
      await openStep(page);
      await expect.poll(() => value(s.lesson)).toBe(changed.lesson);
      expect(await value(s.steps)).toBe(changed.steps);
      await expect(p.notice).toBeHidden();

      // A wide screen has its own layout.
      const size = page.viewportSize();
      await page.setViewportSize({ width: 1600, height: size.height });
      await expect(p.notice).toBeVisible();
      await expect.poll(() => value(s.lesson)).toBe(40);
      await page.setViewportSize(size);
      await expect(p.notice).toBeHidden();
      await expect.poll(() => value(s.lesson)).toBe(changed.lesson);

      // Reset layout: the defaults for this screen size.
      await palette(page, ">Reset layout", "Reset layout to the defaults for this screen size");
      await expect(p.notice).toBeVisible();
      await expect.poll(() => value(s.lesson)).toBe(defaults.lesson);
      expect(await value(s.steps)).toBe(defaults.steps);
      // The editor's default share, clamped to its limits for the current
      // height: notices in the header can change that height between the
      // start of the test and now.
      const limits = { min: Number(await s.editor.getAttribute("aria-valuemin")), max: Number(await s.editor.getAttribute("aria-valuemax")) };
      expect(await value(s.editor)).toBe(Math.min(limits.max, Math.max(limits.min, Math.round(DEFAULT_LAYOUTS.laptop.editor * 100))));
      await expect.poll(async () => (await storedLayout(page)).laptop).toBeUndefined();
      await page.reload();
      await openStep(page);
      await expect.poll(() => value(s.lesson)).toBe(defaults.lesson);
      await expectPageFixed(page);
    });

    for (const theme of THEMES)
      test(`axe: no WCAG A/AA violations with resized, collapsed and maximised panes in the ${theme} theme (${config.name})`, async ({ page }) => {
        await page.goto("/");
        await resetPreferences(page);
        await putPreferences(page, { theme });
        await page.reload();
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await openStep(page);
        const axe = async (label) => {
          await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
          const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).options({ iframes: false }).analyze();
          expect(results.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => n.target.join(" ")).join(" | ")}`), label).toEqual([]);
        };
        await separators(page).lesson.focus();
        await axe(theme + " default layout, splitter focused");
        await page.getByRole("button", { name: "Collapse steps", exact: true }).click();
        await page.getByRole("button", { name: "Collapse output", exact: true }).click();
        await page.getByRole("button", { name: "Collapse lesson", exact: true }).click();
        await axe(theme + " collapsed panes");
        await page.getByRole("button", { name: "Expand lesson", exact: true }).click();
        await page.getByRole("button", { name: "Maximise workbench", exact: true }).click();
        await axe(theme + " maximised workbench");
      });
  });
}

test.describe("steps at its widest leaves the workbench its minimum", () => {
  test.use({ viewport: { width: 1093, height: 614 }, deviceScaleFactor: 1.25 });

  test("at 1093 px and other laptop widths, steps and lesson at their limits never squeeze the workbench below 420 px", async ({ page }) => {
    await start(page);
    const s = separators(page);
    const p = panes(page);
    for (const width of [1093, 900, 960, 1000, 1200, 1499]) {
      await page.setViewportSize({ width, height: 614 });
      for (const [sep, key] of [[s.steps, "End"], [s.lesson, "Home"], [s.steps, "End"]]) {
        await sep.focus();
        await page.keyboard.press(key);
      }
      // Dragging far past the end stops at the same limit.
      await drag(page, s.steps, 3000, 0);
      await expect.poll(async () => Math.round((await rect(p.workbench)).width), String(width)).toBeGreaterThanOrEqual(420);
      const [steps, lesson, work] = [await rect(p.steps), await rect(p.lesson), await rect(p.workbench)];
      expect(Math.round(steps.width), width + " steps").toBeGreaterThanOrEqual(180);
      expect(work.right, width + " workbench inside the window").toBeLessThanOrEqual(width);
      // The lesson keeps 320 px wherever there is room for it beside the steps minimum.
      if (width >= 980) expect(Math.round(lesson.width), width + " lesson").toBeGreaterThanOrEqual(320);
      await expectPageFixed(page);
    }
    // At 1093 px the steps maximum is what the other minimums leave.
    await page.setViewportSize({ width: 1093, height: 614 });
    await s.steps.focus();
    await page.keyboard.press("End");
    await expect.poll(async () => Math.round((await rect(p.steps)).width)).toBeGreaterThanOrEqual(1093 - 800 - 4);
    expect(Math.round((await rect(p.steps)).width)).toBeLessThanOrEqual(1093 - 800);
    expect(Math.round((await rect(p.workbench)).width)).toBeGreaterThanOrEqual(420);
  });
});

test.describe("narrow screens", () => {
  test.use({ viewport: { width: 640, height: 700 } });

  test("below 900 px one pane shows at a time behind a tab bar, each scrolling on its own, and the steps open over the content", async ({ page }) => {
    await page.goto("/");
    await resetPreferences(page);
    await page.reload();
    const steps = page.locator("#pane-steps");
    await expect(steps).toBeHidden();
    await page.getByRole("button", { name: "Expand steps", exact: true }).click();
    await expect(steps).toBeVisible();
    await page.getByRole("button", { name: /^6\.1 Pane layout/ }).click();
    await expect(page.locator(".heading h1")).toHaveText("Pane layout");
    // Choosing a step closes the overlay.
    await expect(steps).toBeHidden();
    const tabs = page.getByRole("tablist", { name: "Panes" });
    await expect(tabs.getByRole("tab")).toHaveText([/^Lesson/, /^Your code/, /^Output/]);
    await expect(page.locator("#pane-lesson")).toBeVisible();
    await expect(page.locator("#pane-workbench")).toBeHidden();
    const lesson = page.locator('[data-scroll-pane="lesson"]');
    expect(await lesson.evaluate((n) => getComputedStyle(n).overflowY)).toBe("auto");
    expect(await lesson.evaluate((n) => n.scrollHeight > n.clientHeight)).toBe(true);
    await tabs.getByRole("tab", { name: /^Your code/ }).click();
    await expect(page.locator("#pane-lesson")).toBeHidden();
    await expect(page.locator('[data-scroll-pane="workbench"]')).toBeVisible();
    // No splitter between panes that never show together.
    await expect(page.getByRole("separator", { name: "Resize the lesson and the workbench" })).toHaveCount(0);
    await expectPageFixed(page);
  });
});
