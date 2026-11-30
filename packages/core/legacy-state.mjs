// One-time move of a learner's pre-tracks state into the default track.
// Before tracks, state lived directly in .workshop/ (playgrounds/, saved-playgrounds/, runs/, progress.json).
// In a course with tracks it lives in .workshop/tracks/<track>/. On the first run in a tracked course, state found
// at the old place moves into the default track, so nothing a learner made is silently ignored.
import { cpSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { defaultTrack } from "./tracks.mjs";

/** The pre-tracks state entries, relative to .workshop/. */
export const LEGACY_STATE = Object.freeze(["playgrounds", "saved-playgrounds", "runs", "progress.json"]);

const lstat = (path) => {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
};

/** Pre-tracks progress has `completed`; in a tracked course the course-level file holds only shared answers. */
function legacyProgress(path) {
  try {
    return Array.isArray(JSON.parse(readFileSync(path, "utf8"))?.completed);
  } catch {
    return false;
  }
}

function writeAtomically(path, text) {
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temporary, text, { flag: "wx" });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function moveEntry(from, to) {
  try {
    renameSync(from, to);
  } catch (error) {
    if (error.code !== "EXDEV") throw error;
    // Another device: copy, then remove the original only once the copy is complete.
    cpSync(from, to, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    rmSync(from, { recursive: true, force: true });
  }
}

/**
 * Move pre-tracks state into .workshop/tracks/<default>/ when the default track has no state yet. Idempotent:
 * once the track folder exists, nothing happens. Never overwrites, refuses symlinks and stays inside .workshop.
 * progress.json is copied, not moved: at course level it keeps the answers to shared lessons' questions, and only
 * its `completed` list (now the track's) is dropped there.
 * Returns one plain line describing what happened, or null when there was nothing to do.
 */
export function migrateLegacyState(root, { now = new Date() } = {}) {
  const workshop = join(resolve(root), ".workshop");
  const top = lstat(workshop);
  if (!top) return null;
  const track = defaultTrack(root);
  if (!track) return null;
  const tracksDir = join(workshop, "tracks");
  const target = join(tracksDir, track);
  const found = LEGACY_STATE.filter((name) => {
    const entry = lstat(join(workshop, name));
    return entry && (name !== "progress.json" || entry.isSymbolicLink() || legacyProgress(join(workshop, name)));
  });
  if (!found.length || lstat(target)) return null;
  const linked = [workshop, tracksDir, ...found.map((name) => join(workshop, name))].filter((path) => lstat(path)?.isSymbolicLink());
  if (!top.isDirectory() || linked.length)
    return "Earlier workshop state was not moved into the " + track + " track: " + (linked.length ? "symlinks are not supported (" + linked.map((p) => p.slice(workshop.length + 1) || ".workshop").join(", ") + ")" : ".workshop is not a folder") + ".";

  // A backup of everything that moves, first.
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const backup = join(workshop, "update-backups", stamp);
  mkdirSync(join(workshop, "update-backups"), { recursive: true });
  mkdirSync(backup); // throws if it exists: never overwrite a backup
  for (const name of found) cpSync(join(workshop, name), join(backup, name), { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });

  mkdirSync(tracksDir, { recursive: true });
  try {
    mkdirSync(target); // exclusive: if another process made it first, its state wins and nothing moves
  } catch (error) {
    if (error.code === "EEXIST") return null;
    throw error;
  }
  for (const name of found) {
    const from = join(workshop, name);
    const to = join(target, name);
    if (name !== "progress.json") moveEntry(from, to);
    else {
      cpSync(from, to, { errorOnExist: true, force: false });
      const { questions } = JSON.parse(readFileSync(from, "utf8"));
      writeAtomically(from, JSON.stringify(questions ? { questions } : {}, null, 2));
    }
  }
  return "Moved earlier workshop state (" + found.join(", ") + ") into .workshop/tracks/" + track + "/; a backup is in .workshop/update-backups/" + stamp + "/.";
}

/** For entry points: migrate once and print the line, never failing the command over it. */
export function migrateLegacyStateOnce(root, print = (line) => console.error(line)) {
  try {
    const line = migrateLegacyState(root);
    if (line) print(line);
  } catch (error) {
    print("Earlier workshop state was not moved: " + error.message + ". It is still in .workshop/.");
  }
}
