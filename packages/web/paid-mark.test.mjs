// Sidebar rows: a paid step (lab.json `cost`) carries a labelled mark, and module titles wrap to two lines as step
// titles do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PAID_LABEL, isPaid } from "./src/ux/paid.js";

test("a step is paid when its lab.json declares cost, of either kind", () => {
  assert.equal(isPaid({ id: "17", cost: { kind: "paid-optional", note: "n", link: "l" } }), true);
  assert.equal(isPaid({ id: "18", cost: { kind: "paid", note: "n", link: "l" } }), true);
  assert.equal(isPaid({ id: "01" }), false);
  assert.equal(isPaid({ id: "02", cost: undefined }), false);
  assert.equal(isPaid(undefined), false);
});

test("the paid mark has a plain accessible label that names no provider", () => {
  assert.equal(PAID_LABEL, "Uses paid cloud resources");
});

const css = readFileSync(new URL("./src/styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** The declarations of the one-line rule for exactly this selector. */
function rule(selector) {
  const body = css.split("\n").find((line) => line.startsWith(selector + " {"));
  assert.ok(body, "a rule for " + selector);
  return Object.fromEntries(body.slice(body.indexOf("{") + 1, body.lastIndexOf("}")).split(";").map((d) => d.split(":").map((x) => x.trim())).filter(([p]) => p));
}

test("module titles wrap to two lines at most, exactly as step titles do", () => {
  const module = rule(".module-title");
  const step = rule(".step-title");
  for (const prop of ["display", "-webkit-line-clamp", "line-clamp", "overflow", "overflow-wrap", "min-width"]) assert.equal(module[prop], step[prop], prop);
  assert.equal(module["-webkit-line-clamp"], "2");
  assert.equal(module["white-space"], undefined, "no single-line nowrap");
});

test("the paid mark takes its colour from the warning token", () => {
  assert.equal(rule(".step-paid").color, "var(--warning)");
});
