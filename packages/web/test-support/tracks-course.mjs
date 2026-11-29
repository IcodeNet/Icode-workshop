// Fixture for course tracks: two Node.js tracks, so it runs on every CI system.
// 01 is shared, 02 has hands-on per track, 03 is in alpha only (beta excludes
// it) and 04 is a step of beta's own.
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeTree } from "./workspace-course.mjs";

const test = (name, expected) =>
  `import test from "node:test";\nimport assert from "node:assert/strict";\nimport { value } from "./index.mjs";\ntest(${JSON.stringify(name)}, () => assert.equal(value, ${JSON.stringify(expected)}));\n`;
const step = (prefix, expected, title) => ({
  [prefix + "problem/index.mjs"]: `export const value = "todo";\n`,
  [prefix + "problem/index.test.mjs"]: test(title, expected),
  [prefix + "solution/index.mjs"]: `export const value = ${JSON.stringify(expected)};\n`,
  [prefix + "solution/index.test.mjs"]: test(title, expected),
});
export const QUESTION = "```question\nid: shared-q\nprompt: Which copy do you edit?\noptions:\n  - The problem\n  - The playground\nanswer: The playground\nexplanation: |\n  EXPLANATION-MARKER the playground is your own copy.\n```\n";

export async function tracksCourse({ course = {}, scripts = {}, files = {} } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "icode-tracks-")));
  await writeTree(root, {
    "course.json": {
      schemaVersion: 1,
      title: "Tracks course",
      tracks: [
        { id: "alpha", title: "Alpha", description: "The first track.", language: "JavaScript", runtime: "node", doctor: "doctor:alpha" },
        { id: "beta", title: "Beta", language: "JavaScript", runtime: "node", testScript: "test:beta", doctor: "doctor:beta", setup: "setup:beta", exclude: ["03"], entitlement: "pro" },
      ],
      modules: [
        { id: "basics", title: "Basics", steps: ["01", "02"] },
        { id: "more", title: "More", steps: ["03", "04"] },
      ],
      ...course,
    },
    "package.json": {
      name: "tracks-course",
      private: true,
      type: "module",
      scripts: {
        "doctor:alpha": "node scripts/doctor.mjs ok",
        "doctor:beta": "node scripts/doctor.mjs fail",
        "setup:beta": "node scripts/record.mjs setup",
        record: "node scripts/record.mjs action",
        "test:beta": "node --test",
        ...scripts,
      },
    },
    "scripts/doctor.mjs": `console.log("doctor for " + process.env.ICODE_TRACK);\nprocess.exit(process.argv[2] === "ok" ? 0 : 1);\n`,
    "scripts/record.mjs": `import { appendFileSync } from "node:fs";\nappendFileSync("record.log", process.argv[2] + ":" + (process.env.ICODE_TRACK ?? "none") + "\\n");\nconsole.log("recorded " + process.argv[2] + " in " + (process.env.ICODE_TRACK ?? "none"));\n`,
    "exercises/01/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Shared step" },
    "exercises/01/README.md": "# Shared step\n\nSHARED-LESSON text.\n\n" + QUESTION,
    ...step("exercises/01/", "shared", "shared value"),
    "exercises/02/lab.json": { schemaVersion: 1, title: "Per-track step", entry: "ignored-shared-entry.mjs", testScript: "ignored" },
    "exercises/02/README.md": "# Per-track step\n\nOne lesson, two projects.\n",
    "exercises/02/tracks/alpha/README.md": "ALPHA-NOTES for this step.\n",
    ...step("exercises/02/tracks/alpha/", "alpha", "alpha value"),
    "exercises/02/tracks/beta/lab.json": { schemaVersion: 1, title: "Per-track step (Beta)" },
    ...step("exercises/02/tracks/beta/", "beta", "beta value"),
    "exercises/03/lab.json": { schemaVersion: 1, title: "Alpha only" },
    "exercises/03/README.md": "# Alpha only\n",
    ...step("exercises/03/tracks/alpha/", "alpha-3", "alpha only value"),
    "tracks/beta/exercises/04/lab.json": { schemaVersion: 1, title: "Beta own step" },
    "tracks/beta/exercises/04/README.md": "# Beta own step\n\nBETA-OWN lesson.\n",
    ...step("tracks/beta/exercises/04/", "beta-4", "beta own value"),
    ...files,
  });
  return root;
}
