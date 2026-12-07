import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { acceptsUiOrigin, publicOrigins, resetStartupUiPortForTests, uiPortFrom, validCodespaceName, validDomain } from "./origins.mjs";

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

// WORKSHOP_UI_PORT: the port is part of the origin check, so it is validated once (uiPortFrom) and invalid values fail closed.
const INVALID_PORTS = [
  ["empty", ""],
  ["non-numeric", "abc"],
  ["zero", "0"],
  ["one above the top port", "65536"],
  ["negative", "-1"],
  ["a space around it", " 5173"],
  ["a trailing space", "5173 "],
  ["a space inside", "51 73"],
  ["a host", "127.0.0.1:5173"],
  ["a host name", "evil.example"],
  ["a port after a host", "evil.example:5173"],
  ["trailing letters", "5173abc"],
  ["a decimal", "5173.5"],
  ["an exponent", "5e3"],
  ["a plus sign", "+5173"],
  ["a leading zero", "05173"],
  ["hexadecimal", "0x1435"],
  ["a very long number", "99999999999999999999"],
  ["a new line", "5173\n"],
];

test("WORKSHOP_UI_PORT unset gives exactly the old origins", () => {
  assert.equal(uiPortFrom({}), 5173);
  assert.deepEqual(publicOrigins({}), LOCAL);
  assert.deepEqual(publicOrigins(CODESPACE), publicOrigins({ ...CODESPACE, WORKSHOP_UI_PORT: "5173" }));
  assert.equal(publicOrigins(CODESPACE).ui, "https://fluffy-space-giggle-x7q9-5173.app.github.dev");
  assert.equal(acceptsUiOrigin(publicOrigins({}), "http://127.0.0.1:5173"), true);
});

test("a valid WORKSHOP_UI_PORT gives http://127.0.0.1:<port> and the matching Codespaces origin", () => {
  for (const [text, port] of [["1", 1], ["80", 80], ["5174", 5174], ["8080", 8080], ["65535", 65535]]) {
    const env = { WORKSHOP_UI_PORT: text };
    assert.equal(uiPortFrom(env), port, text);
    assert.deepEqual(publicOrigins(env), { ...LOCAL, ui: `http://127.0.0.1:${port}` }, text);
    const o = publicOrigins({ ...CODESPACE, ...env });
    assert.equal(o.codespace, true, text);
    assert.equal(o.ui, `https://fluffy-space-giggle-x7q9-${port}.app.github.dev`, text);
    assert.equal(o.uiHost, `fluffy-space-giggle-x7q9-${port}.app.github.dev`, text);
    assert.equal(o.hmrOrigin, `wss://fluffy-space-giggle-x7q9-${port}.app.github.dev`, text);
  }
});

test("with a valid WORKSHOP_UI_PORT only that port's origin is accepted, never the old 5173 one", () => {
  const env = { WORKSHOP_UI_PORT: "5174" };
  const local = publicOrigins(env);
  assert.equal(acceptsUiOrigin(local, "http://127.0.0.1:5174", undefined, 5174), true);
  for (const origin of ["http://127.0.0.1:5173", "http://localhost:5174", "https://127.0.0.1:5174", "http://127.0.0.1:5175"])
    assert.equal(acceptsUiOrigin(local, origin, undefined, 5174), false, origin);
  const cs = publicOrigins({ ...CODESPACE, ...env });
  const host = cs.uiHost;
  assert.equal(acceptsUiOrigin(cs, "http://localhost:5174", host, 5174), true);
  assert.equal(acceptsUiOrigin(cs, "http://localhost:5173", host, 5174), false);
  assert.equal(acceptsUiOrigin(cs, cs.ui, undefined, 5174), true);
});

test("invalid WORKSHOP_UI_PORT values fail closed with one clear message", () => {
  for (const [name, value] of INVALID_PORTS) {
    const expected = `WORKSHOP_UI_PORT must be a whole number from 1 to 65535; got '${value}'.`;
    assert.throws(() => uiPortFrom({ WORKSHOP_UI_PORT: value }), { message: expected }, name);
    assert.throws(() => publicOrigins({ WORKSHOP_UI_PORT: value }), { message: expected }, name);
    assert.throws(() => publicOrigins({ ...CODESPACE, WORKSHOP_UI_PORT: value }), { message: expected }, name);
  }
});

test("an invalid WORKSHOP_UI_PORT also stops acceptsUiOrigin and the tool and preview checks", async () => {
  const env = process.env.WORKSHOP_UI_PORT;
  process.env.WORKSHOP_UI_PORT = "5173abc";
  resetStartupUiPortForTests();
  try {
    assert.throws(() => acceptsUiOrigin(publicOrigins({}), "http://127.0.0.1:5173"), /WORKSHOP_UI_PORT must be a whole number/);
    const { validateTools } = await import("./tools.mjs");
    assert.throws(() => validateTools([{ id: "t", title: "T", url: "http://127.0.0.1:9000/", mode: "external" }]), /WORKSHOP_UI_PORT must be a whole number/);
    const { validatePreview } = await import("./previews.mjs");
    assert.throws(() => validatePreview({ command: ["x"], port: 9000 }), /WORKSHOP_UI_PORT must be a whole number/);
  } finally {
    if (env === undefined) delete process.env.WORKSHOP_UI_PORT;
    else process.env.WORKSHOP_UI_PORT = env;
    resetStartupUiPortForTests();
  }
});

test("acceptsUiOrigin's cached path refuses a UI port that clashes with the sandbox or the API, every time", () => {
  const env = process.env.WORKSHOP_UI_PORT;
  const cs = publicOrigins(CODESPACE);
  try {
    process.env.WORKSHOP_UI_PORT = "4318"; // the sandbox's default port
    resetStartupUiPortForTests();
    for (let i = 0; i < 2; i++) assert.throws(() => acceptsUiOrigin(cs, "http://localhost:4318", cs.uiHost), /can't be 4318: that port is used by the sandbox/);
    process.env.WORKSHOP_UI_PORT = "4317"; // the API's default port
    resetStartupUiPortForTests();
    assert.throws(() => acceptsUiOrigin(cs, "http://localhost:4317", cs.uiHost), /can't be 4317: that port is used by the API/);
  } finally {
    if (env === undefined) delete process.env.WORKSHOP_UI_PORT;
    else process.env.WORKSHOP_UI_PORT = env;
    resetStartupUiPortForTests();
  }
});

test("acceptsUiOrigin keeps the startup port when the environment later turns bad", () => {
  const env = process.env.WORKSHOP_UI_PORT;
  const cs = publicOrigins(CODESPACE);
  try {
    process.env.WORKSHOP_UI_PORT = "5174";
    resetStartupUiPortForTests();
    assert.equal(acceptsUiOrigin(cs, "http://localhost:5174", cs.uiHost), true);
    process.env.WORKSHOP_UI_PORT = "abc"; // bad value after a good first read: not seen
    assert.equal(acceptsUiOrigin(cs, "http://localhost:5174", cs.uiHost), true);
    assert.equal(acceptsUiOrigin(cs, "http://localhost:5175", cs.uiHost), false);
  } finally {
    if (env === undefined) delete process.env.WORKSHOP_UI_PORT;
    else process.env.WORKSHOP_UI_PORT = env;
    resetStartupUiPortForTests();
  }
});

test("acceptsUiOrigin reads WORKSHOP_UI_PORT once and reuses it until the test reset", () => {
  const env = process.env.WORKSHOP_UI_PORT;
  const cs = publicOrigins(CODESPACE);
  const host = cs.uiHost;
  try {
    process.env.WORKSHOP_UI_PORT = "5174";
    resetStartupUiPortForTests();
    assert.equal(acceptsUiOrigin(cs, "http://localhost:5174", host), true);
    process.env.WORKSHOP_UI_PORT = "5175"; // changed after the first read: not seen
    assert.equal(acceptsUiOrigin(cs, "http://localhost:5174", host), true);
    assert.equal(acceptsUiOrigin(cs, "http://localhost:5175", host), false);
    resetStartupUiPortForTests();
    assert.equal(acceptsUiOrigin(cs, "http://localhost:5175", host), true);
    assert.equal(acceptsUiOrigin(cs, "http://localhost:5174", host), false);
    // A bad value is never remembered: it keeps failing closed, then recovers after the reset.
    process.env.WORKSHOP_UI_PORT = "abc";
    resetStartupUiPortForTests();
    for (let i = 0; i < 2; i++) assert.throws(() => acceptsUiOrigin(cs, "http://localhost:5175", host), { message: "WORKSHOP_UI_PORT must be a whole number from 1 to 65535; got 'abc'." });
  } finally {
    if (env === undefined) delete process.env.WORKSHOP_UI_PORT;
    else process.env.WORKSHOP_UI_PORT = env;
    resetStartupUiPortForTests();
  }
});

test("tools and previews refuse the validated UI port, as a number", async () => {
  const env = process.env.WORKSHOP_UI_PORT;
  process.env.WORKSHOP_UI_PORT = "5199";
  try {
    const { validateTools } = await import("./tools.mjs");
    const { validatePreview } = await import("./previews.mjs");
    assert.throws(() => validateTools([{ id: "t", title: "T", url: "http://127.0.0.1:5199/", mode: "external" }]), /separate loopback/);
    assert.equal(validateTools([{ id: "t", title: "T", url: "http://127.0.0.1:9000/", mode: "external" }]).length, 1);
    assert.throws(() => validatePreview({ command: ["x"], port: 5199 }), /Invalid preview/);
    assert.equal(validatePreview({ command: ["x"], port: 9000 }).port, 9000);
  } finally {
    if (env === undefined) delete process.env.WORKSHOP_UI_PORT;
    else process.env.WORKSHOP_UI_PORT = env;
  }
});

test("the CLI start command, the API server and the Vite config stop with the message and never start", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  for (const value of ["", "5173abc", "0", "65536", "evil.example:5173"]) {
    const message = `WORKSHOP_UI_PORT must be a whole number from 1 to 65535; got '${value}'.`;
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, WORKSHOP_UI_PORT: value };
    const cli = spawnSync(process.execPath, ["packages/cli/bin.mjs", "start", "--content", "examples"], { env, cwd: root, encoding: "utf8", timeout: 15000 });
    assert.equal(cli.status, 1, `cli ${JSON.stringify(value)}: ${cli.stderr}`);
    assert.equal(cli.stderr.trim(), message);
    const server = spawnSync(process.execPath, ["packages/web/server.mjs"], { env: { ...env, WORKSHOP_CONTENT: "examples" }, cwd: root, encoding: "utf8", timeout: 15000 });
    assert.equal(server.status, 1, `server ${JSON.stringify(value)}: ${server.stderr}`);
    assert.ok(server.stderr.includes(message), server.stderr);
    const vite = spawnSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(new URL("./vite.config.mjs", import.meta.url).href)})`], { env, cwd: root, encoding: "utf8", timeout: 15000 });
    assert.equal(vite.status, 1, `vite ${JSON.stringify(value)}: ${vite.stderr}`);
    assert.equal(vite.stderr.trim(), message);
  }
});

test("WORKSHOP_UI_PORT can't share a port with the sandbox or the API, defaults or env values", () => {
  const sandbox = "WORKSHOP_UI_PORT can't be 4318: that port is used by the sandbox (the isolated area where learner code runs). Pick another port.";
  assert.throws(() => uiPortFrom({ WORKSHOP_UI_PORT: "4318" }), { message: sandbox });
  assert.throws(() => publicOrigins({ WORKSHOP_UI_PORT: "4318" }), { message: sandbox });
  assert.throws(() => publicOrigins({ ...CODESPACE, WORKSHOP_UI_PORT: "4318" }), { message: sandbox });
  assert.throws(() => uiPortFrom({ WORKSHOP_UI_PORT: "4400", WORKSHOP_SANDBOX_PORT: "4400" }), /can't be 4400: that port is used by the sandbox/);
  assert.throws(() => uiPortFrom({ WORKSHOP_SANDBOX_PORT: "5173" }), /can't be 5173: that port is used by the sandbox/, "the default UI port against a sandbox env value");
  assert.throws(() => uiPortFrom({ WORKSHOP_UI_PORT: "4317" }), /can't be 4317: that port is used by the API/);
  assert.throws(() => uiPortFrom({ WORKSHOP_UI_PORT: "4500", WORKSHOP_API_PORT: "4500" }), /can't be 4500: that port is used by the API/);
  // With the sandbox moved, 4318 is a free port for the UI, and the old defaults still work.
  assert.equal(uiPortFrom({ WORKSHOP_UI_PORT: "4318", WORKSHOP_SANDBOX_PORT: "4400" }), 4318);
  assert.equal(uiPortFrom({ WORKSHOP_UI_PORT: "5174", WORKSHOP_SANDBOX_PORT: "4400", WORKSHOP_API_PORT: "4500" }), 5174);
});

test("the CLI start command refuses a UI port equal to the sandbox port", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const run = spawnSync(process.execPath, ["packages/cli/bin.mjs", "start", "--content", "examples"], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, WORKSHOP_UI_PORT: "4318" },
    cwd: root, encoding: "utf8", timeout: 15000,
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /can't be 4318: that port is used by the sandbox/);
});
