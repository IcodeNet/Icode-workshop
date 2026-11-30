import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { migrateLegacyState } from "../legacy-state.mjs";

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
