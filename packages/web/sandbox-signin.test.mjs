// The UI's Codespaces sign-in check for the private sandbox port (src/sandbox-signin.js).
import test from "node:test";
import assert from "node:assert/strict";
import { isReadyMessage, isSignedIn, needsPortSignIn, probeSandbox, signInUrl } from "./src/sandbox-signin.js";

const origin = "https://fluffy-space-4318.app.github.dev";

test("only a forwarded https sandbox needs a sign-in; the local loopback sandbox never does", () => {
  assert.equal(needsPortSignIn(origin), true);
  for (const local of ["http://127.0.0.1:4318", "http://localhost:4318", "", undefined, null]) assert.equal(needsPortSignIn(local), false, String(local));
  assert.equal(signInUrl(origin), origin + "/__icode/signed-in");
  assert.equal(signInUrl(origin + "/"), origin + "/__icode/signed-in");
});

// A minimal document and window: enough for the probe's hidden frame and its message listener.
function fakeDom() {
  const listeners = new Set();
  const frames = [];
  const win = {
    addEventListener: (type, fn) => type === "message" && listeners.add(fn),
    removeEventListener: (type, fn) => type === "message" && listeners.delete(fn),
    post: (event) => [...listeners].forEach((fn) => fn(event)),
    listeners,
  };
  const doc = {
    createElement: () => {
      const frame = { attrs: {}, contentWindow: { id: frames.length }, setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.removed = true; } };
      frames.push(frame);
      return frame;
    },
    body: { append: (frame) => (frame.appended = true) },
  };
  return { win, doc, frames };
}

test("the probe resolves true only on the sign-in page's message from its own frame and origin, then remembers it", async () => {
  const { win, doc, frames } = fakeDom();
  const result = probeSandbox(origin, { win, doc, timeoutMs: 1000 });
  const frame = frames[0];
  assert.equal(frame.src, origin + "/__icode/signed-in");
  assert.equal(frame.hidden, true);
  assert.equal(frame.attrs.sandbox, "allow-scripts allow-same-origin");
  // Wrong source, wrong origin, wrong type: ignored.
  win.post({ source: {}, origin, data: { type: "icode:sandbox-ready" } });
  win.post({ source: frame.contentWindow, origin: "https://other-4318.app.github.dev", data: { type: "icode:sandbox-ready" } });
  win.post({ source: frame.contentWindow, origin, data: { type: "icode:location" } });
  assert.equal(frame.removed, undefined);
  win.post({ source: frame.contentWindow, origin, data: { type: "icode:sandbox-ready" } });
  assert.equal(await result, true);
  assert.equal(frame.removed, true);
  assert.equal(win.listeners.size, 0);
  // Remembered: no second frame.
  assert.equal(await probeSandbox(origin, { win, doc }), true);
  assert.equal(frames.length, 1);
});

test("the probe resolves false when the frame never reports (blocked by the sign-in redirect), and checks again next time", async () => {
  const blocked = "https://blocked-space-4318.app.github.dev";
  const { win, doc, frames } = fakeDom();
  assert.equal(await probeSandbox(blocked, { win, doc, timeoutMs: 20 }), false);
  assert.equal(frames[0].removed, true);
  assert.equal(win.listeners.size, 0);
  const again = probeSandbox(blocked, { win, doc, timeoutMs: 1000 });
  assert.equal(frames.length, 2, "a failure isn't remembered");
  win.post({ source: frames[1].contentWindow, origin: blocked, data: { type: "icode:sandbox-ready" } });
  assert.equal(await again, true);
});

test("isReadyMessage needs a frame", () => {
  assert.equal(isReadyMessage({ source: null, origin, data: { type: "icode:sandbox-ready" } }, null, origin), false);
});

test("a fresh check keeps a remembered success while it runs and forgets it only when it fails", async () => {
  const expired = "https://expired-space-4318.app.github.dev";
  const { win, doc, frames } = fakeDom();
  const first = probeSandbox(expired, { win, doc, timeoutMs: 1000 });
  win.post({ source: frames[0].contentWindow, origin: expired, data: { type: "icode:sandbox-ready" } });
  assert.equal(await first, true);
  assert.equal(isSignedIn(expired), true);
  // A healthy fresh check: remembered throughout.
  const healthy = probeSandbox(expired, { win, doc, timeoutMs: 1000, fresh: true });
  assert.equal(frames.length, 2, "checked again, not answered from the cache");
  assert.equal(isSignedIn(expired), true);
  assert.equal(await probeSandbox(expired, { win, doc }), true, "other callers aren't held back");
  win.post({ source: frames[1].contentWindow, origin: expired, data: { type: "icode:sandbox-ready" } });
  assert.equal(await healthy, true);
  assert.equal(isSignedIn(expired), true);
  // The sign-in ran out: forgotten once the fresh check fails, so the next check (Retry) loads the page again.
  const failing = probeSandbox(expired, { win, doc, timeoutMs: 20, fresh: true });
  assert.equal(isSignedIn(expired), true);
  assert.equal(await failing, false);
  assert.equal(isSignedIn(expired), false);
  assert.equal(await probeSandbox(expired, { win, doc, timeoutMs: 20 }), false);
  assert.equal(frames.length, 4);
});

test("callers that ask while a check runs share one hidden frame", async () => {
  const shared = "https://shared-space-4318.app.github.dev";
  const { win, doc, frames } = fakeDom();
  const a = probeSandbox(shared, { win, doc, timeoutMs: 1000 });
  const b = probeSandbox(shared, { win, doc, timeoutMs: 1000 });
  assert.equal(frames.length, 1);
  win.post({ source: frames[0].contentWindow, origin: shared, data: { type: "icode:sandbox-ready" } });
  assert.deepEqual(await Promise.all([a, b]), [true, true]);
});
