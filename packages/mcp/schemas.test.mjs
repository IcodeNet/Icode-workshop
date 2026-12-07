// What the MCP tools advertise and return for bad input: the tool input JSON Schemas the SDK derives from zod, and the
// validation messages a client sees. Pinned exactly, so a zod or SDK upgrade that changes them shows up here.
import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolve } from "node:path";
import { tracksCourse } from "../web/test-support/tracks-course.mjs";

async function connect(t, root, env = {}) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [resolve("packages/mcp/server.mjs"), root], env: { ...process.env, ...env }, stderr: "pipe" });
  const client = new Client({ name: "schemas-test", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(transport);
  return client;
}

const DRAFT = "http://json-schema.org/draft-07/schema#";
const ID = { type: "string", pattern: "^\\d{2}$" };
const TRACK = { description: "Track id. Defaults to the learner's selected track. Only for courses with tracks.", type: "string", maxLength: 32 };
const variant = (values) => ({ default: "playground", type: "string", enum: values });
const object = (properties, required) => ({ type: "object", properties, ...(required ? { required } : {}), $schema: DRAFT });
const schemas = (values, track) => {
  const t = track ? { track: TRACK } : {};
  return {
    list_course: object({ ...t }),
    read_lesson: object({ id: ID, ...t }, ["id"]),
    list_project_files: object({ id: ID, variant: variant(values), ...t }, ["id"]),
    read_project_file: object({ id: ID, variant: variant(values), name: { type: "string", maxLength: 240 }, ...t }, ["id", "name"]),
    read_progress: object({ ...t }),
    diff_sides: object({ a: { type: "string", maxLength: 80 }, b: { type: "string", maxLength: 80 }, ignoreWhitespace: { default: false, type: "boolean" }, ...t }, ["a", "b"]),
    touched_files: object({ id: ID, ...t }, ["id"]),
  };
};
const advertised = async (client) => Object.fromEntries((await client.listTools()).tools.map((tool) => [tool.name, tool.inputSchema]));

test("tool input schemas, without tracks, with tracks, and with solutions enabled", async (t) => {
  assert.deepEqual(await advertised(await connect(t, resolve("examples"))), schemas(["problem", "playground"], false));
  assert.deepEqual(await advertised(await connect(t, resolve("examples"), { WORKSHOP_MCP_SOLUTIONS: "1" })), schemas(["problem", "playground", "solution"], false));
  const tracked = await advertised(await connect(t, await tracksCourse()));
  assert.deepEqual(tracked.list_tracks, object({}));
  delete tracked.list_tracks;
  assert.deepEqual(tracked, schemas(["problem", "playground"], true));
});

test("invalid arguments return the validation message for the field, and unknown keys are ignored", async (t) => {
  const client = await connect(t, await tracksCourse());
  const message = async (name, args) => {
    const r = await client.callTool({ name, arguments: args });
    assert.equal(r.isError, true, `${name} ${JSON.stringify(args)} is refused`);
    return r.content[0].text;
  };
  const prefix = (tool) => `MCP error -32602: Input validation error: Invalid arguments for tool ${tool}: `;
  const cases = [
    ["read_lesson", { id: "1" }, "Invalid string: must match pattern /^\\d{2}$/ at id"],
    ["read_lesson", { id: 1 }, "Invalid input: expected string, received number at id"],
    ["read_lesson", {}, "Invalid input: expected string, received undefined at id"],
    ["read_project_file", { id: "01", variant: "solution", name: "a" }, 'Invalid option: expected one of "problem"|"playground" at variant'],
    ["read_project_file", { id: "01", name: "x".repeat(241) }, "Too big: expected string to have <=240 characters at name"],
    ["read_project_file", { id: "01", name: 5 }, "Invalid input: expected string, received number at name"],
    ["diff_sides", { a: "x".repeat(81), b: "01.problem" }, "Too big: expected string to have <=80 characters at a"],
    ["diff_sides", { a: "01.problem", b: "02.problem", ignoreWhitespace: "yes" }, "Invalid input: expected boolean, received string at ignoreWhitespace"],
    ["list_course", { track: "x".repeat(33) }, "Too big: expected string to have <=32 characters at track"],
    ["list_course", { track: 3 }, "Invalid input: expected string, received number at track"],
  ];
  for (const [tool, args, expected] of cases) assert.equal(await message(tool, args), prefix(tool) + expected, `${tool} ${JSON.stringify(args).slice(0, 60)}`);
  // An unknown key is stripped, not refused: the call reaches the tool (here, it asks for a track first).
  const extra = await client.callTool({ name: "read_lesson", arguments: { id: "01", extra: 1 } });
  assert.match(extra.content[0].text, /Choose a track first/);
  // With solutions enabled, the variant message lists the solution too.
  const solutions = await connect(t, resolve("examples"), { WORKSHOP_MCP_SOLUTIONS: "1" });
  const r = await solutions.callTool({ name: "read_project_file", arguments: { id: "01", variant: "x", name: "a" } });
  assert.equal(r.content[0].text, prefix("read_project_file") + 'Invalid option: expected one of "problem"|"playground"|"solution" at variant');
});
