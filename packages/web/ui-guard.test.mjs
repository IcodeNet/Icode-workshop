import test from "node:test";
import assert from "node:assert/strict";
import { createNavigationGuard } from "./ui-guard.mjs";
import { publicOrigins } from "./origins.mjs";

const CODESPACE = publicOrigins({ CODESPACES: "true", CODESPACE_NAME: "super-duper-enigma-g4xjr9gj6whpprj", GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: "app.github.dev" });
const LOCAL = publicOrigins({});

// The local guard as it is on main, kept verbatim: local mode must answer every request exactly as it does.
const NAVIGATION = new Set(["document", "iframe", "frame", "embed", "object"]);
function mainGuard(req, res, next) {
  const dest = req.headers["sec-fetch-dest"];
  const site = req.headers["sec-fetch-site"];
  const path = (req.url || "/").split("?")[0];
  if (path.startsWith("/@fs/") && dest !== "script" && dest !== "style" && dest !== "empty" && dest !== undefined) {
    res.statusCode = 403;
    return res.end("Forbidden");
  }
  if (NAVIGATION.has(dest)) {
    const allowed = (path === "/" || path === "/index.html" || path.startsWith("/api/")) && (site === undefined || site === "none" || site === "same-origin");
    if (!allowed) {
      res.statusCode = 403;
      res.setHeader("content-type", "text/plain; charset=utf-8");
      return res.end("The workshop UI is not served to other pages or frames.");
    }
  }
  next();
}

/** What a guard does with one request: next(), or the status, headers and body it ends with. */
function run(guard, { url = "/", method = "GET", ...headers } = {}) {
  const out = { status: 200, headers: {}, body: undefined, next: false };
  const res = {
    set statusCode(value) {
      out.status = value;
    },
    setHeader(name, value) {
      out.headers[name.toLowerCase()] = value;
    },
    end(body) {
      out.body = body;
    },
  };
  guard({ url, method, headers }, res, () => (out.next = true));
  return out;
}
const navigate = (site, extra = {}) => ({ "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": site, ...extra });

test("in a codespace, opening the forwarded UI from the Ports panel, the editor or the sign-in redirect serves it", () => {
  const guard = createNavigationGuard(CODESPACE);
  for (const site of ["same-site", "cross-site", "same-origin", "none", undefined])
    for (const url of ["/", "/index.html"]) {
      const r = run(guard, { url, ...navigate(site, { "sec-fetch-user": "?1" }) });
      assert.equal(r.next, true, `${site} ${url}`);
    }
  // A popup or script navigation (no user activation) is served the same way.
  assert.equal(run(guard, { url: "/", ...navigate("same-site") }).next, true);
  assert.equal(run(guard, { url: "/", method: "HEAD", ...navigate("cross-site") }).next, true);
});

test("in a codespace, a navigation from another origin with a query opens the UI without it", () => {
  const guard = createNavigationGuard(CODESPACE);
  for (const url of ["/?track=beta", "/?track=beta&step=03", "/index.html?diff=01..02", "/?"]) {
    const r = run(guard, { url, ...navigate("same-site", { "sec-fetch-user": "?1" }) });
    assert.deepEqual([r.next, r.status, r.headers.location], [false, 303, "/"], url);
  }
  // From the UI itself (same-origin) or typed in the address bar (none), a deep link keeps working.
  for (const site of ["same-origin", "none"]) assert.equal(run(guard, { url: "/?track=beta&step=03", ...navigate(site) }).next, true);
});

test("in a codespace, frames, embeds, other paths and non-navigations from another origin are still refused", () => {
  const guard = createNavigationGuard(CODESPACE);
  const refused = (request, label) => {
    const r = run(guard, request);
    assert.deepEqual([r.next, r.status, r.body], [false, 403, "The workshop UI is not served to other pages or frames."], label);
  };
  for (const site of ["same-site", "cross-site"]) {
    for (const dest of ["iframe", "frame", "embed", "object"]) refused({ url: "/", "sec-fetch-dest": dest, "sec-fetch-mode": "navigate", "sec-fetch-site": site }, dest);
    for (const url of ["/src/main.jsx", "/api/download", "/@vite/client", "/index.htm", "//", "/%2F"]) refused({ url, ...navigate(site) }, url);
    refused({ url: "/", "sec-fetch-dest": "document", "sec-fetch-mode": "no-cors", "sec-fetch-site": site }, "not navigate");
    refused({ url: "/", "sec-fetch-dest": "document", "sec-fetch-site": site }, "no mode");
    refused({ url: "/", method: "POST", ...navigate(site) }, "a form post");
  }
  const fs = run(guard, { url: "/@fs/etc/passwd", ...navigate("same-origin") });
  assert.deepEqual([fs.next, fs.status, fs.body], [false, 403, "Forbidden"]);
});

test("locally the guard answers every request exactly as before", () => {
  const local = createNavigationGuard(LOCAL);
  const fallback = createNavigationGuard();
  const urls = ["/", "/index.html", "/?track=beta", "/api/x", "/src/main.jsx", "/@fs/x", "/@fs/x?y"];
  const dests = [undefined, "document", "iframe", "frame", "embed", "object", "script", "style", "empty", "image"];
  const sites = [undefined, "none", "same-origin", "same-site", "cross-site"];
  let cases = 0;
  for (const url of urls)
    for (const dest of dests)
      for (const site of sites)
        for (const mode of [undefined, "navigate", "no-cors"])
          for (const method of ["GET", "POST"]) {
            const request = { url, method, "sec-fetch-dest": dest, "sec-fetch-site": site, "sec-fetch-mode": mode, "sec-fetch-user": "?1" };
            const expected = run(mainGuard, request);
            assert.deepEqual(run(local, request), expected, JSON.stringify(request));
            assert.deepEqual(run(fallback, request), expected, JSON.stringify(request));
            cases++;
          }
  assert.equal(cases, urls.length * dests.length * sites.length * 3 * 2);
});
