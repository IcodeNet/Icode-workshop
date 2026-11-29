// Command palette layout at 1366×768: input padding and focus ring, compact
// rows, section headers, one selection style, unavailable rows, shortcut
// chip geometry and axe in every theme.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.use({ viewport: { width: 1366, height: 768 } });

const THEMES = ["dark", "light", "high-contrast"];
const palette = (page) => page.getByRole("dialog", { name: "Command palette" });

async function setTheme(page, theme) {
  await page.evaluate(async (theme) => {
    localStorage.removeItem("icode:preferences");
    const { token } = await (await fetch("/api/session")).json();
    const ui = { theme, uiScale: 100, editorFont: "system-mono", editorFontSize: 12, motion: "system", restoreScroll: true, dismissedWarnings: [], shortcuts: {} };
    for (let i = 0; i < 20; i++) {
      const r = await fetch("/api/preferences", { method: "PUT", headers: { "content-type": "application/json", "x-icode-session": token }, body: JSON.stringify({ ui }) });
      if (r.ok) return;
      await new Promise((res) => setTimeout(res, 250));
    }
    throw new Error("could not store preferences");
  }, theme);
}
async function home(page, theme = "dark") {
  await page.goto("/");
  await setTheme(page, theme);
  await page.evaluate(() => localStorage.removeItem("icode.palette.recent"));
  await page.reload();
  await expect(page.getByRole("button", { name: /1\.1 Approved/ })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}
async function openPalette(page) {
  await page.keyboard.press("Control+Shift+P");
  await expect(palette(page)).toBeVisible();
  return palette(page);
}

test.afterEach(async ({ page }) => {
  await page.evaluate(() => localStorage.removeItem("icode.palette.recent")).catch(() => {});
  await setTheme(page, "dark").catch(() => {});
});

test("palette input: inline padding, the caret before the placeholder, the shared inset focus ring", async ({ page }) => {
  await home(page);
  const dialog = await openPalette(page);
  const input = dialog.getByRole("combobox");
  await expect(input).toBeFocused();
  const m = await input.evaluate((el) => {
    const cs = getComputedStyle(el);
    const ph = getComputedStyle(el, "::placeholder");
    const box = el.getBoundingClientRect();
    const dialog = el.closest(".dialog").getBoundingClientRect();
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.font = `${ph.fontWeight} ${ph.fontSize} ${ph.fontFamily}`;
    const text = ctx.measureText(el.placeholder);
    const contentLeft = box.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
    return {
      padLeft: parseFloat(cs.paddingLeft),
      padRight: parseFloat(cs.paddingRight),
      textInset: contentLeft - dialog.left,
      // Where the first placeholder glyph starts, past the caret at contentLeft.
      inkAfterCaret: parseFloat(ph.textIndent) - text.actualBoundingBoxLeft,
      focusVisible: el.matches(":focus-visible"),
      outline: [cs.outlineStyle, cs.outlineWidth, cs.outlineOffset],
      shadow: cs.boxShadow,
      borderBottom: cs.borderBottomWidth,
    };
  });
  expect(m.padLeft).toBeGreaterThanOrEqual(12);
  expect(m.padRight).toBeGreaterThanOrEqual(12);
  expect(m.textInset).toBeGreaterThanOrEqual(12);
  expect(m.inkAfterCaret).toBeGreaterThanOrEqual(1.5);
  expect(m.shadow).toBe("none");
  expect(m.borderBottom).toBe("1px");
  if (m.focusVisible) expect(m.outline).toEqual(["solid", "2px", "-2px"]);
  // The prefixes are in the placeholder; the footer holds three short hints.
  await expect(input).toHaveAttribute("placeholder", /> commands, # lessons, @ files/);
  await expect(dialog.locator(".palette-footer")).toContainText(/↑\s*↓\s*move\s*Enter run\s*Esc close/);
  // Screen readers get the prefixes through the description, not only the placeholder.
  await expect(input).toHaveAccessibleDescription(/Type > for commands, # for lessons or @ for files\..*move.*run.*close/);
});

test("palette rows: 13 px text in 28 px rows, at least 16 results visible at 1366×768", async ({ page }) => {
  await home(page);
  const dialog = await openPalette(page);
  const options = dialog.getByRole("option");
  await expect(options.first()).toBeVisible();
  const fit = await dialog.evaluate((d) => {
    const list = d.querySelector('[role="listbox"]').getBoundingClientRect();
    const rows = [...d.querySelectorAll('[role="option"]')];
    const visible = rows.filter((r) => {
      const b = r.getBoundingClientRect();
      return b.top >= list.top - 0.5 && b.bottom <= list.bottom + 0.5;
    });
    return { visible: visible.length, heights: [...new Set(rows.map((r) => r.getBoundingClientRect().height))], font: getComputedStyle(rows[0]).fontSize, bottom: d.getBoundingClientRect().bottom };
  });
  expect(fit.visible).toBeGreaterThanOrEqual(16);
  expect(fit.heights).toEqual([28]);
  expect(fit.font).toBe("13px");
  expect(fit.bottom).toBeLessThanOrEqual(768);
});

test("palette groups results under section headers, with prefixes, recent items and no per-row type label", async ({ page }) => {
  await home(page);
  let dialog = await openPalette(page);
  const groups = dialog.getByRole("group");
  await expect(dialog.getByRole("group", { name: "Commands" })).toBeVisible();
  await expect(dialog.getByRole("group", { name: "Lessons" })).toBeAttached();
  await expect(dialog.getByRole("group", { name: "Recent" })).toHaveCount(0);
  // Each header is announced once, as its group's name.
  for (const label of await dialog.locator(".palette-group-label").all()) await expect(label).toHaveAttribute("aria-hidden", "true");
  const tree = await dialog.getByRole("listbox").ariaSnapshot();
  expect(tree).toContain('group "Commands"');
  expect(tree).not.toMatch(/text: (Commands|Lessons)\s*$/m);
  // No row repeats its type.
  const details = await dialog.locator(".palette-option .detail").allTextContents();
  expect(details.filter((t) => /^(Command|Lesson|File)\b/.test(t))).toEqual([]);
  const input = dialog.getByRole("combobox");
  await input.fill(">");
  expect(await groups.evaluateAll((g) => g.map((x) => x.getAttribute("aria-labelledby") && document.getElementById(x.getAttribute("aria-labelledby")).textContent))).toEqual(["Commands"]);
  await input.fill("#appr");
  expect(await groups.evaluateAll((g) => g.map((x) => document.getElementById(x.getAttribute("aria-labelledby")).textContent))).toEqual(["Lessons"]);
  // The first row is still the best match, and Enter runs it.
  await expect(dialog.getByRole("option").first()).toContainText("1.1 Approved documents only");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText("workspace is ready");
  // Files of the current playground, under their own header.
  dialog = await openPalette(page);
  await dialog.getByRole("combobox").fill("@");
  await expect(dialog.getByRole("group", { name: "Files" }).getByRole("option").first()).toBeVisible();
  await expect(dialog.getByRole("group")).toHaveCount(1);
  // The lesson just run is the first recent item, and not repeated below.
  await dialog.getByRole("combobox").fill("");
  const recent = dialog.getByRole("group", { name: "Recent" });
  await expect(recent.getByRole("option")).toHaveCount(1);
  await expect(recent.getByRole("option")).toContainText("1.1 Approved documents only");
  await expect(dialog.getByRole("group", { name: "Lessons" }).getByRole("option", { name: /1\.1 Approved documents only/ })).toHaveCount(0);
  await expect(dialog.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
});

const parse = (c) => (c.match(/[\d.]+/g) || []).map(Number);
function luminance([r, g, b]) {
  const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function over(top, base) {
  const [r, g, b, a = 1] = parse(top);
  const [br, bg, bb] = parse(base);
  return [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a)];
}
const ratio = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

for (const theme of THEMES)
  test(`palette selection in the ${theme} theme: a fill only, with AA text contrast`, async ({ page }) => {
    await home(page, theme);
    const dialog = await openPalette(page);
    await dialog.getByRole("combobox").fill(">go to");
    await page.keyboard.press("ArrowDown");
    const s = await dialog.evaluate((d) => {
      const rows = [...d.querySelectorAll('[role="option"]')];
      const sel = rows.find((r) => r.getAttribute("aria-selected") === "true");
      const other = rows.find((r) => r !== sel);
      const style = (el) => getComputedStyle(el);
      return {
        selected: rows.filter((r) => r.getAttribute("aria-selected") === "true").length,
        outline: style(sel).outlineStyle === "none" || style(sel).outlineWidth === "0px",
        shadow: style(sel).boxShadow,
        border: style(sel).borderTopWidth,
        bg: style(sel).backgroundColor,
        otherBg: style(other).backgroundColor,
        dialogBg: style(d).backgroundColor,
        label: style(sel.querySelector(".label")).color,
        detail: sel.querySelector(".detail").textContent ? style(sel.querySelector(".detail")).color : null,
      };
    });
    expect(s.selected).toBe(1);
    expect(s.outline).toBe(true);
    expect(s.shadow).toBe("none");
    expect(s.border).toBe("0px");
    expect(s.bg).not.toBe(s.otherBg);
    const fill = over(s.bg, s.dialogBg);
    expect(ratio(over(s.label, s.dialogBg), fill)).toBeGreaterThanOrEqual(4.5);
    if (s.detail) expect(ratio(over(s.detail, s.dialogBg), fill)).toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press("Escape");
  });

test("unavailable commands: muted row with a short reason, sorted last, shortcut column unchanged, never run", async ({ page }) => {
  await home(page);
  const dialog = await openPalette(page);
  await dialog.getByRole("combobox").fill(">go to");
  const disabled = dialog.getByRole("option", { name: /Go to previous step/ });
  const enabled = dialog.getByRole("option", { name: /Go to next step/ });
  await expect(disabled).toHaveAttribute("aria-disabled", "true");
  await expect(disabled).toContainText(/Unavailable: \S/);
  await expect(disabled).toHaveAttribute("title", /^Unavailable: \S/);
  await expect(enabled).not.toHaveAttribute("aria-disabled", "true");
  const geo = async (row) =>
    row.evaluate((r) => {
      const keys = r.querySelector(".shortcut-keys").getBoundingClientRect();
      return { height: r.getBoundingClientRect().height, keysWidth: keys.width, keysRight: keys.right, label: getComputedStyle(r.querySelector(".label")).color };
    });
  const [d, e] = [await geo(disabled), await geo(enabled)];
  expect(d.height).toBe(28);
  expect(Math.abs(d.keysWidth - e.keysWidth)).toBeLessThanOrEqual(1);
  expect(Math.abs(d.keysRight - e.keysRight)).toBeLessThanOrEqual(0.5);
  expect(d.label).not.toBe(e.label);
  // Inside the group, unavailable rows come after the available ones.
  const order = await dialog.getByRole("group", { name: "Commands" }).getByRole("option").evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-disabled") === "true"));
  expect(order.indexOf(true)).toBeGreaterThan(0);
  expect(order.slice(order.indexOf(true)).every(Boolean)).toBe(true);
  // Selecting it announces the reason; Enter does nothing.
  const index = order.indexOf(true);
  for (let i = 0; i < index; i++) await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("option").nth(index)).toHaveAttribute("aria-selected", "true");
  await expect(dialog.locator('[aria-live="polite"]').last()).toContainText("Unavailable: ");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
});

test("shortcut chips: one height, at least square, 4 px apart, one baseline; sequences use a small then", async ({ page }) => {
  await home(page);
  const dialog = await openPalette(page);
  await expect(dialog.getByRole("option").first()).toBeVisible();
  const chips = await dialog.evaluate((d) =>
    [...d.querySelectorAll(".palette-option .shortcut-keys")].map((keys) => {
      const row = keys.closest('[role="option"]').getBoundingClientRect();
      const parts = [...keys.children].map((c) => ({ tag: c.tagName, text: c.textContent, box: c.getBoundingClientRect(), font: getComputedStyle(c).fontSize }));
      return { rowMid: row.top + row.height / 2, parts: parts.map((p) => ({ tag: p.tag, text: p.text, left: p.box.left, right: p.box.right, width: p.box.width, height: p.box.height, mid: p.box.top + p.box.height / 2, font: p.font })) };
    }),
  );
  expect(chips.length).toBeGreaterThan(3);
  const kbds = chips.flatMap((c) => c.parts.filter((p) => p.tag === "KBD"));
  expect([...new Set(kbds.map((k) => k.height))]).toEqual([18]);
  expect(Math.min(...kbds.map((k) => k.width))).toBeGreaterThanOrEqual(18);
  for (const c of chips) {
    for (const p of c.parts) expect(Math.abs(p.mid - c.rowMid)).toBeLessThanOrEqual(1);
    for (let i = 1; i < c.parts.length; i++) expect(Math.abs(c.parts[i].left - c.parts[i - 1].right - 4)).toBeLessThanOrEqual(0.5);
  }
  const then = chips.flatMap((c) => c.parts).filter((p) => p.text === "then");
  expect(then.length).toBeGreaterThan(0);
  expect([...new Set(then.map((p) => p.font))]).toEqual(["11px"]);
  // Sequences read "g then n": chip, small "then", chip.
  const sequence = chips.find((c) => c.parts.some((p) => p.text === "then"));
  expect(sequence.parts.map((p) => p.tag)).toEqual(["KBD", "SPAN", "KBD"]);
});

for (const theme of THEMES)
  test(`axe: the palette passes WCAG A/AA in the ${theme} theme (groups, selection, unavailable rows)`, async ({ page }) => {
    await home(page, theme);
    const dialog = await openPalette(page);
    const check = async (label) => {
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
      const results = await new AxeBuilder({ page }).include(".dialog.palette").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(results.violations.map((v) => `${label}: ${v.id} ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    };
    await check("empty query");
    await dialog.getByRole("combobox").fill(">go to");
    const order = await dialog.getByRole("option").evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-disabled") === "true"));
    for (let i = 0; i < order.indexOf(true); i++) await page.keyboard.press("ArrowDown");
    await check("unavailable row selected");
    await dialog.getByRole("combobox").fill("go");
    await check("mixed groups");
    await page.keyboard.press("Escape");
  });

test("an empty query shows each section's first 50 rows and says to type to search the rest", async ({ page }) => {
  await home(page);
  const dialog = await openPalette(page);
  const commands = dialog.getByRole("group", { name: "Commands", exact: true });
  await expect(commands.getByRole("option")).toHaveCount(50);
  await expect(dialog.locator(".palette-footer")).toContainText(/Type to search all \d+/);
  // Typing searches every row: a command past the first 50 is found.
  const all = await page.evaluate(() => document.querySelectorAll("[role=dialog] [role=option]").length);
  expect(all).toBeLessThanOrEqual(150);
  await dialog.getByRole("combobox").fill(">tutor");
  await expect(dialog.getByRole("option", { name: /tutor/i }).first()).toBeVisible();
  await expect(dialog.locator(".palette-more")).toHaveCount(0);
});
