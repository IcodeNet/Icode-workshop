// After `pnpm test:browser`: every screenshot the browser tests take is there,
// in screenshot-results/ (or docs/screenshots/ with ICODE_UPDATE_SCREENSHOTS=1),
// and none is older than this run's start (CHECK_SCREENSHOTS_SINCE, epoch ms).
// CI runs it so a later Playwright run can never delete the evidence unnoticed.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { UPDATE_SCREENSHOTS, shot } from "./screenshots.mjs";

/** Screenshot names the browser tests take: every shot("<name>") in tests/. */
export function expectedScreenshots(root = ".") {
  const names = new Set();
  for (const dir of readdirSync(join(root, "tests"), { withFileTypes: true }).filter((entry) => entry.isDirectory()))
    for (const file of readdirSync(join(root, "tests", dir.name)).filter((name) => name.endsWith(".spec.mjs")))
      for (const m of readFileSync(join(root, "tests", dir.name, file), "utf8").matchAll(/\bshot\(\s*"([^"]+)"\s*\)/g)) names.add(m[1]);
  return [...names].sort();
}

if (process.argv[1]?.endsWith("check-screenshots.mjs")) {
  const since = Number(process.env.CHECK_SCREENSHOTS_SINCE ?? 0);
  const problems = [];
  for (const name of expectedScreenshots()) {
    const path = shot(name);
    if (!existsSync(path)) problems.push("missing " + path);
    else if (statSync(path).mtimeMs < since) problems.push("not written by this run: " + path);
  }
  const where = UPDATE_SCREENSHOTS ? "docs/screenshots/" : "screenshot-results/";
  if (problems.length) {
    console.error(problems.join("\n"));
    console.error(problems.length + " screenshot problem" + (problems.length === 1 ? "" : "s") + " in " + where);
    process.exit(1);
  }
  console.log("All " + expectedScreenshots().length + " screenshots are in " + where);
}
