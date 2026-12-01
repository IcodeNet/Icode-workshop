// The toolchain check of a track in words (src/ux/track-check.js): the status
// on its card in the track chooser and the install link of a run diagnostic.
import test from "node:test";
import assert from "node:assert/strict";
import { atLeast, safeInstallUrl, splitInstallLink, toolName, toolchainState, trackCheckLine, trackCheckText } from "./src/ux/track-check.js";
import { createDotnetAdapter } from "../adapter-api/extra-adapters.mjs";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("versions compare by their numeric parts", () => {
  assert.equal(atLeast("10.0.100", "10"), true);
  assert.equal(atLeast("8.0.404", "10"), false);
  assert.equal(atLeast("v22.23.5", "22"), true);
  assert.equal(atLeast("22.1", "22.10"), false);
  assert.equal(atLeast("22.10.0", "22.9"), true);
  assert.equal(atLeast("10.0.100-rc.1", "10.0.100"), true);
  assert.equal(atLeast("3.12", "3.12.0"), true);
  assert.equal(atLeast(undefined, "10"), null);
  assert.equal(atLeast("10", "latest"), null);
});
test("the toolchain state: missing, too old, version not checked, or ready", () => {
  assert.equal(toolchainState({ found: false, version: "10.0.1", minVersion: "10" }), "missing");
  assert.equal(toolchainState({ found: true, version: "8.0.404", minVersion: "10" }), "too-old");
  assert.equal(toolchainState({ found: true, version: "10.0.100", minVersion: "10" }), "ready");
  assert.equal(toolchainState({ found: true, version: "10", minVersion: "10" }), "ready");
  assert.equal(toolchainState({ found: true, minVersion: "10" }), "unchecked");
  assert.equal(toolchainState({ found: true }), "ready");
});
test("a track card shows ready only for a compared version or a track without a minimum", () => {
  const url = "https://dotnet.microsoft.com/download";
  assert.deepEqual(trackCheckText(undefined), { tone: "info", label: "Checking the toolchain…" });
  assert.deepEqual(trackCheckText({ state: "ready", ready: true, tool: "Node.js", minVersion: "22", version: "22.23.5" }), { tone: "success", label: "Ready", detail: "Uses Node.js 22 or later · Found 22.23.5" });
  assert.deepEqual(trackCheckText({ state: "ready", ready: true, tool: "Node.js" }), { tone: "success", label: "Ready", detail: "Uses Node.js" });
  assert.deepEqual(trackCheckText({ state: "too-old", ready: false, tool: ".NET SDK", minVersion: "10", version: "8.0.404", installUrl: url }), { tone: "warning", label: "Needs .NET SDK 10 or later", detail: "Found 8.0.404", link: url });
  assert.deepEqual(trackCheckText({ state: "unchecked", ready: false, tool: ".NET SDK", minVersion: "10", installUrl: url }), { tone: "info", label: "Found .NET SDK", detail: "Version not checked; this track needs 10 or later" });
  assert.deepEqual(trackCheckText({ state: "missing", ready: false, tool: ".NET SDK", minVersion: "10", installUrl: url }), { tone: "warning", label: "Needs .NET SDK 10 or later", link: url });
  assert.deepEqual(trackCheckText({ ready: false, tool: "dotnet" }), { tone: "warning", label: "Needs dotnet" });
  // Only an https install link is shown.
  for (const installUrl of ["javascript:alert(1)", "http://example.com/", " https://example.com/", 7]) {
    assert.equal(safeInstallUrl(installUrl), null, String(installUrl));
    assert.equal(Object.hasOwn(trackCheckText({ state: "missing", tool: "X", installUrl }), "link"), false, String(installUrl));
  }
  // A check that could not be read says nothing.
  for (const check of [null, {}, { ready: true }, { ready: false, tool: "" }]) assert.equal(trackCheckText(check), null, JSON.stringify(check));
});
test("the sidebar's line uses the card's words", () => {
  const url = "https://dotnet.microsoft.com/download";
  assert.equal(trackCheckLine({ state: "missing", tool: ".NET SDK", minVersion: "10", installUrl: url }), "Needs .NET SDK 10 or later. Install it from " + url + ".");
  assert.equal(trackCheckLine({ state: "unchecked", tool: ".NET SDK", minVersion: "10" }), "Found .NET SDK: Version not checked; this track needs 10 or later.");
  assert.equal(trackCheckLine(null), "");
});
test("the tool's name: declared, named by the adapter, or the runtime's display name", () => {
  assert.equal(toolName("dotnet", [], { tool: "The .NET 10 SDK" }), "The .NET 10 SDK");
  assert.equal(toolName("rust", [{ level: "error", message: "Rust/Cargo unavailable. Install/configure its toolchain before running this lab." }]), "Rust/Cargo");
  assert.equal(toolName("dotnet", [{ level: "info", message: ".NET SDK available (10.0.100)" }]), ".NET SDK");
  assert.equal(toolName("node", [{ level: "info", message: "Node.js v22.23.5" }]), "Node.js");
  assert.equal(toolName("python", [{ level: "info", message: "Python executable: python3" }]), "Python");
  assert.equal(toolName("zig", []), "zig");
});
test("the .NET adapter reports the version its probe prints", async () => {
  // `node --version` prints "v22.…" the way `dotnet --version` prints "10.0.100".
  const [found] = await createDotnetAdapter({ executable: process.execPath }).detect({ workspaceRoot: process.cwd(), env: process.env });
  assert.deepEqual(found, { level: "info", message: ".NET SDK available (" + process.versions.node + ")", version: process.versions.node });
  const [missing] = await createDotnetAdapter({ executable: "icode-deliberately-missing-dotnet" }).detect({ workspaceRoot: process.cwd(), env: process.env });
  assert.equal(missing.level, "error");
  assert.equal(Object.hasOwn(missing, "version"), false);
});

test("the .NET adapter keeps at most 40 characters of the version its probe prints", { skip: process.platform === "win32" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "icode-dotnet-"));
  try {
    const executable = join(dir, "dotnet");
    await writeFile(executable, "#!/bin/sh\necho 10.0.100-" + "x".repeat(200) + "\n");
    await chmod(executable, 0o755);
    const [found] = await createDotnetAdapter({ executable }).detect({ workspaceRoot: dir, env: process.env });
    assert.equal(found.version, ("10.0.100-" + "x".repeat(200)).slice(0, 40));
    assert.equal(found.version.length, 40);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a run diagnostic links only the https install link it names", () => {
  const url = "https://dotnet.microsoft.com/download";
  const message = ".NET SDK unavailable. This track needs .NET SDK 10 or later. Install it from " + url + ", then run the tests again.";
  assert.deepEqual(splitInstallLink({ message, installUrl: url }), [".NET SDK unavailable. This track needs .NET SDK 10 or later. Install it from ", url, ", then run the tests again."]);
  assert.deepEqual(splitInstallLink({ message }), [message]);
  assert.deepEqual(splitInstallLink({ message: "javascript:alert(1)", installUrl: "javascript:alert(1)" }), ["javascript:alert(1)"]);
  assert.deepEqual(splitInstallLink({ message: "no link here", installUrl: url }), ["no link here"]);
  assert.deepEqual(splitInstallLink(undefined), [""]);
});
