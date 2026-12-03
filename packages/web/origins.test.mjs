import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { acceptsUiOrigin, publicOrigins, validCodespaceName, validDomain } from "./origins.mjs";

const CODESPACE = {
  CODESPACES: "true",
  CODESPACE_NAME: "fluffy-space-giggle-x7q9",
  GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: "app.github.dev",
};
const LOCAL = {
  codespace: false,
  ui: "http://127.0.0.1:5173",
  sandbox: "http://127.0.0.1:4318",
};

test("locally the origins are 127.0.0.1, exactly as before", () => {
  assert.deepEqual(publicOrigins({}), LOCAL);
  assert.deepEqual(publicOrigins({ WORKSHOP_SANDBOX_PORT: "4400" }), {
    ...LOCAL,
    sandbox: "http://127.0.0.1:4400",
  });
});

test("in a codespace with well-formed variables, the exact forwarded https origins", () => {
  assert.deepEqual(publicOrigins(CODESPACE), {
    codespace: true,
    ui: "https://fluffy-space-giggle-x7q9-5173.app.github.dev",
    sandbox: "https://fluffy-space-giggle-x7q9-4318.app.github.dev",
    uiHost: "fluffy-space-giggle-x7q9-5173.app.github.dev",
    sandboxHost: "fluffy-space-giggle-x7q9-4318.app.github.dev",
    hmrOrigin: "wss://fluffy-space-giggle-x7q9-5173.app.github.dev",
  });
});

test('CODESPACES unset or not exactly "true" keeps everything local, even with the other two set', () => {
  for (const flag of [undefined, "", "1", "TRUE", "yes"]) {
    const env = { ...CODESPACE, CODESPACES: flag };
    if (flag === undefined) delete env.CODESPACES;
    assert.deepEqual(publicOrigins(env), LOCAL, String(flag));
  }
});

test("each missing variable falls back to local with a reason", () => {
  for (const key of [
    "CODESPACE_NAME",
    "GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN",
  ]) {
    const env = { ...CODESPACE };
    delete env[key];
    const o = publicOrigins(env);
    assert.equal(o.codespace, false, key);
    assert.equal(o.ui, LOCAL.ui);
    assert.match(o.refused, new RegExp(key));
  }
});

test("malformed names and domains are refused: no paths, empty labels, upper case, unicode, trailing dots or wildcards", () => {
  for (const name of [
    "evil.com/x",
    "a..b",
    "Fluffy",
    "fluffy space",
    "flüffy",
    "-fluffy",
    "fluffy-",
    "a.b",
    "*",
    "x".repeat(60),
    "",
    "fluffy\n",
    "fluffy@evil",
  ])
    assert.equal(
      publicOrigins({ ...CODESPACE, CODESPACE_NAME: name }).codespace,
      false,
      JSON.stringify(name),
    );
  for (const domain of [
    "evil.com/x",
    "a..b",
    "App.github.dev",
    "app.github.dev.",
    ".app.github.dev",
    "äpp.github.dev",
    "dev",
    "*.github.dev",
    "app.github.dev:443",
    "app_github.dev",
    "app.github.dev/",
    "x".repeat(64) + ".dev",
    "",
  ])
    assert.equal(
      publicOrigins({
        ...CODESPACE,
        GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: domain,
      }).codespace,
      false,
      JSON.stringify(domain),
    );
  assert.equal(validDomain("app.github.dev"), true);
  assert.equal(validCodespaceName("fluffy-space", 5173), true);
  assert.equal(
    validCodespaceName("x".repeat(58), 5173),
    true,
    "58 + '-5173' is 63 characters",
  );
  assert.equal(
    validCodespaceName("x".repeat(59), 5173),
    false,
    "a 64-character label is refused",
  );
});

test("a forwarded hostname longer than 253 characters is refused, even when the domain alone is valid", () => {
  const domain = [
    "a".repeat(63),
    "b".repeat(63),
    "c".repeat(63),
    "d".repeat(61),
  ].join(".");
  assert.equal(domain.length, 253);
  assert.equal(validDomain(domain), true);
  const o = publicOrigins({
    CODESPACES: "true",
    CODESPACE_NAME: "a",
    GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: domain,
  });
  assert.equal(o.codespace, false);
  assert.equal(o.ui, "http://127.0.0.1:5173");
  assert.match(o.refused, /253/);
});

const viteConfig = (env) => {
  const script = `const m = await import(${JSON.stringify(new URL("./vite.config.mjs", import.meta.url).href)}); const c = m.default; console.log(JSON.stringify({ server: { allowedHosts: c.server.allowedHosts, hmr: c.server.hmr, cors: c.server.cors, csp: c.server.headers["content-security-policy"] }, preview: { allowedHosts: c.preview.allowedHosts, cors: c.preview.cors, csp: c.preview.headers["content-security-policy"] }, ui: m.UI_ORIGIN }));`;
  const run = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
      encoding: "utf8",
      cwd: fileURLToPath(new URL(".", import.meta.url)),
    },
  );
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").pop());
};

test("vite locally: no allowedHosts, no HMR override, and the loopback CSP unchanged", () => {
  const c = viteConfig({});
  assert.equal(c.ui, "http://127.0.0.1:5173");
  assert.deepEqual(c.server.cors, { origin: "http://127.0.0.1:5173" });
  assert.equal(c.server.allowedHosts, undefined);
  assert.equal(c.server.hmr, undefined);
  assert.equal(c.preview.allowedHosts, undefined);
  assert.match(
    c.server.csp,
    /; connect-src 'self' ws:\/\/127\.0\.0\.1:5173 ws:\/\/localhost:5173; frame-src http:\/\/127\.0\.0\.1:\* http:\/\/localhost:\*; /,
  );
  assert.match(
    c.preview.csp,
    /; connect-src 'self' ws:\/\/127\.0\.0\.1:5173 ws:\/\/localhost:5173; frame-src http:\/\/127\.0\.0\.1:\* http:\/\/localhost:\*; /,
  );
});

test("vite in a codespace: the one forwarded host, HMR over wss on 443, and exact origins in the CSP", () => {
  const c = viteConfig(CODESPACE);
  const ui = "https://fluffy-space-giggle-x7q9-5173.app.github.dev";
  assert.equal(c.ui, ui);
  assert.deepEqual(c.server.cors, { origin: ui });
  assert.deepEqual(c.server.allowedHosts, [
    "fluffy-space-giggle-x7q9-5173.app.github.dev",
  ]);
  assert.deepEqual(c.preview.allowedHosts, [
    "fluffy-space-giggle-x7q9-5173.app.github.dev",
  ]);
  assert.deepEqual(c.server.hmr, { protocol: "wss", clientPort: 443 });
  assert.match(
    c.server.csp,
    /; connect-src 'self' wss:\/\/fluffy-space-giggle-x7q9-5173\.app\.github\.dev; frame-src https:\/\/fluffy-space-giggle-x7q9-4318\.app\.github\.dev; /,
  );
  assert.doesNotMatch(
    c.server.csp,
    /frame-src[^;]*\*/,
    "no wildcard frame source",
  );
  const bad = viteConfig({ ...CODESPACE, CODESPACE_NAME: "evil.com/x" });
  assert.equal(
    bad.server.allowedHosts,
    undefined,
    "a malformed name keeps the local config",
  );
});

test("the UI Origin: exactly the local UI locally; in a codespace the forwarded origin or the forwarder's loopback rewrite", () => {
  const local = publicOrigins({});
  assert.equal(acceptsUiOrigin(local, "http://127.0.0.1:5173"), true);
  for (const origin of ["http://localhost:5173", "https://127.0.0.1:5173", "http://127.0.0.1:4318", "null", "https://evil.example"])
    assert.equal(acceptsUiOrigin(local, origin, "fluffy-space-giggle-x7q9-5173.app.github.dev"), false, origin);
  const cs = publicOrigins(CODESPACE);
  const ui = "fluffy-space-giggle-x7q9-5173.app.github.dev";
  assert.equal(acceptsUiOrigin(cs, "https://" + ui), true);
  // The Codespaces forwarder rewrites Origin to localhost on the forwarded port, over http or https, and keeps the public host in X-Forwarded-Host.
  for (const rewritten of ["http://localhost:5173", "https://localhost:5173"]) {
    assert.equal(acceptsUiOrigin(cs, rewritten, ui), true, rewritten);
    assert.equal(acceptsUiOrigin(cs, rewritten, ui.toUpperCase() + ":443"), true, rewritten);
    assert.equal(acceptsUiOrigin(cs, rewritten, undefined), false, rewritten + " without X-Forwarded-Host");
    assert.equal(acceptsUiOrigin(cs, rewritten, "fluffy-space-giggle-x7q9-4318.app.github.dev"), false, rewritten + " for the sandbox host");
    assert.equal(acceptsUiOrigin(cs, rewritten, "other-5173.app.github.dev"), false, rewritten + " for another codespace");
  }
  // Other loopback forms are refused even with the UI's X-Forwarded-Host: no report shows the forwarder sending them.
  for (const origin of ["http://127.0.0.1:5173", "https://127.0.0.1:5173", "http://[::1]:5173", "https://[::1]:5173", "http://localhost:5174", "http://LOCALHOST:5173", "http://localhost:5173/"])
    assert.equal(acceptsUiOrigin(cs, origin, ui), false, origin);
  for (const origin of ["http://localhost:4318", "http://localhost", "https://fluffy-space-giggle-x7q9-4318.app.github.dev", "null", "https://evil.example"])
    assert.equal(acceptsUiOrigin(cs, origin, ui), false, origin);
});
