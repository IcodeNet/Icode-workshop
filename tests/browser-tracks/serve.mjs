// Fixture for the tracks browser tests: a copy of examples/tracks-course with
// a playground hook, a slow step, and a scoped indicator.
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = await realpath(await mkdtemp(join(tmpdir(), "icode-browser-tracks-")));
await cp("examples/tracks-course", root, { recursive: true, filter: (source) => !source.includes(".workshop") });
// The first-run tour is tested on its own (tracks.spec.mjs); it does not open over the other tests.
await mkdir(join(root, ".workshop"), { recursive: true });
await writeFile(join(root, ".workshop", "preferences.json"), JSON.stringify({ ui: { tourDone: true } }));
const edit = async (name, change) => {
  const path = join(root, name);
  const value = JSON.parse(await readFile(path, "utf8"));
  await writeFile(path, JSON.stringify(change(value) ?? value, null, 2));
};
await edit("course.json", (course) => {
  course.hooks = { postSetPlayground: "playground:post" };
  course.actions.push({ id: "py-deploy", label: "Deploy Python demo", script: "py:deploy", group: "Python", tracks: ["python"] });
  course.indicators = [{ path: "py-deployed.marker", message: "The Python demo is running and costs money.", level: "danger", tracks: ["python"] }];
});
await edit("package.json", (pkg) => {
  pkg.scripts["playground:post"] = "node scripts/hook.mjs";
  pkg.scripts["py:deploy"] = "node scripts/deploy.mjs";
});
await writeFile(join(root, "scripts", "hook.mjs"), `const context = JSON.parse(process.env.ICODE_HOOK_CONTEXT);\nconsole.log("hook " + context.operation + " step " + context.step + " in track " + process.env.ICODE_TRACK);\n`);
await writeFile(join(root, "scripts", "deploy.mjs"), `import { writeFileSync } from "node:fs";\nwriteFileSync("py-deployed.marker", "");\nconsole.log("deployed in track " + process.env.ICODE_TRACK);\n`);
// Step 03 (Node.js only) takes a few seconds to test: time to switch track meanwhile.
for (const variant of ["problem", "solution"]) {
  const path = join(root, "exercises", "03", "tracks", "node", variant, "index.test.mjs");
  await writeFile(path, (await readFile(path, "utf8")).replace('test("yields approved documents lazily", () => {', 'test("yields approved documents lazily", async () => {\n  await new Promise((resolve) => setTimeout(resolve, 4000));'));
}
process.env.WORKSHOP_CONTENT = root;
process.env.ICODE_UPDATE_CHECK = "0";
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, async () => {
    await rm(root, { recursive: true, force: true });
    process.exit(0);
  });
await import("../../packages/web/server.mjs");
