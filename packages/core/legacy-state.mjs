// One-time move of a learner's pre-tracks state into the default track.
// Before tracks, state lived directly in .workshop/ (playgrounds/, saved-playgrounds/, runs/, progress.json).
// In a course with tracks it lives in .workshop/tracks/<track>/. On the first run in a tracked course, state found
// at the old place moves into the default track, so nothing a learner made is silently ignored.
import { cpSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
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

const rel = (workshop, path) => ".workshop" + path.slice(workshop.length).split("\\").join("/");
const isEmptyDir = (path) => readdirSync(path).length === 0;

/** Move one entry with `rename`; across devices, copy and then remove the original once the copy is complete. */
/** Same bytes, for regular files that are not symlinks. */
function sameFile(a, b) {
  try {
    if (!lstatSync(a).isFile() || !lstatSync(b).isFile()) return false;
    return readFileSync(a).equals(readFileSync(b));
  } catch {
    return false;
  }
}

/** The course-level progress.json keeps only the answers to shared lessons' questions. */
function keepSharedAnswers(workshop) {
  const { questions } = JSON.parse(readFileSync(join(workshop, "progress.json"), "utf8"));
  writeAtomically(join(workshop, "progress.json"), JSON.stringify(questions ? { questions } : {}, null, 2));
}

function moveEntry(from, to, rename) {
  try {
    rename(from, to);
  } catch (error) {
    if (error.code !== "EXDEV") throw error;
    cpSync(from, to, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    rmSync(from, { recursive: true, force: true });
  }
}

/**
 * Put the entries of a staging folder back into .workshop where nothing has taken their place, and remove the
 * staging folder when it ends up empty. A progress.json in staging is a copy (the original never moved): drop it.
 * Returns the names that could not be put back.
 */
function restore(workshop, staging, rename) {
  const stuck = [];
  for (const name of readdirSync(staging)) {
    const from = join(staging, name);
    if (name === "progress.json" && lstat(join(workshop, name))) {
      rmSync(from, { force: true });
      continue;
    }
    if (!LEGACY_STATE.includes(name) || lstat(join(workshop, name))) {
      stuck.push(name);
      continue;
    }
    try {
      moveEntry(from, join(workshop, name), rename);
    } catch {
      stuck.push(name);
    }
  }
  if (!stuck.length) rmSync(staging, { recursive: true, force: true });
  return stuck;
}

/** The migration lock: a folder in .workshop/tracks/, created exclusively. Older than this, it is stale. */
const LOCK = ".migrate.lock";
export const LOCK_STALE_MS = 10 * 60 * 1000;

/** Take the lock, reclaiming a stale one (its holder died). Only one process wins a reclaim: the rename. */
function acquireLock(lock, staleMs) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(lock);
      return true;
    } catch (error) {
      // ENOENT: another process removed the tracks/ folder it made for its lock, so it has finished: nothing to do.
      if (error.code === "ENOENT") return false;
      if (error.code !== "EEXIST") throw error;
    }
    let age;
    try {
      const entry = lstatSync(lock);
      if (entry.isSymbolicLink() || !entry.isDirectory()) return false;
      age = Date.now() - statSync(lock).mtimeMs;
    } catch {
      continue; // released meanwhile: try again
    }
    if (age < staleMs) return false;
    const stale = lock + ".stale-" + randomUUID();
    try {
      renameSync(lock, stale);
    } catch {
      return false; // another process reclaimed it first
    }
    rmSync(stale, { recursive: true, force: true });
  }
  return false;
}

/**
 * Move pre-tracks state into .workshop/tracks/<default>/ when the default track has no state yet (no folder, or an
 * empty one). Everything goes into a staging folder first, .workshop/tracks/.<track>.migrating-<uuid>, which is then
 * renamed into place in one step; on any failure the entries go back. A staging folder left by an interrupted run is
 * put back on the next run before anything else. Never overwrites, refuses symlinks and stays inside .workshop.
 * progress.json is copied, not moved: at course level it keeps the answers to shared lessons' questions, and only
 * its `completed` list (now the track's) is dropped there.
 * Returns one plain line describing what happened, or null when there was nothing to do.
 * `rename` is the rename function to use; tests inject failures through it.
 */
export function migrateLegacyState(root, { now = new Date(), rename = renameSync, lockStaleMs = LOCK_STALE_MS } = {}) {
  const workshop = join(resolve(root), ".workshop");
  const top = lstat(workshop);
  if (!top || top.isSymbolicLink() || !top.isDirectory()) return migrateLocked(root, { now, rename });
  const track = defaultTrack(root);
  if (!track) return null;
  const tracksDir = join(workshop, "tracks");
  const tracksEntry = lstat(tracksDir);
  // Nothing to do (the common case after the first run): no lock, no tracks/ folder created.
  const staged = tracksEntry?.isDirectory() && readdirSync(tracksDir).some((n) => n.startsWith("." + track + ".migrating-"));
  if (!staged && !LEGACY_STATE.some((name) => lstat(join(workshop, name)))) return null;
  if (tracksEntry?.isSymbolicLink()) return migrateLocked(root, { now, rename });
  let madeTracks = false;
  if (!tracksEntry)
    try {
      mkdirSync(tracksDir);
      madeTracks = true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error; // another process made it a moment ago
    }
  // The workbench server, the MCP server and the CLI all migrate at start: one process at a time. The others
  // are quiet no-ops, and a live migration's staging folder is never treated as an interrupted one.
  const lock = join(tracksDir, LOCK);
  if (!acquireLock(lock, lockStaleMs)) return null;
  try {
    return migrateLocked(root, { now, rename });
  } finally {
    rmSync(lock, { recursive: true, force: true });
    // A tracks/ folder made only to hold the lock goes again.
    if (madeTracks)
      try {
        rmdirSync(tracksDir);
      } catch {
        // Not empty (the move happened, or another process holds the lock now): it stays.
      }
  }
}

function migrateLocked(root, { now, rename }) {
  const workshop = join(resolve(root), ".workshop");
  const top = lstat(workshop);
  if (!top) return null;
  const track = defaultTrack(root);
  if (!track) return null;
  const tracksDir = join(workshop, "tracks");
  const target = join(tracksDir, track);
  const backups = join(workshop, "update-backups");
  const refuse = (paths) =>
    "Earlier workshop state was not moved into the " + track + " track: symlinks are not supported (" + paths.map((p) => rel(workshop, p)).join(", ") + "). It is still in .workshop/.";
  if (top.isSymbolicLink()) return refuse([workshop]);
  if (!top.isDirectory()) return null;
  const tracksEntry = lstat(tracksDir);
  if (tracksEntry?.isSymbolicLink()) return refuse([tracksDir]);

  // An interrupted earlier run: put its staged entries back first, so this run starts from the old layout.
  const lines = [];
  if (tracksEntry?.isDirectory())
    for (const name of readdirSync(tracksDir).filter((n) => n.startsWith("." + track + ".migrating-"))) {
      const staging = join(tracksDir, name);
      if (lstat(staging).isSymbolicLink()) return refuse([staging]);
      const stuck = restore(workshop, staging, rename);
      if (stuck.length) return "An unfinished move of earlier workshop state is in " + rel(workshop, staging) + "/ (" + stuck.join(", ") + "); it was not put back because .workshop/ already has those names. Nothing was overwritten.";
      lines.push("Put back earlier workshop state from an unfinished move.");
    }

  const found = LEGACY_STATE.filter((name) => {
    const entry = lstat(join(workshop, name));
    return entry && (name !== "progress.json" || entry.isSymbolicLink() || legacyProgress(join(workshop, name)));
  });
  // A run that stopped after the move but before rewriting the course-level progress.json left the same file in
  // the track: finish that step instead of reporting it as state that did not move.
  if (found.includes("progress.json") && lstat(target)?.isDirectory() && sameFile(join(workshop, "progress.json"), join(target, "progress.json"))) {
    keepSharedAnswers(workshop);
    found.splice(found.indexOf("progress.json"), 1);
    lines.push("Finished moving progress.json into .workshop/tracks/" + track + "/.");
  }
  if (!found.length) return lines.join(" ") || null;
  const targetEntry = lstat(target);
  if (targetEntry?.isSymbolicLink()) return refuse([target]);
  if (targetEntry && (!targetEntry.isDirectory() || !isEmptyDir(target)))
    return [...lines, "Earlier workshop state (" + found.join(", ") + ") is still in .workshop/: the " + track + " track already has its own state in .workshop/tracks/" + track + "/, so nothing was moved or overwritten."].join(" ");
  const linked = [backups, ...found.map((name) => join(workshop, name))].filter((path) => lstat(path)?.isSymbolicLink());
  if (linked.length) return refuse(linked);
  if (lstat(backups) && !lstat(backups).isDirectory()) return "Earlier workshop state was not moved: .workshop/update-backups is not a folder. It is still in .workshop/.";

  // A backup of everything that moves, first, in a new folder of its own.
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const backup = join(backups, stamp);
  if (!lstat(backups)) mkdirSync(backups);
  mkdirSync(backup); // throws if it exists: never overwrite a backup
  if (!lstat(backup).isDirectory() || lstat(backups).isSymbolicLink()) return refuse([backups]);
  for (const name of found) cpSync(join(workshop, name), join(backup, name), { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
  const where = "a backup is in .workshop/update-backups/" + stamp + "/";

  // Stage, then rename the staging folder into place in one step.
  if (!lstat(tracksDir)) mkdirSync(tracksDir);
  const staging = join(tracksDir, "." + track + ".migrating-" + randomUUID());
  mkdirSync(staging);
  try {
    for (const name of found) {
      if (name === "progress.json") cpSync(join(workshop, name), join(staging, name), { errorOnExist: true, force: false });
      else moveEntry(join(workshop, name), join(staging, name), rename);
    }
    if (lstat(target)) {
      if (!isEmptyDir(target)) throw new Error("the " + track + " track gained state during the move");
      rmdirSync(target);
    }
    rename(staging, target);
  } catch (error) {
    const stuck = restore(workshop, staging, rename);
    return [
      ...lines,
      "Earlier workshop state was not moved into the " + track + " track: " + error.message + ". " +
        (stuck.length ? "Some of it (" + stuck.join(", ") + ") is in " + rel(workshop, staging) + "/ and is put back on the next run; " + where + "." : "It is still in .workshop/; " + where + "."),
    ].join(" ");
  }
  if (found.includes("progress.json")) keepSharedAnswers(workshop);
  return [...lines, "Moved earlier workshop state (" + found.join(", ") + ") into .workshop/tracks/" + track + "/; " + where + "."].join(" ");
}

/** For entry points: migrate once and print the line, never failing the command over it. */
export function migrateLegacyStateOnce(root, print = (line) => console.error(line)) {
  try {
    const line = migrateLegacyState(root);
    if (line) print(line);
  } catch (error) {
    print("Earlier workshop state was not moved: " + error.message + ". Check .workshop/ and .workshop/update-backups/.");
  }
}
