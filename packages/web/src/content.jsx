// UI: lesson HTML (sanitised on the server), copy buttons, table of
// contents, sandboxed Mermaid, the in-workshop browser, in-browser tests,
// course pages, notifications and cloud-editor links.
import { stepNumber } from "./ux/step-numbers.js";
import { trackPath, withTrack } from "./track-client.js";
import { isSignedIn, needsPortSignIn, onSignedIn, probeSandbox, signInUrl } from "./sandbox-signin.js";
import React, { useEffect, useId, useLayoutEffect, useRef, useState, useCallback } from "react";
import { mountQuestions } from "./questions.jsx";
import { ModuleToggles, StepList } from "./steps.jsx";
import { Badge, Button, Card, ExternalLink, Icon, PageHeader, Tip } from "./controls.jsx";

const json = async (path, options) => {
  const response = await fetch("/api" + path, { ...options, headers: { "content-type": "application/json", ...options?.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Request failed");
  return data;
};

/**
 * Once per engine start, clear the sandbox origin (service workers, caches,
 * storage) by loading its reset page, before any app frame is shown.
 */
function resetSandbox(config) {
  const key = "icode-sandbox-generation";
  if (!config.sandboxOrigin || !config.sandboxGeneration || localStorage.getItem(key) === config.sandboxGeneration) return Promise.resolve(config);
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.title = "Sandbox reset";
    frame.setAttribute("sandbox", "");
    const done = () => {
      clearTimeout(timer);
      localStorage.setItem(key, config.sandboxGeneration);
      frame.remove();
      resolve(config);
    };
    const timer = setTimeout(done, 3000);
    frame.addEventListener("load", done, { once: true });
    frame.src = config.sandboxOrigin + "/__icode/reset?generation=" + encodeURIComponent(config.sandboxGeneration);
    document.body.append(frame);
  });
}
let configPromise;
export function useContentConfig() {
  const [config, setConfig] = useState(null);
  useEffect(() => {
    configPromise ??= json("/content/config").then(resetSandbox).catch(() => ({ sandboxOrigin: "" }));
    configPromise.then(setConfig);
  }, []);
  return config;
}

function currentTheme(node) {
  return node?.closest?.(".app")?.classList.contains("dark") ? "dark" : "light";
}

// ---------- Mermaid in an opaque sandboxed frame ----------
const frames = new Map(); // contentWindow -> {iframe, figure, source}
let listening = false;
function listen(sandboxOrigin) {
  if (listening) return;
  listening = true;
  window.addEventListener("message", (event) => {
    const record = frames.get(event.source);
    // Opaque-origin frames report "null"; the window identity is the check.
    if (!record || event.origin !== "null") return;
    const data = event.data;
    if (!data || data.type !== "icode:mermaid") return;
    if (data.ready) return render(record);
    const height = Number(data.height);
    if (Number.isFinite(height)) record.iframe.style.height = Math.min(Math.max(height, 20), 4000) + "px";
    record.figure.classList.toggle("mermaid-rendered", data.ok === true);
    record.figure.classList.toggle("mermaid-failed", data.ok === false);
  });
}
function render(record) {
  record.iframe.contentWindow?.postMessage({ type: "icode:mermaid-render", source: record.source, theme: currentTheme(record.figure) }, "*");
}
function mountMermaid(container, sandboxOrigin) {
  if (!sandboxOrigin) return () => {};
  listen(sandboxOrigin);
  const mounted = [];
  for (const figure of container.querySelectorAll("figure.mermaid-diagram[data-source]")) {
    if (figure.querySelector("iframe")) continue;
    const iframe = document.createElement("iframe");
    iframe.title = "Diagram";
    iframe.className = "mermaid-frame";
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.setAttribute("loading", "lazy");
    iframe.src = sandboxOrigin + "/__icode/mermaid.html";
    figure.prepend(iframe);
    const record = { iframe, figure, source: figure.dataset.source };
    const register = () => iframe.contentWindow && frames.set(iframe.contentWindow, record);
    register();
    iframe.addEventListener("load", register);
    mounted.push(record);
  }
  const app = container.closest(".app");
  const observer = app ? new MutationObserver(() => mounted.forEach(render)) : null;
  observer?.observe(app, { attributes: true, attributeFilter: ["class"] });
  return () => {
    observer?.disconnect();
    for (const r of mounted) {
      frames.delete(r.iframe.contentWindow);
      r.iframe.remove();
    }
  };
}

/**
 * Mark horizontally scrolling elements: `data-more-end` on the owner while
 * content is hidden past the right edge (the fade hint), and a tab stop on
 * the scroller while it overflows so the keyboard can scroll it. One
 * observer per lesson; it reads every size before it writes any attribute.
 */
function trackOverflow(pairs) {
  if (!pairs.length) return () => {};
  const owners = new Map(pairs);
  const measure = (scroller) => {
    const overflows = scroller.scrollWidth > scroller.clientWidth + 1;
    return [scroller, overflows, overflows && scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1];
  };
  const apply = ([scroller, overflows, more]) => {
    const owner = owners.get(scroller);
    if (owner.hasAttribute("data-overflows") !== overflows) owner.toggleAttribute("data-overflows", overflows);
    if (owner.hasAttribute("data-more-end") !== more) owner.toggleAttribute("data-more-end", more);
    if (overflows && scroller.getAttribute("tabindex") !== "0") scroller.setAttribute("tabindex", "0");
    if (!overflows && scroller.hasAttribute("tabindex")) scroller.removeAttribute("tabindex");
  };
  const update = (scrollers) => scrollers.map(measure).forEach(apply);
  const onScroll = (event) => update([event.currentTarget]);
  for (const [scroller] of pairs) scroller.addEventListener("scroll", onScroll, { passive: true });
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver((entries) => update(entries.map((e) => e.target)));
  if (observer) for (const [scroller] of pairs) observer.observe(scroller);
  else update([...owners.keys()]);
  return () => {
    for (const [scroller] of pairs) scroller.removeEventListener("scroll", onScroll);
    observer?.disconnect();
  };
}

/**
 * Code blocks: Copy and a soft-wrap toggle per block, a visible scrollbar
 * and a fade at the right edge while code runs past it. Blocks start with
 * the learner's editor soft-wrap preference until toggled.
 */
function enhanceCodeBlocks(container, softWrap) {
  const pairs = [];
  for (const block of container.querySelectorAll(".code-block")) {
    const pre = block.querySelector("pre");
    if (!pre) continue;
    if (!block.hasAttribute("data-wrap-chosen")) block.classList.toggle("code-wrapped", Boolean(softWrap));
    let tools = block.querySelector(".code-tools");
    if (!tools) {
      tools = document.createElement("div");
      tools.className = "code-tools";
      const wrap = document.createElement("button");
      wrap.type = "button";
      wrap.className = "copy-code wrap-code";
      wrap.textContent = "Wrap";
      wrap.setAttribute("aria-label", "Wrap long lines");
      wrap.title = "Wrap long lines in this block";
      wrap.addEventListener("click", (event) => {
        event.stopPropagation();
        block.setAttribute("data-wrap-chosen", "");
        block.classList.toggle("code-wrapped");
        wrap.setAttribute("aria-pressed", String(block.classList.contains("code-wrapped")));
      });
      const button = document.createElement("button");
      button.type = "button";
      button.className = "copy-code";
      button.textContent = "Copy";
      button.setAttribute("aria-label", "Copy code");
      button.addEventListener("click", async (event) => {
        event.stopPropagation();
        const text = pre.innerText ?? "";
        try {
          await navigator.clipboard.writeText(text);
          button.textContent = "Copied";
        } catch {
          button.textContent = "Copy failed";
        }
        setTimeout(() => (button.textContent = "Copy"), 1500);
      });
      tools.append(wrap, button);
      // The toolbar takes its own row above the code, so it never covers a line of code at any width. A
      // block with a title gets one header row: the title, then the toolbar.
      const title = block.querySelector(":scope > .code-title");
      if (title) {
        const head = document.createElement("div");
        head.className = "code-head";
        title.replaceWith(head);
        head.append(title, tools);
      } else block.prepend(tools);
    }
    tools.querySelector(".wrap-code").setAttribute("aria-pressed", String(block.classList.contains("code-wrapped")));
    pairs.push([pre, block]);
  }
  return trackOverflow(pairs);
}

/** Wide tables scroll inside their own container; the header row stays in view. */
function wrapTables(container) {
  const pairs = [];
  for (const table of container.querySelectorAll("table")) {
    let box = table.parentElement;
    if (!box.classList.contains("table-scroll")) {
      box = document.createElement("div");
      box.className = "table-scroll";
      box.setAttribute("role", "region");
      const caption = table.querySelector("caption")?.textContent?.trim();
      box.setAttribute("aria-label", caption || "Table");
      table.replaceWith(box);
      box.append(table);
    }
    pairs.push([box, box]);
  }
  return trackOverflow(pairs);
}

/** The element that scrolls `node`: its pane, or the page in the one-column layout. */
function scrollerOf(node) {
  for (let el = node?.parentElement; el; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && el.hasAttribute("data-scroll-pane")) return el;
  }
  return null;
}
/**
 * Scroll a lesson heading to the top of its pane, below the sticky table of
 * contents, and move focus to it. Only the pane that holds the heading moves.
 */
export function goToHeading(target) {
  if (!target) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches || target.closest(".app")?.classList.contains("motion-reduce");
  const behavior = reduce ? "auto" : "smooth";
  const scroller = scrollerOf(target);
  const bar = (scroller || document).querySelector(".lesson-toc");
  const offset = (bar && getComputedStyle(bar).position === "sticky" ? bar.getBoundingClientRect().height : 0) + 12;
  if (scroller) scroller.scrollTo({ top: scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - offset, behavior });
  else window.scrollTo({ top: window.scrollY + target.getBoundingClientRect().top - offset, behavior });
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
}

/**
 * "On this page": a compact bar that stays at the top of the lesson pane and
 * marks the section being read (aria-current). On a narrow pane it collapses
 * to one button that names the current section and opens the list.
 */
function LessonToc({ toc, label, content, html }) {
  const listId = useId();
  const nav = useRef(null);
  const [current, setCurrent] = useState(toc[0]?.id);
  const [open, setOpen] = useState(false);
  const pinned = useRef(null);
  useEffect(() => {
    const node = content.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const headings = toc.map((item) => document.getElementById(item.id)).filter((h) => h && node.contains(h));
    if (!headings.length) return;
    const root = scrollerOf(node);
    // A section is being read once its heading is in the top third of the pane.
    const update = () => {
      const box = root ? root.getBoundingClientRect() : { top: 0, height: window.innerHeight };
      const atEnd = root ? root.scrollTop + root.clientHeight >= root.scrollHeight - 2 : window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const line = box.top + box.height / 3;
      let active = headings[0];
      for (const heading of headings) if (heading.getBoundingClientRect().top <= line) active = heading;
      // The last sections may be too short to reach the top of the pane.
      const below = headings.filter((h) => h.getBoundingClientRect().top > line && h.getBoundingClientRect().bottom <= box.top + box.height);
      if (atEnd && below.length && (root ? root.scrollTop : window.scrollY) > 0) active = below.at(-1);
      // A section chosen from the list stays marked while its heading is in view.
      const chosen = pinned.current && headings.find((h) => h.id === pinned.current);
      if (chosen) {
        const r = chosen.getBoundingClientRect();
        if (r.top >= box.top - 1 && r.bottom <= box.top + box.height + 1) active = chosen;
      }
      setCurrent(active.id);
    };
    // Scrolling by hand takes over from the chosen section.
    const release = () => (pinned.current = null);
    const target = root || window;
    for (const type of ["wheel", "touchmove", "keydown"]) target.addEventListener(type, release, { passive: true });
    const observer = new IntersectionObserver(update, { root, rootMargin: "0px 0px -66% 0px", threshold: [0, 1] });
    for (const heading of headings) observer.observe(heading);
    // The end of the lesson, for the short sections above it.
    const end = new IntersectionObserver(update, { root, threshold: [0, 1] });
    if (node.lastElementChild) end.observe(node.lastElementChild);
    update();
    return () => {
      observer.disconnect();
      end.disconnect();
      for (const type of ["wheel", "touchmove", "keydown"]) target.removeEventListener(type, release);
    };
  }, [html, toc]);
  useEffect(() => {
    // Keep the current section's link in view inside the bar.
    const link = nav.current?.querySelector('[aria-current="location"]');
    const list = link?.closest("ul");
    if (link && list && list.scrollWidth > list.clientWidth) list.scrollTo({ left: link.offsetLeft - list.clientWidth / 2 + link.offsetWidth / 2 });
  }, [current]);
  const currentText = toc.find((item) => item.id === current)?.text || "";
  return (
    <nav
      ref={nav}
      className={"lesson-toc" + (open ? " open" : "")}
      aria-label={label ? "On this page: " + label : "On this page"}
      onClick={(event) => {
        const link = event.target.closest("a");
        if (!link) return;
        pinned.current = link.getAttribute("href").slice(1);
        setCurrent(pinned.current);
        setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
          nav.current?.querySelector(".toc-toggle")?.focus();
        }
      }}
    >
      <button type="button" className="toc-toggle" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((value) => !value)}>
        <Icon name="sections" />
        <span className="toc-title">On this page</span>
        <span className="toc-current">{currentText}</span>
        <Icon name="expand" />
      </button>
      <ul id={listId}>
        {toc.map((item) => (
          <li key={item.id} className={"toc-" + item.depth}>
            <a href={"#" + item.id} aria-current={item.id === current ? "location" : undefined}>
              {item.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Sanitised lesson HTML from the API, with TOC, copy buttons and diagrams. */
export function LessonHtml({ html, toc = [], sandboxOrigin, label, showToc = true, stepId = null, softWrap = false }) {
  const ref = useRef(null);
  // Diagrams and course images load from the sandbox: in a codespace, wait for its private port to answer.
  const fromSandbox = needsPortSignIn(sandboxOrigin) && (String(html ?? "").includes(sandboxOrigin + "/asset/") || String(html ?? "").includes("mermaid-diagram"));
  const { port, retry, recheck } = usePortSignIn(sandboxOrigin, fromSandbox);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const unwrapTables = wrapTables(node);
    const unmountCode = enhanceCodeBlocks(node, softWrap);
    return () => {
      unmountCode();
      unwrapTables();
    };
  }, [html, softWrap]);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    // Check questions are interactive only inside a step's lessons.
    return mountQuestions(node, stepId);
  }, [html, stepId]);
  useEffect(() => {
    const node = ref.current;
    if (!node || port !== "ok") return;
    return mountMermaid(node, sandboxOrigin);
  }, [html, sandboxOrigin, port]);
  useEffect(() => {
    const node = ref.current;
    if (!node || !fromSandbox) return;
    const sandboxImage = (img) => img?.tagName === "IMG" && img.src.startsWith(sandboxOrigin + "/");
    // A course image sent to GitHub's sign-in page fails to load: check the port again.
    const onError = (event) => sandboxImage(event.target) && recheck();
    node.addEventListener("error", onError, true);
    // Signed in: load the images that failed before again.
    if (port === "ok") for (const img of node.querySelectorAll("img")) if (sandboxImage(img) && img.complete && !img.naturalWidth) img.src = img.src;
    return () => node.removeEventListener("error", onError, true);
  }, [html, sandboxOrigin, port, fromSandbox, recheck]);
  return (
    <>
      {showToc && toc.length > 1 && <LessonToc toc={toc} label={label} content={ref} html={html} />}
      {port === "blocked" && <PortSignIn port={port} sandboxOrigin={sandboxOrigin} retry={retry} subject="This lesson's diagrams and images can't load yet." />}
      {/* Server-rendered with an allowlist sanitiser and URL policy (markdown.mjs). */}
      <div ref={ref} className="lesson-html" dangerouslySetInnerHTML={{ __html: html }} />
    </>
  );
}

/** Handles engine links inside rendered content. Returns true if handled. */
export function handleContentLink(event, handlers) {
  const anchor = event.target.closest?.("a");
  const href = anchor?.getAttribute("href");
  if (!href) return false;
  if (href.startsWith("#h-")) {
    event.preventDefault();
    goToHeading(document.getElementById(href.slice(1)));
    return true;
  }
  if (href.startsWith("#app=")) {
    event.preventDefault();
    handlers.app?.(decodeURIComponent(href.slice(5)));
    return true;
  }
  if (href.startsWith("#course=")) {
    event.preventDefault();
    handlers.course?.(decodeURIComponent(href.slice(8)));
    return true;
  }
  if (href.startsWith("#ui=")) {
    event.preventDefault();
    // A click with no pointer (detail 0) comes from the keyboard.
    handlers.ui?.(decodeURIComponent(href.slice(4)), anchor, { fromKeyboard: event.detail === 0 });
    return true;
  }
  if (href.startsWith("#step=")) {
    event.preventDefault();
    handlers.step?.(decodeURIComponent(href.slice(6)));
    return true;
  }
  return false;
}

// ---------- in-workshop browser ----------
export function validPath(value) {
  return typeof value === "string" && /^\/(?!\/)[^\s\\]*$/.test(value) && !/^\/*[a-z][a-z0-9+.-]*:/i.test(value.slice(1)) && value.length <= 500;
}
export function AppBrowser({ base, initialRoute = "/", kind = "sandbox", sandboxOrigin, title = "App preview", reloadKey = 0, navigate }) {
  const iframe = useRef(null);
  const [address, setAddress] = useState(initialRoute);
  const [src, setSrc] = useState(() => join(base, initialRoute));
  const [history, setHistory] = useState({ stack: [initialRoute], index: 0 });
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  const baseUrl = new URL(base);
  const prefix = baseUrl.pathname.replace(/\/$/, "");
  const { port, retry, recheck } = usePortSignIn(sandboxOrigin, kind === "sandbox");
  // An app page reports its address (nav.js) as its script runs, on in-app route changes, and once more, flagged
  // `loaded`, on its own load event. A page that loads and stays silent may have been sent to GitHub's sign-in page:
  // check the port again (a JSON route is silent too, so only a failed check shows the prompt). Only a loaded report
  // from a document other than the last one counts for a load (`fresh`): a page left before its load event (a click
  // while an image loads) never counts for the page that replaces it. `doc` keeps only the current document's token.
  const doc = useRef("");
  const fresh = useRef(0);
  const pending = useRef(false);
  const loaded = useRef(null);
  useLayoutEffect(() => {
    // A new frame element.
    doc.current = "";
    fresh.current = 0;
    pending.current = false;
    clearTimeout(loaded.current);
  }, [nonce, src, port]);
  useEffect(() => () => clearTimeout(loaded.current), []);
  function onFrameLoad() {
    if (kind !== "sandbox" || !needsPortSignIn(sandboxOrigin)) return;
    clearTimeout(loaded.current);
    // The previous load was still waiting: a document that reported meanwhile was its own, late.
    if (pending.current && fresh.current) fresh.current--;
    pending.current = false;
    if (fresh.current) return void (fresh.current = 0);
    pending.current = true;
    loaded.current = setTimeout(() => {
      pending.current = false;
      if (fresh.current) fresh.current = 0;
      else recheck();
    }, 3000);
  }
  useEffect(() => {
    setSrc(join(base, initialRoute));
    setAddress(initialRoute);
    setHistory({ stack: [initialRoute], index: 0 });
  }, [base, initialRoute]);
  useEffect(() => {
    if (navigate?.path && validPath(navigate.path)) go(navigate.path);
  }, [navigate?.key]);
  useEffect(() => setNonce((n) => n + 1), [reloadKey]);
  useEffect(() => {
    if (kind !== "sandbox") return;
    const onMessage = (event) => {
      if (event.source !== iframe.current?.contentWindow || event.origin !== sandboxOrigin) return;
      const data = event.data;
      if (data?.type !== "icode:location" || typeof data.href !== "string" || data.href.length > 2000) return;
      const path = data.href.startsWith(prefix) ? data.href.slice(prefix.length) || "/" : data.href;
      if (data.loaded === true && typeof data.doc === "string" && data.doc && data.doc.length <= 64 && data.doc !== doc.current) {
        doc.current = data.doc;
        fresh.current++;
      }
      setAddress(path);
      setError("");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [kind, sandboxOrigin, prefix]);
  function go(path) {
    if (!validPath(path)) {
      setError("Enter a path that starts with / (the app's address is fixed).");
      return;
    }
    setError("");
    setAddress(path);
    setSrc(join(base, path));
    setNonce((n) => n + 1);
    setHistory((h) => ({ stack: [...h.stack.slice(0, h.index + 1), path].slice(-50), index: Math.min(h.index + 1, 49) }));
  }
  function step(direction) {
    if (kind === "sandbox") {
      iframe.current?.contentWindow?.postMessage({ type: "icode:history", action: direction }, sandboxOrigin);
      return;
    }
    setHistory((h) => {
      const index = Math.max(0, Math.min(h.stack.length - 1, h.index + (direction === "back" ? -1 : 1)));
      const path = h.stack[index];
      setAddress(path);
      setSrc(join(base, path));
      setNonce((n) => n + 1);
      return { ...h, index };
    });
  }
  const external = join(base, address);
  return (
    <div className="app-browser">
      <form
        className="browser-bar"
        onSubmit={(event) => {
          event.preventDefault();
          go(address.trim() || "/");
        }}
      >
        <button type="button" aria-label="Back" onClick={() => step("back")}>←</button>
        <button type="button" aria-label="Forward" onClick={() => step("forward")}>→</button>
        <button type="button" aria-label="Reload app" onClick={() => setNonce((n) => n + 1)}>⟳</button>
        <span className="browser-origin">{baseUrl.host}</span>
        <input aria-label="App address" value={address} spellCheck={false} onChange={(e) => setAddress(e.target.value)} />
        <button type="submit">Go</button>
        <ExternalLink href={external} hint={false}>Open in new tab</ExternalLink>
      </form>
      {error && <p role="alert">{error}</p>}
      {port === "ok" ? (
        <iframe
          key={nonce + "|" + src}
          ref={iframe}
          title={title}
          src={src}
          sandbox="allow-scripts allow-forms allow-same-origin allow-modals"
          referrerPolicy="no-referrer"
          onLoad={onFrameLoad}
        />
      ) : (
        <PortSignIn port={port} sandboxOrigin={sandboxOrigin} retry={retry} subject="The preview can't load yet." />
      )}
    </div>
  );
}

/**
 * GitHub Codespaces only: whether the private sandbox port answers this browser (see sandbox-signin.js), as
 * "checking", "ok" or "blocked". Starts "ok" when a success is remembered. `retry` checks again (also on focus, back
 * from the sign-in tab); `recheck`, after a sandbox frame or image fails, checks again without dropping the
 * remembered success, shows the prompt only if that check fails, and resolves to its result. Locally (an http
 * sandbox) it is always "ok" and does nothing.
 */
export function usePortSignIn(sandboxOrigin, enabled = true) {
  const signIn = enabled && needsPortSignIn(sandboxOrigin);
  const [port, setPort] = useState(() => (!signIn || isSignedIn(sandboxOrigin) ? "ok" : "checking"));
  const [check, setCheck] = useState(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (!signIn) return setPort("ok");
    let current = true;
    if (!isSignedIn(sandboxOrigin)) setPort("checking");
    probeSandbox(sandboxOrigin).then((ok) => current && setPort(ok ? "ok" : "blocked"));
    return () => {
      current = false;
    };
  }, [signIn, sandboxOrigin, check]);
  useEffect(() => {
    if (port !== "blocked") return;
    // Back from the sign-in tab: check again.
    const again = () => setCheck((n) => n + 1);
    window.addEventListener("focus", again);
    // A Retry anywhere on the page that succeeds clears this prompt too.
    const off = onSignedIn((origin) => origin === sandboxOrigin && again());
    return () => {
      window.removeEventListener("focus", again);
      off();
    };
  }, [port, sandboxOrigin]);
  const retry = useCallback(() => setCheck((n) => n + 1), []);
  const recheck = useCallback(() => {
    if (!signIn) return Promise.resolve(true);
    return probeSandbox(sandboxOrigin, { fresh: true }).then((ok) => {
      if (!ok && live.current) setPort("blocked");
      return ok;
    });
  }, [signIn, sandboxOrigin]);
  return { port, retry, recheck };
}

/** The short sign-in prompt shown in place of sandbox content until the port answers. */
export function PortSignIn({ port, sandboxOrigin, retry, subject }) {
  if (port === "ok") return null;
  if (port === "checking") return <p className="browser-signin" role="status">Connecting to the preview port…</p>;
  return (
    <div className="browser-signin" role="alert">
      <p>
        {subject} In GitHub Codespaces the preview runs on its own private port, and this browser hasn't signed in to that port. Open it once in a new tab to sign in, then come back and press Retry.
      </p>
      <p>
        <ExternalLink href={signInUrl(sandboxOrigin)} className="button primary">Open preview in new tab</ExternalLink>{" "}
        <button type="button" onClick={retry}>Retry</button>
      </p>
    </div>
  );
}
function join(base, path) {
  return base.replace(/\/$/, "") + (path.startsWith("/") ? path : "/" + path);
}

// ---------- in-browser tests ----------
const TIMEOUT_MS = 30000;
export function BrowserTests({ id, variant, tests, sandboxOrigin, onSummary }) {
  const { port, retry, recheck } = usePortSignIn(sandboxOrigin, Boolean(tests?.length));
  const [results, setResults] = useState({});
  const [running, setRunning] = useState(null);
  const [stopped, setStopped] = useState(false);
  const frame = useRef(null);
  // Leaving the exercise mid-run ends the run: no more files, checks or summary.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const run = useCallback(
    (file) =>
      new Promise((resolve) => {
        setRunning(file);
        setResults((r) => ({ ...r, [file]: { status: "running", steps: [] } }));
        const iframe = document.createElement("iframe");
        iframe.title = "Browser test " + file;
        iframe.className = "browser-test-frame";
        iframe.setAttribute("sandbox", "allow-scripts allow-forms allow-same-origin allow-modals");
        iframe.src = `${sandboxOrigin}${trackPath()}/app/${id}/${variant}/?__icode_test=${encodeURIComponent(file)}`;
        let settled = false;
        let late = false;
        const finish = (patch) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          window.removeEventListener("message", onMessage);
          setResults((r) => ({ ...r, [file]: { ...r[file], ...patch } }));
          setTimeout(() => iframe.remove(), 0);
          resolve(patch.status);
        };
        const onMessage = (event) => {
          if (late || event.source !== iframe.contentWindow || event.origin !== sandboxOrigin) return;
          const d = event.data;
          if (!d || d.type !== "icode:test" || d.file !== file) return;
          if (d.event === "step" && typeof d.title === "string" && ["pass", "fail"].includes(d.status))
            setResults((r) => ({ ...r, [file]: { ...r[file], steps: [...(r[file]?.steps ?? []), { title: d.title.slice(0, 300), status: d.status, error: typeof d.error === "string" ? d.error.slice(0, 4000) : "", durationMs: Number(d.durationMs) || 0 }].slice(0, 200) } }));
          if (d.event === "error" && typeof d.message === "string")
            setResults((r) => ({ ...r, [file]: { ...r[file], errors: [...(r[file]?.errors ?? []), d.message.slice(0, 4000)].slice(0, 20) } }));
          if (d.event === "done") finish({ status: Number(d.failed) > 0 ? "failed" : "passed" });
        };
        window.addEventListener("message", onMessage);
        // A timeout may mean the port's sign-in ran out: check it before the run goes on.
        // Past the deadline the file has timed out, even if its "done" arrives during the check.
        const timer = setTimeout(() => {
          late = true;
          if (!live.current) return finish({ status: "timeout" });
          recheck().then((ok) => finish({ status: ok ? "timeout" : "stopped" }));
        }, TIMEOUT_MS);
        frame.current?.append(iframe);
      }),
    [id, variant, sandboxOrigin, recheck],
  );
  async function runAll() {
    const statuses = [];
    setStopped(false);
    setResults({}); // files this run doesn't reach show "not run", not an earlier run's result
    for (const file of tests) {
      statuses.push(await run(file));
      if (!live.current) return;
      // The port's sign-in ran out: the other files would only time out too.
      if (statuses.at(-1) === "stopped") {
        setStopped(true);
        break;
      }
    }
    setRunning(null);
    onSummary?.(statuses.every((s) => s === "passed") ? "passed" : "failed");
  }
  if (!tests?.length) return null;
  return (
    <section className="browser-tests" aria-label="Browser tests">
      <div className="browser-tests-head">
        <h3>Browser tests</h3>
        <button disabled={Boolean(running) || port !== "ok"} onClick={runAll}>
          {running ? "Running…" : "Run browser tests"}
        </button>
      </div>
      {stopped && <p role="status">The run stopped: this browser is no longer signed in to the preview port. Sign in again, then run the tests again.</p>}
      <PortSignIn port={port} sandboxOrigin={sandboxOrigin} retry={retry} subject="Browser tests can't run yet." />
      <p className="muted">Run in the app page on the sandbox origin ({variant}). No login needed.</p>
      <div role="region" aria-label="Browser test results">
        {tests.map((file) => {
          const r = results[file];
          return (
            <div key={file} className={"browser-test " + (r?.status ?? "idle")}>
              <strong>{file}</strong> <span className="badge">{r?.status ?? "not run"}</span>
              <ul>
                {r?.steps?.map((s, i) => (
                  <li key={i} className={s.status}>
                    {s.status === "pass" ? "✓" : "✗"} {s.title} <small>{s.durationMs} ms</small>
                    {s.error && <pre>{s.error}</pre>}
                  </li>
                ))}
                {r?.errors?.map((e, i) => (
                  <li key={"e" + i} className="fail">
                    <pre>{e}</pre>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      <div ref={frame} className="browser-test-frames" aria-hidden="true" />
    </section>
  );
}

// ---------- cloud editors ----------
export function CloudLinks({ cloud }) {
  if (!cloud) return null;
  return (
    <details className="cloud-links">
      <Tip text="Links to this step's starter and solution in online editors. Your code stays local.">
        <summary>Open in a cloud editor</summary>
      </Tip>
      {["problem", "solution"].map((variant) =>
        cloud[variant] ? (
          <p key={variant}>
            <strong>{variant}</strong>{" "}
            <ExternalLink href={cloud[variant].stackblitz}>StackBlitz</ExternalLink> ·{" "}
            <ExternalLink href={cloud[variant].codesandbox}>CodeSandbox</ExternalLink> ·{" "}
            <ExternalLink href={cloud[variant].github}>GitHub</ExternalLink>
          </p>
        ) : null,
      )}
      <small>Your code stays on this computer; cloud editors open the course's published starter or solution.</small>
    </details>
  );
}

// ---------- notifications ----------
export function Notifications({ sandboxOrigin }) {
  const [items, setItems] = useState([]);
  useEffect(() => {
    json("/notifications").then((d) => setItems(d.notifications)).catch(() => {});
  }, []);
  if (!items.length) return null;
  return (
    <div className="notifications" aria-label="Workshop notifications" role="region">
      {items.map((n) => (
        <div key={n.id} className={"notification " + n.type}>
          <div>
            <strong>{n.title}</strong>
            <LessonHtml html={n.html} sandboxOrigin={sandboxOrigin} showToc={false} />
            {n.link && (
              <ExternalLink href={n.link} rel="noopener noreferrer nofollow">Learn more</ExternalLink>
            )}
          </div>
          <button
            aria-label={"Dismiss " + n.title}
            onClick={async () => {
              try {
                await json("/notifications/mute", { method: "POST", body: JSON.stringify({ id: n.id }) });
                setItems((list) => list.filter((x) => x.id !== n.id));
              } catch {}
            }}
          >
            Dismiss
          </button>
        </div>
      ))}
    </div>
  );
}

// ---------- course pages ----------
export function CoursePage({ name, stepId, config, course, ids, completed, catalog, onChoose, onClose, onLink, labels, moduleChoices, onModules, trackTitle }) {
  const [page, setPage] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setPage(null);
    json("/content/page?name=" + name + (name === "guide" && stepId ? "&id=" + stepId : ""))
      .then(setPage)
      .catch((e) => setError(e.message));
  }, [name, stepId]);
  const next = ids.find((id) => !completed.includes(id));
  return (
    <Card as="article" className="course-page lesson-panel" aria-label={page?.title ?? "Course page"} onClick={onLink}>
      <PageHeader
        className="page-head"
        badges={<Badge tone="accent">{name === "intro" ? "Course home" : name === "finished" ? "Finished" : name === "guide" ? "Guide" : "Support"}</Badge>}
        actions={onClose && <Button onClick={onClose}>Back to lesson</Button>}
      />
      {error && <p role="alert">{error}</p>}
      {name === "intro" && config && (
        <header className="course-meta">
          {config.product?.logo && <img src={config.product.logo} alt="" className="product-logo" />}
          <h1>{config.title}</h1>
          {config.subtitle && <p className="subtitle">{config.subtitle}</p>}
          {config.instructor && (
            <p className="instructor">
              {config.instructor.avatar && <img src={config.instructor.avatar} alt="" />}
              With{" "}
              {config.instructor.url ? (
                <ExternalLink href={config.instructor.url}>{config.instructor.name}</ExternalLink>
              ) : (
                config.instructor.name
              )}
              {config.product && (
                <>
                  {" · "}
                  {config.product.url ? <ExternalLink href={config.product.url}>{config.product.name}</ExternalLink> : config.product.name}
                </>
              )}
            </p>
          )}
        </header>
      )}
      {page && (page.exists || name !== "intro") && <LessonHtml html={page.html} toc={page.toc} sandboxOrigin={config?.sandboxOrigin} label={page.title} />}
      {name === "intro" && (
        <section className="course-outline" aria-label="Course outline">
          <div className="outline-head">
            <h2>Outline</h2>
            <span className="outline-actions">
              <ModuleToggles modules={course?.modules} onModules={onModules} align="start" />
            </span>
          </div>
          <p>
            {completed.filter((id) => ids.includes(id)).length} of {ids.length} steps complete
          </p>
          {/* The same rows as the sidebar: module disclosures, step state marks and the current step. */}
          <StepList course={course} ids={ids} catalog={catalog} completed={completed} selected={stepId} busy={false} onChoose={onChoose} labels={labels} moduleChoices={moduleChoices} onModules={onModules} idPrefix="outline-steps-" label="Outline" openStep={next ?? ids[0]} separator moduleHeadings={false} trackTitle={trackTitle} />
          {ids.length > 0 && (
            <button className="primary" onClick={() => onChoose(next ?? ids[0])}>
              {completed.length ? "Continue" : "Start the course"} →
            </button>
          )}
        </section>
      )}
      {name === "finished" && page && (
        <section className="finished-summary" aria-label="Course completion">
          <p>
            You completed {page.completed} of {page.total} steps.
          </p>
          {page.form && (
            <p>
              <ExternalLink href={page.form}>Give feedback on this workshop</ExternalLink>
            </p>
          )}
          {next && (
            <button onClick={() => onChoose(next)}>Go to the next incomplete step ({stepNumber(labels, next)}) →</button>
          )}
          <Certificate />
        </section>
      )}
    </Card>
  );
}

/**
 * Certificate of completion on the Finish page: shown once every hands-on
 * step has a passing Your code run. Issuing signs a local record; the
 * printable page opens in a new tab.
 */
export function Certificate() {
  const [status, setStatus] = useState(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const nameId = useId();
  useEffect(() => {
    json("/certificate").then(setStatus).catch(() => setStatus(null));
  }, []);
  if (!status?.complete) return null;
  const issue = async () => {
    setBusy(true);
    setError("");
    try {
      const issued = await json("/certificate", { method: "POST", body: JSON.stringify({ name }) });
      setStatus((current) => ({ ...current, issued }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="certificate" aria-label="Certificate of completion" data-ui="certificate">
      <h2>Certificate of completion</h2>
      <p>{status.handsOn === 1 ? "You passed the hands-on step." : "You passed all " + status.handsOn + " hands-on steps."}</p>
      {status.issued?.valid && (
        <p>
          <ExternalLink href={"/api/certificate/print" + withTrack()} data-ui="certificate-print">Open the printable certificate</ExternalLink>
          {" · "}Verification {status.issued.code} · Signed record in <code>{status.issued.path}</code>
        </p>
      )}
      <p>
        <label htmlFor={nameId}>Name on the certificate (optional)</label>{" "}
        <input id={nameId} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />{" "}
        <Button onClick={issue} loading={busy}>{status.issued ? "Issue again" : "Issue certificate"}</Button>
      </p>
      {error && <p role="alert">{error}</p>}
      <p className="muted">The record is signed with a key kept in this course folder. It shows the record is unchanged since it was issued; it does not prove who wrote the code.</p>
    </section>
  );
}

/**
 * Shown under the lesson of an exercise's last step. The lesson navigation
 * below it carries the one Next action. A one-step exercise has no card,
 * since "last step" says nothing there; only its feedback link, if any, shows.
 */
export function ExerciseComplete({ app, hasTests = true }) {
  if (!app?.exercise?.last) return null;
  const feedback = app.exerciseForm && <ExternalLink href={app.exerciseForm}>Give feedback on this exercise</ExternalLink>;
  if ((app.exercise.steps?.length ?? 1) <= 1) return feedback ? <p className="exercise-feedback">{feedback}</p> : null;
  return (
    <section className="exercise-complete" aria-label="Exercise complete">
      <h3>Last step of “{app.exercise.title}”</h3>
      <p>{hasTests ? "When the tests pass, mark the step complete and move on." : "When you have read it, mark the step complete and move on."}</p>
      {feedback}
    </section>
  );
}
