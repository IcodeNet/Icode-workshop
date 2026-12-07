// Course tracks in a real browser (docs/course-tracks.md): choosing on first
// open, switching without losing work, deep links, steps that are not in a
// track, the per-track doctor, diffs, hooks and tests inside a track, check
// questions shared across tracks, scoped operations and hostile cases.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { editorText, expectEditor, fillEditor, moreAction } from "../browser/editor.mjs";
import { API_ORIGIN, UI_ORIGIN } from "../ports.mjs";

test.describe.configure({ mode: "serial" });
const API = `${API_ORIGIN}/api`;
function guard(page) {
  const problems = [];
  page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && problems.push("console: " + m.text()));
  return problems;
}
const api = (request, path, { track, method = "GET", data } = {}) =>
  request.fetch(API + path, { method, headers: track ? { "x-icode-track": track } : {}, data }).then(async (r) => ({ status: r.status(), body: await r.json() }));
// The top bar names the tab's track; Preferences changes it.
const TITLES = { node: "Node.js", python: "Python" };
const trackButton = (page) => page.locator('[data-ui="track"]');
async function chooseInPreferences(page, title) {
  await trackButton(page).click();
  await expect(page.getByRole("heading", { name: "Preferences" })).toBeVisible();
  await page.getByRole("group", { name: "Course track" }).getByRole("radio", { name: new RegExp("^" + title) }).click();
}
const steps = (page) => page.getByRole("navigation", { name: "Steps" });
const status = (page) => page.getByRole("region", { name: "Output messages" }).first();
/** Opens every collapsed module in the sidebar, so each step row shows. */
async function openModules(page) {
  await page.locator(".sidebar").getByRole("button", { name: "Expand all modules" }).click();
  await expect(steps(page).locator('.module-toggle[aria-expanded="false"]')).toHaveCount(0);
}
async function openStep(page, name) {
  await openModules(page);
  await steps(page).getByRole("button", { name }).click();
  await expect(status(page)).toContainText("workspace is ready");
}
async function switchTo(page, title, id) {
  await chooseInPreferences(page, title);
  await expect(page).toHaveURL(new RegExp("[?&]track=" + id + "(&|$)"));
  await expect(trackButton(page)).toContainText(title);
}
async function axe(page, selector) {
  const results = await new AxeBuilder({ page }).include(selector).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}
const palette = (page) => page.getByRole("dialog", { name: "Command palette" });
async function openPalette(page) {
  await page.getByRole("button", { name: "Commands" }).click();
  await expect(palette(page)).toBeVisible();
  return palette(page);
}

test("first open: the learner chooses a track before anything is created", async ({ page, request }) => {
  const problems = guard(page);
  expect((await api(request, "/tracks")).body.selected).toBeNull();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Choose your track" })).toBeFocused();
  const cards = page.locator(".track-card");
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText("Node.js");
  await expect(cards.nth(0)).toContainText("3 steps");
  await expect(cards.nth(1)).toContainText("Python 3 with pytest.");
  // The workbench is not there yet, and nothing was selected or created.
  await expect(page.locator(".sidebar")).toHaveCount(0);
  await axe(page, ".track-chooser");
  expect((await api(request, "/tracks")).body.selected).toBeNull();
  expect((await api(request, "/exercises")).body.code).toBe("TRACK_REQUIRED");
  // Keyboard only: Tab to the first card, Enter chooses it.
  await page.keyboard.press("Tab");
  await expect(cards.nth(0)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?track=node$/);
  await expect(trackButton(page)).toContainText(TITLES.node);
  await expect(page.locator(".sidebar")).toContainText("0 of 3 steps complete");
  expect((await api(request, "/tracks")).body.selected).toBe("node");
  // The next visit goes straight to the selected track.
  await page.goto("/");
  await expect(trackButton(page)).toContainText(TITLES.node);
  await expect(page).toHaveURL(/\?track=node$/);
  await axe(page, ".topbar");
  expect(problems).toEqual([]);
});

test("steps that are not in the track are listed, never opened, and skipped", async ({ page, request }) => {
  const problems = guard(page);
  await page.goto("/?track=node");
  await openModules(page);
  const missing = steps(page).locator('.not-in-track-step[data-step="04"]');
  await expect(missing).toContainText("Typed documents");
  await expect(missing).toContainText("Not in this track · in Python");
  await expect(steps(page).getByRole("button", { name: /Typed documents/ })).toHaveCount(0);
  await expect(steps(page).getByRole("button", { name: /Streaming results/ })).toBeVisible();
  // The palette lists the track's lessons only.
  const dialog = await openPalette(page);
  await dialog.getByRole("combobox").fill("#");
  await expect(dialog.getByRole("option")).toHaveCount(3);
  await expect(dialog).not.toContainText("Typed documents");
  await page.keyboard.press("Escape");
  await axe(page, ".sidebar");
  // In Python it is the other way round, and navigation jumps over 03.
  await page.goto("/?track=python");
  await openModules(page);
  await expect(steps(page).locator('.not-in-track-step[data-step="03"]')).toContainText("Not in this track · in Node.js");
  await expect(page.locator(".sidebar")).toContainText("0 of 3 steps complete");
  for (const id of ["01", "02"]) expect((await api(request, "/progress", { track: "python", method: "PUT", data: { id, complete: true } })).status).toBe(200);
  await page.reload();
  await expect(page.locator(".sidebar")).toContainText("2 of 3 steps complete");
  await page.getByRole("button", { name: "Next incomplete step" }).click();
  await expect(page.locator(".heading h1")).toHaveText("Typed documents");
  await expect(page).toHaveURL(/track=python&step=04/);
  for (const id of ["01", "02"]) await api(request, "/progress", { track: "python", method: "PUT", data: { id, complete: false } });
  expect(problems).toEqual([]);
});

test("switching tracks keeps each track's playground, saved playgrounds and progress", async ({ page, request }) => {
  const problems = guard(page);
  await page.goto("/?track=node");
  await openStep(page, /Newest first/);
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  await expectEditor(page).toMatch(/sort a copy/);
  await fillEditor(page, "export const newestFirst = (documents) => [...documents]; // NODE-WORK\n");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("tab", { name: "Saved", exact: true }).click();
  await page.getByLabel("Saved version label").fill("node attempt");
  await page.getByRole("button", { name: "Save your code", exact: true }).click();
  await expect(page.getByRole("table", { name: "Saved versions of your code" })).toContainText("node attempt");
  await page.getByRole("button", { name: "Mark complete", exact: true }).click();
  await expect(page.locator(".sidebar")).toContainText("1 of 3 steps complete");

  // Switch from the top bar: the same step opens in the other track, with that track's project.
  await switchTo(page, "Python", "python");
  await expect(page).toHaveURL(/track=python&step=02/);
  await expect(page.locator(".heading h1")).toHaveText("Newest first");
  await expect(page.locator(".lesson-panel")).toContainText("Sort the approved documents");
  await expect(page.locator(".lesson-panel")).toContainText("Track notes");
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  await expectEditor(page).toMatch(/def newest_first/);
  await expect(page.locator(".sidebar")).toContainText("0 of 3 steps complete");
  await page.getByRole("tab", { name: "Saved", exact: true }).click();
  await expect(page.getByLabel("Saved version label")).toBeVisible();
  await expect(page.getByText("node attempt")).toHaveCount(0);
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  await fillEditor(page, "def newest_first(documents):\n    return list(documents)  # PYTHON-WORK\n");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(async () => (await api(request, "/file?id=02&name=main.py", { track: "python" })).body.code).toContain("PYTHON-WORK");

  // Switch back from the command palette: everything is as it was left.
  const dialog = await openPalette(page);
  await dialog.getByRole("combobox").fill("switch to track node");
  await expect(dialog.getByRole("option").first()).toContainText("Switch to track: Node.js");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/track=node&step=02/);
  await expect(trackButton(page)).toContainText(TITLES.node);
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  await expectEditor(page).toMatch(/NODE-WORK/);
  await expect(page.locator(".sidebar")).toContainText("1 of 3 steps complete");
  await expect(steps(page).getByRole("button", { name: /Newest first.*Complete/ })).toBeVisible();
  await page.getByRole("tab", { name: "Saved", exact: true }).click();
  await expect(page.getByRole("table", { name: "Saved versions of your code" })).toContainText("node attempt");
  // And the Python work is still there.
  expect((await api(request, "/file?id=02&name=main.py", { track: "python" })).body.code).toContain("PYTHON-WORK");
  expect((await api(request, "/progress?all=1", { track: "node" })).body.tracks).toEqual({ node: { completed: ["02"], total: 3 }, python: { completed: [], total: 3 } });
  // The current track is marked in the palette and cannot be "switched to".
  const again = await openPalette(page);
  await again.getByRole("combobox").fill("switch to track node");
  await expect(again.getByRole("option").first()).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");

  // Unsaved editor text is confirmed before a switch; declining stays put.
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  await fillEditor(page, "// unsaved\n");
  let asked = "";
  page.once("dialog", (d) => {
    asked = d.message();
    d.dismiss();
  });
  await chooseInPreferences(page, "Python");
  await expect.poll(() => asked).toContain("Switch track and discard them?");
  await expect(page).toHaveURL(/track=node/);
  expect((await api(request, "/tracks")).body.selected).toBe("node");
  expect(problems).toEqual([]);
});

test("deep links carry the track; unknown and hostile track values fall back to the chooser", async ({ page, request }) => {
  const problems = guard(page);
  await page.goto("/?track=python&step=04");
  await expect(page.locator(".heading h1")).toHaveText("Typed documents");
  await expect(trackButton(page)).toContainText(TITLES.python);
  await expect(page.locator(".lesson-panel")).toContainText("This step belongs to the Python track");
  expect((await api(request, "/tracks")).body.selected).toBe("python");

  // A step the track does not have: a page that says so and offers the way on.
  await page.goto("/?track=node&step=04");
  const region = page.getByRole("region", { name: "Step 2.2 is not in the Node.js track" });
  await expect(region).toContainText("Typed documents");
  await axe(page, ".not-in-track");
  await region.getByRole("button", { name: "Python" }).click();
  await expect(page).toHaveURL(/track=python&step=04/);
  await expect(page.locator(".heading h1")).toHaveText("Typed documents");
  await page.goto("/?track=python&step=03");
  await page.getByRole("button", { name: "Continue with step 2.2 Typed documents →" }).click();
  await expect(page.locator(".heading h1")).toHaveText("Typed documents");

  // A diff link opens in its track, and the link the UI writes keeps the track.
  await page.goto("/?track=node&diff=02.problem..02.solution&view=unified");
  await expect(page.getByRole("tab", { name: "Compare", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Diff of index.mjs" }).locator(".diff-code.add")).toContainText("toSorted");
  await expect(page).toHaveURL(/\?track=node&diff=02\.problem\.\.02\.solution/);
  await page.goto("/?track=python&diff=02.problem..02.solution&view=unified");
  await expect(page.getByRole("region", { name: "Diff of main.py" }).locator(".diff-code.add")).toContainText("sorted(documents");

  // Unknown, malformed and hostile values: the chooser, a notice, nothing selected by them.
  const sent = [];
  page.on("request", (r) => sent.push(r.headers()["x-icode-track"] ?? "", r.url()));
  expect((await api(request, "/tracks")).body.selected).toBe("python");
  for (const value of ["nope", "..%2F..%2Fetc", "NODE", "node%00", "%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E", ""]) {
    await page.goto("/?track=" + value + "&step=01");
    await expect(page.getByRole("heading", { name: "Choose your track" })).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("The link names a track this course does not have");
    await expect(page.locator(".sidebar")).toHaveCount(0);
  }
  expect(sent.filter((value) => /etc|nope|NODE|img/.test(value) && !value.startsWith(`${UI_ORIGIN}/?track=`))).toEqual([]);
  expect((await api(request, "/tracks")).body.selected).toBe("python");
  // Choosing from there keeps the step of the link.
  await page.locator('.track-card[data-track="node"]').click();
  await expect(page).toHaveURL(/track=node&step=01/);
  await expect(page.locator(".heading h1")).toHaveText("Approved documents only");
  expect(problems).toEqual([]);
});

test("the doctor checks the current track's toolchain only", async ({ page }) => {
  const problems = guard(page);
  await page.goto("/?track=node");
  const doctor = page.locator(".track-doctor");
  await doctor.locator("summary").click();
  const checks = page.getByRole("list", { name: "Checks for the Node.js track" });
  await expect(checks).toContainText("Runtime: node");
  await expect(checks).not.toContainText("python");
  await expect(checks).toContainText("Track checks (doctor:node) — Not run yet.");
  await doctor.getByRole("button", { name: "Run track checks" }).click();
  await expect(checks).toContainText("Track checks (doctor:node) passed — Passed.");
  await expect(checks.locator("pre")).toContainText(/Node\.js \d+\./);
  await expect(doctor.locator("summary")).toContainText("Track checks: Node.js ✓ ready");
  await axe(page, ".track-doctor");
  await page.goto("/?track=python");
  await page.locator(".track-doctor summary").click();
  const python = page.getByRole("list", { name: "Checks for the Python track" });
  await expect(python).toContainText("Runtime: python");
  await expect(python).toContainText("Track checks (doctor:python)");
  await page.locator(".track-doctor").getByRole("button", { name: "Run track checks" }).click();
  await expect(python.locator("pre")).toContainText(/pytest/i);
  expect(problems).toEqual([]);
});

test("hooks, diffs, touched files and tests work inside the track", async ({ page }) => {
  const problems = guard(page);
  // Python: the hook reports its track; the starter fails under pytest; the solution passes.
  await page.goto("/?track=python");
  await openStep(page, /Typed documents/);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  await (await moreAction(page, "Reset your code to the starter")).click();
  await expect(status(page)).toContainText("Reset completed");
  await expect(status(page)).toContainText("hook reset step 04 in track python");
  await expect(page.getByRole("list", { name: "Files for this step" })).toContainText("main.py");
  await page.getByRole("button", { name: "Run tests", exact: true }).click();
  await expect(status(page)).toContainText("FAIL · playground");
  await expect(status(page)).toContainText("test_approved_property");
  await page.getByRole("tab", { name: "Compare", exact: true }).click();
  await expect(page.getByRole("region", { name: "Diff of main.py" })).toContainText("self.status == 'approved'");
  page.once("dialog", (d) => d.accept());
  await openPalette(page).then((d) => d.getByRole("combobox").fill(">replace your code"));
  await page.keyboard.press("Enter");
  await expect(status(page)).toContainText("Your code is replaced");
  await expect(status(page)).toContainText("hook replace step 04 in track python");
  await page.getByRole("button", { name: "Run tests", exact: true }).click();
  await expect(status(page)).toContainText("PASS · playground");

  // Node.js: the same step ID 02 is a different project with its own tests.
  await page.goto("/?track=node&step=02");
  await expect(page.locator(".heading h1")).toHaveText("Newest first");
  await page.getByRole("tab", { name: "Solution", exact: true }).click();
  await page.getByRole("button", { name: "Run tests", exact: true }).click();
  await expect(status(page)).toContainText("PASS · solution");
  await expect(status(page)).toContainText("orders by date, newest first");
  expect(problems).toEqual([]);
});

test("the Your code result is kept per track; results saved earlier show in the default track only and stay as saved", async ({ page }) => {
  const problems = guard(page);
  const chip = page.locator(".step-heading .step-tests");
  const strip = page.getByRole("region", { name: "What to do" }).locator(".task-status");
  // A result saved before results were kept per track.
  const legacy = JSON.stringify({ "02": { visited: true, questions: 0, tests: "failing" } });
  await page.goto("/?track=node&step=02");
  await expect(page.locator(".heading h1")).toHaveText("Newest first");
  await page.evaluate((value) => {
    localStorage.setItem("icode:step-state", value);
    for (const key of Object.keys(localStorage)) if (key.startsWith("icode:step-tests:")) localStorage.removeItem(key);
  }, legacy);
  await page.reload();
  await expect(page.locator(".heading h1")).toHaveText("Newest first");
  // Node.js is the default track: it shows the earlier result.
  await expect(chip).toHaveText("Your code: failing");
  await expect(strip).toHaveText("✗ Tests fail");
  // Python has never run this step.
  await page.goto("/?track=python&step=02");
  await expect(trackButton(page)).toContainText("Python");
  await expect(chip).toHaveText("Your code: not run");
  await expect(strip).toHaveText("No run yet");
  // A Python run is saved for Python only; the earlier entry is not rewritten.
  await page.getByRole("button", { name: "Run tests", exact: true }).click();
  await expect(chip).toHaveText(/^Your code: (failing|passing)$/, { timeout: 30000 });
  const python = (await chip.textContent()).replace("Your code: ", "");
  const stored = await page.evaluate(() => ({ steps: localStorage.getItem("icode:step-state"), python: localStorage.getItem("icode:step-tests:python") }));
  expect(JSON.parse(stored.python)).toEqual({ "02": python });
  expect(JSON.parse(stored.steps)["02"].tests, "the earlier result is kept as saved").toBe("failing");
  // Back in Node.js the earlier result is still there.
  await page.goto("/?track=node&step=02");
  await expect(trackButton(page)).toContainText("Node.js");
  await expect(chip).toHaveText("Your code: failing");
  expect(problems).toEqual([]);
});

test("check questions are shared: answered in one track, answered in every track", async ({ page, request }) => {
  const problems = guard(page);
  await page.goto("/?track=node&step=01");
  const question = page.locator(".lesson-panel .check-question").filter({ hasText: "Why does the filter run before ranking?" });
  await expect(question).toBeVisible();
  await expect(page.locator(".lesson-panel")).not.toContainText("Trust is a property of the candidate set");
  await question.getByRole("radio", { name: /An unapproved document must never reach/ }).check();
  await question.getByRole("button", { name: "Check" }).click();
  await expect(question).toContainText("Correct.");
  await expect(question).toContainText("Trust is a property of the candidate set");
  await expect(page.locator(".cq-summary")).toContainText("Check questions: 1/1 checked");
  // The same lesson and the same answer in the other track; step completion stays per track.
  await page.getByRole("button", { name: "Mark complete", exact: true }).click();
  await switchTo(page, "Python", "python");
  await expect(page.locator(".heading h1")).toHaveText("Approved documents only");
  await expect(page.locator(".cq-summary")).toContainText("Check questions: 1/1 checked");
  await expect(page.locator(".lesson-panel .check-question").first()).toContainText("Last check: correct.");
  await expect(page.getByRole("button", { name: "Mark complete", exact: true })).toBeVisible();
  const node = (await api(request, "/progress", { track: "node" })).body;
  const python = (await api(request, "/progress", { track: "python" })).body;
  expect(node.questions["01"]["why-filter-first"].status).toBe("correct");
  expect(python.questions).toEqual(node.questions);
  expect([node.completed.includes("01"), python.completed.includes("01")]).toEqual([true, false]);
  expect(problems).toEqual([]);
});

test("actions and the cost banner: scoped to a track, visible where they matter", async ({ page }) => {
  const problems = guard(page);
  await page.goto("/?track=node&step=01");
  await page.getByRole("tab", { name: "Actions", exact: true }).click();
  await expect(page.getByRole("button", { name: "Describe this track", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Deploy Python demo", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Describe this track", exact: true }).click();
  await expect(page.locator(".output-panel, .panel, body").first()).toContainText("Running in track: node");
  await page.goto("/?track=python&step=01");
  await page.getByRole("tab", { name: "Actions", exact: true }).click();
  await page.getByRole("button", { name: "Deploy Python demo", exact: true }).click();
  const banner = page.getByRole("region", { name: "Course status" });
  await expect(banner).toContainText("The Python demo is running and costs money.");
  // The banner does not disappear with a switch: it names its track instead.
  await switchTo(page, "Node.js", "node");
  await expect(page.getByRole("region", { name: "Course status" })).toContainText("Python track: The Python demo is running and costs money.");
  expect(problems).toEqual([]);
});

test("hostile: a tokenless switch is refused, and a switch elsewhere does not move a running test", async ({ page, context, request }) => {
  const problems = guard(page);
  await page.goto("/?track=node&step=03");
  await expect(page.locator(".heading h1")).toHaveText("Streaming results");
  // A script without the session token (plain XHR, as injected content would use).
  const refused = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", "/api/track");
        xhr.setRequestHeader("content-type", "application/json");
        xhr.onloadend = () => resolve([xhr.status, xhr.responseText]);
        xhr.send(JSON.stringify({ track: "python" }));
      }),
  );
  expect(refused[0]).toBe(403);
  expect(refused[1]).toContain("Missing or invalid workshop session");
  expect((await api(request, "/tracks")).body.selected).toBe("node");

  // Start the slow test of step 03, then switch track in another tab.
  await page.getByRole("button", { name: "Run tests", exact: true }).click();
  await expect(page.getByRole("log", { name: "Workshop activity" })).toContainText("Running playground tests");
  await expect(trackButton(page)).toBeDisabled();
  const other = await context.newPage();
  await other.goto("/?track=python");
  await expect(trackButton(other)).toContainText(TITLES.python);
  await expect(other.locator(".sidebar")).toContainText("Typed documents");
  expect((await api(request, "/tracks")).body.selected).toBe("python");
  // The first tab's run finishes in the Node.js track, and the tab stays there.
  await expect(status(page)).toContainText(/(PASS|FAIL) · playground/, { timeout: 30000 });
  await expect(status(page)).toContainText("yields approved documents lazily");
  await expect(trackButton(page)).toContainText(TITLES.node);
  await page.getByRole("button", { name: "Mark complete", exact: true }).click();
  await expect.poll(async () => (await api(request, "/progress", { track: "node" })).body.completed).toContain("03");
  expect((await api(request, "/progress", { track: "python" })).body.completed).not.toContain("03");
  await other.close();
  expect(problems).toEqual([]);
});

test("the track is explained: a tooltip on the top bar, a tour stop, and the setting in Preferences", async ({ page }) => {
  const problems = guard(page);
  await page.goto("/?track=node");
  await openStep(page, /Newest first/);
  // The top bar names the track; its tooltip says what the track decides.
  await trackButton(page).hover();
  const tip = page.getByRole("tooltip").filter({ hasText: "Track: Node.js (JavaScript)" });
  await expect(tip).toBeVisible();
  await expect(tip).toContainText("Lessons and check questions are the same in every track");
  await expect(tip).toContainText("Change it in Preferences");
  // The tour has a stop for the track, right after the lesson.
  const dialog = await openPalette(page);
  await dialog.getByRole("combobox").fill("Start the tour");
  await page.keyboard.press("Enter");
  const tour = page.getByRole("dialog", { name: "Read the lesson here" });
  await expect(tour).toContainText("1 of 8");
  await page.keyboard.press("Enter");
  const stop = page.getByRole("dialog", { name: "Your track" });
  await expect(stop).toContainText("2 of 8");
  await expect(stop).toContainText("Run tests use this track's language and tools");
  // The stop highlights the top-bar track button and sits beside it, inside the window.
  await expect(stop).toHaveAttribute("data-placed", "true");
  const target = page.locator(".tour-target");
  await expect(target).toHaveCount(1);
  await expect(target).toHaveAttribute("data-ui", "track");
  await expect
    .poll(async () => {
      const [t, d, view] = [await target.boundingBox(), await stop.boundingBox(), page.viewportSize()];
      if (!(d.x >= 0 && d.y >= 0 && d.x + d.width <= view.width && d.y + d.height <= view.height)) return "outside the window";
      if (!(d.x >= t.x + t.width || d.x + d.width <= t.x || d.y >= t.y + t.height || d.y + d.height <= t.y)) return "covers its target";
      return "beside";
    })
    .toBe("beside");
  await page.keyboard.press("Escape");
  // Preferences: one choice per track, the current one checked, the storage named.
  await trackButton(page).click();
  const setting = page.getByRole("group", { name: "Course track" });
  await expect(setting.getByRole("radio", { name: /^Node\.js/ })).toBeChecked();
  await expect(setting.getByRole("radio", { name: /^Python/ })).not.toBeChecked();
  await expect(setting).toContainText(".workshop/track.json");
  await axe(page, ".prefs");
  expect(problems).toEqual([]);
});

