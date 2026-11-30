// "Report an issue": a GitHub new-issue link with a prefilled title and body.
// The body names the step, the track, the engine and course commits and the
// browser; it never carries file contents, tokens, home-folder paths or
// environment values, and the whole URL stays under GitHub's length limit.

/** GitHub answers 414 above about 8 KB of URL; stay well below it. */
export const MAX_URL = 7000;

const HOME_PATH = /(?:\/(?:Users|home)\/[^/\s)"'`]+|[A-Za-z]:\\Users\\[^\\\s)"'`]+|~(?=[\/\\]))(?:[\/\\][^\s)"'`]*)?/g;
const SECRET = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*|[A-Fa-f0-9]{32,}|[A-Za-z0-9+/_-]{40,}={0,2})\b/g;
const ENV_VALUE = /\b[A-Z][A-Z0-9_]{2,}=\S+/g;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** Text that may go into an issue: no home-folder paths, token-like strings, VAR=value pairs or control characters. */
export function scrub(value, max = 300) {
  return String(value ?? "")
    .replace(CONTROL, "")
    .replace(HOME_PATH, "[path]")
    .replace(ENV_VALUE, "[value]")
    .replace(SECRET, "[hidden]")
    .trim()
    .slice(0, max);
}

const COMMIT = /^[0-9a-f]{7,40}$/;
/** The browser and OS, from navigator.userAgentData when the browser has it, else the user agent string. */
export function browserLine(nav = globalThis.navigator) {
  const data = nav?.userAgentData;
  if (data?.brands?.length) {
    const brands = data.brands.filter((b) => !/not.?a.?brand/i.test(b.brand)).map((b) => b.brand + " " + b.version);
    return scrub(brands.join(", ") + (data.platform ? " on " + data.platform : "") + (data.mobile ? " (mobile)" : ""), 200);
  }
  return scrub(nav?.userAgent ?? "unknown", 200);
}

/** The issue title: the step and its title, ready for the learner to complete. */
export function issueTitle({ stepNumber, stepTitle } = {}) {
  const where = stepNumber ? "Step " + scrub(stepNumber, 20) + (stepTitle ? ": " + scrub(stepTitle, 120) : "") : "Course";
  return where + " – ";
}

/** The issue body: what to write, then the facts the course maintainers need. Every value is scrubbed. */
export function issueBody({ stepNumber, stepTitle, track, engine, course, browser } = {}) {
  const facts = [
    stepNumber ? "- Step: " + scrub(stepNumber, 20) + (stepTitle ? " (" + scrub(stepTitle, 120) + ")" : "") : null,
    track ? "- Track: " + scrub(track, 60) : null,
    "- Engine commit: " + (COMMIT.test(engine ?? "") ? engine : "unknown"),
    "- Course commit: " + (COMMIT.test(course ?? "") ? course : "unknown"),
    "- Browser and OS: " + (browser ? scrub(browser, 200) : "unknown"),
  ].filter(Boolean);
  return [
    "### What happened",
    "",
    "",
    "### What you expected",
    "",
    "",
    "### Steps to reproduce",
    "",
    "1. ",
    "",
    "### About this report",
    "",
    ...facts,
    "",
    "<!-- Written by the workshop. It holds no code, file contents, paths or tokens; add only what you choose to share. -->",
  ].join("\n");
}

/**
 * The new-issue URL for `base` (https://github.com/<owner>/<repo>/issues/new), or null for any other base.
 * The body is shortened, never the base or the title, when the URL would pass MAX_URL.
 */
export function issueUrl(base, info = {}) {
  if (!/^https:\/\/github\.com\/[\w.-]{1,100}\/[\w.-]{1,100}\/issues\/new$/.test(base ?? "")) return null;
  const title = issueTitle(info);
  let body = issueBody(info);
  const build = () => base + "?title=" + encodeURIComponent(title) + "&body=" + encodeURIComponent(body);
  let url = build();
  while (url.length > MAX_URL && body.length > 0) {
    body = body.slice(0, Math.floor(body.length * 0.9));
    url = build();
  }
  return url;
}
