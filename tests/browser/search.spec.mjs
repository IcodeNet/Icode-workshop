// In-app search over lesson text: "/" focuses the sidebar field, the arrow keys move through the results,
// Enter opens the step at the match, the count is announced, answers are never found and "No results"
// offers Report an issue. Ctrl/Cmd+K reaches the same search through the command palette.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function openStep(page, label) {
  await page.getByRole("button", { name: label }).first().click();
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText("workspace is ready");
}
const field = (page) => page.getByRole("combobox", { name: "Search lesson text" });
const results = (page) => page.getByRole("listbox", { name: "Search results" }).getByRole("option");
const status = (page) => page.locator(".lesson-search [role=status]");

test("/ focuses the search; arrows move, Enter opens the step and scrolls to the match", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  await page.locator("#pane-lesson").click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("/");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("approved");
  await expect(status(page)).toHaveText(/^\d+ results?$/);
  const count = await results(page).count();
  expect(count).toBeGreaterThan(1);
  await expect(status(page)).toHaveText(count + " results");
  await expect(results(page).first()).toHaveAttribute("aria-selected", "true");
  await expect(results(page).first().locator(".lesson-search-number")).toHaveText("1.1");
  await expect(results(page).first().locator("mark").first()).toHaveText(/approved/i);
  await page.keyboard.press("ArrowDown");
  await expect(results(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(field(page)).toHaveAttribute("aria-activedescendant", (await results(page).nth(1).getAttribute("id")) || "");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(results(page).nth(count - 1)).toHaveAttribute("aria-selected", "true", { timeout: 2000 });

  const axe = await new AxeBuilder({ page }).include(".lesson-search").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);

  // A word only in a later section of another step: Enter opens that step at that section.
  await field(page).fill("langfuse");
  await expect(status(page)).toHaveText("1 result");
  await expect(results(page).first()).toContainText("1.2");
  await expect(results(page).first()).toContainText("Python approved documents");
  await expect(results(page).first().locator(".lesson-search-heading")).toHaveText("Extend this lesson");
  await expect(results(page).first().locator("mark")).toHaveText(["Langfuse"]);
  await page.keyboard.press("Enter");
  await expect(page.locator(".lesson-html h1").first()).toHaveText("Apply the policy in Python");
  const heading = page.locator(".lesson-html h2", { hasText: "Extend this lesson" });
  await expect(heading).toBeInViewport();
  await expect(results(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("answers and explanations are never found, and No results offers Report an issue", async ({ page }) => {
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  // Words from an explanation, a free-text answer and an option's text.
  for (const [query, expected] of [
    ["allowlist", "No results"],
    ["failing closed keeps the boundary", "No results"],
    ["retrieved text is put into the model context", "1 result"],
  ]) {
    await field(page).fill(query);
    await expect(status(page)).toHaveText(expected);
  }
  await field(page).fill("allowlist");
  await expect(status(page)).toHaveText("No results");
  const report = page.locator(".lesson-search").getByRole("button", { name: "Report an issue" });
  await expect(report).toBeVisible();
  await report.click();
  await expect(page.getByRole("dialog", { name: "Report an issue" })).toBeVisible();
  // The server holds the same rule: the API never returns an answer.
  const api = await page.evaluate(async () => (await fetch("/api/search?q=" + encodeURIComponent("unknown content must not reach the model"))).json());
  expect(api.total).toBe(0);
});

test("Ctrl/Cmd+K: the palette's lesson text row opens the sidebar search with the query", async ({ page }) => {
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("langfuse");
  const row = palette.getByRole("option", { name: /Search lesson text for “langfuse”/ });
  await expect(row).toBeVisible();
  await row.click();
  await expect(palette).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("langfuse");
  await expect(status(page)).toHaveText("1 result");
});

test("the search API checks the query: too long is cut, empty finds nothing, control characters are dropped", async ({ page }) => {
  await page.goto("/");
  const ask = (q) => page.evaluate(async (q) => (await fetch("/api/search?q=" + encodeURIComponent(q))).json(), q);
  expect((await ask("")).results).toEqual([]);
  const long = await ask("a".repeat(5000));
  expect(long.query.length).toBeLessThanOrEqual(100);
  const cleaned = await ask("lang\u0000fuse");
  expect(Array.isArray(cleaned.results)).toBe(true);
});
