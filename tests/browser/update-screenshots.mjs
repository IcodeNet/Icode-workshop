// pnpm screenshots:update [playwright args]: runs the browser suite with
// ICODE_UPDATE_SCREENSHOTS=1, so the tests write docs/screenshots/ (see screenshots.mjs).
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
const result = spawnSync(process.execPath, [cli, "test", ...process.argv.slice(2)], { stdio: "inherit", env: { ...process.env, ICODE_UPDATE_SCREENSHOTS: "1" } });
process.exit(result.status ?? 1);
