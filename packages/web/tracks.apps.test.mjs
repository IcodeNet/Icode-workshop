// Course tracks in the apps layout (docs/course-tracks.md, docs/apps-layout.md):
// shared apps, per-track apps in a module's tracks/ folder, track-own modules,
// course-wide step IDs, the outline, the test script per track and validation.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { appsIndex, courseTracks, runWithTrack, trackMatrix } from "../core/tracks.mjs";
import { discoverSteps, stepLayout } from "../core/layout.mjs";
import { courseConfig } from "./course.mjs";
import { labConfig } from "./runtime.mjs";
import { lessonDocuments } from "./lessons.mjs";
import { validateTrackCourse } from "./track-validate.mjs";
import { writeTree } from "./test-support/workspace-course.mjs";

const bin = fileURLToPath(new URL("../cli/bin.mjs", import.meta.url));
const cli = (root, ...args) => {
  const result = spawnSync(process.execPath, [bin, ...args, "--content", root], { encoding: "utf8", timeout: 120000 });
  return { code: result.status, out: result.stdout, err: result.stderr };
};
const app = (prefix, value, lesson) => ({
  [prefix + "/package.json"]: { name: "app", private: true, type: "module" },
  [prefix + "/src/index.ts"]: `export const value = ${JSON.stringify(value)}\n`,
  [prefix + "/src/index.test.ts"]: `// tests ${value}\n`,
  ...(lesson ? { [prefix + "/README.mdx"]: lesson } : {}),
});
/**
 * 01.basics: step 01 is shared, step 02 has apps per track (ts and py).
 * 02.more: step 01 exists in ts only (py excludes it); py has a module of its own, 03.py-extras.
 */
async function appsTracks({ course = {}, files = {} } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "icode-apps-tracks-")));
  return writeTree(root, {
    "workshop.json": { schemaVersion: 1, format: "apps", title: "Apps tracks", testScript: "test", testArgs: ["--run"] },
    "package.json": { name: "apps-tracks", private: true, scripts: { test: "node -e 0", "test:py": "node -e 0" } },
    "course.json": {
      schemaVersion: 1,
      title: "Apps tracks",
      tracks: [
        { id: "ts", title: "TypeScript", language: "TypeScript", runtime: "node" },
        { id: "py", title: "Python", language: "Python", runtime: "node", testScript: "test:py", exclude: ["03"] },
      ],
      ...course,
    },
    "exercises/README.mdx": "# Course\n",
    "exercises/01.basics/README.mdx": "# Basics, shared intro\n",
    ...app("exercises/01.basics/01.problem.hello", "todo", "# Hello lesson\n"),
    ...app("exercises/01.basics/01.solution.hello", "hello"),
    ...app("exercises/01.basics/tracks/ts/02.problem.sort", "todo", "# Sort in TypeScript\n"),
    ...app("exercises/01.basics/tracks/ts/02.solution.sort", "ts"),
    ...app("exercises/01.basics/tracks/py/02.problem.sort", "todo", "# Sort in Python\n"),
    ...app("exercises/01.basics/tracks/py/02.solution.sort", "py"),
    "exercises/02.more/README.mdx": "# More\n",
    ...app("exercises/02.more/tracks/ts/01.problem.stream", "todo"),
    ...app("exercises/02.more/tracks/ts/01.solution.stream", "ts"),
    "tracks/py/exercises/03.py-extras/README.mdx": "# Python extras\n",
    ...app("tracks/py/exercises/03.py-extras/01.problem.typed", "todo"),
    ...app("tracks/py/exercises/03.py-extras/01.solution.typed", "py"),
    ...files,
  });
}
const kinds = (root, track) => runWithTrack(track, () => discoverSteps(root).map((s) => s.id + ":" + s.kind + ":" + s.module));

test("step IDs are course-wide; each track finds shared, per-track and own apps", async () => {
  const root = await appsTracks();
  assert.deepEqual(appsIndex(root).entries.map((e) => [e.id, e.module, e.number]), [["01", "01.basics", "01"], ["02", "01.basics", "02"], ["03", "02.more", "01"], ["04", "03.py-extras", "01"]]);
  assert.deepEqual(kinds(root, "ts"), ["01:shared:01.basics", "02:track:01.basics", "03:track:02.more"]);
  assert.deepEqual(kinds(root, "py"), ["01:shared:01.basics", "02:track:01.basics", "04:own:03.py-extras"]);
  const sort = runWithTrack("py", () => stepLayout(root, "02"));
  assert.equal(sort.problem, join(root, "exercises", "01.basics", "tracks", "py", "02.problem.sort"));
  assert.throws(() => runWithTrack("py", () => stepLayout(root, "03")), (error) => error.code === "STEP_NOT_IN_TRACK" && error.tracks.join() === "ts");
});

test("the outline groups steps by module folder and lists every step of the course", async () => {
  const root = await appsTracks();
  const ts = await runWithTrack("ts", () => courseConfig(root));
  assert.deepEqual(ts.ids, ["01", "02", "03"]);
  assert.deepEqual(ts.modules.map((m) => [m.id, m.steps, m.allSteps]), [["01.basics", ["01", "02"], ["01", "02"]], ["02.more", ["03"], ["03"]], ["03.py-extras", [], ["04"]]]);
  assert.deepEqual(ts.notInTrack.map((n) => [n.id, n.tracks]), [["04", ["py"]]]);
});

test("lessons: the module intro is shared; the problem lesson is the track's app's", async () => {
  const root = await appsTracks();
  const titles = async (track) => (await runWithTrack(track, () => lessonDocuments(root, "02"))).map((d) => d.title + ":" + (d.html ?? d.markdown ?? "").replace(/<[^>]+>/g, "").trim().split("\n")[0]);
  const ts = await titles("ts"), py = await titles("py");
  assert.ok(ts.some((t) => t.startsWith("Exercise introduction:") && t.includes("Basics, shared intro")));
  assert.ok(py.some((t) => t.startsWith("Exercise introduction:") && t.includes("Basics, shared intro")));
  assert.ok(ts.some((t) => t.includes("Sort in TypeScript")));
  assert.ok(py.some((t) => t.includes("Sort in Python")));
});

test("Run tests uses the track's test script, else the course's", async () => {
  const root = await appsTracks();
  const ts = await runWithTrack("ts", () => labConfig(root, "02"));
  const py = await runWithTrack("py", () => labConfig(root, "02"));
  assert.deepEqual([ts.testScript, ts.testArgs], ["test", ["--run"]]);
  assert.deepEqual([py.testScript, py.testArgs], ["test:py", []]);
});

test("validation: a sound apps course passes; stray folders, gaps and parity are named", async () => {
  const root = await appsTracks();
  const sound = await validateTrackCourse(root);
  assert.deepEqual(sound.errors, []);
  assert.deepEqual(sound.report.py.steps, [{ id: "01", kind: "shared" }, { id: "02", kind: "track" }, { id: "04", kind: "own" }]);
  const errorsOf = async (options) => (await validateTrackCourse(await appsTracks(options))).errors.join("\n");
  assert.match(await errorsOf({ files: app("exercises/01.basics/tracks/go/01.problem.x", "x") }), /exercises\/01\.basics\/tracks\/go is not a declared track/);
  assert.match(await errorsOf({ files: app("tracks/rust/exercises/09.x/01.problem.x", "x") }), /tracks\/rust is not a declared track/);
  // Python does not declare that it leaves 02.more step 01 out.
  const gap = await errorsOf({ course: { tracks: [{ id: "ts", title: "TypeScript", runtime: "node" }, { id: "py", title: "Python", runtime: "node" }] } });
  assert.match(gap, /track py: step 03 \(02\.more 01\) has no apps for this track\. Add exercises\/02\.more\/tracks\/py\/01\.problem\.<name> and its solution/);
  assert.match(await errorsOf({ files: { "exercises/01.basics/tracks/py/02.solution.sort/src/extra.test.ts": "" } }), /track py: step 02: problem and solution hold different test files/);
  assert.match(await errorsOf({ files: app("exercises/01.basics/tracks/py/03.problem.lonely", "x") }), /Expected exactly one solution for 01\.basics\/tracks\/py\/03\.problem\.lonely/);
  // modules may name module folders when course.json has no modules.
  assert.match(await errorsOf({ course: { tracks: [{ id: "ts", title: "TypeScript", runtime: "node", modules: ["01.basics", "nowhere"] }] } }), /track ts: modules names 'nowhere'/);
});

test("workshop validate lists the steps of each track in an apps course", async () => {
  const root = await appsTracks();
  const valid = cli(root, "validate");
  assert.equal(valid.code, 0, valid.err);
  assert.match(valid.out, /Valid course: Apps tracks \(tracks: ts 3 steps, py 3 steps;/);
  assert.equal(courseTracks(root).length, 2);
  assert.equal(trackMatrix(root).apps.entries.length, 4);
});
