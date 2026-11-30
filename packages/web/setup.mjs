import { existsSync, realpathSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { join, dirname, delimiter, resolve } from "node:path";
import { createRequire } from "node:module";
import { execute } from "../adapter-api/node.mjs";
import { hostConfig, discoverSteps } from "../core/layout.mjs";
import { activeTrack, activeTrackId, courseTracks, runWithTrack } from "../core/tracks.mjs";
import { APPS_FORMAT } from "../core/apps-layout.mjs";

export function npmCLI() {
  const candidates = [
    process.env.npm_execpath,
    join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"),
    join(dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js"),
  ];
  for (const directory of (process.env.PATH || "").split(delimiter)) {
    const p = join(directory, process.platform === "win32" ? "npm.cmd" : "npm");
    if (existsSync(p)) {
      if (process.platform === "win32")
        candidates.push(join(directory, "node_modules/npm/bin/npm-cli.js"));
      else candidates.push(realpathSync(p));
    }
  }
  const cli = candidates.find(
    (p) => p && /npm-cli\.js$/.test(p) && existsSync(p),
  );
  if (!cli)
    throw new Error("npm CLI not found. Install Node.js with npm and retry.");
  return cli;
}
/** ICODE_TRACK for scripts and tools started in a track; nothing for a course without tracks. */
export function trackEnvironment(root) {
  try {
    const track = activeTrackId(root);
    return track ? { ICODE_TRACK: track } : {};
  } catch {
    return {};
  }
}
export function courseEnvironment(root) {
  return {
    ...trackEnvironment(root),
    PATH:
      join(resolve(root), "node_modules", ".bin") +
      delimiter +
      process.env.PATH,
    WORKSHOP_CONTENT: resolve(root),
  };
}
export async function prepareWorkspace(root, workspaceRoot) {
  const config = hostConfig(root);
  if (!config.seed) return;
  if (
    typeof config.seed !== "string" ||
    !/^[\w/-]+\.(ts|js|mjs)$/.test(config.seed) ||
    config.seed.split("/").includes("..")
  )
    throw new Error("Invalid seed path");
  const seed = join(workspaceRoot, config.seed);
  try {
    await access(seed);
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
  const require = createRequire(join(resolve(root), "package.json"));
  const loader = require.resolve("tsx");
  let output = "";
  const result = await execute(process.execPath, ["--import", loader, seed], {
    workspaceRoot,
    env: courseEnvironment(root),
    signal: AbortSignal.timeout(30000),
    emit: (e) => {
      output += e.text;
    },
  });
  if (result.exitCode !== 0 || result.aborted)
    throw new Error("Workspace seed failed: " + output.slice(-2000));
}
async function readJsonFile(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return undefined;
    throw new Error("Could not parse " + path + ": " + e.message);
  }
}
const quote = (path) => '"' + path.replaceAll('"', '\\"') + '"';
const summarise = (names) =>
  names.slice(0, 8).join(", ") + (names.length > 8 ? ` and ${names.length - 8} more` : "");
/**
 * Check that the course root dependencies are installed and match
 * package-lock.json. Never runs npm; reads package.json files only.
 */
export async function installCheck(root) {
  root = resolve(root);
  const name = "Course dependencies";
  const manifest = await readJsonFile(join(root, "package.json"));
  if (!manifest)
    return { name, ok: true, status: "no-package", message: "No package.json at the course root." };
  const declared = {
    ...manifest.optionalDependencies,
    ...manifest.devDependencies,
    ...manifest.dependencies,
  };
  if (!Object.keys(declared).length)
    return { name, ok: true, status: "no-dependencies", message: "No dependencies declared." };
  const lock = await readJsonFile(join(root, "package-lock.json"));
  const installCommand = `cd ${quote(root)} && npm ${lock ? "ci" : "install"}`;
  const installed = async (path) =>
    (await readJsonFile(join(root, path, "package.json")))?.version;
  if (!lock || !lock.packages) {
    const missing = [];
    for (const dependency of Object.keys(declared))
      if (!(await installed(join("node_modules", dependency)))) missing.push(dependency);
    return missing.length
      ? {
          name,
          ok: false,
          status: "missing",
          missing,
          message: (lock ? "package-lock.json is too old to verify (lockfileVersion 1). " : "No package-lock.json. ") + "Missing: " + summarise(missing),
          fix: installCommand,
        }
      : {
          name,
          ok: true,
          status: lock ? "installed" : "unlocked",
          message: lock ? "Installed (lockfile too old to verify versions)." : "Installed, but there is no package-lock.json to verify versions against.",
        };
  }
  const locked = lock.packages[""] || {};
  const lockedDeclared = {
    ...locked.optionalDependencies,
    ...locked.devDependencies,
    ...locked.dependencies,
  };
  const stale = Object.keys(declared).filter((d) => lockedDeclared[d] !== declared[d]);
  if (stale.length)
    return {
      name,
      ok: false,
      status: "lock-outdated",
      message: "package-lock.json does not match package.json for: " + summarise(stale),
      fix: `cd ${quote(root)} && npm install`,
    };
  const missing = [],
    mismatched = [];
  const entries = Object.entries(lock.packages).filter(
    ([path, info]) => path.startsWith("node_modules/") &&
      // Lockfile keys are confined to the course root.
      !path.split("/").some((part) => part === ".." || part === "." || !part) &&
      !path.includes("\\") &&
      !info.link &&
      !info.extraneous,
  );
  for (let i = 0; i < entries.length; i += 64)
    await Promise.all(
      entries.slice(i, i + 64).map(async ([path, info]) => {
        const version = await installed(path);
        const label = path.replace(/^(.*\/)?node_modules\//, "");
        if (version === undefined) {
          if (!info.optional && !info.devOptional) missing.push(label);
        } else if (info.version && version !== info.version)
          mismatched.push(label + " (" + version + " ≠ " + info.version + ")");
      }),
    );
  if (missing.length || mismatched.length)
    return {
      name,
      ok: false,
      status: missing.length ? "missing" : "mismatch",
      missing,
      mismatched,
      message: [
        missing.length && "Missing: " + summarise(missing),
        mismatched.length && "Different from package-lock.json: " + summarise(mismatched),
      ]
        .filter(Boolean)
        .join(". "),
      fix: installCommand,
    };
  return {
    name,
    ok: true,
    status: "installed",
    message: `${entries.length} packages match package-lock.json.`,
  };
}
const workspacePattern = (pattern) =>
  new RegExp(
    "^" +
      pattern
        .replace(/^\.\//, "")
        .replace(/\/+$/, "")
        .split("/")
        .map((part) => (part === "**" ? ".*" : part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")))
        .join("/") +
      "$",
  );
/** Predicate: is a course-relative path inside another track's folder? */
export function foreignTrackPath(root) {
  let track;
  try {
    track = activeTrackId(root);
  } catch {
    track = null;
  }
  if (!track) return () => false;
  return (rel) => {
    const match = rel.match(/^(?:exercises\/[^/]+\/tracks|tracks)\/([^/]+)(?:\/|$)/);
    return Boolean(match && match[1] !== track);
  };
}
/**
 * Independent package roots of a course (apps with their own
 * package.json are checked too): every directory with a package.json, except
 * dependency, dot and .workshop directories and workspace members of a root.
 * Paths are relative, with "/"; the course root is "".
 */
export async function packageRoots(root, { maxDepth = 6, maxRoots = 200 } = {}) {
  root = resolve(root);
  const { readdir } = await import("node:fs/promises");
  const found = [];
  async function walk(dir, rel, depth) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((e) => e.isFile() && e.name === "package.json")) found.push(rel);
    if (depth >= maxDepth || found.length >= maxRoots) return;
    for (const entry of entries)
      if (entry.isDirectory() && !entry.name.startsWith(".") && !["node_modules", "__pycache__", "target", "bin", "obj"].includes(entry.name))
        await walk(join(dir, entry.name), rel ? rel + "/" + entry.name : entry.name, depth + 1);
  }
  await walk(root, "", 0);
  // In a course with tracks, package roots of other tracks are not this track's concern.
  const foreign = foreignTrackPath(root);
  for (let i = found.length - 1; i >= 0; i--) if (foreign(found[i])) found.splice(i, 1);
  const members = new Set();
  for (const rel of found) {
    const manifest = await readJsonFile(join(root, rel, "package.json")).catch(() => undefined);
    const patterns = Array.isArray(manifest?.workspaces) ? manifest.workspaces : manifest?.workspaces?.packages ?? [];
    for (const pattern of patterns.filter((p) => typeof p === "string" && !p.startsWith("!"))) {
      const regex = workspacePattern(pattern);
      for (const other of found) {
        const inner = rel ? (other.startsWith(rel + "/") ? other.slice(rel.length + 1) : null) : other;
        if (inner && regex.test(inner)) members.add(other);
      }
    }
  }
  return found.filter((rel) => !members.has(rel));
}
/** installCheck for every independent package root; the course root first. */
export async function installChecks(root) {
  const results = [];
  for (const rel of await packageRoots(root)) {
    const check = await installCheck(join(resolve(root), rel));
    results.push({ ...check, dir: rel, name: rel ? "Course dependencies (" + rel + ")" : check.name });
  }
  if (!results.length || results[0].dir !== "") results.unshift({ ...(await installCheck(root)), dir: "" });
  return results;
}
export async function doctor(root, { runScript = false, onSpawn } = {}) {
  const config = hostConfig(root),
    steps = discoverSteps(root),
    checks = [];
  const manifest = JSON.parse(
    await readFile(join(root, "package.json"), "utf8").catch((e) => {
      if (e.code === "ENOENT") return "{}";
      throw e;
    }),
  );
  const minimum = manifest.engines?.node;
  const match = minimum?.match(/^>=(\d+)(?:\.(\d+))?(?:\.(\d+))?$/);
  const current = process.versions.node.split(".").map(Number);
  const required = match
    ? match.slice(1).map((x) => Number(x || 0))
    : [22, 0, 0];
  const ok =
    current[0] > required[0] ||
    (current[0] === required[0] &&
      (current[1] > required[1] ||
        (current[1] === required[1] && current[2] >= required[2])));
  checks.push({
    name: "Node.js",
    ok,
    message: `${process.versions.node}; requires ${minimum || ">=22"}`,
  });
  try {
    npmCLI();
    checks.push({ name: "npm", ok: true });
  } catch (e) {
    checks.push({ name: "npm", ok: false, message: e.message });
  }
  if (config.format === APPS_FORMAT)
    for (const dependency of [
      "vitest",
      "tsx",
      "@modelcontextprotocol/inspector",
    ]) {
      try {
        createRequire(join(resolve(root), "package.json")).resolve(
          dependency + "/package.json",
        );
        checks.push({ name: dependency, ok: true });
      } catch {
        checks.push({
          name: dependency,
          ok: false,
          message: "Run workshop setup to install course dependencies.",
        });
      }
    }
  const [rootCheck, ...nested] = await installChecks(root);
  checks.push(rootCheck);
  // Other package roots are reported only when they need attention.
  checks.push(...nested.filter((c) => !c.ok));
  const track = courseTracks(root).length ? activeTrack(root) : null;
  if (track) checks.push(...(await trackChecks(root, track, steps, { runScript, onSpawn })));
  return { ok: checks.every((c) => c.ok), steps: steps.length, ...(track ? { track: track.id } : {}), checks };
}
export const DOCTOR_SCRIPT_TIMEOUT_MS = 120000;
/**
 * Checks of one track only: its runtime adapter, the adapters its steps use
 * and, when asked, its doctor script. Another track's toolchain is never
 * checked, so a learner installs only what their track needs.
 */
async function trackChecks(root, track, steps, { runScript, onSpawn }) {
  const { registry, labConfig } = await import("./runtime.mjs");
  const checks = [];
  const runtimes = new Set([track.runtime]);
  for (const step of steps)
    try {
      runtimes.add((await labConfig(root, step.id)).runtime);
    } catch {
      // An invalid step manifest is reported by workshop validate.
    }
  for (const runtime of runtimes) {
    const name = "Runtime: " + runtime;
    const adapter = registry.get(runtime);
    if (!adapter) {
      checks.push({ name, ok: false, message: "No runtime adapter is registered for '" + runtime + "'." });
      continue;
    }
    let diagnostics;
    try {
      diagnostics = await adapter.detect({ workspaceRoot: resolve(root), env: courseEnvironment(root), signal: AbortSignal.timeout(15000), emit: () => {} });
    } catch (error) {
      diagnostics = [{ level: "error", message: error.message }];
    }
    checks.push({
      name,
      ok: !diagnostics.some((item) => item.level === "error"),
      message: diagnostics.map((item) => item.message).join("; ").slice(0, 1000),
    });
  }
  if (track.doctor) {
    const name = "Track checks (" + track.doctor + ")";
    const scripts = (await readJsonFile(join(resolve(root), "package.json")).catch(() => undefined))?.scripts ?? {};
    if (!Object.hasOwn(scripts, track.doctor))
      checks.push({ name, ok: false, status: "missing", message: "Script '" + track.doctor + "' is not in package.json." });
    else if (!runScript) checks.push({ name, ok: true, status: "not-run", script: track.doctor, message: "Not run yet." });
    else {
      let output = "";
      const result = await execute(process.execPath, [npmCLI(), "run", "--silent", track.doctor], {
        workspaceRoot: resolve(root),
        env: courseEnvironment(root),
        signal: AbortSignal.timeout(DOCTOR_SCRIPT_TIMEOUT_MS),
        onSpawn,
        emit: (event) => {
          output = (output + event.text).slice(-20000);
        },
      }).catch((error) => ({ exitCode: 1, error }));
      const ok = result.exitCode === 0 && !result.aborted;
      checks.push({
        name,
        ok,
        status: ok ? "passed" : result.aborted ? "timeout" : "failed",
        script: track.doctor,
        message: ok ? "Passed." : result.aborted ? "Timed out." : (result.error?.message ?? "Failed with exit code " + result.exitCode + "."),
        output,
      });
    }
  }
  return checks;
}
/**
 * The toolchain check of every track, for the track chooser: the track's
 * runtime adapter is detected, with nothing run inside the course. Each entry
 * is `{ready, tool, minVersion?, installUrl?, message}`; `tool` comes from the
 * track's `requires` or, without one, from the adapter's diagnostics.
 */
export async function trackToolchains(root) {
  const { registry } = await import("./runtime.mjs");
  const entries = await Promise.all(
    courseTracks(root).map(async (track) => {
      const adapter = registry.get(track.runtime);
      let diagnostics;
      if (!adapter) diagnostics = [{ level: "error", message: "No runtime adapter is registered for '" + track.runtime + "'." }];
      else
        try {
          diagnostics = await adapter.detect({ workspaceRoot: resolve(root), env: courseEnvironment(root), signal: AbortSignal.timeout(15000), emit: () => {} });
        } catch (error) {
          diagnostics = [{ level: "error", message: error.message }];
        }
      if (!Array.isArray(diagnostics)) diagnostics = [{ level: "error", message: "The runtime adapter reported no result." }];
      const ready = !diagnostics.some((item) => item?.level === "error");
      const named = /^(.+?) (?:unavailable|is not ready|available)\b/.exec(String(diagnostics[0]?.message ?? ""));
      const tool = track.requires?.tool ?? named?.[1] ?? track.runtime;
      return [
        track.id,
        {
          ready,
          tool,
          ...(track.requires?.minVersion ? { minVersion: track.requires.minVersion } : {}),
          ...(track.requires?.installUrl ? { installUrl: track.requires.installUrl } : {}),
          message: diagnostics.map((item) => String(item?.message ?? "")).join("; ").slice(0, 1000),
        },
      ];
    }),
  );
  return Object.fromEntries(entries);
}
/** doctor for every track: {<track>: report}. For authors and CI. */
export async function doctorAllTracks(root, options) {
  const reports = {};
  for (const track of courseTracks(root)) reports[track.id] = await runWithTrack(track.id, () => doctor(root, options));
  return reports;
}

export async function setupCourse(root, { emit } = {}) {
  discoverSteps(root);
  const before = await doctor(root);
  if (before.checks.some((c) => ["Node.js", "npm"].includes(c.name) && !c.ok))
    throw new Error(JSON.stringify(before));
  const result = await execute(
    process.execPath,
    [npmCLI(), "ci", "--ignore-scripts", "--no-audit", "--no-fund"],
    { workspaceRoot: resolve(root), emit, signal: AbortSignal.timeout(300000) },
  );
  if (result.exitCode !== 0 || result.aborted)
    throw new Error(
      "Dependency installation failed; fix package-lock.json or connectivity before retrying.",
    );
  // The active track's own setup script, after the shared dependencies.
  const track = courseTracks(root).length ? activeTrack(root) : null;
  if (track?.setup) {
    const scripts = (await readJsonFile(join(resolve(root), "package.json")))?.scripts ?? {};
    if (!Object.hasOwn(scripts, track.setup)) throw new Error("Track setup script '" + track.setup + "' is not in package.json");
    const ran = await execute(process.execPath, [npmCLI(), "run", track.setup], {
      workspaceRoot: resolve(root),
      env: courseEnvironment(root),
      emit,
      signal: AbortSignal.timeout(600000),
    });
    if (ran.exitCode !== 0 || ran.aborted) throw new Error("Track setup script '" + track.setup + "' failed.");
  }
  // Seed only newly created persistent workspaces; never overwrite learner work on repeated setup.
  const { selectWorkspace } = await import("./workspaces.mjs");
  await selectWorkspace(root, discoverSteps(root)[0].id);
  const resultDoctor = await doctor(root);
  if (!resultDoctor.ok) throw new Error(JSON.stringify(resultDoctor));
  return resultDoctor;
}

/**
 * One plain line for a doctor report, for `workshop setup` and `workshop doctor` (the JSON stays behind `--json`):
 * "Ready: 12 steps, every check passed. Run npm start." or "Not ready: npm: <message>; …".
 */
export function reportSummary(report) {
  if (report?.ok) return `Ready: ${report.steps} ${report.steps === 1 ? "step" : "steps"}, every check passed. Run npm start.`;
  const failing = (report?.checks ?? []).filter((c) => !c.ok).map((c) => (c.message ? `${c.name}: ${c.message}` : c.name));
  return "Not ready: " + (failing.length ? failing.join("; ") : "the checks could not run") + ". Run with --json for the full report.";
}
