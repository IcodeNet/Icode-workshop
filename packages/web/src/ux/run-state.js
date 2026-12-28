// One test state per step, shown by both the step header chip and the
// "What to do" strip, so the two always agree. The chip says what it
// measures ("Your code: failing"); the strip, which sits above Your code,
// keeps the short words ("✗ Tests fail").
//
// The state measures Your code: the saved result of the step's last Your code
// run that finished ("passing" or "failing", kept in this browser across
// reloads, per track), or "running" while a Your code run is in progress, or
// "not-run". A run that does not finish (no tests found, toolchain missing,
// cancelled, timed out, error) measured nothing: it leaves the saved result as
// it was and both the chip and the strip say it did not finish. A run of the
// starter or the solution never changes the state; the strip names such a run
// beside it.

/** The Your code test state: "running", "passing", "failing" or "not-run". */
export function codeTestState({ stored, run } = {}) {
  if (run?.running && run.variant === "playground") return "running";
  return stored === "passing" || stored === "failing" ? stored : "not-run";
}

/** The missing toolchain a run names, from its error diagnostics: ".NET SDK not found". */
function missingToolchain(diagnostics) {
  const message = (diagnostics || []).find((item) => item?.level === "error")?.message;
  if (typeof message !== "string" || !message.trim()) return "toolchain not installed";
  const named = /^(.+?) unavailable\b/.exec(message);
  return named ? named[1] + " not found" : message.trim().split("\n")[0].replace(/\.$/, "");
}
/**
 * Why a finished run did not finish its tests, in a few words, or "" for a
 * pass or a fail (and while a run is in progress).
 */
export function unfinished(run) {
  if (!run || run.running) return "";
  switch (run.status) {
    case "unavailable":
      return missingToolchain(run.diagnostics);
    case "no-tests":
      return "no tests found";
    case "cancelled":
      return "cancelled";
    case "timeout":
      // The engine names the step's time limit: "ran out of time after 120 seconds".
      return Number(run.timeoutSeconds) > 0
        ? "ran out of time after " + run.timeoutSeconds + (Number(run.timeoutSeconds) === 1 ? " second" : " seconds")
        : "timed out";
    case "error":
      return "could not run";
    default:
      return "";
  }
}

const CHIP = { "not-run": "not run", running: "running", passing: "passing", failing: "failing" };
/**
 * The step header chip: "Your code: failing". `run` is this page's latest run:
 * a Your code run that did not finish adds " · last run did not finish".
 */
export function chipText(state, run = null) {
  const text = "Your code: " + (CHIP[state] ?? CHIP["not-run"]);
  return run?.variant === "playground" && unfinished(run) ? text + " · last run did not finish" : text;
}

const STATE_LINE = {
  "not-run": "No run yet",
  running: "Running tests…",
  passing: "✓ Tests pass",
  failing: "✗ Tests fail",
};

/**
 * The strip's status line. `state` is codeTestState; `run` is this page's
 * latest run ({ running, variant, passed, status, diagnostics }) or null;
 * `edited` says whether Your code changed since its last run; `label(variant)`
 * names a code view ("Solution").
 */
export function stripStatus({ state, run, edited, label }) {
  if (run?.running) return run.variant === "playground" ? STATE_LINE.running : "Running " + label(run.variant) + " tests…";
  const parts = [STATE_LINE[state] ?? STATE_LINE["not-run"]];
  const why = unfinished(run);
  if (run && run.variant === "playground" && why) parts.push("Tests did not finish: " + why);
  if (run && run.variant !== "playground")
    parts.push(label(run.variant) + ": " + (why ? "tests did not finish: " + why : run.passed ? "tests pass" : "tests fail"));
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
  // A run that did not finish has no failing checks to open: running again is the next action.
  if (run && run.variant === view) return unfinished(run) ? "run" : run.passed ? (hasNext ? "next" : "run") : "failures";
  if (view === "playground" && state === "passing") return hasNext ? "next" : "run";
  return "run";
}
