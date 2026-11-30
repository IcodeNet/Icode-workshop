import { discoverSteps, hostConfig } from "../core/layout.mjs";
import { APPS_FORMAT } from "../core/apps-layout.mjs";
import { randomUUID } from "node:crypto";
import { readFile, mkdir, writeFile, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { listExercises, validateId } from "../core/index.mjs";
import { assertSafePath } from "./files.mjs";
import { activeTrack, appsIndex, courseTracks, runWithTrack, stateDir, trackMatrix, trackStep } from "../core/tracks.mjs";

const publicTrack = (track) => ({ id: track.id, title: track.title, description: track.description, runtime: track.runtime, ...(track.language ? { language: track.language } : {}), ...(track.entitlement ? { entitlement: track.entitlement } : {}) });
async function stepTitle(root, step) {
  for (const dir of [step.handsOn, step.base])
    try {
      const title = JSON.parse(await readFile(join(dir, "lab.json"), "utf8")).title;
      if (typeof title === "string" && title.trim()) return title.slice(0, 200);
    } catch {}
  return "Exercise " + step.id;
}
/**
 * Track information of the outline (a course with tracks only): the active
 * track, every track, per module the outline including the steps the track
 * does not provide (`allSteps`), and those steps with the tracks that do.
 */
async function withTrack(root, config, universe) {
  const tracks = courseTracks(root);
  if (!tracks.length) return config;
  const track = activeTrack(root);
  const inTrack = new Set(config.ids);
  const narrow = (group) => ({ ...group, allSteps: group.steps, steps: group.steps.filter((id) => inTrack.has(id)) });
  const modules = config.modules.map((module) => ({
    ...narrow(module),
    ...(module.exercises ? { exercises: module.exercises.map(narrow) } : {}),
  }));
  const notInTrack = [];
  for (const id of universe.filter((item) => !inTrack.has(item))) {
    const providers = tracks.map((item) => trackStep(root, item, id)).filter(Boolean);
    notInTrack.push({ id, title: providers[0] ? await stepTitle(root, providers[0]) : "Exercise " + id, tracks: providers.map((step) => step.track) });
  }
  return { ...config, modules, track: publicTrack(track), tracks: tracks.map(publicTrack), notInTrack };
}
export async function courseConfig(root) {
  // Validates course.json#tracks (throws on an invalid declaration). With
  // tracks, modules may name every step of the course, track-own steps too,
  // and a course may have no shared exercises/ folder at all.
  const tracked = courseTracks(root).length > 0;
  const ids = tracked ? await listExercises(root).catch((error) => (error.code === "ENOENT" ? [] : Promise.reject(error))) : await listExercises(root);
  const universe = tracked ? trackMatrix(root).ids : ids;
  let course;
  try {
    course = JSON.parse(await readFile(join(root, "course.json"), "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  // A manifest may declare only operations (actions, indicators, sidecars)
  // and an optional title; module order then falls back to discovery.
  const title =
    course && course.modules === undefined && typeof course.title === "string" && course.title.trim()
      ? course.title
      : undefined;
  if (course && course.modules === undefined) {
    if (course.schemaVersion !== 1) throw new Error("Invalid course manifest");
    course = undefined;
  }
  if (!course && hostConfig(root).format === APPS_FORMAT) {
    // Modules are the module folders; with tracks, every step of the course is in the outline.
    const steps = tracked ? appsIndex(root).entries : discoverSteps(root), groups = new Map();
    for (const step of steps) {
      if (!groups.has(step.module)) groups.set(step.module, { id: step.module, title: step.module.replace(/^\d+\./, "").replaceAll("-", " "), steps: [] });
      groups.get(step.module).steps.push(step.id);
    }
    const outline = {schemaVersion:1, title:title || hostConfig(root).title || "Workshop", modules:[...groups.values()], ids};
    return tracked ? withTrack(root, outline, universe) : outline;
  }
  if (!course)
    return withTrack(
      root,
      {
        schemaVersion: 1,
        title: title || "AI Engineering Labs",
        modules: [{ id: "labs", title: "Labs", steps: universe }],
        ids,
      },
      universe,
    );
  if (
    course.schemaVersion !== 1 ||
    typeof course.title !== "string" ||
    !course.title.trim() ||
    !Array.isArray(course.modules)
  )
    throw new Error("Invalid course manifest");
  const seen = new Set(),
    modules = new Set(),
    numbers = new Set();
  for (const module of course.modules) {
    if (
      !module ||
      typeof module.id !== "string" ||
      !module.id ||
      modules.has(module.id) ||
      typeof module.title !== "string" ||
      (!Array.isArray(module.steps) && !Array.isArray(module.exercises))
    )
      throw new Error("Invalid course module");
    // Optional module number shown to learners: 0, "1", "A1" (see src/ux/step-numbers.js).
    if (module.number !== undefined) {
      const valid = (Number.isInteger(module.number) && module.number >= 0 && module.number <= 9999) || (typeof module.number === "string" && /^[A-Za-z]{0,3}[0-9]{1,4}$/.test(module.number));
      if (!valid) throw new Error(`Invalid module number for ${module.id}: use a whole number or a label such as "A1"`);
      const key = /^[0-9]+$/.test(String(module.number)) ? String(Number(module.number)) : String(module.number).toUpperCase();
      if (numbers.has(key)) throw new Error(`Duplicate module number ${key}`);
      numbers.add(key);
    }
    modules.add(module.id);
    if (module.exercises !== undefined) {
      if (!Array.isArray(module.exercises) || module.steps !== undefined)
        throw new Error("Use either module steps or exercises");
      const exerciseIds = new Set();
      for (const exercise of module.exercises) {
        if (
          !exercise ||
          typeof exercise.id !== "string" ||
          !exercise.id ||
          exerciseIds.has(exercise.id) ||
          typeof exercise.title !== "string" ||
          !Array.isArray(exercise.steps)
        )
          throw new Error("Invalid course exercise");
        exerciseIds.add(exercise.id);
      }
      module.steps = module.exercises.flatMap((exercise) => exercise.steps);
    }
    for (const id of module.steps) {
      validateId(id);
      if (!universe.includes(id) || seen.has(id))
        throw new Error("Unknown or duplicate course step: " + id);
      seen.add(id);
    }
  }
  if (seen.size !== universe.length)
    throw new Error("Every exercise must belong to a course module");
  // Operations and content settings (served validated by
  // /api/content/*) are not part of the course outline.
  const { actions, indicators, sidecars, hooks, savedPlaygrounds, diff, backups, buildOutput, pages, notifications, notificationsFeed, forms, support, community, repository, instructor, product, appType, tracks, ...rest } = course;
  return withTrack(root, { ...rest, ids: [...seen].filter((id) => ids.includes(id)) }, universe);
}
export function validateMedia(media) {
  if (media === undefined) return undefined;
  if (!media || typeof media !== "object")
    throw new Error("Invalid lesson media");
  const safeUrl = (value) => {
    if (typeof value !== "string") throw new Error("Invalid media URL");
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      throw new Error("Invalid media URL");
    return value;
  };
  if (media.transcript !== undefined && typeof media.transcript !== "string")
    throw new Error("Invalid transcript");
  return {
    src: media.src ? safeUrl(media.src) : undefined,
    captions: media.captions ? safeUrl(media.captions) : undefined,
    transcript: media.transcript || "",
  };
}
// Per-question progress (check questions): {step: {question: entry}}.
export const QUESTION_STATUSES = ["correct", "incorrect", "revealed"];
export const QUESTION_MARKS = ["got-it", "review"];
const QUESTION_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const MAX_QUESTIONS_PER_STEP = 200;
function cleanQuestionEntry(entry) {
  if (!entry || typeof entry !== "object" || !QUESTION_STATUSES.includes(entry.status)) return null;
  const out = { status: entry.status };
  if (QUESTION_MARKS.includes(entry.mark)) out.mark = entry.mark;
  if (typeof entry.at === "string" && entry.at.length <= 40 && !Number.isNaN(Date.parse(entry.at))) out.at = entry.at;
  if (Number.isInteger(entry.choice) && entry.choice >= 0 && entry.choice < 10) out.choice = entry.choice;
  return out;
}
/** Saved question progress, keeping only valid entries of known steps. */
export function cleanQuestions(questions, ids) {
  const out = {};
  if (!questions || typeof questions !== "object" || Array.isArray(questions)) return out;
  for (const [step, entries] of Object.entries(questions)) {
    if (!ids.includes(step) || !entries || typeof entries !== "object" || Array.isArray(entries)) continue;
    const kept = {};
    for (const [qid, entry] of Object.entries(entries).slice(0, MAX_QUESTIONS_PER_STEP)) {
      const clean = QUESTION_KEY.test(qid) && cleanQuestionEntry(entry);
      if (clean) kept[qid] = clean;
    }
    if (Object.keys(kept).length) out[step] = kept;
  }
  return out;
}
async function readJsonFile(path) {
  try {
    return JSON.parse(await readFile(await assertSafePath(path), "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    return undefined;
  }
}
/** Ids of the active track's own steps (their lesson belongs to the track). */
async function ownSteps(root) {
  const track = activeTrack(root);
  const own = new Set();
  for (const id of await listExercises(root)) if (trackStep(root, track, id)?.kind === "own") own.add(id);
  return own;
}
export async function readProgress(root) {
  const { ids } = await courseConfig(root);
  const data = await readJsonFile(join(stateDir(root), "progress.json"));
  if (data !== undefined && !Array.isArray(data.completed)) throw new Error("Invalid saved progress");
  const progress = { completed: (data?.completed ?? []).filter((id) => ids.includes(id)), questions: cleanQuestions(data?.questions, ids) };
  if (!courseTracks(root).length) return progress;
  const own = await ownSteps(root);
  const shared = cleanQuestions((await readJsonFile(join(resolve(root), ".workshop", "progress.json")))?.questions, ids.filter((id) => !own.has(id)));
  const questions = {};
  for (const [step, entries] of Object.entries(progress.questions)) if (own.has(step)) questions[step] = entries;
  return { completed: progress.completed, questions: { ...questions, ...shared } };
}
/**
 * Progress of every track: {<track>: {completed, total}}. Empty for a course
 * without tracks. Shaped for per-track progress sync.
 */
export async function allProgress(root) {
  const tracks = {};
  for (const track of courseTracks(root))
    tracks[track.id] = await runWithTrack(track.id, async () => {
      try {
        return { completed: (await readProgress(root)).completed, total: (await courseConfig(root)).ids.length };
      } catch (error) {
        return { completed: [], total: 0, error: error.message };
      }
    });
  return tracks;
}
let queue = Promise.resolve();
async function writeJson(dir, data) {
  const path = await assertSafePath(join(dir, "progress.json"));
  await mkdir(dir, { recursive: true });
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, JSON.stringify(data, null, 2), { flag: "wx" });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
async function writeProgress(root, data) {
  if (!courseTracks(root).length) return writeJson(stateDir(root), data);
  // Answers to questions of shared lessons are stored once, at course level.
  const own = await ownSteps(root);
  const split = { own: {}, shared: {} };
  for (const [step, entries] of Object.entries(data.questions || {})) split[own.has(step) ? "own" : "shared"][step] = entries;
  const shared = await readJsonFile(join(resolve(root), ".workshop", "progress.json"));
  const kept = cleanQuestions(shared?.questions, trackMatrix(root).ids);
  for (const step of (await courseConfig(root)).ids) if (!own.has(step)) delete kept[step];
  const next = { ...kept, ...split.shared };
  // Written only when an answer of a shared lesson changes.
  if (JSON.stringify(next) !== JSON.stringify(cleanQuestions(shared?.questions, trackMatrix(root).ids)))
    await writeJson(join(resolve(root), ".workshop"), { questions: next });
  await writeJson(stateDir(root), { completed: data.completed, questions: split.own });
}
// Every progress write (steps and questions) is serialised here.
function serialised(task) {
  const operation = queue.catch(() => {}).then(task);
  queue = operation;
  return operation;
}
export function updateProgress(root, id, complete) {
  return serialised(async () => {
    validateId(id);
    if (typeof complete !== "boolean" || !(await courseConfig(root)).ids.includes(id))
      throw new Error("Invalid progress update");
    const data = await readProgress(root);
    data.completed = data.completed.filter((item) => item !== id);
    if (complete) data.completed.push(id);
    await writeProgress(root, data);
    return data;
  });
}
/**
 * Record one question's progress. `change` is {status} (after a check or a
 * reveal, set by the server), {mark} (self-marking after a reveal or check)
 * The caller has already checked that the question exists.
 */
export function updateQuestionProgress(root, id, question, change) {
  return serialised(async () => {
    validateId(id);
    if (!QUESTION_KEY.test(String(question ?? ""))) throw new Error("Invalid question id");
    const data = await readProgress(root);
    if (!(await courseConfig(root)).ids.includes(id)) throw new Error("Invalid progress update");
    const step = { ...(data.questions[id] || {}) };
    const at = new Date().toISOString();
    if (change.status !== undefined) {
      if (!QUESTION_STATUSES.includes(change.status)) throw new Error("Invalid question status");
      // A new attempt keeps an earlier self-mark only for revealed answers.
      const mark = change.status === "revealed" ? step[question]?.mark : undefined;
      step[question] = { status: change.status, ...(mark ? { mark } : {}), ...(Number.isInteger(change.choice) ? { choice: change.choice } : {}), at };
    } else if (change.mark !== undefined) {
      if (!QUESTION_MARKS.includes(change.mark)) throw new Error("Invalid question mark");
      if (!step[question]) throw new Error("Check or reveal the answer before marking it");
      step[question] = { ...step[question], mark: change.mark, at };
    } else throw new Error("Invalid question progress update");
    if (Object.keys(step).length > MAX_QUESTIONS_PER_STEP) throw new Error("Too many questions in one step");
    data.questions = { ...data.questions, [id]: step };
    await writeProgress(root, data);
    return data;
  });
}
