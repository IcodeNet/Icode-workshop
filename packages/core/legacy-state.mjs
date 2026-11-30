// One-time move of a learner's pre-tracks state into the default track.
// Before tracks, state lived directly in .workshop/ (playgrounds/, saved-playgrounds/, runs/, progress.json).
// In a course with tracks it lives in .workshop/tracks/<track>/. On the first run in a tracked course, state found
// at the old place moves into the default track, so nothing a learner made is silently ignored.
import { cpSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { defaultTrack, findTrack, trackStep } from "./tracks.mjs";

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

/** Pre-tracks state still at the old place: any entry, but progress.json only while it is a link or has `completed`. */
function pending(workshop, name) {
  const entry = lstat(join(workshop, name));
  return Boolean(entry) && (name !== "progress.json" || entry.isSymbolicLink() || legacyProgress(join(workshop, name)));
}

const rel = (workshop, path) => ".workshop" + path.slice(workshop.length).split("\\").join("/");
/**
 * An error as a learner reads it: paths relative to the course, never absolute. File-system errors are described by
 * their code, call and paths; any other message has the course folder taken out.
 */
export function plainError(error, root) {
  const base = resolve(root);
  const show = (path) => {
    const inside = relative(base, resolve(base, String(path)));
    return inside && !inside.startsWith("..") && !isAbsolute(inside) ? inside.split(sep).join("/") : basename(String(path));
  };
  if (error?.syscall) return error.code + " (" + error.syscall + (error.path ? " " + show(error.path) : "") + (error.dest ? " to " + show(error.dest) : "") + ")";
  const message = String(error?.message ?? error);
  return message.split(base + sep).join("").split(base).join(".");
}

const isEmptyDir = (path) => readdirSync(path).length === 0;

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

/** A track's progress.json that records nothing: no completed step and no answer. */
function emptyProgress(path) {
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) return false;
    return Object.entries(data).every(([key, value]) =>
      key === "completed" ? Array.isArray(value) && !value.length : key === "questions" && value && typeof value === "object" && !Object.keys(value).length,
    );
  } catch {
    return false;
  }
}

/** Bounds on what is compared: a seeded starter is small, and anything bigger counts as the learner's. */
const SEEDED_MAX_FILES = 2000;
const SEEDED_MAX_BYTES = 64 * 1024 * 1024;

/**
 * Does the default track's folder hold only what an engine seeds before the learner works in it? That is
 * playgrounds/<step>/ folders in which every file has the same bytes as the same file of that step's starter in the
 * track, and at most a progress.json that records nothing. Anything else (another entry, a symlink, an edited or extra
 * file, a step the track does not have, an unreadable entry) is the learner's state.
 */
function seededOnly(root, trackId, target) {
  const budget = { files: 0, bytes: 0 };
  const sameAsStarter = (dir, starter) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const entry = lstatSync(path);
      if (entry.isDirectory()) {
        if (!sameAsStarter(path, join(starter, name))) return false;
        continue;
      }
      budget.files += 1;
      budget.bytes += entry.size;
      if (budget.files > SEEDED_MAX_FILES || budget.bytes > SEEDED_MAX_BYTES) return false;
      if (!entry.isFile() || !sameFile(path, join(starter, name))) return false;
    }
    return true;
  };
  try {
    const track = findTrack(root, trackId);
    for (const name of readdirSync(target)) {
      const path = join(target, name);
      const entry = lstatSync(path);
      if (name === "progress.json") {
        if (!entry.isFile() || !emptyProgress(path)) return false;
        continue;
      }
      if (name !== "playgrounds" || !entry.isDirectory()) return false;
      for (const id of readdirSync(path)) {
        const playground = join(path, id);
        const step = trackStep(root, track, id);
        if (!step || !lstatSync(playground).isDirectory() || !lstat(step.problem)?.isDirectory()) return false;
        if (!sameAsStarter(playground, step.problem)) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Move one entry with `rename`; across devices, copy and then remove the original once the copy is complete. */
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

/**
 * The migration lock: a folder in .workshop/tracks/ that holds owner.json ({ id, pid }). It is made complete in a
 * folder of its own and renamed into place, so a lock never exists without its owner. A lock whose holder's process
 * has gone, or that is older than LOCK_STALE_MS, is stale and may be reclaimed.
 */
const LOCK = ".migrate.lock";
export const LOCK_STALE_MS = 10 * 60 * 1000;

/** A folder with owner.json in it, made under a temporary name and renamed to `path` in one step. */
function placeOwned(tracksDir, path, token) {
  const temporary = join(tracksDir, LOCK + ".new-" + token.id);
  mkdirSync(temporary);
  try {
    writeFileSync(join(temporary, "owner.json"), JSON.stringify(token), { flag: "wx" });
    renameSync(temporary, path);
    return true;
  } catch (error) {
    if (["EEXIST", "ENOTEMPTY", "ENOTDIR", "EISDIR", "EPERM"].includes(error.code)) return false;
    throw error;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

/**
 * Remove a lock-like folder by renaming it to a unique name first: removed in place, it is empty for a moment, and
 * another process's rename onto an empty folder would replace it.
 */
function discard(tracksDir, path) {
  const gone = join(tracksDir, LOCK + ".gone-" + randomUUID());
  try {
    renameSync(path, gone);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  rmSync(gone, { recursive: true, force: true });
}

/**
 * The owner of a lock-like folder: { id, pid } from its owner.json, or a key made from the folder itself. The folder
 * is looked at before and after owner.json is read, and the two must agree, so a folder replaced meanwhile is never
 * judged by another folder's owner file.
 */
function ownerOf(path) {
  for (let attempt = 0; ; attempt++) {
    const before = lstatSync(path, { bigint: true });
    if (before.isSymbolicLink() || !before.isDirectory()) return { kind: "invalid" };
    let owner = null;
    try {
      const { id, pid } = JSON.parse(readFileSync(join(path, "owner.json"), "utf8"));
      if (typeof id === "string" && /^[0-9a-f-]{36}$/.test(id) && Number.isInteger(pid)) owner = { id, pid };
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR" && !(error instanceof SyntaxError)) throw error;
    }
    const after = lstatSync(path, { bigint: true });
    if (before.ino !== after.ino || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
      if (attempt < 5) continue;
      return { kind: "changing" }; // replaced again and again: treated as held
    }
    const mtimeMs = Number(after.mtimeMs);
    // No owner (a lock made by hand or by an older engine): it is known by its inode and modification time.
    return owner ? { kind: "owned", ...owner, mtimeMs } : { kind: "unowned", id: "unowned-" + after.ino + "-" + after.mtimeNs, mtimeMs };
  }
}

const processGone = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
};
const isStale = (owner, staleMs) => owner.kind !== "changing" && ((owner.kind === "owned" && owner.pid !== process.pid && processGone(owner.pid)) || Date.now() - owner.mtimeMs >= staleMs);

/**
 * Take the lock. Returns the token on success, null when another process holds it (or has finished), or
 * { invalid: true } when .migrate.lock is a symlink or not a folder.
 * A stale lock is reclaimed through a claim named after its owner: only one process can make that claim, and a fresh
 * lock has a different owner, so a process that judged an old lock stale can never take a newer one by mistake.
 */
function acquireLock(tracksDir, staleMs) {
  const lock = join(tracksDir, LOCK);
  const token = { id: randomUUID(), pid: process.pid };
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = lstat(lock);
    if (!existing) {
      try {
        if (placeOwned(tracksDir, lock, token)) return token;
      } catch (error) {
        // ENOENT: another process removed the tracks/ folder it made for its lock, so it has finished: nothing to do.
        if (error.code === "ENOENT") return null;
        throw error;
      }
      continue; // another process placed its lock first: judge that one
    }
    let owner;
    try {
      owner = ownerOf(lock);
    } catch (error) {
      if (error.code === "ENOENT") continue; // released meanwhile: try again
      throw error;
    }
    if (owner.kind === "invalid") return { invalid: true };
    if (!isStale(owner, staleMs)) return null;
    const claim = join(tracksDir, LOCK + ".claim-" + owner.id);
    const claimEntry = lstat(claim);
    if (claimEntry) {
      // A claim whose maker died is removed; whoever finds it does nothing more this time.
      try {
        const stale = ownerOf(claim);
        if (stale.kind !== "invalid" && isStale(stale, staleMs)) discard(tracksDir, claim);
      } catch {
        // gone meanwhile
      }
      return null;
    }
    if (!placeOwned(tracksDir, claim, token)) return null; // another process claimed it first
    try {
      // Still the lock that was judged stale? Its owner cannot change while the claim stands, except by its holder.
      let now;
      try {
        now = ownerOf(lock);
      } catch (error) {
        if (error.code === "ENOENT") continue;
        throw error;
      }
      if (now.id !== owner.id) return null;
      const stale = join(tracksDir, LOCK + ".stale-" + token.id);
      try {
        renameSync(lock, stale);
      } catch (error) {
        if (error.code === "ENOENT") continue;
        throw error;
      }
      if (lstat(stale) && ownerOf(stale).id !== owner.id) {
        // Not the folder that was judged: put it back untouched and do nothing.
        try {
          renameSync(stale, lock);
        } catch {
          // Something took its place meanwhile; its holder finds it gone when it releases.
        }
        return null;
      }
      rmSync(stale, { recursive: true, force: true });
    } finally {
      if (lstat(claim) && ownerOf(claim).id === token.id) discard(tracksDir, claim);
    }
  }
  return null;
}

/** Release the lock only if it is still ours; then remove leftovers of lock folders whose makers are gone. */
function releaseLock(tracksDir, token, staleMs) {
  const lock = join(tracksDir, LOCK);
  try {
    if (ownerOf(lock).id === token.id) {
      const released = join(tracksDir, LOCK + ".released-" + token.id);
      renameSync(lock, released);
      rmSync(released, { recursive: true, force: true });
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  // A reclaimed lock (".stale-") is in its reclaimer's hands for a moment: it goes only once it is old.
  const LEFTOVER_MS = 60 * 1000;
  for (const name of readdirSync(tracksDir)) {
    if (!name.startsWith(LOCK + ".")) continue;
    const path = join(tracksDir, name);
    try {
      const owner = ownerOf(path);
      const old = Date.now() - Number(lstatSync(path).ctimeMs) >= LEFTOVER_MS;
      if (owner.kind !== "invalid" && (old || (!name.startsWith(LOCK + ".stale-") && isStale(owner, staleMs)))) discard(tracksDir, path);
    } catch {
      // gone meanwhile
    }
  }
}

/**
 * Move pre-tracks state into .workshop/tracks/<default>/ when the default track has no state yet (no folder, an empty
 * one, or one holding only untouched starters, which moves into the backup first). Everything goes into a staging folder first, .workshop/tracks/.<track>.migrating-<uuid>, which is then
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
  // Nothing to do (the common case after the first run): no lock, no tracks/ folder created. The course-level
  // progress.json stays after the move, holding only shared answers, so it counts only while it has a `completed` list.
  const staged = tracksEntry?.isDirectory() && readdirSync(tracksDir).some((n) => n.startsWith("." + track + ".migrating-"));
  if (!staged && !LEGACY_STATE.some((name) => pending(workshop, name))) return null;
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
  const token = acquireLock(tracksDir, lockStaleMs);
  if (token?.invalid)
    return "Earlier workshop state was not moved into the " + track + " track: .workshop/tracks/" + LOCK + " is not a folder (a symlink or a file). Remove it and start again; the state is still in .workshop/.";
  if (!token) return null;
  try {
    return migrateLocked(root, { now, rename });
  } finally {
    releaseLock(tracksDir, token, lockStaleMs);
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

  const found = LEGACY_STATE.filter((name) => pending(workshop, name));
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
  const kept = () =>
    [...lines, "Earlier workshop state (" + found.join(", ") + ") is still in .workshop/: the " + track + " track already has its own state in .workshop/tracks/" + track + "/, so nothing was moved or overwritten."].join(" ");
  // A track folder that holds only untouched starters (seeded by an engine that asked for a track before migrating)
  // is no state of the learner's: it is moved into the backup, never deleted, and the move goes ahead.
  const seeded = Boolean(targetEntry?.isDirectory()) && !isEmptyDir(target) && seededOnly(root, track, target);
  if (targetEntry && (!targetEntry.isDirectory() || (!isEmptyDir(target) && !seeded))) return kept();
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
  let where = "a backup is in .workshop/update-backups/" + stamp + "/";

  // The seeded track folder goes into the backup in one rename, and is checked again there: a file written into it
  // meanwhile makes it the learner's state, and it goes back (or stays in the backup when its place is taken).
  if (seeded) {
    const aside = join(backup, "tracks", track);
    mkdirSync(join(backup, "tracks"));
    try {
      moveEntry(target, aside, rename);
    } catch (error) {
      return [...lines, "Earlier workshop state (" + found.join(", ") + ") is still in .workshop/: the starter copies in .workshop/tracks/" + track + "/ could not be set aside (" + plainError(error, root) + "), so nothing was moved or overwritten."].join(" ");
    }
    if (!seededOnly(root, track, aside)) {
      let back = false;
      if (!lstat(target))
        try {
          moveEntry(aside, target, rename);
          back = true;
        } catch {
          // stays in the backup, named below
        }
      return back ? kept() : [...lines, "Earlier workshop state (" + found.join(", ") + ") is still in .workshop/: the " + track + " track gained state while it was checked, and that state is in .workshop/update-backups/" + stamp + "/tracks/" + track + "/. Nothing was overwritten."].join(" ");
    }
    where += " (with the untouched starter copies that were in the track, in tracks/" + track + "/)";
  }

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
      "Earlier workshop state was not moved into the " + track + " track: " + plainError(error, root) + ". " +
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
    print("Earlier workshop state was not moved: " + plainError(error, root) + ". Check .workshop/ and .workshop/update-backups/.");
  }
}
