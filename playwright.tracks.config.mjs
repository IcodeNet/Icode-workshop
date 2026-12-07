// Browser tests for course tracks: the same UI and API, serving a copy of
// examples/tracks-course. Run after the main browser suite (same ports).
import { defineConfig } from "@playwright/test";
import { useFreePorts } from "./tests/free-ports.mjs";
// Free ports for this run (set once; the web servers and workers inherit them).
await useFreePorts();
const { API_ORIGIN, UI_ORIGIN } = await import("./tests/ports.mjs");
export default defineConfig({
  testDir: "./tests/browser-tracks",
  // The toolchain spec runs on its own fixture (playwright.toolchain.config.mjs).
  testIgnore: "toolchain.spec.mjs",
  // Its own output folder: the main suite's test-results/ (traces, failure context) survives this second run.
  outputDir: "test-results/tracks",
  workers: 1,
  use: {
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {},
    baseURL: UI_ORIGIN,
    viewport: { width: 1440, height: 1100 },
  },
  webServer: [
    {
      command: "node tests/browser-tracks/serve.mjs",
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
