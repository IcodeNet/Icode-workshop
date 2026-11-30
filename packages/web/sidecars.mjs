// Long-lived course processes (for example a local database or mock API)
// declared in course.json `sidecars` and started with the workshop.
import { courseOperations, inScope, startScript } from "./operations.mjs";
import { courseTracks, runWithTrack, selectedTrack } from "../core/tracks.mjs";
import { registerProcess } from "./processes.mjs";

export const SIDECAR_LOG_LINES = 500;
export const SIDECAR_LINE_LIMIT = 10_000;
const sidecars = new Map();

function appendLog(state, type, text) {
  const pieces = (state.partial[type] + text).split("\n");
  state.partial[type] = pieces.pop();
  // Output is never capped in total (the line ring bounds memory); a single
  // very long line is cut so a missing newline cannot grow without bound.
  if (state.partial[type].length > SIDECAR_LINE_LIMIT) {
    pieces.push(
      state.partial[type].slice(0, SIDECAR_LINE_LIMIT) + " …[line truncated]",
    );
    state.partial[type] = "";
  }
  for (const line of pieces) state.logs.push(`[${state.name}] ${line}`);
  if (state.logs.length > SIDECAR_LOG_LINES)
    state.logs.splice(0, state.logs.length - SIDECAR_LOG_LINES);
}

function launch(root, state) {
  state.partial = { stdout: "", stderr: "" };
  state.status = "running";
  state.startedAt = new Date().toISOString();
  let session;
  try {
    // A scoped sidecar runs in its track (ICODE_TRACK); a shared one in none.
    session = runWithTrack(state.tracks ? state.track : null, () =>
      startScript(root, state.script, {
        env: { ICODE_SIDECAR: state.name },
        emit: (event) => appendLog(state, event.type, event.text),
      }),
    );
  } catch (error) {
    state.status = "failed";
    state.session = null;
    state.logs.push(`[${state.name}] failed to start: ${error.message}`);
    return;
  }
  state.session = session;
  registerProcess({
    kind: "sidecar",
    label: "Sidecar: " + state.name,
    command: ["npm", "run", state.script],
    session,
    stop: () => stopSidecar(state.name),
  });
  session.completion.then(
    (result) => {
      if (state.session !== session) return;
      for (const type of ["stdout", "stderr"])
        if (state.partial[type]) appendLog(state, type, "\n");
      state.exitCode = result.exitCode;
      state.status = state.stopping ? "stopped" : "exited";
      state.logs.push(
        `[${state.name}] process ${state.stopping ? "stopped" : "exited with code " + result.exitCode}`,
      );
      state.stopping = false;
      state.session = null;
    },
    (error) => {
      if (state.session !== session) return;
      state.status = "failed";
      state.logs.push(`[${state.name}] failed to start: ${error.message}`);
      state.session = null;
    },
  );
}

const selected = (root) => (courseTracks(root).length ? selectedTrack(root) : null);
/**
 * Start every configured sidecar not already running: shared ones, and those
 * scoped to the selected track. `onlyScoped` leaves shared sidecars alone.
 */
export async function startSidecars(root, { onlyScoped = false } = {}) {
  const { sidecars: configured } = await courseOperations(root);
  const track = selected(root);
  for (const { name, script, tracks } of configured) {
    if (!inScope({ tracks }, track) || (onlyScoped && !tracks)) continue;
    const existing = sidecars.get(name);
    if (existing?.session) continue;
    const state = existing || { name, script, logs: [], exitCode: null };
    state.script = script;
    state.tracks = tracks;
    state.track = tracks ? track : null;
    sidecars.set(name, state);
    launch(root, state);
  }
  return listSidecars();
}
/**
 * After the selected track changes: stop the sidecars scoped to other tracks
 * and start those of the selected one. Shared sidecars are not touched.
 */
export async function syncSidecars(root) {
  const { sidecars: configured } = await courseOperations(root);
  const track = selected(root);
  for (const { name, tracks } of configured) {
    const state = sidecars.get(name);
    if (!tracks || !state?.session) continue;
    // Also restart one that runs for a different track of its list.
    if (!tracks.includes(track) || state.track !== track) await stopSidecar(name).catch(() => {});
  }
  return startSidecars(root, { onlyScoped: true });
}
export function listSidecars() {
  return [...sidecars.values()].map((s) => ({
    name: s.name,
    script: s.script,
    ...(s.tracks ? { tracks: s.tracks, track: s.track } : {}),
    status: s.status,
    pid: s.session?.pid ?? null,
    startedAt: s.startedAt,
    exitCode: s.exitCode,
  }));
}
export function sidecarLogs(name) {
  const state = sidecars.get(name);
  if (!state) throw new Error("Unknown sidecar");
  return { name, logs: [...state.logs] };
}
export async function stopSidecar(name) {
  const state = sidecars.get(name);
  if (!state) throw new Error("Unknown sidecar");
  if (state.session) {
    state.stopping = true;
    await state.session.stop();
  }
  return { stopped: true };
}
export async function restartSidecar(root, name) {
  const { sidecars: configured } = await courseOperations(root);
  const config = configured.find((s) => s.name === name);
  if (!config) throw new Error("Unknown sidecar");
  const track = selected(root);
  if (!inScope(config, track)) throw new Error("This sidecar belongs to another track");
  await stopSidecar(name).catch(() => {});
  const state = sidecars.get(name) || { name, logs: [], exitCode: null };
  state.script = config.script;
  state.tracks = config.tracks;
  state.track = config.tracks ? track : null;
  sidecars.set(name, state);
  state.logs.push(`[${name}] restarting`);
  launch(root, state);
  return { restarted: true };
}
export async function stopAllSidecars() {
  await Promise.allSettled([...sidecars.keys()].map(stopSidecar));
}
/** Synchronous last-resort cleanup for process exit. */
export function killAllSidecarsNow() {
  for (const state of sidecars.values()) state.session?.killNow?.();
}
