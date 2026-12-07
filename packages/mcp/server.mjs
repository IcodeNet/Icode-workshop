#!/usr/bin/env node
import { lessonText } from "../web/lessons.mjs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { courseConfig, readProgress, allProgress } from "../web/course.mjs";
import { migrateLegacyStateOnce } from "../core/legacy-state.mjs";
import { courseTracks, resolveTrack, runWithTrack, selectedTrack, trackSteps } from "../core/tracks.mjs";
import { labConfig } from "../web/runtime.mjs";
import { courseRoot, listFiles, readProjectFile } from "../web/files.mjs";
import { diffSides, parseSide, touchedFiles } from "../web/diff.mjs";
// The course folder's true location: symlinked folders above it are followed; the folder itself and anything inside it must not be a symlink.
const root = courseRoot(
  process.env.WORKSHOP_CONTENT || process.argv[2] || "examples",
);
// A learner's state from before the course had tracks moves into the default track, once (stdout is the protocol).
if (courseTracks(root).length) migrateLegacyStateOnce(root, (line) => console.error(line));
const server = new McpServer({ name: "icode-workshop", version: "0.1.0" });
const id = z.string().regex(/^\d{2}$/);
const variant = z
  .enum(
    process.env.WORKSHOP_MCP_SOLUTIONS === "1"
      ? ["problem", "playground", "solution"]
      : ["problem", "playground"],
  )
  .default("playground");
const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const result = (value) => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
});
// Tracks (docs/course-tracks.md): every call runs in the track it names,
// otherwise in the learner's selected track, read fresh for each call.
const track = z
  .string()
  .max(32)
  .optional()
  .describe("Track id. Defaults to the learner's selected track. Only for courses with tracks.");
// A course without tracks keeps its tool list and schemas as they are.
let tracked = false;
try {
  tracked = courseTracks(root).length > 0;
} catch {}
const trackInput = tracked ? { track } : {};
const inTrack = (requested, fn) => runWithTrack(resolveTrack(root, requested), fn);
const tracksSummary = () => ({
  selected: selectedTrack(root),
  tracks: courseTracks(root).map((item) => ({
    id: item.id,
    title: item.title,
    ...(item.language ? { language: item.language } : {}),
    description: item.description,
    runtime: item.runtime,
    steps: trackSteps(root, item).length,
    ...(item.entitlement ? { entitlement: item.entitlement } : {}),
  })),
});
async function progressSummary(requested) {
  const tracks = courseTracks(root);
  if (!tracks.length) return readProgress(root);
  const active = resolveTrack(root, requested);
  return {
    track: active,
    ...(active ? await runWithTrack(active, () => readProgress(root)) : { completed: [], questions: {} }),
    tracks: await allProgress(root),
  };
}
if (tracked) {
server.registerTool(
  "list_tracks",
  {
    description: "List the course's tracks (parallel paths such as language variants), their step counts and the learner's selected track. Empty for a course without tracks.",
    inputSchema: {},
    annotations,
  },
  async () => result(tracksSummary()),
);
server.registerResource(
  "selected-track",
  "icode://course/track",
  { title: "Selected track", description: "The learner's selected track and every track of the course.", mimeType: "application/json" },
  async (uri) => ({ contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(tracksSummary()) }] }),
);
server.registerResource(
  "track-progress",
  "icode://course/progress",
  { title: "Progress per track", description: "Self-reported completion of the selected track and of every track.", mimeType: "application/json" },
  async (uri) => ({ contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(await progressSummary()) }] }),
);
}
server.registerTool(
  "list_course",
  {
    description: "Read workshop modules, exercises and ordered lesson IDs.",
    inputSchema: { ...trackInput },
    annotations,
  },
  async ({ track }) => inTrack(track, async () => result(await courseConfig(root))),
);
server.registerTool(
  "read_lesson",
  {
    description:
      "Read lesson instructions and runtime metadata; does not reveal reference solution.",
    inputSchema: { id, ...trackInput },
    annotations,
  },
  async ({ id, track }) => inTrack(track, async () => {
    const config = await labConfig(root, id);
    return result({
      id,
      title: config.title,
      description: config.description,
      runtime: config.runtime,
      instructions: (
        await lessonText(root, id)
      ).slice(0, 30000),
      ...(config.track ? { track: config.track, handsOn: config.handsOn } : {}),
    });
  }),
);
server.registerTool(
  "list_project_files",
  {
    description:
      "List files in an existing lesson variant. Does not create a playground.",
    inputSchema: { id, variant, ...trackInput },
    annotations,
  },
  async ({ id, variant, track }) => inTrack(track, async () => result(await listFiles(root, id, variant))),
);
server.registerTool(
  "read_project_file",
  {
    description:
      "Read one text file using validated project-relative paths. No shell or write access.",
    inputSchema: { id, variant, name: z.string().max(240), ...trackInput },
    annotations,
  },
  async ({ id, variant, name, track }) =>
    inTrack(track, async () => result({ name, code: await readProjectFile(root, id, name, variant) })),
);
server.registerTool(
  "read_progress",
  {
    description:
      "Read self-reported course completion (of the active track, plus every track's). This is not an assessment result.",
    inputSchema: { ...trackInput },
    annotations,
  },
  async ({ track }) => result(await progressSummary(track)),
);
const solutionsAllowed = process.env.WORKSHOP_MCP_SOLUTIONS === "1";
const side = z.string().max(80);
server.registerTool(
  "diff_sides",
  {
    description:
      "Diff two lesson versions (`<id>.problem`, `<id>.playground`, `<id>.saved.<savedId>`" +
      (solutionsAllowed ? ", `<id>.solution`" : "; solutions are hidden on this server") +
      "). Read-only; large files are summarised.",
    inputSchema: { a: side, b: side, ignoreWhitespace: z.boolean().default(false), ...trackInput },
    annotations,
  },
  async ({ a, b, ignoreWhitespace, track }) => inTrack(track, async () => {
    for (const spec of [a, b])
      if (parseSide(spec).variant === "solution" && !solutionsAllowed)
        throw new Error("Solutions are hidden on this server");
    return result(await diffSides(root, a, b, { whitespace: ignoreWhitespace, lineBudget: 5000 }));
  }),
);
server.registerTool(
  "touched_files",
  {
    description:
      "Files this lesson step changes (paths, status, first changed line) and whether the learner's playground has changed them. No file contents.",
    inputSchema: { id, ...trackInput },
    annotations,
  },
  async ({ id, track }) => inTrack(track, async () => result(await touchedFiles(root, id))),
);
await server.connect(new StdioServerTransport());
