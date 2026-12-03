// The sandbox origin (apps, export apps, browser tests, Mermaid,
// images). Read-only, path-safe, refuses foreign hosts and cross-site use,
// never bundles files outside the course.
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { once } from "node:events";
import { createServer } from "node:net";
import { mkdir, symlink, writeFile, rm, utimes } from "node:fs/promises";
import { join, dirname, basename } from "node:path";
import { bundle, createSandboxServer, urlSegments, mermaidFile } from "./sandbox.mjs";
import { readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { nativeCourse } from "./test-support/workspace-course.mjs";
import { selectWorkspace } from "./workspaces.mjs";

async function freePort() {
  const s = createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}
function get(port, path, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { host: "127.0.0.1:" + port, ...headers } }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}
async function setup({ uiOrigin = "http://127.0.0.1:5173", publicHost } = {}) {
  const root = await nativeCourse({
    files: {
      "exercises/01/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Simple", app: { type: "simple", browserTests: ["page.browser.js"] } },
      "exercises/01/problem/index.html": "<!doctype html><html><head><title>t</title></head><body><h1>Hi</h1><script type=module src=./main.ts></script></body></html>",
      "exercises/01/problem/main.ts": "import { greet } from './greet.ts';\nconst n: number = 1;\ndocument.body.append(greet('x') + n);\n",
      "exercises/01/problem/greet.ts": "export const greet = (s: string): string => 'hi ' + s;\n",
      "exercises/01/problem/page.browser.js": "import { testStep, expect, dtl } from '@icodenet/workshop-test';\nawait testStep('h1', () => expect(dtl.screen.getByRole('heading')).toBeInTheDocument());\n",
      "exercises/01/problem/logo.svg": "<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'><script>alert(1)</script></svg>",
      "exercises/01/problem/data.json": '{"a":1}',
      "exercises/02/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Export", app: { type: "export", entry: "index.mjs" } },
      "exercises/02/problem/index.mjs": "import secret from '../../../../" + "SECRET_PLACEHOLDER" + "';\nexport const leaked = secret;\n",
      "exercises/02/solution/index.mjs": "import data from '../../01/problem/data.json';\nexport const value = data.a;\nconsole.log('hello');\n",
      "images/pic.png": Buffer.from("89504e470d0a1a0a", "hex"),
      "images/notes.txt": "secret notes",
    },
  });
  // A file outside the course root that a hostile export app tries to bundle.
  const secret = join(dirname(root), basename(root) + "-secret.json");
  await writeFile(secret, '{"token":"do-not-leak"}');
  const rel = "../../../../" + basename(secret);
  await writeFile(join(root, "exercises/02/problem/index.mjs"), `import secret from ${JSON.stringify(rel)};\nexport const leaked = secret;\n`);
  const port = await freePort();
  const server = createSandboxServer({ root, port, uiOrigin, publicHost });
  await once(server, "listening");
  return { root, port, server, secret };
}

test("refuses foreign hosts, cross-site requests and every method but GET/HEAD", async (t) => {
  const { port, server, secret } = await setup();
  t.after(() => (server.close(), rm(secret, { force: true })));
  assert.equal((await get(port, "/app/01/problem/", { headers: { host: "evil.test:" + port } })).status, 403);
  assert.equal((await get(port, "/app/01/problem/", { headers: { host: "127.0.0.1:1" } })).status, 403);
  assert.equal((await get(port, "/app/01/problem/", { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
  for (const site of ["same-site", "same-origin", "none"]) assert.equal((await get(port, "/app/01/problem/", { headers: { "sec-fetch-site": site } })).status, 200, site);
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) assert.equal((await get(port, "/app/01/problem/", { method })).status, 405, method);
  // Only the static Mermaid engine scripts are loadable cross-site (opaque frame).
  assert.equal((await get(port, "/__icode/mermaid/mermaid.esm.min.mjs", { headers: { "sec-fetch-site": "cross-site" } })).status, 200);
  assert.equal((await get(port, "/__icode/mermaid-frame.js", { headers: { "sec-fetch-site": "cross-site" } })).status, 200);
  assert.equal((await get(port, "/__icode/mermaid/mermaid.esm.min.mjs?x", { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
  assert.equal((await get(port, "/asset/images/pic.png", { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
});

test("path traversal through apps, exports, tests and assets is refused", async (t) => {
  const { root, port, server, secret } = await setup();
  t.after(() => (server.close(), rm(secret, { force: true })));
  const bad = [
    "/app/01/problem/..%2f..%2f..%2fcourse.json",
    "/app/01/problem/%2e%2e/%2e%2e/%2e%2e/course.json",
    "/app/01/problem/../../../course.json",
    "/app/01/problem/..\\..\\course.json",
    "/app/01/problem/%5c..%5c..%5ccourse.json",
    "/app/01/problem/%00.html",
    "/app/01/evil/",
    "/app/1/problem/",
    "/app/01/problem/.hidden",
    "/export/01/../../course.json",
    "/export/%2e%2e/problem/",
    "/asset/..%2fcourse.json",
    "/asset/course.json",
    "/asset/images/notes.txt",
    "/asset/.workshop/x.png",
    "/asset/C:%5cWindows%5cx.png",
    "/__icode/test-bundle/01/problem/..%2f..%2f..%2fcourse.json",
    "/__icode/test-bundle/01/problem/greet.ts",
    "/app/01/problem/?__icode_test=..%2f..%2fcourse.json",
    "/app/01/problem/?__icode_test=greet.ts",
  ];
  for (const path of bad) {
    const r = await get(port, path);
    assert.ok([400, 404].includes(r.status), path + " → " + r.status + " " + r.body.slice(0, 80));
    assert.doesNotMatch(r.body, /schemaVersion|secret notes/);
  }
  assert.deepEqual(urlSegments("/a/b%20c/"), ["a", "b c"]);
  assert.throws(() => urlSegments("/a/%2e%2e/b"), /Invalid path/);
  if (process.platform !== "win32") {
    await mkdir(join(root, "outside"), { recursive: true });
    await writeFile(join(root, "outside", "x.png"), "x");
    await symlink(join(root, "outside"), join(root, "exercises", "01", "problem", "linked"));
    assert.equal((await get(port, "/app/01/problem/linked/x.png")).status, 400, "symlinks are refused");
  }
});

test("simple apps: injected navigation script and base, TS bundled, CSP and nosniff; SVG served sandboxed", async (t) => {
  const { port, server, secret } = await setup();
  t.after(() => (server.close(), rm(secret, { force: true })));
  const page = await get(port, "/app/01/problem/");
  assert.equal(page.status, 200);
  assert.match(page.body, /<head><script src="\/__icode\/nav\.js"><\/script><base href="\/app\/01\/problem\/">/);
  assert.match(page.headers["content-security-policy"], /connect-src 'self'/);
  assert.match(page.headers["content-security-policy"], /frame-ancestors http:\/\/127\.0\.0\.1:5173/);
  assert.equal(page.headers["x-content-type-options"], "nosniff");
  assert.equal(page.headers["cross-origin-resource-policy"], "same-site");
  // SPA route fallback to index.html; missing files are 404.
  assert.equal((await get(port, "/app/01/problem/some/route")).status, 200);
  assert.equal((await get(port, "/app/01/problem/missing.css")).status, 404);
  const js = await get(port, "/app/01/problem/main.ts");
  assert.match(js.headers["content-type"], /text\/javascript/);
  assert.match(js.body, /hi /);
  assert.doesNotMatch(js.body, /: number/);
  const svg = await get(port, "/app/01/problem/logo.svg");
  assert.match(svg.headers["content-security-policy"], /^sandbox; default-src 'none'/);
  const nav = await get(port, "/__icode/nav.js");
  assert.match(nav.body, /var UI = "http:\/\/127\.0\.0\.1:5173";/);
  assert.match(nav.body, /title: String\(document\.title \|\| ""\)\.slice\(0, 200\), doc: DOC \};/, "each report carries its document's token");
  assert.match(nav.body, /window\.parent\.postMessage\(message, UI\)/, "to the UI only");
  assert.match(nav.body, /addEventListener\("load", function \(\) \{\s*send\(true\);/, "the load event's report is flagged loaded");
  // The playground does not exist until the step is opened.
  assert.equal((await get(port, "/app/01/playground/")).status, 404);
  assert.equal((await get(port, "/app/03/problem/")).status, 400);
});

test("in-browser tests: only declared files, test runtime aliased and bundled, results posted to the UI origin", async (t) => {
  const { root, port, server, secret } = await setup();
  t.after(() => (server.close(), rm(secret, { force: true })));
  const page = await get(port, "/app/01/problem/?__icode_test=page.browser.js");
  assert.match(page.body, /<script type="module" src="\/__icode\/test-bundle\/01\/problem\/page\.browser\.js"><\/script><\/body>/);
  const bundle = await get(port, "/__icode/test-bundle/01/problem/page.browser.js");
  assert.equal(bundle.status, 200);
  assert.match(bundle.body, /function testStep/);
  assert.match(bundle.body, /icode:test/);
  assert.match(bundle.body, /getByRole/, "@testing-library/dom is bundled from the engine");
  await selectWorkspace(root, "01");
  assert.equal((await get(port, "/app/01/playground/?__icode_test=page.browser.js")).status, 200);
});

test("export apps: page shell, bundling inside the course, and a hostile import outside the course is refused", async (t) => {
  const { port, server, secret } = await setup();
  t.after(() => (server.close(), rm(secret, { force: true })));
  const page = await get(port, "/export/02/solution/");
  assert.match(page.body, /data-entry="\/app\/02\/solution\/index\.mjs"/);
  assert.match(page.body, /<script type="module" src="\/__icode\/export\.js"><\/script>/);
  assert.match((await get(port, "/app/02/solution/")).body, /Console output/, "an export app's root is its export page");
  const ok = await get(port, "/app/02/solution/index.mjs");
  assert.match(ok.body, /var data_default = \{ a: 1 \}/);
  const hostile = await get(port, "/app/02/problem/index.mjs");
  assert.match(hostile.body, /Refused to bundle a file outside the course/);
  assert.doesNotMatch(hostile.body, /do-not-leak/);
});

test("lesson images are served from the course with a sandbox CSP; Mermaid page is locked down", async (t) => {
  const { port, server, secret } = await setup();
  t.after(() => (server.close(), rm(secret, { force: true })));
  const png = await get(port, "/asset/images/pic.png");
  assert.equal(png.status, 200);
  assert.equal(png.headers["content-type"], "image/png");
  assert.match(png.headers["content-security-policy"], /^sandbox;/);
  const mermaid = await get(port, "/__icode/mermaid.html");
  assert.match(mermaid.headers["content-security-policy"], /default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'/);
  assert.match(mermaid.body, /<script type="module" src="\/__icode\/mermaid-frame\.js"><\/script>/);
  const frame = await get(port, "/__icode/mermaid-frame.js");
  assert.match(frame.body, /securityLevel: "strict"/);
  assert.match(frame.body, /event\.origin !== UI/);
});

test("Mermaid is served from its ESM build without the elk layout (EPL/GPL): no elk code is reachable", async (t) => {
  const { port, server, secret } = await setup();
  t.after(() => (server.close(), rm(secret, { force: true })));
  const dist = join(dirname(createRequire(import.meta.url).resolve("mermaid/package.json")), "dist");
  const chunks = await readdir(join(dist, "chunks", "mermaid.esm.min"));
  const elk = chunks.filter((f) => /elk/i.test(f));
  assert.ok(elk.length >= 1, "the elk chunk exists in the package");
  let served = 0;
  for (const name of ["mermaid.esm.min.mjs", ...chunks.map((c) => "chunks/mermaid.esm.min/" + c)]) {
    const body = await mermaidFile(name);
    if (!body) continue;
    served++;
    assert.doesNotMatch(body.toString("utf8"), /org\.eclipse\.elk|Eclipse Public License/, name);
  }
  assert.ok(served > 50, "ESM entry and chunks are served");
  for (const name of elk) assert.equal((await get(port, "/__icode/mermaid/chunks/mermaid.esm.min/" + name)).status, 404, name);
  for (const path of ["/__icode/mermaid.js", "/__icode/mermaid/mermaid.esm.min.mjs.map", "/__icode/mermaid/chunks/mermaid.esm.min/ELK-x.mjs", "/__icode/mermaid/../package.json", "/__icode/mermaid/chunks/mermaid.core/x.mjs"])
    assert.ok([400, 404].includes((await get(port, path)).status), path);
  const entry = await get(port, "/__icode/mermaid/mermaid.esm.min.mjs");
  assert.equal(entry.headers["access-control-allow-origin"], "*");
  assert.match((await get(port, "/__icode/mermaid-frame.js")).body, /layout: "dagre"/);
});

test("double-encoded traversal and hidden files are refused (assets, apps and the bundler)", async (t) => {
  const { root, port, server, secret } = await setup();
  t.after(() => (server.close(), rm(secret, { force: true })));
  for (const path of ["/asset/%252e%252e/%252e%252e/course.json", "/asset/%252e%252e%252fcourse.json", "/app/01/problem/%252e%252e%252f%252e%252e%252fcourse.json", "/asset/images/%252e%252e/%252e%252e/x.png"]) {
    const r = await get(port, path);
    assert.ok([400, 404].includes(r.status), path + " " + r.status);
    assert.doesNotMatch(r.body, /schemaVersion/);
  }
  await mkdir(join(root, "exercises", "02", "solution", ".secret"), { recursive: true });
  await writeFile(join(root, "exercises", "02", "solution", ".secret", "x.js"), "export const s = 'hidden-file-content';\n");
  await mkdir(join(root, ".workshop"), { recursive: true });
  await writeFile(join(root, ".workshop", "preferences.json"), '{"pref":"workshop-private"}');
  for (const spec of ["./.secret/x.js", "../../../.workshop/preferences.json"]) {
    await writeFile(join(root, "exercises", "02", "solution", "index.mjs"), `import x from ${JSON.stringify(spec)};\nexport const v = x;\n`);
    const r = await get(port, "/app/02/solution/index.mjs?" + encodeURIComponent(spec));
    assert.match(r.body, /Refused to bundle a file outside the course/, spec);
    assert.doesNotMatch(r.body, /hidden-file-content|workshop-private/);
  }
});

test("service workers are refused; the reset page clears the origin's storage", async (t) => {
  const { port, server, secret } = await setup();
  t.after(() => (server.close(), rm(secret, { force: true })));
  for (const headers of [{ "service-worker": "script" }, { "sec-fetch-dest": "serviceworker" }]) {
    for (const path of ["/app/01/problem/main.ts", "/app/01/problem/page.browser.js", "/__icode/nav.js", "/__icode/mermaid-frame.js", "/app/01/problem/"])
      assert.equal((await get(port, path, { headers })).status, 403, path + " " + JSON.stringify(headers));
  }
  assert.equal((await get(port, "/app/01/problem/main.ts")).status, 200, "ordinary script loads still work");
  const reset = await get(port, "/__icode/reset?generation=abc");
  assert.equal(reset.status, 200);
  assert.equal(reset.headers["clear-site-data"], '"storage", "cache"');
  assert.match(reset.headers["content-security-policy"], /^default-src 'none'; frame-ancestors http:\/\/127\.0\.0\.1:5173$/);
});

test("asset paths are decoded once: a double-encoded traversal cannot reach an image outside the course", async (t) => {
  const { root, port, server, secret } = await setup();
  const outside = join(dirname(root), basename(root) + "-outside.png");
  await writeFile(outside, Buffer.from("89504e470d0a1a0a6f757473696465", "hex"));
  t.after(() => (server.close(), rm(secret, { force: true }), rm(outside, { force: true })));
  const name = encodeURIComponent(basename(outside));
  // Control: the same image inside the course is served.
  await writeFile(join(root, "images", basename(outside)), Buffer.from("89504e470d0a1a0a", "hex"));
  assert.equal((await get(port, "/asset/images/" + name)).status, 200);
  for (const path of [
    "/asset/%252e%252e/" + name,
    "/asset/%252e%252e%252f" + name,
    "/asset/images/%252e%252e/%252e%252e/" + name,
    "/asset/%25252e%25252e/" + name,
    "/asset/%2e%2e/" + name,
    "/asset/..%2f" + name,
  ]) {
    const r = await get(port, path);
    assert.ok([400, 404].includes(r.status), path + " → " + r.status);
    assert.doesNotMatch(r.body, /outside/);
  }
});

test("a bundle whose input changed while it was built is not cached: the next request rebuilds", async () => {
  const root = await nativeCourse();
  const file = join(root, "exercises", "01", "problem", "entry.mjs");
  await writeFile(file, "console.log('first');\n");
  // A write that lands while esbuild runs leaves an mtime at or after the build's start.
  const later = new Date(Date.now() + 60_000);
  await utimes(file, later, later);
  assert.match(await bundle(root, { entry: file, resolveDir: dirname(file) }), /first/);
  await writeFile(file, "console.log('second');\n");
  await utimes(file, later, later);
  assert.match(await bundle(root, { entry: file, resolveDir: dirname(file) }), /second/, "served the code built from the old text");
  // An input older than the build is cached as before.
  const earlier = new Date(Date.now() - 60_000);
  await utimes(file, earlier, earlier);
  const cached = await bundle(root, { entry: file, resolveDir: dirname(file) });
  await writeFile(file, "console.log('third');\n");
  await utimes(file, earlier, earlier);
  assert.equal(await bundle(root, { entry: file, resolveDir: dirname(file) }), cached, "an unchanged mtime keeps the cached bundle");
});

test("in a codespace: the exact forwarded host is accepted, frame-ancestors is the forwarded UI origin, and other forwarded hosts are refused", async (t) => {
  const uiOrigin = "https://fluffy-space-5173.app.github.dev";
  const { port, server, secret } = await setup({ uiOrigin, publicHost: "fluffy-space-4318.app.github.dev" });
  t.after(() => (server.close(), rm(secret, { force: true })));
  const page = await get(port, "/app/01/problem/", { headers: { host: "fluffy-space-4318.app.github.dev" } });
  assert.equal(page.status, 200);
  assert.match(page.headers["content-security-policy"], /frame-ancestors https:\/\/fluffy-space-5173\.app\.github\.dev$/);
  assert.doesNotMatch(page.headers["content-security-policy"], /127\.0\.0\.1/);
  const reset = await get(port, "/__icode/reset?generation=abc", { headers: { host: "fluffy-space-4318.app.github.dev" } });
  assert.match(reset.headers["content-security-policy"], /^default-src 'none'; frame-ancestors https:\/\/fluffy-space-5173\.app\.github\.dev$/);
  const mermaid = await get(port, "/__icode/mermaid.html");
  assert.match(mermaid.headers["content-security-policy"], /frame-ancestors https:\/\/fluffy-space-5173\.app\.github\.dev$/);
  for (const host of ["other-space-4318.app.github.dev", "fluffy-space-4319.app.github.dev", "fluffy-space-4318.app.github.dev.evil.test", "evil.test"])
    assert.equal((await get(port, "/app/01/problem/", { headers: { host } })).status, 403, host);
  assert.equal((await get(port, "/app/01/problem/")).status, 200, "loopback still works for the local hop");
});

test("in a codespace: same-site requests for course and workspace content are refused unless they are the UI's frames or lesson images", async (t) => {
  // app.github.dev isn't on the Public Suffix List, so any other codespace is "same-site" with the sandbox.
  const host = "fluffy-space-4318.app.github.dev";
  const { port, server, secret } = await setup({ uiOrigin: "https://fluffy-space-5173.app.github.dev", publicHost: host });
  t.after(() => (server.close(), rm(secret, { force: true })));
  const sameSite = (path, dest, mode = "no-cors") => get(port, path, { headers: { host, "sec-fetch-site": "same-site", "sec-fetch-mode": mode, "sec-fetch-dest": dest } });
  // The probe: another codespace's page embeds learner code and data as subresources.
  for (const path of ["/app/01/problem/main.ts", "/app/01/problem/data.json", "/app/01/problem/", "/export/02/solution/", "/app/01/problem/logo.svg"])
    for (const dest of ["script", "empty", "style", "image", "document", "object", "embed"]) {
      const r = await sameSite(path, dest);
      assert.equal(r.status, 403, `${path} as ${dest}`);
      assert.doesNotMatch(r.body, /greet|"a":1/, `${path} as ${dest}: no content`);
    }
  assert.equal((await sameSite("/app/01/problem/main.ts", "empty", "cors")).status, 403, "a same-site fetch is refused too");
  // The UI's frames still load, and their content is same-origin only.
  const frame = await sameSite("/app/01/problem/", "iframe", "navigate");
  assert.equal(frame.status, 200);
  assert.equal(frame.headers["cross-origin-resource-policy"], "same-origin");
  assert.match(frame.headers["content-security-policy"], /frame-ancestors https:\/\/fluffy-space-5173\.app\.github\.dev$/);
  assert.equal((await sameSite("/__icode/mermaid.html", "iframe", "navigate")).status, 200);
  assert.equal((await sameSite("/__icode/reset?generation=g", "iframe", "navigate")).status, 200);
  // The app's own subresources are same-origin requests from the sandbox page, and stay same-origin only.
  const own = await get(port, "/app/01/problem/main.ts", { headers: { host, "sec-fetch-site": "same-origin", "sec-fetch-dest": "script" } });
  assert.equal(own.status, 200);
  assert.equal(own.headers["cross-origin-resource-policy"], "same-origin");
  // Lesson images on the UI page: course images only, still CORP same-site so the <img> loads.
  const image = await sameSite("/asset/images/pic.png", "image");
  assert.equal(image.status, 200);
  assert.equal(image.headers["cross-origin-resource-policy"], "same-site");
  assert.equal((await sameSite("/asset/images/notes.txt", "image")).status, 404, "/asset/ serves images only");
  assert.equal((await sameSite("/asset/images/pic.png", "script")).status, 403, "an image path is still refused as a script");
  for (const path of ["/asset/../app/01/problem/main.ts", "/asset/%2e%2e/app/01/problem/main.ts", "/t/x/../../app/01/problem/main.ts"]) assert.notEqual((await sameSite(path, "image")).status, 200, path);
  // Engine assets keep their headers: they hold no course content, and the opaque-origin Mermaid frame needs them.
  assert.equal((await sameSite("/__icode/nav.js", "script")).status, 403, "only the sandbox's own pages load nav.js");
  const nav = await get(port, "/__icode/nav.js", { headers: { host, "sec-fetch-site": "same-origin", "sec-fetch-dest": "script" } });
  assert.equal(nav.status, 200);
  assert.equal(nav.headers["cross-origin-resource-policy"], "cross-origin");
  assert.equal((await get(port, "/__icode/mermaid-frame.js", { headers: { host, "sec-fetch-site": "cross-site" } })).status, 200);
});

test("in a codespace: the sign-in page loads in a tab after GitHub's sign-in redirect and in the UI's frame, with no course content", async (t) => {
  // A private forwarded port needs a sign-in cookie for its own host. A tab opened on this page goes through GitHub's
  // sign-in, so it arrives cross-site; the UI's hidden frame of it arrives same-site and reports that the port answers.
  const host = "fluffy-space-4318.app.github.dev";
  const uiOrigin = "https://fluffy-space-5173.app.github.dev";
  const { port, server, secret } = await setup({ uiOrigin, publicHost: host });
  t.after(() => (server.close(), rm(secret, { force: true })));
  const visit = (path, site, dest, mode = "navigate", method = "GET") => get(port, path, { method, headers: { host, "sec-fetch-site": site, "sec-fetch-mode": mode, "sec-fetch-dest": dest } });
  for (const site of ["cross-site", "same-site", "same-origin", "none"])
    for (const dest of ["document", "iframe"]) {
      const page = await visit("/__icode/signed-in", site, dest);
      assert.equal(page.status, 200, `${site} ${dest}`);
      assert.match(page.body, /Preview port signed in/);
      assert.match(page.body, /<script src="\/__icode\/signed-in\.js"><\/script>/);
      assert.equal(page.headers["content-security-policy"], "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors " + uiOrigin);
      assert.equal(page.headers["cross-origin-opener-policy"], "same-origin");
      assert.equal(page.headers["cross-origin-resource-policy"], "same-origin");
    }
  assert.equal((await visit("/__icode/signed-in", "cross-site", "document", "navigate", "HEAD")).status, 200);
  assert.equal((await visit("/__icode/signed-in", "cross-site", "document", "navigate", "POST")).status, 403, "only GET and HEAD skip the cross-site check");
  // Back from GitHub's sign-in with a query: a 303 to the exact page, for GET and HEAD only, with no body.
  for (const [site, method] of [["cross-site", "GET"], ["cross-site", "HEAD"], ["same-site", "GET"], ["none", "GET"]]) {
    const back = await visit("/__icode/signed-in?code=abc&state=%2F%2Fevil.example", site, "document", "navigate", method);
    assert.equal(back.status, 303, `${site} ${method}`);
    assert.equal(back.headers.location, "/__icode/signed-in");
    assert.equal(back.headers["cache-control"], "no-store");
    assert.equal(back.body, "");
  }
  assert.equal((await visit("/__icode/signed-in?", "cross-site", "document")).headers.location, "/__icode/signed-in");
  assert.equal((await visit("/__icode/signed-in?x=1", "cross-site", "document", "navigate", "POST")).status, 403);
  // Only the exact path: a suffix, a track prefix or another engine page stays cross-site refused.
  for (const path of ["/__icode/signed-in/?x=1", "/__icode/signed-in.js?x=1", "/__icode/signed-in%3Fx", "/__icode/signed-in/", "/__icode/signed-in/x", "/t/x/__icode/signed-in", "/__icode/signed-in.js", "/__icode/mermaid.html", "/app/01/problem/"])
    assert.equal((await visit(path, "cross-site", "document")).status, 403, path);
  // Its script is the page's own same-origin subresource; it posts to the UI origin only.
  const script = await get(port, "/__icode/signed-in.js", { headers: { host, "sec-fetch-site": "same-origin", "sec-fetch-dest": "script" } });
  assert.equal(script.status, 200);
  assert.match(script.body, /postMessage\(\{ type: "icode:sandbox-ready" \}, UI\)/);
  assert.match(script.body, /var UI = "https:\/\/fluffy-space-5173\.app\.github\.dev";/);
  assert.equal((await get(port, "/__icode/signed-in.js", { headers: { host, "sec-fetch-site": "same-site", "sec-fetch-dest": "script" } })).status, 403, "another codespace can't load it as a script");
});

test("locally there is no sign-in page: it is a 404 and the cross-site check is unchanged", async (t) => {
  const { port, server, secret } = await setup();
  t.after(() => (server.close(), rm(secret, { force: true })));
  assert.equal((await get(port, "/__icode/signed-in")).status, 404);
  assert.equal((await get(port, "/__icode/signed-in.js")).status, 404);
  assert.equal((await get(port, "/__icode/signed-in", { headers: { "sec-fetch-site": "cross-site", "sec-fetch-dest": "document" } })).status, 403);
  assert.equal((await get(port, "/__icode/signed-in?x=1")).status, 404, "no redirect locally");
  assert.equal((await get(port, "/__icode/signed-in?x=1", { headers: { "sec-fetch-site": "cross-site", "sec-fetch-dest": "document" } })).status, 403);
});

test("locally, same-site stays loopback-only and its headers are unchanged", async (t) => {
  const { port, server, secret } = await setup();
  t.after(() => (server.close(), rm(secret, { force: true })));
  for (const dest of ["script", "empty", "iframe"]) {
    const r = await get(port, "/app/01/problem/main.ts", { headers: { "sec-fetch-site": "same-site", "sec-fetch-dest": dest } });
    assert.equal(r.status, 200, dest);
    assert.equal(r.headers["cross-origin-resource-policy"], "same-site", dest);
  }
  assert.equal((await get(port, "/app/01/problem/")).headers["cross-origin-resource-policy"], "same-site");
  assert.equal((await get(port, "/asset/images/pic.png")).headers["cross-origin-resource-policy"], "same-site");
  assert.equal((await get(port, "/__icode/nav.js")).headers["cross-origin-resource-policy"], "cross-origin");
});
