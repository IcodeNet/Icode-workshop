// Course tracks (docs/course-tracks.md): resolution, manifests, per-track
// state, the track of an operation, validation, scoped operations, the
// per-track doctor, the per-track 100-step limit and hostile track ids.
import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { tracksCourse, QUESTION } from "./test-support/tracks-course.mjs";
import { nativeCourse, appsCourse as appsLayoutCourse, writeTree } from "./test-support/workspace-course.mjs";
import {
  activeTrackId,
  courseTracks,
  resolveTrack,
  runWithTrack,
  selectTrack,
  selectedTrack,
  setTrackAccessPolicy,
  stateDir,
  trackMatrix,
} from "../core/tracks.mjs";
import { discoverSteps, stepLayout } from "../core/layout.mjs";
import { allProgress, courseConfig, readProgress, updateProgress, updateQuestionProgress } from "./course.mjs";
import { labConfig, registry, testLab } from "./runtime.mjs";
import { lessonDocuments } from "./lessons.mjs";
import { selectWorkspace, workspacePath, resetWorkspace, listBackups } from "./workspaces.mjs";
import { readProjectFile, writeProjectFile, listFiles } from "./files.mjs";
import { listSaved, savePlayground } from "./saved-playgrounds.mjs";
import { diffSides, touchedFiles } from "./diff.mjs";
import { executionWorkspace } from "./variants.mjs";
import { withPlaygroundHooks } from "./playground-ops.mjs";
import { courseOperations, indicatorStatus, startAction, trackOperations, validateOperations, actionRun } from "./operations.mjs";
import { doctor, doctorAllTracks, packageRoots, setupCourse, trackToolchains } from "./setup.mjs";
import { acceptanceRun, validateTrackCourse } from "./track-validate.mjs";

const exists = (path) => access(path).then(() => true, () => false);
const inTrack = (track, fn) => runWithTrack(track, fn);
const rejectsCode = (promise, code) => assert.rejects(promise, (error) => error.code === code, code);
const throwsCode = (fn, code) => assert.throws(fn, (error) => error.code === code, code);

test("each track resolves its own steps: shared, track hands-on, own and left out", async () => {
  const root = await tracksCourse();
  const alpha = await inTrack("alpha", () => courseConfig(root));
  const beta = await inTrack("beta", () => courseConfig(root));
  assert.deepEqual(alpha.ids, ["01", "02", "03"]);
  assert.deepEqual(beta.ids, ["01", "02", "04"]);
  assert.deepEqual(alpha.track, { id: "alpha", title: "Alpha", description: "The first track.", runtime: "node", language: "JavaScript" });
  assert.deepEqual(beta.track.entitlement, "pro");
  assert.deepEqual(alpha.modules.map((m) => [m.id, m.steps, m.allSteps]), [["basics", ["01", "02"], ["01", "02"]], ["more", ["03"], ["03", "04"]]]);
  assert.deepEqual(alpha.notInTrack, [{ id: "04", title: "Beta own step", tracks: ["beta"] }]);
  assert.deepEqual(beta.notInTrack, [{ id: "03", title: "Alpha only", tracks: ["alpha"] }]);
  assert.equal(alpha.tracks.length, 2);
  assert.equal("exclude" in alpha.tracks[1], false, "the raw declaration is not exposed");
  const kinds = (track) => inTrack(track, () => discoverSteps(root).map((s) => s.id + ":" + s.kind));
  assert.deepEqual(await kinds("alpha"), ["01:shared", "02:track", "03:track"]);
  assert.deepEqual(await kinds("beta"), ["01:shared", "02:track", "04:own"]);
});

test("a step that is not in the track never resolves to another track's files", async () => {
  const root = await tracksCourse();
  await inTrack("beta", async () => {
    throwsCode(() => stepLayout(root, "03"), "STEP_NOT_IN_TRACK");
    try {
      stepLayout(root, "03");
    } catch (error) {
      assert.deepEqual(error.tracks, ["alpha"]);
      assert.match(error.message, /Step 03 is not in the Beta track/);
    }
    await rejectsCode(labConfig(root, "03"), "STEP_NOT_IN_TRACK");
    await rejectsCode(listFiles(root, "03", "problem"), "STEP_NOT_IN_TRACK");
    await rejectsCode(selectWorkspace(root, "03"), "STEP_NOT_IN_TRACK");
    await assert.rejects(updateProgress(root, "03", true), /Invalid progress update/);
    assert.throws(() => stepLayout(root, "77"), /Unknown exercise: 77/);
    assert.throws(() => stepLayout(root, "../01"), /Unknown exercise/);
  });
  await inTrack("alpha", () => rejectsCode(labConfig(root, "04"), "STEP_NOT_IN_TRACK"));
});

test("lab manifests: lesson fields are shared, hands-on fields come from the track only", async () => {
  const root = await tracksCourse({
    course: {
      tracks: [
        { id: "alpha", title: "Alpha", runtime: "node" },
        { id: "beta", title: "Beta", runtime: "python" },
      ],
    },
    files: {
      "exercises/02/tracks/beta/problem/main.py": "x = 1\n",
      "exercises/02/tracks/beta/solution/main.py": "x = 2\n",
      "tracks/beta/exercises/04/problem/main.py": "x = 1\n",
      "tracks/beta/exercises/04/solution/main.py": "x = 2\n",
    },
  });
  const alpha = await inTrack("alpha", () => labConfig(root, "02"));
  assert.equal(alpha.title, "Per-track step");
  assert.equal(alpha.entry, "index.mjs", "the shared manifest's entry is not inherited");
  assert.equal(alpha.testScript, undefined, "the shared manifest's test script is not inherited");
  assert.deepEqual([alpha.runtime, alpha.track, alpha.handsOn], ["node", "alpha", "track"]);
  const beta = await inTrack("beta", () => labConfig(root, "02"));
  assert.deepEqual([beta.runtime, beta.entry, beta.title, beta.handsOn], ["python", "main.py", "Per-track step (Beta)", "track"]);
  const own = await inTrack("beta", () => labConfig(root, "04"));
  assert.deepEqual([own.runtime, own.entry, own.handsOn], ["python", "main.py", "own"]);
  const shared = await inTrack("beta", () => labConfig(root, "01"));
  assert.deepEqual([shared.runtime, shared.handsOn], ["node", "shared"], "a shared step keeps its own manifest in every track");
});

test("lessons are shared; a track can add notes; own steps have their own lesson", async () => {
  const root = await tracksCourse();
  const docs = (track, id) => inTrack(track, async () => (await lessonDocuments(root, id)).map((d) => [d.title, d.path]));
  assert.deepEqual(await docs("alpha", "02"), [["Lesson", "exercises/02/README.md"], ["Track notes", "exercises/02/tracks/alpha/README.md"]]);
  assert.deepEqual(await docs("beta", "02"), [["Lesson", "exercises/02/README.md"]]);
  assert.deepEqual(await docs("beta", "04"), [["Lesson", "tracks/beta/exercises/04/README.md"]]);
  const same = await Promise.all(["alpha", "beta"].map((t) => inTrack(t, async () => (await lessonDocuments(root, "01"))[0].html)));
  assert.equal(same[0], same[1]);
});

test("playgrounds, backups, saved playgrounds, runs and progress are kept per track", async () => {
  const root = await tracksCourse();
  await inTrack("alpha", async () => {
    assert.equal(workspacePath(root, "02"), join(root, ".workshop", "tracks", "alpha", "playgrounds", "02"));
    await selectWorkspace(root, "02");
    await writeProjectFile(root, "02", "index.mjs", "export const value = 'alpha work';\n");
    await savePlayground(root, "02", { label: "alpha save", source: { step: "02", variant: "playground" } });
    await updateProgress(root, "02", true);
    await updateProgress(root, "03", true);
  });
  await inTrack("beta", async () => {
    const selected = await selectWorkspace(root, "02");
    assert.match(selected.code, /todo/, "the other track starts from its own problem");
    assert.deepEqual(await listSaved(root, "02"), []);
    assert.deepEqual((await readProgress(root)).completed, []);
    await writeProjectFile(root, "02", "index.mjs", "export const value = 'beta work';\n");
    await updateProgress(root, "04", true);
    await resetWorkspace(root, "02");
    assert.equal((await listBackups(root, "02")).length, 1);
    const run = await executionWorkspace(root, "02", "solution");
    assert.ok(run.path.startsWith(join(root, ".workshop", "tracks", "beta", "runs")));
    await run.cleanup();
  });
  await inTrack("alpha", async () => {
    assert.match(await readProjectFile(root, "02", "index.mjs"), /alpha work/);
    assert.deepEqual((await listSaved(root, "02")).map((s) => s.label), ["alpha save"]);
    assert.deepEqual(await listBackups(root, "02"), []);
    assert.deepEqual((await readProgress(root)).completed, ["02", "03"]);
  });
  assert.deepEqual(await allProgress(root), { alpha: { completed: ["02", "03"], total: 3 }, beta: { completed: ["04"], total: 3 } });
  assert.deepEqual((await readdir(join(root, ".workshop"))).sort(), ["tracks"]);
  assert.deepEqual((await readdir(join(root, ".workshop", "tracks"))).sort(), ["alpha", "beta"]);
  assert.deepEqual(JSON.parse(await readFile(join(root, ".workshop", "tracks", "beta", "progress.json"), "utf8")).completed, ["04"]);
});

test("diffs, touched files and tests work on the track's own project", async () => {
  const root = await tracksCourse();
  for (const [track, value] of [["alpha", "alpha"], ["beta", "beta"]])
    await inTrack(track, async () => {
      const diff = await diffSides(root, "02.problem", "02.solution");
      assert.ok(JSON.stringify(diff.files).includes('export const value = \\"' + value + '\\";'), "the diff is of this track's project");
      await selectWorkspace(root, "02");
      assert.deepEqual((await touchedFiles(root, "02")).files.map((f) => f.path), ["index.mjs"]);
      assert.equal((await testLab(root, "02")).passed, false, "the starter fails");
      await writeProjectFile(root, "02", "index.mjs", `export const value = ${JSON.stringify(value)};\n`);
      const result = await testLab(root, "02");
      assert.equal(result.passed, true, result.output);
      assert.match(result.output, new RegExp(value + " value"));
    });
});

test("hooks run in the active track and receive ICODE_TRACK", async () => {
  const root = await tracksCourse({
    course: { hooks: { postSetPlayground: "hook" } },
    scripts: { hook: "node scripts/hook.mjs" },
    files: {
      "scripts/hook.mjs": `import { appendFileSync } from "node:fs";\nconst context = JSON.parse(process.env.ICODE_HOOK_CONTEXT);\nappendFileSync("hook.log", [process.env.ICODE_TRACK, context.track, context.step, context.destDir].join("|") + "\\n");\n`,
    },
  });
  for (const track of ["alpha", "beta"])
    await inTrack(track, () => withPlaygroundHooks(root, "02", { operation: "create", source: { step: "02", variant: "problem" }, srcDir: stepLayout(root, "02").problem }, () => selectWorkspace(root, "02")));
  const lines = (await readFile(join(root, "hook.log"), "utf8")).trim().split("\n");
  assert.deepEqual(lines, ["alpha", "beta"].map((t) => [t, t, "02", join(root, ".workshop", "tracks", t, "playgrounds", "02")].join("|")));
});

test("nothing is selected at first; selecting is validated and survives a stale file", async () => {
  const root = await tracksCourse();
  assert.equal(selectedTrack(root), null);
  assert.equal(resolveTrack(root), null);
  throwsCode(() => activeTrackId(root), "TRACK_REQUIRED");
  await rejectsCode(courseConfig(root), "TRACK_REQUIRED");
  await rejectsCode(inTrack(null, () => courseConfig(root)), "TRACK_REQUIRED");
  assert.equal(selectTrack(root, "beta"), "beta");
  assert.equal(selectedTrack(root), "beta");
  assert.equal(activeTrackId(root), "beta", "outside an operation the selected track applies");
  assert.deepEqual((await courseConfig(root)).ids, ["01", "02", "04"]);
  for (const stale of ['{"selected":"gone"}', '{"selected":"../alpha"}', '{"selected":["alpha"]}', "not json", "x".repeat(2000)]) {
    await writeFile(join(root, ".workshop", "track.json"), stale);
    assert.equal(selectedTrack(root), null, stale.slice(0, 30));
  }
  if (process.platform !== "win32") {
    await rm(join(root, ".workshop", "track.json"));
    await writeFile(join(root, "elsewhere.json"), '{"selected":"alpha"}');
    await symlink(join(root, "elsewhere.json"), join(root, ".workshop", "track.json"));
    assert.equal(selectedTrack(root), null, "a symlinked selection is ignored");
    assert.throws(() => selectTrack(root, "alpha"), /Symlinks/);
  }
});

test("hostile track ids never become paths", async () => {
  const root = await tracksCourse();
  await mkdir(join(root, "outside", "playgrounds"), { recursive: true });
  for (const id of ["../outside", "..", ".", "", "alpha/../beta", "alpha\\beta", "ALPHA", "alpha ", "%2e%2e", "alpha\u0000", "nul", "x".repeat(40), 5, {}, ["alpha"], "gamma"]) {
    throwsCode(() => resolveTrack(root, id), "UNKNOWN_TRACK");
    assert.throws(() => selectTrack(root, id), (error) => error.code === "UNKNOWN_TRACK", JSON.stringify(id));
    // Even if a caller skipped resolveTrack, an undeclared id resolves nothing.
    await inTrack(id, async () => {
      throwsCode(() => stateDir(root), "UNKNOWN_TRACK");
      throwsCode(() => discoverSteps(root), "UNKNOWN_TRACK");
      await rejectsCode(selectWorkspace(root, "01"), "UNKNOWN_TRACK");
    });
  }
  assert.equal(await exists(join(root, ".workshop")), false, "nothing was written");
  assert.deepEqual(await readdir(join(root, "outside", "playgrounds")), []);
  if (process.platform !== "win32") {
    // A symlinked state folder of a real track is refused, not followed.
    await mkdir(join(root, ".workshop", "tracks"), { recursive: true });
    await symlink(join(root, "outside"), join(root, ".workshop", "tracks", "alpha"));
    await inTrack("alpha", () => assert.rejects(selectWorkspace(root, "01"), /Symlinks/));
    assert.deepEqual(await readdir(join(root, "outside", "playgrounds")), []);
  }
});

test("an operation keeps its track while others run and while the selection changes", async () => {
  const root = await tracksCourse();
  selectTrack(root, "alpha");
  const seen = [];
  const operation = (track, switchTo) =>
    inTrack(track, async () => {
      for (let i = 0; i < 4; i++) {
        await sleep(5);
        if (i === 1) selectTrack(root, switchTo);
        seen.push(track + ":" + activeTrackId(root) + ":" + stateDir(root).endsWith(track));
        await new Promise((resolve) => setImmediate(resolve));
      }
      const { path } = await selectWorkspace(root, "02");
      return path;
    });
  const [a, b] = await Promise.all([operation("alpha", "beta"), operation("beta", "alpha")]);
  assert.ok(seen.every((line) => /^(alpha:alpha|beta:beta):true$/.test(line)), seen.join(" "));
  assert.equal(a, join(root, ".workshop", "tracks", "alpha", "playgrounds", "02"));
  assert.equal(b, join(root, ".workshop", "tracks", "beta", "playgrounds", "02"));
});

test("answers to check questions of shared lessons are shared; own steps keep theirs", async () => {
  const root = await tracksCourse({ files: { "tracks/beta/exercises/04/README.md": "# Beta own step\n\n" + QUESTION.replace("shared-q", "own-q") } });
  await inTrack("alpha", () => updateQuestionProgress(root, "01", "shared-q", { status: "correct", choice: 1 }));
  await inTrack("beta", async () => {
    assert.equal((await readProgress(root)).questions["01"]["shared-q"].status, "correct", "answered in alpha, answered in beta");
    await updateQuestionProgress(root, "04", "own-q", { status: "incorrect", choice: 0 });
    await updateProgress(root, "04", true);
    const progress = await readProgress(root);
    assert.deepEqual(Object.keys(progress.questions).sort(), ["01", "04"]);
    assert.deepEqual(progress.completed, ["04"]);
  });
  await inTrack("alpha", async () => {
    const progress = await readProgress(root);
    assert.deepEqual(Object.keys(progress.questions), ["01"], "the other track's own step is not here");
    assert.deepEqual(progress.completed, [], "completion is per track");
  });
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(root, ".workshop", "progress.json"), "utf8")).questions), ["01"]);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(root, ".workshop", "tracks", "beta", "progress.json"), "utf8")).questions), ["04"]);
});

test("the acceptance run: starters fail and solutions pass, per track", async () => {
  const root = await tracksCourse({ files: { "exercises/03/tracks/alpha/problem/index.mjs": 'export const value = "alpha-3";\n' } });
  const alpha = await inTrack("alpha", () => acceptanceRun(root, ["01", "02", "03"]));
  assert.deepEqual(alpha.map((r) => [r.id, r.problem, r.solution, r.ok]), [["01", "failed", "passed", true], ["02", "failed", "passed", true], ["03", "passed", "passed", false]]);
  assert.match(alpha[2].message, /the starter's tests must fail \(passed\)/);
  const beta = await inTrack("beta", () => acceptanceRun(root, ["01", "02", "04"]));
  assert.ok(beta.every((r) => r.ok));
  assert.equal(await exists(join(root, ".workshop", "tracks", "alpha", "playgrounds")), false, "the run uses disposable copies only");
});

test("the 100-step limit applies to each track, not to the course", async () => {
  const two = (n) => String(n).padStart(2, "0");
  const files = {};
  const step = (prefix, value) => {
    files[prefix + "lab.json"] = { schemaVersion: 1, runtime: "node", title: "Step " + value };
    files[prefix + "README.md"] = "# " + value + "\n";
    files[prefix + "problem/index.mjs"] = "export const value = 'todo';\n";
    files[prefix + "solution/index.mjs"] = `export const value = ${JSON.stringify(value)};\n`;
  };
  for (let n = 0; n < 60; n++) step("exercises/" + two(n) + "/", "shared " + two(n));
  for (const track of ["alpha", "beta"]) for (let n = 60; n < 100; n++) step("tracks/" + track + "/exercises/" + two(n) + "/", track + " " + two(n));
  const all = Array.from({ length: 100 }, (_, n) => two(n));
  const root = await realTree({
    "course.json": {
      schemaVersion: 1,
      title: "Large course",
      tracks: [
        { id: "alpha", title: "Alpha", runtime: "node" },
        { id: "beta", title: "Beta", runtime: "node" },
      ],
      modules: [{ id: "all", title: "All", steps: all }],
    },
    ...files,
  });
  // 60 shared step folders and 40 own per track: 140 steps in the course.
  const folders = (await readdir(join(root, "exercises"))).length + (await readdir(join(root, "tracks", "alpha", "exercises"))).length + (await readdir(join(root, "tracks", "beta", "exercises"))).length;
  assert.equal(folders, 140);
  assert.deepEqual((await validateTrackCourse(root)).errors, []);
  for (const track of ["alpha", "beta"])
    await inTrack(track, async () => {
      const course = await courseConfig(root);
      assert.deepEqual(course.ids, all, "exactly this track's 100 steps");
      assert.deepEqual(course.notInTrack, []);
      assert.equal((await labConfig(root, "99")).title, "Step " + track + " 99", "ID 99 is this track's own step");
      assert.equal((await labConfig(root, "00")).title, "Step shared 00");
      await updateProgress(root, "99", true);
    });
  assert.deepEqual(await allProgress(root), { alpha: { completed: ["99"], total: 100 }, beta: { completed: ["99"], total: 100 } });
  // A 101st ID does not exist: IDs are two digits, per track.
  await writeTree(root, { "tracks/alpha/exercises/100/problem/index.mjs": "", "exercises/100/problem/index.mjs": "" });
  assert.equal(trackMatrix(root).ids.length, 100);
  await inTrack("alpha", async () => {
    assert.equal((await courseConfig(root)).ids.length, 100);
    await assert.rejects(labConfig(root, "100"), /Exercise ID must contain exactly two digits/);
  });
});
async function realTree(files) {
  const root = await tracksCourse();
  await rm(join(root, "exercises"), { recursive: true });
  await rm(join(root, "tracks"), { recursive: true });
  return writeTree(root, files);
}

test("actions, sidecars and indicators are shared or scoped to tracks", async () => {
  const scripts = { record: "x", s: "x" };
  assert.deepEqual(validateOperations({ actions: [{ id: "a", label: "A", script: "record", tracks: ["beta"] }] }, scripts).actions[0].tracks, ["beta"]);
  assert.equal("tracks" in validateOperations({ actions: [{ id: "a", label: "A", script: "record" }] }, scripts).actions[0], false);
  for (const tracks of [[], "beta", ["../x"], ["beta", "beta"], [7], ["Beta"]])
    assert.throws(() => validateOperations({ sidecars: { s: { script: "s", tracks } } }, scripts), /Invalid tracks list in sidecar s/, JSON.stringify(tracks));
  const root = await tracksCourse({
    course: {
      actions: [
        { id: "everyone", label: "Everyone", script: "record" },
        { id: "beta-only", label: "Beta only", script: "record", tracks: ["beta"] },
      ],
      indicators: [
        { path: "shared.marker", message: "Shared cost." },
        { path: "beta.marker", message: "Beta cost.", tracks: ["beta"], level: "danger" },
      ],
      sidecars: { everyone: { script: "record" }, "beta-side": { script: "record", tracks: ["beta"] } },
    },
  });
  const names = (ops) => [ops.actions.map((a) => a.id), ops.sidecars.map((s) => s.name)];
  assert.deepEqual(names(await inTrack("alpha", () => trackOperations(root))), [["everyone"], ["everyone"]]);
  assert.deepEqual(names(await inTrack("beta", () => trackOperations(root))), [["everyone", "beta-only"], ["everyone", "beta-side"]]);
  await inTrack("alpha", () => assert.rejects(startAction(root, "beta-only"), /belongs to another track/));
  // The cost banner is checked in every track and names its owner elsewhere.
  await writeFile(join(root, "beta.marker"), "");
  const banner = async (track) => (await inTrack(track, () => indicatorStatus(root))).indicators.map((i) => i.message);
  assert.deepEqual(await banner("beta"), ["Beta cost."]);
  assert.deepEqual(await banner("alpha"), ["Beta track: Beta cost."]);
  assert.deepEqual(await banner(null), ["Beta track: Beta cost."], "also before a track is chosen");
  // An action runs in the track that started it and receives ICODE_TRACK.
  const run = await inTrack("beta", () => startAction(root, "beta-only"));
  assert.equal(run.track, "beta");
  for (let i = 0; i < 100 && actionRun(run.runId).status === "running"; i++) await sleep(100);
  assert.equal(actionRun(run.runId).status, "passed");
  assert.equal((await readFile(join(root, "record.log"), "utf8")).trim(), "action:beta");
  // A scope that names an undeclared track is an authoring error.
  const broken = await tracksCourse({ course: { actions: [{ id: "x", label: "X", script: "record", tracks: ["gamma"] }] } });
  await assert.rejects(courseOperations(broken), /Unknown track 'gamma' in the tracks list of x/);
});

test("the doctor checks the active track only", async () => {
  const root = await tracksCourse({
    course: {
      tracks: [
        { id: "alpha", title: "Alpha", runtime: "node", doctor: "doctor:alpha" },
        { id: "beta", title: "Beta", runtime: "node", doctor: "doctor:beta", exclude: ["03"] },
        { id: "gamma", title: "Gamma", runtime: "missing-toolchain", steps: ["01"] },
      ],
    },
    files: {
      // A package root that only the beta track uses, with a missing dependency.
      "exercises/02/tracks/beta/problem/package.json": { name: "beta-app", dependencies: { "not-installed-anywhere": "1.0.0" } },
      "tracks/beta/exercises/04/problem/package.json": { name: "beta-own", dependencies: { "also-missing": "1.0.0" } },
    },
  });
  const names = (report) => report.checks.map((c) => c.name);
  const alpha = await inTrack("alpha", () => doctor(root));
  assert.equal(alpha.track, "alpha");
  assert.equal(alpha.ok, true, JSON.stringify(alpha.checks));
  assert.deepEqual(names(alpha).filter((n) => n.startsWith("Runtime")), ["Runtime: node"]);
  assert.equal(names(alpha).some((n) => n.includes("beta")), false, "another track's package roots are not checked");
  assert.deepEqual(alpha.checks.at(-1), { name: "Track checks (doctor:alpha)", ok: true, status: "not-run", script: "doctor:alpha", message: "Not run yet." });
  assert.deepEqual(await inTrack("alpha", () => packageRoots(root)), [""]);
  assert.deepEqual(await inTrack("beta", () => packageRoots(root)), ["", "exercises/02/tracks/beta/problem", "tracks/beta/exercises/04/problem"]);

  const ran = await inTrack("alpha", () => doctor(root, { runScript: true }));
  assert.deepEqual([ran.checks.at(-1).status, ran.checks.at(-1).output.trim()], ["passed", "doctor for alpha"]);

  const beta = await inTrack("beta", () => doctor(root, { runScript: true }));
  assert.equal(beta.ok, false);
  assert.deepEqual(names(beta).filter((n) => n.includes("(")), ["Course dependencies (exercises/02/tracks/beta/problem)", "Course dependencies (tracks/beta/exercises/04/problem)", "Track checks (doctor:beta)"]);
  assert.deepEqual([beta.checks.at(-1).status, beta.checks.at(-1).output.trim()], ["failed", "doctor for beta"]);

  const gamma = await inTrack("gamma", () => doctor(root));
  assert.deepEqual(gamma.checks.filter((c) => !c.ok).map((c) => c.name), ["Runtime: missing-toolchain"]);
  const all = await doctorAllTracks(root);
  assert.deepEqual(Object.entries(all).map(([id, report]) => [id, report.ok]), [["alpha", true], ["beta", false], ["gamma", false]]);
});

test("the access policy is the extension point for entitlements", async (t) => {
  const root = await tracksCourse();
  t.after(() => setTrackAccessPolicy());
  const asked = [];
  setTrackAccessPolicy(({ root: where, track }) => {
    asked.push([where, track.id, track.entitlement]);
    return track.entitlement === "pro" ? "The Beta track needs the pro plan" : true;
  });
  assert.equal(resolveTrack(root, "alpha"), "alpha");
  assert.throws(() => resolveTrack(root, "beta"), (error) => error.code === "TRACK_LOCKED" && error.message === "The Beta track needs the pro plan");
  throwsCode(() => selectTrack(root, "beta"), "TRACK_LOCKED");
  assert.deepEqual(asked.at(-1), [root, "beta", "pro"]);
  assert.throws(() => setTrackAccessPolicy("nope"), TypeError);
  setTrackAccessPolicy();
  assert.equal(resolveTrack(root, "beta"), "beta");
});

test("a course without tracks behaves as before", async () => {
  const root = await nativeCourse();
  assert.deepEqual(courseTracks(root), []);
  assert.equal(resolveTrack(root), null);
  assert.equal(activeTrackId(root), null);
  throwsCode(() => resolveTrack(root, "alpha"), "UNKNOWN_TRACK");
  throwsCode(() => selectTrack(root, "alpha"), "UNKNOWN_TRACK");
  assert.equal(stateDir(root), join(root, ".workshop"));
  // A track context from elsewhere changes nothing for this course.
  await inTrack("alpha", async () => {
    const course = await courseConfig(root);
    assert.deepEqual(Object.keys(course).sort(), ["ids", "modules", "schemaVersion", "title"]);
    assert.deepEqual(course.modules, [{ id: "labs", title: "Labs", steps: ["01", "02"] }]);
    const { path } = await selectWorkspace(root, "01");
    assert.equal(path, join(root, ".workshop", "playgrounds", "01"));
    await updateProgress(root, "01", true);
    const config = await labConfig(root, "01");
    assert.equal("track" in config || "handsOn" in config, false);
    assert.deepEqual(Object.keys(discoverSteps(root)[0]).sort(), ["base", "id", "problem", "solution"]);
    const report = await doctor(root);
    assert.equal("track" in report, false);
    assert.equal(report.checks.some((c) => c.name.startsWith("Runtime")), false);
  });
  assert.deepEqual(JSON.parse(await readFile(join(root, ".workshop", "progress.json"), "utf8")), { completed: ["01"], questions: {} });
  assert.deepEqual((await readdir(join(root, ".workshop"))).sort(), ["playgrounds", "progress.json"]);
  assert.deepEqual(await allProgress(root), {});
  assert.deepEqual((await validateTrackCourse(root)).errors, []);
  // A broken course.json declares no tracks; other code reports the manifest.
  await writeFile(join(root, "course.json"), "{ not json");
  assert.deepEqual(courseTracks(root), []);
});

test("the toolchain check of every track, and a run without the toolchain, name what the track declares", async () => {
  if (!registry.get("fixture-sdk"))
    registry.register({
      id: "fixture-sdk",
      apiVersion: 1,
      detect: async () => [{ level: "error", message: "Fixture SDK unavailable. Install/configure its toolchain before running this lab." }],
      prepare: async () => {},
      run: async () => {
        throw new Error("never runs");
      },
    });
  if (!registry.get("fixture-found"))
    registry.register({ id: "fixture-found", apiVersion: 1, detect: async () => [{ level: "info", message: "Fixture tool available" }], prepare: async () => {}, run: async () => ({ exitCode: 0 }) });
  const need = { tool: "Fixture SDK", minVersion: "9", installUrl: "https://example.com/fixture-sdk" };
  const root = await tracksCourse({
    course: {
      tracks: [
        { id: "alpha", title: "Alpha", runtime: "node", requires: { tool: "Node.js", minVersion: "22" } },
        { id: "beta", title: "Beta", runtime: "fixture-sdk", steps: ["02"], requires: need },
        { id: "gamma", title: "Gamma", runtime: "fixture-sdk", steps: ["02"] },
        { id: "old", title: "Old", runtime: "node", steps: ["01"], requires: { tool: "Node.js", minVersion: "99", installUrl: "https://nodejs.org/en/download" } },
        { id: "unknown", title: "Unknown", runtime: "fixture-found", steps: ["01"], requires: { tool: "Fixture tool", minVersion: "3" } },
        { id: "plain", title: "Plain", runtime: "node", steps: ["01"] },
      ],
    },
    files: {
      "exercises/02/tracks/beta/lab.json": { schemaVersion: 1, entry: "index.mjs" },
      "exercises/02/tracks/gamma/lab.json": { schemaVersion: 1, entry: "index.mjs" },
      "exercises/02/tracks/gamma/problem/index.mjs": "",
      "exercises/02/tracks/gamma/solution/index.mjs": "",
    },
  });
  const checks = await trackToolchains(root);
  assert.deepEqual(Object.keys(checks), ["alpha", "beta", "gamma", "old", "unknown", "plain"]);
  const pick = (check) => [check.state, check.ready, check.tool, check.version, check.minVersion, check.installUrl];
  // Node.js reports its version: compared with minVersion.
  assert.deepEqual(pick(checks.alpha), ["ready", true, "Node.js", process.versions.node, "22", undefined]);
  assert.deepEqual(pick(checks.old), ["too-old", false, "Node.js", process.versions.node, "99", "https://nodejs.org/en/download"]);
  assert.deepEqual(pick(checks.beta), ["missing", false, "Fixture SDK", undefined, "9", need.installUrl]);
  // Found, but no version to compare: never ready.
  assert.deepEqual(pick(checks.unknown), ["unchecked", false, "Fixture tool", undefined, "3", undefined]);
  // Without requires, the tool is the one the adapter names, or the runtime's display name.
  assert.deepEqual(pick(checks.gamma).slice(0, 3), ["missing", false, "Fixture SDK"]);
  assert.deepEqual(pick(checks.plain).slice(0, 3), ["ready", true, "Node.js"]);
  // The sidebar's track checks use the card's words for the track's runtime.
  const runtimeCheck = async (id) => (await inTrack(id, () => doctor(root))).checks.find((c) => c.name.startsWith("Runtime: "));
  assert.deepEqual(await runtimeCheck("beta"), { name: "Runtime: fixture-sdk", ok: false, message: "Needs Fixture SDK 9 or later. Install it from https://example.com/fixture-sdk." });
  assert.deepEqual(await runtimeCheck("old"), { name: "Runtime: node", ok: false, message: "Needs Node.js 99 or later: Found " + process.versions.node + ". Install it from https://nodejs.org/en/download." });
  assert.deepEqual(await runtimeCheck("unknown"), { name: "Runtime: fixture-found", ok: true, message: "Found Fixture tool: Version not checked; this track needs 3 or later." });
  // The check selects nothing and creates nothing.
  assert.equal(selectedTrack(root), null);
  assert.equal(await exists(join(root, ".workshop", "tracks")), false);

  const run = await inTrack("beta", () => testLab(root, "02"));
  assert.equal(run.status, "unavailable");
  assert.equal(run.output, "Fixture SDK unavailable. This track needs Fixture SDK 9 or later. Install it from https://example.com/fixture-sdk, then run the tests again.");
  assert.deepEqual(run.summary.diagnostics.map((item) => [item.tool, item.minVersion, item.installUrl]), [["Fixture SDK", "9", need.installUrl]]);
  const plain = await inTrack("gamma", () => testLab(root, "02"));
  assert.equal(plain.output, "Fixture SDK unavailable. Install/configure its toolchain before running this lab.");
});
