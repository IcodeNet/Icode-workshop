// The toolchain check of a track, in words: on its card in the track chooser
// (docs/course-tracks.md) and in the message of a run that finds no toolchain.

/** What a check says a track needs: ".NET SDK 10 or later". */
const need = (check) => check.tool + (check.minVersion ? " " + check.minVersion + " or later" : "");
const later = (check) => check.minVersion + " or later";

/** The numeric parts of a version ("v22.3.1", "10.0.100-rc.1" → [22, 3, 1]), or null. */
function versionParts(value) {
  const match = /^v?(\d+(?:\.\d+)*)/.exec(String(value ?? "").trim());
  return match ? match[1].split(".").map(Number) : null;
}
/**
 * Whether version `found` is `minimum` or later, comparing numeric parts
 * ("10.0.100" ≥ "10", "22.1" < "22.10"); null when either is not a version.
 * Pre-release tags are ignored, so "10.0.100-rc.1" meets a minimum of "10.0.100".
 */
export function atLeast(found, minimum) {
  const a = versionParts(found),
    b = versionParts(minimum);
  if (!a || !b) return null;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0,
      y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

/**
 * The state of a track's toolchain from what the adapter detected:
 * "missing" (detect reported an error), "too-old" (the found version is below
 * minVersion), "unchecked" (found, but the adapter reports no version to
 * compare with minVersion) or "ready" (found, and the version is compared or
 * the track declares no minVersion).
 */
export function toolchainState({ found, version, minVersion }) {
  if (!found) return "missing";
  if (!minVersion) return "ready";
  const enough = atLeast(version, minVersion);
  return enough === null ? "unchecked" : enough ? "ready" : "too-old";
}

const TOOL_NAMES = { node: "Node.js", python: "Python", dotnet: ".NET SDK", rust: "Rust", jupyter: "Jupyter", docker: "Docker" };
/**
 * The name of a track's tool: the track's requires.tool, otherwise the tool
 * the adapter names in its diagnostics, otherwise a display name for the
 * runtime id.
 */
export function toolName(runtime, diagnostics, requires) {
  if (requires?.tool) return requires.tool;
  const named = /^(.+?) (?:unavailable|is not ready|available)\b/.exec(String(diagnostics?.[0]?.message ?? ""));
  return named?.[1] ?? TOOL_NAMES[runtime] ?? runtime;
}

/** An install link the card may show: https only. */
export const safeInstallUrl = (url) => (typeof url === "string" && /^https:\/\//.test(url) ? url : null);

/**
 * The status a track card shows: `{tone, label, detail?, link?}` for a Badge
 * and an install link, or null when there is nothing to say. `check` is
 * undefined while the check runs and null when it could not be read. A
 * missing toolchain never blocks the choice. Only a compared version, or a
 * track without minVersion, is shown as Ready.
 */
export function trackCheckText(check) {
  if (check === undefined) return { tone: "info", label: "Checking the toolchain…" };
  if (!check || typeof check.tool !== "string" || !check.tool) return null;
  const state = check.state ?? (check.ready ? "ready" : "missing");
  const link = safeInstallUrl(check.installUrl);
  const found = check.version ? "Found " + check.version : "";
  switch (state) {
    case "ready":
      return { tone: "success", label: "Ready", detail: "Uses " + need(check) + (found ? " · " + found : "") };
    case "unchecked":
      return { tone: "info", label: "Found " + check.tool, detail: "Version not checked; this track needs " + later(check) };
    case "too-old":
      return { tone: "warning", label: "Needs " + need(check), detail: found, ...(link ? { link } : {}) };
    default:
      return { tone: "warning", label: "Needs " + need(check), ...(link ? { link } : {}) };
  }
}

/** The same check in one line, for the sidebar's track checks and the CLI doctor. */
export function trackCheckLine(check) {
  const text = trackCheckText(check);
  if (!text) return "";
  return text.label + (text.detail ? ": " + text.detail : "") + (text.link ? ". Install it from " + text.link : "") + ".";
}

/**
 * A run diagnostic split around its install link: [before, url, after], or
 * [message] when it names none. Only an https link the course declared and the
 * message contains becomes a link.
 */
export function splitInstallLink(item) {
  const message = String(item?.message ?? "");
  const url = item?.installUrl;
  if (typeof url !== "string" || !/^https:\/\//.test(url)) return [message];
  const at = message.indexOf(url);
  if (at < 0) return [message];
  return [message.slice(0, at), url, message.slice(at + url.length)];
}
