// Shared visual basics at 1366×768: one button with hover, pressed,
// focus-visible, disabled and loading states at the control height; one page
// header with the same gap to the content below it on every page; and the
// compact density, which keeps the token names with smaller steps.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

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
  await page.evaluate(() => localStorage.removeItem("icode:preferences"));
  await putPreferences(page, { theme: "dark", density: "comfortable", motion: "reduce", layout: {}, ...ui });
  await page.reload();
  // The first visit to a fresh dev server can reload once while it optimises dependencies.
  const step = page.getByRole("button", { name: /6\.1 Pane layout/ }).first();
  if (!(await step.isVisible({ timeout: 10000 }).catch(() => false))) await page.reload();
  await expect(step).toBeVisible({ timeout: 20000 });
}
async function openStep(page, label) {
  await page.getByRole("button", { name: label }).first().click();
  await expect(page.getByRole("status").first()).toContainText("workspace is ready");
}
const coursePage = (page, name) => page.getByRole("navigation", { name: "Course pages" }).getByRole("button", { name, exact: true });
const styleOf = (locator, ...props) => locator.evaluate((n, props) => Object.fromEntries(props.map((p) => [p, getComputedStyle(n)[p]])), props);
const heightOf = (locator) => locator.evaluate((n) => Math.round(n.getBoundingClientRect().height));

/**
 * The page header's geometry: the gap to the next element, whether its
 * actions stay inside it, and how far their centre is from the title row's.
 */
const headerGeometry = (header) =>
  header.evaluate((n) => {
    const r = n.getBoundingClientRect();
    const next = n.nextElementSibling;
    if (!next) return null;
    const main = n.querySelector(".page-header-main").getBoundingClientRect();
    const actions = n.querySelector(".page-header-actions")?.getBoundingClientRect();
    const description = n.querySelector(".page-header-description")?.getBoundingClientRect();
    const rowBottom = description ? description.top : r.bottom;
    return {
      gap: Math.round(next.getBoundingClientRect().top - r.bottom),
      token: parseFloat(getComputedStyle(n).getPropertyValue("--page-header-gap")),
      actionsInside: !actions || (actions.top >= r.top - 0.5 && actions.bottom <= rowBottom + 0.5),
      centreOffset: actions ? Math.abs((actions.top + actions.bottom) / 2 - (main.top + main.bottom) / 2) : 0,
    };
  });

test("buttons: one control height, and hover, pressed, focus-visible, disabled and loading states", async ({ page }) => {
  await start(page);
  await openStep(page, /6\.1 Pane layout/);
  const secondary = coursePage(page, "Guide");
  const nav = page.getByRole("navigation", { name: "Course pages" });
  expect(await heightOf(secondary)).toBe(32);
  const rest = await styleOf(secondary, "backgroundColor", "borderColor", "fontSize");
  expect(rest.fontSize).toBe("13px");
  await secondary.hover();
  await expect.poll(() => styleOf(secondary, "backgroundColor").then((s) => s.backgroundColor)).not.toBe(rest.backgroundColor);
  const hover = await styleOf(secondary, "backgroundColor", "borderColor");
  expect(hover.borderColor).not.toBe(rest.borderColor);
  await page.mouse.down();
  await expect.poll(() => styleOf(secondary, "backgroundColor").then((s) => s.backgroundColor)).not.toBe(hover.backgroundColor);
  await page.mouse.move(0, 0);
  await page.mouse.up();
  // Focus from the keyboard shows the ring.
  await nav.getByRole("button", { name: "Course home", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(secondary).toBeFocused();
  const ring = await styleOf(secondary, "outlineStyle", "outlineWidth");
  expect(ring).toEqual({ outlineStyle: "solid", outlineWidth: "2px" });
  // Every button in the workbench has the control height (tabs and file links are their own components).
  const heights = await page.locator(".workbench button:visible:not(.tab, .touched-open, .diff-toggle)").evaluateAll((nodes) => [...new Set(nodes.map((n) => Math.round(n.getBoundingClientRect().height)))]);
  expect(heights.every((h) => h === 32 || h === 28), heights.join(",")).toBe(true);

  // Disabled: dimmed, not-allowed cursor, no hover change.
  const disabled = page.locator(".app button:disabled:visible").first();
  await expect(disabled).toBeVisible();
  const before = await styleOf(disabled, "backgroundColor", "opacity", "cursor");
  expect(Number(before.opacity)).toBeLessThan(1);
  expect(before.cursor).toBe("not-allowed");
  await disabled.hover({ force: true });
  expect((await styleOf(disabled, "backgroundColor")).backgroundColor).toBe(before.backgroundColor);

  // Primary: its own colours and hover.
  const primary = page.locator(".app button.primary:visible:enabled").first();
  if (await primary.count()) {
    expect(await heightOf(primary)).toBe(32);
    const p = (await styleOf(primary, "backgroundColor")).backgroundColor;
    await primary.hover();
    await expect.poll(() => styleOf(primary, "backgroundColor").then((s) => s.backgroundColor)).not.toBe(p);
  }

  // Loading: busy, disabled, label kept for assistive technology, spinner drawn.
  await page.route("**/api/diff?**", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.getByRole("tab", { name: "Diff", exact: true }).click();
  const refresh = page.getByRole("button", { name: "Refresh diff" });
  await expect(refresh).toHaveAttribute("aria-busy", "true");
  await expect(refresh).toBeDisabled();
  expect(await refresh.evaluate((n) => getComputedStyle(n, "::after").content)).toBe('""');
  await expect(refresh).not.toHaveAttribute("aria-busy", "true", { timeout: 10000 });
  await expect(refresh).toBeEnabled();
  await page.getByRole("tab", { name: "Playground", exact: true }).click();
});

test("page header: the same gap to the content below on every page, actions inside it and aligned with the title", async ({ page }) => {
  await start(page);
  const check = async (label) => {
    const header = page.locator(".page-header:visible").last();
    await expect(header, label).toBeVisible();
    await expect.poll(() => headerGeometry(header).then((g) => g && g.gap), { message: label + ": content below the header" }).not.toBeNull();
    const g = await headerGeometry(header);
    expect(g.token, label).toBe(24);
    expect(g.gap, label + ": gap to the content").toBe(24);
    expect(g.actionsInside, label + ": actions stay inside the header").toBe(true);
    expect(g.centreOffset, label + ": actions centred on the title row").toBeLessThanOrEqual(2);
  };
  await check("home");
  await openStep(page, /6\.1 Pane layout/);
  await check("lesson");
  for (const name of ["Course home", "Guide", "Support", "Finish", "Preferences"]) {
    await coursePage(page, name).click();
    await check(name);
  }
  // The Guide's "Back to lesson" button does not overlap the outline below it.
  await coursePage(page, "Guide").click();
  await expect(page.getByRole("article", { name: "Guide" })).toContainText("Using this workshop");
  const back = page.getByRole("button", { name: "Back to lesson" });
  const below = await back.evaluate((n) => {
    const header = n.closest(".page-header");
    return header.nextElementSibling.getBoundingClientRect().top - n.getBoundingClientRect().bottom;
  });
  expect(below).toBeGreaterThanOrEqual(24);
});

test("compact density: smaller spacing and controls from the same tokens; code text keeps its size; axe passes in every theme", async ({ page }) => {
  await start(page, { density: "compact" });
  await expect(page.locator(".app")).toHaveClass(/density-compact/);
  await openStep(page, /6\.1 Pane layout/);
  expect(await heightOf(coursePage(page, "Guide"))).toBe(28);
  const g = await headerGeometry(page.locator(".step-heading"));
  expect(g.token).toBe(16);
  expect(g.gap).toBe(16);
  expect((await styleOf(page.locator(".lesson-panel").first(), "fontSize")).fontSize).toBe("14px");
  await page.getByRole("tab", { name: "Playground", exact: true }).click();
  const codeSize = await page.locator(".cm-content, .workbench textarea").first().evaluate((n) => getComputedStyle(n).fontSize);
  expect(codeSize).toBe("12px");
  for (const theme of ["dark", "light", "high-contrast"]) {
    await putPreferences(page, { theme, density: "compact", motion: "reduce" });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const name of ["Guide", "Preferences"]) {
      await coursePage(page, name).click();
      await expect(page.locator(".page-header:visible").last()).toBeVisible();
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).options({ iframes: false }).analyze();
      expect(results.violations.map((v) => v.id + ": " + v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")), theme + " " + name).toEqual([]);
    }
  }
  // The choice is offered in Preferences.
  await expect(page.getByLabel("Density")).toHaveValue("compact");
});
