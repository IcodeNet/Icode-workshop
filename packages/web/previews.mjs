import { uiPortFrom } from "./origins.mjs";
import { courseEnvironment } from "./setup.mjs";
import { executionWorkspace } from "./variants.mjs";
import { startProcess } from "../adapter-api/node.mjs";
import { labConfig } from "./runtime.mjs";
import { registerProcess } from "./processes.mjs";
import { activeTrackId, trackKey } from "../core/tracks.mjs";
const sessions = new Map();
export function validatePreview(preview) {
  if (preview === undefined) return undefined;
  if (
    !preview ||
    !Array.isArray(preview.command) ||
    !preview.command.length ||
    preview.command.some((x) => typeof x !== "string" || !x) ||
    !Number.isInteger(preview.port) ||
    preview.port < 1024 ||
    preview.port > 65535 ||
    [4317, 5173, Number(process.env.WORKSHOP_API_PORT ?? 4317), uiPortFrom(process.env), Number(process.env.WORKSHOP_SANDBOX_PORT ?? 4318)].includes(preview.port)
  )
    throw new Error("Invalid preview configuration");
  return { command: preview.command, port: preview.port };
}
// Previews are keyed by track and step: the same step ID in two tracks is two
// previews. `root` is omitted only by callers that hold a key already.
const keyOf = (id, root) => (root === undefined ? id : trackKey(root, id));
async function stopKey(key) {
  const session = sessions.get(key);
  if (session) {
    await session.stop();
    await session.cleanup?.();
    if (sessions.get(key) === session) sessions.delete(key);
  }
  return { running: false };
}
export const stopPreview = (id, root) => stopKey(keyOf(id, root));
export async function startPreview(root, id, variant = "playground") {
  const config = await labConfig(root, id);
  if (!config.preview) throw new Error("This lab has no preview");
  const key = keyOf(id, root);
  const track = activeTrackId(root);
  await stopKey(key);
  const { port, command } = config.preview;
  if ([...sessions.values()].some((s) => s.port === port))
    throw new Error("Preview port already used by another lab");
  // Refuse to claim an unrelated process as the newly launched preview.
  try {
    await fetch("http://127.0.0.1:" + port, {
      signal: AbortSignal.timeout(400),
    });
    throw Object.assign(new Error("Preview port already occupied"), {
      code: "PORT_OCCUPIED",
      port,
    });
  } catch (e) {
    if (e.code === "PORT_OCCUPIED") throw e;
  }
  let output = "",
    finished = false;
  const workspace = await executionWorkspace(root, id, variant);
  const session = startProcess(command[0], command.slice(1), {
    workspaceRoot: workspace.path,
    env: { ...courseEnvironment(root), PORT: String(port), HOST: "127.0.0.1" },
    emit: (e) => {
      output = (output + e.text).slice(-10000);
    },
  });
  session.cleanup = workspace.cleanup;
  session.port = port;
  session.variant = variant;
  session.step = id;
  session.track = track;
  sessions.set(key, session);
  registerProcess({
    kind: "preview",
    label: "Preview " + id + " (" + variant + (track ? ", " + track : "") + ")",
    command,
    port,
    session,
    stop: () => stopKey(key),
  });
  session.completion.then(
    () => {
      finished = true;
      workspace.cleanup().catch(() => {});
      if (sessions.get(key) === session) sessions.delete(key);
    },
    () => {
      finished = true;
      workspace.cleanup().catch(() => {});
      if (sessions.get(key) === session) sessions.delete(key);
    },
  );
  const url = "http://127.0.0.1:" + port;
  for (let i = 0; i < 100; i++) {
    if (finished) throw new Error("Preview exited: " + output);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(300) });
      if (response.ok && !finished) return { running: true, url };
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  await stopKey(key);
  throw new Error("Preview did not become ready: " + output);
}
export async function stopAllPreviews() {
  await Promise.all([...sessions.keys()].map(stopKey));
}

/** Running previews; with `root`, those of the active track only. */
export function runningPreviews(root) {
  const track = root === undefined ? undefined : activeTrackId(root);
  return [...sessions.values()]
    .filter((s) => track === undefined || (s.track ?? null) === track)
    .map((s) => ({
      id: s.step,
      port: s.port,
      variant: s.variant,
      ...(s.track ? { track: s.track } : {}),
    }));
}
