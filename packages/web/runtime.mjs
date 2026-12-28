import { fileURLToPath } from "node:url";
import { stepLayout, hostConfig } from "../core/layout.mjs";
import { courseEnvironment, npmCLI } from "./setup.mjs";
import { execute } from "../adapter-api/node.mjs";
import {
  createRustAdapter,
  createDotnetAdapter,
  createJupyterAdapter,
  createDockerAdapter,
} from "../adapter-api/extra-adapters.mjs";
import { validateMedia } from "./course.mjs";
import { validatePreview } from "./previews.mjs";
import { validateTools } from "./tools.mjs";
import { validateApp, validateCloudEditor } from "./content-config.mjs";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { createAdapterRegistry, loadAdapters } from "../adapter-api/index.mjs";
import { nodeAdapter } from "../adapter-api/node-adapter.mjs";
import { createPythonAdapter } from "../adapter-api/python-adapter.mjs";
import { validateId } from "../core/index.mjs";
import { activeTrack, stateDir, trackLabManifest, withInstallAdvice } from "../core/tracks.mjs";

export const registry = createAdapterRegistry();
registry.register(nodeAdapter);
registry.register(createPythonAdapter());
for (const adapter of [
  createRustAdapter(),
  createDotnetAdapter(),
  createJupyterAdapter(),
  createDockerAdapter(),
])
  registry.register(adapter);
// Explicit operator configuration, never derived from exercise manifests.
await loadAdapters(registry, JSON.parse(process.env.WORKSHOP_ADAPTERS || "[]"));

/**
 * The raw lab manifest of a step (undefined when it has none). In a course
 * with tracks it follows trackLabManifest (docs/course-tracks.md).
 */
export async function labManifest(root, layout) {
  // Apps-layout steps have no lab.json: labConfig uses the layout's defaults.
  if (layout.apps) return undefined;
  if (!layout.track) {
    try {
      return JSON.parse(await readFile(join(root, "exercises", layout.id, "lab.json"), "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    }
  }
  return trackLabManifest(layout, activeTrack(root)) ?? { runtime: "node", entry: "index.mjs" };
}
/** Test file names the engine recognises for the runtimes whose tests it finds by name. */
const TEST_FILES = {
  node: /(?:^test.*|.*\.test)\.(?:mjs|js|cjs|ts|tsx|mts)$/,
  python: /^test_.*\.py$|^.*_test\.py$/,
};
/** Folders never searched for test files: installed packages and git data. */
const SKIPPED_DIRS = new Set(["node_modules", ".git"]);
// dir|runtime -> { stamps: [[folder, mtimeMs]], value }: the answer stays valid
// while none of the folders it read has changed (adding, removing or renaming
// a file or folder changes its parent folder's mtime).
const testFileCache = new Map();
async function stillCurrent(stamps) {
  for (const [folder, mtimeMs] of stamps) {
    try {
      if ((await stat(folder)).mtimeMs !== mtimeMs) return false;
    } catch {
      return false;
    }
  }
  return true;
}
/**
 * Whether `dir` holds a test file for `runtime`. Runtimes whose tests the
 * engine does not find by name (dotnet, rust, …) always count as tested.
 * The search skips node_modules and .git, stops at the first test file, and
 * its answer is reused until a folder it read changes.
 */
export async function holdsTests(dir, runtime) {
  const pattern = TEST_FILES[runtime];
  if (!pattern) return true;
  const key = dir + "|" + runtime;
  const cached = testFileCache.get(key);
  if (cached && (await stillCurrent(cached.stamps))) return cached.value;
  const stamps = [];
  const search = async (folder) => {
    let entries;
    try {
      stamps.push([folder, (await stat(folder)).mtimeMs]);
      entries = await readdir(folder, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
      throw error;
    }
    if (entries.some((entry) => entry.isFile() && pattern.test(entry.name))) return true;
    for (const entry of entries)
      if (entry.isDirectory() && !SKIPPED_DIRS.has(entry.name) && (await search(join(folder, entry.name)))) return true;
    return false;
  };
  const value = await search(dir);
  // A missing folder is looked up again next time: it may appear.
  if (stamps.length) testFileCache.set(key, { stamps, value });
  return value;
}
export async function labConfig(root, id) {
  validateId(id);
  let config;
  const layout = stepLayout(root, id);
  const host = hostConfig(root);
  config = await labManifest(root, layout);
  if (config === undefined)
    config = layout.apps
      ? {
          runtime: "node",
          entry: "src/index.ts",
          title: layout.title,
          description: layout.module,
          // A track can name its own test script (course.json#tracks[].testScript).
          testScript: (layout.track && activeTrack(root).testScript) || host.testScript,
          testArgs: layout.track && activeTrack(root).testScript ? [] : host.testArgs,
          preview: host.inspector
            ? {
                command: [
                  process.execPath,
                  fileURLToPath(
                    new URL("../cli/inspector.mjs", import.meta.url),
                  ),
                ],
                port: 4400 + Number(id),
              }
            : undefined,
        }
      : { runtime: "node", entry: "index.mjs" };
  if (!registry.get(config.runtime))
    throw new Error("Unsupported lab runtime: " + config.runtime);
  const entry =
    config.runtime === "python"
      ? "main.py"
      : config.runtime === "node"
        ? "index.mjs"
        : config.entry;
  if (!entry) throw new Error("Third-party runtime requires an entry file");
  if (config.schemaVersion !== undefined && config.schemaVersion !== 1)
    throw new Error("Unsupported manifest version");
  if (config.entry && !/^[a-zA-Z0-9_/-]+\.[a-zA-Z0-9]+$/.test(config.entry))
    throw new Error("Invalid entry file");
  if (config.entry?.split("/").includes(".."))
    throw new Error("Invalid entry file");
  return {
    testScript: config.testScript,
    testArgs: config.testArgs,
    media: validateMedia(config.media),
    tools: validateTools(config.tools),
    preview: validatePreview(config.preview),
    // Optional: app served by the sandbox, in-browser tests,
    // cloud-editor overrides, test tab.
    app: validateApp(config.app),
    cloudEditor: validateCloudEditor(config.cloudEditor),
    testTab: config.testTab === undefined ? undefined : config.testTab === false ? false : (() => { throw new Error("testTab must be false or omitted"); })(),
    runtime: config.runtime,
    entry: config.entry || entry,
    ...(layout.track ? { track: layout.track, handsOn: layout.kind } : {}),
    title: config.title ?? "Exercise " + id,
    description:
      config.description ?? "Complete the exercise and run its tests.",
    task: validateTask(config.task),
    cost: validateCost(config.cost),
    testTimeoutSeconds: validateTestTimeout(config.testTimeoutSeconds),
    // A recap step (`isRecap: true`) and a step whose starter has no test
    // files have no tests: the workbench offers no Run tests for them.
    isRecap: config.isRecap === true,
    hasTests: config.isRecap !== true && (await holdsTests(layout.problem, config.runtime)),
  };
}

/** What a step's `cost` field may say: the kind of paid step, and the default notice for each. */
export const COST_KINDS = Object.freeze({
  "paid-optional": "Paid step: the live tests use cloud resources that cost money. The offline tests are free.",
  paid: "Paid step: this step uses cloud resources that cost money.",
});
const oneLine = (value, max) => typeof value === "string" && value.trim() !== "" && value.length <= max && !/[\r\n]/.test(value);
/**
 * Optional `cost` of a step: {kind, note?, link?}. `kind` is "paid-optional" (live tests cost money, offline
 * tests are free) or "paid"; `note` (one line, at most 200 characters) replaces the default notice; `link`
 * (one line, at most 60 characters) labels the link to the Actions tab. Returns the normalised value.
 */
export function validateCost(cost) {
  if (cost === undefined) return undefined;
  const fail = (why) => {
    throw new Error("cost " + why);
  };
  if (!cost || typeof cost !== "object" || Array.isArray(cost)) fail("must be an object: {kind, note?, link?}");
  for (const key of Object.keys(cost)) if (!["kind", "note", "link"].includes(key)) fail("has an unknown key '" + key + "'");
  if (!Object.hasOwn(COST_KINDS, cost.kind)) fail("kind must be one of: " + Object.keys(COST_KINDS).join(", "));
  if (cost.note !== undefined && !oneLine(cost.note, 200)) fail("note must be one line of text, at most 200 characters");
  if (cost.link !== undefined && !oneLine(cost.link, 60)) fail("link must be one line of text, at most 60 characters");
  return { kind: cost.kind, note: (cost.note ?? COST_KINDS[cost.kind]).trim(), link: (cost.link ?? "Set-up and shutdown are in the Actions tab").trim() };
}

/** Optional one-line task for the workbench's "What to do" strip. */
export function validateTask(task) {
  if (task === undefined) return undefined;
  if (typeof task !== "string" || !task.trim() || task.length > 200 || /[\r\n]/.test(task))
    throw new Error("task must be one line of text, at most 200 characters");
  return task.trim();
}

/** The most a step's `testTimeoutSeconds` may say: 10 minutes. */
export const MAX_TEST_TIMEOUT_SECONDS = 600;
/**
 * Optional `testTimeoutSeconds` of a step: how long its tests may run before the engine stops them.
 * A whole number of seconds, from 1 to MAX_TEST_TIMEOUT_SECONDS. Returns the value, or undefined.
 */
export function validateTestTimeout(value) {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 1 || value > MAX_TEST_TIMEOUT_SECONDS)
    throw new Error("testTimeoutSeconds must be a whole number of seconds from 1 to " + MAX_TEST_TIMEOUT_SECONDS);
  return value;
}
/**
 * The time limit of a step's test run, in milliseconds: its lab.json's `testTimeoutSeconds`, or else
 * 15 seconds for the Node.js and Python runtimes and 120 seconds for every other runtime.
 */
export function testTimeoutMs(config) {
  if (config.testTimeoutSeconds !== undefined) return config.testTimeoutSeconds * 1000;
  return ["node", "python"].includes(config.runtime) ? 15000 : 120000;
}
/** "Tests ran out of time after 15 seconds." for a limit in milliseconds. */
export function outOfTimeMessage(limitMs) {
  const seconds = Math.round(limitMs / 100) / 10;
  return "Tests ran out of time after " + seconds + (seconds === 1 ? " second." : " seconds.");
}

async function runLab(
  root,
  id,
  { timeoutMs, workspaceRoot, emit, signal, onSpawn } = {},
) {
  const config = await labConfig(root, id);
  const adapter = registry.require(config.runtime);
  const controller = new AbortController();
  const events = [];
  const cancel = () => controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) controller.abort();
  // The caller's limit (an author's acceptance run, a test) wins over the step's own.
  const limitMs = timeoutMs ?? testTimeoutMs(config);
  const timeoutSeconds = Math.round(limitMs / 100) / 10;
  const timer = setTimeout(() => controller.abort(), limitMs);
  // A run stopped by its time limit or by the learner, whatever step it was on.
  const stopped = (keep = 50000) => {
    const status = signal?.aborted ? "cancelled" : "timeout";
    return {
      passed: false,
      runtime: config.runtime,
      status,
      ...(status === "timeout" ? { timeoutSeconds } : {}),
      output: events.join("").slice(0, keep) + "\n" + (status === "timeout" ? outOfTimeMessage(limitMs) : "Test run cancelled."),
    };
  };
  try {
    const context = {
      workspaceRoot:
        workspaceRoot || join(stateDir(root), "playgrounds", id),
      signal: controller.signal,
      env: courseEnvironment(root),
      onSpawn,
      emit: (event) => {
        if (events.join("").length < 50000) {
          events.push(event.text);
          emit?.(event);
        }
      },
    };
    // A step without tests has nothing to run, on any track and toolchain.
    if (!config.hasTests)
      return {
        passed: false,
        runtime: config.runtime,
        status: "no-tests",
        output: "This step has no tests. Read the lesson, then go on.",
      };
    let diagnostics = await adapter.detect(context);
    // The limit (or Cancel) can stop the toolchain check itself: that is no missing toolchain.
    if (controller.signal.aborted) return { ...stopped(), diagnostics };
    if (diagnostics.some((item) => item.level === "error")) {
      // The track's declared toolchain (course.json#tracks[].requires) names
      // the tool, its minimum version and where to install it.
      let track = null;
      try {
        track = activeTrack(root);
      } catch {
        // No track context: the adapter's own diagnostics stand.
      }
      if (track?.requires && track.runtime === config.runtime) diagnostics = withInstallAdvice(diagnostics, track.requires);
      return {
        passed: false,
        status: "unavailable",
        diagnostics,
        runtime: config.runtime,
        output: diagnostics.map((item) => item.message).join("\n"),
      };
    }
    if (!(await holdsTests(context.workspaceRoot, config.runtime)))
      return {
        passed: false,
        runtime: config.runtime,
        status: "no-tests",
        output: "No test files found; cannot report a passing lab.",
      };
    await adapter.prepare(context);
    if (
      config.testScript &&
      (!/^[a-zA-Z0-9:_-]+$/.test(config.testScript) ||
        !Array.isArray(config.testArgs) ||
        config.testArgs.some((x) => typeof x !== "string"))
    )
      throw new Error("Invalid test script configuration");
    const result = config.testScript
      ? await execute(
          process.execPath,
          [npmCLI(), "run", config.testScript, "--", ...config.testArgs],
          context,
        )
      : await adapter.run("test", context);
    const status = result.aborted
      ? signal?.aborted
        ? "cancelled"
        : "timeout"
      : result.exitCode === 0
        ? "passed"
        : "failed";
    return {
      passed: result.exitCode === 0 && !result.aborted,
      status,
      exitCode: result.exitCode,
      diagnostics,
      runtime: config.runtime,
      ...(status === "timeout" ? { timeoutSeconds } : {}),
      output:
        events.join("").slice(0, 50000) +
        (status === "timeout" ? "\n" + outOfTimeMessage(limitMs) : status === "cancelled" ? "\nTest run cancelled." : ""),
    };
  } catch (error) {
    if (controller.signal.aborted) return stopped(45000);
    return {
      passed: false,
      runtime: config.runtime,
      status: "error",
      output: events.join("").slice(0, 45000) + "\n" + error.message,
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

export async function testLab(root, id, options = {}) {
  const started = Date.now();
  const result = await runLab(root, id, options);
  return {
    ...result,
    summary: {
      status: result.status || (result.passed ? "passed" : "failed"),
      runtime: result.runtime,
      durationMs: Date.now() - started,
      exitCode: result.exitCode ?? null,
      diagnostics: result.diagnostics || [],
      ...(result.timeoutSeconds !== undefined ? { timeoutSeconds: result.timeoutSeconds } : {}),
    },
  };
}
