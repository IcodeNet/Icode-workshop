// Units: test counts and the verdict line read from each runner's output.
import test from "node:test";
import assert from "node:assert/strict";
import { failingTests, testCounts, testVerdict } from "./src/ux/results.js";

test("test counts come from the summary lines of each runner", () => {
  assert.deepEqual(testCounts("ok 1\n# tests 8\n# suites 0\n# pass 5\n# fail 3\n"), { total: 8, failed: 3 });
  assert.deepEqual(testCounts("\x1b[34mℹ tests 4\x1b[39m\n\x1b[34mℹ pass 4\x1b[39m\n\x1b[34mℹ fail 0\x1b[39m\n"), { total: 4, failed: 0 });
  assert.deepEqual(testCounts("==== 2 failed, 6 passed in 0.31s ====\n"), { total: 8, failed: 2 });
  assert.deepEqual(testCounts("==== 1 failed, 2 passed, 1 error in 1.2s ====\n"), { total: 4, failed: 2 });
  assert.deepEqual(testCounts("Tests:       3 failed, 5 passed, 8 total\n"), { total: 8, failed: 3 });
  assert.deepEqual(testCounts("      Tests  1 failed | 7 passed (8)\n"), { total: 8, failed: 1 });
  assert.deepEqual(testCounts("test result: FAILED. 5 passed; 3 failed; 0 ignored\ntest result: ok. 2 passed; 0 failed; 0 ignored\n"), { total: 10, failed: 3 });
  assert.deepEqual(testCounts("Failed!  - Failed:     3, Passed:     5, Skipped:     0, Total:     8, Duration: 1 s"), { total: 8, failed: 3 });
  assert.equal(testCounts("no summary here"), null);
  assert.equal(testCounts(undefined), null);
});

test("the verdict names failing tests out of the total, or the run's status", () => {
  assert.equal(testVerdict({ passed: false, status: "failed", output: "# tests 8\n# pass 5\n# fail 3\n" }), "3 of 8 tests failing");
  assert.equal(testVerdict({ passed: true, status: "passed", output: "# tests 1\n# pass 1\n# fail 0\n" }), "All 1 test passing");
  assert.equal(testVerdict({ passed: false, status: "failed", output: "boom" }), "Tests failing");
  assert.equal(testVerdict({ passed: true, status: "passed", output: "" }), "Tests passing");
  assert.equal(testVerdict({ passed: false, status: "timeout" }), "Tests timed out");
  assert.equal(testVerdict({ passed: false, status: "cancelled" }), "Test run cancelled");
  assert.equal(testVerdict({ passed: false, status: "error" }), "Tests could not run");
  assert.equal(testVerdict({ passed: false, status: "no-tests", output: "No test files found" }), "No tests found");
});

test("failing tests come from Node.js TAP blocks, with expected and received values", () => {
  const tap = [
    "TAP version 13",
    "not ok 1 - returns only approved documents",
    "  ---",
    "  type: 'test'",
    "  error: |-",
    "    Expected values to be strictly deep-equal:",
    "    + actual - expected",
    "  expected:",
    "    0:",
    "      id: 1",
    "  actual:",
    "    0:",
    "      id: 1",
    "    1:",
    "      id: 2",
    "  ...",
    "ok 2 - keeps order",
    "not ok 3 - a suite",
    "  ---",
    "  type: 'suite'",
    "  ...",
    "1..3",
  ].join("\n");
  assert.deepEqual(failingTests(tap), [
    { name: "returns only approved documents", expected: "0:\n  id: 1", received: "0:\n  id: 1\n1:\n  id: 2", message: "Expected values to be strictly deep-equal:" },
  ]);
});

test("failing tests come from Vitest failure blocks, once each, and other output gives none", () => {
  const vitest = [
    " ❯ index.test.ts (3 tests | 1 failed) 5ms",
    "   × planner > picks basic 2ms",
    "⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯",
    "",
    " FAIL  index.test.ts > planner > picks basic",
    "AssertionError: expected 'standard' to deeply equal 'basic'",
    "",
    "Expected: \"basic\"",
    "Received: \"standard\"",
    "",
    " ❯ index.test.ts:12:5",
  ].join("\n");
  assert.deepEqual(failingTests(vitest), [{ name: "planner > picks basic", expected: '"basic"', received: '"standard"', message: "expected 'standard' to deeply equal 'basic'" }]);
  assert.deepEqual(failingTests("\x1b[31m FAIL \x1b[39m index.test.ts > a > b\nError: Not implemented: x\n"), [{ name: "a > b", expected: "", received: "", message: "Not implemented: x" }]);
  assert.deepEqual(failingTests("All good\n# pass 3\n"), []);
  assert.deepEqual(failingTests(undefined), []);
});
