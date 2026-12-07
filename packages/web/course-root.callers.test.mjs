// Every entry point that takes a course folder (web server, MCP server, CLI, inspector) goes through courseRoot, so
// they all apply the same safe-path rule from PR #93: a course under a symlinked folder loads, a symlinked course
// folder is refused. packages/web/files.test.mjs covers courseRoot itself; this file covers its callers
// (the MCP server's is in packages/mcp/course-root.test.mjs, which has the MCP client library).
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { courseWithLinks } from "./test-support/symlinked-course.mjs";

// Like the symlink tests in hooks.test.mjs: creating symlinks needs special rights on Windows, so those tests skip there.
const noSymlinks = { skip: process.platform === "win32" && "creating symlinks needs special rights on Windows" };
const file = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const webServer = file("./server.mjs");
const cliBin = file("../cli/bin.mjs");

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
    probe.on("error", reject);
  });

test("the CLI loads a course under a symlinked folder and refuses a symlinked course folder", noSymlinks, async () => {
  const course = await courseWithLinks();
  try {
    const run = (root) => spawnSync(process.execPath, [cliBin, "validate", "--content", root], { encoding: "utf8", timeout: 120000 });
    const allowed = run(course.viaParent);
    assert.equal(allowed.status, 0, allowed.stderr);
    const refused = run(course.asLink);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /Symlinks/);
  } finally {
    await course.clean();
  }
});

test("the web server loads a course under a symlinked folder and refuses a symlinked course folder", noSymlinks, async (t) => {
  const course = await courseWithLinks();
  t.after(course.clean);
  const get = async (root) => {
    const port = await freePort();
    const child = spawn(process.execPath, [webServer], {
      env: { ...process.env, WORKSHOP_CONTENT: root, WORKSHOP_API_PORT: String(port), WORKSHOP_SANDBOX_PORT: String(await freePort()), ICODE_SIDECARS: "0", ICODE_UPDATE_CHECK: "0", ICODE_NOTIFICATIONS_FEED: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const closed = once(child, "close");
    try {
      let log = "";
      child.stdout.on("data", (d) => (log += d));
      child.stderr.on("data", (d) => (log += d));
      const deadline = Date.now() + 30000;
      while (!log.includes("Icode Workshop API on")) {
        assert.ok(Date.now() < deadline, "server did not start: " + log);
        await new Promise((r) => setTimeout(r, 50));
      }
      const response = await fetch("http://127.0.0.1:" + port + "/api/files?id=01&variant=problem");
      return { status: response.status, body: await response.json() };
    } finally {
      child.kill("SIGTERM");
      await closed;
    }
  };
  const allowed = await get(course.viaParent);
  assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
  assert.ok(allowed.body.files.includes("index.mjs"));
  const refused = await get(course.asLink);
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /Symlinks/);
});

// The inspector starts the third-party MCP inspector, which a unit test must not launch, so for it (and as a guard
// for the three above) check that the root comes from courseRoot and not from a bare path.
test("each entry point builds its course root with courseRoot from the shared files module", async () => {
  const entryPoints = {
    "packages/web/server.mjs": /const root = courseRoot\(/,
    "packages/mcp/server.mjs": /const root = courseRoot\(/,
    "packages/cli/bin.mjs": /const content = courseRoot\(/,
    "packages/cli/inspector.mjs": /const root = courseRoot\(/,
  };
  for (const [path, assignment] of Object.entries(entryPoints)) {
    const source = await readFile(file("../../" + path), "utf8");
    assert.match(source, /import \{[^}]*\bcourseRoot\b[^}]*\} from "(\.\/|\.\.\/web\/)files\.mjs"/s, path + " imports courseRoot");
    assert.match(source, assignment, path + " assigns its root from courseRoot");
  }
});
