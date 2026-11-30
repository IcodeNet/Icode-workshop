// In-app search: an index of every step's lessons and the course pages, in
// the active track, and a ranked search over it (title, then headings, then
// body), with snippets and match offsets. The text comes from the rendered
// lessons, which never hold an answer or explanation of a check question
// (they are fetched only after an attempt); prompts and options are indexed.
import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { stepLayout } from "../core/layout.mjs";
import { activeTrackId } from "../core/tracks.mjs";
import { courseConfig } from "./course.mjs";
import { contentConfig } from "./content-config.mjs";
import { lessonDocuments, lessonSources, renderDocument, stepQuestions } from "./lessons.mjs";
import { labConfig } from "./runtime.mjs";

export const MAX_QUERY = 100;
export const MAX_TERMS = 8;
export const MAX_RESULTS = 20;
const SNIPPET = 180;

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
const decode = (s) => s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => (ENTITIES[e.toLowerCase()] ?? (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : m)));
/**
 * `html` without the elements whose class list marks them as not lesson text, nested elements included: a check
 * question's boilerplate (its label and the static "Choose an answer" line) and author-warning or withheld
 * callouts.
 */
const NOT_LESSON_TEXT = /(^|\s)(cq-head|cq-static|question-invalid|question-withheld)(\s|$)/;
function withoutBoilerplate(html) {
  const open = /<([a-z][a-z0-9]*)\b[^>]*\bclass="([^"]*)"[^>]*>/gi;
  let out = "", at = 0;
  for (let m; (m = open.exec(html)); ) {
    if (!NOT_LESSON_TEXT.test(m[2])) continue;
    const tags = new RegExp("<(/?)" + m[1] + "\\b[^>]*>", "gi");
    tags.lastIndex = m.index + m[0].length;
    let depth = 1, end = html.length;
    for (let t; depth && (t = tags.exec(html)); ) if ((depth += t[1] ? -1 : 1) === 0) end = t.index + t[0].length;
    out += html.slice(at, m.index) + " ";
    at = end;
    open.lastIndex = end;
  }
  return out + html.slice(at);
}

/** Visible text of rendered HTML: no tags, scripts or styles; entities decoded; whitespace collapsed. */
export function htmlText(html) {
  return decode(
    withoutBoilerplate(String(html ?? ""))
      .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      // Controls and decoration are not lesson text: heading links ("#"), buttons and aria-hidden marks.
      .replace(/<a\b[^>]*\bclass="heading-anchor"[^>]*>[\s\S]*?<\/a>/gi, " ")
      .replace(/<button\b[^>]*>[\s\S]*?<\/button>/gi, " ")
      .replace(/<(\w+)\b[^>]*\baria-hidden="true"[^>]*>[^<]*<\/\1>/gi, " ")
      .replace(/<[^>]*>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}
/** Text by section: [{anchor, heading, text}], split at headings that have an id. The first section has no heading. */
export function sectionsOf(html) {
  const sections = [];
  const re = /<h([1-6])\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/h\1>/gi;
  let last = 0, current = { anchor: null, heading: "" };
  for (let m; (m = re.exec(html)); ) {
    sections.push({ ...current, text: htmlText(html.slice(last, m.index)) });
    current = { anchor: m[2], heading: htmlText(m[3]) };
    last = m.index + m[0].length;
  }
  sections.push({ ...current, text: htmlText(html.slice(last)) });
  return sections.filter((s) => s.text || s.heading);
}

/** Does `text` carry a check question's answer or explanation? (The lesson renderer refuses such a lesson already.) */
function leaksAnswer(text, questions) {
  const lower = text.toLowerCase();
  for (const q of questions) for (const secret of [q.explanationHtml, q.kind === "free" ? q.answerHtml : null]) {
    const s = htmlText(secret ?? "").toLowerCase();
    if (s.length >= 24 && lower.includes(s)) return true;
  }
  return false;
}

/** The lab.json files a step's title can come from (they may not all exist). */
function labSources(root, id) {
  let layout;
  try {
    layout = stepLayout(root, id);
  } catch {
    return [];
  }
  if (layout.apps) return [];
  if (!layout.track) return [join(root, "exercises", id, "lab.json")];
  return [...new Set([join(layout.base, "lab.json"), ...(layout.handsOn ? [join(layout.handsOn, "lab.json")] : [])])];
}

async function mtimes(paths) {
  const out = [];
  for (const path of paths) out.push(await stat(path).then((s) => s.mtimeMs, () => 0));
  return out.join(",");
}

const cache = new Map(); // root + track -> {stamp, entries}
/**
 * Every step of the active track and the course pages, shaped
 * {id, title, url, module, step, kind, text, sections}. Cached until a lesson
 * file, a step's lab.json (its title), course.json or workshop.json changes.
 */
export async function searchIndex(root) {
  root = resolve(root);
  const track = activeTrackId(root);
  const course = await courseConfig(root);
  const config = await contentConfig(root);
  const pages = ["intro", "finished"].filter((name) => typeof config.pages?.[name] === "string").map((name) => [name, join(root, ...config.pages[name].split("/"))]);
  const sources = course.ids.flatMap((id) => [...lessonSources(root, id), ...labSources(root, id)]);
  const stamp = course.ids.join(",") + "|" + (await mtimes([join(root, "course.json"), join(root, "workshop.json"), ...sources, ...pages.map(([, p]) => p)]));
  const key = root + "|" + (track ?? "");
  const cached = cache.get(key);
  // A build in progress is shared: searches that arrive while the index is being built wait for the same build.
  if (cached?.stamp === stamp) return cached.entries;
  const building = buildIndex(root, track, course, pages);
  cache.set(key, { stamp, entries: building });
  if (cache.size > 20) cache.delete(cache.keys().next().value);
  try {
    const entries = await building;
    if (cache.get(key)?.entries === building) cache.set(key, { stamp, entries });
    return entries;
  } catch (error) {
    if (cache.get(key)?.entries === building) cache.delete(key);
    throw error;
  }
}

async function buildIndex(root, track, course, pages) {
  const moduleOf = new Map();
  for (const module of course.modules ?? []) for (const id of [...(module.steps ?? []), ...(module.exercises ?? []).flatMap((e) => e.steps ?? [])]) moduleOf.set(id, module.title);
  const entries = [];
  for (const id of course.ids) {
    const [docs, lab, questions] = await Promise.all([lessonDocuments(root, id, { highlight: false, skipSymlinks: true }), labConfig(root, id).catch(() => ({})), stepQuestions(root, id, { highlight: false, skipSymlinks: true }).catch(() => null)]);
    const sections = docs.flatMap((doc) => sectionsOf(doc.html ?? ""));
    const text = sections.map((s) => s.text).join(" ");
    // Fail closed: a step whose text would carry an answer is indexed by its title only.
    // Questions that cannot be read cannot be checked against, so they count as a leak.
    const safe = questions !== null && !leaksAnswer(text + " " + sections.map((s) => s.heading).join(" "), [...questions.values()]);
    entries.push({
      id,
      title: lab.title || "Step " + id,
      url: "?step=" + id + (track ? "&track=" + track : ""),
      module: moduleOf.get(id) ?? "",
      step: id,
      kind: "lesson",
      text: safe ? text : "",
      sections: safe ? sections : [],
    });
  }
  for (const [name, path] of pages) {
    try {
      const doc = await renderDocument(root, path, { stepId: null, highlight: false });
      const sections = sectionsOf(doc.html ?? "");
      entries.push({ id: name, title: name === "intro" ? "Course home" : "Finish", url: "?page=" + name, module: "", step: "", kind: "page", text: sections.map((s) => s.text).join(" "), sections });
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  return entries;
}

/** The words of a query: at most MAX_QUERY characters, lower case, letters and digits, at most MAX_TERMS distinct words of 2+. */
export function queryTerms(q) {
  const clean = String(q ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, MAX_QUERY).toLowerCase();
  return [...new Set(clean.match(/[\p{L}\p{N}][\p{L}\p{N}._+#-]*/gu) ?? [])].map((t) => t.replace(/[._+#-]+$/, "")).filter((t) => t.length >= 2).slice(0, MAX_TERMS);
}
const count = (hay, term) => {
  let n = 0;
  for (let i = hay.indexOf(term); i >= 0 && n < 50; i = hay.indexOf(term, i + term.length)) n++;
  return n;
};
const wordStart = (hay, term) => new RegExp("(^|[^\\p{L}\\p{N}])" + term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "u").test(hay);

/** A window of `text` around its first match, with the offsets of every term inside it. */
export function snippetOf(text, terms) {
  const lower = text.toLowerCase();
  const first = Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0));
  if (!Number.isFinite(first)) return { snippet: text.slice(0, SNIPPET), highlights: [] };
  let start = Math.max(0, first - 60);
  if (start > 0) start = lower.indexOf(" ", start) + 1 || start;
  let end = Math.min(text.length, start + SNIPPET);
  if (end < text.length) end = text.lastIndexOf(" ", end) > first ? text.lastIndexOf(" ", end) : end;
  const prefix = start > 0 ? "…" : "";
  const body = text.slice(start, end);
  const snippet = prefix + body + (end < text.length ? "…" : "");
  const highlights = [];
  const low = body.toLowerCase();
  for (const t of terms) for (let i = low.indexOf(t); i >= 0; i = low.indexOf(t, i + t.length)) highlights.push([i + prefix.length, i + prefix.length + t.length]);
  highlights.sort((a, b) => a[0] - b[0]);
  return { snippet, highlights: highlights.filter((h, k) => k === 0 || h[0] >= highlights[k - 1][1]) };
}

/**
 * Ranked results for `q`: every term must appear in the title, a heading or the body. A term in the title counts
 * most (more at a word start), then in a heading, then in the body (a few occurrences); the whole query as a phrase
 * adds to each. Ties keep course order.
 */
export function searchEntries(entries, q, limit = MAX_RESULTS) {
  const terms = queryTerms(q);
  if (!terms.length) return { terms, total: 0, results: [] };
  const phrase = terms.join(" ");
  const scored = [];
  entries.forEach((entry, order) => {
    const title = entry.title.toLowerCase();
    const headings = entry.sections.map((s) => s.heading.toLowerCase());
    const body = entry.text.toLowerCase();
    let score = 0;
    for (const t of terms) {
      const inTitle = title.includes(t), inHeading = headings.some((h) => h.includes(t)), inBody = body.includes(t);
      if (!inTitle && !inHeading && !inBody) return;
      if (inTitle) score += wordStart(title, t) ? 120 : 80;
      if (inHeading) score += 30;
      score += Math.min(count(body, t), 5) * 2;
    }
    if (terms.length > 1) {
      if (title.includes(phrase)) score += 150;
      if (headings.some((h) => h.includes(phrase))) score += 40;
      if (body.includes(phrase)) score += 20;
    }
    // Where to open: the first section whose heading or text holds the most terms; among those, the one
    // whose text holds the most, so the snippet shows the words in context.
    let best = null, bestHits = 0;
    for (const s of entry.sections) {
      const text = s.text.toLowerCase(), heading = s.heading.toLowerCase();
      const inText = terms.filter((t) => text.includes(t)).length;
      const hits = terms.filter((t) => text.includes(t) || heading.includes(t)).length * 10 + inText;
      if (hits > bestHits) [best, bestHits] = [s, hits];
    }
    const holds = (text) => terms.some((t) => text.toLowerCase().includes(t));
    const source = best && holds(best.text) ? best.text : holds(entry.text) ? entry.text : best?.text || entry.text;
    const { snippet, highlights } = snippetOf(source, terms);
    scored.push({ score, order, result: { id: entry.id, title: entry.title, kind: entry.kind, module: entry.module, step: entry.step, url: entry.url, anchor: best?.anchor ?? null, heading: best?.heading ?? "", snippet, highlights } });
  });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return { terms, total: scored.length, results: scored.slice(0, limit).map((s) => s.result) };
}
