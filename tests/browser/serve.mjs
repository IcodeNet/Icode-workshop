import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { API_ORIGIN, UI_ORIGIN, FIXTURE_ORIGIN, FIXTURE_PORT, API_PORT, UI_PORT, SANDBOX_PORT } from "../ports.mjs";
// This run's own ports: the lesson 03 preview must not take one of them.
const RESERVED = [API_PORT, UI_PORT, SANDBOX_PORT, FIXTURE_PORT].map(Number);
async function freePort() {
  for (;;) {
    const server = createNetServer();
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address();
    await new Promise((r) => server.close(r));
    if (![4317, 4318, 4403, 4404, 5173, ...RESERVED].includes(port)) return port;
  }
}
import { spawnSync } from "node:child_process";
import { mkdtemp, cp, rm, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const root = await mkdtemp(join(tmpdir(), "icode-browser-"));
await cp("examples/exercises", join(root, "exercises"), { recursive: true });
await cp("examples/course.json", join(root, "course.json"));
const manifestPath = join(root, "exercises", "03", "lab.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
// A free port for the lesson 03 preview (not the fixed 4403 of examples/):
// specs read it from the API, so a slow-to-release port never collides.
manifest.preview = { ...manifest.preview, port: await freePort() };
manifest.media = {
  src: `${FIXTURE_ORIGIN}/lesson.webm`,
  captions: `${FIXTURE_ORIGIN}/lesson.vtt`,
  transcript: "A preview is a running local application.",
};
manifest.tools = [
  {
    id: "fixture",
    title: "Fixture tool",
    url: FIXTURE_ORIGIN,
    mode: "embed",
  },
  {
    id: "external",
    title: "External fixture",
    url: FIXTURE_ORIGIN,
    mode: "external",
  },
];
await writeFile(manifestPath, JSON.stringify(manifest));
// Lesson 01 declares its own set-playground hook (lab.json overrides course hooks).
const lab01 = join(root, "exercises", "01", "lab.json");
await writeFile(lab01, JSON.stringify({ ...JSON.parse(await readFile(lab01, "utf8")), hooks: { postSetPlayground: "playground:post" } }));
// Operations fixture: actions, an indicator, a sidecar, an editor
// stand-in and an installed, locked dependency for the setup check.
const course = JSON.parse(await readFile(join(root, "course.json"), "utf8"));
course.actions = [
  { id: "deploy", label: "Deploy demo", script: "deploy", group: "Cloud", destructive: true, description: "Creates billable demo resources" },
  { id: "teardown", label: "Tear down demo", script: "teardown", group: "Cloud" },
  { id: "long-job", label: "Long job", script: "long-job", group: "Cloud", cancelGraceSeconds: 5 },
];
course.indicators = [{ path: ".icode-deployed", message: "Demo resources are running and incur cost.", level: "danger" }];
course.sidecars = { "mock-api": { script: "mock-api" } };
// Playground and update hooks.
course.hooks = { postUpdate: "postupdate", timeoutSeconds: 60 };
// Content settings and a hostile step (06): a lesson full of XSS
// attempts and an app that tries to reach the engine API and the UI.
course.instructor = { name: "Ada Example", url: "https://example.com/ada" };
course.forms = { workshop: "https://example.com/feedback?w={workshopTitle}", exercise: "https://example.com/exercise?e={exerciseTitle}" };
course.support = { text: "Ask in the **course channel**.", email: "help@example.com" };
course.community = { title: "Course forum", url: "https://example.com/forum" };
course.notifications = [
  { id: "welcome", title: "Welcome notice", message: "A new **lesson** is available.", type: "info", link: "https://example.com/news" },
  { id: "old", title: "Expired notice", message: "Gone", expiresAt: "2020-01-01" },
];
course.modules.push({ id: "hostile", title: "03 · Hostile content", steps: ["06"] });
await writeFile(join(root, "exercises", "README.md"), (await readFile(join(root, "exercises", "README.md"), "utf8")) + "\nIntro pages have no step: <DiffLink>See the first diff</DiffLink> and <NextDiffLink /> stay inactive instead of failing.\n");
await mkdir(join(root, "exercises", "06", "problem"), { recursive: true });
await mkdir(join(root, "exercises", "06", "solution"), { recursive: true });
await writeFile(join(root, "exercises", "06", "lab.json"), JSON.stringify({ schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Hostile content", app: { type: "simple" } }));
await writeFile(
  join(root, "exercises", "06", "README.md"),
  `# Hostile lesson

Safe paragraph before the attacks.

<script>window.__xss = 1; alert(1)</script>

<img src="x.png" onerror="window.__xss = 2">

[javascript link](javascript:window.__xss=3)

<a href="jav&#x09;ascript:window.__xss=4">tab link</a>

<svg onload="window.__xss=5"><circle r="5"></circle></svg>

<iframe src="javascript:parent.__xss=6"></iframe>

<details open ontoggle="window.__xss=7"><summary>toggle</summary>content</details>

<p onclick="window.__xss=8" style="background:url(javascript:alert(1))">styled paragraph</p>

<math><mi xlink:href="javascript:alert(1)">m</mi></math>

<a href="data:text/html,<script>alert(1)</script>">data link</a>

<form action="${API_ORIGIN}/api/progress"><button>submit</button></form>

<InlineFile file="../../../etc/passwd" />

${"```"}mermaid
graph TD
  A["<img src=x onerror=alert(1)>"] --> B
  click A call alert(1)
  click B "javascript:alert(1)"
${"```"}

${"```"}question
id: hostile
prompt: |
  Hostile prompt <script>window.__xss = 20</script><img src=x onerror="window.__xss = 21"> [prompt link](javascript:window.__xss=22)
options:
  - "<img src=x onerror=window.__xss=23>first option"
  - "[second option](javascript:window.__xss=24)"
answer: 0
explanation: |
  <script>window.__xss = 25</script><a href="javascript:window.__xss=26">explanation link</a> HOSTILE-EXPLANATION
${"```"}

${"```"}question
prompt: &a [x, x, x, x, x, x, x, x]
answer: [*a, *a, *a, *a, *a, *a, *a, *a]
explanation: YAML bomb
${"```"}

Safe paragraph after the attacks.
`,
);
const hostileApp = `<!doctype html><html><head><title>Hostile app</title></head><body><h1>Hostile app</h1><pre id="out">running</pre>
<script>
(async () => {
  const results = {};
  const targets = { api: ["${API_ORIGIN}/api/exercises"], ui: ["${UI_ORIGIN}/api/exercises"], mutate: ["${API_ORIGIN}/api/progress", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "01", complete: true }) }], uiMutate: ["${UI_ORIGIN}/api/progress", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "01", complete: true }) }] };
  for (const [key, args] of Object.entries(targets)) {
    try { const r = await fetch(...args); results[key] = "status " + r.status; } catch { results[key] = "blocked"; }
  }
  try { results.parent = String(window.parent.document.title); } catch { results.parent = "blocked"; }
  try { window.top.location.href = "${UI_ORIGIN}/?hijacked"; results.top = "navigated"; } catch { results.top = "blocked"; }
  document.getElementById("out").textContent = JSON.stringify(results);
})();
</script></body></html>`;
// Course-like HTML inside the engine checkout (where Vite's
// default fs.allow would serve it on the UI origin) and an app (07) that tries
// to reach it by navigating its frame, a popup or a top-level tab.
const evilPaths = [join(process.cwd(), "bl1-evil.html"), join(process.cwd(), "packages", "web", "bl1-evil.html"), join(process.cwd(), "examples", "bl1-evil.html")];
// The content spec plants course-like HTML at these paths during its test.
const toFs = (path) => `${UI_ORIGIN}/@fs` + (path.startsWith("/") ? "" : "/") + path.replaceAll("\\", "/");
const escapeApp = `<!doctype html><html><head><title>Escape</title></head><body><pre id="out">idle</pre><script>
const targets = ${JSON.stringify([`${UI_ORIGIN}/bl1-evil.html`, ...evilPaths.map(toFs), `${UI_ORIGIN}/`])};
const go = new URLSearchParams(location.search).get("go");
const index = Number(new URLSearchParams(location.search).get("i") || 0);
if (go === "frame") location.href = targets[index];
if (go === "spoof") location.href = "${FIXTURE_ORIGIN}/spoof";
if (go === "sw") navigator.serviceWorker.register("./sw.js").then(() => navigator.serviceWorker.ready).then(() => { document.getElementById("out").textContent = "registered"; }, (e) => { document.getElementById("out").textContent = "sw refused: " + e.name; });
if (go === "popup") { let w = null; try { w = window.open(targets[index]); } catch {} document.getElementById("out").textContent = w ? "opened" : "popup blocked"; }
</script></body></html>`;
await mkdir(join(root, "exercises", "07", "problem"), { recursive: true });
await mkdir(join(root, "exercises", "07", "solution"), { recursive: true });
await writeFile(join(root, "exercises", "07", "lab.json"), JSON.stringify({ schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Escape attempt", app: { type: "simple" } }));
await writeFile(join(root, "exercises", "07", "README.md"), "# Escape attempt\n");
for (const variant of ["problem", "solution"]) {
  await writeFile(join(root, "exercises", "07", variant, "index.html"), escapeApp);
  await writeFile(join(root, "exercises", "07", variant, "index.mjs"), "export const value = 1;\n");
  // A service worker that would take over every later load of this app.
  await writeFile(join(root, "exercises", "07", variant, "sw.js"), "self.addEventListener('install', () => self.skipWaiting());\nself.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));\nself.addEventListener('fetch', (e) => e.respondWith(new Response('<h1>SW owned</h1>', { headers: { 'content-type': 'text/html' } })));\n");
}
course.modules.at(-1).steps.push("07");
// Crafted course, module, exercise, step and file names (08) that
// the command palette must show as text.
await mkdir(join(root, "exercises", "08", "problem"), { recursive: true });
await mkdir(join(root, "exercises", "08", "solution"), { recursive: true });
await writeFile(join(root, "exercises", "08", "lab.json"), JSON.stringify({ schemaVersion: 1, runtime: "node", entry: "index.mjs", title: '<img src=x onerror="window.__xss=10">Crafted step' }));
await writeFile(join(root, "exercises", "08", "README.md"), "# Crafted names\n");
for (const variant of ["problem", "solution"]) {
  await writeFile(join(root, "exercises", "08", variant, "index.mjs"), "export const value = 1;\n");
  await writeFile(join(root, "exercises", "08", variant, "<img src=x onerror=window.__xss=13>.mjs"), "export const crafted = 1;\n");
}
course.modules.push({ id: "crafted", title: "<script>window.__xss=11</script>Crafted module", exercises: [{ id: "crafted-ex", title: '<svg onload="window.__xss=12">Crafted exercise', steps: ["08"] }] });
// Code blocks in every language Shiki bundles, ~25 per
// lesson (steps 09–18) so each lesson renders well inside the 5 s limit. The
// axe checks open each of them in every theme.
const shiki = await import(pathToFileURL(join(process.cwd(), "packages", "web", "node_modules", "shiki", "dist", "index.mjs")).href);
const languages = shiki.bundledLanguagesInfo.map((l) => l.id);
const sample = [
  "// comment: TODO fix #1",
  'import { x } from "module";',
  "const answer = 42, ok = true, re = /a+b/g;",
  "function greet(name) { return `hi ${name}`; } # also a comment",
  '<tag attr="value">text &amp; more</tag>',
  "+ added line",
  "- removed line",
  "SELECT * FROM t WHERE id = 1; -- sql comment",
  "key: value  # yaml",
  "@decorator class Thing(Base): pass",
].join("\n");
const codeSteps = [];
for (let i = 0; i * 25 < languages.length; i++) {
  const id = String(9 + i).padStart(2, "0");
  const chunk = languages.slice(i * 25, i * 25 + 25);
  codeSteps.push(id);
  await mkdir(join(root, "exercises", id, "problem"), { recursive: true });
  await mkdir(join(root, "exercises", id, "solution"), { recursive: true });
  await writeFile(join(root, "exercises", id, "lab.json"), JSON.stringify({ schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Code samples " + (i + 1) }));
  await writeFile(join(root, "exercises", id, "README.md"), "# Code samples " + (i + 1) + "\n\n" + chunk.map((lang) => "## " + lang + "\n\n```" + lang + " {2}\n" + sample + "\n```\n").join("\n"));
  for (const variant of ["problem", "solution"]) await writeFile(join(root, "exercises", id, variant, "index.mjs"), "export const value = 1;\n");
}
course.modules.push({ id: "code-samples", title: "Code samples (every highlighted language)", steps: codeSteps });
// Workbench highlighting (step 09): one file per language, a test that the
// starter fails, and a file too large to highlight.
const workbenchSamples = {
  "sample.ts": "export function greet(name: string): string {\n  return `Hello ${name}`; // greet\n}\n",
  "sample.js": "const items = [1, 2, 3];\nconsole.log(items.map((n) => n * 2));\n",
  "sample.json": '{ "name": "demo", "count": 2, "ok": true }\n',
  "sample.py": "def total(xs):\n    # sum the list\n    return sum(xs)\n",
  "Sample.cs": "public class Sample\n{\n    public int Count => 2; // two\n}\n",
  "notes.md": "# Notes\n\nSome *emphasis* and `code`.\n",
  "config.yaml": "name: demo\ncount: 2 # two\n",
};
for (const variant of ["problem", "solution"]) {
  for (const [name, code] of Object.entries(workbenchSamples))
    await writeFile(join(root, "exercises", "09", variant, name), variant === "solution" ? code.replace("2", "3") : code);
  await writeFile(join(root, "exercises", "09", variant, "index.test.mjs"), "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { value } from './index.mjs'\ntest('value is 2', () => assert.equal(value, 2))\n");
}
await writeFile(join(root, "exercises", "09", "solution", "index.mjs"), "export const value = 2;\n");
await writeFile(join(root, "exercises", "09", "problem", "large.ts"), "export const n = 1;\n".repeat(4000));
// Markup inside code must render as text in every highlighted view.
for (const variant of ["problem", "solution"])
  await writeFile(join(root, "exercises", "09", variant, "markup.ts"), `export const html = "<script>window.__xssCode = 1</script></code><img src=x onerror=window.__xssCode=2>"; // ${variant}\n`);
// Learner layout (step 40): a lesson far taller than a laptop screen, links to
// another origin, in-course links, section anchors and a long file, for
// tests/browser/layout.spec.mjs.
const paragraph = "Retrieval keeps answers grounded in approved content. Each layer of the system narrows what the model may see, and every narrowing step is one the team can test, measure and clear.";
await mkdir(join(root, "exercises", "40", "problem"), { recursive: true });
await mkdir(join(root, "exercises", "40", "solution"), { recursive: true });
await writeFile(join(root, "exercises", "40", "lab.json"), JSON.stringify({ schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Pane layout", description: "A long lesson beside a long file: read the instructions, edit the code and read the output without losing sight of any of them, or of a warning the team can clear." }));
await writeFile(
  join(root, "exercises", "40", "README.md"),
  [
    "# Pane layout",
    "Read the [Azure AI Search documentation](https://learn.microsoft.com/azure/search/) beside this lesson, jump to the [check questions](#h-check-questions), or open the [first lesson](../01/README.md).",
    "## Concept",
    ...Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 1}. ${paragraph}`),
    "```text\nModule 1–2   search foundations and index design, analyzers, tokenizers, scoring profiles and the inverted index in depth\nModule 3     provision and load a real index\n```",
    "## Read [the training path](https://learn.microsoft.com/training/) and `run the tests`",
    ...Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 15}. ${paragraph}`),
    "## Check questions",
    "Answer from memory, then compare with the lesson.",
    ...Array.from({ length: 4 }, (_, i) => `Question ${i + 1}. ${paragraph}`),
    "### Further reading",
    "A [local dashboard](http://localhost:3999/status) runs beside the workshop.",
    ...Array.from({ length: 6 }, (_, i) => `Paragraph ${i + 29}. ${paragraph}`),
  ].join("\n\n") + "\n",
);
for (const variant of ["problem", "solution"]) {
  await writeFile(join(root, "exercises", "40", variant, "index.mjs"), Array.from({ length: 160 }, (_, i) => `export const line${i + 1} = ${i + 1}; // ${variant} line ${i + 1}`).join("\n") + "\n");
  // A test file, so the step offers Run tests beside its long file.
  await writeFile(join(root, "exercises", "40", variant, "index.test.mjs"), "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { line1 } from './index.mjs'\ntest('line one', () => assert.equal(line1, 1))\n");
}
// Wide lesson content and results that come into view (step 41): a long
// code line, a wide and tall table, eight tests of which three fail on the
// problem, and a check question at the end of a long lesson.
await mkdir(join(root, "exercises", "41", "problem"), { recursive: true });
await mkdir(join(root, "exercises", "41", "solution"), { recursive: true });
await writeFile(join(root, "exercises", "41", "lab.json"), JSON.stringify({ schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Wide content", description: "Long code lines, a wide table and test results in view." }));
const wideCell = (r, c) => (c === 0 ? `Stage ${r + 1}` : `value ${r + 1}.${c} with several words`);
await writeFile(
  join(root, "exercises", "41", "README.md"),
  [
    "# Wide content",
    "Code and tables wider than the lesson pane scroll inside their own block.",
    "## Code",
    "```js\nexport const pipeline = [" + Array.from({ length: 24 }, (_, i) => `"stage-${i + 1}"`).join(", ") + "]; // LONG-LINE-END\nexport const short = 1;\n```",
    "```text\nModule 1–2   search foundations and index design, analyzers, tokenizers, scoring profiles and the inverted index in depth\n```",
    "## Table",
    [
      "| " + Array.from({ length: 8 }, (_, c) => `Column ${c + 1}`).join(" | ") + " |",
      "|" + " --- |".repeat(8),
      ...Array.from({ length: 30 }, (_, r) => "| " + Array.from({ length: 8 }, (_, c) => wideCell(r, c)).join(" | ") + " |"),
    ].join("\n"),
    "## Reading",
    ...Array.from({ length: 24 }, (_, i) => `Paragraph ${i + 1}. ${paragraph}`),
    "## Check",
    "```question\nid: wide-scroll\nprompt: Where does a long code line scroll?\noptions:\n  - Inside its own block\n  - The whole lesson pane\nanswer: 0\nexplanation: |\n  WIDE-EXPLANATION. The block scrolls on its own, so the lesson pane keeps its width and the text beside it stays put. " + paragraph + " " + paragraph + "\n```",
  ].join("\n\n") + "\n",
);
for (const variant of ["problem", "solution"]) {
  await writeFile(join(root, "exercises", "41", variant, "index.mjs"), `export const value = ${variant === "solution" ? 2 : 1};\n`);
  await writeFile(
    join(root, "exercises", "41", variant, "index.test.mjs"),
    "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { value } from './index.mjs'\n" +
      Array.from({ length: 5 }, (_, i) => `test('keeps check ${i + 1}', () => assert.ok(true))\n`).join("") +
      Array.from({ length: 3 }, (_, i) => `test('value is two (${i + 1})', () => assert.equal(value, 2))\n`).join(""),
  );
}
// Step 40 stays the course's last step.
course.modules.push({ id: "wide", number: "W1", title: "Wide content", steps: ["41"] });
// UI references (step 42, module U1, before the last module): links to workshop controls, written as ui: links
// and as bold labels that link themselves.
await mkdir(join(root, "exercises", "42", "problem"), { recursive: true });
await mkdir(join(root, "exercises", "42", "solution"), { recursive: true });
await writeFile(join(root, "exercises", "42", "lab.json"), JSON.stringify({ schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "UI references", description: "Lesson text that points at the workshop's controls." }));
await writeFile(
  join(root, "exercises", "42", "README.md"),
  [
    "# UI references",
    "Write the function in [Your code](ui:your-code), then press **Run tests**. Read the result in [Test results](ui:test-results).",
    "The [Starter](ui:starter) is where you began; [Reset your code to the starter](ui:reset) starts again. The [Solution](ui:solution) and [Compare](ui:compare) show a reference answer.",
    "Course scripts run from the [Actions](ui:actions) tab. A red [cost banner](ui:cost-banner) appears while resources cost money.",
    "Move on with [Next step](ui:next-step), or find any step in [Steps](ui:steps). The [Commands](ui:palette) button opens the palette. Answer the [check questions](ui:check-questions) below.",
    "**Tools** here means the tools a model calls, and stays plain bold. [Nowhere](ui:nowhere) is not a control.",
    "Controls that change something: [Save](ui:save), [Replace your code with the solution](ui:replace-with-solution), [More actions](ui:more-actions), [Next incomplete step](ui:next-incomplete), [Export progress](ui:export-progress), [Shortcuts](ui:shortcuts), [Preferences](ui:preferences) and [Previous step](ui:previous-step).",
    "## Check questions",
    "```question\nid: ui-refs\nprompt: Where do the tests run?\noptions:\n  - In the workshop, with Run tests\n  - Nowhere\nanswer: 0\nexplanation: Run tests runs them.\n```",
  ].join("\n\n") + "\n",
);
for (const variant of ["problem", "solution"]) {
  await writeFile(join(root, "exercises", "42", variant, "index.mjs"), "export const value = 1;\n");
  await writeFile(join(root, "exercises", "42", variant, "index.test.mjs"), "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { value } from './index.mjs'\ntest('value', () => assert.equal(value, 1))\n");
}
course.modules.push({ id: "ui", number: "U1", title: "UI references", steps: ["42"] });
// A recap step (43, module R1): no hands-on and no tests, so the workbench offers no Run tests.
await mkdir(join(root, "exercises", "43", "problem"), { recursive: true });
await mkdir(join(root, "exercises", "43", "solution"), { recursive: true });
await writeFile(join(root, "exercises", "43", "lab.json"), JSON.stringify({ schemaVersion: 1, runtime: "node", entry: "notes.md", title: "Recap: what we learned", description: "What each step solved. No hands-on.", isRecap: true }));
await writeFile(join(root, "exercises", "43", "README.md"), "# Recap: what we learned\n\nEach step narrowed what the model may see.\n");
for (const variant of ["problem", "solution"]) await writeFile(join(root, "exercises", "43", variant, "notes.md"), "# Notes\n");
course.modules.push({ id: "recap", number: "R1", title: "Recap", steps: ["43"] });
course.modules.push({ id: "layout", title: "Learner layout", steps: ["40"] });
await writeFile(join(tmpdir(), "icode-browser-code-steps.json"), JSON.stringify(codeSteps));
await writeFile((process.env.ICODE_BROWSER_ROOT_FILE || join(tmpdir(), "icode-browser-root.txt")), root);
await writeFile(join(root, "course.json"), JSON.stringify(course));
for (const variant of ["problem", "solution"]) {
  await writeFile(join(root, "exercises", "06", variant, "index.html"), hostileApp);
  await writeFile(join(root, "exercises", "06", variant, "index.mjs"), "export const value = 1;\n");
}
await writeFile(join(root, "course.json"), JSON.stringify(course));
// Every module starts open in the specs, so any step row can be clicked. navigation.spec clears this to test the
// learner's defaults (only the current module open) and puts it back.
await mkdir(join(root, ".workshop"), { recursive: true });
await writeFile(join(root, ".workshop", "preferences.json"), JSON.stringify({ ui: { modules: Object.fromEntries(course.modules.map((m) => [m.id, true])) } }));
await writeFile(
  join(root, "package.json"),
  JSON.stringify({
    name: "browser-course",
    private: true,
    scripts: { deploy: "node ops/deploy.mjs", teardown: "node ops/teardown.mjs", "mock-api": "node ops/mock-api.mjs", "long-job": "node ops/long-job.mjs", "playground:post": "node ops/post-set.mjs", postupdate: "node ops/post-update.mjs" },
    dependencies: { "icode-fixture-dependency": "1.0.0" },
  }),
);
await writeFile(
  join(root, "package-lock.json"),
  JSON.stringify({
    name: "browser-course",
    lockfileVersion: 3,
    packages: {
      "": { name: "browser-course", dependencies: { "icode-fixture-dependency": "1.0.0" } },
      "node_modules/icode-fixture-dependency": { version: "1.0.0" },
    },
  }),
);
await mkdir(join(root, "node_modules", "icode-fixture-dependency"), { recursive: true });
await writeFile(
  join(root, "node_modules", "icode-fixture-dependency", "package.json"),
  JSON.stringify({ name: "icode-fixture-dependency", version: "1.0.0" }),
);
await mkdir(join(root, "ops"));
await writeFile(
  join(root, "ops", "deploy.mjs"),
  `import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";
console.log("\\x1b[32mPlanning deployment\\x1b[0m (ICODE_ACTION=" + process.env.ICODE_ACTION + ")");
console.log("::icode-confirm:" + process.env.ICODE_CONFIRM_TOKEN + "::" + JSON.stringify({ expected: "deploy-demo", message: "This creates billable resources." }));
const rl = createInterface({ input: process.stdin });
rl.once("line", (line) => {
  rl.close();
  process.stdin.destroy();
  if (line !== "deploy-demo") { console.log("Deployment cancelled"); process.exit(2); }
  writeFileSync(".icode-deployed", "1");
  console.log("\\x1b[1;32mdeployed\\x1b[0m");
});
`,
);
await writeFile(
  join(root, "ops", "long-job.mjs"),
  `let n = 0;
process.on("SIGINT", () => { console.log("cleaning up after cancel"); process.exit(130); });
setInterval(() => console.log("step " + n++), 200);
`,
);
await writeFile(join(root, "ops", "teardown.mjs"), `import { rmSync } from "node:fs"; rmSync(".icode-deployed", { force: true }); console.log("torn down");\n`);
await writeFile(
  join(root, "ops", "mock-api.mjs"),
  `console.log("\\x1b[36mmock api listening\\x1b[0m"); setInterval(() => console.log("heartbeat"), 1000);\n`,
);
await writeFile(
  join(root, "ops", "post-set.mjs"),
  `const c = JSON.parse(process.env.ICODE_HOOK_CONTEXT);
console.log("\\x1b[35mpost-set hook\\x1b[0m " + c.operation + " " + c.step + " restart=" + process.env.ICODE_PLAYGROUND_RESTART_PLAYGROUND);
`,
);
await writeFile(join(root, "ops", "post-update.mjs"), `console.log("post-update hook ran from " + process.env.ICODE_UPDATE_FROM.slice(0, 7));\n`);
const editorLog = join(tmpdir(), "icode-browser-editor.json");
await rm(editorLog, { force: true });
await writeFile(
  join(root, "ops", "editor.mjs"),
  `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(editorLog)}, JSON.stringify(process.argv.slice(2)));\n`,
);
process.env.ICODE_EDITOR = JSON.stringify([process.execPath, join(root, "ops", "editor.mjs")]);
// The learner's own editor setting names a known editor: the picker shows a
// readable label for it, never the name of the setting.
await mkdir(join(root, "ops", "bin"));
await writeFile(join(root, "ops", "bin", "code"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
process.env.EDITOR = join(root, "ops", "bin", "code");
delete process.env.VISUAL;
const video = await readFile("tests/browser/fixtures/lesson.webm");
createServer((req, res) => {
  res.setHeader("access-control-allow-origin", "*");
  if (req.url === "/lesson.webm") {
    res.setHeader("content-type", "video/webm");
    return res.end(video);
  }
  if (req.url === "/lesson.vtt") {
    res.setHeader("content-type", "text/vtt");
    return res.end(
      "WEBVTT\n\n00:00.000 --> 00:01.000\nWorkshop media fixture\n",
    );
  }
  res.setHeader("content-type", "text/html");
  if (req.url === "/spoof")
    // Another origin inside the app frame forges workshop messages (U5).
    return res.end('<h1>Spoof</h1><script>for (const m of [{ type: "icode:location", href: "/app/07/playground/spoofed" }, { type: "icode:mermaid", ok: true, height: 9999 }]) parent.postMessage(m, "*");</script>');
  res.end("<h1>Local service fixture</h1>");
}).listen(Number(FIXTURE_PORT), "127.0.0.1");
// Update fixture: the course is a clone that is one commit behind its
// upstream (a bare repository next to it), so "Update workshop" has work to do.
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.test", GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.test" };
const runGit = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, env: gitEnv, encoding: "utf8" });
  if (r.status !== 0) throw new Error("git " + args.join(" ") + ": " + r.stderr);
};
const gitBase = await mkdtemp(join(tmpdir(), "icode-browser-git-"));
if (spawnSync("git", ["--version"]).status === 0) {
  await writeFile(join(root, ".gitignore"), ".workshop/\n.icode-deployed\n");
  runGit(root, "init", "-q", "-b", "main");
  runGit(root, "add", ".");
  runGit(root, "commit", "-q", "-m", "Fixture course");
  runGit(gitBase, "clone", "-q", "--bare", root, "remote.git");
  runGit(root, "remote", "add", "origin", join(gitBase, "remote.git"));
  runGit(root, "fetch", "-q", "origin");
  runGit(root, "branch", "-q", "--set-upstream-to=origin/main", "main");
  runGit(gitBase, "clone", "-q", join(gitBase, "remote.git"), "author");
  const readme = join(gitBase, "author", "exercises", "03", "README.md");
  await writeFile(readme, (await readFile(readme, "utf8")) + "\nUpdated upstream: previews now explain ports.\n");
  runGit(join(gitBase, "author"), "commit", "-q", "-am", "Upstream lesson fix");
  runGit(join(gitBase, "author"), "push", "-q");
}
process.env.WORKSHOP_CONTENT = root;
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, async () => {
    await rm(root, { recursive: true, force: true });
    await rm(gitBase, { recursive: true, force: true });
    process.exit(0);
  });
await import("../../packages/web/server.mjs");
