// One test state per step, shown by both the step header chip and the
// "What to do" strip, so the two always agree. The chip says what it
// measures ("Your code: failing"); the strip, which sits above Your code,
// keeps the short words ("✗ Tests fail").
//
// The state measures Your code: the step's saved result of its last Your code
// run ("passing" or "failing", kept in this browser across reloads), or
// "running" while a Your code run is in progress, or "not-run". A run of the
// starter or the solution never changes it; the strip names such a run beside
// the Your code state.

/** The Your code test state: "running", "passing", "failing" or "not-run". */
export function codeTestState({ stored, run } = {}) {
  if (run?.running && run.variant === "playground") return "running";
  return stored === "passing" || stored === "failing" ? stored : "not-run";
}

const CHIP = { "not-run": "not run", running: "running", passing: "passing", failing: "failing" };
/** The step header chip: "Your code: failing". */
export function chipText(state) {
  return "Your code: " + (CHIP[state] ?? CHIP["not-run"]);
}

const STATE_LINE = {
  "not-run": "No run yet",
  running: "Running tests…",
  passing: "✓ Tests pass",
  failing: "✗ Tests fail",
};
/** How a finished run ended, in a few words, or "" for an ordinary pass or fail. */
function ending(status) {
  if (status === "no-tests") return "no tests found";
  if (status === "cancelled") return "run cancelled";
  if (status === "timeout") return "tests timed out";
  if (status === "error") return "tests could not run";
  return "";
}

/**
 * The strip's status line. `state` is codeTestState; `run` is this page's
 * latest run ({ running, variant, passed, status }) or null; `edited` says
 * whether Your code changed since its last run; `label(variant)` names a
 * code view ("Solution").
 */
export function stripStatus({ state, run, edited, label }) {
  if (run?.running) return run.variant === "playground" ? STATE_LINE.running : "Running " + label(run.variant) + " tests…";
  const parts = [STATE_LINE[state] ?? STATE_LINE["not-run"]];
  if (run && run.variant === "playground" && ending(run.status)) parts.push("last run: " + ending(run.status));
  if (run && run.variant !== "playground")
    parts.push(label(run.variant) + ": " + (ending(run.status) || (run.passed ? "tests pass" : "tests fail")));
  if (edited && state !== "not-run") parts.push("edited since the last run");
  return parts.join(" · ");
}

/**
 * The strip's next action: "run", "failures" (open what failed), "next" (go
 * on) or null. `view` is the code view Run tests would run; `hasNext` says
 * whether a next step exists.
 */
export function nextAction({ state, run, edited, view, hasNext }) {
  if (run?.running || (edited && view === "playground")) return "run";
  // A run of the view in front of the learner, from this page: its output is in Test results.
  if (run && run.variant === view) return run.passed ? (hasNext ? "next" : "run") : "failures";
  if (view === "playground" && state === "passing") return hasNext ? "next" : "run";
  return "run";
}
