// The browser-facing origins of the workshop: one source of truth for the origin checks, Host allow-lists and CSPs.
//
// Locally (the default) everything is on 127.0.0.1, exactly as before. Inside GitHub Codespaces, when CODESPACES is
// "true" and CODESPACE_NAME and GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN are well-formed, the UI and the sandbox are
// reached through their forwarded https URLs. The servers still bind 127.0.0.1; only the origins they accept change.
// There is no generic override and no wildcard: each value is one exact https origin built from the two variables.

/** One lower-case DNS label: letters, digits and inner hyphens, 1 to 63 characters. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** A forwarding domain: at least two lower-case labels, no trailing dot, at most 253 characters. */
export function validDomain(value) {
  return (
    typeof value === "string" &&
    value.length <= 253 &&
    value.split(".").length >= 2 &&
    value.split(".").every((label) => LABEL.test(label))
  );
}

/** A codespace name that, with its "-<port>" suffix, is still one valid label. */
export function validCodespaceName(value, port) {
  return (
    typeof value === "string" &&
    LABEL.test(value) &&
    LABEL.test(`${value}-${port}`)
  );
}

/** The web UI's port when WORKSHOP_UI_PORT is not set. */
export const DEFAULT_UI_PORT = 5173;
/** The API's port (WORKSHOP_API_PORT) and the sandbox's port (WORKSHOP_SANDBOX_PORT) when not set. */
const DEFAULT_API_PORT = 4317;
const DEFAULT_SANDBOX_PORT = 4318;

/**
 * The web UI's port, checked once, here. With WORKSHOP_UI_PORT unset it is 5173 (the web UI's usual port). When it is
 * set it must be a whole number from 1 to 65535 written in plain digits (no spaces, sign, host, leading zeros or
 * trailing text); anything else, including an empty value, throws, so nothing starts with a wrong or permissive origin.
 * It also throws if the port equals the sandbox's or the API's configured port (env values count, not just defaults).
 * Previews pick their own ports, which previews.mjs already refuses when they equal the UI port.
 */
export function uiPortFrom(env = process.env) {
  const raw = env.WORKSHOP_UI_PORT;
  const port = raw === undefined ? DEFAULT_UI_PORT : typeof raw === "string" && /^[1-9][0-9]{0,4}$/.test(raw) ? Number(raw) : NaN;
  if (!(port >= 1 && port <= 65535))
    throw new Error(`WORKSHOP_UI_PORT must be a whole number from 1 to 65535; got '${raw}'.`);
  // The UI must not share a port, and so an origin, with another workshop service. The sandbox most of all: the
  // sandbox is the isolated area where learner code runs, and it only stays isolated because its origin differs.
  for (const [name, what, fallback] of [
    ["WORKSHOP_SANDBOX_PORT", "the sandbox (the isolated area where learner code runs)", DEFAULT_SANDBOX_PORT],
    ["WORKSHOP_API_PORT", "the API (the server the UI talks to)", DEFAULT_API_PORT],
  ]) {
    const other = env[name] === undefined ? fallback : Number(env[name]);
    if (other === port)
      throw new Error(`WORKSHOP_UI_PORT can't be ${port}: that port is used by ${what}. Pick another port.`);
  }
  return port;
}

/** For programs that start from the command line: the checked UI port, or print the message and stop with exit code 1. */
export function uiPortOrStop(env = process.env) {
  try {
    return uiPortFrom(env);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

/**
 * The origins for this process. Local: { codespace: false, ui: "http://127.0.0.1:5173", sandbox:
 * "http://127.0.0.1:<sandboxPort>" }. In a codespace: { codespace: true, ui: "https://<name>-5173.<domain>", sandbox:
 * "https://<name>-<sandboxPort>.<domain>", uiHost, sandboxHost, hmrOrigin: "wss://<name>-5173.<domain>" }. When
 * CODESPACES is "true" but a variable is missing or malformed, the result is local, with `refused` saying why.
 */
export function publicOrigins(
  env = process.env,
  {
    uiPort = uiPortFrom(env),
    sandboxPort = Number(env.WORKSHOP_SANDBOX_PORT ?? 4318),
  } = {},
) {
  const local = {
    codespace: false,
    ui: `http://127.0.0.1:${uiPort}`,
    sandbox: `http://127.0.0.1:${sandboxPort}`,
  };
  if (env.CODESPACES !== "true") return local;
  const name = env.CODESPACE_NAME;
  const domain = env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN;
  if (
    !validCodespaceName(name, uiPort) ||
    !validCodespaceName(name, sandboxPort)
  )
    return {
      ...local,
      refused: "CODESPACE_NAME is missing or not a lower-case DNS label",
    };
  if (!validDomain(domain))
    return {
      ...local,
      refused:
        "GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN is missing or not a lower-case hostname",
    };
  const uiHost = `${name}-${uiPort}.${domain}`;
  const sandboxHost = `${name}-${sandboxPort}.${domain}`;
  // DNS limits apply to the whole name: the added label must not push either host past 253 characters.
  if (!validDomain(uiHost) || !validDomain(sandboxHost))
    return {
      ...local,
      refused: "the forwarded hostnames would be longer than 253 characters",
    };
  return {
    codespace: true,
    ui: `https://${uiHost}`,
    sandbox: `https://${sandboxHost}`,
    uiHost,
    sandboxHost,
    hmrOrigin: `wss://${uiHost}`,
  };
}

let startupPort;
/**
 * The UI port from process.env, read and checked the first time this fallback is needed, then reused so a call does
 * not re-read the environment. server.mjs does not use it: it passes its own startup-checked port to acceptsUiOrigin,
 * which skips this cache, so in production the cache goes unused. It serves callers that pass no port. A bad value
 * throws and is not remembered, so every later call fails closed with the same message.
 */
function startupUiPort() {
  if (startupPort === undefined) startupPort = uiPortFrom(process.env);
  return startupPort;
}

/** Tests only: forget the remembered port so the next call re-reads process.env after a test changes WORKSHOP_UI_PORT. */
export function resetStartupUiPortForTests() {
  startupPort = undefined;
}

/**
 * Whether a browser request's Origin header names the workshop UI. Locally that is exactly `origins.ui`. In a
 * codespace it is the forwarded UI origin, or the one loopback origin that the Codespaces port forwarder writes in its
 * place: the forwarder rewrites the Origin host to localhost on the forwarded port, keeps the browser's https scheme
 * in some reports and uses http in others, and keeps the public host in X-Forwarded-Host. So the accepted loopback
 * forms are exactly `http://localhost:<uiPort>` and `https://localhost:<uiPort>`; 127.0.0.1, [::1] and other ports
 * are refused, because no report shows the forwarder sending them. Either form counts only with X-Forwarded-Host
 * naming the forwarded UI host, so a request the forwarder sent to the UI port. Callers still check Sec-Fetch-Site, which the browser sets and the forwarder keeps. A refused Origin is logged
 * once by the API with its X-Forwarded-Host, so a change in what the forwarder sends shows in the terminal.
 */
export function acceptsUiOrigin(origins, origin, forwardedHost, uiPort = startupUiPort()) {
  if (origin === origins.ui) return true;
  if (!origins.codespace) return false;
  const host = typeof forwardedHost === "string" ? forwardedHost.trim().toLowerCase().replace(/:443$/, "") : "";
  const loopback = [`http://localhost:${uiPort}`, `https://localhost:${uiPort}`];
  return loopback.includes(origin) && host === origins.uiHost;
}
