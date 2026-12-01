import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { request } from "node:http";
import { fileURLToPath } from "node:url";
import { operationsCourse } from "./test-support/operations-course.mjs";
import { nativeCourse } from "./test-support/workspace-course.mjs";

// The API and the sandbox origin, started as a learner starts them, with and
// without the Codespaces variables. Forwarded origins are accepted only when
// derived from those variables, and only the exact one.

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
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        headers: { "content-type": "application/json", ...headers },
      },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, data }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const NAME = "fluffy-space-giggle-x7q9";
const DOMAIN = "app.github.dev";
const UI = `https://${NAME}-5173.${DOMAIN}`;
const sandboxHost = (port) => `${NAME}-${port}.${DOMAIN}`;
const CODESPACE = {
  CODESPACES: "true",
  CODESPACE_NAME: NAME,
  GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: DOMAIN,
};
const CLEAN = {
  CODESPACES: "",
  CODESPACE_NAME: "",
  GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: "",
};

async function start(extraEnv, root) {
  root ??= await operationsCourse();
  const port = await freePort();
  const sandboxPort = await freePort();
  const server = spawn(
    process.execPath,
    [fileURLToPath(new URL("./server.mjs", import.meta.url))],
    {
      env: {
        ...process.env,
        ...CLEAN,
        WORKSHOP_CONTENT: root,
        WORKSHOP_API_PORT: String(port),
        WORKSHOP_SANDBOX_PORT: String(sandboxPort),
        ICODE_SIDECARS: "0",
        ICODE_UPDATE_CHECK: "0",
        ICODE_SANDBOX: "",
        ...extraEnv,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  const closed = once(server, "close");
  const stop = async () => {
    server.kill();
    await closed;
  };
  try {
    await until(() =>
      fetch(`http://127.0.0.1:${port}/api/exercises`)
        .then((r) => r.ok)
        .catch(() => false),
    );
    await until(() =>
      raw(sandboxPort, "/__icode/mermaid.html")
        .then((r) => r.status === 200)
        .catch(() => false),
    );
  } catch (error) {
    // Startup failed: stop the child so its pipes don't keep the test process alive.
    await stop();
    throw new Error(error.message + "\n" + log);
  }
  return { port, sandboxPort, stop, log: () => log };
}

// What the UI does through the Vite proxy: changeOrigin rewrites Host to the
// API's loopback address, and the browser's Origin passes through unchanged.
const session = (port, origin) =>
  raw(port, "/api/session", {
    headers: {
      origin,
      "sec-fetch-site": "same-origin",
      "sec-fetch-dest": "empty",
    },
  });

test(
  "in a codespace: the API accepts the derived UI origin and refuses every other forwarded origin",
  { timeout: 60000 },
  async () => {
    const s = await start(CODESPACE);
    try {
      const ok = await session(s.port, UI);
      assert.equal(ok.status, 200, s.log());
      const { token } = JSON.parse(ok.data);
      const cancel = (origin) =>
        raw(s.port, "/api/actions/cancel", {
          method: "POST",
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            "x-icode-session": token,
          },
          body: '{"runId":"none"}',
        });
      const accepted = await cancel(UI);
      assert.notEqual(accepted.status, 403, accepted.data);

      for (const origin of [
        `https://other-space-5173.${DOMAIN}`,
        `https://${NAME}-5174.${DOMAIN}`,
        `https://${NAME}-4318.${DOMAIN}`,
        `http://${NAME}-5173.${DOMAIN}`,
        `${UI}.evil.test`,
        "http://127.0.0.1:5173",
      ]) {
        const refused = await session(s.port, origin);
        assert.equal(refused.status, 403, origin);
        assert.match(refused.data, /Origin denied/, origin);
        assert.equal((await cancel(origin)).status, 403, origin);
      }
      // The API itself is never reached by a forwarded Host: it stays behind the proxy.
      assert.equal(
        (
          await raw(s.port, "/api/exercises", {
            headers: { host: `${NAME}-4317.${DOMAIN}` },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await raw(s.port, "/api/exercises", {
            headers: { host: `${NAME}-5173.${DOMAIN}` },
          })
        ).status,
        403,
      );

      const config = JSON.parse(
        (await raw(s.port, "/api/content/config")).data,
      );
      assert.equal(
        config.sandboxOrigin,
        `https://${sandboxHost(s.sandboxPort)}`,
      );

      const frame = await raw(s.sandboxPort, "/__icode/mermaid.html", {
        headers: { host: sandboxHost(s.sandboxPort) },
      });
      assert.equal(frame.status, 200);
      assert.match(
        frame.headers["content-security-policy"],
        new RegExp(`frame-ancestors ${UI.replace(/[.]/g, "\\.")}$`),
      );
      assert.equal(
        (
          await raw(s.sandboxPort, "/__icode/mermaid.html", {
            headers: { host: `other-space-${s.sandboxPort}.${DOMAIN}` },
          })
        ).status,
        403,
      );
    } finally {
      await s.stop();
    }
  },
);

test(
  "without the Codespaces variables, forwarded origins and hosts are refused and loopback is unchanged",
  { timeout: 60000 },
  async () => {
    // CODESPACE_NAME and the domain alone are not enough: CODESPACES must be "true".
    for (const env of [
      {},
      {
        CODESPACE_NAME: NAME,
        GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: DOMAIN,
      },
    ]) {
      const s = await start(env);
      try {
        assert.equal(
          (await session(s.port, "http://127.0.0.1:5173")).status,
          200,
        );
        const refused = await session(s.port, UI);
        assert.equal(refused.status, 403);
        assert.match(refused.data, /Origin denied/);
        const config = JSON.parse(
          (await raw(s.port, "/api/content/config")).data,
        );
        assert.equal(config.sandboxOrigin, `http://127.0.0.1:${s.sandboxPort}`);
        assert.equal(
          (
            await raw(s.sandboxPort, "/__icode/mermaid.html", {
              headers: { host: sandboxHost(s.sandboxPort) },
            })
          ).status,
          403,
        );
        const frame = await raw(s.sandboxPort, "/__icode/mermaid.html");
        assert.match(
          frame.headers["content-security-policy"],
          /frame-ancestors http:\/\/127\.0\.0\.1:5173$/,
        );
        assert.doesNotMatch(s.log(), /Codespaces origins not used/);
      } finally {
        await s.stop();
      }
    }
  },
);

test(
  "a malformed codespace name keeps the loopback origins and says why",
  { timeout: 60000 },
  async () => {
    const s = await start({ ...CODESPACE, CODESPACE_NAME: "evil.com/x" });
    try {
      assert.equal(
        (await session(s.port, "http://127.0.0.1:5173")).status,
        200,
      );
      assert.equal(
        (await session(s.port, "https://evil.com/x-5173.app.github.dev"))
          .status,
        403,
      );
      const config = JSON.parse(
        (await raw(s.port, "/api/content/config")).data,
      );
      assert.equal(config.sandboxOrigin, `http://127.0.0.1:${s.sandboxPort}`);
      assert.match(s.log(), /Codespaces origins not used: CODESPACE_NAME/);
    } finally {
      await s.stop();
    }
  },
);

test(
  "in a codespace: another codespace's page can't embed learner code or data from the sandbox",
  { timeout: 60000 },
  async () => {
    // app.github.dev isn't on the Public Suffix List, so every other codespace is same-site with the sandbox.
    const root = await nativeCourse({
      files: {
        "exercises/01/lab.json": {
          schemaVersion: 1,
          runtime: "node",
          entry: "index.mjs",
          title: "Simple",
          app: { type: "simple" },
        },
        "exercises/01/problem/index.html":
          "<!doctype html><title>t</title><script type=module src=./main.ts></script>",
        "exercises/01/problem/main.ts":
          'var learnerSecret = "my work";\nexport {};\n',
        "exercises/01/problem/data.json": '{"secret":"learner data"}',
        "images/pic.png": Buffer.from("89504e470d0a1a0a", "hex"),
      },
    });
    const s = await start(CODESPACE, root);
    try {
      const host = sandboxHost(s.sandboxPort);
      const probe = (path, dest, mode = "no-cors") =>
        raw(s.sandboxPort, path, {
          headers: {
            host,
            "sec-fetch-site": "same-site",
            "sec-fetch-mode": mode,
            "sec-fetch-dest": dest,
          },
        });
      for (const path of [
        "/app/01/problem/main.ts",
        "/app/01/problem/data.json",
      ]) {
        const r = await probe(path, "script");
        assert.equal(r.status, 403, path);
        assert.doesNotMatch(r.data, /my work|learner data/, path);
      }
      const frame = await probe("/app/01/problem/", "iframe", "navigate");
      assert.equal(frame.status, 200, "the UI's app frame still loads");
      assert.equal(
        frame.headers["cross-origin-resource-policy"],
        "same-origin",
      );
      const own = await raw(s.sandboxPort, "/app/01/problem/main.ts", {
        headers: {
          host,
          "sec-fetch-site": "same-origin",
          "sec-fetch-dest": "script",
        },
      });
      assert.equal(own.status, 200, "the app's own script loads in its frame");
      assert.equal(own.headers["cross-origin-resource-policy"], "same-origin");
      assert.equal(
        (await probe("/asset/images/pic.png", "image")).status,
        200,
        "lesson images still load on the UI page",
      );
    } finally {
      await s.stop();
    }
  },
);
