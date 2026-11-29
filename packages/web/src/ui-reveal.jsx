// Reveal a UI reference: open the target's pane, view or panel, scroll it
// into view, highlight it briefly and move focus to it. A target that is not
// on the page gets a short note beside the link instead.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { uiTarget } from "./ux/ui-targets.js";

const HIGHLIGHT_MS = 1600;
const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
const visible = (node) => Boolean(node && node.getClientRects().length && !node.closest("[hidden], .pane-hidden"));
const focusable = (node) => node.matches("a[href], button, input, select, textarea, [tabindex]");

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

  async function reveal(id, anchor) {
    const target = uiTarget(id);
    if (!target) return;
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
    const note = () => {
      const rect = anchor?.getBoundingClientRect?.();
      // Coordinates relative to the note's own containing block, which an
      // ancestor (zoom, containment) can move away from the viewport origin.
      const origin = document.querySelector(".ui-notice-region")?.getBoundingClientRect() || { top: 0, left: 0 };
      setNotice({
        id,
        text: target.absent || `${target.label[0].toUpperCase() + target.label.slice(1)} is not available right now.`,
        top: Math.round((rect ? rect.bottom + 6 : 80) - origin.top),
        left: Math.round((rect ? Math.max(8, Math.min(rect.left, window.innerWidth - 328)) : 8) - origin.left),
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
    if (node.disabled) note();
    else {
      if (!focusable(node)) node.setAttribute("tabindex", "-1");
      node.focus({ preventScroll: true });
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
  return (
    <div className="ui-notice-region" aria-live="polite">
      {notice && (
        <p className="ui-notice" style={{ top: notice.top, left: notice.left }}>
          {notice.text}
        </p>
      )}
    </div>
  );
}
