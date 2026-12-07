import { defineConfig } from "@playwright/test";
import { useFreePorts } from "./tests/free-ports.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// The fixture server records its course folder here for the tests. One file
// per run (workers and the server inherit the variable), so runs on the same
// machine never read each other's course.
process.env.ICODE_BROWSER_ROOT_FILE ??= join(tmpdir(), "icode-browser-root-" + process.pid + ".txt");
// Free ports for this run (set once; the web servers and workers inherit them).
await useFreePorts();
const { API_ORIGIN, UI_ORIGIN } = await import("./tests/ports.mjs");
export default defineConfig({
  testDir: "./tests/browser",
  workers: 1,
  use: {
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {},
    baseURL: UI_ORIGIN,
    viewport: { width: 1440, height: 1100 },
    // The guided tour has run in this browser: specs see the plain workbench.
    // tour.spec.mjs starts from an empty browser instead.
    storageState: { cookies: [], origins: [{ origin: UI_ORIGIN, localStorage: [{ name: "icode.tour", value: "done" }] }] },
  },
  webServer: [
    {
      command: "node tests/browser/serve.mjs",
      url: API_ORIGIN + "/api/exercises",
      reuseExistingServer: false,
    },
    {
      command: "pnpm --dir packages/web dev",
      url: UI_ORIGIN,
      reuseExistingServer: false,
    },
  ],
});
