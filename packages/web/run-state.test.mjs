// The one Your code test state behind the step header chip and the "What to
// do" strip.
import test from "node:test";
import assert from "node:assert/strict";
import { chipText, codeTestState, nextAction, stripStatus } from "./src/ux/run-state.js";

const label = (v) => ({ playground: "Your code", problem: "Starter", solution: "Solution" })[v];
const both = (stored, run, edited = false) => {
  const state = codeTestState({ stored, run });
  return [chipText(state, run), stripStatus({ state, run, edited, label })];
};

test("after a reload the chip and the strip both show the saved Your code result", () => {
  assert.deepEqual(both("failing", null), ["Your code: failing", "✗ Tests fail"]);
  assert.deepEqual(both("passing", null), ["Your code: passing", "✓ Tests pass"]);
  assert.deepEqual(both(undefined, null), ["Your code: not run", "No run yet"]);
  assert.deepEqual(both("unknown", null), ["Your code: not run", "No run yet"]);
});

test("a solution or starter run is named beside the Your code state and never changes it", () => {
  assert.deepEqual(both("failing", { variant: "solution", passed: true, status: "passed" }), ["Your code: failing", "✗ Tests fail · Solution: tests pass"]);
  assert.deepEqual(both(undefined, { variant: "problem", passed: false, status: "failed" }), ["Your code: not run", "No run yet · Starter: tests fail"]);
});

test("a running Your code run shows as running in both; another view's run keeps the chip", () => {
  assert.deepEqual(both("failing", { running: true, variant: "playground" }), ["Your code: running", "Running tests…"]);
  assert.deepEqual(both("failing", { running: true, variant: "solution" }), ["Your code: failing", "Running Solution tests…"]);
});

test("a Your code run that does not finish says so in both, beside the saved result", () => {
  const dotnet = { variant: "playground", passed: false, status: "unavailable", diagnostics: [{ level: "error", message: ".NET SDK unavailable. Install/configure its toolchain before running this lab." }] };
  assert.deepEqual(both(undefined, dotnet), ["Your code: not run · last run did not finish", "No run yet · Tests did not finish: .NET SDK not found"]);
  assert.deepEqual(both("passing", dotnet), ["Your code: passing · last run did not finish", "✓ Tests pass · Tests did not finish: .NET SDK not found"]);
  assert.equal(both(undefined, { variant: "playground", status: "unavailable", diagnostics: [] })[1], "No run yet · Tests did not finish: toolchain not installed");
  assert.equal(both(undefined, { variant: "playground", status: "unavailable", diagnostics: [{ level: "error", message: "Rust is not ready" }] })[1], "No run yet · Tests did not finish: Rust is not ready");
  assert.deepEqual(both("failing", { variant: "playground", passed: false, status: "timeout" }), ["Your code: failing · last run did not finish", "✗ Tests fail · Tests did not finish: timed out"]);
  assert.equal(both("failing", { variant: "playground", passed: false, status: "timeout", timeoutSeconds: 15 })[1], "✗ Tests fail · Tests did not finish: ran out of time after 15 seconds");
  assert.equal(both("failing", { variant: "playground", passed: false, status: "timeout", timeoutSeconds: 1 })[1], "✗ Tests fail · Tests did not finish: ran out of time after 1 second");
  assert.deepEqual(both("passing", { variant: "playground", passed: false, status: "cancelled" }), ["Your code: passing · last run did not finish", "✓ Tests pass · Tests did not finish: cancelled"]);
  assert.equal(both("passing", { variant: "playground", passed: false, status: "error" })[1], "✓ Tests pass · Tests did not finish: could not run");
  assert.equal(both(undefined, { variant: "playground", passed: false, status: "no-tests" })[1], "No run yet · Tests did not finish: no tests found");
  // A Solution run that does not finish leaves the chip alone.
  assert.deepEqual(both("failing", { variant: "solution", passed: false, status: "timeout" }), ["Your code: failing", "✗ Tests fail · Solution: tests did not finish: timed out"]);
});

test("edits since the last run are named, also after a reload", () => {
  assert.equal(both("passing", null, true)[1], "✓ Tests pass · edited since the last run");
  assert.equal(both(undefined, null, true)[1], "No run yet");
});

test("the next action follows the same state", () => {
  const next = (stored, run, extra = {}) => nextAction({ state: codeTestState({ stored, run }), run, edited: false, view: "playground", hasNext: true, ...extra });
  assert.equal(next(undefined, null), "run");
  assert.equal(next("passing", null), "next", "a saved pass offers the next step after a reload");
  assert.equal(next("passing", null, { hasNext: false }), "run");
  assert.equal(next("failing", null), "run", "a saved fail has no output on this page to open");
  assert.equal(next("failing", { variant: "playground", passed: false, status: "failed" }), "failures");
  assert.equal(next("passing", { variant: "playground", passed: true, status: "passed" }, { edited: true }), "run");
  assert.equal(next("failing", { running: true, variant: "playground" }), "run");
  for (const status of ["unavailable", "timeout", "cancelled", "error", "no-tests"])
    assert.equal(next("failing", { variant: "playground", passed: false, status }), "run", status + " has no failing checks to open");
  assert.equal(next("failing", { variant: "solution", passed: true, status: "passed" }), "run", "Your code is in view, the solution ran");
  assert.equal(next("failing", { variant: "solution", passed: true, status: "passed" }, { view: "solution" }), "next");
});
