// Workbench code: highlighted read-only views (Problem, Solution, Diff), the
// CodeMirror editor for Your code (typing, Save, Run tests, Reset, undo, search,
// soft wrap, keyboard focus) and the large-file fallback, with axe in every
// theme. Step 09 carries one file per language (tests/browser/serve.mjs).
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { editorText, expectEditor, moreAction, moreControl } from "./editor.mjs";
import { headerSettled } from "./fresh-state.mjs";
import { UI_ORIGIN } from "../ports.mjs";

const SAMPLES = { "sample.ts": "ts", "sample.js": "js", "sample.json": "json", "sample.py": "py", "Sample.cs": "cs", "notes.md": "md", "config.yaml": "yaml" };

async function openStep09(page) {
  await page.goto("/");
  await page.getByRole("button", { name: /^5\.1 Code samples/ }).first().click();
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
async function axe(page, label) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
  const results = await new AxeBuilder({ page }).include(".workbench").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).options({ iframes: false }).analyze();
  const summary = results.violations.map(
    (v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => n.target.join(" ") + (n.any?.[0]?.data?.fgColor ? ` [${n.any[0].data.fgColor} on ${n.any[0].data.bgColor} = ${n.any[0].data.contrastRatio}]` : "")).join(" | ")}`,
  );
  expect(summary, label).toEqual([]);
}
const editor = (page) => page.getByRole("textbox", { name: "Your code editor" });
async function openPlaygroundFile(page, name) {
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  await page.getByLabel("Project file").selectOption(name);
  await expect(editor(page)).toBeVisible();
}

test.afterEach(async ({ page }) => {
  if (page.url().startsWith(`${UI_ORIGIN}`)) await putPreferences(page, { theme: "dark", softWrap: false }).catch(() => {});
});

// The first highlight after the servers start pays one-off costs: the server
// creates its highlighter and loads each language's grammar, and the dev
// server builds the workbench modules. Pay them here, without a short assertion
// timeout, so the tests below measure highlighting rather than start-up.
test.beforeAll(async ({ browser }, testInfo) => {
  test.setTimeout(120000);
  const { baseURL, storageState, viewport } = testInfo.project.use;
  const context = await browser.newContext({ baseURL, storageState, viewport });
  try {
    for (const [side, name] of ["09.problem", "09.solution"].flatMap((side) => Object.keys(SAMPLES).map((name) => [side, name]))) {
      const response = await context.request.get("/api/highlight?side=" + side + "&path=" + encodeURIComponent(name), { timeout: 60000 });
      expect(response.ok(), side + " " + name).toBe(true);
    }
    const page = await context.newPage();
    await page.goto("/");
    await page.getByRole("button", { name: /^5\.1 Code samples/ }).first().click({ timeout: 60000 });
    await page.getByRole("tab", { name: "Starter", exact: true }).click({ timeout: 60000 });
    await expect(page.locator("pre.code.highlighted .tok").first()).toBeVisible({ timeout: 60000 });
    // The diff view: its modules, and both sides of every file it highlights.
    await page.goto("/?diff=09.problem..09.solution&view=split");
    await expect(page.getByRole("region", { name: "Diff of sample.js" }).locator(".diff-code.ctx .tok").first()).toBeVisible({ timeout: 60000 });
  } finally {
    await context.close();
  }
});

test("read-only views highlight ts, js, json, py, cs, md and yaml; diffs keep add/remove backgrounds", async ({ page }) => {
  await openStep09(page);
  await page.getByRole("tab", { name: "Starter", exact: true }).click();
  const view = page.locator("pre.code.highlighted");
  for (const [name, lang] of Object.entries(SAMPLES)) {
    await page.getByLabel("Reference file").selectOption(name);
    await expect(view, name).toHaveAttribute("data-language", lang);
    expect(await view.locator(".tok").count(), name + " tokens").toBeGreaterThan(1);
    const colours = await view.locator(".tok").evaluateAll((spans) => new Set(spans.map((s) => getComputedStyle(s).color)).size);
    expect(colours, name + " colours").toBeGreaterThan(1);
  }
  await page.getByRole("tab", { name: "Solution", exact: true }).click();
  await page.getByLabel("Reference file").selectOption("sample.ts");
  await expect(view).toHaveAttribute("data-language", "ts");
  await expect(view).toContainText("return `Hello ${name}`;");

  // Side by side marks the changed characters of each paired line.
  await page.goto("/?diff=09.problem..09.solution&view=split");
  const diff = page.getByRole("region", { name: "Diff of sample.js" });
  await expect(diff.locator(".diff-code.ctx .tok").first()).toBeVisible();
  const add = page.getByRole("region", { name: "Diff of Sample.cs" }).locator(".diff-code.add");
  await expect(add.locator(".tok").first()).toBeVisible();
  await expect(add.locator(".word-change")).toHaveText("3");
  expect(await add.first().evaluate((n) => getComputedStyle(n).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  expect(await page.getByRole("region", { name: "Diff of Sample.cs" }).locator(".diff-code.del").first().evaluate((n) => getComputedStyle(n).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
});

test("large files fall back to plain text in read-only views and the editor", async ({ page }) => {
  await openStep09(page);
  await page.getByRole("tab", { name: "Starter", exact: true }).click();
  await page.getByLabel("Reference file").selectOption("large.ts");
  await expect(page.getByRole("status").filter({ hasText: "Large file: shown as plain text" })).toBeVisible();
  await expect(page.locator("pre.code.highlighted")).toHaveAttribute("data-language", "plain");
  await expect(page.locator("pre.code.highlighted .tok")).toHaveCount(0);
  await openPlaygroundFile(page, "large.ts");
  await expect(page.locator(".code-editor")).toHaveAttribute("data-language", "plain");
  await expect(page.getByRole("status").filter({ hasText: "Large file: shown as plain text" })).toBeVisible();
  await expect(page.locator(".code-editor .cm-line").first()).toHaveText("export const n = 1;");
  expect(await page.locator(".code-editor [class*='tok-']").count()).toBe(0);
});

test("Your code editor: highlighting, typing, undo, search, soft wrap, Save, Run tests and Reset", async ({ page }) => {
  await openStep09(page);
  await openPlaygroundFile(page, "sample.ts");
  await expect(page.locator(".code-editor")).toHaveAttribute("data-language", "TypeScript");
  await expect(page.locator(".code-editor .tok-keyword").first()).toBeVisible();
  await expect(page.locator(".code-editor .cm-gutters")).toContainText("3");
  // Typing marks the file unsaved; undo takes it back.
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("// typed");
  await expectEditor(page).toMatch(/\/\/ typed$/);
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await page.keyboard.press("Control+z");
  await expectEditor(page).not.toMatch(/typed/);
  // Search opens inside the editor and closes with Escape.
  await page.keyboard.press("Control+f");
  await expect(page.locator(".cm-search")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-search")).toHaveCount(0);
  // Soft wrap is a preference.
  await expect(page.locator(".code-editor .cm-content")).not.toHaveClass(/cm-lineWrapping/);
  await putPreferences(page, { softWrap: true });
  await openStep09(page);
  await openPlaygroundFile(page, "sample.ts");
  await expect(page.locator(".code-editor .cm-content")).toHaveClass(/cm-lineWrapping/);

  // Save, Run tests and Reset on the step's entry file.
  await openPlaygroundFile(page, "index.mjs");
  await expectEditor(page).toBe("export const value = 1;\n");
  await page.getByRole("button", { name: "Run tests", exact: true }).click();
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText(/FAIL/);
  await editor(page).fill("export const value = 2;\n");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/^Saved \S+ in your course folder\.$/)).toBeVisible();
  const saved = await page.evaluate(async () => (await (await fetch("/api/file?id=09&name=index.mjs")).json()).code);
  expect(saved).toBe("export const value = 2;\n");
  await page.getByRole("button", { name: "Run tests", exact: true }).click();
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText(/^PASS/);
  page.once("dialog", (d) => d.accept());
  await (await moreAction(page, "Reset this file to the starter")).click();
  await expectEditor(page).toBe("export const value = 1;\n");
  expect(await editorText(page)).toBe("export const value = 1;\n");
});

test("keyboard focus enters the editor, Tab indents, and Escape then Tab leaves it", async ({ page }) => {
  await openStep09(page);
  await openPlaygroundFile(page, "sample.ts");
  const content = page.locator(".code-editor .cm-content");
  const keys = "Tab indents. Press Escape, then Tab, to leave the editor.";
  // The editor tells keyboard users how to leave it, and the footer shows the
  // same line while the editor has focus.
  await expect(editor(page)).toHaveAccessibleDescription(keys);
  // The description is heard once, with the editor: it is not also a paragraph of the page.
  await expect(page.getByRole("paragraph").filter({ hasText: keys })).toHaveCount(0);
  await expect(page.locator("#editor-keys-description")).toHaveAttribute("hidden", "");
  const footerHint = page.locator(".editor-footer .editor-keys");
  // The footer's place in the workbench's layout: its offset from the workbench
  // plus what every box between them is scrolled by, so focus scrolling the
  // pane, or a box inside the workbench, does not move the reading.
  const footerTop = () =>
    page.locator(".editor-footer").evaluate((n) => {
      const workbench = n.closest(".workbench");
      let scrolled = 0;
      for (let box = n.parentElement; box && box !== workbench; box = box.parentElement) scrolled += box.scrollTop;
      return n.getBoundingClientRect().top - workbench.getBoundingClientRect().top + scrolled;
    });
  // Late header notices resize the panes: read once they have settled, with the
  // editor in view, so focusing it has nothing to scroll into view.
  await headerSettled(page);
  await editor(page).scrollIntoViewIfNeeded();
  const top = await footerTop();
  await expect(footerHint).toBeHidden();
  await editor(page).focus();
  await expect(content).toBeFocused();
  await expect(footerHint).toBeVisible();
  await expect(footerHint).toHaveText(keys, { useInnerText: true });
  expect(Math.abs((await footerTop()) - top), "the footer stays put when the hint appears").toBeLessThan(0.5);
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Tab");
  await expect(content).toBeFocused();
  await expectEditor(page).toMatch(/^\s+export function/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  await expect(content).not.toBeFocused();
  expect(await page.evaluate(() => document.activeElement && document.activeElement !== document.body)).toBe(true);
  await expect(footerHint).toBeHidden();
  await page.keyboard.press("Shift+Tab");
  await expect(content).toBeFocused();
  await page.keyboard.press("Control+z");
  await expectEditor(page).toMatch(/^export function/);
});

test("at 390 wide the editor's keyboard hint shows in full, in its short form", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Expand steps", exact: true }).click();
  await page.getByRole("button", { name: /^5\.1 Code samples/ }).first().click();
  await expect(page.locator(".heading h1")).toHaveText("Code samples 1");
  await page.getByRole("tablist", { name: "Panes" }).getByRole("tab", { name: /^Your code/ }).click();
  await page.getByLabel("Project file").selectOption("sample.ts");
  await expect(editor(page)).toBeVisible();
  const footerHint = page.locator(".editor-footer .editor-keys");
  // The footer's place in the workbench's layout: its offset from the workbench
  // plus what every box between them is scrolled by, so focus scrolling the
  // pane, or a box inside the workbench, does not move the reading.
  const footerTop = () =>
    page.locator(".editor-footer").evaluate((n) => {
      const workbench = n.closest(".workbench");
      let scrolled = 0;
      for (let box = n.parentElement; box && box !== workbench; box = box.parentElement) scrolled += box.scrollTop;
      return n.getBoundingClientRect().top - workbench.getBoundingClientRect().top + scrolled;
    });
  // Late header notices resize the panes: read once they have settled, with the
  // editor in view, so focusing it has nothing to scroll into view.
  await headerSettled(page);
  await editor(page).scrollIntoViewIfNeeded();
  const top = await footerTop();
  await editor(page).focus();
  await expect(footerHint).toBeVisible();
  await expect(footerHint).toHaveText("Esc, then Tab: leave the editor", { useInnerText: true });
  // Nothing is clipped: the hint fits its box and lies inside the footer and the viewport.
  const fit = await footerHint.evaluate((n) => {
    const box = n.getBoundingClientRect();
    const footer = n.closest(".editor-footer").getBoundingClientRect();
    return { clipped: n.scrollWidth > n.clientWidth + 1, inside: box.left >= footer.left && box.right <= footer.right && box.right <= innerWidth };
  });
  expect(fit).toEqual({ clipped: false, inside: true });
  expect(Math.abs((await footerTop()) - top), "the footer stays put when the hint appears").toBeLessThan(0.5);
});

for (const theme of ["dark", "light", "high-contrast"])
  test(`axe: highlighted views and the editor pass WCAG A/AA in the ${theme} theme`, async ({ page }) => {
    test.setTimeout(120000);
    await openStep09(page);
    await putPreferences(page, { theme });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.getByRole("button", { name: /^5\.1 Code samples/ }).first().click();
    await openPlaygroundFile(page, "sample.ts");
    await expect(page.locator(".code-editor .tok-keyword").first()).toBeVisible();
    await axe(page, theme + " editor");
    await page.getByRole("tab", { name: "Starter", exact: true }).click();
    for (const name of Object.keys(SAMPLES)) {
      await page.getByLabel("Reference file").selectOption(name);
      await expect(page.locator("pre.code.highlighted")).toHaveAttribute("data-language", SAMPLES[name]);
      await axe(page, theme + " problem " + name);
    }
    await page.goto("/?diff=09.problem..09.solution");
    await expect(page.locator(".diff-code.add .tok").first()).toBeVisible({ timeout: 15000 });
    await axe(page, theme + " diff");
  });

test("the editor and its languages load only when needed", async ({ page }) => {
  const scripts = [];
  page.on("request", (r) => r.resourceType() === "script" && scripts.push(r.url()));
  await page.goto("/");
  await expect(page.getByRole("button", { name: /^5\.1 Code samples/ }).first()).toBeVisible();
  expect(scripts.filter((u) => /code-editor|codemirror|lezer|language-data/i.test(u)), "nothing of the editor before a step opens").toEqual([]);
  await page.getByRole("button", { name: /^5\.1 Code samples/ }).first().click();
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText("workspace is ready");
  await openPlaygroundFile(page, "sample.ts");
  await expect(page.locator(".code-editor .tok-keyword").first()).toBeVisible();
  expect(scripts.some((u) => /code-editor/.test(u)), "the editor module loads with Your code").toBe(true);
  // A language loads when a file of that language first opens, and only then.
  let before = scripts.length;
  await page.getByLabel("Project file").selectOption("sample.py");
  await expect(page.locator(".code-editor")).toHaveAttribute("data-language", "Python");
  await expect(page.locator(".code-editor .tok-keyword").first()).toBeVisible();
  expect(scripts.length, "Python support is fetched on demand").toBeGreaterThan(before);
  before = scripts.length;
  await page.getByLabel("Project file").selectOption("sample.ts");
  await expect(page.locator(".code-editor .tok-keyword").first()).toBeVisible();
  await page.waitForTimeout(300);
  expect(scripts.length, "a loaded language is not fetched again").toBe(before);
});

test("markup in code renders as text in every highlighted view and the editor", async ({ page }) => {
  const literal = /<script>window\.__xssCode = 1<\/script><\/code><img src=x/;
  const safe = async (where) => {
    expect(await page.evaluate(() => window.__xssCode), where).toBeUndefined();
    expect(await page.locator(".workbench script, .workbench img[src='x'], .workbench code code").count(), where).toBe(0);
  };
  await openStep09(page);
  for (const tab of ["Starter", "Solution"]) {
    await page.getByRole("tab", { name: tab, exact: true }).click();
    await page.getByLabel("Reference file").selectOption("markup.ts");
    const view = page.locator("pre.code.highlighted");
    await expect(view).toHaveAttribute("data-language", "ts");
    await expect(view).toContainText(literal);
    expect(await view.locator(".tok").count()).toBeGreaterThan(1);
    await safe(tab);
  }
  await openPlaygroundFile(page, "markup.ts");
  await expect(page.locator(".code-editor .cm-content")).toContainText(literal);
  await safe("editor");
  await page.goto("/?diff=09.problem..09.solution");
  const diff = page.getByRole("region", { name: "Diff of markup.ts" });
  await expect(diff.locator(".diff-code.add")).toContainText(literal);
  await expect(diff.locator(".diff-code.del .tok").first()).toBeVisible();
  await safe("diff");
});
