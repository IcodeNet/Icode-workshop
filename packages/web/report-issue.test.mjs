// "Report an issue": the repository and issues settings, and the new-issue URL.
import test from "node:test";
import assert from "node:assert/strict";
import { parseIssues, parseRepository } from "./content-config.mjs";
import { MAX_URL, browserLine, issueBody, issueTitle, issueUrl, scrub } from "./src/ux/report-issue.js";

const BASE = "https://github.com/IcodeNet/senior-ai-engineer-labs/issues/new";

test("repository: a GitHub URL or object gives the new-issue URL; an issues override is checked as strictly", () => {
  assert.equal(parseRepository("https://github.com/IcodeNet/senior-ai-engineer-labs").issues, BASE);
  assert.equal(parseRepository({ github: "IcodeNet/senior-ai-engineer-labs" }).issues, BASE);
  assert.equal(parseRepository({ url: "https://github.com/IcodeNet/labs", issues: "https://github.com/IcodeNet/labs-feedback/issues" }).issues, "https://github.com/IcodeNet/labs-feedback/issues/new");
  assert.equal(parseRepository({ github: "a/b", issues: "https://github.com/a/b/issues/new" }).issues, "https://github.com/a/b/issues/new");
  for (const bad of ["http://github.com/a/b", "https://gitlab.com/a/b", "https://github.com/a", "https://github.com/../b", "javascript:alert(1)", 7, ["https://github.com/a/b"]])
    assert.equal(parseRepository(bad), undefined, JSON.stringify(bad));
  for (const issues of ["http://github.com/a/b/issues", "https://github.com/a/b/pulls", "https://github.com/a/b/issues?labels=x", "https://github.com/a/b/issues#x", "https://user:pw@github.com/a/b/issues", "https://github.com:444/a/b/issues", "https://github.com/a/b/issues/new/../../x", "https://evil.example/a/b/issues", "https://github.com/a/b/issues/7"])
    assert.equal(parseIssues(issues), undefined, issues);
  assert.equal(parseRepository({ url: "https://github.com/a/b", issues: "https://github.com/a/b/issues?x=1" }), undefined, "an invalid override invalidates the setting");
});

test("scrub keeps nothing that should not leave the machine", () => {
  const text = "see /Users/ann/course/index.mjs and /home/bob/.ssh/id_rsa and C:\\Users\\ann\\x.txt and ~/secrets, token ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123, AZURE_KEY=abc123, sk-abcdefghijklmnopqrstu, deadbeefdeadbeefdeadbeefdeadbeef";
  const clean = scrub(text, 1000);
  for (const leak of ["/Users/ann", "/home/bob", "id_rsa", "C:\\Users", "~/secrets", "ghp_", "AZURE_KEY=", "abc123", "sk-abc", "deadbeef"]) assert.ok(!clean.includes(leak), leak + " in " + clean);
  assert.equal(scrub("Step 3.6 ~ about 5 minutes"), "Step 3.6 ~ about 5 minutes", "ordinary text is kept");
  assert.equal(scrub("a\u0000b\u001bc"), "abc");
});

test("the issue names the step, track, commits and browser under the three headings", () => {
  const info = { stepNumber: "3.6", stepTitle: "Chunk shapes", track: "TypeScript", engine: "0123456789ab", course: "abcdef1", browser: "Chromium 130 on macOS" };
  assert.equal(issueTitle(info), "Step 3.6: Chunk shapes – ");
  assert.equal(issueTitle({}), "Course – ");
  const body = issueBody(info);
  for (const part of ["### What happened", "### What you expected", "### Steps to reproduce", "- Step: 3.6 (Chunk shapes)", "- Track: TypeScript", "- Engine commit: 0123456789ab", "- Course commit: abcdef1", "- Browser and OS: Chromium 130 on macOS"]) assert.ok(body.includes(part), part);
  const unknown = issueBody({ engine: "not a sha; rm -rf", course: null });
  assert.match(unknown, /Engine commit: unknown/);
  assert.match(unknown, /Course commit: unknown/);
  assert.ok(!issueBody({}).includes("Track:"), "no track line for a course without tracks");
});

test("the URL is GitHub's new-issue form, encoded, scrubbed and under the length limit", () => {
  const url = issueUrl(BASE, { stepNumber: "1.1", stepTitle: "Approved /Users/ann/x & more", engine: "0123abc" });
  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, BASE);
  assert.equal(parsed.searchParams.get("title"), "Step 1.1: Approved [path] & more – ");
  assert.match(parsed.searchParams.get("body"), /### What happened/);
  assert.ok(!url.includes("Users"));
  const long = issueUrl(BASE, { stepNumber: "1.1", stepTitle: "x".repeat(5000), track: "y".repeat(5000), browser: "z".repeat(5000) });
  assert.ok(long.length <= MAX_URL, long.length + " characters");
  for (const base of ["https://github.com/a/b/issues", "https://evil.example/a/b/issues/new", "javascript:alert(1)", null]) assert.equal(issueUrl(base, {}), null, String(base));
});

test("the browser line comes from userAgentData when there is one, else the user agent", () => {
  assert.equal(browserLine({ userAgentData: { brands: [{ brand: "Not_A Brand", version: "8" }, { brand: "Chromium", version: "130" }], platform: "macOS", mobile: false } }), "Chromium 130 on macOS");
  assert.equal(browserLine({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/133.0" }), "Mozilla/5.0 (X11; Linux x86_64) Firefox/133.0");
  assert.equal(browserLine({}), "unknown");
});
