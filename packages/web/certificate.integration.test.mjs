// Certificate of completion over HTTP: a passing Your code run is recorded,
// issuing waits for every hands-on step, and the printable page.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { nativeCourse } from "./test-support/workspace-course.mjs";

async function freePort() {
  const server = createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  await new Promise((r) => server.close(r));
  return port;
}
const until = async (check, ms = 15000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Condition not met in time");
};
async function start(root) {
  const port = await freePort();
  const sandboxPort = await freePort();
  const server = spawn(process.execPath, [fileURLToPath(new URL("./server.mjs", import.meta.url))], {
    env: { ...process.env, WORKSHOP_CONTENT: root, WORKSHOP_API_PORT: String(port), WORKSHOP_SANDBOX_PORT: String(sandboxPort), ICODE_SIDECARS: "0", ICODE_UPDATE_CHECK: "0", ICODE_NOTIFICATIONS_FEED: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  const closed = once(server, "close");
  const base = `http://127.0.0.1:${port}/api`;
  await until(() => fetch(base + "/exercises").then((r) => r.ok).catch(() => false));
  const call = async (path, { method = "GET", body } = {}) => {
    const response = await fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return { base, call, stop: async () => (server.kill("SIGTERM"), await closed), log: () => log };
}

test("certificate routes: pass recorded, issue refused until complete, printable page", async () => {
  // Step 01 has a test; step 02 has none and does not count.
  const passing = 'import test from "node:test";\ntest("ok", () => {});\n';
  const root = await nativeCourse({ files: { "exercises/01/problem/index.test.mjs": passing, "exercises/01/solution/index.test.mjs": passing } });
  const api = await start(root);
  try {
    let page = await fetch(api.base + "/certificate/print");
    assert.equal(page.status, 404);
    assert.match(await page.text(), /No certificate has been issued/);
    let status = (await api.call("/certificate")).body;
    assert.deepEqual({ complete: status.complete, handsOn: status.handsOn, missing: status.missing, issued: status.issued }, { complete: false, handsOn: 1, missing: ["01"], issued: null });
    const refused = await api.call("/certificate", { method: "POST", body: { name: "Ada" } });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /Still to pass: 01/);
    // A Solution run does not count; a passing Your code run does.
    assert.equal((await api.call("/test", { method: "POST", body: { id: "01", variant: "solution" } })).body.passed, true);
    assert.equal((await api.call("/certificate")).body.complete, false);
    assert.equal((await api.call("/select", { method: "POST", body: { id: "01" } })).status, 200);
    assert.equal((await api.call("/test", { method: "POST", body: { id: "01" } })).body.passed, true, api.log());
    status = (await api.call("/certificate")).body;
    assert.equal(status.complete, true);
    const issued = await api.call("/certificate", { method: "POST", body: { name: "Ada" } });
    assert.equal(issued.status, 200);
    assert.equal(issued.body.valid, true);
    assert.equal(issued.body.path, ".workshop/certificate.json");
    page = await fetch(api.base + "/certificate/print");
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type"), /^text\/html/);
    assert.match(page.headers.get("content-security-policy"), /default-src 'none'; style-src 'unsafe-inline'/);
    assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    const html = await page.text();
    assert.match(html, /Certificate of completion/);
    assert.match(html, /Ada/);
    assert.match(html, /1 hands-on step passed/);
    assert.ok(html.includes(issued.body.code));
    // A browser request without the session token, or from a foreign Origin, cannot issue.
    const post = (headers) => fetch(api.base + "/certificate", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ name: "Mallory" }) });
    let denied = await post({ origin: "http://127.0.0.1:5173", "sec-fetch-site": "same-origin" });
    assert.equal(denied.status, 403);
    assert.match((await denied.json()).error, /session/);
    denied = await post({ origin: "https://attacker.example", "x-icode-session": "0".repeat(64) });
    assert.equal(denied.status, 403);
    assert.match((await denied.json()).error, /Origin denied/);
    assert.match(await (await fetch(api.base + "/certificate/print")).text(), /Ada/);
    // A cross-site page cannot load it.
    assert.equal((await fetch(api.base + "/certificate/print", { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
  } finally {
    await api.stop();
  }
});
