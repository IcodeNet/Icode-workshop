// Keyboard movement between the big regions of a step: the skip links at the
// top of the page and F6 / Shift+F6, which cycle through the visible panes.
// Both move focus into a pane; a pane with no focusable start (the lesson
// text) gets a temporary tabindex="-1" that is removed when focus leaves.
import React, { useEffect } from "react";

// Panes in reading order, each with the element that takes focus there.
export const PANES = [
  { id: "pane-steps", focus: ['.step-list [aria-current="step"]', ".step-list button", "#pane-steps"] },
  { id: "pane-lesson", focus: [".lesson-panel"] },
  { id: "pane-workbench", focus: ["#workbench-view .cm-content", "#workbench-view"] },
  { id: "pane-output", focus: ['[aria-label="Output panels"] [role="tab"][aria-selected="true"]', "#pane-output"] },
];

const visible = (el) => Boolean(el && el.getClientRects().length && !el.closest(".pane-hidden, [hidden], .output-collapsed"));

/** Focus `el`, making it focusable for as long as it holds focus if it is not already. */
export function focusInto(el) {
  if (!el) return false;
  if (el.tabIndex < 0 && !el.hasAttribute("tabindex")) {
    el.setAttribute("tabindex", "-1");
    el.addEventListener("blur", () => el.removeAttribute("tabindex"), { once: true });
  }
  el.focus();
  return document.activeElement === el;
}

function paneTarget(pane) {
  const root = document.getElementById(pane.id);
  if (!visible(root)) return null;
  for (const selector of pane.focus) {
    const el = selector.startsWith("#" + pane.id) ? root : root.querySelector(selector) || (selector.startsWith("#") ? document.querySelector(selector) : null);
    if (visible(el)) return el;
  }
  return null;
}

/** Move focus to the next (or previous) visible pane. Returns the pane id, or null. */
export function cyclePane(backwards = false) {
  const active = document.activeElement;
  // The output drawer sits inside the workbench pane: the innermost pane wins.
  const at = PANES.findLastIndex((p) => document.getElementById(p.id)?.contains(active));
  for (let n = 1; n <= PANES.length; n++) {
    const i = ((at < 0 ? (backwards ? 0 : -1) : at) + (backwards ? -n : n) + PANES.length * 2) % PANES.length;
    const target = paneTarget(PANES[i]);
    if (target && focusInto(target)) return PANES[i].id;
  }
  return null;
}

/** F6 and Shift+F6 cycle panes from anywhere, the code editor included, unless a modal dialog is open. */
export function usePaneCycle() {
  useEffect(() => {
    const key = (event) => {
      if (event.key !== "F6" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      cyclePane(event.shiftKey);
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, []);
}

/** The first Tab stops on a step page. Hidden until focused. */
export function SkipLinks({ onLesson, onCode }) {
  const go = (run) => (event) => {
    event.preventDefault();
    run();
  };
  return (
    <nav className="skip-links" aria-label="Skip links">
      <a href="#pane-lesson" onClick={go(onLesson)}>
        Skip to lesson
      </a>
      <a href="#workbench-view" onClick={go(onCode)}>
        Skip to your code
      </a>
    </nav>
  );
}
