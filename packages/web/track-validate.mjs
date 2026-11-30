// Authoring validation for courses with tracks, and the author acceptance run
// (starters fail, solutions pass). Used by `workshop validate`. The structure
// check reads the folders only; the acceptance run runs tests in disposable copies.
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { hostConfig } from "../core/layout.mjs";
import { courseManifest, trackLabManifest, trackMatrix } from "../core/tracks.mjs";
import { registry, testLab } from "./runtime.mjs";
import { executionWorkspace } from "./variants.mjs";
import { isQuestionLessonFile } from "./files.mjs";

const SKIP = new Set(["node_modules", "__pycache__", "target", "bin", "obj"]);
const EDITOR_LIMIT = 100000;
const ENTRY = /^[a-zA-Z0-9_/-]+\.[a-zA-Z0-9]+$/;
const isTestFile = (runtime, path) => {
  const name = path.split("/").at(-1);
  return runtime === "python" ? /^test_.*\.py$|^.*_test\.py$/.test(name) : /(?:^test.*|.*\.test|.*\.spec|.*Tests?)\.[a-zA-Z0-9]+$/.test(name);
};
// The files the workbench lists for a project folder (the same rules as listFiles).
async function filesOf(dir) {
  const files = [];
  async function walk(path, prefix) {
    for (const item of await readdir(path, { withFileTypes: true })) {
      if (item.name.startsWith(".") || /\.(sqlite|db)(-wal|-shm)?$/.test(item.name) || SKIP.has(item.name)) continue;
      if (item.isSymbolicLink()) throw new Error(prefix + item.name + " is a symlink");
      if (!prefix && item.isFile() && isQuestionLessonFile(join(path, item.name), item.name)) continue;
      if (item.isDirectory()) await walk(join(path, item.name), prefix + item.name + "/");
      else if (item.isFile()) files.push(prefix + item.name);
      if (files.length > 1000) throw new Error("project exceeds 1000 files");
    }
  }
  await walk(dir, "");
  return files.sort();
}
const isDirectory = async (path) => {
  try {
    return (await lstat(path)).isDirectory();
  } catch {
    return false;
  }
};
const defaultEntry = (runtime) => (runtime === "python" ? "main.py" : runtime === "node" ? "index.mjs" : undefined);

/** Problem/solution parity of one step: both folders, the entry in both, the same test files. */
async function stepParity(step, track, errors, where) {
  let manifest;
  try {
    // Apps-layout steps are apps: no lab.json and no fixed entry file.
    manifest = step.apps ? { runtime: "node", entry: null } : trackLabManifest(step, track) ?? { runtime: "node", entry: "index.mjs" };
  } catch (error) {
    errors.push(where + "lab.json is not valid JSON (" + error.message + ")");
    return;
  }
  const runtime = manifest.runtime;
  if (typeof runtime !== "string" || !registry.get(runtime)) {
    errors.push(where + "no runtime adapter is registered for '" + runtime + "'");
    return;
  }
  const entry = step.apps ? null : manifest.entry || defaultEntry(runtime);
  if (!step.apps && (!entry || !ENTRY.test(entry) || entry.split("/").includes(".."))) {
    errors.push(where + (entry ? "invalid entry file " + entry : "lab.json needs an entry file for runtime " + runtime));
    return;
  }
  const files = {};
  for (const variant of ["problem", "solution"]) {
    if (!(await isDirectory(step[variant]))) {
      errors.push(where + "the " + variant + " folder is missing");
      return;
    }
    try {
      files[variant] = await filesOf(step[variant]);
    } catch (error) {
      errors.push(where + variant + ": " + error.message);
      return;
    }
    if (entry && !files[variant].includes(entry)) errors.push(where + "missing entry " + entry + " in " + variant);
    if (step.apps && track.testScript) {
      let pkg = {};
      try {
        pkg = JSON.parse(await readFile(join(step[variant], "package.json"), "utf8"));
      } catch {}
      if (!Object.hasOwn(pkg.scripts ?? {}, track.testScript)) errors.push(where + "the " + variant + " app's package.json has no '" + track.testScript + "' script (the track's testScript)");
    }
    // The editor opens every listed file: the same size and text rules as readProjectFile.
    for (const name of files[variant]) {
      const path = join(step[variant], ...name.split("/"));
      if ((await lstat(path)).size > EDITOR_LIMIT) errors.push(where + variant + "/" + name + " exceeds the editor limit (100000 bytes)");
      else if ((await readFile(path, "utf8")).includes("\0")) errors.push(where + variant + "/" + name + " is a binary file, which the editor cannot open");
    }
  }
  const tests = (variant) => files[variant].filter((name) => isTestFile(runtime, name));
  const [problem, solution] = [tests("problem"), tests("solution")];
  if (problem.join("\n") !== solution.join("\n"))
    errors.push(where + "problem and solution hold different test files (" + (problem.join(", ") || "none") + " vs " + (solution.join(", ") || "none") + ")");
}

/**
 * Structure of a course with tracks: declaration, folders, references, gaps
 * and problem/solution parity in every track. Returns {errors, report}, with
 * report null for a course without tracks; never throws for an authoring
 * mistake. `only` limits the parity checks to one track.
 */
export async function validateTrackCourse(root, { only } = {}) {
  root = resolve(root);
  const errors = [];
  let manifest;
  try {
    manifest = courseManifest(root);
  } catch (error) {
    return { errors: [error.message], report: null };
  }
  const { tracks, moduleSteps } = manifest;
  if (!tracks.length) return { errors, report: null };
  if (only !== undefined && !tracks.some((track) => track.id === only)) return { errors: ["Unknown track: " + only], report: null };
  let format;
  try {
    format = hostConfig(root).format;
  } catch (error) {
    return { errors: [error.message], report: null };
  }
  let matrix;
  try {
    matrix = trackMatrix(root);
  } catch (error) {
    return { errors: [error.message], report: null };
  }
  let scripts = {};
  try {
    scripts = JSON.parse(await readFile(join(root, "package.json"), "utf8")).scripts ?? {};
  } catch {}
  for (const path of matrix.stray) errors.push(path + " is not a declared track (declare it in course.json#tracks or remove the folder)");
  const provided = new Set();
  const report = {};
  for (const track of tracks) {
    const info = matrix.tracks[track.id];
    const where = "track " + track.id + ": ";
    if (!registry.get(track.runtime)) errors.push(where + "no runtime adapter is registered for '" + track.runtime + "'");
    // In the apps layout a track's testScript runs in each app, so each app's package.json must have it (below).
    for (const field of matrix.apps ? ["setup", "doctor"] : ["setup", "doctor", "testScript"])
      if (track[field] && !Object.hasOwn(scripts, track[field])) errors.push(where + field + " uses script '" + track[field] + "' which is not in package.json");
    for (const module of track.modules ?? []) if (!(moduleSteps.size ? moduleSteps : matrix.apps?.modules ?? moduleSteps).has(module)) errors.push(where + "modules names '" + module + "', which is not a module of the course");
    for (const field of ["steps", "exclude"])
      for (const id of track[field] ?? []) if (!matrix.ids.includes(id)) errors.push(where + field + " names step " + id + ", which does not exist");
    for (const id of info.gaps) {
      const item = matrix.apps?.byId.get(id);
      errors.push(
        item
          ? where + "step " + id + " (" + item.module + " " + item.number + ") has no apps for this track. Add exercises/" + item.module + "/tracks/" + track.id + "/" + item.number + ".problem.<name> and its solution, add shared apps in exercises/" + item.module + ", or list " + id + " in the track's exclude."
          : where + "step " + id + " has no hands-on for this track. Add exercises/" + id + "/tracks/" + track.id + "/problem and solution, add a shared exercises/" + id + "/problem and solution, or list " + id + " in the track's exclude.",
      );
    }
    for (const conflict of info.conflicts) errors.push(where + "step " + conflict.id + " " + conflict.message);
    if (!info.steps.length) errors.push(where + "has no steps");
    for (const step of info.steps) provided.add(step.id);
    report[track.id] = {
      title: track.title,
      ...(track.language ? { language: track.language } : {}),
      runtime: track.runtime,
      steps: info.steps.map((step) => ({ id: step.id, kind: step.kind })),
      excluded: info.excluded,
      gaps: info.gaps,
    };
    if (only && only !== track.id) continue;
    for (const step of info.steps) await stepParity(step, track, errors, where + "step " + step.id + ": ");
  }
  for (const id of matrix.ids) if (!provided.has(id)) errors.push("step " + id + " is not in any track");
  return { errors, report };
}

/**
 * Author acceptance run for the active track (or a course without tracks):
 * the problem's tests must fail and the solution's must pass, in disposable
 * copies. Returns one entry per step: {id, problem, solution, ok, message}.
 */
export async function acceptanceRun(root, ids, { emit } = {}) {
  const results = [];
  for (const id of ids) {
    const outcome = { id, ok: true };
    for (const variant of ["problem", "solution"]) {
      const workspace = await executionWorkspace(root, id, variant);
      try {
        const result = await testLab(root, id, { workspaceRoot: workspace.path });
        outcome[variant] = result.summary.status;
      } catch (error) {
        outcome[variant] = "error";
        outcome.message = error.message;
      } finally {
        await workspace.cleanup();
      }
    }
    if (outcome.problem !== "failed") {
      outcome.ok = false;
      outcome.message = (outcome.message ? outcome.message + "; " : "") + "the starter's tests must fail (" + outcome.problem + ")";
    }
    if (outcome.solution !== "passed") {
      outcome.ok = false;
      outcome.message = (outcome.message ? outcome.message + "; " : "") + "the solution's tests must pass (" + outcome.solution + ")";
    }
    emit?.(outcome);
    results.push(outcome);
  }
  return results;
}
