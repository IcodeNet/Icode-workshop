// The MCP server builds its course root with courseRoot (see packages/web/course-root.callers.test.mjs for the others).
import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { courseWithLinks } from "../web/test-support/symlinked-course.mjs";

// Like the symlink tests in hooks.test.mjs: creating symlinks needs special rights on Windows, so this skips there.
const noSymlinks = { skip: process.platform === "win32" && "creating symlinks needs special rights on Windows" };
const mcpServer = fileURLToPath(new URL("./server.mjs", import.meta.url));

test("the MCP server loads a course under a symlinked folder and refuses a symlinked course folder", noSymlinks, async (t) => {
  const course = await courseWithLinks();
  t.after(course.clean);
  const read = async (root) => {
    const client = new Client({ name: "course-root-callers", version: "1.0.0" });
    const transport = new StdioClientTransport({ command: process.execPath, args: [mcpServer, root], env: { ...process.env, WORKSHOP_CONTENT: "" }, stderr: "pipe" });
    await client.connect(transport);
    try {
      return await client.callTool({ name: "read_project_file", arguments: { id: "01", variant: "problem", name: "index.mjs" } });
    } finally {
      await client.close();
    }
  };
  const allowed = await read(course.viaParent);
  assert.notEqual(allowed.isError, true, JSON.stringify(allowed.content));
  assert.match(allowed.content[0].text, /TODO/);
  const refused = await read(course.asLink);
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /Symlinks/);
});
