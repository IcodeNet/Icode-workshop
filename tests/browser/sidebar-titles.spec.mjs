// Sidebar titles and paid steps, at 1366 and at 390 wide: a long module title
// wraps to two lines with nothing cut sideways, a longer one is clipped with
// its full text in a tooltip and the accessible name, and a step whose
// lab.json declares `cost` carries the warning icon, labelled.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { shot } from "./screenshots.mjs";
import { UI_ORIGIN } from "../ports.mjs";

// A module title that is cut off on one line in a 1366 sidebar, and one far longer than any course should use.
const LONG = "Module 3 · Provision and load (live)";
const LONGER = "02 · Application workbench with live previews, browser applications, embedded tools and a hosted model behind a gateway (live)";
const PAID = "Uses paid cloud resources";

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
async function openAllModules(page) {
  const ids = await page.locator(".step-list [data-module]").evaluateAll((list) => [...new Set(list.map((n) => n.dataset.module))]);
  await putPreferences(page, { modules: Object.fromEntries(ids.map((id) => [id, true])) });
}

/** The fixture course with two long module titles and step 01 marked paid, as /api/exercises returns them. */
async function start(page) {
  await page.route("**/api/exercises", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const titles = [LONG, LONGER];
    const course = { ...body.course, modules: body.course.modules.map((m, i) => (titles[i] ? { ...m, title: titles[i] } : m)) };
    const exercises = body.exercises.map((e) => (e.id === "01" ? { ...e, cost: { kind: "paid-optional", note: "Paid step.", link: "Set-up and shutdown" } } : e));
    await route.fulfill({ response, json: { ...body, course, exercises } });
  });
  await page.goto("/");
  await page.evaluate(() => sessionStorage.clear());
  await putPreferences(page, { theme: "dark", layout: {}, tourDone: true });
  await page.waitForFunction(() => document.querySelector("#pane-steps button.exercise"));
  await openAllModules(page);
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#pane-steps button.exercise"));
  const expand = page.getByRole("button", { name: "Expand steps", exact: true });
  if (await expand.isVisible()) await expand.click();
}

async function check(page, name, longLines) {
  const nav = page.getByRole("navigation", { name: "Steps" });
  const long = nav.getByRole("button", { name: new RegExp("^" + LONG.replace(/[()]/g, "\\$&")) });
  const longer = nav.getByRole("button", { name: new RegExp("^" + LONGER.replace(/[()]/g, "\\$&")) });
  await expect(long).toBeVisible();
  // Two lines at most; the module title and its count stay inside the toggle, nothing scrolls sideways.
  const lines = (toggle) => toggle.locator(".module-title").evaluate((t) => Math.round(t.getBoundingClientRect().height / parseFloat(getComputedStyle(t).lineHeight)));
  expect(await lines(long)).toBe(longLines);
  expect(await lines(longer)).toBe(2);
  for (const toggle of [long, longer]) {
    const box = await toggle.evaluate((b) => {
      const r = b.getBoundingClientRect();
      const inside = [...b.children].every((c) => { const k = c.getBoundingClientRect(); return k.left >= r.left - 1 && k.right <= r.right + 1; });
      return { inside, sideways: b.scrollWidth > b.clientWidth + 1 };
    });
    expect(box).toEqual({ inside: true, sideways: false });
  }
  expect(await nav.evaluate((n) => n.scrollWidth <= n.clientWidth + 1), "the step list does not scroll sideways").toBe(true);
  // A title that fits in two lines shows in full and gets no tooltip.
  expect(await long.locator(".module-title").evaluate((t) => t.scrollHeight <= t.clientHeight + 1)).toBe(true);
  await long.hover();
  await expect(long).toHaveAttribute("title", "");
  // A longer one is clipped: its full text is the accessible name and the tooltip.
  expect(await longer.locator(".module-title").evaluate((t) => t.scrollHeight > t.clientHeight + 1)).toBe(true);
  await longer.hover();
  await expect(longer).toHaveAttribute("title", LONGER);
  await longer.focus();
  await expect(longer).toHaveAttribute("title", LONGER);
  // The paid step carries the warning icon with its label; an unpaid step has none.
  const paid = nav.getByRole("button", { name: /Approved documents only/ });
  await expect(paid.getByRole("img", { name: PAID })).toBeVisible();
  await expect(paid).toHaveAccessibleName(new RegExp(PAID));
  await expect(paid.locator('[data-ui="step-paid"] svg.icon')).toHaveCount(1);
  await expect(nav.getByRole("button", { name: /Python approved documents/ }).getByRole("img", { name: PAID })).toHaveCount(0);
  const axe = await new AxeBuilder({ page }).include("#pane-steps").analyze();
  expect(axe.violations.map((v) => v.id + ": " + v.nodes.map((n) => n.target.join(" ")).join(", "))).toEqual([]);
  await page.screenshot({ path: shot(name + ".png") });
}

test.afterEach(async ({ page }) => {
  if (page.url().startsWith(`${UI_ORIGIN}`)) await openAllModules(page).catch(() => {});
});

test.describe("1366×768", () => {
  test.use({ viewport: { width: 1366, height: 768 } });
  test("long module titles wrap to two lines and a paid step is marked", async ({ page }) => {
    await start(page);
    // Cut off on one line at this width, so it wraps to a second line.
    await check(page, "sidebar-titles-1366", 2);
  });
});

test.describe("390×844", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("long module titles wrap to two lines and a paid step is marked", async ({ page }) => {
    await start(page);
    // The sidebar is wider here: it fits on one line.
    await check(page, "sidebar-titles-390", 1);
  });
});
