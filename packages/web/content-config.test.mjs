// Content settings, apps and
// cloud-editor links, for native and apps-layout courses.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { contentConfig, appInfo, parseRepository, fillForm, validateApp, validateCloudEditor, imageRef, httpsUrl } from "./content-config.mjs";
import { COST_KINDS, MAX_TEST_TIMEOUT_SECONDS, holdsTests, labConfig, registry, testLab, testTimeoutMs, validateCost, validateTask, validateTestTimeout } from "./runtime.mjs";
import { runWithTrack } from "../core/tracks.mjs";
import { tracksCourse } from "./test-support/tracks-course.mjs";
import { taskLine, unimplemented } from "./src/ux/task.js";
import { courseConfig } from "./course.mjs";
import { nativeCourse, appsCourse, writeTree } from "./test-support/workspace-course.mjs";
import { readdir, rm } from "node:fs/promises";
import { APPS_SETTINGS_KEY as SETTINGS } from "../core/apps-layout.mjs";

test("a course that declares nothing keeps working with defaults", async () => {
  const root = await nativeCourse();
  const c = await contentConfig(root);
  assert.equal(c.title, "Workspace course");
  assert.deepEqual(c.pages, { intro: "exercises/README.md", finished: "exercises/FINISHED.md" });
  assert.deepEqual(c.forms, {});
  assert.deepEqual(c.notifications, []);
  assert.equal(c.repository, undefined);
  assert.deepEqual(c.warnings, []);
  const app = await appInfo(root, "01", "problem", { lab: await labConfig(root, "01") });
  assert.equal(app.type, null);
  assert.equal(app.cloud, null);
});

test("native settings are validated; invalid values are dropped with warnings, never thrown", async () => {
  const root = await nativeCourse({
    course: {
      subtitle: "Sub",
      instructor: { name: "Ada", url: "https://example.com/ada", avatar: "img/ada.png" },
      product: { name: "Prod", url: "javascript:alert(1)", logo: "../../etc/logo.png" },
      repository: { github: "owner/repo", branch: "dev", root: "course" },
      forms: { workshop: "https://f.test/?w={workshopTitle}", exercise: "http://insecure.test/{exerciseTitle}" },
      support: { text: "Ask", url: "https://help.test", email: "help@example.com" },
      community: { title: "Forum", url: "ftp://forum.test" },
      pages: { intro: "../outside.md", finished: "docs/done.mdx" },
      notifications: [
        { id: "ok", title: "Hello", message: "Hi", type: "warning", link: "https://n.test", expiresAt: "2030-01-01" },
        { id: "bad id!", title: "x", message: "y" },
        { id: "badlink", title: "x", message: "y", link: "javascript:alert(1)" },
        { id: "badtype", title: "x", message: "y", type: "pink" },
      ],
      notificationsFeed: "http://feed.test",
    },
  });
  const c = await contentConfig(root);
  assert.equal(c.subtitle, "Sub");
  assert.deepEqual(c.instructor, { name: "Ada", url: "https://example.com/ada", avatar: { path: "img/ada.png" } });
  assert.deepEqual(c.product, { name: "Prod", url: undefined, logo: undefined });
  assert.deepEqual(c.repository, { owner: "owner", repo: "repo", branch: "dev", root: "course", issues: "https://github.com/owner/repo/issues/new" });
  assert.deepEqual(c.forms, { workshop: "https://f.test/?w={workshopTitle}" });
  assert.deepEqual(c.support, { text: "Ask", url: "https://help.test/", email: "help@example.com" });
  assert.equal(c.community, undefined);
  assert.deepEqual(c.pages, { intro: "exercises/README.md", finished: "docs/done.mdx" });
  assert.deepEqual(c.notifications.map((n) => n.id), ["ok"]);
  assert.equal(c.notifications[0].expiresAt, "2030-01-01T00:00:00.000Z");
  assert.equal(c.notificationsFeed, undefined);
  for (const w of ["forms.exercise", "community.url", "pages.intro", "notificationsFeed", "bad id!", "badlink", "badtype"]) assert.ok(c.warnings.some((x) => x.includes(w)), "warning for " + w);
  // Content settings never leak into the course outline.
  const outline = await courseConfig(root);
  for (const key of ["forms", "notifications", "support", "repository", "instructor", "pages"]) assert.equal(outline[key], undefined);
});

test("apps-layout package.json settings: metadata, githubRoot, forms, notifications, appType and per-app config", async () => {
  const root = await appsCourse({
    pkg: {
      [SETTINGS]: {
        title: "Apps Title",
        subtitle: "Apps sub",
        instructor: { name: "Ada", avatar: "/images/ada.png", xHandle: "ada_example" },
        product: { host: "courses.example.org", displayName: "Example Courses", logo: "/logo.svg" },
        githubRoot: "https://github.com/example-org/react-basics/tree/main",
        forms: { workshop: "https://docs.google.com/forms/x?w={workshopTitle}", exercise: "https://docs.google.com/forms/y?e={exerciseTitle}" },
        notifications: [{ id: "n1", title: "Course note", message: "m", type: "info", expiresAt: null }],
        appType: "export",
      },
    },
    files: {
      "exercises/01.basics/01.problem.start/index.js": "export const a = 1\n",
      "exercises/01.basics/01.problem.start/index.test.js": "// browser test\n",
      "exercises/01.basics/01.problem.start/package.json": { name: "p", [SETTINGS]: { initialRoute: "/start", stackBlitzConfig: { view: "preview", hidedevtools: "1" } } },
      "exercises/01.basics/01.solution.start/index.js": "export const a = 2\n",
    },
  });
  const c = await contentConfig(root);
  assert.equal(c.title, "Apps Title");
  assert.equal(c.subtitle, "Apps sub");
  assert.equal(c.instructor.url, "https://x.com/ada_example");
  assert.equal(c.instructor.avatar, undefined, "absolute paths are not course images");
  assert.equal(c.product.url, "https://courses.example.org/");
  assert.deepEqual(c.repository, { owner: "example-org", repo: "react-basics", branch: "main", root: "", issues: "https://github.com/example-org/react-basics/issues/new" });
  assert.deepEqual(c.pages, { intro: "exercises/README.mdx", finished: "exercises/FINISHED.mdx" });
  assert.deepEqual(c.notifications.map((n) => n.id), ["n1"]);
  assert.equal(c.appType, "export");
  const app = await appInfo(root, "01", "problem", { lab: await labConfig(root, "01") });
  assert.equal(app.type, "export");
  assert.equal(app.initialRoute, "/start");
  assert.equal(app.entry, "index.js");
  assert.deepEqual(app.browserTests, ["index.test.js"]);
  assert.match(app.cloud.problem.stackblitz, /^https:\/\/stackblitz\.com\/github\/example-org\/react-basics\/tree\/main\/exercises\/01\.basics\/01\.problem\.start\?title=[^&]+&view=preview&hidedevtools=1$/);
  assert.match(app.cloud.solution.stackblitz, /view=editor&file=index\.js/, "simple apps open the editor on the first index file");
  assert.equal(app.cloud.solution.github, "https://github.com/example-org/react-basics/tree/main/exercises/01.basics/01.solution.start");
});

test("apps-layout stackBlitzConfig: null hides that app's cloud links; testTab.enabled false hides browser tests; dev apps are not simple", async () => {
  const root = await appsCourse({
    pkg: { [SETTINGS]: { githubRepo: "https://github.com/o/r" } },
    files: {
      "exercises/01.basics/01.problem.start/package.json": { name: "p", scripts: { dev: "vite" }, [SETTINGS]: { stackBlitzConfig: null, testTab: { enabled: false } } },
      "exercises/01.basics/01.problem.start/a.test.js": "",
    },
  });
  const app = await appInfo(root, "01", "problem", { lab: await labConfig(root, "01") });
  assert.equal(app.type, null);
  assert.equal(app.cloud.problem, undefined);
  assert.match(app.cloud.solution.stackblitz, /^https:\/\/stackblitz\.com\/github\/o\/r\/tree\/main\//);
  assert.equal(app.testTab, false);
  assert.deepEqual(app.browserTests, []);
});

test("native lab.json#app: explicit browser tests that exist, entry detection, cloud overrides and false", async () => {
  const root = await nativeCourse({
    course: { repository: { github: "o/r", branch: "feature/x-y" } },
    files: {
      "exercises/01/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "First", app: { type: "simple", browserTests: ["a.browser.js", "missing.browser.js"] }, cloudEditor: { file: "index.mjs", startScript: "dev", ignored: "x" } },
      "exercises/01/problem/a.browser.js": "",
      "exercises/02/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Second", cloudEditor: false },
    },
  });
  const lab = await labConfig(root, "01");
  assert.deepEqual(lab.cloudEditor, { file: "index.mjs", startScript: "dev" });
  const app = await appInfo(root, "01", "problem", { lab });
  assert.deepEqual(app.browserTests, ["a.browser.js"]);
  assert.equal(app.entry, "index.mjs");
  assert.match(app.cloud.problem.stackblitz, /\/tree\/feature\/x-y\/exercises\/01\/problem\?.*file=index\.mjs.*startScript=dev/);
  assert.equal((await appInfo(root, "02", "problem", { lab: await labConfig(root, "02") })).cloud, null);
});

test("validators refuse hostile values", () => {
  assert.throws(() => validateApp({ type: "server" }), /app.type/);
  assert.throws(() => validateApp({ type: "simple", entry: "../x.js" }), /entry/);
  assert.throws(() => validateApp({ type: "simple", entry: ".hidden/x.js" }), /entry/);
  assert.throws(() => validateApp({ type: "simple", initialRoute: "//evil.test" }), /initialRoute/);
  assert.throws(() => validateApp({ type: "simple", initialRoute: "javascript:alert(1)" }), /initialRoute/);
  assert.throws(() => validateApp({ type: "simple", browserTests: ["../../x.js"] }), /browserTests/);
  assert.throws(() => validateCloudEditor({ title: "a\nb" }), /title/);
  assert.equal(validateCloudEditor(null), false);
  for (const bad of ["owner", "o/r/x", "../r", { github: "o/r", branch: "a..b" }, { github: "o/r", branch: "-x\u0000" }, { github: "o/r", root: "../x" }, "https://gitlab.com/o/r", "http://github.com/o/r", { github: ".o/r" }])
    assert.equal(parseRepository(bad), undefined, JSON.stringify(bad));
  assert.deepEqual(parseRepository("https://github.com/o/r.git"), { owner: "o", repo: "r", branch: "main", root: "", issues: "https://github.com/o/r/issues/new" });
  assert.deepEqual(parseRepository("https://github.com/o/r/blob/v2/sub/dir"), { owner: "o", repo: "r", branch: "v2", root: "sub/dir", issues: "https://github.com/o/r/issues/new" });
  assert.equal(fillForm("https://f.test/?w={workshopTitle}&e={exerciseTitle}", { workshopTitle: "A & B", exerciseTitle: "x#y" }), "https://f.test/?w=A%20%26%20B&e=x%23y");
  assert.equal(fillForm("{workshopTitle}", { workshopTitle: "javascript:alert(1)" }), undefined);
  assert.equal(imageRef("a/../b.png"), undefined);
  assert.equal(imageRef(".git/x.png"), undefined);
  assert.equal(imageRef("x.html"), undefined);
  assert.equal(httpsUrl("https://u:p@x.test"), undefined);
});

test("lab.json#task: an optional one-line task for the What to do strip", async () => {
  const root = await nativeCourse({
    files: {
      "exercises/01/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "First", task: "  Implement `approvedOnly`, then run the tests.  " },
      "exercises/02/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Second" },
    },
  });
  assert.equal((await labConfig(root, "01")).task, "Implement `approvedOnly`, then run the tests.");
  assert.equal((await labConfig(root, "02")).task, undefined);
  for (const bad of ["", "   ", "two\nlines", "x".repeat(201), 42, ["a"]])
    assert.throws(() => validateTask(bad), /task must be one line/);
});

test("lab.json#testTimeoutSeconds: the default limit stays 15 s for Node.js and Python and 120 s for other runtimes", async () => {
  const root = await nativeCourse({
    files: {
      "exercises/03/lab.json": { schemaVersion: 1, runtime: "python", entry: "main.py", title: "Python" },
      "exercises/04/lab.json": { schemaVersion: 1, runtime: "dotnet", entry: "Program.cs", title: "C#" },
    },
  });
  for (const id of ["01", "03", "04"]) assert.equal((await labConfig(root, id)).testTimeoutSeconds, undefined, id);
  assert.equal(testTimeoutMs(await labConfig(root, "01")), 15000);
  assert.equal(testTimeoutMs(await labConfig(root, "03")), 15000);
  assert.equal(testTimeoutMs(await labConfig(root, "04")), 120000);
});

test("lab.json#testTimeoutSeconds: a step sets its own limit, and a run past it says so in seconds", async () => {
  const slow = "import test from 'node:test';\ntest('slow', async () => { await new Promise((r) => setTimeout(r, 2500)); });\n";
  const root = await nativeCourse({
    files: {
      "exercises/01/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "First", testTimeoutSeconds: 120 },
      "exercises/02/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Second", testTimeoutSeconds: 1 },
      "exercises/02/problem/index.test.mjs": slow,
      "exercises/03/lab.json": { schemaVersion: 1, runtime: "dotnet", entry: "Program.cs", title: "C#", testTimeoutSeconds: 30 },
    },
  });
  const own = await labConfig(root, "01");
  assert.equal(own.testTimeoutSeconds, 120);
  assert.equal(testTimeoutMs(own), 120000, "a Node.js step can have more than 15 s");
  assert.equal(testTimeoutMs(await labConfig(root, "03")), 30000, "another runtime can have less than 120 s");
  // The run uses the step's limit when the caller names none, as Run tests and `workshop test` do.
  const result = await testLab(root, "02", { workspaceRoot: join(root, "exercises", "02", "problem") });
  assert.equal(result.status, "timeout");
  assert.equal(result.passed, false);
  assert.equal(result.timeoutSeconds, 1);
  assert.equal(result.summary.timeoutSeconds, 1);
  assert.match(result.output, /Tests ran out of time after 1 second\.$/);
  assert.doesNotMatch(result.output, /Execution timed out/);
});

test("lab.json#testTimeoutSeconds: a limit or a Cancel that stops the toolchain check is a timeout or a cancellation, not a missing toolchain", async () => {
  // A toolchain check that only ends when its run is stopped, then reports its tool as not ready, as a real one does.
  registry.register({
    id: "fixture-slow-detect",
    apiVersion: 1,
    detect: (context) => new Promise((resolve) => context.signal.addEventListener("abort", () => resolve([{ level: "error", message: "Slow tool is not ready" }]), { once: true })),
    prepare: async () => {},
    run: async () => ({ exitCode: 0 }),
  });
  registry.register({ id: "fixture-missing-tool", apiVersion: 1, detect: async () => [{ level: "error", message: "Missing tool unavailable." }], prepare: async () => {}, run: async () => ({ exitCode: 0 }) });
  const root = await nativeCourse({
    files: {
      "exercises/01/lab.json": { schemaVersion: 1, runtime: "fixture-slow-detect", entry: "main.x", title: "Slow check", testTimeoutSeconds: 1 },
      "exercises/02/lab.json": { schemaVersion: 1, runtime: "fixture-missing-tool", entry: "main.x", title: "Missing tool" },
    },
  });
  const workspaceRoot = (id) => join(root, "exercises", id, "problem");
  const timedOut = await testLab(root, "01", { workspaceRoot: workspaceRoot("01") });
  assert.deepEqual([timedOut.status, timedOut.timeoutSeconds, timedOut.summary.timeoutSeconds], ["timeout", 1, 1]);
  assert.match(timedOut.output, /Tests ran out of time after 1 second\.$/);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 200);
  const cancelled = await testLab(root, "01", { workspaceRoot: workspaceRoot("01"), signal: controller.signal });
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.timeoutSeconds, undefined);
  assert.match(cancelled.output, /Test run cancelled\.$/);
  // A toolchain that is really missing stays "unavailable".
  const missing = await testLab(root, "02", { workspaceRoot: workspaceRoot("02") });
  assert.equal(missing.status, "unavailable");
  assert.match(missing.output, /Missing tool unavailable/);
});

test("a run cancelled while the runner throws ends with \"Test run cancelled.\", not the runner's error", async () => {
  registry.register({
    id: "fixture-throws-on-abort",
    apiVersion: 1,
    detect: async () => [],
    prepare: async () => {},
    run: (_, context) => new Promise((_, reject) => context.signal.addEventListener("abort", () => reject(new Error("runner aborted")), { once: true })),
  });
  const root = await nativeCourse({ files: { "exercises/01/lab.json": { schemaVersion: 1, runtime: "fixture-throws-on-abort", entry: "main.x", title: "Throws" } } });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 200);
  const result = await testLab(root, "01", { workspaceRoot: join(root, "exercises", "01", "problem"), signal: controller.signal });
  assert.equal(result.status, "cancelled");
  assert.match(result.output, /Test run cancelled\.$/);
  assert.doesNotMatch(result.output, /runner aborted/);
});

test("lab.json#testTimeoutSeconds: anything but a whole number of seconds from 1 to 600 is rejected", async () => {
  assert.equal(MAX_TEST_TIMEOUT_SECONDS, 600);
  assert.equal(validateTestTimeout(undefined), undefined);
  assert.equal(validateTestTimeout(1), 1);
  assert.equal(validateTestTimeout(600), 600);
  for (const bad of [0, -5, 1.5, 601, "120", null, true, [120], Number.NaN, Infinity])
    assert.throws(() => validateTestTimeout(bad), /testTimeoutSeconds must be a whole number of seconds from 1 to 600/, String(bad));
  const root = await nativeCourse({ files: { "exercises/01/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "First", testTimeoutSeconds: "120" } } });
  await assert.rejects(labConfig(root, "01"), /testTimeoutSeconds must be a whole number/);
});

test("lab.json#testTimeoutSeconds in a track: a hands-on field, from the track's own lab.json", async () => {
  const root = await tracksCourse({
    files: {
      "exercises/02/lab.json": { schemaVersion: 1, title: "Per-track step", testTimeoutSeconds: 300 },
      "exercises/02/tracks/beta/lab.json": { schemaVersion: 1, title: "Per-track step (Beta)", testTimeoutSeconds: 90 },
    },
  });
  assert.equal((await runWithTrack("alpha", () => labConfig(root, "02"))).testTimeoutSeconds, undefined, "the lesson's limit does not reach a track's hands-on");
  assert.equal((await runWithTrack("beta", () => labConfig(root, "02"))).testTimeoutSeconds, 90);
});

test("lab.json#cost: a paid step's notice, validated and short, with defaults per kind", async () => {
  const note = "Paid Azure step: the live tests use Azure resources that cost money. The offline tests are free.";
  const root = await nativeCourse({
    files: {
      "exercises/01/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "First", cost: { kind: "paid-optional", note: "  " + note + "  ", link: "Azure set-up and shutdown" } },
      "exercises/02/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Second" },
    },
  });
  assert.deepEqual((await labConfig(root, "01")).cost, { kind: "paid-optional", note, link: "Azure set-up and shutdown" });
  assert.equal((await labConfig(root, "02")).cost, undefined);
  assert.deepEqual(validateCost({ kind: "paid" }), { kind: "paid", note: COST_KINDS.paid, link: "Set-up and shutdown are in the Actions tab" });
  assert.equal(validateCost({ kind: "paid-optional" }).note, "Paid step: the live tests use cloud resources that cost money. The offline tests are free.");
  for (const [bad, why] of [
    [null, /must be an object/],
    ["paid", /must be an object/],
    [["paid"], /must be an object/],
    [{}, /kind must be one of: paid-optional, paid/],
    [{ kind: "free" }, /kind must be one of/],
    [{ kind: "toString" }, /kind must be one of/],
    [{ kind: "paid", note: "" }, /note must be one line/],
    [{ kind: "paid", note: "two\nlines" }, /note must be one line/],
    [{ kind: "paid", note: "x".repeat(201) }, /note must be one line/],
    [{ kind: "paid", link: "x".repeat(61) }, /link must be one line/],
    [{ kind: "paid", html: "<b>x</b>" }, /unknown key 'html'/],
  ])
    assert.throws(() => validateCost(bad), why, JSON.stringify(bad));
});

test("lab.json#cost in a track: the lesson's cost applies to track hands-on, and a track lab.json can set its own", async () => {
  const root = await tracksCourse({
    files: {
      "exercises/02/lab.json": { schemaVersion: 1, title: "Per-track step", cost: { kind: "paid-optional" } },
      "exercises/02/tracks/beta/lab.json": { schemaVersion: 1, title: "Per-track step (Beta)", cost: { kind: "paid", note: "Beta deploys a paid resource." } },
    },
  });
  assert.equal((await runWithTrack("alpha", () => labConfig(root, "02"))).cost.kind, "paid-optional");
  assert.deepEqual(await runWithTrack("beta", () => labConfig(root, "02")).then((c) => [c.cost.kind, c.cost.note]), ["paid", "Beta deploys a paid resource."]);
});

test("a recap step and a starter without test files have no tests; a run on them ends as no-tests, never as failing", async () => {
  const root = await nativeCourse({
    files: {
      "exercises/01/lab.json": { schemaVersion: 1, runtime: "node", entry: "notes.md", title: "Recap", isRecap: true },
      "exercises/01/problem/notes.md": "# Notes\n",
      "exercises/01/problem/index.test.mjs": "throw new Error('a recap runs nothing');\n",
      "exercises/02/problem/index.test.mjs": "import test from 'node:test';\ntest('runs', () => {});\n",
      "exercises/03/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Reading only" },
      "exercises/03/problem/index.mjs": "export const value = 1;\n",
      "exercises/03/problem/node_modules/dep/index.test.mjs": "\n",
      "exercises/04/lab.json": { schemaVersion: 1, runtime: "python", entry: "main.py", title: "Python" },
      "exercises/04/problem/main.py": "value = 1\n",
      "exercises/04/problem/tests/test_main.py": "def test_value():\n    pass\n",
      "exercises/05/lab.json": { schemaVersion: 1, runtime: "dotnet", entry: "Program.cs", title: "C#" },
      "exercises/05/problem/Program.cs": "class P {}\n",
    },
  });
  const recap = await labConfig(root, "01");
  assert.deepEqual([recap.isRecap, recap.hasTests], [true, false]);
  assert.deepEqual([(await labConfig(root, "02")).isRecap, (await labConfig(root, "02")).hasTests], [false, true]);
  assert.equal((await labConfig(root, "03")).hasTests, false, "test files under node_modules do not count");
  assert.equal((await labConfig(root, "04")).hasTests, true, "python test files are found in subfolders");
  assert.equal((await labConfig(root, "05")).hasTests, true, "runtimes the engine does not scan count as tested");
  assert.equal(await holdsTests(join(root, "missing"), "node"), false);
  // No toolchain check, no runner: the run ends at once with its own status.
  for (const id of ["01", "03"]) {
    const result = await testLab(root, id, { workspaceRoot: join(root, "exercises", id, "problem") });
    assert.equal(result.status, "no-tests", id);
    assert.equal(result.summary.status, "no-tests", id);
  }
});

test("the test file search skips node_modules and .git and notices files added or removed later", async () => {
  const root = await nativeCourse({
    files: {
      "exercises/03/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Reading only" },
      "exercises/03/problem/index.mjs": "export const value = 1;\n",
      "exercises/03/problem/node_modules/dep/index.test.mjs": "\n",
      "exercises/03/problem/.git/hooks/test.js": "\n",
      "exercises/03/problem/src/deep/util.mjs": "\n",
    },
  });
  const dir = join(root, "exercises", "03", "problem");
  assert.equal(await holdsTests(dir, "node"), false);
  assert.equal(await holdsTests(dir, "node"), false, "the cached answer");
  await writeTree(root, { "exercises/03/problem/src/deep/util.test.mjs": "\n" });
  assert.equal(await holdsTests(dir, "node"), true, "a test file added in a subfolder");
  await rm(join(dir, "src", "deep", "util.test.mjs"));
  // On Windows a removed file can stay listed for a moment ("delete pending" while another program,
  // such as a virus scanner, still has it open). Wait until the folder no longer lists it.
  for (let i = 0; i < 50 && (await readdir(join(dir, "src", "deep"))).includes("util.test.mjs"); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(await holdsTests(dir, "node"), false, "the test file removed again");
  const later = join(root, "exercises", "09", "problem");
  assert.equal(await holdsTests(later, "node"), false);
  await writeTree(root, { "exercises/09/problem/index.test.mjs": "\n" });
  assert.equal(await holdsTests(later, "node"), true, "a folder that appears later");
});

test("a recap step has no tests in every track", async () => {
  const root = await tracksCourse({ files: { "exercises/01/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Recap", isRecap: true } } });
  for (const track of ["alpha", "beta"]) assert.equal((await runWithTrack(track, () => labConfig(root, "01"))).hasTests, false, track);
  assert.equal((await runWithTrack("alpha", () => labConfig(root, "02"))).hasTests, true);
});

test("the task line of a step without tests asks the learner to read and go on, unless lab.json sets a task", () => {
  assert.equal(taskLine({ entry: "notes.md", hasTests: false, isRecap: true }).text, "Read the recap, then go on.");
  assert.equal(taskLine({ entry: "index.mjs", hasTests: false }).text, "Read the lesson, then go on.");
  assert.equal(taskLine({ entry: "notes.md", hasTests: false, isRecap: true, task: "Read the recap and answer the questions." }).text, "Read the recap and answer the questions.");
  assert.equal(taskLine({ entry: "index.mjs", hasTests: true }).text, "Make the tests pass in index.mjs.");
});

test("the task line names the starter's unimplemented functions, or falls back to the entry file", () => {
  const problem = 'export function a() { throw new Error("Not implemented: parseVersion"); }\nthrow new Error("Not implemented: atLeast");\nthrow new Error("Not implemented: parseVersion");\nthrow new Error("Not implemented: summary");';
  assert.deepEqual(unimplemented(problem), ["parseVersion", "atLeast", "summary"]);
  assert.equal(taskLine({ entry: "index.ts", problem }).text, "Implement parseVersion, atLeast and summary in index.ts, then run the tests.");
  assert.equal(taskLine({ entry: "index.ts", problem: 'throw new Error("Not implemented: one")' }).text, "Implement one in index.ts, then run the tests.");
  assert.equal(taskLine({ entry: "main.py", problem: "def f():\n    return None\n" }).text, "Make the tests pass in main.py.");
  assert.equal(taskLine({ entry: "index.ts", problem, task: "Write the readiness check." }).text, "Write the readiness check.");
});
