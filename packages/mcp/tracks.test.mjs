// Course tracks in the MCP server (docs/course-tracks.md): the selected track
// is followed, tools accept a track, and progress is exposed per track.
import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolve } from "node:path";
import { tracksCourse } from "../web/test-support/tracks-course.mjs";
import { runWithTrack, selectTrack } from "../core/tracks.mjs";
import { updateProgress } from "../web/course.mjs";
import { selectWorkspace } from "../web/workspaces.mjs";

async function connect(t, root, env = {}) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [resolve("packages/mcp/server.mjs"), root], env: { ...process.env, ...env }, stderr: "pipe" });
  const client = new Client({ name: "tracks-test", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(transport);
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
  };
  return { client, call };
}

test("the MCP server follows the selected track and exposes per-track progress", async (t) => {
  const root = await tracksCourse();
  const { client, call } = await connect(t, root);
  const { tools } = await client.listTools();
  assert.ok(tools.some((tool) => tool.name === "list_tracks"));
  assert.ok(tools.filter((tool) => tool.name !== "list_tracks").every((tool) => "track" in tool.inputSchema.properties), "every tool accepts a track");
  assert.deepEqual((await call("list_tracks")).selected, null);
  assert.match((await call("list_course")).error, /Choose a track first/);
  assert.deepEqual((await call("list_course", { track: "beta" })).ids, ["01", "02", "04"]);

  // The learner selects a track (in the UI or the CLI): the next call sees it.
  selectTrack(root, "alpha");
  const course = await call("list_course");
  assert.deepEqual([course.track.id, course.ids, course.notInTrack.map((s) => s.id)], ["alpha", ["01", "02", "03"], ["04"]]);
  const lesson = await call("read_lesson", { id: "02" });
  assert.deepEqual([lesson.track, lesson.handsOn], ["alpha", "track"]);
  assert.match(lesson.instructions, /One lesson, two projects/);
  assert.doesNotMatch(JSON.stringify(await call("read_lesson", { id: "01" })), /EXPLANATION-MARKER/, "answers stay hidden in every track");
  assert.match((await call("read_project_file", { id: "02", variant: "problem", name: "index.test.mjs" })).code, /alpha value/);
  assert.match((await call("read_project_file", { id: "02", variant: "problem", name: "index.test.mjs", track: "beta" })).code, /beta value/);
  assert.match((await call("read_lesson", { id: "04" })).error, /Step 04 is not in the Alpha track/);
  assert.match((await call("read_lesson", { id: "04", track: "beta" })).instructions, /BETA-OWN lesson/);
  assert.match((await call("read_project_file", { id: "02", variant: "solution", name: "index.mjs", track: "beta" })).error, /./, "solutions stay hidden in every track");
  for (const track of ["../alpha", "gamma", "ALPHA", "alpha/../beta"]) assert.match((await call("list_project_files", { id: "01", variant: "problem", track })).error, /Unknown track/, track);

  await runWithTrack("alpha", async () => {
    await selectWorkspace(root, "02");
    await updateProgress(root, "02", true);
  });
  await runWithTrack("beta", () => updateProgress(root, "04", true));
  assert.deepEqual((await call("touched_files", { id: "02" })).files.map((f) => f.playground), ["unchanged"]);
  assert.deepEqual((await call("touched_files", { id: "02", track: "beta" })).files.map((f) => f.playground), ["no-playground"]);
  const progress = await call("read_progress");
  assert.deepEqual([progress.track, progress.completed, progress.tracks], ["alpha", ["02"], { alpha: { completed: ["02"], total: 3 }, beta: { completed: ["04"], total: 3 } }]);
  selectTrack(root, "beta");
  assert.deepEqual([(await call("read_progress")).track, (await call("read_progress")).completed], ["beta", ["04"]]);
  assert.match((await call("diff_sides", { a: "02.problem", b: "02.playground", track: "alpha" })).a, /02\.problem/);

  // Resources: the selected track and progress per track.
  const { resources } = await client.listResources();
  assert.deepEqual(resources.map((r) => r.uri).sort(), ["icode://course/progress", "icode://course/track"]);
  const read = async (uri) => JSON.parse((await client.readResource({ uri })).contents[0].text);
  const selected = await read("icode://course/track");
  assert.deepEqual([selected.selected, selected.tracks.map((x) => [x.id, x.steps, x.entitlement])], ["beta", [["alpha", 3, undefined], ["beta", 3, "pro"]]]);
  assert.deepEqual((await read("icode://course/progress")).tracks.alpha, { completed: ["02"], total: 3 });
});

test("a course without tracks: the MCP tools and schemas are unchanged", async (t) => {
  const { client } = await connect(t, resolve("examples"));
  const { tools } = await client.listTools();
  assert.equal(tools.some((tool) => tool.name === "list_tracks"), false);
  assert.ok(tools.every((tool) => !("track" in (tool.inputSchema.properties ?? {}))));
  assert.equal(client.getServerCapabilities().resources, undefined);
});
