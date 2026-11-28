import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, cp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  courseConfig,
  readProgress,
  updateProgress,
  validateMedia,
} from "./course.mjs";
import {
  selectWorkspace,
  replaceWorkspace,
  listBackups,
} from "./workspaces.mjs";
import { writeProjectFile, readProjectFile } from "./files.mjs";
import { executionWorkspace } from "./variants.mjs";
import { testLab } from "./runtime.mjs";
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "icode-course-"));
  await cp("examples", root, {
    recursive: true,
    filter: (path) => !path.includes(".workshop"),
  });
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
test("course ordering is validated; progress persists across reads and concurrent changes", async (t) => {
  const root = await fixture(t);
  assert.deepEqual((await courseConfig(root)).ids, ["01", "02", "03", "04", "05"]);
  await Promise.all([
    updateProgress(root, "01", true),
    updateProgress(root, "02", true),
  ]);
  assert.deepEqual((await readProgress(root)).completed, ["01", "02"]);
  await updateProgress(root, "01", false);
  assert.deepEqual((await readProgress(root)).completed, ["02"]);
  await assert.rejects(updateProgress(root, "99", true));
  await writeFile(
    join(root, "course.json"),
    JSON.stringify({
      schemaVersion: 1,
      title: "Broken",
      modules: [{ id: "m", title: "M", steps: ["01", "01"] }],
    }),
  );
  await assert.rejects(courseConfig(root), /duplicate/);
});
test("module numbers are optional, and validated when present", async (t) => {
  const root = await fixture(t);
  // Every step belongs to a module: the ones a case leaves out go in a last, unnumbered one.
  const write = (modules) => {
    const listed = new Set(modules.flatMap((m) => m.steps));
    const rest = ["01", "02", "03", "04", "05"].filter((id) => !listed.has(id));
    return writeFile(join(root, "course.json"), JSON.stringify({ schemaVersion: 1, title: "Numbers", modules: [...modules, { id: "rest", title: "Rest", steps: rest }] }));
  };
  await write([{ id: "a", title: "Welcome", number: 0, steps: ["01"] }, { id: "b", title: "Advanced", number: "A1", steps: ["02"] }, { id: "c", title: "More", steps: ["03"] }]);
  assert.deepEqual((await courseConfig(root)).modules.map((m) => m.number), [0, "A1", undefined, undefined]);
  for (const bad of [-1, 1.5, "", "1.2", "A-1", "ABCD1", true, ["1"]]) {
    await write([{ id: "a", title: "A", number: bad, steps: ["01"] }]);
    await assert.rejects(courseConfig(root), /Invalid module number/, JSON.stringify(bad));
  }
  await write([{ id: "a", title: "A", number: 1, steps: ["01"] }, { id: "b", title: "B", number: "01", steps: ["02"] }]);
  await assert.rejects(courseConfig(root), /Duplicate module number 1/);
  await write([{ id: "a", title: "A", number: "a1", steps: ["01"] }, { id: "b", title: "B", number: "A1", steps: ["02"] }]);
  await assert.rejects(courseConfig(root), /Duplicate module number A1/);
});
test("reference tests pass in disposable copies and emit live output without mutating source", async (t) => {
  const root = await fixture(t),
    before = await readProjectFile(root, "01", "index.mjs", "solution");
  const workspace = await executionWorkspace(root, "01", "solution");
  const events = [];
  try {
    const result = await testLab(root, "01", {
      workspaceRoot: workspace.path,
      emit: (event) => events.push(event.text),
    });
    assert.equal(result.passed, true);
    assert.ok(events.length);
    await writeFile(join(workspace.path, "index.mjs"), "// mutation");
    assert.equal(
      await readProjectFile(root, "01", "index.mjs", "solution"),
      before,
    );
  } finally {
    await workspace.cleanup();
  }
  await assert.rejects(readFile(join(workspace.path, "index.mjs")), /ENOENT/);
  await assert.rejects(executionWorkspace(root, "01", "../../"), /variant/);
});
test("workspace replacement backs up edits, restores them and rejects invalid backup paths", async (t) => {
  const root = await fixture(t);
  await selectWorkspace(root, "01");
  await writeProjectFile(root, "01", "index.mjs", "// learner work");
  await replaceWorkspace(root, "01", { variant: "solution" });
  assert.match(await readProjectFile(root, "01", "index.mjs"), /filter/);
  const [backup] = await listBackups(root, "01");
  await replaceWorkspace(root, "01", { backup });
  assert.equal(
    await readProjectFile(root, "01", "index.mjs"),
    "// learner work",
  );
  await assert.rejects(
    replaceWorkspace(root, "01", { backup: "../escape" }),
    /Unknown backup/,
  );
  await assert.rejects(replaceWorkspace(root, "01", { sourceId: "99" }));
  assert.equal(
    await readProjectFile(root, "01", "index.mjs"),
    "// learner work",
  );
});
test("media allows accessible authored content and rejects executable URL schemes", () => {
  assert.equal(
    validateMedia({
      src: "https://example.com/lesson.mp4",
      transcript: "Lesson",
    }).transcript,
    "Lesson",
  );
  assert.throws(() => validateMedia({ src: "javascript:alert(1)" }), /URL/);
  assert.throws(() => validateMedia({ transcript: {} }), /transcript/);
});

test("CLI validates an external course and shares web playground and progress paths", async (t) => {
  const { spawnSync } = await import("node:child_process");
  const root = await fixture(t);
  const run = (...args) =>
    spawnSync(
      process.execPath,
      ["packages/cli/bin.mjs", ...args, "--content", root],
      { encoding: "utf8" },
    );
  assert.equal(run("validate").status, 0);
  assert.equal(run("set", "01").status, 0);
  await writeProjectFile(
    root,
    "01",
    "index.mjs",
    await readProjectFile(root, "01", "index.mjs", "solution"),
  );
  assert.equal(run("test", "01").status, 0);
  await updateProgress(root, "01", true);
  assert.deepEqual(JSON.parse(run("progress").stdout).completed, ["01"]);
  const course = await courseConfig(root);
  assert.equal(course.modules[0].exercises[0].title, "Approval filtering");
});

test("three-way migration carries independent edits and refuses conflicting changes without mutation", async (t) => {
  const { mkdir } = await import("node:fs/promises");
  const { migrateWorkspace } = await import("./migration.mjs");
  const root = await fixture(t);
  await mkdir(join(root, "exercises", "04"), { recursive: true });
  await cp(
    join(root, "exercises", "01", "problem"),
    join(root, "exercises", "04", "problem"),
    { recursive: true },
  );
  await selectWorkspace(root, "01");
  await selectWorkspace(root, "04");
  await writeProjectFile(root, "01", "notes.txt", "learner note", {
    create: true,
  });
  assert.equal((await migrateWorkspace(root, "01", "04")).applied, true);
  assert.equal(await readProjectFile(root, "04", "notes.txt"), "learner note");
  await writeProjectFile(root, "01", "index.mjs", "// source edit");
  await writeFile(
    join(root, "exercises", "04", "problem", "index.mjs"),
    "// different target edit",
  );
  const before = await readProjectFile(root, "04", "index.mjs");
  const outcome = await migrateWorkspace(root, "01", "04");
  assert.equal(outcome.applied, false);
  assert.equal(outcome.conflicts[0].name, "index.mjs");
  assert.equal(await readProjectFile(root, "04", "index.mjs"), before);
});
