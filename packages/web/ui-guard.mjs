// Which requests the UI server (Vite dev and preview) answers with a document. Defence in depth on top of fs.allow:
// documents are only "/" (the UI) and /api downloads, and only for direct or same-origin navigation, so a frame or
// popup opened by the sandbox (Sec-Fetch-Site: same-site) gets nothing.
//
// In GitHub Codespaces the UI is opened from the Ports panel, the github.dev editor or the port-forwarding sign-in
// redirect: a same-site or cross-site top-level navigation. There, and only there, a top-level document navigation
// (Sec-Fetch-Dest: document, Sec-Fetch-Mode: navigate, GET or HEAD) to "/" or "/index.html" is served whatever
// Sec-Fetch-Site says, as long as it has no query. A query on such a navigation is answered with a redirect to "/":
// the query is where the UI takes actions from a URL (?track= selects a track), so a page on another origin, such as
// a sandboxed course app opening a popup, can load the UI but can't make it act. Frames stay refused here and by
// frame-ancestors 'none' and X-Frame-Options: DENY, and cross-origin-opener-policy: same-origin leaves an opener no
// handle on the window.

const NAVIGATION = new Set(["document", "iframe", "frame", "embed", "object"]);

/** The UI server's guard for these origins (see origins.mjs); `{ codespace: false }` is the local guard. */
export function createNavigationGuard(origins = { codespace: false }) {
  return function navigationGuard(req, res, next) {
    const dest = req.headers["sec-fetch-dest"];
    const site = req.headers["sec-fetch-site"];
    const url = req.url || "/";
    const path = url.split("?")[0];
    if (path.startsWith("/@fs/") && dest !== "script" && dest !== "style" && dest !== "empty" && dest !== undefined) {
      res.statusCode = 403;
      return res.end("Forbidden");
    }
    if (NAVIGATION.has(dest)) {
      const root = path === "/" || path === "/index.html";
      const allowed = (root || path.startsWith("/api/")) && (site === undefined || site === "none" || site === "same-origin");
      if (!allowed && origins.codespace && root && topLevelNavigation(req)) {
        if (url === path) return next();
        // A forwarded navigation from another origin opens the UI without its query.
        res.statusCode = 303;
        res.setHeader("location", "/");
        res.setHeader("cache-control", "no-store");
        return res.end();
      }
      if (!allowed) {
        res.statusCode = 403;
        res.setHeader("content-type", "text/plain; charset=utf-8");
        return res.end("The workshop UI is not served to other pages or frames.");
      }
    }
    next();
  };
}

/** A top-level page load: a GET or HEAD navigation whose destination is a document, never a frame or an embed. */
function topLevelNavigation(req) {
  return (
    (req.method === "GET" || req.method === "HEAD") &&
    req.headers["sec-fetch-dest"] === "document" &&
    req.headers["sec-fetch-mode"] === "navigate"
  );
}
