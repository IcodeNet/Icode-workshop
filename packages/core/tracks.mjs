// Course tracks: parallel paths through one course. This module holds the
// declaration (course.json#tracks), the track context of an operation, the
// selected track, the folder rules and the lab manifest of a step in a track.
// See docs/course-tracks.md.
import { AsyncLocalStorage } from "node:async_hooks";
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, parse, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";

export const TRACK_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
// One folder name on every filesystem: never a Windows device name.
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;
export const MAX_TRACKS = 20;
const STEP_ID = /^[0-9]{2}$/;
const SCRIPT_NAME = /^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,79}$/;
const RUNTIME_ID = /^[a-z][a-z0-9-]{0,63}$/;
const MODULE_ID_MAX = 200;
const ENTITLEMENT = /^[A-Za-z0-9._:-]{1,64}$/;
const UNSAFE_TEXT = /[\p{C}\p{Zl}\p{Zp}]/u;
const TRACK_KEYS = new Set(["id", "title", "description", "runtime", "language", "testScript", "setup", "doctor", "modules", "steps", "exclude", "entitlement", "requires"]);
const REQUIRES_KEYS = new Set(["tool", "minVersion", "installUrl"]);
const MIN_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,19}$/;

export const isTrackId = (value) => typeof value === "string" && TRACK_ID.test(value) && !RESERVED.test(value);
/** An error with a stable `code` (TRACK_REQUIRED, UNKNOWN_TRACK, TRACK_LOCKED, STEP_NOT_IN_TRACK). */
export function trackError(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

const idList = (value, pattern, field, track) => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 100 || value.some((item) => typeof item !== "string" || !pattern(item)) || new Set(value).size !== value.length)
    throw new Error("Invalid " + field + " in track " + track);
  return [...value];
};
const script = (value, field, track) => {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !SCRIPT_NAME.test(value)) throw new Error("Invalid " + field + " script name in track " + track);
  return value;
};

/**
 * The optional toolchain a track needs: `{tool, minVersion?, installUrl?}`.
 * The track chooser and the message of a run that finds no toolchain name it.
 */
function requires(value, track) {
  if (value === undefined) return undefined;
  const fail = () => new Error("Invalid requires in track " + track + ": use {\"tool\", \"minVersion\", \"installUrl\"} with an https installUrl");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw fail();
  for (const key of Object.keys(value)) if (!REQUIRES_KEYS.has(key)) throw fail();
  const { tool, minVersion, installUrl } = value;
  if (typeof tool !== "string" || !tool.trim() || tool.length > 40 || UNSAFE_TEXT.test(tool)) throw fail();
  if (minVersion !== undefined && (typeof minVersion !== "string" || !MIN_VERSION.test(minVersion))) throw fail();
  if (installUrl !== undefined) {
    let url;
    try {
      url = typeof installUrl === "string" && installUrl.length <= 300 && !UNSAFE_TEXT.test(installUrl) ? new URL(installUrl) : null;
    } catch {
      url = null;
    }
    if (!url || url.protocol !== "https:" || url.username || url.password) throw fail();
  }
  return Object.freeze({ tool: tool.trim(), ...(minVersion ? { minVersion } : {}), ...(installUrl ? { installUrl } : {}) });
}
/** What a track needs, in words: ".NET SDK 10 or later". */
export function requirementText(need) {
  return need.tool + (need.minVersion ? " " + need.minVersion + " or later" : "");
}
/**
 * The diagnostics of a run that finds no toolchain, with the error naming the
 * tool, the minimum version and the install link the track declares. Without
 * a declaration the adapter's own diagnostics stand.
 */
export function withInstallAdvice(diagnostics, need) {
  if (!need || !Array.isArray(diagnostics)) return diagnostics;
  const index = diagnostics.findIndex((item) => item?.level === "error");
  if (index < 0) return diagnostics;
  const original = String(diagnostics[index].message ?? "");
  const state = /^.+? is not ready\b/.test(original) ? " is not ready. " : " unavailable. ";
  const message = need.tool + state + "This track needs " + requirementText(need) + "." + (need.installUrl ? " Install it from " + need.installUrl + "," : " Install it,") + " then run the tests again.";
  const advice = { level: "error", message, tool: need.tool, ...(need.minVersion ? { minVersion: need.minVersion } : {}), ...(need.installUrl ? { installUrl: need.installUrl } : {}), detail: original };
  return diagnostics.map((item, i) => (i === index ? advice : item));
}

// The characters the test runner allows in lab.json#testScript, starting with a letter or digit.
const TEST_SCRIPT = /^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,79}$/;
const testScript = (value, track) => {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !TEST_SCRIPT.test(value)) throw new Error("Invalid testScript script name in track " + track);
  return value;
};

/** Validate course.json#tracks. Pure. Returns [] when the course declares none. */
export function validateTracks(list) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || !list.length || list.length > MAX_TRACKS)
    throw new Error("tracks must be a list of 1–" + MAX_TRACKS + " tracks");
  const seen = new Set();
  return list.map((track) => {
    if (!track || typeof track !== "object" || Array.isArray(track)) throw new Error("Invalid track");
    if (!isTrackId(track.id)) throw new Error("Invalid track id: use lower-case letters, digits and hyphens (at most 32 characters)");
    if (seen.has(track.id)) throw new Error("Duplicate track id: " + track.id);
    seen.add(track.id);
    for (const key of Object.keys(track)) if (!TRACK_KEYS.has(key)) throw new Error("Unknown key '" + key + "' in track " + track.id);
    if (typeof track.title !== "string" || !track.title.trim() || track.title.length > 60 || UNSAFE_TEXT.test(track.title))
      throw new Error("Invalid title in track " + track.id);
    if (track.description !== undefined && (typeof track.description !== "string" || track.description.length > 300 || UNSAFE_TEXT.test(track.description)))
      throw new Error("Invalid description in track " + track.id);
    if (typeof track.runtime !== "string" || !RUNTIME_ID.test(track.runtime)) throw new Error("Track " + track.id + " needs a runtime (for example node, python or dotnet)");
    if (track.language !== undefined && (typeof track.language !== "string" || !track.language.trim() || track.language.length > 30 || UNSAFE_TEXT.test(track.language)))
      throw new Error("Invalid language in track " + track.id);
    if (track.entitlement !== undefined && (typeof track.entitlement !== "string" || !ENTITLEMENT.test(track.entitlement)))
      throw new Error("Invalid entitlement in track " + track.id);
    return Object.freeze({
      id: track.id,
      title: track.title,
      description: track.description || "",
      runtime: track.runtime,
      language: track.language === undefined ? undefined : track.language.trim(),
      testScript: testScript(track.testScript, track.id),
      setup: script(track.setup, "setup", track.id),
      doctor: script(track.doctor, "doctor", track.id),
      modules: idList(track.modules, (item) => item.length > 0 && item.length <= MODULE_ID_MAX, "modules", track.id),
      steps: idList(track.steps, (item) => STEP_ID.test(item), "steps", track.id),
      exclude: idList(track.exclude, (item) => STEP_ID.test(item), "exclude", track.id),
      entitlement: track.entitlement,
      ...(track.requires !== undefined ? { requires: requires(track.requires, track.id) } : {}),
    });
  });
}

// ---------- course.json, cached by modification time and size ----------
const manifests = new Map();
const NONE = Object.freeze({ tracks: Object.freeze([]), moduleSteps: new Map(), error: null });
/**
 * The track declaration and the module outline of a course. A missing or
 * unparsable course.json declares no tracks (other code reports the manifest
 * problem); an invalid `tracks` key throws.
 */
export function courseManifest(root) {
  const path = join(resolve(root), "course.json");
  let info;
  try {
    info = statSync(path);
  } catch {
    manifests.delete(path);
    return NONE;
  }
  const stamp = info.mtimeMs + ":" + info.size + ":" + info.ino;
  let entry = manifests.get(path);
  if (!entry || entry.stamp !== stamp) {
    let course;
    try {
      course = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      course = undefined;
    }
    entry = { stamp, tracks: NONE.tracks, moduleSteps: new Map(), error: null };
    if (course && typeof course === "object" && !Array.isArray(course) && course.tracks !== undefined) {
      try {
        entry.tracks = Object.freeze(validateTracks(course.tracks));
      } catch (error) {
        entry.error = error;
      }
      for (const module of Array.isArray(course.modules) ? course.modules : []) {
        if (!module || typeof module.id !== "string") continue;
        const steps = Array.isArray(module.exercises)
          ? module.exercises.flatMap((exercise) => (Array.isArray(exercise?.steps) ? exercise.steps : []))
          : Array.isArray(module.steps)
            ? module.steps
            : [];
        entry.moduleSteps.set(module.id, steps.filter((step) => typeof step === "string"));
      }
    }
    manifests.set(path, entry);
    if (manifests.size > 50) manifests.delete(manifests.keys().next().value);
  }
  if (entry.error) throw entry.error;
  return entry;
}
/** The declared tracks ([] for a course without tracks). */
export const courseTracks = (root) => courseManifest(root).tracks;
export function findTrack(root, id) {
  const track = isTrackId(id) ? courseTracks(root).find((item) => item.id === id) : undefined;
  if (!track) throw trackError("UNKNOWN_TRACK", "Unknown track");
  return track;
}

// ---------- access policy (extension point for platform entitlements) ----------
const allowAll = () => true;
let accessPolicy = allowAll;
/**
 * Install `({root, track}) => true | string`. A string is the reason the
 * track is refused (reported as TRACK_LOCKED). Pass nothing to allow all.
 */
export function setTrackAccessPolicy(policy) {
  if (policy !== undefined && typeof policy !== "function") throw new TypeError("The track access policy must be a function");
  accessPolicy = policy ?? allowAll;
}
function assertAccess(root, track) {
  const verdict = accessPolicy({ root: resolve(root), track });
  if (verdict !== true)
    throw trackError("TRACK_LOCKED", typeof verdict === "string" && verdict ? verdict : "This track is not available", { track: track.id });
  return track;
}

// ---------- the selected track ----------
function hasSymlink(path) {
  let current = parse(path).root;
  for (const part of path.slice(current.length).split(sep)) {
    current = join(current, part);
    try {
      if (lstatSync(current).isSymbolicLink()) return true;
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      return false;
    }
  }
  return false;
}
const selectionPath = (root) => join(resolve(root), ".workshop", "track.json");
/** The learner's selected track id, or null. A stale or invalid file selects nothing. */
export function selectedTrack(root) {
  const tracks = courseTracks(root);
  if (!tracks.length) return null;
  const path = selectionPath(root);
  try {
    if (hasSymlink(path)) return null;
    if (statSync(path).size > 1000) return null;
    const id = JSON.parse(readFileSync(path, "utf8"))?.selected;
    return isTrackId(id) && tracks.some((track) => track.id === id) ? id : null;
  } catch {
    return null;
  }
}
/** Select a track (atomic write of .workshop/track.json). Returns its id. */
export function selectTrack(root, id) {
  const track = assertAccess(root, findTrack(root, id));
  const path = selectionPath(root);
  if (hasSymlink(path)) throw new Error("Symlinks are not supported");
  mkdirSync(join(resolve(root), ".workshop"), { recursive: true });
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temporary, JSON.stringify({ selected: track.id }, null, 2), { flag: "wx" });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
  return track.id;
}

/**
 * The course's default track: the first declared track without an entitlement that the access policy allows,
 * or null. An entitlement-gated track is never a default, whatever the policy says. setup and doctor run in it
 * when nothing is selected; the selection itself stays the learner's choice.
 */
export function defaultTrack(root) {
  for (const track of courseTracks(root)) {
    if (track.entitlement !== undefined) continue;
    try {
      return assertAccess(root, track).id;
    } catch {
      // A locked track is never the default; try the next one.
    }
  }
  return null;
}

// ---------- the track of an operation ----------
const storage = new AsyncLocalStorage();
/**
 * Resolve the track an operation runs in: the one it names, otherwise the
 * selected track. null for a course without tracks, and when nothing is
 * selected (track-dependent work then fails with TRACK_REQUIRED).
 */
export function resolveTrack(root, requested) {
  const tracks = courseTracks(root);
  if (requested !== undefined && requested !== null) {
    if (!tracks.length) throw trackError("UNKNOWN_TRACK", "This course has no tracks");
    return assertAccess(root, findTrack(root, requested)).id;
  }
  if (!tracks.length) return null;
  const selected = selectedTrack(root);
  return selected ? assertAccess(root, findTrack(root, selected)).id : null;
}
/** Run `fn` with `track` (an id from resolveTrack, or null) as the operation's track. */
export const runWithTrack = (track, fn) => storage.run({ track: track ?? null }, fn);
/** For single-purpose processes (the CLI): the rest of the process runs in `track`. */
export const enterTrack = (track) => storage.enterWith({ track: track ?? null });
/**
 * The active track of the current operation: null for a course without
 * tracks, otherwise a declared track. Outside a track context the selected
 * track applies. Throws TRACK_REQUIRED when there is none.
 */
export function activeTrack(root) {
  const tracks = courseTracks(root);
  if (!tracks.length) return null;
  const store = storage.getStore();
  if (store) {
    if (store.track === null) throw trackError("TRACK_REQUIRED", "Choose a track first");
    const track = tracks.find((item) => item.id === store.track);
    if (!track) throw trackError("UNKNOWN_TRACK", "Unknown track");
    return track;
  }
  const selected = selectedTrack(root);
  if (!selected) throw trackError("TRACK_REQUIRED", "Choose a track first");
  return assertAccess(root, findTrack(root, selected));
}
/** The active track id, or null for a course without tracks. */
export const activeTrackId = (root) => activeTrack(root)?.id ?? null;
/** A key for in-memory maps that are per track and step. */
export function trackKey(root, id) {
  const track = activeTrackId(root);
  return track ? track + ":" + id : id;
}
/** Where the active track keeps playgrounds, saved playgrounds, progress and runs. */
export function stateDir(root) {
  const track = activeTrackId(root);
  return track ? join(resolve(root), ".workshop", "tracks", track) : join(resolve(root), ".workshop");
}
/** stateDir relative to the course root, with "/" (for messages and guides). */
export function stateDirName(root) {
  const track = activeTrackId(root);
  return track ? ".workshop/tracks/" + track : ".workshop";
}

// ---------- folder rules ----------
const directories = (path) => {
  try {
    return readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  }
};
const isDirectory = (path) => {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
};
// ---------- the apps layout with tracks ----------
// exercises/NN.<module>/NN.problem.<name> + NN.solution.<name>      shared apps
// exercises/NN.<module>/tracks/<track>/NN.problem.<name> + solution   track hands-on
// tracks/<track>/exercises/NN.<module>/NN.problem.<name> + solution   track-own step
// A step is a module folder name and a step number; step IDs are their order over
// the whole course (at most 99), so a step keeps its ID in every track.
const APPS_MODULE = /^\d+\./;
const APPS_PROBLEM = /^(\d+)\.problem\./;
/** Does the course use the apps layout (workshop.json format "apps")? */
export function isAppsLayout(root) {
  try {
    return JSON.parse(readFileSync(join(resolve(root), "workshop.json"), "utf8")).format === "apps";
  } catch {
    return false;
  }
}
function appPairs(dir, label, list = directories) {
  const children = list(dir).sort((a, b) => a.localeCompare(b));
  return children
    .filter((name) => APPS_PROBLEM.test(name))
    .map((name) => {
      const number = name.split(".")[0];
      const solutions = children.filter((child) => child.startsWith(number + ".solution."));
      if (solutions.length !== 1) throw new Error("Expected exactly one solution for " + label + "/" + name);
      return { number, name, title: name.split(".").slice(2).join(" "), problem: join(dir, name), solution: join(dir, solutions[0]) };
    });
}
/** Every step of an apps-layout course with tracks: ids, where each track finds its apps, and stray track folders. */
// appsIndex is cached per course: an entry is reused while course.json and
// every folder the scan read keep their modification times (adding, removing
// or renaming an app or a module changes its parent folder's time).
const appsCache = new Map();
const mtimeOf = (path) => {
  try {
    const info = statSync(path);
    return info.mtimeMs + ":" + info.ino;
  } catch {
    return "missing";
  }
};
export function appsIndex(root) {
  root = resolve(root);
  const manifest = courseManifest(root);
  const cached = appsCache.get(root);
  if (cached && cached.manifest === manifest && cached.folders.every(([path, stamp]) => mtimeOf(path) === stamp)) return cached.index;
  const visited = [];
  const index = scanApps(root, (path) => {
    visited.push(path);
    return directories(path);
  });
  appsCache.set(root, { manifest, folders: visited.map((path) => [path, mtimeOf(path)]), index });
  if (appsCache.size > 50) appsCache.delete(appsCache.keys().next().value);
  return index;
}
function scanApps(root, directories) {
  const declared = new Set(courseTracks(root).map((track) => track.id));
  const entries = new Map();
  const stray = [];
  const entry = (module, pair) => {
    const key = module + "/" + pair.number;
    if (!entries.has(key)) entries.set(key, { key, module, number: pair.number, sort: [module, pair.name], title: pair.title, shared: null, perTrack: {}, own: {}, sharedModule: false });
    return entries.get(key);
  };
  const place = (pair, base, handsOn) => ({ base, handsOn, problem: pair.problem, solution: pair.solution, title: pair.title });
  for (const module of directories(join(root, "exercises")).filter((name) => APPS_MODULE.test(name))) {
    const dir = join(root, "exercises", module);
    for (const pair of appPairs(dir, module, directories)) Object.assign(entry(module, pair), { shared: place(pair, dir, dir), sharedModule: true });
    for (const track of directories(join(dir, "tracks"))) {
      if (!declared.has(track)) {
        stray.push("exercises/" + module + "/tracks/" + track);
        continue;
      }
      for (const pair of appPairs(join(dir, "tracks", track), module + "/tracks/" + track, directories)) {
        const found = entry(module, pair);
        found.perTrack[track] = place(pair, dir, join(dir, "tracks", track));
        found.sharedModule = true;
      }
    }
  }
  for (const track of directories(join(root, "tracks"))) {
    if (!declared.has(track)) continue; // reported by trackMatrix
    for (const module of directories(join(root, "tracks", track, "exercises")).filter((name) => APPS_MODULE.test(name))) {
      const dir = join(root, "tracks", track, "exercises", module);
      for (const pair of appPairs(dir, "tracks/" + track + "/exercises/" + module, directories)) entry(module, pair).own[track] = place(pair, dir, dir);
    }
  }
  const ordered = [...entries.values()].sort((a, b) => a.sort[0].localeCompare(b.sort[0]) || a.sort[1].localeCompare(b.sort[1]));
  if (ordered.length > 99) throw new Error("The apps layout supports at most 99 mapped steps");
  ordered.forEach((item, index) => (item.id = String(index + 1).padStart(2, "0")));
  const modules = new Map();
  for (const item of ordered) modules.set(item.module, [...(modules.get(item.module) ?? []), item.id]);
  return { entries: ordered, byId: new Map(ordered.map((item) => [item.id, item])), modules, stray };
}
function locateApps(index, track, id) {
  const item = index.byId.get(id);
  if (!item) return null;
  const [kind, where] = item.own[track.id] ? ["own", item.own[track.id]] : item.perTrack[track.id] ? ["track", item.perTrack[track.id]] : item.shared ? ["shared", item.shared] : [null, null];
  if (!kind) return null;
  return { id, track: track.id, kind, apps: true, module: item.module, step: item.number, title: where.title, base: where.base, handsOn: where.handsOn, problem: where.problem, solution: where.solution };
}
/** Module → step ids: course.json#modules, or in the apps layout without them, the module folders. */
function moduleStepsOf(root, index) {
  const { moduleSteps } = courseManifest(root);
  return moduleSteps.size || !index ? moduleSteps : index.modules;
}

/** Does `track` leave `id` out on purpose (modules, steps, exclude)? */
export function trackIncludes(track, id, moduleSteps) {
  if (track.exclude?.includes(id)) return false;
  if (!track.modules && !track.steps) return true;
  if (track.steps?.includes(id)) return true;
  return Boolean(track.modules?.some((module) => moduleSteps.get(module)?.includes(id)));
}
function locate(root, track, id) {
  const own = join(root, "tracks", track.id, "exercises", id);
  if (isDirectory(own))
    return { id, track: track.id, kind: "own", base: own, handsOn: own, problem: join(own, "problem"), solution: join(own, "solution") };
  const base = join(root, "exercises", id);
  const handsOn = join(base, "tracks", track.id);
  if (isDirectory(join(handsOn, "problem")))
    return { id, track: track.id, kind: "track", base, handsOn, problem: join(handsOn, "problem"), solution: join(handsOn, "solution") };
  if (isDirectory(join(base, "problem")))
    return { id, track: track.id, kind: "shared", base, handsOn: base, problem: join(base, "problem"), solution: join(base, "solution") };
  return null;
}
/** The step `id` in `track`, or null when the track does not provide it. */
export function trackStep(root, track, id) {
  root = resolve(root);
  if (!STEP_ID.test(id ?? "")) return null;
  const index = isAppsLayout(root) ? appsIndex(root) : null;
  if (!trackIncludes(track, id, moduleStepsOf(root, index))) return null;
  return index ? locateApps(index, track, id) : locate(root, track, id);
}
/** Ids of the tracks that provide step `id`. */
export function tracksProviding(root, id) {
  return courseTracks(root).filter((track) => trackStep(root, track, id)).map((track) => track.id);
}
/**
 * Everything on disk, for validation and the outline: every step ID of the
 * course, and per track the steps it provides, the ones it leaves out, its
 * gaps and contradictions.
 */
export function trackMatrix(root) {
  root = resolve(root);
  if (isAppsLayout(root)) return appsMatrix(root);
  const { tracks, moduleSteps } = courseManifest(root);
  const declared = new Set(tracks.map((track) => track.id));
  const ids = new Set(directories(join(root, "exercises")).filter((name) => STEP_ID.test(name)));
  const stray = [];
  for (const id of ids)
    for (const name of directories(join(root, "exercises", id, "tracks")))
      if (!declared.has(name)) stray.push("exercises/" + id + "/tracks/" + name);
  for (const name of directories(join(root, "tracks"))) {
    if (!declared.has(name)) {
      stray.push("tracks/" + name);
      continue;
    }
    for (const id of directories(join(root, "tracks", name, "exercises"))) if (STEP_ID.test(id)) ids.add(id);
  }
  const all = [...ids].sort();
  const report = {};
  for (const track of tracks) {
    const steps = [],
      excluded = [],
      gaps = [],
      conflicts = [];
    for (const id of all) {
      const found = locate(root, track, id);
      const own = found?.kind === "own";
      const handsOn = isDirectory(join(root, "exercises", id, "tracks", track.id));
      if (!trackIncludes(track, id, moduleSteps)) {
        excluded.push(id);
        if (own || handsOn) conflicts.push({ id, message: "is left out by the track but has a folder for it" });
        continue;
      }
      if (own && handsOn) conflicts.push({ id, message: "is both a track-own step (tracks/" + track.id + "/exercises/" + id + ") and track hands-on (exercises/" + id + "/tracks/" + track.id + ")" });
      if (found) steps.push(found);
      // A gap: a shared step folder without code for the track, or a step the
      // track lists explicitly (steps, modules). A step that exists only as
      // other tracks' own step, and that the track does not list, is not one.
      else if (isDirectory(join(root, "exercises", id)) || track.steps?.includes(id) || track.modules?.some((module) => moduleSteps.get(module)?.includes(id))) gaps.push(id);
    }
    report[track.id] = { steps, excluded, gaps, conflicts };
  }
  return { ids: all, stray, tracks: report };
}
function appsMatrix(root) {
  const { tracks } = courseManifest(root);
  const declared = new Set(tracks.map((track) => track.id));
  const index = appsIndex(root);
  const moduleSteps = moduleStepsOf(root, index);
  const stray = [...index.stray];
  for (const name of directories(join(root, "tracks"))) if (!declared.has(name)) stray.push("tracks/" + name);
  const report = {};
  for (const track of tracks) {
    const steps = [], excluded = [], gaps = [], conflicts = [];
    for (const item of index.entries) {
      const own = Boolean(item.own[track.id]), handsOn = Boolean(item.perTrack[track.id]);
      if (!trackIncludes(track, item.id, moduleSteps)) {
        excluded.push(item.id);
        if (own || handsOn) conflicts.push({ id: item.id, message: "is left out by the track but has apps for it" });
        continue;
      }
      if (own && handsOn) conflicts.push({ id: item.id, message: "is both a track-own step (tracks/" + track.id + "/exercises/" + item.module + ") and track hands-on (exercises/" + item.module + "/tracks/" + track.id + ")" });
      const found = locateApps(index, track, item.id);
      if (found) steps.push(found);
      else if (item.sharedModule || track.steps?.includes(item.id) || track.modules?.some((module) => moduleSteps.get(module)?.includes(item.id))) gaps.push(item.id);
    }
    report[track.id] = { steps, excluded, gaps, conflicts };
  }
  return { ids: index.entries.map((item) => item.id), stray, tracks: report, apps: index };
}
/** The steps of the active track, in ID order. */
export function trackSteps(root, track) {
  root = resolve(root);
  if (isAppsLayout(root)) {
    const index = appsIndex(root);
    const moduleSteps = moduleStepsOf(root, index);
    return index.entries.filter((item) => trackIncludes(track, item.id, moduleSteps)).map((item) => locateApps(index, track, item.id)).filter(Boolean);
  }
  const { moduleSteps } = courseManifest(root);
  const ids = new Set(directories(join(root, "exercises")).filter((name) => STEP_ID.test(name)));
  for (const id of directories(join(root, "tracks", track.id, "exercises"))) if (STEP_ID.test(id)) ids.add(id);
  const steps = [];
  for (const id of [...ids].sort()) {
    if (!trackIncludes(track, id, moduleSteps)) continue;
    const step = locate(root, track, id);
    if (step) steps.push(step);
  }
  return steps;
}

// ---------- lab manifests ----------
const readManifest = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
    throw error;
  }
};
/**
 * Fields that describe the hands-on project. With track hands-on they come
 * from the track's lab.json only, never from the shared lesson manifest.
 */
export const HANDS_ON_FIELDS = Object.freeze(["runtime", "entry", "testScript", "testArgs", "preview", "app", "browserTests", "cloudEditor", "testTab", "tools", "hooks", "testTimeoutSeconds"]);
/**
 * The raw lab manifest of `step` (from trackStep) in `track`, or undefined
 * when a shared step has none. A shared step uses exercises/NN/lab.json as it
 * is. Track hands-on takes lesson fields from exercises/NN/lab.json and
 * hands-on fields from exercises/NN/tracks/T/lab.json. A track-own step uses
 * its own lab.json. For both, `runtime` defaults to the track's runtime and
 * the test runner to the track's `testScript`.
 */
export function trackLabManifest(step, track) {
  const shared = readManifest(join(step.base, "lab.json"));
  if (step.kind === "shared") return shared;
  const defaults = { runtime: track.runtime, ...(track.testScript ? { testScript: track.testScript, testArgs: [] } : {}) };
  if (step.kind === "own") return { ...defaults, ...(shared ?? {}) };
  const lesson = { ...(shared ?? {}) };
  for (const field of HANDS_ON_FIELDS) delete lesson[field];
  return { ...lesson, ...defaults, ...(readManifest(join(step.handsOn, "lab.json")) ?? {}) };
}
