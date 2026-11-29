// Reveal a UI reference: open the target's pane, view or panel, scroll it
// into view, highlight it briefly and move focus to it. A target that is not
// on the page gets a short note beside the link instead.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { uiTarget } from "./ux/ui-targets.js";

const HIGHLIGHT_MS = 1600;
const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
const visible = (node) => Boolean(node && node.getClientRects().length && !node.closest("[hidden], .pane-hidden"));
const focusable = (node) => node.matches("a[href], button, input, select, textarea, [tabindex]");
const ACTIVATION_KEYS = new Set(["Enter", " ", "Spacebar"]);

/**
 * A reference opened from the keyboard: until the key that opened it is
 * released, Enter and Space do nothing anywhere, so holding the key (or its
 * auto-repeat) can never press the control that was just revealed. On
 * release `onRelease` runs; a later, separate press works as usual.
 */
function holdKeysUntilRelease(onRelease) {
  let done = false;
  const swallow = (event) => {
    if (!ACTIVATION_KEYS.has(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const finish = (release) => {
    if (done) return;
    done = true;
    window.removeEventListener("keydown", swallow, true);
    window.removeEventListener("keypress", swallow, true);
    window.removeEventListener("keyup", up, true);
    window.removeEventListener("blur", lost);
    clearTimeout(timer);
    if (release) onRelease();
  };
  const up = (event) => {
    if (!ACTIVATION_KEYS.has(event.key)) return;
    swallow(event);
    finish(true);
  };
  // The key's release can be lost (window switched): never move focus late.
  const lost = () => finish(false);
  const timer = setTimeout(lost, 10000);
  window.addEventListener("keydown", swallow, true);
  window.addEventListener("keypress", swallow, true);
  window.addEventListener("keyup", up, true);
  window.addEventListener("blur", lost);
}

/** The element a target names, if it is on the page. */
export function findUiTarget(target) {
  const byId = [...document.querySelectorAll(`[data-ui="${target.id}"]`)].find(visible);
  if (byId) return byId;
  if (!target.selector) return null;
  return [...document.querySelectorAll(target.selector)].find(visible) || null;
}

export function useUiReveal({ panes, exercise, setPage, setTab, setPanel, openPane }) {
  const [notice, setNotice] = useState(null);
  const run = useRef(0);
  const dismiss = useCallback(() => setNotice(null), []);

  /** `fromKeyboard`: opened with Enter (a click with no pointer). */
  async function reveal(id, anchor, { fromKeyboard = false } = {}) {
    const target = uiTarget(id);
    if (!target) return;
    // Focus moves only once the activating key is released.
    let released = !fromKeyboard;
    let focusOnRelease = null;
    if (fromKeyboard)
      holdKeysUntilRelease(() => {
        released = true;
        focusOnRelease?.();
      });
    const token = ++run.current;
    setNotice(null);
    // Make the place visible: leave a course page, restore a maximised
    // layout that hides the pane, open a collapsed pane, pick the view.
    if (target.pane && target.pane !== "steps") setPage(null);
    if (panes.maximised && target.pane && target.pane !== panes.maximised) panes.restore();
    if (target.pane) openPane(target.pane);
    if (target.view && exercise) setTab(target.view);
    if (target.panel) setPanel(target.panel);
    let node = null;
    for (let i = 0; i < 30 && !node; i++) {
      await frame();
      if (token !== run.current) return;
      node = findUiTarget(target);
    }
    const note = (disabled = false) => {
      const label = target.label[0].toUpperCase() + target.label.slice(1);
      setNotice({
        id,
        text: disabled ? target.disabled || `${label} is not available right now.` : target.absent || `${label} is not available right now.`,
        anchor,
      });
    };
    if (!node) return note();
    const app = document.querySelector(".app")?.classList;
    const reduce = app?.contains("motion-reduce") || (!app?.contains("motion-allow") && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    node.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reduce ? "auto" : "smooth" });
    // A smooth scroll can be cut short (another scroll in a parent pane): finish it at once.
    setTimeout(() => {
      const r = node.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 8));
      if (!hit || !(node === hit || node.contains(hit) || hit.contains(node))) node.scrollIntoView({ block: "nearest", inline: "nearest" });
    }, 500);
    // A disabled control is shown and marked, with a note on why; focus stays on the link.
    if (node.disabled) note(true);
    else {
      const focus = () => {
        if (token !== run.current || !node.isConnected || node.disabled) return;
        if (!focusable(node)) node.setAttribute("tabindex", "-1");
        node.focus({ preventScroll: true });
      };
      if (released) focus();
      else focusOnRelease = focus;
    }
    node.classList.remove("ui-highlight");
    void node.offsetWidth;
    node.classList.add("ui-highlight");
    setTimeout(() => node.classList.remove("ui-highlight"), HIGHLIGHT_MS);
  }

  return { reveal, notice, dismiss };
}

/** The note shown beside a reference whose target is not on the page. */
export function UiNotice({ notice, onDismiss }) {
  useEffect(() => {
    if (!notice) return;
    const close = (event) => {
      if (event.type === "keydown" && event.key !== "Escape") return;
      if (event.type === "pointerdown" && event.target.closest?.(".ui-notice")) return;
      onDismiss();
    };
    const timer = setTimeout(onDismiss, 8000);
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", close);
    };
  }, [notice, onDismiss]);
  // The note sits under its link and follows it when a pane scrolls.
  const region = useRef(null);
  const [place, setPlace] = useState(null);
  useLayoutEffect(() => {
    if (!notice) return setPlace(null);
    const measure = () => {
      const rect = notice.anchor?.isConnected ? notice.anchor.getBoundingClientRect() : null;
      // Relative to the note's own containing block, which an ancestor
      // (zoom, containment) can move away from the viewport origin.
      const origin = region.current?.getBoundingClientRect() || { top: 0, left: 0 };
      const top = Math.round((rect ? rect.bottom + 6 : 80) - origin.top);
      const left = Math.round((rect ? Math.max(8, Math.min(rect.left, window.innerWidth - 328)) : 8) - origin.left);
      setPlace((p) => (p && p.top === top && p.left === left ? p : { top, left }));
    };
    // Every frame while shown: scrolling panes and notices that arrive in the
    // header move the link without any event the note could listen for.
    let frameId = 0;
    const loop = () => {
      measure();
      frameId = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(frameId);
  }, [notice]);
  return (
    <div className="ui-notice-region" aria-live="polite" ref={region}>
      {notice && place && (
        <p className="ui-notice" style={place}>
          {notice.text}
        </p>
      )}
    </div>
  );
}
