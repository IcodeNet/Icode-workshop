// The toolchain check of a track, in words: on its card in the track chooser
// (docs/course-tracks.md) and in the message of a run that finds no toolchain.

/** What a check says a track needs: ".NET SDK 10 or later". */
const need = (check) => check.tool + (check.minVersion ? " " + check.minVersion + " or later" : "");

/**
 * The status a track card shows: `{tone, label, detail?}` for a Badge, or null
 * when there is nothing to say. `check` is undefined while the check runs and
 * null when it could not be read. A missing toolchain never blocks the choice.
 */
export function trackCheckText(check) {
  if (check === undefined) return { tone: "info", label: "Checking the toolchain…" };
  if (!check || typeof check.tool !== "string" || !check.tool) return null;
  return check.ready ? { tone: "success", label: "Ready", detail: "Uses " + need(check) } : { tone: "warning", label: "Needs " + need(check) };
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
