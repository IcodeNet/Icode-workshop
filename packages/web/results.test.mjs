// Units: test counts and the verdict line read from each runner's output.
import test from "node:test";
import assert from "node:assert/strict";
import { testCounts, testVerdict } from "./src/ux/results.js";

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
});
