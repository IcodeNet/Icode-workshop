import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { publicOrigins, uiPortOrStop } from "./origins.mjs";
import { createNavigationGuard } from "./ui-guard.mjs";

// The UI origin must never serve course content: a sandboxed
// app that navigates its frame or a popup to this origin must not get HTML
// (or anything else) from the course, examples or playgrounds.
const web = fileURLToPath(new URL(".", import.meta.url));
const engineModules = join(web, "..", "..", "node_modules");
const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
// Local: 127.0.0.1 only. In GitHub Codespaces: the exact forwarded https origins (see origins.mjs).
// 5173 unless WORKSHOP_UI_PORT says otherwise (the browser tests pick a free port per run); checked once, in origins.mjs.
const UI_PORT = uiPortOrStop(process.env);
const origins = publicOrigins(process.env, { uiPort: UI_PORT });
export const UI_ORIGIN = origins.ui;
const api = "http://127.0.0.1:" + (process.env.WORKSHOP_API_PORT || "4317");
const nonce = randomBytes(18).toString("base64url");
export function uiCsp(nonceValue = nonce, o = origins) {
  return [
    "default-src 'self'",
    // Dev injects inline module scripts (React refresh) with this nonce; the
    // built index.html has external scripts only.
    nonceValue ? `script-src 'self' 'nonce-${nonceValue}'` : "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https: http://127.0.0.1:* http://localhost:*",
    "media-src 'self' https: http:",
    "font-src 'self' data:",
    o.codespace ? `connect-src 'self' ${o.hmrOrigin}` : `connect-src 'self' ws://127.0.0.1:${UI_PORT} ws://localhost:${UI_PORT}`,
    // Sandbox origin, previews and loopback tools only; in a codespace, the forwarded sandbox origin only.
    o.codespace ? `frame-src ${o.sandbox}` : "frame-src http://127.0.0.1:* http://localhost:*",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
const securityHeaders = (csp) => ({
  "content-security-policy": csp,
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
});
/** Defence in depth on top of fs.allow; see ui-guard.mjs. In a codespace it also serves the forwarded UI page. */
export const navigationGuard = createNavigationGuard(origins);
export default defineConfig({
  plugins: [
    react(),
    {
      name: "icode-ui-guard",
      configureServer(server) {
        server.middlewares.use(navigationGuard);
      },
      configurePreviewServer(server) {
        server.middlewares.use(navigationGuard);
      },
    },
  ],
  html: { cspNonce: nonce },
  server: {
    host: "127.0.0.1",
    port: UI_PORT,
    strictPort: true,
    cors: { origin: UI_ORIGIN },
    // Behind Codespaces forwarding: the exact forwarded host, and HMR over wss on 443.
    ...(origins.codespace ? { allowedHosts: [origins.uiHost], hmr: { protocol: "wss", clientPort: 443 } } : {}),
    headers: securityHeaders(uiCsp()),
    fs: {
      strict: true,
      // UI sources and installed dependencies only: never the course,
      // examples, playgrounds or the rest of the engine checkout.
      allow: [join(web, "src"), join(web, "index.html"), join(web, "public"), real(join(web, "node_modules")), real(engineModules)],
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.workshop/**", "**/exercises/**", "**/examples/**"],
    },
    proxy: {
      "/api": api,
    },
  },
  preview: {
    host: "127.0.0.1",
    port: UI_PORT,
    strictPort: true,
    cors: { origin: UI_ORIGIN },
    ...(origins.codespace ? { allowedHosts: [origins.uiHost] } : {}),
    headers: securityHeaders(uiCsp(null)),
    proxy: { "/api": api },
  },
});
