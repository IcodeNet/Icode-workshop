import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  rm,
  symlink,
  readFile,
  realpath,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  selectWorkspace,
  resetWorkspace,
  workspacePath,
} from "./workspaces.mjs";
import {
  listFiles,
  readProjectFile,
  writeProjectFile,
  renameProjectFile,
  deleteProjectFile,
  assertSafePath,
  courseRoot,
} from "./files.mjs";
test("nested files, rename, deletion, backup reset and path containment", async () => {
  // realpath: on macOS tmpdir() is under /var, a symlink to /private/var, and assertSafePath refuses symlinks.
  const root = await mkdtemp(join(await realpath(tmpdir()), "icode-files-"));
  try {
    const starter = join(root, "exercises", "01", "problem");
    await mkdir(starter, { recursive: true });
    await writeFile(join(starter, "index.mjs"), "starter");
    await selectWorkspace(root, "01");
    await writeProjectFile(root, "01", "src/helper.mjs", "helper", {
      create: true,
    });
    assert.deepEqual(await listFiles(root, "01"), [
      "index.mjs",
      "src/helper.mjs",
    ]);
    await renameProjectFile(root, "01", "src/helper.mjs", "src/renamed.mjs");
    assert.equal(
      await readProjectFile(root, "01", "src/renamed.mjs"),
      "helper",
    );
    await assert.rejects(writeProjectFile(root, "01", "../escape", "bad"));
    await symlink(root, join(workspacePath(root, "01"), "link"));
    await assert.rejects(
      writeProjectFile(root, "01", "link/escape", "bad"),
      /Symlinks/,
    );
    await rm(join(workspacePath(root, "01"), "link"));
    await deleteProjectFile(root, "01", "src/renamed.mjs");
    await writeProjectFile(root, "01", "index.mjs", "edited");
    const reset = await resetWorkspace(root, "01");
    assert.equal(reset.code, "starter");
    assert.equal(
      await readFile(join(reset.backup, "index.mjs"), "utf8"),
      "edited",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a course under a symlinked directory works through courseRoot; a symlinked course folder and symlinks inside it are still refused", async () => {
  // Like macOS, where /tmp and /var are symlinks: the course sits below a symlinked directory.
  const base = await realpath(await mkdtemp(join(tmpdir(), "icode-root-")));
  try {
    const real = join(base, "real");
    await mkdir(join(real, "course", "exercises", "01", "problem"), { recursive: true });
    await writeFile(join(real, "course", "exercises", "01", "problem", "index.mjs"), "starter");
    await symlink(real, join(base, "link"));
    const given = join(base, "link", "course");
    // The path as given goes through the symlink, so the walk from / refuses it.
    await assert.rejects(assertSafePath(join(given, "exercises")), /Symlinks/);
    const root = courseRoot(given);
    assert.equal(root, join(real, "course"));
    await selectWorkspace(root, "01");
    await writeProjectFile(root, "01", "src/helper.mjs", "helper", { create: true });
    assert.deepEqual(await listFiles(root, "01"), ["index.mjs", "src/helper.mjs"]);
    assert.equal(await readProjectFile(root, "01", "src/helper.mjs"), "helper");
    // Inside the root, symlinks and escapes are refused exactly as before.
    await symlink(base, join(workspacePath(root, "01"), "out"));
    await assert.rejects(writeProjectFile(root, "01", "out/escape", "bad"), /Symlinks/);
    await assert.rejects(readProjectFile(root, "01", "out/real/course/exercises/01/problem/index.mjs"), /Symlinks/);
    await assert.rejects(writeProjectFile(root, "01", "../escape", "bad"));
    // A course folder that is itself a symlink is not followed: it stays as given and is refused as before.
    await symlink(join(real, "course"), join(base, "course-link"));
    assert.equal(courseRoot(join(base, "course-link")), join(base, "course-link"));
    await assert.rejects(listFiles(courseRoot(join(base, "course-link")), "01"), /Symlinks/);
    // A missing root stays as given.
    assert.equal(courseRoot(join(base, "missing")), join(base, "missing"));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
