// The header logo's shine and blink, the skip links, F6 pane cycling, tab
// rows, the complete shortcuts dialog and axe in every theme.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { COMMANDS, FIXED_SHORTCUTS, resolveBindings } from "../../packages/web/src/ux/shortcuts.js";
import { shot } from "./screenshots.mjs";
import { UI_ORIGIN } from "../ports.mjs";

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
async function start(page, ui = {}) {
  await page.goto("/");
  await putPreferences(page, { theme: "dark", motion: "system", logoAnimation: true, tourDone: true, layout: {}, ...ui });
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole("button", { name: /1\.1 Approved/ }).first().click();
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText("workspace is ready");
}
const logo = (page) => page.locator(".brand .hippo-logo");
// Every beat of the logo (a shine or a blink), recorded from the DOM.
const recordBeats = (page) =>
  page.evaluate(() => {
    window.__beats = [];
    const el = document.querySelector(".brand .hippo-logo");
    new MutationObserver(() => el.dataset.anim && window.__beats.push(el.dataset.anim)).observe(el, { attributes: true, attributeFilter: ["data-anim"] });
  });
const beats = (page) => page.evaluate(() => window.__beats.splice(0));
// The logo is paused: a beat that was already under way (or whose timer fired
// just before the pause took hold) is over and forgotten, so only a beat that
// plays while paused is counted. The clock runs in real time between our steps,
// so on a slow runner such a beat can fall in that gap.
async function pausedAndQuiet(page) {
  await expect(logo(page)).toHaveAttribute("data-motion", "paused");
  await expect(logo(page)).not.toHaveAttribute("data-anim", /./);
  await beats(page);
}
// Advance the fake clock in short steps so React renders each beat.
async function wait(page, ms) {
  for (let t = 0; t < ms; t += 250) {
    await page.clock.runFor(250);
    // A message-channel turn is not faked by the clock and lets React commit.
    await page.evaluate(async () => {
      const hop = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
      await hop();
      await hop();
    });
  }
}

test.afterEach(async ({ page }) => {
  if (page.url().startsWith(`${UI_ORIGIN}`)) await putPreferences(page, { theme: "dark", motion: "system", logoAnimation: true, layout: {} }).catch(() => {});
});

test("the logo shines or blinks every 6–10 s and blinks on hover, but never during a test run or with a dialog open", async ({ page }) => {
  await page.clock.install();
  await start(page);
  await expect(logo(page)).toHaveAttribute("data-motion", "animated");
  await expect(logo(page).getByRole("img", { name: "Icode hippo" })).toBeVisible();
  await recordBeats(page);
  // Idle: between two and four beats in 30 s (one every 6–10 s).
  await wait(page, 30_000);
  const idle = await beats(page);
  expect(idle.length).toBeGreaterThanOrEqual(3);
  expect(idle.length).toBeLessThanOrEqual(5);
  await logo(page).hover();
  await expect(logo(page)).toHaveAttribute("data-anim", "blink");
  await page.mouse.move(600, 400);
  await wait(page, 1_000);
  await beats(page);

  // A test run that is held open: no beats, and hover does nothing.
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await page.route("**/api/test-stream", async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole("button", { name: "Run tests", exact: true }).click();
  await pausedAndQuiet(page);
  await wait(page, 30_000);
  await logo(page).hover();
  await wait(page, 1_000);
  expect(await beats(page)).toEqual([]);
  await expect(logo(page)).not.toHaveAttribute("data-anim", /./);
  release();
  await page.mouse.move(600, 400);
  await expect(logo(page)).toHaveAttribute("data-motion", "animated", { timeout: 15_000 });
  await page.unroute("**/api/test-stream");

  // A dialog: the same.
  await page.locator(".heading h1").click();
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await pausedAndQuiet(page);
  await wait(page, 30_000);
  expect(await beats(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(logo(page)).toHaveAttribute("data-motion", "animated");

  // A hidden tab: the same.
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await pausedAndQuiet(page);
  await wait(page, 30_000);
  expect(await beats(page)).toEqual([]);
});

test("the logo is static under reduced motion and when its preference is off", async ({ page }) => {
  await page.clock.install();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page);
  await expect(logo(page)).toHaveAttribute("data-motion", "static");
  await recordBeats(page);
  await logo(page).hover();
  await wait(page, 30_000);
  expect(await beats(page)).toEqual([]);

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(logo(page)).toHaveAttribute("data-motion", "animated");
  // The preference turns it off and on.
  await page.getByRole("button", { name: "Preferences" }).click();
  const box = page.getByRole("checkbox", { name: /Animate the logo/ });
  await box.uncheck();
  await expect(logo(page)).toHaveAttribute("data-motion", "static");
  await page.mouse.move(600, 400);
  await recordBeats(page);
  await logo(page).hover();
  await wait(page, 30_000);
  expect(await beats(page)).toEqual([]);
  // "Reduce motion" in Preferences wins over the logo preference.
  await box.check();
  await page.getByRole("radio", { name: "Reduce motion" }).check();
  await expect(logo(page)).toHaveAttribute("data-motion", "static");
});

test("skip links are the first Tab stops and move focus to the lesson and to your code", async ({ page }) => {
  await start(page);
  const links = page.getByRole("navigation", { name: "Skip links" }).getByRole("link");
  await expect(links).toHaveText(["Skip to lesson", "Skip to your code"]);
  // They come first in Tab order, and show when focused.
  const first = await page.evaluate(() =>
    [...document.querySelectorAll("a[href], button, input, select, textarea, [tabindex]")].find((el) => el.tabIndex >= 0 && el.getClientRects().length)?.textContent,
  );
  expect(first).toBe("Skip to lesson");
  await links.first().focus();
  await expect(links.first()).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("#pane-lesson .lesson-panel")).toBeFocused();
  // The editor has loaded its language support before focus moves into it.
  await expect(page.locator("#workbench-view .cm-content")).toHaveAttribute("data-language", /./);
  await links.nth(1).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#workbench-view .cm-content")).toBeFocused();
  // From Compare, "Skip to your code" opens Your code first.
  await page.getByRole("tab", { name: "Compare" }).click();
  await links.nth(1).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Your code" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#workbench-view .cm-content")).toBeFocused();
  // A collapsed lesson opens again.
  await page.getByRole("button", { name: /^Collapse (the )?lesson/i }).first().click();
  await expect(page.locator("#pane-lesson")).toHaveClass(/pane-hidden/);
  await links.first().focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#pane-lesson .lesson-panel")).toBeFocused();
});

test("F6 and Shift+F6 cycle the panes, from the editor too; tab rows have one Tab stop and arrow keys", async ({ page }) => {
  await start(page);
  await page.locator("#workbench-view .cm-content").click();
  // The innermost pane holding focus (the output drawer sits inside the workbench).
  const inPane = (id) =>
    page.evaluate((id) => [...document.querySelectorAll("#pane-steps, #pane-lesson, #pane-workbench, #pane-output")].filter((p) => p.contains(document.activeElement)).at(-1)?.id === id, id);
  // The steps pane starts collapsed at this size; open it so all four take part.
  if (await page.locator("#pane-steps.pane-hidden").count()) await page.keyboard.press("Control+b");
  await expect(page.locator("#pane-steps")).not.toHaveClass(/pane-hidden/);
  await page.locator("#workbench-view .cm-content").click();
  for (const id of ["pane-output", "pane-steps", "pane-lesson", "pane-workbench"]) {
    await page.keyboard.press("F6");
    expect(await inPane(id), id).toBe(true);
  }
  await page.keyboard.press("Shift+F6");
  expect(await inPane("pane-lesson")).toBe(true);
  // A collapsed pane is left out.
  await page.keyboard.press("Control+b");
  await page.locator("#workbench-view .cm-content").click();
  await page.keyboard.press("F6");
  await page.keyboard.press("F6");
  expect(await inPane("pane-lesson")).toBe(true);

  for (const name of ["Code view", "Output panels"]) {
    const list = page.getByRole("tablist", { name });
    expect(await list.locator('[role="tab"][tabindex="0"]').count(), name).toBe(1);
  }
  const output = page.getByRole("tablist", { name: "Output panels" });
  const selected = output.locator('[aria-selected="true"]');
  await selected.focus();
  const before = await selected.textContent();
  await page.keyboard.press("ArrowRight");
  const now = output.locator('[aria-selected="true"]');
  await expect(now).not.toHaveText(before);
  await expect(now).toBeFocused();
  await page.keyboard.press("Home");
  await expect(output.getByRole("tab").first()).toBeFocused();
  await expect(output.getByRole("tab").first()).toHaveAttribute("aria-selected", "true");
});

test("the shortcuts dialog lists every binding", async ({ page }) => {
  await start(page);
  await page.locator(".heading h1").click();
  await page.keyboard.press("?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  const text = await dialog.innerText();
  const bindings = resolveBindings({});
  for (const command of COMMANDS) if (bindings[command.id].length) expect(text, command.id).toContain(command.label);
  for (const group of FIXED_SHORTCUTS) {
    await expect(dialog.getByRole("region", { name: group.group, exact: true })).toBeVisible();
    for (const [keys, what] of group.items) {
      expect(text).toContain(keys);
      expect(text).toContain(what);
    }
  }
});

for (const theme of ["dark", "light", "high-contrast"])
  test(`axe: a step with the skip links showing passes in the ${theme} theme`, async ({ page }) => {
    await start(page, { theme });
    await page.getByRole("link", { name: "Skip to lesson" }).focus();
    // Theme colours ease in; measure once every transition has finished.
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.target?.closest?.(".hippo-logo")));
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).options({ iframes: false }).analyze();
    expect(results.violations.map((v) => v.id + ": " + v.nodes.map((n) => n.target).join(", "))).toEqual([]);
  });

test("screenshots: the logo at rest and mid-shine with the eyes closed, the skip link, the shortcuts dialog", async ({ page }) => {
  await start(page);
  const logoEl = page.locator(".brand .hippo-logo");
  // Three times the header size, so the still frames are easy to see.
  await page.addStyleTag({ content: ".brand .hippo-logo { position: fixed !important; top: 200px; left: 200px; z-index: 9999; width: 162px !important; height: 162px !important; background: var(--bg); }" });
  await logoEl.screenshot({ path: shot("logo-rest.png") });
  // Freeze both effects half way: the band across the face, the lids shut.
  await page.addStyleTag({
    content:
      ".hippo-logo[data-frozen] .hippo-shine { animation-play-state: paused !important; animation-delay: -0.55s !important; }" +
      ".hippo-logo[data-frozen] .hippo-lid { animation-play-state: paused !important; animation-delay: -0.11s !important; }",
  });
  await logoEl.evaluate((el) => Object.assign(el.dataset, { anim: "both", frozen: "" }));
  await logoEl.screenshot({ path: shot("logo-shine-blink.png") });
  await start(page);
  await page.getByRole("link", { name: "Skip to lesson" }).focus();
  await page.screenshot({ path: shot("skip-links.png"), clip: { x: 0, y: 0, width: 683, height: 220 } });
  await page.locator(".heading h1").click();
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.screenshot({ path: shot("shortcuts-dialog.png") });
});
