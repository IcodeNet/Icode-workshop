// Narrow screens: Lesson, Your code and Output behind one tab bar, one key
// per tab, each pane's state in its tab, scroll kept per pane, and reflow
// without sideways scrolling at 320 px and at 400% zoom.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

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
  await page.evaluate(() => sessionStorage.clear());
  await putPreferences(page, { theme: "dark", layout: {}, tourDone: true, ...ui });
  await page.reload();
}
async function openStep(page, label, title) {
  await page.waitForFunction(() => document.querySelector("#pane-steps button.exercise"));
  const expand = page.getByRole("button", { name: "Expand steps", exact: true });
  if (await expand.isVisible()) await expand.click();
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: label }).click();
  await expect(page.locator(".heading h1")).toHaveText(title);
}
const tabs = (page) => page.getByRole("tablist", { name: "Panes" });
const tab = (page, name) => tabs(page).getByRole("tab", { name: new RegExp("^" + name) });
/** Nothing scrolls sideways: only code blocks and tables scroll inside their own boxes. */
async function expectNoSidewaysScroll(page) {
  const wide = await page.evaluate(() => {
    const own = (n) => { for (let p = n.parentElement; p; p = p.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) return true; return false; };
    return {
      page: document.documentElement.scrollWidth - innerWidth,
      out: [...document.querySelectorAll("body *")].filter((n) => n.getBoundingClientRect().right > innerWidth + 1 && n.getBoundingClientRect().width && !own(n)).slice(0, 5).map((n) => n.tagName + "." + String(n.className).slice(0, 30)),
    };
  });
  expect(wide.page, "page width beyond the viewport").toBeLessThanOrEqual(0);
  expect(wide.out).toEqual([]);
}

test.describe("phone, 375×812", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("one pane at a time: tabs, keys 1 2 3, arrow keys, and each pane's state in its tab", async ({ page }) => {
    await start(page);
    await openStep(page, /^1\.2 Python/, "Python approved documents");
    await expect(tabs(page).getByRole("tab")).toHaveCount(3);
    await expect(tab(page, "Lesson")).toHaveAttribute("aria-selected", "true");
    await expect(tab(page, "Lesson")).toContainText("Questions 0/3");
    await expect(page.locator("#pane-lesson")).toBeVisible();
    await expect(page.locator("#pane-workbench")).toBeHidden();
    await page.locator(".heading h1").click();
    await page.keyboard.press("2");
    await expect(tab(page, "Your code")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".workbench")).toBeVisible();
    await expect(page.locator("#pane-output")).toBeHidden();
    await expect(page.locator("#pane-lesson")).toBeHidden();
    await page.locator(".heading h1").click();
    await page.keyboard.press("3");
    await expect(tab(page, "Output")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#pane-output")).toBeVisible();
    await expect(page.locator(".workbench")).toBeHidden();
    // Test status shows on the Output tab.
    await page.locator(".heading h1").click();
    await page.keyboard.press("2");
    await page.getByRole("button", { name: "Run tests", exact: true }).click();
    await expect(tab(page, "Output")).toContainText(/Tests (fail|pass)/, { timeout: 30000 });
    // Arrow keys move between tabs.
    await tab(page, "Your code").focus();
    await page.keyboard.press("ArrowLeft");
    await expect(tab(page, "Lesson")).toBeFocused();
    await expect(tab(page, "Lesson")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("End");
    await expect(tab(page, "Output")).toHaveAttribute("aria-selected", "true");
    await expectNoSidewaysScroll(page);
  });

  test("the skip links open their tab", async ({ page }) => {
    await start(page);
    await openStep(page, /^1\.2 Python/, "Python approved documents");
    await page.getByRole("link", { name: "Skip to your code" }).focus();
    await page.keyboard.press("Enter");
    await expect(tab(page, "Your code")).toHaveAttribute("aria-selected", "true");
    await page.getByRole("link", { name: "Skip to lesson" }).focus();
    await page.keyboard.press("Enter");
    await expect(tab(page, "Lesson")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#pane-lesson .lesson-panel")).toBeFocused();
  });

  test("each pane keeps its scroll position when the tabs switch", async ({ page }) => {
    await start(page);
    await openStep(page, /^6\.1 Pane layout/, "Pane layout");
    const lesson = page.locator('[data-scroll-pane="lesson"]');
    await lesson.evaluate((n) => n.scrollTo(0, 700));
    await tab(page, "Your code").click();
    const work = page.locator('[data-scroll-pane="workbench"]');
    await work.evaluate((n) => n.scrollTo(0, 200));
    await tab(page, "Lesson").click();
    await expect.poll(() => lesson.evaluate((n) => Math.round(n.scrollTop))).toBe(700);
    await tab(page, "Your code").click();
    await expect.poll(() => work.evaluate((n) => Math.round(n.scrollTop))).toBe(200);
  });

  test("axe passes with the tab bar, in every theme", async ({ page }) => {
    for (const theme of ["dark", "light", "high-contrast"]) {
      await start(page, { theme });
      await openStep(page, /^1\.2 Python/, "Python approved documents");
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).options({ iframes: false }).analyze();
      expect(results.violations.map((v) => `${theme} ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
    }
  });
});

test.describe("tablet, 768×1024", () => {
  test.use({ viewport: { width: 768, height: 1024 } });
  test("below 900 px the tab bar replaces the side-by-side panes; nothing scrolls sideways", async ({ page }) => {
    await start(page);
    await openStep(page, /^6\.1 Pane layout/, "Pane layout");
    await expect(tabs(page)).toBeVisible();
    await tab(page, "Output").click();
    await expect(page.locator("#pane-output")).toBeVisible();
    await expectNoSidewaysScroll(page);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).options({ iframes: false }).analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});

test.describe("1366×768 at 400% zoom (342×192 CSS px)", () => {
  test.use({ viewport: { width: 342, height: 192 } });
  test("the page reflows into one column that scrolls only vertically; tabs still switch and keep their place", async ({ page }) => {
    await start(page);
    await openStep(page, /^6\.1 Pane layout/, "Pane layout");
    await expectNoSidewaysScroll(page);
    // A short screen scrolls the page as a whole.
    expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight)).toBe(true);
    await page.evaluate(() => window.scrollTo(0, 1500));
    expect(await page.evaluate(() => Math.round(scrollY))).toBeGreaterThan(1000);
    // The reading place is where the lesson sits under the viewport's top; a
    // notice that arrives in the header meanwhile must not move it.
    const place = () => page.locator('[data-scroll-pane="lesson"]').evaluate((n) => n.getBoundingClientRect().top);
    const before = await place();
    expect(before).toBeLessThan(-800);
    await tab(page, "Your code").click();
    await expectNoSidewaysScroll(page);
    await tab(page, "Lesson").click();
    // Within a pixel: scroll offsets round to device pixels.
    await expect.poll(async () => Math.abs((await place()) - before)).toBeLessThanOrEqual(1);
    // Code blocks scroll inside their own box.
    const pre = page.locator(".lesson-html pre").first();
    expect(await pre.evaluate((n) => getComputedStyle(n).overflowX)).toMatch(/auto|scroll/);
  });
});

test.describe("320 px wide", () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test("everything reflows at 320 CSS px", async ({ page }) => {
    await start(page);
    await openStep(page, /^1\.2 Python/, "Python approved documents");
    for (const name of ["Lesson", "Your code", "Output"]) {
      await tab(page, name).click();
      await expectNoSidewaysScroll(page);
    }
  });
});

test.describe("laptop, 1366×768", () => {
  test.use({ viewport: { width: 1366, height: 768 } });
  test("no tab bar; the pane keys open and focus a pane", async ({ page }) => {
    await start(page);
    await openStep(page, /^1\.2 Python/, "Python approved documents");
    await expect(tabs(page)).toHaveCount(0);
    await page.keyboard.press("Control+j");
    await expect(page.locator("#pane-output")).toHaveClass(/output-collapsed/);
    await page.locator(".heading h1").click();
    await page.keyboard.press("3");
    await expect(page.locator("#pane-output")).not.toHaveClass(/output-collapsed/);
  });
});

test.describe("phone, 390×844", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the step header's Next step button is fully visible and usable", async ({ page }) => {
    await start(page);
    await openStep(page, /^1\.2 Python/, "Python approved documents");
    const next = page.getByRole("button", { name: "Next step", exact: true });
    await expect(next).toBeVisible();
    await expect(next).toBeEnabled();
    const box = await next.boundingBox();
    expect(box.x, "left edge inside the viewport").toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, "right edge inside the viewport").toBeLessThanOrEqual(390);
    expect(box.y).toBeGreaterThanOrEqual(0);
    // Nothing covers it: the topmost element at its centre is the button itself.
    const covered = await next.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return !(top === el || el.contains(top));
    });
    expect(covered, "something covers the button").toBe(false);
    const title = await page.locator(".heading h1").textContent();
    await next.click();
    await expect(page.locator(".heading h1")).not.toHaveText(title);
  });
});
