import test from "node:test";
import assert from "node:assert/strict";
import { isTrackId, validateTracks } from "../tracks.mjs";

const track = (extra = {}) => ({ id: "node", title: "Node.js", runtime: "node", ...extra });

test("a course without a tracks key declares no tracks", () => {
  assert.deepEqual(validateTracks(undefined), []);
});
test("a valid declaration is normalised and frozen", () => {
  const [node] = validateTracks([track({ description: "JS", language: " JavaScript ", testScript: "test:node", setup: "setup:node", doctor: "doctor:node", modules: ["basics"], steps: ["01"], exclude: ["07"], entitlement: "pro.plan" })]);
  assert.deepEqual({ ...node }, { id: "node", title: "Node.js", description: "JS", runtime: "node", language: "JavaScript", testScript: "test:node", setup: "setup:node", doctor: "doctor:node", modules: ["basics"], steps: ["01"], exclude: ["07"], entitlement: "pro.plan" });
  assert.ok(Object.isFrozen(node));
});
test("language and testScript are optional", () => {
  const [node] = validateTracks([track()]);
  assert.equal(node.language, undefined);
  assert.equal(node.testScript, undefined);
});
test("track ids that could leave their folder or collide on a filesystem are refused", () => {
  for (const id of ["..", "../x", "a/b", "a\\b", ".", "", " ", "Node", "node ", "-node", "a.b", "a%2fb", "nul", "con", "com1", "lpt9", "x".repeat(33), "ünï", "a\u0000b", 7, null, undefined, ["node"], { id: "node" }]) {
    assert.equal(isTrackId(id), false, JSON.stringify(id));
    assert.throws(() => validateTracks([track({ id })]), /Invalid track/, JSON.stringify(id));
  }
  for (const id of ["node", "dotnet", "fastapi-2", "0", "a".repeat(32)]) assert.equal(isTrackId(id), true, id);
});
test("invalid declarations are refused with the reason", () => {
  assert.throws(() => validateTracks([]), /1–20/);
  assert.throws(() => validateTracks(Array.from({ length: 21 }, (_, i) => track({ id: "t" + i }))), /1–20/);
  assert.throws(() => validateTracks({}), /list/);
  assert.throws(() => validateTracks([track(), track()]), /Duplicate track id: node/);
  assert.throws(() => validateTracks([track({ runtime: undefined })]), /needs a runtime/);
  assert.throws(() => validateTracks([track({ runtime: "Node JS" })]), /needs a runtime/);
  assert.throws(() => validateTracks([track({ title: "" })]), /Invalid title/);
  assert.throws(() => validateTracks([track({ title: "a\u202eb" })]), /Invalid title/);
  assert.throws(() => validateTracks([track({ description: "x".repeat(301) })]), /Invalid description/);
  assert.throws(() => validateTracks([track({ setup: "rm -rf /" })]), /Invalid setup script/);
  assert.throws(() => validateTracks([track({ doctor: "--version" })]), /Invalid doctor script/);
  assert.throws(() => validateTracks([track({ steps: ["1"] })]), /Invalid steps/);
  assert.throws(() => validateTracks([track({ exclude: ["01", "01"] })]), /Invalid exclude/);
  assert.throws(() => validateTracks([track({ modules: "basics" })]), /Invalid modules/);
  assert.throws(() => validateTracks([track({ entitlement: "a b" })]), /Invalid entitlement/);
  for (const language of ["", "  ", "x".repeat(31), "C\u0000#", 7])
    assert.throws(() => validateTracks([track({ language })]), /Invalid language/, JSON.stringify(language));
  // The characters of lab.json#testScript, starting with a letter or digit.
  for (const testScript of ["test.node", "npm test", "--x", "", "x".repeat(81), 1])
    assert.throws(() => validateTracks([track({ testScript })]), /Invalid testScript/, JSON.stringify(testScript));
  assert.throws(() => validateTracks([track({ command: "sh -c x" })]), /Unknown key 'command'/);
});
