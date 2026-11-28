import test from "node:test";
import assert from "node:assert/strict";
import { moduleNumbers, stepNumbers } from "./src/ux/step-numbers.js";

test("steps are numbered within their module, whatever the gaps in folder ids", () => {
  const course = {
    modules: [
      { id: "welcome", title: "Module 0 · Welcome", exercises: [{ id: "a", steps: ["01"] }, { id: "b", steps: ["02"] }] },
      { id: "search", title: "Module 1 · Search foundations", steps: ["05", "06", "07"] },
      { id: "eval", title: "Module 2 · Evaluation", steps: ["21", "71"] },
    ],
  };
  const labels = stepNumbers(course, ["01", "02", "05", "06", "07", "21", "71"]);
  assert.deepEqual(Object.fromEntries(labels), { "01": "0.1", "02": "0.2", "05": "1.1", "06": "1.2", "07": "1.3", "21": "2.1", "71": "2.2" });
});

test("modules without a distinct leading number are counted from 1", () => {
  assert.deepEqual(moduleNumbers([{ title: "Basics" }, { title: "02 · More" }]), [1, 2]);
  assert.deepEqual(moduleNumbers([{ title: "1 · A" }, { title: "Module 1 · B" }]), [1, 2]);
  assert.deepEqual(moduleNumbers([{ title: "01 · A" }, { title: "03 · B" }]), [1, 3]);
});

test("a course with one module, or none, numbers its steps 1, 2, 3", () => {
  assert.deepEqual(Object.fromEntries(stepNumbers({ modules: [{ id: "labs", title: "Labs", steps: ["01", "05", "09"] }] }, ["01", "05", "09"])), { "01": "1", "05": "2", "09": "3" });
  assert.deepEqual(Object.fromEntries(stepNumbers(null, ["03", "10"])), { "03": "1", "10": "2" });
});
