// Results in view: a one-line verdict from a test run's output, and a
// scroll helper that brings a result into view inside the pane that holds
// it, without moving focus or the page.

import { unfinished } from "./run-state.js";

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const last = (text, pattern) => [...text.matchAll(pattern)].at(-1) || null;
const count = (text, word) => Number(new RegExp("(\\d+) " + word + "\\b").exec(text)?.[1] || 0);

/**
 * Test counts from a runner's output: `{ total, failed }`, or null when the
 * output names no counts. Reads the summary lines of the Node.js test runner,
 * pytest, Jest, Vitest, cargo test and dotnet test.
 */
export function testCounts(output) {
  const text = String(output ?? "").replace(ANSI, "").replace(/\r/g, "");
  const node = (key) => last(text, new RegExp("^\\s*(?:#|ℹ)\\s*" + key + "\\s+(\\d+)\\s*$", "gm"));
  const nodeTotal = node("tests"),
    nodeFail = node("fail");
  if (nodeTotal && nodeFail) return { total: Number(nodeTotal[1]), failed: Number(nodeFail[1]) };
  const dotnet = last(text, /Failed:\s*(\d+),\s*Passed:\s*(\d+),\s*Skipped:\s*(\d+),\s*Total:\s*(\d+)/g);
  if (dotnet) return { total: Number(dotnet[4]), failed: Number(dotnet[1]) };
  const jest = last(text, /^\s*Tests:\s+(.*\b\d+ total)/gm);
  if (jest) return { total: count(jest[1], "total"), failed: count(jest[1], "failed") };
  const vitest = last(text, /^\s*Tests\s+(.*?)\((\d+)\)\s*$/gm);
  if (vitest) return { total: Number(vitest[2]), failed: count(vitest[1], "failed") };
  const cargo = [...text.matchAll(/test result: \w+\. (\d+) passed; (\d+) failed;/g)];
  if (cargo.length)
    return cargo.reduce((sum, m) => ({ total: sum.total + Number(m[1]) + Number(m[2]), failed: sum.failed + Number(m[2]) }), { total: 0, failed: 0 });
  const pytest = last(text, /^=+ (.*\b(?:passed|failed|errors?)\b.*?) in [\d.]+s.*=+\s*$/gm);
  if (pytest) {
    const failed = count(pytest[1], "failed") + count(pytest[1], "errors?");
    return { total: failed + count(pytest[1], "passed"), failed };
  }
  return null;
}

const tests = (n) => n + (n === 1 ? " test" : " tests");

/**
 * The verdict line for a finished run: "3 of 8 tests failing". A run that did
 * not finish (toolchain missing, cancelled, timed out, error) measured
 * nothing, so it is never failing: "Tests did not finish: ran out of time
 * after 15 seconds" (or "timed out" when the run names no limit).
 */
export function testVerdict({ passed, status, output, diagnostics, timeoutSeconds } = {}) {
  if (status === "no-tests") return "No tests found";
  const why = unfinished({ status, diagnostics, timeoutSeconds });
  if (why) return "Tests did not finish: " + why;
  const counts = testCounts(output);
  if (counts && counts.total > 0) {
    if (counts.failed > 0) return counts.failed + " of " + tests(counts.total) + " failing";
    if (passed) return "All " + tests(counts.total) + " passing";
  }
  return passed ? "Tests passing" : "Tests failing";
}

/** The verdict's tone: "pass", "unfinished" (no tests, or the run did not finish) or "fail". */
export function verdictTone({ passed, status, diagnostics, timeoutSeconds } = {}) {
  if (passed) return "pass";
  return status === "no-tests" || unfinished({ status, diagnostics, timeoutSeconds }) ? "unfinished" : "fail";
}

/** The console's first word for a run: "PASS", "NO TESTS", "DID NOT FINISH · timed out" or "FAIL". */
export function consoleLabel({ passed, status, diagnostics, timeoutSeconds } = {}) {
  if (passed) return "PASS";
  if (status === "no-tests") return "NO TESTS";
  const why = unfinished({ status, diagnostics, timeoutSeconds });
  return why ? "DID NOT FINISH · " + why : "FAIL";
}

/** The pane (`data-scroll-pane`) that scrolls `node`, or null. */
export function scrollPaneOf(node) {
  for (let el = node?.parentElement; el; el = el.parentElement) {
    if (!el.hasAttribute("data-scroll-pane")) continue;
    const overflow = getComputedStyle(el).overflowY;
    if (overflow === "auto" || overflow === "scroll") return el;
  }
  return null;
}

/**
 * Scroll the pane that holds `node` by the least amount that shows all of
 * it, or its top when it is taller than the pane. With `end`, the node's
 * bottom meets the pane's bottom instead, so as much as fits above it shows
 * too. Focus stays where it is. Returns `{ pane, top }` (the pane and its
 * scroll position before) when the pane moved, so a "Back to …" link can
 * return to it; otherwise null.
 */
export function revealInPane(node, { margin = 12, end = false } = {}) {
  if (!node || !node.isConnected) return null;
  const pane = scrollPaneOf(node);
  if (!pane) {
    node.scrollIntoView({ block: "nearest", inline: "nearest" });
    return null;
  }
  const box = pane.getBoundingClientRect();
  const rect = node.getBoundingClientRect();
  // A sticky bar at the top of the pane (the lesson contents, the workbench bar) covers content.
  const bar = pane.querySelector(":scope .lesson-toc, :scope .workbench-bar");
  const covered = bar && getComputedStyle(bar).position === "sticky" ? bar.getBoundingClientRect().height : 0;
  const top = box.top + covered + margin;
  const bottom = box.bottom - margin;
  let delta = 0;
  if (rect.bottom > bottom || end) delta = rect.bottom - bottom;
  if (rect.top - delta < top) delta = rect.top - top;
  if (Math.abs(delta) < 1) return null;
  const before = pane.scrollTop;
  pane.scrollTop = before + delta;
  return pane.scrollTop === before ? null : { pane, top: before };
}

/** Run `fn` after React has committed and the browser has laid out. */
export function afterLayout(fn) {
  requestAnimationFrame(() => requestAnimationFrame(fn));
}

/**
 * Reveal `node` once React has committed, and again while its pane settles
 * (a header that grows with the result moves the pane). `onMoved` receives
 * the first scroll position, for a "Back to …" link.
 */
export function revealWhenSettled(getNode, onMoved, settleMs = 1000, options = {}) {
  afterLayout(() => {
    const node = typeof getNode === "function" ? getNode() : getNode;
    const moved = revealInPane(node, options);
    if (moved) onMoved?.(moved);
    const pane = scrollPaneOf(node);
    if (!pane || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => revealInPane(node, options));
    observer.observe(pane);
    setTimeout(() => observer.disconnect(), settleMs);
  });
}

const unindent = (lines) => {
  const width = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  return lines.map((l) => l.slice(Number.isFinite(width) ? width : 0)).join("\n").trim();
};

/** The YAML-ish block of a TAP failure: `key: value` or `key:` / `key: |-` followed by indented lines. */
function tapFields(block) {
  const fields = {};
  const lines = block.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /^ {2}([A-Za-z_]+):\s?(.*)$/.exec(lines[i]);
    if (!m) continue;
    const body = [];
    while (i + 1 < lines.length && /^ {4,}|^\s*$/.test(lines[i + 1]) && !/^ {2}[A-Za-z_]+:/.test(lines[i + 1])) body.push(lines[++i]);
    const inline = m[2] && !/^[|>]-?$/.test(m[2]) ? m[2].replace(/^'(.*)'$/, "$1") : "";
    fields[m[1]] = inline || unindent(body);
  }
  return fields;
}

/**
 * The failing tests named in a runner's output, in order: `{ name, expected, received, message }` (any of the last
 * three may be empty). Reads the Node.js test runner's TAP output and Vitest's failure blocks; other runners give [].
 */
export function failingTests(output) {
  const text = String(output ?? "").replace(ANSI, "").replace(/\r/g, "");
  const failures = [];
  // Node.js test runner (TAP): "not ok N - name" followed by a "  ---" … "  ..." block.
  for (const m of text.matchAll(/^not ok \d+ - (.+)\n(?: {2}---\n([\s\S]*?)\n {2}\.\.\.)?/gm)) {
    const fields = m[2] ? tapFields(m[2]) : {};
    if (fields.type === "suite") continue;
    failures.push({ name: m[1].trim(), expected: fields.expected ?? "", received: fields.actual ?? "", message: (fields.error ?? "").split("\n")[0] });
  }
  if (failures.length) return failures;
  // Vitest: " FAIL  file > suite > name" then the error, with "Expected:"/"Received:" or "- Expected"/"+ Received" lines.
  const blocks = text.split(/^ (?:FAIL|×)\s+/m).slice(1);
  for (const block of blocks) {
    const [head, ...rest] = block.split("\n");
    if (!head.includes(">")) continue;
    const body = rest.join("\n");
    const message = (/^(?:\w*Error|Error): (.+)$/m.exec(body)?.[1] ?? "").trim();
    const expected = (/^\s*Expected:?\s+(.+)$/m.exec(body)?.[1] ?? "").trim();
    const received = (/^\s*Received:?\s+(.+)$/m.exec(body)?.[1] ?? "").trim();
    const name = head.split(">").slice(1).map((part) => part.trim()).join(" > ").replace(/\s+\d+ms$/, "");
    if (!failures.some((f) => f.name === name)) failures.push({ name, expected, received, message });
  }
  return failures;
}
