// The one Your code test state behind the step header chip and the "What to
// do" strip.
import test from "node:test";
import assert from "node:assert/strict";
import { chipText, codeTestState, nextAction, stripStatus } from "./src/ux/run-state.js";

const label = (v) => ({ playground: "Your code", problem: "Starter", solution: "Solution" })[v];
const both = (stored, run, edited = false) => {
  const state = codeTestState({ stored, run });
  return [chipText(state), stripStatus({ state, run, edited, label })];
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
  assert.equal(both("passing", { variant: "solution", passed: false, status: "timeout" })[1], "✓ Tests pass · Solution: tests timed out");
});

test("a running Your code run shows as running in both; another view's run keeps the chip", () => {
  assert.deepEqual(both("failing", { running: true, variant: "playground" }), ["Your code: running", "Running tests…"]);
  assert.deepEqual(both("failing", { running: true, variant: "solution" }), ["Your code: failing", "Running Solution tests…"]);
});

test("a Your code run that does not finish says how it ended beside the saved result", () => {
  assert.equal(both("failing", { variant: "playground", passed: false, status: "timeout" })[1], "✗ Tests fail · last run: tests timed out");
  assert.equal(both("passing", { variant: "playground", passed: false, status: "cancelled" })[1], "✓ Tests pass · last run: run cancelled");
  assert.equal(both(undefined, { variant: "playground", passed: false, status: "no-tests" })[1], "No run yet · last run: no tests found");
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
  assert.equal(next("failing", { variant: "solution", passed: true, status: "passed" }), "run", "Your code is in view, the solution ran");
  assert.equal(next("failing", { variant: "solution", passed: true, status: "passed" }, { view: "solution" }), "next");
});
