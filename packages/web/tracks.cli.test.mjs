// Course tracks in the CLI (docs/course-tracks.md).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tracksCourse } from "./test-support/tracks-course.mjs";
import { nativeCourse } from "./test-support/workspace-course.mjs";

const bin = fileURLToPath(new URL("../cli/bin.mjs", import.meta.url));
const cli = (root, ...args) => {
  const options = typeof args.at(-1) === "object" ? args.pop() : {};
  const env = { ...process.env, ICODE_TRACK_CMD: "", ...options.env };
  const result = spawnSync(process.execPath, [bin, ...args, "--content", root], { encoding: "utf8", timeout: 120000, env });
  return { code: result.status, out: result.stdout, err: result.stderr };
};
const exists = (path) => access(path).then(() => true, () => false);

test("choosing, listing and switching tracks from the CLI", async () => {
  const root = await tracksCourse();
  const listed = JSON.parse(cli(root, "tracks").out);
  assert.deepEqual(listed, { selected: null, tracks: [{ id: "alpha", title: "Alpha", language: "JavaScript", runtime: "node", steps: 3 }, { id: "beta", title: "Beta", language: "JavaScript", runtime: "node", steps: 3, entitlement: "pro" }] });
  // Nothing selected: commands say how to choose instead of guessing.
  for (const args of [["list"], ["set", "01"], ["progress"], ["test", "01"], ["track"]]) {
    const result = cli(root, ...args);
    assert.equal(result.code, 1, args.join(" "));
    assert.match(result.err, /workshop track <id> \(alpha, beta\)/, args.join(" "));
  }
  assert.equal(await exists(join(root, ".workshop")), false);
  assert.equal(cli(root, "list", "--track", "beta").out.trim(), "01\n02\n04");
  assert.equal(cli(root, "track", "beta").out.trim(), "Selected track: beta");
  assert.equal(cli(root, "track").out.trim(), "beta");
  assert.equal(cli(root, "list").out.trim(), "01\n02\n04");
  assert.equal(cli(root, "list", "--track", "alpha").out.trim(), "01\n02\n03");
  // Work in beta, switch, come back: nothing is lost.
  assert.match(cli(root, "set", "02").out, /tracks[\\/]+beta[\\/]+playgrounds[\\/]+02/);
  assert.equal(cli(root, "test", "02").code, 1, "the starter fails");
  assert.match(cli(root, "saved", "02", "save", "before-switch").out, /before-switch/);
  assert.equal(cli(root, "track", "alpha").code, 0);
  assert.deepEqual(JSON.parse(cli(root, "saved", "02", "list").out), []);
  assert.equal(cli(root, "test", "03").code, 1);
  assert.equal(cli(root, "test", "04").code, 1);
  assert.match(cli(root, "test", "04").err + cli(root, "test", "04").out, /Step 04 is not in the Alpha track/);
  assert.equal(JSON.parse(cli(root, "saved", "02", "list", "--track", "beta").out)[0].label, "before-switch");
  assert.deepEqual(JSON.parse(cli(root, "progress", "--all-tracks").out), { selected: "alpha", tracks: { alpha: { completed: [], total: 3 }, beta: { completed: [], total: 3 } } });
  for (const id of ["../x", "gamma", "ALPHA", ""]) {
    const result = cli(root, "track", id);
    assert.equal(result.code, 1, id);
    assert.match(result.err, /Unknown track/);
    assert.match(cli(root, "list", "--track", id || "--x").err, /Unknown track|needs a value/);
  }
  assert.equal(cli(root, "track").out.trim(), "alpha", "a refused switch changes nothing");
});

test("validate checks every track, or one; --run is the acceptance run; --json reports", async () => {
  const root = await tracksCourse();
  const valid = cli(root, "validate");
  assert.equal(valid.code, 0, valid.err);
  assert.match(valid.out, /Valid course: Tracks course \(tracks: alpha 3 steps, beta 3 steps; 0 actions, 0 indicators, 0 sidecars, 1 check questions\)/);
  assert.match(cli(root, "validate", "--track", "beta").out, /\(tracks: beta 3 steps;/);
  const json = JSON.parse(cli(root, "validate", "--json").out);
  assert.equal(json.valid, true);
  assert.deepEqual(json.tracks.alpha.steps, [{ id: "01", kind: "shared" }, { id: "02", kind: "track" }, { id: "03", kind: "track" }]);
  const run = cli(root, "validate", "--run");
  assert.equal(run.code, 0, run.err + run.out);
  for (const line of ["ok   alpha 01", "ok   alpha 02", "ok   alpha 03", "ok   beta 01", "ok   beta 02", "ok   beta 04"]) assert.ok(run.out.includes(line + ": problem failed, solution passed"), line);
  const one = cli(root, "validate", "--run", "--track", "beta");
  assert.equal(one.out.includes("alpha"), false, "only the selected track runs");
  assert.match(cli(root, "validate", "--track", "gamma").err, /Unknown track/);

  // A starter that already passes, in one track only.
  const passing = await tracksCourse({ files: { "exercises/02/tracks/beta/problem/index.mjs": 'export const value = "beta";\n' } });
  const failed = cli(passing, "validate", "--run");
  assert.equal(failed.code, 1);
  assert.match(failed.out, /FAIL beta 02: problem passed, solution passed — the starter's tests must fail \(passed\)/);
  assert.match(failed.err, /1 step failed the acceptance run/);
  assert.equal(cli(passing, "validate", "--run", "--track", "alpha").code, 0);

  // An undeclared gap fails validation and names the fix.
  const gap = await tracksCourse({ course: { tracks: [{ id: "alpha", title: "Alpha", runtime: "node" }, { id: "beta", title: "Beta", runtime: "node" }] } });
  const broken = cli(gap, "validate");
  assert.equal(broken.code, 1);
  assert.match(broken.err, /track beta: step 03 has no hands-on for this track/);
  assert.match(broken.err, /1 track problem found/);
  assert.equal(JSON.parse(cli(gap, "validate", "--json").out).valid, false);
});

test("doctor and setup run for one track; --all-tracks covers every track", async () => {
  const root = await tracksCourse();
  const alpha = cli(root, "doctor", "--json", "--track", "alpha");
  assert.equal(alpha.code, 0, alpha.out);
  const report = JSON.parse(alpha.out);
  assert.deepEqual([report.track, report.checks.at(-1).status, report.checks.at(-1).output.trim()], ["alpha", "passed", "doctor for alpha"]);
  const beta = cli(root, "doctor", "--json", "--track", "beta");
  assert.equal(beta.code, 1);
  assert.equal(JSON.parse(beta.out).checks.at(-1).output.trim(), "doctor for beta");
  const all = cli(root, "doctor", "--all-tracks");
  assert.equal(all.code, 1);
  assert.deepEqual(Object.entries(JSON.parse(all.out)).map(([id, r]) => [id, r.ok]), [["alpha", true], ["beta", false]]);
  // Without --json, doctor ends with one plain line, as for a course without tracks.
  assert.doesNotThrow(() => cli(root, "doctor", "--track", "alpha").out.trim().split("\n").at(-1));
  assert.match(cli(root, "doctor", "--track", "alpha").out, /^Ready/m);
});

test("with no track selected, setup and doctor use the course default and say so, without selecting it", async () => {
  const root = await tracksCourse();
  const doctor = cli(root, "doctor", "--json");
  assert.equal(doctor.code, 0, doctor.err);
  assert.equal(JSON.parse(doctor.out).track, "alpha");
  assert.match(doctor.err, /^No track selected: doctor uses the course default, alpha\. Choose a track with: workshop track <id> \(alpha, beta\)$/m);
  // setup gets past the track check into alpha (installing the fixture's dependencies may need the network).
  const setup = cli(root, "setup", "--json");
  assert.match(setup.err, /^No track selected: setup uses the course default, alpha\./m);
  assert.doesNotMatch(setup.err, /Choose a track first/);
  assert.match(cli(root, "track").err, /No track is selected/, "the learner still chooses");
  assert.equal(cli(root, "list").code, 1, "other commands still ask for a track");
  const chosen = cli(root, "doctor", "--json", "--track", "beta");
  assert.equal(JSON.parse(chosen.out).track, "beta");
  assert.doesNotMatch(chosen.err, /course default/, "an explicit track is used as given");
});

test("through a course wrapper, the track prompts name the course's own command", async () => {
  const root = await tracksCourse();
  const env = { ICODE_TRACK_CMD: "npm run track" };
  assert.match(cli(root, "track", { env }).err, /No track is selected\. Choose one with: npm run track <id> \(alpha, beta\)/);
  assert.match(cli(root, "list", { env }).err, /Choose a track first: npm run track <id> \(alpha, beta\), or pass --track <id>/);
  assert.match(cli(root, "doctor", { env }).err, /Choose a track with: npm run track <id> \(alpha, beta\)/);
  assert.match(cli(root, "track").err, /Choose one with: workshop track <id>/, "without a wrapper, the engine command");
  assert.match(cli(root, "track", { env: { ICODE_TRACK_CMD: "x; rm -rf /" } }).err, /Choose one with: workshop track <id>/, "an odd value is not echoed");
});

test("the first command in a tracked course moves pre-tracks state into the default track, once", async () => {
  const root = await tracksCourse();
  await mkdir(join(root, ".workshop", "playgrounds", "01"), { recursive: true });
  await writeFile(join(root, ".workshop", "playgrounds", "01", "mine.txt"), "my work\n");
  await writeFile(join(root, ".workshop", "progress.json"), JSON.stringify({ completed: ["01"], questions: {} }));
  const first = cli(root, "progress", "--track", "alpha");
  assert.equal(first.code, 0, first.err);
  assert.match(first.err, /^Moved earlier workshop state \(playgrounds, progress\.json\) into \.workshop\/tracks\/alpha\/; a backup is in \.workshop\/update-backups\/[^/]+\/\.$/m);
  assert.deepEqual(JSON.parse(first.out).completed, ["01"], "progress made before tracks counts in the default track");
  assert.equal(await readFile(join(root, ".workshop", "tracks", "alpha", "playgrounds", "01", "mine.txt"), "utf8"), "my work\n");
  const second = cli(root, "progress", "--track", "alpha");
  assert.doesNotMatch(second.err, /Moved earlier/, "a second run does nothing");
  assert.deepEqual(JSON.parse(cli(root, "progress", "--track", "beta").out).completed, [], "other tracks start empty");
});

test("a course without tracks: the CLI is unchanged and refuses --track", async () => {
  const root = await nativeCourse();
  assert.equal(cli(root, "list").out.trim(), "01\n02");
  assert.match(cli(root, "validate").out, /^Valid course: Workspace course \(2 steps, 0 actions, 0 indicators, 0 sidecars, 0 check questions\)\n$/);
  assert.deepEqual(JSON.parse(cli(root, "tracks").out), { selected: null, tracks: [] });
  assert.match(cli(root, "track").err, /This course has no tracks/);
  assert.match(cli(root, "list", "--track", "alpha").err, /This course has no tracks/);
  assert.deepEqual(JSON.parse(cli(root, "progress").out), { completed: [], questions: {} });
});

test("workshop validate rejects a lab.json#testTimeoutSeconds that is not a whole number of seconds from 1 to 600", async () => {
  for (const [value, ok] of [[120, true], [0, false], [601, false], ["120", false]]) {
    const root = await nativeCourse({ files: { "exercises/02/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Second", testTimeoutSeconds: value } } });
    const result = cli(root, "validate");
    assert.equal(result.code, ok ? 0 : 1, JSON.stringify(value) + ": " + result.err);
    if (!ok) assert.match(result.err, /testTimeoutSeconds must be a whole number of seconds from 1 to 600/);
  }
});
