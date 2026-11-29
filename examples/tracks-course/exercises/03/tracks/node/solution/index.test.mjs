import test from "node:test";
import assert from "node:assert/strict";
import { approvedStream } from "./index.mjs";

test("yields approved documents lazily", () => {
  const stream = approvedStream([{ id: 1, status: "draft" }, { id: 2, status: "approved" }]);
  assert.deepEqual(stream.next().value, { id: 2, status: "approved" });
});
