// Course tracks: the course.json#tracks schema, the folder rules, lab
// manifests per track and authoring validation (docs/course-tracks.md).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { courseTracks, findTrack, runWithTrack, trackLabManifest, trackMatrix, trackStep } from "../core/tracks.mjs";
import { courseConfig } from "./course.mjs";
import { validateTrackCourse } from "./track-validate.mjs";
import { tracksCourse } from "./test-support/tracks-course.mjs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nativeCourse, appsCourse, writeTree } from "./test-support/workspace-course.mjs";

const nativeCourseWithout = async () => writeTree(await realpath(await mkdtemp(join(tmpdir(), "icode-no-ex-"))), { "course.json": { schemaVersion: 1, title: "Empty", modules: [] } });

const bin = fileURLToPath(new URL("../cli/bin.mjs", import.meta.url));
const cli = (root, ...args) => {
  const result = spawnSync(process.execPath, [bin, ...args, "--content", root], { encoding: "utf8", timeout: 120000 });
  return { code: result.status, out: result.stdout, err: result.stderr };
};
const base = [
  { id: "alpha", title: "Alpha", runtime: "node" },
  { id: "beta", title: "Beta", runtime: "node" },
];

test("the folder rules: shared, track hands-on, own and left out", async () => {
  const root = await tracksCourse();
  const [alpha, beta] = courseTracks(root);
  assert.deepEqual([alpha.language, alpha.testScript, beta.language], ["JavaScript", undefined, "JavaScript"]);
  const matrix = trackMatrix(root);
  assert.deepEqual(matrix.ids, ["01", "02", "03", "04"]);
  assert.deepEqual(matrix.tracks.alpha.steps.map((s) => s.id + ":" + s.kind), ["01:shared", "02:track", "03:track"]);
  assert.deepEqual(matrix.tracks.beta.steps.map((s) => s.id + ":" + s.kind), ["01:shared", "02:track", "04:own"]);
  assert.deepEqual(matrix.tracks.beta.excluded, ["03"]);
  assert.equal(trackStep(root, beta, "03"), null, "a step left out never resolves to another track's files");
  assert.equal(trackStep(root, alpha, "04"), null);
  assert.equal(trackStep(root, alpha, "../01"), null);
  assert.equal(findTrack(root, "beta"), beta);
  for (const id of ["gamma", "../beta", "Beta", undefined]) assert.throws(() => findTrack(root, id), (error) => error.code === "UNKNOWN_TRACK");
});

test("lab manifests: lesson fields are shared, hands-on fields and the test runner come from the track", async () => {
  const root = await tracksCourse({
    course: {
      tracks: [
        { id: "alpha", title: "Alpha", runtime: "node" },
        { id: "beta", title: "Beta", runtime: "python", testScript: "test:beta", exclude: ["03"] },
      ],
    },
  });
  const [alpha, beta] = courseTracks(root);
  const manifest = (track, id) => trackLabManifest(trackStep(root, track, id), track);
  const a = manifest(alpha, "02");
  assert.equal(a.title, "Per-track step");
  assert.equal(a.entry, undefined, "the shared manifest's entry is not inherited");
  assert.equal(a.testScript, undefined, "the shared manifest's test script is not inherited");
  assert.equal(a.runtime, "node");
  const b = manifest(beta, "02");
  assert.deepEqual([b.runtime, b.title, b.testScript, b.testArgs], ["python", "Per-track step (Beta)", "test:beta", []]);
  const own = manifest(beta, "04");
  assert.deepEqual([own.runtime, own.title, own.testScript], ["python", "Beta own step", "test:beta"]);
  const shared = manifest(beta, "01");
  assert.deepEqual([shared.runtime, shared.testScript], ["node", undefined], "a shared step keeps its own manifest and runner in every track");
  // A step's own testScript wins over the track's.
  const custom = await tracksCourse({ files: { "exercises/02/tracks/beta/lab.json": { schemaVersion: 1, testScript: "own-tests" } } });
  const [, customBeta] = courseTracks(custom);
  assert.equal(trackLabManifest(trackStep(custom, customBeta, "02"), customBeta).testScript, "own-tests");
});

test("validation: a sound course passes; gaps, stray folders and contradictions are named", async () => {
  const sound = await validateTrackCourse(await tracksCourse());
  assert.deepEqual(sound.errors, []);
  assert.deepEqual(sound.report.beta, { title: "Beta", language: "JavaScript", runtime: "node", steps: [{ id: "01", kind: "shared" }, { id: "02", kind: "track" }, { id: "04", kind: "own" }], excluded: ["03"], gaps: [] });

  const errorsOf = async (options) => (await validateTrackCourse(await tracksCourse(options))).errors;
  // Beta does not declare that it leaves 03 out: an undeclared gap.
  const gap = await errorsOf({ course: { tracks: base } });
  assert.equal(gap.length, 1);
  assert.match(gap[0], /track beta: step 03 has no hands-on for this track\. Add exercises\/03\/tracks\/beta\/problem and solution, add a shared exercises\/03\/problem and solution, or list 03 in the track's exclude\./);
  assert.match((await errorsOf({ files: { "exercises/02/tracks/gamma/problem/index.mjs": "" } })).join("\n"), /exercises\/02\/tracks\/gamma is not a declared track/);
  assert.match((await errorsOf({ files: { "tracks/Beta2/exercises/09/problem/index.mjs": "" } })).join("\n"), /tracks\/Beta2 is not a declared track/);
  assert.match((await errorsOf({ files: { "exercises/03/tracks/beta/problem/index.mjs": "" } })).join("\n"), /track beta: step 03 is left out by the track but has a folder for it/);
  assert.match((await errorsOf({ files: { "exercises/04/tracks/beta/problem/index.mjs": "", "exercises/04/tracks/beta/solution/index.mjs": "" } })).join("\n"), /step 04 is both a track-own step .* and track hands-on/);
  assert.match((await errorsOf({ files: { "exercises/02/tracks/alpha/solution/extra.test.mjs": "" } })).join("\n"), /track alpha: step 02: problem and solution hold different test files/);
  assert.match((await errorsOf({ files: { "exercises/02/tracks/beta/lab.json": { schemaVersion: 1, entry: "app.mjs" } } })).join("\n"), /track beta: step 02: missing entry app\.mjs in problem/);
  assert.match((await errorsOf({ files: { "tracks/beta/exercises/04/lab.json": "{ not json" } })).join("\n"), /track beta: step 04: lab\.json is not valid JSON/);
  const declaration = await errorsOf({
    course: {
      tracks: [
        { id: "alpha", title: "Alpha", runtime: "cobol", setup: "missing-script", testScript: "missing-tests", modules: ["nowhere"], steps: ["01", "02", "03", "55"] },
        { id: "beta", title: "Beta", runtime: "node", exclude: ["03"] },
      ],
    },
  });
  for (const message of [/no runtime adapter is registered for 'cobol'/, /setup uses script 'missing-script' which is not in package\.json/, /testScript uses script 'missing-tests' which is not in package\.json/, /modules names 'nowhere'/, /steps names step 55, which does not exist/])
    assert.match(declaration.join("\n"), message);
  assert.deepEqual(await errorsOf({ course: { tracks: [{ id: "../x", title: "X", runtime: "node" }] } }), ["Invalid track id: use lower-case letters, digits and hyphens (at most 32 characters)"]);
  assert.deepEqual(await errorsOf({ course: { tracks: [{ id: "x", title: "X", runtime: "node", language: "" }] } }), ["Invalid language in track x"]);
  // A step the track lists explicitly is a gap even when only another track has it.
  const listed = await errorsOf({ course: { tracks: [{ id: "alpha", title: "Alpha", runtime: "node", steps: ["01", "02", "03", "04"] }, { id: "beta", title: "Beta", runtime: "node", exclude: ["03"] }] } });
  assert.match(listed.join("\n"), /track alpha: step 04 has no hands-on for this track/);
  // Every file the editor lists must open: size and text.
  const big = await errorsOf({ files: { "exercises/01/problem/data.txt": "x".repeat(100001) } });
  assert.match(big.join("\n"), /track alpha: step 01: problem\/data\.txt exceeds the editor limit/);
  assert.match((await errorsOf({ files: { "tracks/beta/exercises/04/solution/blob.bin": "a\0b" } })).join("\n"), /track beta: step 04: solution\/blob\.bin is a binary file/);
  assert.deepEqual(await errorsOf({ files: { "exercises/01/problem/small.txt": "x".repeat(100000), "exercises/01/problem/app.db": "\0" } }), [], "files the editor does not list are not checked");
  const empty = await errorsOf({ course: { tracks: [...base.map((t) => (t.id === "beta" ? { ...t, exclude: ["03"] } : t)), { id: "gamma", title: "Gamma", runtime: "node", steps: [] }] } });
  assert.match(empty.join("\n"), /track gamma: has no steps/);
  assert.deepEqual((await validateTrackCourse(await tracksCourse(), { only: "gamma" })).errors, ["Unknown track: gamma"]);
});

test("tracks need the native layout", async () => {
  const root = await appsCourse({ files: { "course.json": { schemaVersion: 1, title: "Apps", tracks: [{ id: "alpha", title: "Alpha", runtime: "node" }] } } });
  assert.deepEqual((await validateTrackCourse(root)).errors, ["Tracks need the native layout (exercises/NN); this course uses the apps layout."]);
});

test("the course outline accepts track steps and refuses an invalid declaration", async () => {
  const root = await tracksCourse();
  const course = await runWithTrack("alpha", () => courseConfig(root));
  assert.equal("exclude" in course.tracks[1], false, "the raw declaration is not part of the outline");
  assert.deepEqual(course.ids, ["01", "02", "03"]);
  await assert.rejects(courseConfig(root), (error) => error.code === "TRACK_REQUIRED", "a course with tracks needs a track");
  // Every step can be a track's own: no shared exercises/ folder at all.
  const ownOnly = await tracksCourse({ course: { tracks: [{ id: "alpha", title: "Alpha", runtime: "node" }], modules: [{ id: "all", title: "All", steps: ["01"] }] } });
  await rm(join(ownOnly, "exercises"), { recursive: true });
  await writeTree(ownOnly, { "tracks/alpha/exercises/01/lab.json": { schemaVersion: 1, title: "Own" }, "tracks/alpha/exercises/01/problem/index.mjs": "", "tracks/alpha/exercises/01/solution/index.mjs": "" });
  await rm(join(ownOnly, "tracks", "beta"), { recursive: true });
  assert.deepEqual((await runWithTrack("alpha", () => courseConfig(ownOnly))).ids, ["01"]);
  assert.deepEqual((await validateTrackCourse(ownOnly)).errors, []);
  const validOwn = cli(ownOnly, "validate");
  assert.equal(validOwn.code, 0, validOwn.err);
  assert.match(validOwn.out, /tracks: alpha 1 step;/);
  await assert.rejects(courseConfig(await nativeCourseWithout()), /ENOENT/, "a course without tracks still needs exercises/");
  await assert.rejects(courseConfig(await tracksCourse({ course: { tracks: [{ id: "Bad", title: "X", runtime: "node" }] } })), /Invalid track id/);
  const missing = await tracksCourse({ course: { modules: [{ id: "basics", title: "Basics", steps: ["01", "02", "03"] }] } });
  await assert.rejects(runWithTrack("alpha", () => courseConfig(missing)), /Every exercise must belong to a course module/);
});

test("workshop validate checks every track, or one, and reports JSON", async () => {
  const root = await tracksCourse();
  const valid = cli(root, "validate");
  assert.equal(valid.code, 0, valid.err);
  assert.match(valid.out, /Valid course: Tracks course \(tracks: alpha 3 steps, beta 3 steps; 0 actions, 0 indicators, 0 sidecars, 1 check questions\)/);
  assert.match(cli(root, "validate", "--track", "beta").out, /\(tracks: beta 3 steps;/);
  const json = JSON.parse(cli(root, "validate", "--json").out);
  assert.equal(json.valid, true);
  assert.deepEqual(json.tracks.alpha.steps, [{ id: "01", kind: "shared" }, { id: "02", kind: "track" }, { id: "03", kind: "track" }]);
  assert.match(cli(root, "validate", "--track", "gamma").err, /Unknown track/);
  assert.match(cli(root, "validate", "--track").err, /--track needs a value/);

  const gap = await tracksCourse({ course: { tracks: base } });
  const broken = cli(gap, "validate");
  assert.equal(broken.code, 1);
  assert.match(broken.err, /track beta: step 03 has no hands-on for this track/);
  assert.match(broken.err, /1 track problem found/);
  const report = JSON.parse(cli(gap, "validate", "--json").out);
  assert.equal(report.valid, false);
  assert.equal(report.errors.length, 1);
});

test("a course without tracks validates as before and refuses --track", async () => {
  const root = await nativeCourse();
  assert.deepEqual(courseTracks(root), []);
  assert.deepEqual(await validateTrackCourse(root), { errors: [], report: null });
  const valid = cli(root, "validate");
  assert.equal(valid.code, 0, valid.err);
  assert.match(valid.out, /^Valid course: .* \(\d+ steps, /);
  assert.equal("tracks" in JSON.parse(cli(root, "validate", "--json").out), false);
  assert.match(cli(root, "validate", "--track", "alpha").err, /This course has no tracks/);
});
