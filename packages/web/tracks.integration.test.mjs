// Course tracks over HTTP (docs/course-tracks.md): the track of a request,
// selecting and switching (also mid-test and mid-action), per-track state,
// scoped operations, the per-track doctor, the sandbox prefix and hostile
// requests (traversal, unknown tracks, cross-origin and tokenless switches).
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { request } from "node:http";
import { access, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tracksCourse } from "./test-support/tracks-course.mjs";
import { nativeCourse } from "./test-support/workspace-course.mjs";

async function freePort() {
  const server = createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  await new Promise((r) => server.close(r));
  return port;
}
const until = async (check, ms = 20000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Condition not met in time");
};
const exists = (path) => access(path).then(() => true, () => false);
function raw(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body ?? ""), ...headers } }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve({ status: res.statusCode, data, headers: res.headers }));
    });
    req.on("error", reject);
    req.end(body);
  });
}
async function start(root, env = {}) {
  const port = await freePort();
  const sandboxPort = await freePort();
  const server = spawn(process.execPath, [fileURLToPath(new URL("./server.mjs", import.meta.url))], {
    env: { ...process.env, WORKSHOP_CONTENT: root, WORKSHOP_API_PORT: String(port), WORKSHOP_SANDBOX_PORT: String(sandboxPort), ICODE_SIDECARS: "0", ICODE_UPDATE_CHECK: "0", ICODE_NOTIFICATIONS_FEED: "0", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  const closed = once(server, "close");
  const base = `http://127.0.0.1:${port}/api`;
  await until(() => fetch(base + "/tracks").then((r) => r.ok).catch(() => false));
  await until(() => fetch(`http://127.0.0.1:${sandboxPort}/__icode/nav.js`).then((r) => r.ok).catch(() => false));
  const call = async (path, { method = "GET", body, headers = {}, track } = {}) => {
    const response = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(track ? { "x-icode-track": track } : {}), ...headers }, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return { port, sandboxPort, base, call, stop: async () => (server.kill("SIGTERM"), await closed), log: () => log };
}

test("a request runs in the track it names; without one, a track must be selected", async (t) => {
  const root = await tracksCourse();
  const api = await start(root);
  t.after(api.stop);
  const tracks = await api.call("/tracks");
  assert.deepEqual(tracks.body, {
    tracks: [
      { id: "alpha", title: "Alpha", description: "The first track.", language: "JavaScript", runtime: "node", steps: 3 },
      { id: "beta", title: "Beta", description: "", language: "JavaScript", runtime: "node", steps: 3, entitlement: "pro" },
    ],
    selected: null,
    active: null,
    default: "alpha",
  });
  // Nothing is selected: track-dependent routes say so, with a code.
  for (const path of ["/exercises", "/exercise?id=01", "/progress", "/files?id=01&variant=problem", "/doctor", "/operations", "/content/app?id=01"]) {
    const response = await api.call(path);
    assert.deepEqual([response.status, response.body.code], [409, "TRACK_REQUIRED"], path);
  }
  assert.equal((await api.call("/select", { method: "POST", body: { id: "01" } })).body.code, "TRACK_REQUIRED");
  // Routes that do not depend on a track work before a choice.
  for (const path of ["/health", "/preferences", "/content/config", "/notifications", "/indicators", "/editors"]) assert.equal((await api.call(path)).status, 200, path);
  assert.equal(await exists(join(root, ".workshop", "tracks")), false);

  const alpha = await api.call("/exercises", { track: "alpha" });
  assert.deepEqual([alpha.status, alpha.body.ids, alpha.body.course.track.id], [200, ["01", "02", "03"], "alpha"]);
  assert.deepEqual(alpha.body.course.notInTrack, [{ id: "04", title: "Beta own step", tracks: ["beta"] }]);
  const beta = await api.call("/exercises?track=beta");
  assert.deepEqual([beta.body.ids, beta.body.exercises.map((e) => e.title)], [["01", "02", "04"], ["Shared step", "Per-track step (Beta)", "Beta own step"]]);
  assert.equal((await api.call("/tracks", { track: "beta" })).body.active, "beta");
  // The header and the parameter must agree.
  const disagree = await api.call("/exercises?track=beta", { track: "alpha" });
  assert.deepEqual([disagree.status, disagree.body.code], [400, "UNKNOWN_TRACK"]);

  const missing = await api.call("/exercise?id=03", { track: "beta" });
  assert.deepEqual([missing.status, missing.body.code, missing.body.tracks, missing.body.step], [404, "STEP_NOT_IN_TRACK", ["alpha"], "03"]);
  const own = await api.call("/exercise?id=04", { track: "beta" });
  assert.deepEqual([own.status, own.body.track, own.body.handsOn], [200, "beta", "own"]);
  assert.match(own.body.instructions, /BETA-OWN lesson/);
  const lesson = await api.call("/exercise?id=02", { track: "alpha" });
  assert.deepEqual(lesson.body.documents.map((d) => d.title), ["Lesson", "Track notes"]);
  assert.match(lesson.body.problem, /todo/);
  assert.match(lesson.body.solution, /"alpha"/);
});

test("playgrounds, files, saved playgrounds, backups and progress stay with their track across switches", async (t) => {
  const root = await tracksCourse();
  const api = await start(root);
  t.after(api.stop);
  const put = (track) => api.call("/track", { method: "PUT", body: { track } });
  assert.deepEqual([(await put("alpha")).status, (await api.call("/tracks")).body.selected], [200, "alpha"]);
  // Selected track: requests that name none use it.
  assert.equal((await api.call("/select", { method: "POST", body: { id: "02" } })).status, 200);
  await api.call("/file", { method: "PUT", body: { id: "02", name: "index.mjs", code: "export const value = 'ALPHA-WORK';\n" } });
  assert.equal((await api.call("/saved-playgrounds", { method: "POST", body: { id: "02", label: "alpha save" } })).status, 200);
  await api.call("/progress", { method: "PUT", body: { id: "02", complete: true } });
  await api.call("/reset", { method: "POST", body: { id: "02" } });
  await api.call("/file", { method: "PUT", body: { id: "02", name: "index.mjs", code: "export const value = 'ALPHA-AFTER-RESET';\n" } });

  assert.equal((await put("beta")).body.selected, "beta");
  const selected = await api.call("/select", { method: "POST", body: { id: "02" } });
  assert.match(selected.body.code, /todo/);
  assert.deepEqual((await api.call("/saved-playgrounds?id=02")).body.saved, []);
  assert.deepEqual((await api.call("/backups?id=02")).body.backups, []);
  assert.deepEqual((await api.call("/progress")).body, { completed: [], questions: {}, track: "beta" });
  await api.call("/file", { method: "PUT", body: { id: "02", name: "index.mjs", code: "export const value = 'BETA-WORK';\n" } });
  await api.call("/progress", { method: "PUT", body: { id: "04", complete: true } });
  assert.equal((await api.call("/progress", { method: "PUT", body: { id: "03", complete: true } })).status, 400, "a step of another track cannot be completed here");
  // A tab still on alpha keeps working there while beta is selected.
  assert.match((await api.call("/file?id=02&name=index.mjs", { track: "alpha" })).body.code, /ALPHA-AFTER-RESET/);
  assert.match((await api.call("/diff?a=02.playground&b=02.solution", { track: "alpha" })).body.files[0].hunks[0].lines.map((l) => l.text).join("\n"), /ALPHA-AFTER-RESET[\s\S]*"alpha"/);
  assert.deepEqual((await api.call("/touched?id=02", { track: "beta" })).body.files.map((f) => [f.path, f.playground]), [["index.mjs", "edited"]]);

  await put("alpha");
  assert.match((await api.call("/file?id=02&name=index.mjs")).body.code, /ALPHA-AFTER-RESET/);
  assert.deepEqual((await api.call("/saved-playgrounds?id=02")).body.saved.map((s) => s.label).filter(Boolean), ["alpha save"]);
  assert.equal((await api.call("/backups?id=02")).body.backups.length, 1);
  const all = await api.call("/progress?all=1");
  assert.deepEqual(all.body, { completed: ["02"], questions: {}, track: "alpha", tracks: { alpha: { completed: ["02"], total: 3 }, beta: { completed: ["04"], total: 3 } } });
  assert.match(await readFile(join(root, ".workshop", "tracks", "beta", "playgrounds", "02", "index.mjs"), "utf8"), /BETA-WORK/);
  assert.deepEqual((await readdir(join(root, ".workshop"))).sort(), ["preferences.json", "track.json", "tracks"].filter((n) => n !== "preferences.json"));
  // The guide names the track's folders.
  assert.match((await api.call("/content/page?name=guide&id=02")).body.html, /\.workshop\/tracks\/alpha\/playgrounds\/02/);
});

test("hostile track ids are refused everywhere and never touch the filesystem", async (t) => {
  const root = await tracksCourse();
  const api = await start(root);
  t.after(api.stop);
  const host = "127.0.0.1:" + api.port;
  const hostile = ["../../outside", "..", ".", "alpha/../beta", "alpha%2F..%2Fbeta", "..%2f..%2f", "ALPHA", "nul", "gamma", "a".repeat(64), "alpha\\beta", "%00"];
  for (const id of hostile) {
    for (const [what, response] of [
      ["header", await raw(api.port, "/api/exercises", { headers: { host, "x-icode-track": id } })],
      ["query", await raw(api.port, "/api/exercises?track=" + encodeURIComponent(id), { headers: { host } })],
      ["raw query", await raw(api.port, "/api/exercises?track=" + id.replaceAll(" ", "+"), { headers: { host } })],
      ["select", await raw(api.port, "/api/select", { method: "POST", headers: { host, "x-icode-track": id }, body: JSON.stringify({ id: "01" }) })],
      ["switch", await raw(api.port, "/api/track", { method: "PUT", headers: { host }, body: JSON.stringify({ track: id }) })],
    ]) {
      assert.equal(response.status, 400, what + " " + JSON.stringify(id) + " " + response.data);
      assert.equal(JSON.parse(response.data).code, "UNKNOWN_TRACK", what + " " + JSON.stringify(id));
    }
    for (const path of [`/t/${encodeURIComponent(id)}/app/02/problem/`, `/t/${id}/app/02/problem/index.html`]) {
      const response = await raw(api.sandboxPort, path, { headers: { host: "127.0.0.1:" + api.sandboxPort } });
      // 409: the URL parser folded ".." away, leaving a request without a track.
      assert.ok([400, 404, 409].includes(response.status), "sandbox " + path + " " + response.status);
    }
  }
  // (HTTP trims header whitespace, so a trailing space is tested where it survives.)
  assert.equal((await api.call("/exercises?track=alpha%20")).body.code, "UNKNOWN_TRACK");
  for (const track of [7, null, ["alpha"], { id: "alpha" }, "", "alpha "]) {
    const response = await api.call("/track", { method: "PUT", body: { track } });
    assert.deepEqual([response.status, response.body.code], [400, "UNKNOWN_TRACK"], JSON.stringify(track));
  }
  assert.equal((await api.call("/tracks")).body.selected, null);
  assert.equal(await exists(join(root, ".workshop")), false, "nothing was created");
  assert.equal(await exists(join(root, "..", "outside")), false);
});

test("switching track needs the workshop session: cross-origin and tokenless requests are refused", async (t) => {
  const root = await tracksCourse();
  const api = await start(root);
  t.after(api.stop);
  const host = "127.0.0.1:" + api.port;
  const ui = "http://127.0.0.1:5173";
  const body = JSON.stringify({ track: "beta" });
  const put = (headers) => raw(api.port, "/api/track", { method: "PUT", headers: { host, ...headers }, body });
  for (const headers of [
    { origin: "https://evil.example" },
    { origin: "http://127.0.0.1:" + api.sandboxPort },
    { origin: "null" },
    { "sec-fetch-site": "cross-site" },
    { "sec-fetch-site": "same-site" },
    { origin: ui },
    { origin: ui, "sec-fetch-site": "same-origin" },
    { origin: ui, "sec-fetch-site": "same-origin", "x-icode-session": "0".repeat(64) },
    { "sec-fetch-site": "none" },
    { host: "evil.example:" + api.port },
  ]) {
    const response = await put(headers);
    assert.equal(response.status, 403, JSON.stringify(headers) + " " + response.data);
  }
  // Form posts and other methods do not select either.
  assert.notEqual((await raw(api.port, "/api/track?track=beta", { method: "GET", headers: { host } })).status, 200);
  assert.equal((await raw(api.port, "/api/track", { method: "POST", headers: { host, origin: "https://evil.example", "content-type": "text/plain" }, body })).status, 403);
  assert.equal((await api.call("/tracks")).body.selected, null, "no refused request selected a track");
  // A cross-origin page cannot read the tracks either.
  assert.equal((await raw(api.port, "/api/tracks", { headers: { host, origin: "https://evil.example" } })).status, 403);
  assert.equal((await raw(api.port, "/api/tracks", { headers: { host, "sec-fetch-site": "cross-site" } })).status, 403);
  // The UI: same origin, with the session token.
  const session = JSON.parse((await raw(api.port, "/api/session", { headers: { host, "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty" } })).data).token;
  const ok = await put({ origin: ui, "sec-fetch-site": "same-origin", "x-icode-session": session });
  assert.deepEqual([ok.status, JSON.parse(ok.data).selected], [200, "beta"]);
});

test("switching while a test runs: the run finishes in its own track", async (t) => {
  const slow = `import test from "node:test";\nimport assert from "node:assert/strict";\nimport { setTimeout as sleep } from "node:timers/promises";\nimport { value } from "./index.mjs";\ntest("slow alpha test", async () => { await sleep(2500); assert.equal(value, "todo"); console.log("TRACK=" + process.env.ICODE_TRACK); });\n`;
  const root = await tracksCourse({ files: { "exercises/02/tracks/alpha/problem/index.test.mjs": slow, "exercises/02/tracks/alpha/solution/index.test.mjs": slow } });
  const api = await start(root);
  t.after(api.stop);
  await api.call("/track", { method: "PUT", body: { track: "alpha" } });
  await api.call("/select", { method: "POST", body: { id: "02" } });
  await api.call("/select", { method: "POST", body: { id: "02" }, track: "beta" });
  // Named by nothing but the selection: the run starts in alpha.
  const running = fetch(api.base + "/test-stream", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "02" }) }).then((r) => r.text());
  await until(async () => (await api.call("/processes")).body.processes.some((p) => p.kind === "test" && /alpha/.test(p.label)));
  // Mid-test: another mutation waits, the switch does not.
  assert.equal((await api.call("/reset", { method: "POST", body: { id: "02" } })).status, 409);
  const switched = await api.call("/track", { method: "PUT", body: { track: "beta" } });
  assert.deepEqual([switched.status, switched.body.selected], [200, "beta"]);
  assert.deepEqual((await api.call("/exercises")).body.ids, ["01", "02", "04"], "new requests are in beta");
  const events = (await running).trim().split("\n").map((line) => JSON.parse(line));
  const result = events.at(-1);
  assert.equal(result.type, "result");
  assert.equal(result.passed, true, result.output);
  assert.match(result.output, /slow alpha test/);
  assert.match(result.output, /TRACK=alpha/);
  // Beta's playground was not run and not touched.
  assert.equal((await readFile(join(root, ".workshop", "tracks", "beta", "playgrounds", "02", "index.test.mjs"), "utf8")).includes("slow"), false);
  const beta = await api.call("/test", { method: "POST", body: { id: "02" } });
  assert.match(beta.body.output, /beta value/);
});

test("switching while an action runs: the action keeps its track; scoped sidecars follow afterwards", async (t) => {
  const root = await tracksCourse({
    course: {
      actions: [
        { id: "long", label: "Long job", script: "long" },
        { id: "beta-only", label: "Beta only", script: "record", tracks: ["beta"] },
      ],
      sidecars: { shared: { script: "side" }, "alpha-side": { script: "side", tracks: ["alpha"] }, "beta-side": { script: "side", tracks: ["beta"] } },
      indicators: [{ path: "alpha.marker", message: "Alpha cost.", tracks: ["alpha"] }],
    },
    scripts: { long: "node scripts/long.mjs", side: "node scripts/side.mjs" },
    files: {
      "scripts/long.mjs": `import { writeFileSync } from "node:fs";\nwriteFileSync("alpha.marker", "");\nawait new Promise((r) => setTimeout(r, 2500));\nwriteFileSync("long.done", process.env.ICODE_TRACK ?? "none");\nconsole.log("long job finished in " + process.env.ICODE_TRACK);\n`,
      "scripts/side.mjs": `console.log("sidecar " + process.env.ICODE_SIDECAR + " track=" + (process.env.ICODE_TRACK ?? "none"));\nsetInterval(() => {}, 1000);\n`,
    },
  });
  const api = await start(root, { ICODE_SIDECARS: "1" });
  t.after(api.stop);
  const running = async () => (await api.call("/sidecars")).body.sidecars.filter((s) => s.status === "running").map((s) => s.name).sort();
  // No track yet: only the shared sidecar runs.
  await until(async () => (await running()).join() === "shared");
  await api.call("/track", { method: "PUT", body: { track: "alpha" } });
  await until(async () => (await running()).join() === "alpha-side,shared");
  const logged = (name, pattern) => until(async () => pattern.test((await api.call("/sidecars/logs?name=" + name)).body.logs.join("\n")));
  await logged("alpha-side", /track=alpha/);
  await logged("shared", /track=none/);
  assert.deepEqual((await api.call("/operations")).body.actions.map((a) => a.id), ["long"]);
  assert.deepEqual((await api.call("/operations", { track: "beta" })).body.actions.map((a) => a.id), ["long", "beta-only"]);
  const refused = await api.call("/actions/run", { method: "POST", body: { id: "beta-only" } });
  assert.deepEqual([refused.status, refused.body.error], [400, "This action belongs to another track"]);

  const run = await api.call("/actions/run", { method: "POST", body: { id: "long" } });
  assert.deepEqual([run.status, run.body.track], [200, "alpha"]);
  // Mid-action: the switch is accepted; the action goes on.
  const switched = await api.call("/track", { method: "PUT", body: { track: "beta" } });
  assert.deepEqual([switched.status, switched.body.selected], [200, "beta"]);
  const during = await api.call("/operations");
  assert.deepEqual([during.body.running?.status, during.body.running?.runId], ["running", run.body.runId]);
  assert.equal((await api.call("/actions/run", { method: "POST", body: { id: "beta-only" } })).status, 409, "one action at a time, whatever the track");
  assert.equal((await running()).join(), "alpha-side,shared", "sidecars wait for the action");
  // The alpha indicator stays visible from beta, with its owner.
  await until(() => exists(join(root, "alpha.marker")));
  assert.ok((await api.call("/indicators")).body.indicators.some((i) => i.message === "Alpha track: Alpha cost."));
  assert.ok((await api.call("/indicators", { track: "alpha" })).body.indicators.some((i) => i.message === "Alpha cost."));
  await until(async () => (await api.call("/actions/run?runId=" + run.body.runId)).body.status === "passed");
  assert.equal(await readFile(join(root, "long.done"), "utf8"), "alpha", "the action finished in the track it started in");
  await until(async () => (await running()).join() === "beta-side,shared");
  await logged("beta-side", /track=beta/);
  const refusedRestart = await api.call("/sidecars/restart", { method: "POST", body: { name: "alpha-side" } });
  assert.deepEqual([refusedRestart.status, refusedRestart.body.error], [400, "This sidecar belongs to another track"]);
  const ran = await api.call("/actions/run", { method: "POST", body: { id: "beta-only" } });
  assert.equal(ran.body.track, "beta");
  await until(async () => (await api.call("/actions/run?runId=" + ran.body.runId)).body.status === "passed");
  assert.equal((await readFile(join(root, "record.log"), "utf8")).trim(), "action:beta");
});

test("the doctor reports the active track only, and runs its script on request", async (t) => {
  const root = await tracksCourse({ files: { "exercises/02/tracks/beta/problem/package.json": { name: "beta-app", dependencies: { "not-installed-anywhere": "1.0.0" } } } });
  const api = await start(root);
  t.after(api.stop);
  const alpha = await api.call("/doctor", { track: "alpha" });
  assert.deepEqual([alpha.status, alpha.body.ok, alpha.body.track], [200, true, "alpha"]);
  assert.deepEqual(alpha.body.checks.at(-1), { name: "Track checks (doctor:alpha)", ok: true, status: "not-run", script: "doctor:alpha", message: "Not run yet." });
  assert.equal(alpha.body.checks.some((c) => /beta/.test(c.name)), false);
  const ran = await api.call("/doctor", { method: "POST", body: {}, track: "alpha" });
  assert.deepEqual([ran.body.ok, ran.body.checks.at(-1).status, ran.body.checks.at(-1).output.trim()], [true, "passed", "doctor for alpha"]);
  const beta = await api.call("/doctor", { method: "POST", body: {}, track: "beta" });
  assert.equal(beta.body.ok, false);
  assert.deepEqual(beta.body.checks.filter((c) => !c.ok).map((c) => c.name), ["Course dependencies (exercises/02/tracks/beta/problem)", "Track checks (doctor:beta)"]);
  assert.equal(beta.body.checks.at(-1).output.trim(), "doctor for beta");
});

test("the sandbox serves a track's app under /t/<track>/ and live reload follows the track", async (t) => {
  const page = (name) => `<!doctype html><html><head><title>${name}</title></head><body><h1>${name} app</h1><script type="module" src="index.mjs"></script></body></html>`;
  const root = await tracksCourse({
    files: {
      "exercises/02/tracks/alpha/lab.json": { schemaVersion: 1, app: { type: "simple", browserTests: ["app.browser.js"] } },
      "exercises/02/tracks/alpha/problem/index.html": page("ALPHA"),
      "exercises/02/tracks/alpha/solution/index.html": page("ALPHA"),
      "exercises/02/tracks/alpha/problem/app.browser.js": "export {};\n",
      "exercises/02/tracks/alpha/solution/app.browser.js": "export {};\n",
    },
  });
  const api = await start(root);
  t.after(api.stop);
  const sandbox = (path) => raw(api.sandboxPort, path, { headers: { host: "127.0.0.1:" + api.sandboxPort } });
  const app = await api.call("/content/app?id=02&variant=problem", { track: "alpha" });
  assert.equal(app.body.url, `http://127.0.0.1:${api.sandboxPort}/t/alpha/app/02/problem/`);
  const served = await sandbox("/t/alpha/app/02/problem/");
  assert.equal(served.status, 200);
  assert.match(served.data, /ALPHA app/);
  assert.match(served.data, /<base href="\/t\/alpha\/app\/02\/problem\/">/);
  const withTest = await sandbox("/t/alpha/app/02/problem/?__icode_test=app.browser.js");
  assert.match(withTest.data, /src="\/t\/alpha\/__icode\/test-bundle\/02\/problem\/app\.browser\.js"/);
  assert.equal((await sandbox("/t/alpha/__icode/test-bundle/02/problem/app.browser.js")).status, 200);
  assert.match((await sandbox("/t/alpha/app/02/problem/index.mjs")).data, /todo/);
  // Beta's step 02 has no app, and alpha's is not reachable through beta.
  assert.equal((await api.call("/content/app?id=02&variant=problem", { track: "beta" })).body.url, null);
  assert.equal((await sandbox("/t/beta/app/02/problem/")).status, 404);
  assert.equal((await sandbox("/t/beta/app/03/problem/")).status, 404);
  assert.equal((await sandbox("/t/alpha/app/04/problem/")).status, 404);
  assert.equal((await sandbox("/t/alpha")).status, 404);
  // Without a prefix the selected track applies; none is selected yet.
  assert.equal((await sandbox("/app/02/problem/")).status, 409);
  await api.call("/track", { method: "PUT", body: { track: "alpha" } });
  assert.equal((await sandbox("/app/02/problem/")).status, 200);
  // A playground of a track bundles from .workshop/tracks/<track>/playgrounds.
  await api.call("/select", { method: "POST", body: { id: "02" }, track: "alpha" });
  assert.match((await sandbox("/t/alpha/app/02/playground/index.mjs")).data, /todo/);
  // Live reload: the event stream names its track in the query.
  assert.equal((await raw(api.port, "/api/events?id=02&track=beta", { headers: { host: "127.0.0.1:" + api.port } })).status, 404, "beta's playground does not exist yet");
  const controller = new AbortController();
  const stream = await fetch(api.base + "/events?id=02&track=alpha", { signal: controller.signal });
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  let text = "";
  while (!text.includes("event: ready")) text += new TextDecoder().decode((await reader.read()).value);
  await api.call("/file", { method: "PUT", body: { id: "02", name: "index.mjs", code: "export const value = 1;\n" }, track: "alpha" });
  while (!text.includes("event: change")) text += new TextDecoder().decode((await reader.read()).value);
  controller.abort();
});

test("a course without tracks: the track routes say so and every other response is unchanged", async (t) => {
  const root = await nativeCourse();
  const api = await start(root);
  t.after(api.stop);
  assert.deepEqual((await api.call("/tracks")).body, { tracks: [], selected: null, active: null, default: null });
  for (const response of [await api.call("/exercises", { track: "alpha" }), await api.call("/exercises?track=alpha"), await api.call("/track", { method: "PUT", body: { track: "alpha" } })])
    assert.deepEqual([response.status, response.body.code], [400, "UNKNOWN_TRACK"]);
  const exercises = await api.call("/exercises");
  assert.deepEqual(Object.keys(exercises.body.course).sort(), ["ids", "modules", "schemaVersion", "title"]);
  assert.deepEqual(exercises.body.course.modules, [{ id: "labs", title: "Labs", steps: ["01", "02"] }]);
  assert.equal("track" in exercises.body.exercises[0], false);
  await api.call("/select", { method: "POST", body: { id: "01" } });
  await api.call("/progress", { method: "PUT", body: { id: "01", complete: true } });
  assert.deepEqual((await api.call("/progress")).body, { completed: ["01"], questions: {} });
  assert.deepEqual((await api.call("/progress?all=1")).body, { completed: ["01"], questions: {} });
  const doctor = await api.call("/doctor");
  assert.equal("track" in doctor.body, false);
  const app = await api.call("/content/app?id=01");
  assert.equal(app.body.url, null);
  assert.deepEqual((await readdir(join(root, ".workshop"))).sort(), ["playgrounds", "progress.json"]);
  assert.equal((await raw(api.sandboxPort, "/t/alpha/app/01/problem/", { headers: { host: "127.0.0.1:" + api.sandboxPort } })).status, 404);
});
