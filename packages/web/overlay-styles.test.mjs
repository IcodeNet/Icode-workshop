// Floating layers are opaque: no rule that makes an element sticky, fixed or absolute gives it a see-through
// background (a translucent colour, `transparent`, or a token that is translucent in any theme). The browser
// guard (tests/browser/overlays.spec.mjs) checks the painted result; this check catches the rule itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { declarations } from "./styles-audit.test.mjs";

const src = fileURLToPath(new URL("./src/", import.meta.url));
const FILES = ["styles.css", "components.css"];
const css = (file) => readFileSync(join(src, file), "utf8");

/** Rules allowed to float see-through, with the reason. */
const ALLOW = [
  [".dialog-backdrop", "A modal backdrop dims the page on purpose; the dialog on it is opaque."],
  ["::after", "Decorative pseudo-elements (the code fade, the splitter grip, a busy spinner) hold no text and take no pointer events."],
];

/** Every custom property, with every value it takes in any theme. */
function tokens() {
  const values = new Map();
  for (const file of ["tokens.css", ...FILES])
    for (const [, prop, value] of declarations(css(file))) if (prop.startsWith("--")) values.set(prop, [...(values.get(prop) ?? []), value]);
  return values;
}
/** The colour layer of a background: the last comma-separated layer, outside any parentheses. */
function lastLayer(value) {
  let depth = 0, start = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "(") depth++;
    else if (value[i] === ")") depth--;
    else if (value[i] === "," && depth === 0) start = i + 1;
  }
  return value.slice(start).trim();
}
export function translucent(value, all = tokens(), seen = new Set()) {
  const layer = lastLayer(value);
  if (/\btransparent\b|^none$/.test(layer)) return true;
  const rgba = layer.match(/(?:rgba|hsla)\(([^)]*)\)/);
  if (rgba) {
    const alpha = rgba[1].split(/[,\s/]+/).filter(Boolean)[3];
    if (alpha !== undefined && parseFloat(alpha) < (alpha.endsWith("%") ? 100 : 1)) return true;
  }
  if (/^#[0-9a-f]{8}$|^#[0-9a-f]{4}$/i.test(layer) && !/f{1,2}$/i.test(layer)) return true;
  const ref = layer.match(/^var\((--[\w-]+)\s*(?:,\s*(.+))?\)$/);
  if (ref && !seen.has(ref[1])) {
    seen.add(ref[1]);
    const defs = all.get(ref[1]);
    if (!defs) return ref[2] ? translucent(ref[2], all, seen) : false;
    return defs.some((d) => translucent(d, all, seen));
  }
  return false;
}

export function seeThroughFloats(file, text, all = tokens()) {
  // Declarations by selector (a rule and its repeats in media queries together).
  const rules = new Map();
  for (const [selector, prop, value] of declarations(text)) {
    const rule = rules.get(selector) ?? { selector, decls: {} };
    rule.decls[prop] = value;
    rules.set(selector, rule);
  }
  return [...rules.values()]
    .filter((r) => /^(sticky|fixed|absolute)$/.test(r.decls.position ?? ""))
    .filter((r) => ["background", "background-color"].some((p) => r.decls[p] && translucent(r.decls[p], all)))
    .filter((r) => !ALLOW.some(([s]) => r.selector.includes(s)))
    .map((r) => `${file} ${r.selector} { background: ${r.decls.background ?? r.decls["background-color"]} }`);
}

test("no sticky, fixed or absolute rule has a see-through background", () => {
  const all = tokens();
  assert.deepEqual(FILES.flatMap((f) => seeThroughFloats(f, css(f), all)), []);
});

test("the check finds translucent colours and tokens, and passes opaque ones", () => {
  const all = new Map([["--raised", ["rgba(255, 255, 255, 0.06)", "#ffffff"]], ["--panel", ["#1e293b"]], ["--pinned-bg", ["linear-gradient(var(--raised), var(--raised)), var(--panel)"]]]);
  for (const v of ["var(--raised)", "transparent", "rgba(0, 0, 0, 0.5)", "#00000080", "var(--missing, var(--raised))"]) assert.equal(translucent(v, all), true, v);
  for (const v of ["var(--panel)", "var(--pinned-bg)", "#000", "rgb(0 0 0)", "rgba(0, 0, 0, 1)"]) assert.equal(translucent(v, all), false, v);
  assert.deepEqual(seeThroughFloats("x.css", ".bar { position: sticky; background: var(--raised); }\n.ok { position: sticky; background: var(--panel); }", all), ["x.css .bar { background: var(--raised) }"]);
});
