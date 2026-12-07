// Browser tests for the toolchain check of each track: the tracks fixture in
// which the Python track's toolchain is missing. Run after the tracks suite
// (same ports).
import { defineConfig } from "@playwright/test";
import { useFreePorts } from "./tests/free-ports.mjs";
// Free ports for this run (set once; the web servers and workers inherit them).
await useFreePorts();
const { API_ORIGIN, UI_ORIGIN } = await import("./tests/ports.mjs");
export default defineConfig({
  testDir: "./tests/browser-tracks",
  testMatch: "toolchain.spec.mjs",
  outputDir: "test-results/toolchain",
  workers: 1,
  use: {
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {},
    baseURL: UI_ORIGIN,
    viewport: { width: 1366, height: 768 },
  },
  webServer: [
    {
      command: "node tests/browser-tracks/serve.mjs",
      env: { ICODE_TRACKS_FIXTURE: "missing-toolchain" },
      url: API_ORIGIN + "/api/tracks",
      reuseExistingServer: false,
    },
    {
      command: "pnpm --dir packages/web dev",
      url: UI_ORIGIN,
      reuseExistingServer: false,
    },
  ],
});
