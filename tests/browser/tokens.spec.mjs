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
/** Resolves once the workbench has asked for the update status (the banner loads 1.5 s after the workbench). */
const updateChecked = (page) => page.waitForResponse((r) => new URL(r.url()).pathname === "/api/update", { timeout: 15000 }).catch(() => null);
async function start(page, ui = {}) {
  await page.goto("/");
  await page.evaluate(() => localStorage.removeItem("icode:preferences"));
  await putPreferences(page, { theme: "dark", density: "comfortable", motion: "reduce", layout: {}, ...ui });
  let checked = updateChecked(page);
  await page.reload();
  // The first visit to a fresh dev server can reload once while it optimises dependencies.
  const step = page.getByRole("button", { name: /6\.1 Pane layout/ }).first();
  if (!(await step.isVisible({ timeout: 10000 }).catch(() => false))) {
    checked = updateChecked(page);
    await page.reload();
  }
  await expect(step).toBeVisible({ timeout: 20000 });
  // The update banner arrives late and pushes everything below the header down; once another test has
  // made the fixture's course fall behind its upstream, it appears in every later test. Hover and pressed
  // states are read on a still page, so wait for the banner's first answer and for the header to settle.
  await checked;
  await expectHeaderSettled(page);
}
async function expectHeaderSettled(page) {
  let last = -1;
  await expect
    .poll(async () => {
      const height = await page.locator(".app-header").evaluate((n) => Math.round(n.getBoundingClientRect().height));
      const still = height === last;
      last = height;
      return still;
    }, { message: "the header stops changing height", intervals: [100] })
    .toBe(true);
}
async function openStep(page, label) {
  await page.getByRole("button", { name: label }).first().click();
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText("workspace is ready");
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
  await page.getByRole("tab", { name: "Compare", exact: true }).click();
  const refresh = page.getByRole("button", { name: "Refresh diff" });
  await expect(refresh).toHaveAttribute("aria-busy", "true");
  await expect(refresh).toBeDisabled();
  expect(await refresh.evaluate((n) => getComputedStyle(n, "::after").content)).toBe('""');
  await expect(refresh).not.toHaveAttribute("aria-busy", "true", { timeout: 10000 });
  await expect(refresh).toBeEnabled();
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
});

/**
 * How far an element's look moves between two states: the largest contrast
 * ratio between the two fills, borders or text colours. Translucent fills
 * are composited over the nearest ancestor background first.
 */
const LOOK = () => {
  const parse = (c) => { const m = c.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const base = (el) => {
    for (let n = el.parentElement; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c.a === 1) return c; }
    return { r: 0, g: 0, b: 0, a: 1 };
  };
  const lum = ({ r, g, b }) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  window.__look = (el) => {
    const cs = getComputedStyle(el);
    const under = base(el);
    return { bg: over(parse(cs.backgroundColor), under), border: over(parse(cs.borderBottomColor), under), ink: over(parse(cs.color), under) };
  };
  window.__delta = (a, b) => Math.max(...["bg", "border", "ink"].map((k) => { const [x, y] = [lum(a[k]), lum(b[k])].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }));
};

test("every button variant and tab shows a visible hover and a distinct pressed state in every theme", async ({ page }) => {
  test.setTimeout(120000);
  for (const theme of ["dark", "light", "high-contrast"]) {
    await start(page, { theme });
    await page.evaluate(LOOK);
    await openStep(page, /6\.1 Pane layout/);
    await page.getByRole("tab", { name: "Actions", exact: true }).click();
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    const variants = {
      secondary: page.getByRole("group", { name: "More actions" }).getByRole("button", { name: "Reload from disk", exact: true }),
      primary: page.getByRole("button", { name: "Run tests", exact: true }),
      ghost: page.locator(".top-actions .status-button"),
      danger: page.getByRole("button", { name: "Deploy demo", exact: true }),
      icon: page.locator(".pane-controls .icon-button").first(),
      tab: page.getByRole("tab", { name: "Starter", exact: true }),
    };
    for (const [variant, control] of Object.entries(variants)) {
      const label = `${theme} ${variant}`;
      await control.scrollIntoViewIfNeeded();
      await expect(control, label).toBeEnabled();
      const look = () => control.evaluate((n) => window.__look(n));
      const delta = (a, b) => page.evaluate(([a, b]) => window.__delta(a, b), [a, b]);
      // The browser applies hover and pressed styles on its next frame, so
      // each state is read once it has settled.
      const settle = async () => {
        let last = await look();
        for (let i = 0; i < 20; i++) {
          await page.waitForTimeout(50);
          const next = await look();
          if (JSON.stringify(next) === JSON.stringify(last)) return next;
          last = next;
        }
        return last;
      };
      // Retried as a whole: a control that is briefly busy loses its hover and pressed styles.
      await expect(async () => {
        await page.mouse.move(0, 0);
        await page.mouse.up();
        const rest = await settle();
        await control.hover();
        await expect.poll(async () => delta(rest, await look()), { message: label + ": hover is visible", timeout: 2000 }).toBeGreaterThanOrEqual(1.3);
        const hover = await settle();
        await page.mouse.down();
        await expect.poll(async () => delta(hover, await look()), { message: label + ": pressed differs from hover", timeout: 2000 }).toBeGreaterThan(1.05);
        const pressed = await settle();
        // Release away from the control so nothing is activated.
        await page.mouse.move(0, 0);
        await page.mouse.up();
        expect(await delta(rest, pressed), label + ": pressed differs from rest").toBeGreaterThan(1.05);
      }).toPass({ timeout: 20000 });
    }
  }
});

test("page header: the same gap to the content below on every page, actions inside it and aligned with the title", async ({ page }) => {
  await start(page);
  const check = async (label) => {
    const header = page.locator(".page-header:visible").last();
    await expect(header, label).toBeVisible();
    // A page renders its header before the content below it, and re-renders as that content loads:
    // measure once the content is there and two readings agree, and use that reading.
    let g = null, last = "";
    await expect
      .poll(async () => {
        g = await headerGeometry(header).catch(() => null);
        const now = JSON.stringify(g);
        const still = g !== null && now === last;
        last = now;
        return still;
      }, { message: label + ": content below the header, settled", intervals: [100] })
      .toBe(true);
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
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  const codeSize = await page.locator(".cm-content, .workbench textarea").first().evaluate((n) => getComputedStyle(n).fontSize);
  expect(codeSize).toBe("12px");
  for (const theme of ["dark", "light", "high-contrast"]) {
    await putPreferences(page, { theme, density: "compact", motion: "reduce" });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const name of ["Guide", "Preferences"]) {
      await coursePage(page, name).click();
      await expect(page.locator(".page-header:visible").last()).toBeVisible();
      if (name === "Guide") await expect(page.getByRole("article", { name: "Guide" })).toContainText("Using this workshop");
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).options({ iframes: false }).analyze();
      expect(results.violations.map((v) => v.id + ": " + v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")), theme + " " + name).toEqual([]);
    }
  }
  // The choice is offered in Preferences.
  await expect(page.getByLabel("Density")).toHaveValue("compact");
});
