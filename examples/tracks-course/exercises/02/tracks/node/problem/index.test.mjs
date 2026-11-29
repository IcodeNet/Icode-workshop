import test from "node:test";
import assert from "node:assert/strict";
import { newestFirst } from "./index.mjs";

test("orders by date, newest first, without changing the input", () => {
  const input = [{ id: 1, updated: "2026-01-01" }, { id: 2, updated: "2026-03-01" }];
  assert.deepEqual(newestFirst(input).map((document) => document.id), [2, 1]);
  assert.deepEqual(input.map((document) => document.id), [1, 2]);
});
