// In-app search: text from rendered lessons, the ranking, snippets, the query limits and the rule that no
// answer or explanation of a check question is ever indexed.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runWithTrack } from "../core/tracks.mjs";
import { MAX_QUERY, MAX_TERMS, htmlText, queryTerms, searchEntries, searchIndex, sectionsOf, snippetOf } from "./search.mjs";
import { tracksCourse } from "./test-support/tracks-course.mjs";
import { handleUx } from "./ux-routes.mjs";

const entry = (id, title, sections) => ({ id, title, kind: "lesson", module: "M", step: id, url: "?step=" + id, sections, text: sections.map((s) => s.text).join(" ") });

test("HTML becomes visible text and sections split at headings with ids", () => {
  assert.equal(htmlText('<p>Hybrid &amp; <b>vector</b>&nbsp;search</p><script>alert("x")</script><style>p{}</style>'), "Hybrid & vector search");
  assert.equal(htmlText('<div class="heading-row"><h2 id="h-a">Task</h2><a href="#h-a" class="heading-anchor" aria-label="Link"><span aria-hidden="true">#</span></a></div><pre><button class="copy-code">Copy</button><code>x = 1</code></pre>'), "Task x = 1");
  assert.deepEqual(sectionsOf('<p>Intro text</p><h2 id="rrf">Reciprocal rank fusion</h2><p>Merges two lists.</p><h3 id="k">The k constant</h3><p>Usually 60.</p>'), [
    { anchor: null, heading: "", text: "Intro text" },
    { anchor: "rrf", heading: "Reciprocal rank fusion", text: "Merges two lists." },
    { anchor: "k", heading: "The k constant", text: "Usually 60." },
  ]);
});

test("queries are limited and cleaned: length, control characters, short words and the number of words", () => {
  assert.deepEqual(queryTerms("  Hybrid   SEARCH  a "), ["hybrid", "search"]);
  assert.deepEqual(queryTerms("rrf\u0000\u001b[31m k"), ["rrf", "31m"]);
  assert.equal(queryTerms("w".repeat(500))[0].length, MAX_QUERY);
  assert.equal(queryTerms(Array.from({ length: 20 }, (_, i) => "word" + i).join(" ")).length, MAX_TERMS);
  assert.deepEqual(queryTerms("<script>alert(1)</script>"), ["script", "alert", "script"].filter((v, i, a) => a.indexOf(v) === i));
  assert.deepEqual(searchEntries([entry("01", "Anything", [])], "").results, []);
});

test("ranking: title, then headings, then body; every word must match; ties keep course order", () => {
  const entries = [
    entry("01", "Analyzers", [{ anchor: null, heading: "", text: "Hybrid search mentioned once in passing." }]),
    entry("02", "Query syntax", [{ anchor: "hybrid", heading: "Hybrid queries", text: "Combine keyword and vector." }]),
    entry("03", "Hybrid search with RRF", [{ anchor: "h-top", heading: "Hybrid search with RRF", text: "" }, { anchor: "h-why", heading: "Why", text: "Hybrid search merges lists by reciprocal rank fusion." }]),
    entry("04", "Vectors", [{ anchor: null, heading: "", text: "Nothing about the other word." }]),
  ];
  const { results, total } = searchEntries(entries, "hybrid");
  assert.equal(total, 3);
  assert.deepEqual(results.map((r) => r.id), ["03", "02", "01"]);
  assert.equal(results[1].anchor, "hybrid", "the result opens at the matching section");
  assert.equal(results[0].anchor, "h-why", "a heading with no text of its own is passed over for the section that holds the word");
  assert.match(results[0].snippet, /^Hybrid search merges/);
  assert.deepEqual(searchEntries(entries, "hybrid vector").results.map((r) => r.id), ["02"], "all words must match");
  assert.deepEqual(searchEntries([entry("05", "Same", []), entry("06", "Same", [])], "same").results.map((r) => r.id), ["05", "06"]);
  assert.equal(searchEntries(Array.from({ length: 50 }, (_, i) => entry(String(i), "Step " + i, [])), "step").results.length, 20);
});

test("snippets: a window around the first match, with the offsets of every term", () => {
  const text = "A ".repeat(100) + "the reciprocal rank fusion merges ranked lists " + "B ".repeat(100);
  const { snippet, highlights } = snippetOf(text, ["rank"]);
  assert.ok(snippet.startsWith("…") && snippet.endsWith("…"));
  assert.ok(snippet.length <= 182);
  for (const [s, e] of highlights) assert.equal(snippet.slice(s, e).toLowerCase(), "rank");
  assert.equal(highlights.length, 2, "rank and the rank in ranked");
});

test("the index holds the lessons of the active track, question prompts and options, never answers or explanations", async () => {
  const root = await tracksCourse();
  const alpha = await runWithTrack("alpha", () => searchIndex(root));
  const beta = await runWithTrack("beta", () => searchIndex(root));
  assert.deepEqual(alpha.filter((e) => e.kind === "lesson").map((e) => e.id), ["01", "02", "03"]);
  assert.deepEqual(beta.filter((e) => e.kind === "lesson").map((e) => e.id), ["01", "02", "04"]);
  const shared = alpha.find((e) => e.id === "01");
  assert.match(shared.text, /SHARED-LESSON/);
  assert.match(shared.text, /Which copy do you edit\?/, "the prompt is indexed");
  assert.match(shared.text, /The problem/, "the options are indexed");
  for (const e of [...alpha, ...beta]) assert.ok(!/EXPLANATION-MARKER/.test(e.text + e.sections.map((s) => s.heading).join(" ")), e.id + " holds an explanation");
  assert.deepEqual(await runWithTrack("alpha", () => searchIndex(root).then((i) => searchEntries(i, "explanation marker").results)), []);
  assert.match(alpha.find((e) => e.id === "02").text, /ALPHA-NOTES/, "track notes are in their track");
  assert.ok(!beta.find((e) => e.id === "02").text.includes("ALPHA-NOTES"));
  assert.match(beta.find((e) => e.id === "04").text, /BETA-OWN/);
});

test("the index is cached until a lesson file changes", async () => {
  const root = await tracksCourse();
  const first = await runWithTrack("alpha", () => searchIndex(root));
  assert.equal(await runWithTrack("alpha", () => searchIndex(root)), first);
  const readme = join(root, "exercises", "01", "README.md");
  await writeFile(readme, "# Shared step\n\nFRESH-WORDS here.\n");
  const later = new Date(Date.now() + 5000);
  await utimes(readme, later, later);
  const next = await runWithTrack("alpha", () => searchIndex(root));
  assert.notEqual(next, first);
  assert.match(next.find((e) => e.id === "01").text, /FRESH-WORDS/);
});

const LONG_EXPLANATION = "LEAKED-EXPLANATION the reason spelled out in many words";
const LONG_ANSWER = "LEAKED-ANSWER the model answer spelled out in many words";
test("a step whose text carries a question's explanation or free answer is indexed by its title only", async () => {
  // The renderer checks each document against its own questions; here the secret is in another document of the step.
  const root = await tracksCourse({
    files: {
      "exercises/02/README.md": "# Per-track step\n\nOne lesson, two projects.\n\n```question\nid: why-q\nprompt: Why?\noptions:\n  - One\n  - Two\nanswer: One\nexplanation: |\n  " + LONG_EXPLANATION + "\n```\n",
      "exercises/02/tracks/alpha/README.md": "ALPHA-NOTES: " + LONG_EXPLANATION + ".\n",
      "exercises/03/README.md": "# Alpha only\n\n```question\nid: free-q\nprompt: Say it?\nanswer: |\n  " + LONG_ANSWER + "\nexplanation: Because it is so.\n```\n",
      "exercises/03/tracks/alpha/README.md": "Notes: " + LONG_ANSWER + ".\n",
    },
  });
  const index = await runWithTrack("alpha", () => searchIndex(root));
  for (const id of ["02", "03"]) {
    const e = index.find((x) => x.id === id);
    assert.equal(e.text, "", id + " is indexed by its title only");
    assert.deepEqual(e.sections, []);
  }
  assert.deepEqual(searchEntries(index, "leaked").results, []);
  assert.match(index.find((e) => e.id === "01").text, /SHARED-LESSON/, "other steps keep their text");
});

test("the index follows a lab.json title rename", async () => {
  const root = await tracksCourse();
  const first = await runWithTrack("alpha", () => searchIndex(root));
  assert.equal(first.find((e) => e.id === "01").title, "Shared step");
  const lab = join(root, "exercises", "01", "lab.json");
  await writeFile(lab, JSON.stringify({ schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Renamed step" }));
  const later = new Date(Date.now() + 5000);
  await utimes(lab, later, later);
  const next = await runWithTrack("alpha", () => searchIndex(root));
  assert.equal(next.find((e) => e.id === "01").title, "Renamed step");
  assert.deepEqual(searchEntries(next, "renamed").results.map((r) => r.id), ["01"]);
});

test("a symlinked lesson is left out of the index instead of failing every search", async (t) => {
  const root = await tracksCourse();
  const outside = await mkdtemp(join(tmpdir(), "icode-search-outside-"));
  await writeFile(join(outside, "README.md"), "# Outside\n\nOUTSIDE-WORDS\n");
  const notes = join(root, "exercises", "02", "tracks", "alpha", "README.md");
  await rm(notes);
  try {
    await symlink(join(outside, "README.md"), notes);
  } catch {
    return t.skip("symlinks are not available here");
  }
  const index = await runWithTrack("alpha", () => searchIndex(root));
  assert.match(index.find((e) => e.id === "02").text, /One lesson, two projects/, "the step's other lessons are indexed");
  assert.ok(!index.some((e) => e.text.includes("OUTSIDE-WORDS")));
  assert.match(index.find((e) => e.id === "01").text, /SHARED-LESSON/);
});

test("question boilerplate and author-warning callouts are not indexed", async () => {
  const root = await tracksCourse({
    files: { "exercises/03/README.md": "# Alpha only\n\nREAL-WORDS here.\n\n```question\nid: broken\nprompt: Missing everything\n```\n" },
  });
  const index = await runWithTrack("alpha", () => searchIndex(root));
  const shared = index.find((e) => e.id === "01");
  assert.match(shared.text, /Which copy do you edit\?/);
  assert.doesNotMatch(shared.text, /Check question|Choose an answer, then check it/);
  const broken = index.find((e) => e.id === "03");
  assert.match(broken.text, /REAL-WORDS/);
  assert.doesNotMatch(broken.text, /Author warning|is invalid and is not shown|workshop validate/);
  assert.equal(htmlText('<p>Kept</p><div class="callout callout-warning question-withheld" role="note"><strong class="callout-label">Author warning</strong><p>withheld</p></div><div class="callout callout-warning" role="note"><strong class="callout-label">Warning</strong><p>An author callout</p></div>'), "Kept Warning An author callout");
  assert.equal(htmlText('<div class="check-question"><div class="cq-head"><span>Check question</span></div><div class="cq-prompt"><p>Prompt <div>nested</div></p></div><div class="cq-static"><p>Choose</p></div></div>after'), "Prompt nested after");
});

test("a failing index answers /api/search without absolute paths", async () => {
  const root = join(await mkdtemp(join(tmpdir(), "icode-search-missing-")), "no-such-course");
  let answer;
  const json = (res, status, body) => (answer = { status, body });
  await handleUx({ req: { method: "GET" }, res: { setHeader() {} }, url: new URL("http://127.0.0.1/api/search?q=hybrid"), root, json });
  assert.equal(answer.status, 500);
  assert.match(answer.body.error, /^Search could not read the course lessons/);
  assert.ok(!JSON.stringify(answer.body).includes(tmpdir()), JSON.stringify(answer.body));
});
