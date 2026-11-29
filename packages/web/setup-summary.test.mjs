// workshop setup and doctor end with one plain line; the JSON report is behind --json.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { reportSummary } from "./setup.mjs";

test("a passing report reads as one ready line", () => {
  assert.equal(reportSummary({ ok: true, steps: 12, checks: [{ name: "Node.js", ok: true }] }), "Ready: 12 steps, every check passed. Run npm start.");
  assert.equal(reportSummary({ ok: true, steps: 1, checks: [] }), "Ready: 1 step, every check passed. Run npm start.");
});

test("a failing report names each failing check on one line", () => {
  const line = reportSummary({ ok: false, steps: 3, checks: [{ name: "Node.js", ok: true }, { name: "npm", ok: false, message: "npm not found" }, { name: "course dependencies", ok: false }] });
  assert.equal(line, "Not ready: npm: npm not found; course dependencies. Run with --json for the full report.");
  assert.equal(reportSummary(undefined), "Not ready: the checks could not run. Run with --json for the full report.");
});

test("workshop doctor prints the summary line, and the JSON report with --json", () => {
  const bin = fileURLToPath(new URL("../cli/bin.mjs", import.meta.url));
  const content = fileURLToPath(new URL("../../examples", import.meta.url));
  const plain = spawnSync(process.execPath, [bin, "doctor", "--content", content], { encoding: "utf8" });
  const last = plain.stdout.trim().split("\n").at(-1);
  assert.match(last, /^(Ready: \d+ steps?, every check passed\. Run npm start\.|Not ready: .+\. Run with --json for the full report\.)$/);
  assert.throws(() => JSON.parse(plain.stdout), "the plain output is not JSON");
  const json = spawnSync(process.execPath, [bin, "doctor", "--json", "--content", content], { encoding: "utf8" });
  const report = JSON.parse(json.stdout);
  assert.equal(typeof report.ok, "boolean");
  assert.ok(Array.isArray(report.checks));
  assert.equal(plain.status, json.status);
});
