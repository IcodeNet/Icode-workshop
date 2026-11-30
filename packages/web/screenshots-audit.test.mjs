// Browser tests never write docs/screenshots/ on a normal run: they save
// through tests/browser/screenshots.mjs, which uses screenshot-results/
// unless ICODE_UPDATE_SCREENSHOTS=1 (pnpm screenshots:update).
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const specs = () =>
  readdirSync(join(root, "tests"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((dir) => readdirSync(join(root, "tests", dir.name)).filter((name) => name.endsWith(".mjs")).map((name) => join("tests", dir.name, name)));

test("no browser test writes a path in docs/screenshots directly", () => {
  const offenders = specs().filter((file) => !file.endsWith("screenshots.mjs") && /["'`]docs\/screenshots\//.test(readFileSync(join(root, file), "utf8")));
  assert.deepEqual(offenders, []);
});

test("screenshots go to test-results unless the update flag is set", async () => {
  const url = new URL("../../tests/browser/screenshots.mjs", import.meta.url);
  const saved = process.env.ICODE_UPDATE_SCREENSHOTS;
  try {
    delete process.env.ICODE_UPDATE_SCREENSHOTS;
    assert.equal((await import(url + "?run")).shot("a.png"), join("screenshot-results", "a.png"));
    process.env.ICODE_UPDATE_SCREENSHOTS = "1";
    assert.equal((await import(url + "?update")).shot("a.png"), join("docs", "screenshots", "a.png"));
  } finally {
    if (saved === undefined) delete process.env.ICODE_UPDATE_SCREENSHOTS;
    else process.env.ICODE_UPDATE_SCREENSHOTS = saved;
  }
});

test("the survival check knows every screenshot the browser tests take", async () => {
  const { expectedScreenshots } = await import(new URL("../../tests/browser/check-screenshots.mjs", import.meta.url));
  const names = expectedScreenshots(root);
  assert.ok(names.length >= 20, names.length + " screenshots");
  for (const name of ["workshop-diff.png", "tour-1366.png", "course-home-outline-1366.png"]) assert.ok(names.includes(name), name);
});

