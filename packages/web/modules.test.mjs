// Step-list modules: open only when they hold the current step unless the learner chose; choices are validated
// preferences.
import { test } from "node:test";
import assert from "node:assert/strict";
import { allModules, isModuleOpen } from "./src/ux/modules.js";
import { MAX_MODULES, validatePreferences } from "./src/ux/preferences.js";

test("a module with no choice is open only when it holds the current step", () => {
  assert.equal(isModuleOpen({}, "m1", "m1"), true);
  assert.equal(isModuleOpen({}, "m2", "m1"), false);
  assert.equal(isModuleOpen(undefined, "m2", undefined), false);
});

test("the learner's choice wins, for the current module too", () => {
  assert.equal(isModuleOpen({ m2: true }, "m2", "m1"), true);
  assert.equal(isModuleOpen({ m1: false }, "m1", "m1"), false);
  assert.equal(isModuleOpen(Object.create({ m2: true }), "m2", "m1"), false, "inherited keys are not choices");
});

test("expand all and collapse all set a choice for every module", () => {
  assert.deepEqual(allModules([{ id: "a" }, { id: "b" }], true), { a: true, b: true });
  assert.deepEqual(allModules([{ id: "a" }], false), { a: false });
  assert.deepEqual(allModules(undefined, true), {});
});

test("module choices are validated preferences: ids and booleans only, bounded", () => {
  assert.deepEqual(validatePreferences({ modules: { "module-01": true, "advanced.a1": false } }, { partial: true }), { modules: { "module-01": true, "advanced.a1": false } });
  assert.deepEqual(validatePreferences({}).modules, {});
  for (const bad of [{ "bad id": true }, { m: "yes" }, [], JSON.parse('{"__proto__": true}')])
    assert.throws(() => validatePreferences({ modules: bad }, { partial: true }), /Invalid preferences/);
  const many = Object.fromEntries(Array.from({ length: MAX_MODULES + 1 }, (_, i) => ["m" + i, true]));
  assert.throws(() => validatePreferences({ modules: many }, { partial: true }), /too (many|large)/);
});
