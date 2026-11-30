// Saved Your code results: per track, and existing saved state keeps loading as it is.
import test from "node:test";
import assert from "node:assert/strict";
import { recordTests, savedTests, savesResult, trackTestsKey } from "./src/ux/step-tests.js";

// icode:step-state as an earlier version of the workshop saved it.
const SAVED = '{"01":{"visited":true,"questions":0,"tests":"failing"},"02":{"visited":true,"questions":3,"tests":"passing"},"03":{"visited":true}}';

test("existing saved state loads unchanged in a course without tracks", () => {
  const steps = JSON.parse(SAVED);
  assert.equal(savedTests({ id: "01", steps }), "failing");
  assert.equal(savedTests({ id: "02", steps }), "passing");
  assert.equal(savedTests({ id: "03", steps }), undefined);
  assert.equal(savedTests({ id: "04", steps }), undefined);
  assert.equal(JSON.stringify(steps), SAVED, "reading changes nothing");
});

test("the default track reads existing results; another track starts as not run", () => {
  const steps = JSON.parse(SAVED);
  const ctx = { steps, trackTests: {}, defaultTrack: "typescript" };
  assert.equal(savedTests({ ...ctx, id: "01", track: "typescript" }), "failing");
  assert.equal(savedTests({ ...ctx, id: "02", track: "typescript" }), "passing");
  assert.equal(savedTests({ ...ctx, id: "01", track: "dotnet" }), undefined);
  assert.equal(savedTests({ ...ctx, id: "02", track: "dotnet" }), undefined);
  // No default track known: only a track's own results count.
  assert.equal(savedTests({ ...ctx, defaultTrack: null, id: "01", track: "typescript" }), undefined);
  assert.equal(JSON.stringify(steps), SAVED);
});

test("a track's own result comes first, and saving one leaves the existing entries as they are", () => {
  const steps = JSON.parse(SAVED);
  const saved = recordTests({ id: "01", tests: "passing", steps, trackTests: {}, track: "dotnet" });
  assert.equal(saved.steps, steps, "icode:step-state is not rewritten");
  assert.equal(JSON.stringify(saved.steps), SAVED);
  assert.deepEqual(saved.trackTests, { "01": "passing" });
  assert.equal(savedTests({ id: "01", steps, trackTests: saved.trackTests, track: "dotnet", defaultTrack: "typescript" }), "passing");
  // The default track's own result shadows the earlier one without removing it.
  const own = recordTests({ id: "01", tests: "passing", steps, trackTests: {}, track: "typescript" });
  assert.equal(savedTests({ id: "01", steps, trackTests: own.trackTests, track: "typescript", defaultTrack: "typescript" }), "passing");
  assert.equal(steps["01"].tests, "failing");
  // The same result again changes nothing.
  assert.equal(recordTests({ id: "01", tests: "passing", steps, trackTests: saved.trackTests, track: "dotnet" }).trackTests, saved.trackTests);
  assert.equal(trackTestsKey("dotnet"), "icode:step-tests:dotnet");
});

test("without tracks a result is saved in the step's entry, keeping its other fields", () => {
  const steps = JSON.parse(SAVED);
  const saved = recordTests({ id: "02", tests: "failing", steps, trackTests: {} });
  assert.deepEqual(saved.steps["02"], { visited: true, questions: 3, tests: "failing" });
  assert.deepEqual(saved.steps["01"], steps["01"]);
  assert.equal(recordTests({ id: "01", tests: "failing", steps, trackTests: {} }).steps, steps);
});

test("only a finished run is saved", () => {
  for (const status of ["passed", "failed"]) assert.equal(savesResult(status), true, status);
  for (const status of ["unavailable", "no-tests", "cancelled", "timeout", "error", undefined]) assert.equal(savesResult(status), false, String(status));
});
