// GET /api/search: the same host, origin and Sec-Fetch-Site checks as the other reads; the query is limited
// and the response never carries a check question's answer.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { request } from "node:http";
import { rm } from "node:fs/promises";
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
async function start(root) {
  const port = await freePort();
  const server = spawn(process.execPath, [fileURLToPath(new URL("./server.mjs", import.meta.url))], {
    env: { ...process.env, WORKSHOP_CONTENT: root, WORKSHOP_API_PORT: String(port), ICODE_SANDBOX: "0", ICODE_SIDECARS: "0", ICODE_UPDATE_CHECK: "0", ICODE_NOTIFICATIONS_FEED: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  const closed = once(server, "close");
  const base = `http://127.0.0.1:${port}/api`;
  await until(() => fetch(base + "/exercises").then((r) => r.ok).catch(() => false));
  const call = async (path, { method = "GET", body, headers = {} } = {}) => {
    const response = await fetch(base + path, { method, headers: { "content-type": "application/json", ...headers }, body: body && JSON.stringify(body) });
    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: response.status, body: json, text, headers: response.headers };
  };
  return { port, call, stop: async () => (server.kill("SIGTERM"), await closed), log: () => log };
}
test("search API: ranked results with snippets; refused cross-site, foreign origin and foreign host; query limited", { timeout: 60000 }, async () => {
  const root = await nativeCourse();
  const api = await start(root);
  try {
    const word = "first"; // the title of step 01
    const found = await api.call("/search?q=" + encodeURIComponent(word));
    assert.equal(found.status, 200, found.text);
    assert.equal(found.headers.get("cache-control"), "no-store");
    assert.equal(found.body.results[0]?.id, "01", found.text);
    for (const r of found.body.results) {
      assert.deepEqual(Object.keys(r).sort(), ["anchor", "heading", "highlights", "id", "kind", "module", "snippet", "step", "title", "url"]);
      for (const [s, e] of r.highlights) assert.ok(s >= 0 && e <= r.snippet.length && s < e);
    }
    const long = await api.call("/search?q=" + "a".repeat(5000));
    assert.equal(long.status, 200);
    assert.ok(long.body.query.length <= 100);
    assert.deepEqual((await api.call("/search")).body.results, []);
    for (const headers of [{ origin: "http://evil.example" }, { "sec-fetch-site": "cross-site" }, { host: "evil.example:" + api.port }]) {
      const response = await raw(api.port, "/api/search?q=" + word, { headers });
      assert.equal(response.status, 403, JSON.stringify(headers) + " → " + response.data);
    }
  } finally {
    await api.stop();
    await rm(root, { recursive: true, force: true });
  }
});
