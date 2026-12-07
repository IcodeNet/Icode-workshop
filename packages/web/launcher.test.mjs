import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { request } from "node:http";
import { fileURLToPath } from "node:url";
import { tracksCourse } from "./test-support/tracks-course.mjs";

async function available(port = 0) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const assigned = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return assigned;
}

test(
  "CLI start serves API and Vite then releases both ports on shutdown",
  { timeout: 20000 },
  async () => {
    const apiPort = await available();
    const uiPort = await available();
    const cwd = fileURLToPath(new URL("../../", import.meta.url));
    const child = spawn(
      process.execPath,
      ["packages/cli/bin.mjs", "start", "--content", "examples"],
      {
        cwd,
        env: { ...process.env, WORKSHOP_API_PORT: String(apiPort), WORKSHOP_UI_PORT: String(uiPort) },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const closed = once(child, "close");
    let output = "";
    child.stdout.on("data", (data) => {
      output += data;
    });
    child.stderr.on("data", (data) => {
      output += data;
    });
    try {
      const deadline = Date.now() + 12000;
      let ready = false;
      while (Date.now() < deadline) {
        assert.equal(child.exitCode, null, output);
        try {
          const responses = await Promise.all([
            fetch(`http://127.0.0.1:${apiPort}/api/exercises`, {
              signal: AbortSignal.timeout(500),
            }),
            fetch(`http://127.0.0.1:${uiPort}/`, {
              signal: AbortSignal.timeout(500),
            }),
          ]);
          if (responses.every((response) => response.ok)) {
            ready = true;
            break;
          }
        } catch {}
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.ok(ready, output);
      child.kill("SIGTERM");
      const [code] = await closed;
      assert.equal(code, 0, output);
      await available(apiPort);
      await available(uiPort);
    } finally {
      if (child.exitCode === null && child.signalCode === null)
        child.kill("SIGTERM");
      await closed;
    }
  },
);

// As a learner's browser reaches the workshop in GitHub Codespaces: through the port forwarder, which rewrites Host
// and Origin to localhost on the forwarded port and keeps the public host in X-Forwarded-Host.
function forwarded(uiPort, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: uiPort, path, method, headers: { host: `localhost:${uiPort}`, ...headers } }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, data }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

test(
  "in a codespace the forwarded UI opens from another page, and its first track choice goes through the UI proxy",
  { timeout: 30000 },
  async () => {
    const apiPort = await available();
    const sandboxPort = await available();
    const uiPort = await available();
    const content = await tracksCourse();
    const name = "super-duper-enigma-g4xjr9gj6whpprj";
    const uiHost = `${name}-${uiPort}.app.github.dev`;
    const cwd = fileURLToPath(new URL("../../", import.meta.url));
    const child = spawn(process.execPath, ["packages/cli/bin.mjs", "start", "--content", content], {
      cwd,
      env: {
        ...process.env,
        WORKSHOP_API_PORT: String(apiPort),
        WORKSHOP_SANDBOX_PORT: String(sandboxPort),
        WORKSHOP_UI_PORT: String(uiPort),
        CODESPACES: "true",
        CODESPACE_NAME: name,
        GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: "app.github.dev",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const closed = once(child, "close");
    let output = "";
    child.stdout.on("data", (data) => (output += data));
    child.stderr.on("data", (data) => (output += data));
    const browser = { "x-forwarded-host": uiHost, "x-forwarded-proto": "https" };
    try {
      const deadline = Date.now() + 15000;
      let page;
      while (Date.now() < deadline) {
        assert.equal(child.exitCode, null, output);
        try {
          // Opened from the Ports panel: a same-site top-level navigation with user activation.
          page = await forwarded(uiPort, "/", { headers: { ...browser, "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "same-site", "sec-fetch-user": "?1", accept: "text/html" } });
          const api = await fetch(`http://127.0.0.1:${apiPort}/api/tracks`, { signal: AbortSignal.timeout(500) });
          if (page.status === 200 && api.ok) break;
        } catch {}
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.equal(page?.status, 200, output);
      assert.match(page.data, /<div id="root">/);
      // The sign-in redirect lands cross-site; a frame stays refused.
      const nav = (site, dest = "document") => forwarded(uiPort, "/", { headers: { ...browser, "sec-fetch-dest": dest, "sec-fetch-mode": "navigate", "sec-fetch-site": site } });
      assert.equal((await nav("cross-site")).status, 200);
      assert.equal((await nav("same-site", "iframe")).status, 403);
      assert.equal((await forwarded(uiPort, "/src/main.jsx", { headers: { ...browser, "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "same-site" } })).status, 403);
      // The UI's first calls, same-origin through the Vite proxy.
      const same = { ...browser, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" };
      const session = await forwarded(uiPort, "/api/session", { headers: same });
      assert.equal(session.status, 200, session.data);
      const { token } = JSON.parse(session.data);
      const choose = (origin, extra = {}) =>
        forwarded(uiPort, "/api/track", { method: "PUT", headers: { ...same, origin, "content-type": "application/json", "x-icode-session": token, ...extra }, body: JSON.stringify({ track: "alpha" }) });
      // What the forwarder sends (Origin rewritten to localhost, over http or https), and the forwarded origin itself.
      for (const origin of [`http://localhost:${uiPort}`, `https://localhost:${uiPort}`, "https://" + uiHost]) {
        const r = await choose(origin);
        assert.equal(r.status, 200, origin + " " + r.data);
        assert.equal(JSON.parse(r.data).selected, "alpha");
      }
      // Still refused: another origin, the loopback Origin without the forwarded UI host, the sandbox, a missing token.
      assert.equal((await choose("https://evil.example")).status, 403);
      assert.equal((await choose(`http://localhost:${uiPort}`, { "x-forwarded-host": `${name}-${sandboxPort}.app.github.dev` })).status, 403);
      assert.equal((await choose(`http://localhost:${uiPort}`, { "sec-fetch-site": "same-site" })).status, 403);
      assert.equal((await choose(`http://localhost:${uiPort}`, { "x-icode-session": "0".repeat(64) })).status, 403);
      child.kill("SIGTERM");
      const [code] = await closed;
      assert.equal(code, 0, output);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      await closed;
    }
  },
);
