// GitHub Codespaces: the sandbox is a private forwarded port, and the browser signs in to each forwarded port host
// separately. Until it has signed in to the sandbox port, a frame there is redirected to GitHub's sign-in page, which
// refuses to be framed (and isn't in the UI's frame-src), so Chrome shows "This content is blocked". The UI checks
// the port with a hidden frame of the sandbox's sign-in page before showing app frames, and offers to open that page
// in a tab: a top-level visit goes through the sign-in and sets the port's cookie. Locally none of this runs.

export const SIGNED_IN_PATH = "/__icode/signed-in";

/** Whether this sandbox origin is a forwarded https port that needs a browser sign-in. Locally it is http://127.0.0.1. */
export function needsPortSignIn(sandboxOrigin) {
  return typeof sandboxOrigin === "string" && sandboxOrigin.startsWith("https://");
}

/** The page that signs the browser in to the sandbox port when opened in a tab. */
export function signInUrl(sandboxOrigin) {
  return sandboxOrigin.replace(/\/$/, "") + SIGNED_IN_PATH;
}

/** Whether a message event is the sandbox sign-in page reporting from `frame`. */
export function isReadyMessage(event, frame, sandboxOrigin) {
  return Boolean(frame) && event.source === frame.contentWindow && event.origin === sandboxOrigin && event.data?.type === "icode:sandbox-ready";
}

const signedIn = new Set(); // sandbox origins seen to answer in this page

/**
 * Resolves true once the sandbox's sign-in page, in a hidden frame, reports that it loaded; false after `timeoutMs`.
 * A success is remembered for the page's lifetime; a failure is checked again on the next call.
 */
export function probeSandbox(sandboxOrigin, { timeoutMs = 6000, doc = globalThis.document, win = globalThis.window } = {}) {
  if (signedIn.has(sandboxOrigin)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const frame = doc.createElement("iframe");
    frame.hidden = true;
    frame.title = "Preview port check";
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.setAttribute("referrerpolicy", "no-referrer");
    const finish = (ok) => {
      clearTimeout(timer);
      win.removeEventListener("message", onMessage);
      frame.remove();
      if (ok) signedIn.add(sandboxOrigin);
      resolve(ok);
    };
    const onMessage = (event) => {
      if (isReadyMessage(event, frame, sandboxOrigin)) finish(true);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    win.addEventListener("message", onMessage);
    frame.src = signInUrl(sandboxOrigin);
    doc.body.append(frame);
  });
}
