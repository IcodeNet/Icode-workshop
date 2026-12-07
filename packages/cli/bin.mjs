#!/usr/bin/env node
import { uiPortFrom } from "../web/origins.mjs";
import { setupCourse, doctor, reportSummary } from "../web/setup.mjs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { startProcess } from "../adapter-api/node.mjs";
import { fileURLToPath } from "node:url";
import { courseConfig, readProgress } from "../web/course.mjs";
import { selectWorkspace, replaceWorkspace } from "../web/workspaces.mjs";
import { testLab, labConfig } from "../web/runtime.mjs";
import { courseRoot, listFiles, readProjectFile } from "../web/files.mjs";
import { courseOperations } from "../web/operations.mjs";
import { resolveHooks } from "../web/hooks.mjs";
import { readFile } from "node:fs/promises";
import { validateBackupConfig } from "../web/workspaces.mjs";
import { outputPatterns } from "../web/exclusions.mjs";
import { listSaved, savePlayground, restoreSaved, savedConfig, savedFilesPath } from "../web/saved-playgrounds.mjs";
import { withPlaygroundHooks } from "../web/playground-ops.mjs";
import { diffSides, ignorePatterns, compileIgnore } from "../web/diff.mjs";
import { updateStatus, checkForUpdates, applyUpdate } from "../web/update.mjs";
import { contentConfig } from "../web/content-config.mjs";
import { validateQuestions, validateUiReferences } from "../web/lessons.mjs";
import { migrateLegacyStateOnce } from "../core/legacy-state.mjs";
import { courseTracks, defaultTrack, enterTrack, resolveTrack, runWithTrack, selectTrack, selectedTrack, trackSteps } from "../core/tracks.mjs";
import { allProgress } from "../web/course.mjs";
import { doctorAllTracks } from "../web/setup.mjs";
import { validateTrackCourse, acceptanceRun } from "../web/track-validate.mjs";
import { issueCertificate, readCertificateFile, recordPass, verifyCertificate } from "../web/certificate.mjs";
const args = process.argv.slice(2),
  command = args[0],
  contentFlag = args.indexOf("--content");
// The course folder's true location: symlinked folders above it are followed; the folder itself and anything inside it must not be a symlink.
const content = courseRoot(contentFlag < 0 ? "." : (args[contentFlag + 1] ?? "."));
const id = args[1];
const flagValue = (name) => {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const value = args[at + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(name + " needs a value");
  return value;
};
const tracksSummary = () => ({
  selected: selectedTrack(content),
  tracks: courseTracks(content).map((track) => ({ id: track.id, title: track.title, ...(track.language ? { language: track.language } : {}), runtime: track.runtime, steps: trackSteps(content, track).length, ...(track.entitlement ? { entitlement: track.entitlement } : {}) })),
});
/** Everything `validate` checks for one track (or a course without tracks). */
async function validateOutline() {
  const course = await courseConfig(content);
  for (const step of course.ids) {
    const config = await labConfig(content, step);
    for (const variant of ["problem", "solution"]) {
      const files = await listFiles(content, step, variant);
      if (!files.includes(config.entry))
        throw new Error(step + ": missing entry in " + variant);
      for (const name of files)
        await readProjectFile(content, step, name, variant);
    }
  }
  const operations = await courseOperations(content);
  // Hooks, saved-playground limits and diff ignore rules fail validation loudly.
  for (const step of course.ids) await resolveHooks(content, { stepId: step });
  await savedConfig(content);
  const manifest = JSON.parse(await readFile(resolve(content, "course.json"), "utf8").catch(() => "{}"));
  validateBackupConfig(manifest.backups);
  const warnings = [];
  if (manifest.uiReferences !== undefined && (typeof manifest.uiReferences !== "object" || manifest.uiReferences === null || !["boolean", "undefined"].includes(typeof manifest.uiReferences.autoLink)))
    warnings.push('Content warning: uiReferences must be an object such as { "autoLink": false }; bold UI labels link automatically.');
  await outputPatterns(content, course.ids);
  compileIgnore(await ignorePatterns(content, []));
  // Content settings are optional: invalid ones are dropped, reported here.
  const contentSettings = await contentConfig(content);
  for (const warning of contentSettings.warnings) warnings.push("Content warning: " + warning);
  // Check questions: every invalid block is reported with its file and line.
  const pages = Object.values(contentSettings.pages || {}).filter((p) => typeof p === "string").map((p) => resolve(content, ...p.split("/")));
  const questions = await validateQuestions(content, course.ids, pages);
  // UI references to unknown targets read as bold text: warnings, not failures.
  for (const p of await validateUiReferences(content, course.ids, pages)) warnings.push(`${p.file}:${p.line}: warning: ${p.message}`);
  if (questions.problems.length) {
    for (const p of questions.problems) console.error(`${p.file}:${p.line}: invalid check question: ${p.message}`);
    throw new Error(questions.problems.length + " check question problem" + (questions.problems.length === 1 ? "" : "s") + " found");
  }
  return { course, operations, questions, warnings };
}
/** `validate --run`: starters fail, solutions pass. Returns the number of failures. */
async function acceptance(ids, label) {
  const results = await acceptanceRun(content, ids, {
    emit: (r) => console.log((r.ok ? "ok   " : "FAIL ") + label + r.id + ": problem " + r.problem + ", solution " + r.solution + (r.ok ? "" : " — " + r.message)),
  });
  return results.filter((r) => !r.ok).length;
}
async function validateTracks() {
  const only = flagValue("--track");
  if (only !== undefined) resolveTrack(content, only);
  const structure = await validateTrackCourse(content, { only });
  if (structure.errors.length) {
    if (args.includes("--json")) console.log(JSON.stringify({ valid: false, errors: structure.errors, tracks: structure.report }, null, 2));
    for (const error of structure.errors) console.error(error);
    throw new Error(structure.errors.length + " track problem" + (structure.errors.length === 1 ? "" : "s") + " found");
  }
  let failures = 0;
  const lines = [];
  const warnings = [];
  let last;
  for (const track of courseTracks(content)) {
    if (only && only !== track.id) continue;
    await runWithTrack(track.id, async () => {
      let checked;
      try {
        checked = await validateOutline();
      } catch (error) {
        throw new Error("track " + track.id + ": " + error.message);
      }
      last = checked;
      warnings.push(...checked.warnings);
      lines.push(track.id + " " + checked.course.ids.length + (checked.course.ids.length === 1 ? " step" : " steps"));
      if (args.includes("--run")) failures += await acceptance(checked.course.ids, track.id + " ");
    });
  }
  for (const warning of new Set(warnings)) console.warn(warning);
  if (failures) throw new Error(failures + " step" + (failures === 1 ? "" : "s") + " failed the acceptance run");
  if (args.includes("--json"))
    return console.log(JSON.stringify({ valid: true, title: last.course.title, tracks: structure.report, actions: last.operations.actions.length, indicators: last.operations.indicators.length, sidecars: last.operations.sidecars.length, questions: last.questions.count }, null, 2));
  return console.log(
    "Valid course: " + last.course.title + " (tracks: " + lines.join(", ") + "; " + last.operations.actions.length + " actions, " + last.operations.indicators.length + " indicators, " + last.operations.sidecars.length + " sidecars, " + last.questions.count + " check questions)",
  );
}
// How to choose a track, as the learner types it: a course wrapper passes its own command in ICODE_TRACK_CMD
// (for example "npm run track"); otherwise the engine CLI.
const TRACK_CMD = /^[A-Za-z0-9 ._:\/-]{1,60}$/.test(process.env.ICODE_TRACK_CMD ?? "") ? process.env.ICODE_TRACK_CMD.trim() : "workshop track";
const chooseTrack = () => TRACK_CMD + " <id> (" + courseTracks(content).map((t) => t.id).join(", ") + ")";
async function main() {
  const tracked = command !== undefined && courseTracks(content).length > 0;
  // A learner's state from before the course had tracks moves into the default track, once.
  if (tracked) migrateLegacyStateOnce(content);
  // Verifying a record reads only that file: no course and no track needed.
  if (command === "certificate" && args.includes("--verify")) {
    const file = flagValue("--verify");
    const check = verifyCertificate(await readCertificateFile(file));
    if (!check.valid) throw new Error("Not valid: " + check.reason);
    return console.log("Valid certificate record (verification " + check.code + ")");
  }
  if (command === "tracks") return console.log(JSON.stringify(tracksSummary(), null, 2));
  if (command === "track") {
    if (!tracked) throw new Error("This course has no tracks");
    if (id === undefined || id.startsWith("--")) {
      const selected = selectedTrack(content);
      if (!selected) throw new Error("No track is selected. Choose one with: " + chooseTrack());
      return console.log(selected);
    }
    return console.log("Selected track: " + selectTrack(content, id));
  }
  if (command === "validate" && tracked) return validateTracks();
  if (command === "doctor" && args.includes("--all-tracks")) {
    const reports = await doctorAllTracks(content, { runScript: true });
    console.log(JSON.stringify(reports, null, 2));
    process.exitCode = Object.values(reports).every((report) => report.ok) ? 0 : 1;
    return;
  }
  if (command === "progress" && args.includes("--all-tracks")) return console.log(JSON.stringify({ selected: selectedTrack(content), tracks: await allProgress(content) }, null, 2));
  // Every other command runs in one track: --track, otherwise the selected one.
  const requested = flagValue("--track");
  if (tracked || requested !== undefined) {
    let track = resolveTrack(content, requested);
    // setup and doctor never dead-end: with nothing selected they run in the course default and say so.
    if (tracked && !track && (command === "setup" || command === "doctor") && (track = defaultTrack(content)))
      console.error(
        "No track selected: " + command + " uses the course default, " + track + ". Choose a track with: " + chooseTrack(),
      );
    if (tracked && !track && command !== "start")
      throw new Error("Choose a track first: " + chooseTrack() + ", or pass --track <id>");
    enterTrack(track);
  }
  // setup and doctor end with one plain line; --json prints the full report instead.
  const report = (r) => console.log(args.includes("--json") ? JSON.stringify(r, null, 2) : reportSummary(r));
  if (command === "doctor") { const r = await doctor(content, { runScript: true }); report(r); process.exitCode = r.ok ? 0 : 1; return; }
  if (command === "setup") return report(await setupCourse(content, { emit: (e) => process.stdout.write(e.text) }));
  if (command === "list")
    return console.log((await courseConfig(content)).ids.join("\n"));
  if (command === "set") return console.log(await selectWorkspace(content, id));
  if (command === "reset")
    return console.log(await replaceWorkspace(content, id));
  if (command === "progress")
    return console.log(JSON.stringify(await readProgress(content), null, 2));
  if (command === "test") {
    const result = await testLab(content, id, {
      emit: (e) => process.stdout.write(e.text),
    });
    // A failed write is logged and never changes the result or the exit code.
    if (result.passed) await recordPass(content, id).catch((error) => console.error("Pass not recorded for " + id + ": " + error.message));
    console.log(result.passed ? "\nPASS" : "\nFAIL\n" + result.output);
    process.exitCode = result.passed ? 0 : 1;
    return;
  }
  if (command === "certificate") {
    const { record, path } = await issueCertificate(content, { name: args.includes("--name") ? flagValue("--name") : undefined });
    console.log("Certificate of completion: " + record.course.title + " (" + record.steps.length + " hands-on step" + (record.steps.length === 1 ? "" : "s") + " passed)");
    console.log("Signed record: " + path);
    return console.log("Verification: " + verifyCertificate(record).code);
  }
  if (command === "validate") {
    if (args.includes("--track")) throw new Error("This course declares no tracks; validate it without --track");
    const { course, operations, questions, warnings } = await validateOutline();
    for (const warning of warnings) console.warn(warning);
    if (args.includes("--run")) {
      const failures = await acceptance(course.ids, "");
      if (failures) throw new Error(failures + " step" + (failures === 1 ? "" : "s") + " failed the acceptance run");
    }
    if (args.includes("--json"))
      return console.log(JSON.stringify({ valid: true, title: course.title, steps: course.ids.length, actions: operations.actions.length, indicators: operations.indicators.length, sidecars: operations.sidecars.length, questions: questions.count }, null, 2));
    return console.log(
      "Valid course: " + course.title + " (" + course.ids.length + " steps, " + operations.actions.length + " actions, " + operations.indicators.length + " indicators, " + operations.sidecars.length + " sidecars, " + questions.count + " check questions)",
    );
  }
  if (command === "saved") {
    const sub = args[2];
    if (!sub || sub === "list") return console.log(JSON.stringify(await listSaved(content, id), null, 2));
    if (sub === "save")
      return console.log(JSON.stringify(await savePlayground(content, id, { label: args[3] && !args[3].startsWith("--") ? args[3] : "", source: { step: id, variant: "playground" } }), null, 2));
    if (sub === "restore") {
      const savedId = args[3];
      const srcDir = await savedFilesPath(content, id, savedId);
      const result = await withPlaygroundHooks(content, id, { operation: "restore", source: { step: id, variant: "saved", savedId }, srcDir }, async () => {
        const restored = await restoreSaved(content, id, savedId);
        return { ...(await selectWorkspace(content, id)), backup: restored.previous };
      });
      const { code, ...summary } = result;
      return console.log(JSON.stringify(summary, null, 2));
    }
    throw new Error("Usage: workshop saved <id> [list|save [label]|restore <savedId>]");
  }
  if (command === "update") {
    if (!args.includes("--apply")) return console.log(JSON.stringify(args.includes("--offline") ? await updateStatus(content) : await checkForUpdates(content), null, 2));
    const confirmAt = args.indexOf("--confirm");
    const result = await applyUpdate(content, {
      confirm: confirmAt < 0 ? undefined : args[confirmAt + 1],
      stash: args.includes("--stash"),
      emit: (e) => process.stdout.write(e.text ?? ""),
    });
    return console.log(JSON.stringify(result, null, 2));
  }
  if (command === "diff" && args[2] && !args[2].startsWith("--")) {
    const result = await diffSides(content, args[1], args[2], { whitespace: args.includes("--ignore-whitespace") });
    for (const file of result.files) {
      console.log("--- " + result.a + "/" + (file.from ?? file.path));
      console.log("+++ " + result.b + "/" + file.path + (file.note ? "  (" + file.note + ")" : ""));
      for (const hunk of file.hunks ?? [])
        console.log("@@ -" + hunk.aStart + "," + hunk.aLines + " +" + hunk.bStart + "," + hunk.bLines + " @@\n" + hunk.lines.map((l) => l.t + l.text).join("\n"));
    }
    return;
  }
  if (command === "diff") {
    const names = new Set([
      ...(await listFiles(content, id)),
      ...(await listFiles(content, id, "solution")),
    ]);
    for (const name of names) {
      const read = async (variant) => {
        try {
          return await readProjectFile(content, id, name, variant);
        } catch (e) {
          if (e.code === "ENOENT") return null;
          throw e;
        }
      };
      const before = await read("playground"),
        after = await read("solution");
      if (before !== after)
        console.log(JSON.stringify({ name, before, after }));
    }
    return;
  }
  if (command === "start") {
    uiPortFrom(process.env); // a bad WORKSHOP_UI_PORT stops here, before anything starts
    const cwd = fileURLToPath(new URL("../web/", import.meta.url));
    const env = { ...process.env, WORKSHOP_CONTENT: content };
    const require = createRequire(
      new URL("../web/package.json", import.meta.url),
    );
    const vite = resolve(
      require.resolve("vite/package.json"),
      "../bin/vite.js",
    );
    const context = {
      workspaceRoot: cwd,
      env,
      emit: ({ type, text }) => process[type].write(text),
    };
    const sessions = [];
    let closing;
    const stop = () =>
      (closing ??= Promise.allSettled(sessions.map((s) => s.stop())));
    const onSignal = () => {
      void stop();
    };
    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);
    try {
      sessions.push(startProcess(process.execPath, ["server.mjs"], context));
      sessions.push(
        startProcess(process.execPath, [vite, "--host", "127.0.0.1"], context),
      );
      const result = await Promise.race(sessions.map((s) => s.completion));
      if (!closing) process.exitCode = result.exitCode ?? 1;
    } finally {
      await stop();
      process.removeListener("SIGINT", onSignal);
      process.removeListener("SIGTERM", onSignal);
    }
    return;
  }
  throw new Error(
    "Usage: workshop setup [--json]|doctor [--json] [--all-tracks]|list|set <id>|reset <id>|test <id>|diff <id>|diff <side> <side>|saved <id> [list|save|restore <savedId>]|update [--offline|--apply --confirm update [--stash]]|progress [--all-tracks]|certificate [--name <name>]|certificate --verify <file>|validate [--run] [--track <id>] [--json]|tracks|track [<id>]|start --content <path> [--track <id>]",
  );
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
