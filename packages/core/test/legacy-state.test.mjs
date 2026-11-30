import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, rmSync, lstatSync, utimesSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { LOCK_STALE_MS, migrateLegacyState, migrateLegacyStateOnce } from "../legacy-state.mjs";

const NOW = new Date("2026-11-30T09:15:00.000Z");
const STAMP = "2026-11-30T09-15-00-000Z";
const track = (id, extra = {}) => ({ id, title: id, runtime: "node", ...extra });
const write = (root, path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const read = (root, path) => readFileSync(join(root, path), "utf8");
function course(tracks = [track("alpha"), track("beta")]) {
  const root = mkdtempSync(join(tmpdir(), "icode-legacy-"));
  write(root, "course.json", JSON.stringify({ schemaVersion: 1, title: "C", ...(tracks ? { tracks } : {}), modules: [] }));
  return root;
}
const PROGRESS = { completed: ["01"], questions: { "01": [{ id: "q1", answer: 2 }] } };
function legacy(root) {
  write(root, ".workshop/playgrounds/01/index.js", "my work\n");
  write(root, ".workshop/saved-playgrounds/01/s1/meta.json", '{"label":"before"}');
  write(root, ".workshop/runs/r1/out.txt", "run\n");
  write(root, ".workshop/progress.json", JSON.stringify(PROGRESS));
}

test("pre-tracks state moves into the default track, with a backup, and one line says so", () => {
  const root = course();
  legacy(root);
  const line = migrateLegacyState(root, { now: NOW });
  assert.equal(line, "Moved earlier workshop state (playgrounds, saved-playgrounds, runs, progress.json) into .workshop/tracks/alpha/; a backup is in .workshop/update-backups/" + STAMP + "/.");
  assert.equal(read(root, ".workshop/tracks/alpha/playgrounds/01/index.js"), "my work\n");
  assert.equal(read(root, ".workshop/tracks/alpha/saved-playgrounds/01/s1/meta.json"), '{"label":"before"}');
  assert.equal(read(root, ".workshop/tracks/alpha/runs/r1/out.txt"), "run\n");
  assert.deepEqual(JSON.parse(read(root, ".workshop/tracks/alpha/progress.json")), PROGRESS);
  for (const name of ["playgrounds", "saved-playgrounds", "runs"]) assert.equal(existsSync(join(root, ".workshop", name)), false, name + " moved, not copied");
  // The course-level file keeps the answers to shared lessons; the completed list is the track's now.
  assert.deepEqual(JSON.parse(read(root, ".workshop/progress.json")), { questions: PROGRESS.questions });
  const backup = ".workshop/update-backups/" + STAMP;
  assert.deepEqual(readdirSync(join(root, backup)).sort(), ["playgrounds", "progress.json", "runs", "saved-playgrounds"]);
  assert.equal(read(root, backup + "/playgrounds/01/index.js"), "my work\n");
  assert.deepEqual(JSON.parse(read(root, backup + "/progress.json")), PROGRESS);
  assert.equal(existsSync(join(root, ".workshop/tracks/beta")), false);
});

test("a second run does nothing", () => {
  const root = course();
  legacy(root);
  assert.ok(migrateLegacyState(root, { now: NOW }));
  assert.equal(migrateLegacyState(root, { now: new Date("2026-12-01T00:00:00Z") }), null);
  assert.deepEqual(readdirSync(join(root, ".workshop/update-backups")), [STAMP], "no second backup");
  assert.equal(read(root, ".workshop/tracks/alpha/playgrounds/01/index.js"), "my work\n");
});

test("existing state in the default track is never overwritten, and the old state stays where it is", () => {
  const root = course();
  legacy(root);
  write(root, ".workshop/tracks/alpha/progress.json", '{"completed":["02"]}');
  assert.equal(
    migrateLegacyState(root, { now: NOW }),
    "Earlier workshop state (playgrounds, saved-playgrounds, runs, progress.json) is still in .workshop/: the alpha track already has its own state in .workshop/tracks/alpha/, so nothing was moved or overwritten.",
  );
  assert.equal(read(root, ".workshop/tracks/alpha/progress.json"), '{"completed":["02"]}');
  assert.equal(read(root, ".workshop/playgrounds/01/index.js"), "my work\n");
  assert.deepEqual(JSON.parse(read(root, ".workshop/progress.json")), PROGRESS);
  assert.equal(existsSync(join(root, ".workshop/update-backups")), false);
});

test("nothing to do: no .workshop, no tracks, only a tracked course's shared answers, or no ungated track", () => {
  assert.equal(migrateLegacyState(course(), { now: NOW }), null, "no .workshop");
  const untracked = course(null);
  legacy(untracked);
  assert.equal(migrateLegacyState(untracked, { now: NOW }), null, "a course without tracks keeps .workshop/ as it is");
  assert.equal(read(untracked, ".workshop/playgrounds/01/index.js"), "my work\n");
  const shared = course();
  write(shared, ".workshop/progress.json", JSON.stringify({ questions: PROGRESS.questions }));
  assert.equal(migrateLegacyState(shared, { now: NOW }), null, "course-level shared answers are not pre-tracks state");
  const gated = course([track("pro", { entitlement: "pro.plan" })]);
  legacy(gated);
  assert.equal(migrateLegacyState(gated, { now: NOW }), null, "no default track, nothing moves");
});

test("the default track skips an entitlement-gated first track", () => {
  const root = course([track("pro", { entitlement: "pro.plan" }), track("free")]);
  legacy(root);
  assert.match(migrateLegacyState(root, { now: NOW }), /into \.workshop\/tracks\/free\//);
  assert.equal(read(root, ".workshop/tracks/free/playgrounds/01/index.js"), "my work\n");
});

test("symlinks are refused: nothing moves and nothing outside .workshop is touched", (t) => {
  const root = course();
  legacy(root);
  const outside = mkdtempSync(join(tmpdir(), "icode-outside-"));
  write(outside, "secret.txt", "outside\n");
  try {
    symlinkSync(outside, join(root, ".workshop/linked"), "dir");
  } catch {
    return t.skip("symlinks are not available here");
  }
  // runs/ is replaced by a link that points outside the course.
  renameSync(join(root, ".workshop/runs"), join(root, ".workshop/runs-real"));
  renameSync(join(root, ".workshop/linked"), join(root, ".workshop/runs"));
  const line = migrateLegacyState(root, { now: NOW });
  assert.equal(line, "Earlier workshop state was not moved into the alpha track: symlinks are not supported (.workshop/runs). It is still in .workshop/.");
  assert.ok(lstatSync(join(root, ".workshop/runs")).isSymbolicLink());
  assert.equal(read(root, ".workshop/playgrounds/01/index.js"), "my work\n");
  assert.equal(existsSync(join(root, ".workshop/tracks")), false);
  assert.equal(existsSync(join(root, ".workshop/update-backups")), false);
  assert.deepEqual(readdirSync(outside), ["secret.txt"]);
});

/** A rename that fails on the listed calls (1-based) and renames normally otherwise. */
function failingRename(...failOn) {
  let calls = 0;
  return (from, to) => {
    calls++;
    if (failOn.includes(calls)) throw Object.assign(new Error("injected rename failure"), { code: "EIO" });
    renameSync(from, to);
  };
}
const legacyIntact = (root) => {
  assert.equal(read(root, ".workshop/playgrounds/01/index.js"), "my work\n");
  assert.equal(read(root, ".workshop/saved-playgrounds/01/s1/meta.json"), '{"label":"before"}');
  assert.equal(read(root, ".workshop/runs/r1/out.txt"), "run\n");
  assert.deepEqual(JSON.parse(read(root, ".workshop/progress.json")), PROGRESS);
};
const stagingFolders = (root) => (existsSync(join(root, ".workshop/tracks")) ? readdirSync(join(root, ".workshop/tracks")).filter((n) => n.includes(".migrating-")) : []);

test("a rename failing mid-move puts everything back, says so truthfully, and the next run completes the move", () => {
  const root = course();
  legacy(root);
  const line = migrateLegacyState(root, { now: NOW, rename: failingRename(2) });
  assert.equal(line, "Earlier workshop state was not moved into the alpha track: injected rename failure. It is still in .workshop/; a backup is in .workshop/update-backups/" + STAMP + "/.");
  legacyIntact(root);
  assert.equal(existsSync(join(root, ".workshop/tracks/alpha")), false);
  assert.deepEqual(stagingFolders(root), [], "the staging folder is removed");
  assert.match(migrateLegacyState(root, { now: new Date("2026-12-01T00:00:00Z") }), /^Moved earlier workshop state/, "a later run is not skipped");
  assert.equal(read(root, ".workshop/tracks/alpha/playgrounds/01/index.js"), "my work\n");
});

test("the final rename into place failing puts everything back too", () => {
  const root = course();
  legacy(root);
  // Calls 1–3 stage playgrounds, saved-playgrounds and runs; call 4 renames the staging folder into place.
  assert.match(migrateLegacyState(root, { now: NOW, rename: failingRename(4) }), /injected rename failure\. It is still in \.workshop\//);
  legacyIntact(root);
  assert.equal(existsSync(join(root, ".workshop/tracks/alpha")), false);
  assert.deepEqual(stagingFolders(root), []);
});

test("when putting back fails too, the line names the staging folder, and the next run recovers it before moving", () => {
  const root = course();
  legacy(root);
  // Call 2 fails the move of saved-playgrounds; call 3 fails putting playgrounds back.
  const line = migrateLegacyState(root, { now: NOW, rename: failingRename(2, 3) });
  const [staging] = stagingFolders(root);
  assert.ok(staging, "the unfinished move is kept, not lost");
  assert.equal(line, "Earlier workshop state was not moved into the alpha track: injected rename failure. Some of it (playgrounds) is in .workshop/tracks/" + staging + "/ and is put back on the next run; a backup is in .workshop/update-backups/" + STAMP + "/.");
  assert.doesNotMatch(line, /still in \.workshop\//, "never claims everything is still in .workshop when it is not");
  assert.equal(existsSync(join(root, ".workshop/playgrounds")), false);
  const next = migrateLegacyState(root, { now: new Date("2026-12-01T00:00:00Z") });
  assert.match(next, /^Put back earlier workshop state from an unfinished move\. Moved earlier workshop state \(playgrounds, saved-playgrounds, runs, progress\.json\) into \.workshop\/tracks\/alpha\//);
  assert.deepEqual(stagingFolders(root), []);
  assert.equal(read(root, ".workshop/tracks/alpha/playgrounds/01/index.js"), "my work\n");
  assert.equal(read(root, ".workshop/tracks/alpha/runs/r1/out.txt"), "run\n");
});

test("an empty default-track folder counts as no state: the move happens", () => {
  const root = course();
  legacy(root);
  mkdirSync(join(root, ".workshop/tracks/alpha"), { recursive: true });
  assert.match(migrateLegacyState(root, { now: NOW }), /^Moved earlier workshop state .* into \.workshop\/tracks\/alpha\//);
  assert.equal(read(root, ".workshop/tracks/alpha/playgrounds/01/index.js"), "my work\n");
});

test("a default-track folder with content is never overwritten, and the line says where the old state is", () => {
  const root = course();
  legacy(root);
  write(root, ".workshop/tracks/alpha/playgrounds/01/index.js", "newer work\n");
  const line = migrateLegacyState(root, { now: NOW });
  assert.match(line, /^Earlier workshop state \(playgrounds, saved-playgrounds, runs, progress\.json\) is still in \.workshop\/: the alpha track already has its own state/);
  assert.equal(read(root, ".workshop/tracks/alpha/playgrounds/01/index.js"), "newer work\n");
  legacyIntact(root);
  assert.equal(existsSync(join(root, ".workshop/update-backups")), false);
  assert.equal(migrateLegacyState(root, { now: NOW }), line, "said again on the next run while the old state is there");
});

// A track folder seeded by an engine that asked for a track before migrating: untouched copies of the starter.
const STARTER = { "index.js": "export const answer = undefined;\n", "lib/util.js": "export const util = 1;\n" };
function seeded(root) {
  for (const [name, text] of Object.entries(STARTER)) {
    write(root, "exercises/01/problem/" + name, text);
    write(root, ".workshop/tracks/alpha/playgrounds/01/" + name, text);
  }
}

test("a track folder holding only untouched starters is set aside in the backup, and the move happens", () => {
  const root = course();
  legacy(root);
  seeded(root);
  const line = migrateLegacyState(root, { now: NOW });
  assert.equal(
    line,
    "Moved earlier workshop state (playgrounds, saved-playgrounds, runs, progress.json) into .workshop/tracks/alpha/; a backup is in .workshop/update-backups/" + STAMP + "/ (with the untouched starter copies that were in the track, in tracks/alpha/).",
  );
  assert.equal(read(root, ".workshop/tracks/alpha/playgrounds/01/index.js"), "my work\n");
  assert.deepEqual(JSON.parse(read(root, ".workshop/tracks/alpha/progress.json")), PROGRESS);
  assert.equal(existsSync(join(root, ".workshop/tracks/alpha/playgrounds/01/lib")), false, "the learner's playground, not a mix");
  // The starter copies are kept, not deleted.
  const aside = ".workshop/update-backups/" + STAMP + "/tracks/alpha/playgrounds/01/";
  for (const [name, text] of Object.entries(STARTER)) assert.equal(read(root, aside + name), text);
  assert.equal(read(root, ".workshop/update-backups/" + STAMP + "/playgrounds/01/index.js"), "my work\n");
  assert.deepEqual(stagingFolders(root), []);
  assert.deepEqual(readdirSync(join(root, ".workshop/tracks")), ["alpha"], "no lock or leftovers");
  assert.equal(migrateLegacyState(root, { now: new Date("2026-12-01T00:00:00Z") }), null, "a second run does nothing");
});

test("untouched starters with a progress.json that records nothing count as no state too", () => {
  const root = course();
  legacy(root);
  seeded(root);
  write(root, ".workshop/tracks/alpha/progress.json", JSON.stringify({ completed: [], questions: {} }));
  assert.match(migrateLegacyState(root, { now: NOW }), /^Moved earlier workshop state .* into \.workshop\/tracks\/alpha\/; .*untouched starter copies/);
  assert.deepEqual(JSON.parse(read(root, ".workshop/tracks/alpha/progress.json")), PROGRESS);
  assert.deepEqual(JSON.parse(read(root, ".workshop/update-backups/" + STAMP + "/tracks/alpha/progress.json")), { completed: [], questions: {} });
});

const refusesWith = (prepare, check) => () => {
  const root = course();
  legacy(root);
  seeded(root);
  prepare(root);
  assert.match(migrateLegacyState(root, { now: NOW }), /^Earlier workshop state \(playgrounds, saved-playgrounds, runs, progress\.json\) is still in \.workshop\/: the alpha track already has its own state in \.workshop\/tracks\/alpha\/, so nothing was moved or overwritten\.$/);
  legacyIntact(root);
  assert.equal(existsSync(join(root, ".workshop/update-backups")), false, "nothing set aside");
  check(root);
};

test(
  "a track folder with an edit to a starter is the learner's state: nothing moves",
  refusesWith(
    (root) => write(root, ".workshop/tracks/alpha/playgrounds/01/index.js", "export const answer = 42;\n"),
    (root) => assert.equal(read(root, ".workshop/tracks/alpha/playgrounds/01/index.js"), "export const answer = 42;\n"),
  ),
);

test(
  "a track folder with progress is the learner's state: nothing moves",
  refusesWith(
    (root) => write(root, ".workshop/tracks/alpha/progress.json", '{"completed":["01"]}'),
    (root) => assert.equal(read(root, ".workshop/tracks/alpha/progress.json"), '{"completed":["01"]}'),
  ),
);

test(
  "a track folder with an answer recorded, an extra file, another entry or an unknown step is the learner's state",
  () => {
    const cases = [
      [".workshop/tracks/alpha/progress.json", '{"completed":[],"questions":{"01":[{"id":"q1","answer":1}]}}'],
      [".workshop/tracks/alpha/playgrounds/01/notes.md", "mine\n"],
      [".workshop/tracks/alpha/saved-playgrounds/01/s1/meta.json", "{}"],
      [".workshop/tracks/alpha/playgrounds/02/index.js", "export const answer = undefined;\n"],
    ];
    for (const [path, text] of cases)
      refusesWith(
        (root) => write(root, path, text),
        (root) => assert.equal(read(root, path), text),
      )();
  },
);

test("a symlink in a seeded track folder is the learner's state: nothing moves", (t) => {
  const probe = course();
  try {
    symlinkSync("index.js", join(probe, "link"));
  } catch {
    return t.skip("symlinks are not available here");
  }
  refusesWith(
    (root) => symlinkSync("../../../../exercises/01/problem/index.js", join(root, ".workshop/tracks/alpha/playgrounds/01/linked.js")),
    (root) => assert.ok(lstatSync(join(root, ".workshop/tracks/alpha/playgrounds/01/linked.js")).isSymbolicLink()),
  )();
});

test("a file written into the seeded folder while it is set aside sends it back, and nothing else moves", () => {
  const root = course();
  legacy(root);
  seeded(root);
  let calls = 0;
  // The first rename sets the seeded folder aside; a learner's save lands in it just before.
  const rename = (from, to) => {
    if (++calls === 1) writeFileSync(join(from, "playgrounds/01/index.js"), "saved meanwhile\n");
    renameSync(from, to);
  };
  assert.match(migrateLegacyState(root, { now: NOW, rename }), /is still in \.workshop\/: the alpha track already has its own state .* nothing was moved or overwritten\.$/);
  assert.equal(read(root, ".workshop/tracks/alpha/playgrounds/01/index.js"), "saved meanwhile\n");
  assert.equal(read(root, ".workshop/tracks/alpha/playgrounds/01/lib/util.js"), STARTER["lib/util.js"]);
  legacyIntact(root);
  assert.equal(existsSync(join(root, ".workshop/update-backups/" + STAMP + "/tracks/alpha")), false, "put back, not left in the backup");
});

test("when setting the seeded folder aside fails, nothing moves", () => {
  const root = course();
  legacy(root);
  seeded(root);
  const line = migrateLegacyState(root, { now: NOW, rename: failingRename(1) });
  assert.equal(line, "Earlier workshop state (playgrounds, saved-playgrounds, runs, progress.json) is still in .workshop/: the starter copies in .workshop/tracks/alpha/ could not be set aside (injected rename failure), so nothing was moved or overwritten.");
  legacyIntact(root);
  for (const [name, text] of Object.entries(STARTER)) assert.equal(read(root, ".workshop/tracks/alpha/playgrounds/01/" + name), text);
});

test("a later failure after the seeded folder is set aside keeps the starters in the backup and the old state in place; the next run moves", () => {
  const root = course();
  legacy(root);
  seeded(root);
  // Call 1 sets the seeded folder aside; calls 2–4 stage; call 5 renames the staging folder into place.
  assert.match(migrateLegacyState(root, { now: NOW, rename: failingRename(5) }), /injected rename failure\. It is still in \.workshop\/; a backup is in .*untouched starter copies/);
  legacyIntact(root);
  for (const [name, text] of Object.entries(STARTER)) assert.equal(read(root, ".workshop/update-backups/" + STAMP + "/tracks/alpha/playgrounds/01/" + name), text);
  assert.equal(existsSync(join(root, ".workshop/tracks/alpha")), false);
  assert.match(migrateLegacyState(root, { now: new Date("2026-12-01T00:00:00Z") }), /^Moved earlier workshop state/);
  assert.equal(read(root, ".workshop/tracks/alpha/playgrounds/01/index.js"), "my work\n");
});

test("a symlinked update-backups is refused, so the backup never lands outside .workshop", (t) => {
  const root = course();
  legacy(root);
  const outside = mkdtempSync(join(tmpdir(), "icode-outside-backups-"));
  try {
    symlinkSync(outside, join(root, ".workshop/update-backups"), "dir");
  } catch {
    return t.skip("symlinks are not available here");
  }
  assert.equal(migrateLegacyState(root, { now: NOW }), "Earlier workshop state was not moved into the alpha track: symlinks are not supported (.workshop/update-backups). It is still in .workshop/.");
  assert.deepEqual(readdirSync(outside), [], "nothing written outside .workshop");
  legacyIntact(root);
  assert.equal(existsSync(join(root, ".workshop/tracks")), false);
});

test("a live lock makes another process a quiet no-op that never touches the live staging folder", () => {
  const root = course();
  legacy(root);
  mkdirSync(join(root, ".workshop/tracks/.migrate.lock"), { recursive: true });
  // The lock holder's staging folder, half filled.
  write(root, ".workshop/tracks/.alpha.migrating-live/playgrounds/02/index.js", "moving now\n");
  assert.equal(migrateLegacyState(root, { now: new Date() }), null);
  assert.equal(read(root, ".workshop/tracks/.alpha.migrating-live/playgrounds/02/index.js"), "moving now\n");
  legacyIntact(root);
  assert.ok(existsSync(join(root, ".workshop/tracks/.migrate.lock")), "someone else's lock is left alone");
  assert.equal(existsSync(join(root, ".workshop/update-backups")), false);
});

test("a stale lock (its holder died) is reclaimed, its staging folder recovered, and the move completes", () => {
  const root = course();
  legacy(root);
  const lock = join(root, ".workshop/tracks/.migrate.lock");
  mkdirSync(lock, { recursive: true });
  const old = new Date(Date.now() - LOCK_STALE_MS - 60_000);
  utimesSync(lock, old, old);
  // The dead run had staged runs/ before it stopped.
  mkdirSync(join(root, ".workshop/tracks/.alpha.migrating-dead"));
  renameSync(join(root, ".workshop/runs"), join(root, ".workshop/tracks/.alpha.migrating-dead/runs"));
  const line = migrateLegacyState(root, { now: NOW });
  assert.match(line, /^Put back earlier workshop state from an unfinished move\. Moved earlier workshop state \(playgrounds, saved-playgrounds, runs, progress\.json\) into \.workshop\/tracks\/alpha\//);
  assert.equal(read(root, ".workshop/tracks/alpha/runs/r1/out.txt"), "run\n");
  assert.deepEqual(readdirSync(join(root, ".workshop/tracks")), ["alpha"], "lock and staging folders are gone");
});

test("processes racing: exactly one moves the state, the others are quiet no-ops", async () => {
  const root = course();
  legacy(root);
  for (let i = 0; i < 40; i++) write(root, ".workshop/playgrounds/" + String(i).padStart(2, "0") + "/x.txt", String(i));
  const module = new URL("../legacy-state.mjs", import.meta.url).href;
  const start = Date.now() + 1500;
  // Each process waits for the same start time; the slow rename keeps the winner busy while the other one runs.
  const script = `
    const { renameSync } = await import("node:fs");
    const { migrateLegacyState } = await import(${JSON.stringify(module)});
    while (Date.now() < ${start}) {}
    const slow = (a, b) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150); renameSync(a, b); };
    console.log(JSON.stringify(migrateLegacyState(process.argv[1], { rename: slow })));`;
  const run = () => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script, root], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    return once(child, "close").then(([code]) => ({ code, line: JSON.parse(out.trim().split("\n").at(-1)) }));
  };
  const results = await Promise.all([run(), run(), run()]);
  assert.deepEqual(results.map((r) => r.code), [0, 0, 0]);
  const lines = results.map((r) => r.line);
  assert.equal(lines.filter((l) => l === null).length, 2, JSON.stringify(lines));
  assert.equal(lines.filter((l) => typeof l === "string" && l.startsWith("Moved earlier workshop state")).length, 1, JSON.stringify(lines));
  assert.equal(readdirSync(join(root, ".workshop/tracks/alpha/playgrounds")).length, 40, "01 and the 39 added steps");
  assert.deepEqual(readdirSync(join(root, ".workshop/tracks")), ["alpha"], "no lock or staging folder is left");
  assert.equal(readdirSync(join(root, ".workshop/update-backups")).length, 1, "one backup");
  assert.equal(migrateLegacyState(root), null);
});

test("a run that stopped after the move but before rewriting progress.json is finished by the next run", () => {
  const root = course();
  legacy(root);
  // The state just after the final rename: everything is in the track, and the course-level file is untouched.
  mkdirSync(join(root, ".workshop/tracks/alpha"), { recursive: true });
  for (const name of ["playgrounds", "saved-playgrounds", "runs"]) renameSync(join(root, ".workshop", name), join(root, ".workshop/tracks/alpha", name));
  cpSync(join(root, ".workshop/progress.json"), join(root, ".workshop/tracks/alpha/progress.json"));
  assert.equal(migrateLegacyState(root, { now: NOW }), "Finished moving progress.json into .workshop/tracks/alpha/.");
  assert.deepEqual(JSON.parse(read(root, ".workshop/progress.json")), { questions: PROGRESS.questions });
  assert.deepEqual(JSON.parse(read(root, ".workshop/tracks/alpha/progress.json")), PROGRESS);
  assert.equal(migrateLegacyState(root, { now: NOW }), null, "and then nothing is left to do");
  // A track that has moved on keeps its own progress: the course-level file is then reported, never overwritten.
  const other = course();
  legacy(other);
  write(other, ".workshop/tracks/alpha/progress.json", '{"completed":["01","02"]}');
  for (const name of ["playgrounds", "saved-playgrounds", "runs"]) rmSync(join(other, ".workshop", name), { recursive: true });
  assert.match(migrateLegacyState(other, { now: NOW }), /^Earlier workshop state \(progress\.json\) is still in \.workshop\//);
});

/** A pid that belonged to a process that has exited. */
const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid;
const ownedLock = (root, pid, age = 0) => {
  const lock = join(root, ".workshop/tracks/.migrate.lock");
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "owner.json"), JSON.stringify({ id: "0b6f1c1e-6f1e-4c8e-9a49-3a4b2a0f7d11", pid }));
  if (age) utimesSync(lock, new Date(Date.now() - age), new Date(Date.now() - age));
  return lock;
};

test("a lock whose holder's process is gone is reclaimed at once, not after ten minutes", () => {
  const root = course();
  legacy(root);
  ownedLock(root, deadPid());
  assert.match(
    migrateLegacyState(root, { now: NOW }),
    /^Moved earlier workshop state \(playgrounds, saved-playgrounds, runs, progress\.json\) into \.workshop\/tracks\/alpha\//,
  );
  assert.deepEqual(readdirSync(join(root, ".workshop/tracks")), ["alpha"], "the old lock is gone and the new one released");
});

test("a fresh lock held by a live process is left alone, even when its owner file names this process's parent", () => {
  const root = course();
  legacy(root);
  const lock = ownedLock(root, process.ppid);
  assert.equal(migrateLegacyState(root, { now: NOW }), null);
  assert.ok(existsSync(join(lock, "owner.json")));
  legacyIntact(root);
  // Older than the stale limit, it is reclaimed even though the pid is alive (the pid may belong to another program now).
  utimesSync(lock, new Date(Date.now() - LOCK_STALE_MS - 1000), new Date(Date.now() - LOCK_STALE_MS - 1000));
  assert.match(migrateLegacyState(root, { now: NOW }), /^Moved earlier workshop state/);
});

test("a symlinked .migrate.lock is reported in one line, and nothing moves", (t) => {
  const root = course();
  legacy(root);
  const outside = mkdtempSync(join(tmpdir(), "icode-outside-lock-"));
  mkdirSync(join(root, ".workshop/tracks"));
  try {
    symlinkSync(outside, join(root, ".workshop/tracks/.migrate.lock"), "dir");
  } catch {
    return t.skip("symlinks are not available here");
  }
  const line = migrateLegacyState(root, { now: NOW });
  assert.equal(
    line,
    "Earlier workshop state was not moved into the alpha track: .workshop/tracks/.migrate.lock is not a folder (a symlink or a file). Remove it and start again; the state is still in .workshop/.",
  );
  assert.equal(migrateLegacyState(root, { now: NOW }), line, "said again on every start until it is fixed");
  legacyIntact(root);
  assert.deepEqual(readdirSync(outside), [], "nothing written through the link");
  assert.deepEqual(readdirSync(join(root, ".workshop/tracks")), [".migrate.lock"]);
});

test("learner-facing lines never show absolute paths", () => {
  const root = course();
  legacy(root);
  // A real file-system error, whose message names absolute paths.
  const rename = (from, to) => renameSync(from + ".missing", to);
  const line = migrateLegacyState(root, { now: NOW, rename });
  assert.match(
    line,
    /^Earlier workshop state was not moved into the alpha track: ENOENT \(rename \.workshop\/playgrounds\.missing to \.workshop\/tracks\/\.alpha\.migrating-[0-9a-f-]+\/playgrounds\)\./,
  );
  assert.ok(!line.includes(root), line);
  const printed = [];
  writeFileSync(join(root, "course.json"), "{ not json");
  migrateLegacyStateOnce(root, (l) => printed.push(l));
  for (const l of printed) assert.ok(!l.includes(root), l);
});

/**
 * Real processes racing over a stale lock and a dead staging folder. Workers stay up across iterations and start
 * each one together when its go file appears, so many iterations run with 3 to 6 processes at once.
 */
test("racing processes over a stale lock and a dead staging folder: one move, one line, one backup, nothing left", { timeout: 300_000 }, async () => {
  const iterations = Number(process.env.LEGACY_RACE_ITERATIONS ?? 25);
  const module = new URL("../legacy-state.mjs", import.meta.url).href;
  const base = mkdtempSync(join(tmpdir(), "icode-race-"));
  const worker = `
    const { existsSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { migrateLegacyState } = await import(${JSON.stringify(module)});
    const [base, n] = process.argv.slice(1);
    for (let i = 0; i < Number(n); i++) {
      const go = join(base, "go-" + i);
      while (!existsSync(go)) {}
      const root = readFileSync(go, "utf8");
      process.stdout.write(JSON.stringify({ i, line: migrateLegacyState(root) }) + "\\n");
    }`;
  for (const processes of [3, 4, 5, 6]) {
    const round = join(base, String(processes));
    mkdirSync(round);
    const results = Array.from({ length: iterations }, () => []);
    const waiting = new Map();
    const spawned = [];
    const children = Array.from({ length: processes }, () => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", worker, round, String(iterations)], { stdio: ["ignore", "pipe", "pipe"] });
      spawned.push(child);
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => {
        out += d;
        let at;
        while ((at = out.indexOf("\n")) >= 0) {
          const { i, line } = JSON.parse(out.slice(0, at));
          out = out.slice(at + 1);
          results[i].push(line);
          if (results[i].length === processes) waiting.get(i)?.();
        }
      });
      child.stderr.on("data", (d) => (err += d));
      return once(child, "close").then(([code]) => {
        // A worker that stops early would leave the iteration waiting forever: fail it with what it said.
        if (code !== 0 || err) for (const [, settle] of waiting) settle(new Error("a worker exited with " + code + ": " + err));
        return { code, err };
      });
    });
    try {
      for (let i = 0; i < iterations; i++) {
        const root = course();
        legacy(root);
        for (let n = 0; n < 20; n++) write(root, ".workshop/playgrounds/" + String(n + 10) + "/x.txt", String(n));
        // A stale lock: a dead holder's (every other iteration) or an old one without an owner file.
        if (i % 2) ownedLock(root, deadPid());
        else {
          mkdirSync(join(root, ".workshop/tracks/.migrate.lock"), {
            recursive: true,
          });
          const old = new Date(Date.now() - LOCK_STALE_MS - 60_000);
          utimesSync(join(root, ".workshop/tracks/.migrate.lock"), old, old);
        }
        // The dead run had staged runs/ before it stopped.
        mkdirSync(join(root, ".workshop/tracks/.alpha.migrating-dead"));
        renameSync(join(root, ".workshop/runs"), join(root, ".workshop/tracks/.alpha.migrating-dead/runs"));
        const done = new Promise((resolve) => waiting.set(i, resolve));
        writeFileSync(join(round, "go-" + i + ".tmp"), root);
        renameSync(join(round, "go-" + i + ".tmp"), join(round, "go-" + i));
        const failure = await done;
        if (failure) throw failure;
        const lines = results[i];
        const where = processes + " processes, iteration " + i + ": " + JSON.stringify(lines);
        assert.equal(lines.filter((l) => l === null).length, processes - 1, where);
        assert.equal(
          lines.filter(
            (l) =>
              typeof l === "string" &&
              /^Put back earlier workshop state from an unfinished move\. Moved earlier workshop state \(playgrounds, saved-playgrounds, runs, progress\.json\)/.test(
                l,
              ),
          ).length,
          1,
          where,
        );
        assert.deepEqual(readdirSync(join(root, ".workshop/tracks")), ["alpha"], "no lock, claim or staging folder is left: " + where);
        assert.equal(readdirSync(join(root, ".workshop/update-backups")).length, 1, "one backup: " + where);
        const [backup] = readdirSync(join(root, ".workshop/update-backups"));
        assert.equal(readdirSync(join(root, ".workshop/update-backups", backup, "playgrounds")).length, 21, "a complete backup: " + where);
        assert.equal(readdirSync(join(root, ".workshop/tracks/alpha/playgrounds")).length, 21, where);
        assert.equal(read(root, ".workshop/tracks/alpha/runs/r1/out.txt"), "run\n", where);
        assert.deepEqual(readdirSync(join(root, ".workshop")).sort(), ["progress.json", "tracks", "update-backups"], where);
        rmSync(root, { recursive: true, force: true });
      }
    } catch (error) {
      for (const child of spawned) child.kill();
      throw error;
    }
    for (const { code, err } of await Promise.all(children)) {
      assert.equal(code, 0);
      assert.equal(err, "", "no stderr");
    }
  }
  rmSync(base, { recursive: true, force: true });
});
