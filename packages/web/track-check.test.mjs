// The toolchain check of a track in words (src/ux/track-check.js): the status
// on its card in the track chooser and the install link of a run diagnostic.
import test from "node:test";
import assert from "node:assert/strict";
import { splitInstallLink, trackCheckText } from "./src/ux/track-check.js";

test("a track card shows ready, what the track needs, or that the check runs", () => {
  assert.deepEqual(trackCheckText(undefined), { tone: "info", label: "Checking the toolchain…" });
  assert.deepEqual(trackCheckText({ ready: true, tool: "Node.js", minVersion: "22" }), { tone: "success", label: "Ready", detail: "Uses Node.js 22 or later" });
  assert.deepEqual(trackCheckText({ ready: false, tool: ".NET SDK", minVersion: "10", installUrl: "https://dotnet.microsoft.com/download" }), { tone: "warning", label: "Needs .NET SDK 10 or later" });
  assert.deepEqual(trackCheckText({ ready: false, tool: "dotnet" }), { tone: "warning", label: "Needs dotnet" });
  // A check that could not be read says nothing.
  for (const check of [null, {}, { ready: true }, { ready: false, tool: "" }]) assert.equal(trackCheckText(check), null, JSON.stringify(check));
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
