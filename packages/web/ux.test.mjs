// Units: preferences schema (including hostile input), shortcut
// grammar, matcher and conflicts, fuzzy search, theme contrast, OG image and
// the palette's "no API client" rule.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DEFAULT_UI, safePreferences, validatePreferences } from "./src/ux/preferences.js";
import {
  COMMANDS,
  COMMAND_IDS,
  FIXED_SHORTCUTS,
  checkBinding,
  createMatcher,
  eventToBinding,
  findConflicts,
  formatBinding,
  isReserved,
  normalizeBinding,
  parseBinding,
  resolveBindings,
} from "./src/ux/shortcuts.js";
import { DEFAULT_LAYOUTS, resolveLayout, toggleCollapsed, validateLayout, viewportClass } from "./src/ux/layout.js";
import { NARROW_DIFF_WIDTH, diffLayout } from "./src/ux/diff-layout.js";
import { fuzzyMatch, highlightParts, parseQuery, search } from "./src/ux/fuzzy.js";
import { contrast, parseColor } from "./src/ux/contrast.js";
import { ogSvg, xmlText } from "./ux-routes.mjs";
import { CODE_BACKGROUNDS, CODE_CONTRAST, codeColorReplacements, renderSafe, themeColors } from "./markdown.mjs";

const read = (rel) => readFile(new URL(rel, import.meta.url), "utf8");

test("preferences: defaults, valid partial updates and full validation", () => {
  assert.deepEqual(validatePreferences({}), { ...DEFAULT_UI, dismissedWarnings: [], shortcuts: {}, layout: {} });
  assert.deepEqual(validatePreferences({ theme: "light", uiScale: 125 }, { partial: true }), { theme: "light", uiScale: 125 });
  const full = validatePreferences({
    theme: "high-contrast",
    uiScale: 87.5,
    editorFont: "consolas",
    editorFontSize: 18,
    motion: "reduce",
    density: "compact",
    restoreScroll: false,
    dismissedWarnings: ["exercises-changed", "exercises-changed"],
    shortcuts: { "palette.open": "mod+p", "nav.next": "j j", "theme.cycle": "" },
  });
  assert.equal(full.theme, "high-contrast");
  assert.equal(full.density, "compact");
  assert.equal(DEFAULT_UI.density, "comfortable");
  assert.deepEqual(full.dismissedWarnings, ["exercises-changed"]);
  assert.equal(full.shortcuts["nav.next"], "j j");
});

test("Compare layout: unified in a narrow pane, side by side in a wide one, the learner's choice kept", () => {
  assert.equal(NARROW_DIFF_WIDTH, 700);
  assert.equal(DEFAULT_UI.diffLayout, "auto");
  // No choice: the pane width decides; an unmeasured pane counts as wide.
  assert.deepEqual([300, 620, 699, 700, 1200, 0].map((w) => diffLayout("auto", w)), ["unified", "unified", "unified", "split", "split", "split"]);
  assert.equal(diffLayout(null, 620), "unified");
  assert.equal(diffLayout(undefined, 1200), "split");
  // A choice holds at any width.
  assert.equal(diffLayout("split", 300), "split");
  assert.equal(diffLayout("unified", 1200), "unified");
  assert.equal(diffLayout("sideways", 300), "unified", "an unknown value is no choice");
  // Stored as a preference: known values only; files without it keep every other preference and follow the width.
  for (const value of ["auto", "split", "unified"]) assert.deepEqual(validatePreferences({ diffLayout: value }, { partial: true }), { diffLayout: value });
  for (const value of ["", "SPLIT", 1, null, ["split"]]) assert.throws(() => validatePreferences({ diffLayout: value }, { partial: true }));
  const older = safePreferences({ theme: "light", softWrap: true, modules: { m1: false } });
  assert.equal(older.diffLayout, "auto");
  assert.equal(older.theme, "light");
  assert.equal(older.softWrap, true);
  assert.deepEqual(older.modules, { m1: false });
  const mixed = safePreferences({ theme: "light", diffLayout: "wide" });
  assert.equal(mixed.diffLayout, "auto");
  assert.equal(mixed.theme, "light");
});

test("preferences: hostile input is refused (injection, prototype keys, types, size)", () => {
  const bad = [
    null,
    [],
    "theme=dark",
    { theme: "dark; background:url(javascript:alert(1))" },
    { theme: "<img src=x onerror=alert(1)>" },
    { theme: ["dark"] },
    { uiScale: "100" },
    { uiScale: 101 },
    { editorFont: "Comic Sans'; } body { display:none" },
    { editorFontSize: 12.5 },
    { editorFontSize: 1000 },
    { restoreScroll: "true" },
    { motion: "fast" },
    { density: "tiny" },
    { density: "compact; zoom: 9" },
    { dismissedWarnings: ["../../etc/passwd"] },
    { dismissedWarnings: "exercises-changed" },
    { shortcuts: { "palette.open": "<script>" } },
    { shortcuts: { "not.a.command": "g x" } },
    { shortcuts: { "palette.open": 42 } },
    { shortcuts: { "palette.open": "shift+a" } },
    { shortcuts: [] },
    { unknown: 1 },
    { style: "body{}" },
    JSON.parse('{"__proto__": {"polluted": true}}'),
    JSON.parse('{"shortcuts": {"__proto__": "g x"}}'),
    { constructor: { prototype: { polluted: true } } },
    Object.create({ theme: "dark" }),
    { theme: "dark", shortcuts: Object.fromEntries(COMMAND_IDS.map((id) => [id, "x".repeat(41)])) },
  ];
  for (const value of bad) assert.throws(() => validatePreferences(value, { partial: true }), /Invalid preferences/, JSON.stringify(value));
  assert.equal({}.polluted, undefined, "no prototype pollution");
  assert.equal(Object.prototype.polluted, undefined);
});

test("preferences: stored values are salvaged key by key, never applied when invalid", () => {
  const ui = safePreferences({ theme: "light", uiScale: "huge", editorFont: "x;}", restoreScroll: false, extra: 1 });
  assert.equal(ui.theme, "light");
  assert.equal(ui.uiScale, 100);
  assert.equal(ui.editorFont, "system-mono");
  assert.equal(ui.restoreScroll, false);
  assert.equal("extra" in ui, false);
  assert.deepEqual(safePreferences("garbage"), validatePreferences({}));
  assert.deepEqual(safePreferences(JSON.parse('{"__proto__":{"theme":"light"}}')), validatePreferences({}));
});

test("layout: per viewport class, fractions in range, known panes only", () => {
  assert.deepEqual([899, 900, 1093, 1499, 1500].map(viewportClass), ["narrow", "laptop", "laptop", "laptop", "wide"]);
  const layout = { laptop: { lesson: 0.5, editor: 0.4, steps: 0.2, collapsed: ["output", "steps", "output"] }, wide: { lesson: 0.3 } };
  assert.deepEqual(validatePreferences({ layout }, { partial: true }), {
    layout: { laptop: { lesson: 0.5, editor: 0.4, steps: 0.2, collapsed: ["steps", "output"] }, wide: { lesson: 0.3 } },
  });
  const hostile = [
    { layout: [] },
    { layout: { desktop: {} } },
    { layout: { laptop: { lesson: 2 } } },
    { layout: { laptop: { lesson: -0.1 } } },
    { layout: { laptop: { lesson: "0.5" } } },
    { layout: { laptop: { lesson: Number.NaN } } },
    { layout: { laptop: { width: 400 } } },
    { layout: { laptop: { collapsed: ["toolbar"] } } },
    { layout: { laptop: { collapsed: "steps" } } },
    { layout: { laptop: { collapsed: ["steps", "lesson", "workbench", "output", "steps"] } } },
    JSON.parse('{"layout":{"__proto__":{"x":1}}}'),
    JSON.parse('{"layout":{"laptop":{"__proto__":{"x":1}}}}'),
    { layout: { laptop: [] } },
  ];
  for (const value of hostile) assert.throws(() => validatePreferences(value, { partial: true }), /Invalid preferences/, JSON.stringify(value));
  assert.throws(() => validateLayout(null), /Invalid/);
  // A bad stored entry falls back to the defaults for that class only.
  const salvaged = safePreferences({ theme: "light", layout: { laptop: { lesson: 9 } } });
  assert.equal(salvaged.theme, "light");
  assert.deepEqual(salvaged.layout, {});
  assert.deepEqual(resolveLayout("laptop", { lesson: 9 }), { ...DEFAULT_LAYOUTS.laptop, collapsed: [] });
  assert.deepEqual(resolveLayout("narrow", undefined).collapsed, ["steps"]);
  // The lesson and the workbench are never both collapsed.
  assert.deepEqual(resolveLayout("wide", { collapsed: ["lesson", "workbench"] }).collapsed, ["lesson"]);
  assert.deepEqual(toggleCollapsed(["lesson"], "workbench"), ["workbench"]);
  assert.deepEqual(toggleCollapsed(["workbench", "output"], "lesson"), ["lesson", "output"]);
  assert.deepEqual(toggleCollapsed(["steps"], "steps"), []);
  assert.deepEqual(toggleCollapsed([], "output", true), ["output"]);
});

test("shortcuts: binding grammar", () => {
  assert.deepEqual(parseBinding("mod+shift+p"), { type: "chord", mod: true, ctrl: false, alt: false, shift: true, key: "p" });
  assert.deepEqual(parseBinding("g n"), { type: "sequence", keys: ["g", "n"] });
  assert.deepEqual(parseBinding("?"), { type: "sequence", keys: ["?"] });
  assert.equal(normalizeBinding("Shift+Mod+P"), "mod+shift+p");
  assert.equal(normalizeBinding("g ,"), "g ,");
  for (const bad of ["", "shift+a", "mod+ctrl+a", "mod+", "+", "a b c d", "G", "mod+shift+shift+p", "hyper+x", "mod+<script>", 5, null, "x".repeat(41)])
    assert.equal(parseBinding(bad), null, String(bad));
  assert.ok(isReserved("mod+w") && isReserved("ctrl+t") && !isReserved("alt+w"));
});

test("shortcuts: browser and system keys are reserved, and no default uses one", () => {
  for (const key of ["mod+shift+n", "ctrl+shift+t", "mod+shift+w", "mod+h", "mod+m", "alt+arrowleft", "alt+f4", "f5", "f12"]) assert.ok(isReserved(key), key);
  for (const key of ["mod+k", "mod+shift+p", "mod+enter", "g n", "?", "f6"]) assert.ok(!isReserved(key), key);
  for (const [id, list] of Object.entries(resolveBindings({}))) for (const b of list) assert.ok(!isReserved(b), id + " " + b);
  assert.match(checkBinding("nav.next", "mod+shift+t"), /browser reserves/);
});

test("shortcuts: the fixed keys cover pane cycling, tab rows, the editor and the tour", () => {
  const all = FIXED_SHORTCUTS.flatMap((g) => g.items.map(([keys, what]) => keys + " " + what)).join("\n");
  for (const text of ["F6 / Shift F6", "Skip to lesson", "Skip to your code", "Esc, then Tab", "Shift Enter"]) assert.ok(all.includes(text), text);
  assert.equal(new Set(FIXED_SHORTCUTS.map((g) => g.group)).size, FIXED_SHORTCUTS.length);
});

test("logoAnimation is a boolean preference, on by default", () => {
  assert.equal(DEFAULT_UI.logoAnimation, true);
  assert.deepEqual(validatePreferences({ logoAnimation: false }, { partial: true }), { logoAnimation: false });
  for (const bad of ["no", 0, null]) assert.throws(() => validatePreferences({ logoAnimation: bad }, { partial: true }), /logoAnimation/);
});

test("shortcuts: defaults have no conflicts and every command is known", () => {
  assert.equal(new Set(COMMAND_IDS).size, COMMAND_IDS.length);
  assert.deepEqual(findConflicts(resolveBindings({})), []);
  for (const c of COMMANDS) for (const k of c.keys) assert.ok(parseBinding(k), c.id + " " + k);
  assert.deepEqual(resolveBindings({ "nav.next": "" })["nav.next"], []);
  assert.deepEqual(resolveBindings({ "nav.next": "j j" })["nav.next"], ["j j"]);
});

test("shortcuts: remapping checks duplicates, prefixes and reserved keys", () => {
  assert.match(checkBinding("nav.next", "g p"), /Already used by “Go to previous step”/);
  assert.match(checkBinding("nav.next", "g"), /Already used/); // prefix of g-sequences
  assert.match(checkBinding("nav.next", "g p x"), /Already used/); // extends "g p"
  assert.equal(checkBinding("nav.next", "g n x"), "", "replaces its own g n");
  assert.match(checkBinding("theme.cycle", "mod+w"), /reserves/);
  assert.match(checkBinding("theme.cycle", "shift+t"), /Use mod/);
  assert.equal(checkBinding("theme.cycle", "alt+t"), "");
  assert.equal(checkBinding("nav.next", "g p", { "nav.prev": "" }), "", "a freed binding can be reused");
  assert.equal(checkBinding("nav.next", ""), "");
  assert.equal(checkBinding("bogus", "x"), "Unknown command");
});

const key = (k, extra = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra });
test("shortcuts: matcher handles chords, sequences, typing and dialogs", () => {
  let now = 0;
  const m = createMatcher(resolveBindings({}), { now: () => now });
  assert.equal(m.handle(key("P", { ctrlKey: true, shiftKey: true })), "palette.open");
  assert.equal(m.handle(key("p", { metaKey: true, shiftKey: true })), "palette.open");
  assert.equal(m.handle(key("k", { ctrlKey: true })), "palette.open");
  assert.equal(m.handle(key("s", { ctrlKey: true }), { typing: true }), "file.save", "chords work while typing");
  assert.equal(m.handle(key("Enter", { metaKey: true })), "tests.run");
  assert.equal(m.handle(key("g")), null);
  assert.equal(m.handle(key("n")), "nav.next");
  assert.equal(m.handle(key("?", { shiftKey: true })), "shortcuts.open");
  assert.equal(m.handle(key("g"), { typing: true }), null);
  assert.equal(m.handle(key("n"), { typing: true }), null, "no sequences while typing");
  assert.equal(m.handle(key("g"), { dialog: true }), null);
  assert.equal(m.handle(key("n")), null, "dialog reset the buffer");
  assert.equal(m.handle(key("g")), null);
  now += 2000;
  assert.equal(m.handle(key("n")), null, "sequence timed out");
  assert.equal(m.handle(key("s")), null);
  assert.equal(m.handle(key("p")), "playground.reset");
  assert.equal(m.handle(key("x")), null);
  assert.equal(m.handle(key("g")), null);
  assert.equal(m.handle(key("g")), null);
  assert.equal(m.handle(key("h")), "nav.home", "a repeated first key restarts the sequence");
  assert.equal(m.handle(key("n", { ctrlKey: true })), null, "unbound chord");
  const custom = createMatcher(resolveBindings({ "nav.next": "j j", "palette.open": "alt+space" }));
  assert.equal(custom.handle(key(" ", { altKey: true })), "palette.open");
  assert.equal(custom.handle(key("P", { ctrlKey: true, shiftKey: true })), null, "default replaced");
  assert.equal(custom.handle(key("j")), null);
  assert.equal(custom.handle(key("j")), "nav.next");
  assert.equal(eventToBinding(key("P", { ctrlKey: true, shiftKey: true })), "mod+shift+p");
  assert.equal(eventToBinding(key("Shift", { shiftKey: true })), null);
  assert.equal(eventToBinding(key("g")), "g");
  assert.deepEqual(formatBinding("mod+shift+p"), ["Ctrl", "Shift", "P"]);
  assert.deepEqual(formatBinding("mod+shift+p", true), ["⌘", "Shift", "P"]);
  assert.deepEqual(formatBinding("g n"), ["g", "then", "n"]);
});

test("fuzzy: ranking, ranges and prefixes", () => {
  assert.equal(fuzzyMatch("xyz", "Approval filtering"), null);
  assert.deepEqual(fuzzyMatch("appr", "Approval filtering").ranges, [[0, 4]]);
  const m = fuzzyMatch("apf", "Approval filtering");
  assert.ok(m && m.ranges.length >= 2);
  const items = [
    { label: "Show the console", kind: "command" },
    { label: "Open command palette", kind: "command" },
    { label: "03 Live preview", kind: "lesson", keywords: ["Live applications"] },
    { label: "src/preview.mjs", kind: "file" },
  ];
  assert.equal(search("live", items)[0].item.label, "03 Live preview");
  assert.equal(search("console", items)[0].item.label, "Show the console");
  assert.equal(search("live app", items)[0].item.label, "03 Live preview", "keywords match");
  assert.equal(search("", items).length, 4);
  assert.deepEqual(parseQuery(">theme"), { kind: "command", query: "theme" });
  assert.deepEqual(parseQuery("#03"), { kind: "lesson", query: "03" });
  assert.deepEqual(parseQuery("@src"), { kind: "file", query: "src" });
  assert.deepEqual(parseQuery("plain"), { kind: null, query: "plain" });
  // Highlight parts are plain strings: crafted labels stay text.
  const label = '<img src=x onerror="alert(1)">';
  const parts = highlightParts(label, fuzzyMatch("img", label).ranges);
  assert.equal(parts.map((p) => p.text).join(""), label);
  assert.ok(parts.every((p) => typeof p.text === "string"));
});

// Pull the custom properties of a theme selector out of styles.css: every
// top-level block with exactly that selector, later blocks winning.
function tokens(css, selector) {
  const found = {};
  for (let start = css.indexOf("\n" + selector + " {"); start !== -1; start = css.indexOf("\n" + selector + " {", start + 1)) {
    const body = css.slice(start, css.indexOf("}", start));
    for (const m of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) found[m[1]] = m[2].trim();
  }
  assert.ok(Object.keys(found).length, selector);
  return found;
}
test("theme: WCAG AA contrast for every theme's text, links, focus and borders", async () => {
  // Focus and control-state colours live with the design tokens.
  const css = (await read("./src/tokens.css")) + "\n" + (await read("./src/styles.css"));
  const dark = tokens(css, ".app");
  const themes = { dark, light: { ...dark, ...tokens(css, ".app.theme-light") }, hc: { ...dark, ...tokens(css, ".app.theme-hc") } };
  const textPairs = [
    ["ink", "bg"], ["soft", "bg"], ["muted", "bg"], ["ink", "panel"], ["soft", "panel"], ["control-ink", "panel"], ["control-ink", "panel-2"],
    ["accent", "bg"], ["accent-ink", "panel-2"], ["link", "bg"], ["on-accent", "accent"], ["ink", "wall"], ["soft", "wall"],
    ["danger-ink", "bg"], ["success", "bg"], ["add-ink", "bg"], ["del-ink", "bg"], ["accent", "panel"], ["soft", "panel-2"],
    ["control-ink", "control-hover-bg"], ["control-ink", "control-active-bg"], ["on-accent", "accent-hover"], ["on-accent", "accent-pressed"], ["on-accent", "danger"], ["on-accent", "danger-pressed"],
  ];
  const uiPairs = [["focus", "bg"], ["focus", "panel"], ["control-border", "bg"], ["accent", "bg"], ["warning", "bg"], ["danger", "bg"], ["info", "bg"]];
  for (const [name, t] of Object.entries(themes)) {
    const min = name === "hc" ? 7 : 4.5;
    for (const [fg, bg] of textPairs) {
      assert.ok(parseColor(t[fg]) && parseColor(t[bg]), `${name}: --${fg}/--${bg} must be solid colours`);
      const ratio = contrast(t[fg], t[bg]);
      assert.ok(ratio >= min, `${name}: --${fg} on --${bg} is ${ratio.toFixed(2)}:1, needs ${min}:1`);
    }
    for (const [fg, bg] of uiPairs) {
      const ratio = contrast(t[fg], t[bg]);
      assert.ok(ratio >= 3, `${name}: --${fg} on --${bg} is ${ratio.toFixed(2)}:1, needs 3:1`);
    }
  }
  // Hover and pressed are visible changes, not just a different hex value.
  for (const [name, t] of Object.entries(themes)) {
    const hover = Math.max(contrast(t["control-hover-bg"], t.panel), contrast(t["control-hover-border"], t["control-border"]));
    assert.ok(hover >= 1.5, `${name}: secondary hover changes fill or border by ${hover.toFixed(2)}:1, needs 1.5:1`);
    assert.ok(contrast(t["control-hover-border"], t.bg) >= 3, `${name}: hover border is a visible UI colour`);
    const pressed = contrast(t.accent, t["accent-pressed"]);
    assert.ok(pressed >= 1.3, `${name}: pressed primary differs from rest by ${pressed.toFixed(2)}:1, needs 1.3:1`);
    assert.notEqual(t["accent-pressed"], t["accent-hover"], `${name}: pressed and hover primary differ`);
  }
  assert.ok(Math.abs(contrast("#000", "#fff") - 21) < 1e-9);
});

test("theme: colours outside the theme blocks come from tokens, not hard-coded values", async () => {
  const css = await read("./src/styles.css");
  const base = css.slice(css.indexOf("/* Icode Workshop dark visual system"), css.indexOf("/* ---------- theme tokens"));
  const hex = base
    .split("\n")
    .filter((l) => !l.startsWith(".ansi-"))
    .join("\n")
    .match(/#[0-9a-f]{3,8}\b/gi);
  // Only the white backgrounds behind embedded third-party pages remain.
  assert.deepEqual([...new Set(hex)], ["#fff"]);
});

test("OG image: offline SVG with escaped, bounded text", () => {
  const svg = ogSvg({ title: '</text><script>alert(1)</script><text>"\'&', subtitle: "\u0000\u0007sub", product: "P<x>" });
  assert.ok(svg.startsWith("<?xml"));
  assert.equal(/<script/i.test(svg), false);
  assert.ok(svg.includes("&lt;/text&gt;&lt;script&gt;"));
  assert.equal(/[\u0000-\u0008]/.test(svg), false);
  assert.equal(/https?:\/\/(?!www\.w3\.org)/.test(svg), false, "no network references");
  assert.equal(xmlText("a".repeat(500)).length, 120);
  assert.equal(xmlText("\ud800x"), " x");
  const long = ogSvg({ title: "word ".repeat(100) });
  assert.ok((long.match(/font-size="72"/g) || []).length <= 3);
});

test("palette module has no API client; mutating commands reuse the button handlers", async () => {
  const palette = await read("./src/palette.jsx");
  assert.equal(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|\/api\//.test(palette), false);
  const main = await read("./src/main.jsx");
  // The palette's course-action entry goes through useActions().start, the
  // same entry point as the Actions panel (the server then asks for the
  // typed confirmation); reset/replace go through the confirming functions.
  assert.match(main, /run: \(\) => \(setPage\(null\), setPanel\("actions"\), actions\.start\(action\)\)/);
  assert.match(main, /"playground\.reset": lessonOnly\(reset\)/);
  assert.match(main, /"playground\.solution": lessonOnly\(\(\) => replaceFrom\(selected, "solution"\)\)/);
  const confirms = main.match(/async function (reset|replaceFrom|migrate)\([^)]*\) \{[\s\S]*?window\.confirm/g) || [];
  assert.equal(confirms.length, 3, "reset, replaceFrom and migrate confirm first");
});

test("code highlighting: every Shiki token colour meets WCAG AA on every code background, in every theme", async () => {
  const shiki = await import("shiki");
  const hl = await shiki.createHighlighter({ themes: ["github-light", "github-dark"], langs: [] });
  const replacements = await codeColorReplacements();
  assert.ok(replacements["github-light"]["#e36209"], "the 3.48:1 orange found in review is replaced");
  const final = (theme, c) => replacements[theme][c.toLowerCase()] || c;
  const failures = [];
  for (const [theme, backgrounds] of Object.entries(CODE_BACKGROUNDS)) {
    const light = theme === "github-light";
    // Dark spans are transparent, so every foreground is drawn on the code background.
    for (const color of themeColors(hl.getTheme(theme), { ownBackground: !light }))
      for (const bg of backgrounds) {
        const ratio = contrast(final(theme, color).slice(0, 7), bg);
        if (ratio < 4.5) failures.push(`${theme} ${color} → ${final(theme, color)} on ${bg}: ${ratio.toFixed(2)}`);
      }
    // Light rules that paint their own token background (diff markup etc.).
    if (light)
      for (const rule of hl.getTheme(theme).settings)
        if (rule.settings?.background && rule.settings?.foreground) {
          const ratio = contrast(final(theme, rule.settings.foreground).slice(0, 7), final(theme, rule.settings.background).slice(0, 7));
          if (ratio < 4.5) failures.push(`${theme} rule ${JSON.stringify(rule.scope)}: ${ratio.toFixed(2)}`);
        }
  }
  assert.deepEqual(failures, []);
  assert.ok(CODE_CONTRAST >= 4.5);
  // Applied in rendered lessons.
  const { html } = await renderSafe("```diff\n+ added\n- removed\n```\n\n```js\n// note\n```\n");
  assert.equal(/--shiki-light:#E36209/i.test(html), false);
  assert.match(html, /--shiki-light:#626a73/i, "github-light comment grey is darkened");
});

test("tourDone is a boolean preference, false until the tour is finished or skipped", () => {
  assert.equal(DEFAULT_UI.tourDone, false);
  assert.deepEqual(validatePreferences({ tourDone: true }, { partial: true }), { tourDone: true });
  for (const bad of ["yes", 1, null]) assert.throws(() => validatePreferences({ tourDone: bad }, { partial: true }), /tourDone/);
  assert.ok(COMMANDS.some((c) => c.id === "tour.start" && c.label === "Start the tour"));
});

test("palette sections: with an empty query, Recent first, then each section capped; typing searches everything", async () => {
  const { groupResults, SECTION_CAP } = await import("./src/ux/palette-groups.js");
  const rows = (kind, n) => Array.from({ length: n }, (_, i) => ({ item: { key: kind + i, kind, label: kind + " " + i }, ranges: [] }));
  const results = [...rows("command", 70), ...rows("lesson", 230)];
  const recent = [results[100], results[3]];
  const empty = groupResults(results, recent, { cap: SECTION_CAP });
  assert.deepEqual(empty.map((g) => [g.id, g.rows.length, g.total]), [["recent", 2, 2], ["command", 50, 69], ["lesson", 50, 229]]);
  assert.equal(empty[0].rows[0].item.key, "lesson30");
  const typed = groupResults(results, []);
  assert.deepEqual(typed.map((g) => g.rows.length), [70, 230]);
});

test("wording: the Saved panel says your code, never playground", async () => {
  const source = await readFile(new URL("./src/workspace.jsx", import.meta.url), "utf8");
  const start = source.indexOf("export function SavedPanel");
  const panel = source.slice(start, source.indexOf("\nexport function", start + 1));
  // Learner-facing text: string literals (not API paths) and JSX text.
  const strings = [...panel.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? m[3]).filter((s) => !s.startsWith("/"));
  const jsxText = [...panel.matchAll(/>([^<>{}]*[A-Za-z][^<>{}]*)</g)].map((m) => m[1]);
  const words = [...strings, ...jsxText].filter((s) => /playground/i.test(s));
  assert.deepEqual(words, []);
  assert.ok(start >= 0 && panel.includes("Save your code"));
});
