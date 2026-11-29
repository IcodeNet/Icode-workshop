// The first-run guided tour: seven stops, each a small popover anchored to a
// real control, which it highlights. It never blocks the page (no backdrop,
// not modal), can be skipped at every stop and replayed from the palette and
// the help dialog. Enter goes on, Shift+Enter goes back, Escape skips.
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./controls.jsx";

/** The stops, in order: where each one points, its title and its text. */
export const TOUR_STOPS = [
  { id: "lesson", target: "#pane-lesson", title: "Read the lesson here", text: "Each step explains one idea, then asks you to build it. The lesson scrolls on its own, so your code stays in view." },
  { id: "code", target: '[data-tour="code"]', view: "playground", title: "Write your code here", text: "This is your own copy of the step. Edit it freely: the starter and the solution never change." },
  { id: "strip", target: '[data-tour="strip"]', title: "This line tells you what to do next", text: "It names the task, shows whether the tests pass, and offers the next action." },
  { id: "run", target: '[data-tour="run"]', title: "Run the tests", text: "Tests check your code and are saved first. A starter always fails: that is expected. Shortcut: Ctrl/⌘ Enter." },
  { id: "output", target: "#pane-output", title: "Read what failed", text: "The first line is the verdict. Open a failing test to see what it expected and what it got." },
  { id: "views", target: '[data-tour="views"]', title: "Stuck? Look, then compare", text: "Starter and Solution are read-only. Compare shows your code next to the solution, line by line." },
  { id: "next", target: ".step-heading .page-header-actions", title: "Check your understanding, then move on", text: "Answer the check questions in the lesson. When the tests pass, go to the next step." },
];
export const TOUR_END = {
  title: "That is the whole loop",
  text: "Read, write, run, compare, check, next. Replay this tour any time from the command palette or the keyboard shortcuts dialog.",
};

/** Where the popover goes: below the target when it fits, else above, else beside; always inside the window. */
export function placePopover(target, box, viewport, gap = 12) {
  const margin = 8;
  const clampX = (x) => Math.min(Math.max(margin, x), viewport.width - box.width - margin);
  const clampY = (y) => Math.min(Math.max(margin, y), viewport.height - box.height - margin);
  if (!target) return { left: clampX((viewport.width - box.width) / 2), top: clampY((viewport.height - box.height) / 2), side: "center" };
  const below = target.bottom + gap;
  const above = target.top - gap - box.height;
  if (below + box.height <= viewport.height - margin) return { left: clampX(target.left), top: below, side: "below" };
  if (above >= margin) return { left: clampX(target.left), top: above, side: "above" };
  const right = target.right + gap;
  if (right + box.width <= viewport.width - margin) return { left: right, top: clampY(target.top), side: "right" };
  const left = target.left - gap - box.width;
  if (left >= margin) return { left, top: clampY(target.top), side: "left" };
  // A target as large as the window: inside its top-left corner.
  return { left: clampX(target.left + gap), top: clampY(target.top + gap), side: "inside" };
}

/**
 * The tour. `index` is the open stop (0-based; TOUR_STOPS.length is the
 * closing card). `onShow(stop)` lets the app open the view a stop points at.
 */
export function Tour({ index, onIndex, onClose, onShow, focusKeys }) {
  const box = useRef(null);
  const heading = useRef(null);
  const [place, setPlace] = useState(null);
  // Places the popover; the target lookup calls it again once the target shows.
  const reposition = useRef(null);
  const end = index >= TOUR_STOPS.length;
  const stop = end ? null : TOUR_STOPS[index];
  // Open the stop's view, highlight its target and bring it into view.
  useEffect(() => {
    if (!stop) return;
    onShow?.(stop);
    let el = null;
    let frame;
    let tries = 0;
    // Wait (a few frames at most) until the target is shown: opening a pane
    // or a narrow-screen tab re-renders it first.
    const find = () => {
      const found = document.querySelector(stop.target);
      if (found && !found.getClientRects().length && ++tries < 20) return (frame = requestAnimationFrame(find));
      el = found;
      if (!el) return;
      el.classList.add("tour-target");
      el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      // The popover was placed before the target's tab or pane opened: place it again.
      reposition.current?.();
    };
    frame = requestAnimationFrame(find);
    return () => {
      cancelAnimationFrame(frame);
      el?.classList.remove("tour-target");
    };
  }, [index]);
  // Keep the popover next to its target every frame while it is open: panes
  // scroll, tabs and panes open, and notices arrive in the header, all moving
  // the target without an event the popover could listen for.
  useLayoutEffect(() => {
    let frame;
    let waits = 0;
    const measure = () => {
      const el = stop && document.querySelector(stop.target);
      // A target that is not shown yet (its tab or pane is opening): wait a
      // few frames rather than centring the popover.
      if (el && !el.getClientRects().length && ++waits < 20) return;
      const rect = el?.getBoundingClientRect();
      const size = box.current?.getBoundingClientRect() || { width: 320, height: 160 };
      const next = placePopover(rect && rect.width && rect.height ? rect : null, size, { width: window.innerWidth, height: window.innerHeight });
      setPlace((p) => (p && p.left === next.left && p.top === next.top && p.side === next.side ? p : next));
    };
    const loop = () => {
      measure();
      frame = requestAnimationFrame(loop);
    };
    reposition.current = () => {
      waits = 0;
      measure();
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [index]);
  // Each stop takes focus once the popover is placed (a hidden popover
  // cannot take it), so it is announced and the keys work at once. A dialog
  // that closes and gives focus back (the palette) goes first.
  const placed = Boolean(place);
  useEffect(() => {
    if (!placed) return;
    const timer = setTimeout(() => heading.current?.focus({ preventScroll: true }), 0);
    return () => clearTimeout(timer);
  }, [index, placed]);
  // Escape skips the tour wherever focus is, except inside the code editor
  // or another dialog, which keep their own Escape.
  useEffect(() => {
    const key = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.target.closest?.(".cm-editor, [aria-modal='true']")) return;
      onClose(false);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);
  const next = () => (end ? onClose(true) : onIndex(index + 1));
  const back = () => index > 0 && onIndex(index - 1);
  const title = end ? TOUR_END.title : stop.title;
  const text = end ? TOUR_END.text : stop.text;
  return (
    <div
      ref={box}
      className="tour"
      role="dialog"
      aria-modal="false"
      aria-labelledby="tour-title"
      aria-describedby={focusKeys ? "tour-text tour-hint" : "tour-text"}
      data-side={place?.side}
      style={place ? { left: place.left + "px", top: place.top + "px" } : { visibility: "hidden" }}
      data-side={place?.side}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose(false);
        } else if (event.key === "Enter" && event.shiftKey) {
          event.preventDefault();
          back();
        } else if (event.key === "Enter" && event.target.tagName !== "BUTTON") {
          event.preventDefault();
          next();
        }
      }}
    >
      <p className="tour-count">{end ? "Tour complete" : index + 1 + " of " + TOUR_STOPS.length}</p>
      <h2 id="tour-title" ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <p id="tour-text">{text}</p>
      {focusKeys && (
        <p className="tour-hint" id="tour-hint">
          You can use the page while the tour is open. {focusKeys} brings you back here; Escape ends the tour.
        </p>
      )}
      <div className="tour-actions">
        {!end && (
          <Button variant="ghost" onClick={() => onClose(false)}>
            Skip tour
          </Button>
        )}
        <span className="tour-spacer" />
        {index > 0 && <Button onClick={back}>Back</Button>}
        <Button variant="primary" onClick={next}>
          {end ? "Done" : index === TOUR_STOPS.length - 1 ? "Finish" : "Next"}
        </Button>
      </div>
    </div>
  );
}
