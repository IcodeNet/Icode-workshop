import test from "node:test";
import assert from "node:assert/strict";
import { fullOutline, moduleLabels, stepNumbers, titleLabel } from "./src/ux/step-numbers.js";

const numbers = (course) => Object.fromEntries(stepNumbers(course, course.modules.flatMap((m) => m.steps || m.exercises.flatMap((e) => e.steps))));

test("a course numbered from 0, with A1-style advanced modules and gaps in folder ids", () => {
  const course = {
    modules: [
      { id: "welcome", title: "Module 0 · Welcome", exercises: [{ id: "a", steps: ["01"] }, { id: "b", steps: ["02"] }] },
      { id: "search", title: "Module 1 · Search foundations", steps: ["05", "06", "07"] },
      { id: "a1", title: "Advanced A1 · Agent engineering and MCP (local)", steps: ["71", "72", "73"] },
      { id: "a2", title: "Advanced A2 · Production AI (local)", steps: ["81"] },
    ],
  };
  assert.deepEqual(numbers(course), { "01": "0.1", "02": "0.2", "05": "1.1", "06": "1.2", "07": "1.3", "71": "A1.1", "72": "A1.2", "73": "A1.3", "81": "A2.1" });
});

test("a module's number field comes before its title", () => {
  const course = {
    modules: [
      { id: "intro", title: "Getting started", number: 0, steps: ["10"] },
      { id: "core", title: "Module 7 · Core", number: "1", steps: ["20", "30"] },
      { id: "extra", title: "Extras", number: "b2", steps: ["40"] },
    ],
  };
  assert.deepEqual(numbers(course), { "10": "0.1", "20": "1.1", "30": "1.2", "40": "B2.1" });
});

test("a course with no module numbers counts its modules from 1", () => {
  const course = { modules: [{ id: "a", title: "Basics", steps: ["03", "09"] }, { id: "b", title: "Going further", steps: ["40"] }] };
  assert.deepEqual(numbers(course), { "03": "1.1", "09": "1.2", "40": "2.1" });
});

test("in a numbered course, a module without a number takes the next free one", () => {
  assert.deepEqual(moduleLabels([{ title: "01 · A" }, { title: "02 · B" }, { title: "Crafted" }, { title: "Samples" }]), ["1", "2", "3", "4"]);
  assert.deepEqual(moduleLabels([{ title: "Module 1 · A" }, { title: "Module 1 · B" }]), ["1", "2"]);
});

test("title labels: one optional word, then digits with an optional letter prefix", () => {
  assert.equal(titleLabel("Module 0 · Welcome"), "0");
  assert.equal(titleLabel("Advanced A3 · Drills"), "A3");
  assert.equal(titleLabel("01 · Trusted retrieval"), "1");
  assert.equal(titleLabel("Learner layout"), undefined);
  assert.equal(titleLabel("Code samples (every highlighted language)"), undefined);
  assert.equal(titleLabel("<script>x</script>Crafted module"), undefined);
});

test("a course with one module, or none, numbers its steps 1, 2, 3", () => {
  assert.deepEqual(Object.fromEntries(stepNumbers({ modules: [{ id: "labs", title: "Labs", steps: ["01", "05", "09"] }] }, ["01", "05", "09"])), { "01": "1", "05": "2", "09": "3" });
  assert.deepEqual(Object.fromEntries(stepNumbers(null, ["03", "10"])), { "03": "1", "10": "2" });
});

test("with tracks, numbers come from the full outline: a step has one number in every track", () => {
  const course = {
    modules: [
      { id: "basics", title: "Basics", steps: ["01", "02"], allSteps: ["01", "02"] },
      { id: "more", title: "More", steps: ["04"], allSteps: ["03", "04"] },
    ],
  };
  const labels = Object.fromEntries(stepNumbers(fullOutline(course), ["01", "02", "04"]));
  assert.deepEqual(labels, { "01": "1.1", "02": "1.2", "03": "2.1", "04": "2.2" });
  assert.equal(fullOutline(undefined), undefined);
  const grouped = fullOutline({ modules: [{ id: "m", title: "M", exercises: [{ id: "e", title: "E", steps: ["02"], allSteps: ["01", "02"] }] }] });
  assert.deepEqual(grouped.modules[0].exercises[0].steps, ["01", "02"]);
});

