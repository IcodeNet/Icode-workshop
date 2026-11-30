// Browser tests for the toolchain check of each track: the tracks fixture in
// which the Python track's toolchain is missing. Run after the tracks suite
// (same ports).
import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser-tracks",
  testMatch: "toolchain.spec.mjs",
  outputDir: "test-results/toolchain",
  workers: 1,
  use: {
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {},
    baseURL: "http://127.0.0.1:5173",
    viewport: { width: 1366, height: 768 },
  },
  webServer: [
    {
      command: "node tests/browser-tracks/serve.mjs",
      env: { ICODE_TRACKS_FIXTURE: "missing-toolchain" },
      url: "http://127.0.0.1:4317/api/tracks",
      reuseExistingServer: false,
    },
    {
      command: "pnpm --dir packages/web dev",
      url: "http://127.0.0.1:5173",
      reuseExistingServer: false,
    },
  ],
});
