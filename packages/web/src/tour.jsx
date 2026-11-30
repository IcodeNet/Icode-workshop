// The first-run guided tour: seven stops (eight in a course with tracks), each a small popover anchored to a
// real control, which it highlights. It never blocks the page (no backdrop,
// not modal), can be skipped at every stop and replayed from the palette and
// the help dialog. Enter goes on, Shift+Enter goes back, Escape skips.
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./controls.jsx";
import { HippoLogo } from "./logo.jsx";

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
/** In a course with tracks: the stop that explains the track, after the lesson. */
export const TRACK_STOP = {
  id: "track",
  target: '[data-tour="track"]',
  title: "Your track",
  text: "The lessons and check questions are the same in every track. Your code, its tests and Run tests use this track's language and tools. Change the track in Preferences: each track keeps its own code and progress.",
};
/**
 * The stops for a course: with tracks, the track stop comes second. On a step
 * without tests there is no Run tests button, so its stop is left out.
 */
export const tourStops = (tracked, { tests = true } = {}) => {
  const stops = tracked ? [TOUR_STOPS[0], TRACK_STOP, ...TOUR_STOPS.slice(1)] : TOUR_STOPS;
  return tests ? stops : stops.filter((stop) => stop.id !== "run");
};
export const TOUR_END = {
  title: "That is the whole loop",
  text: "Read, write, run, compare, check, next. To find a topic again, press / to search the text of every lesson. Replay this tour any time from the command palette or the keyboard shortcuts dialog.",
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
export function Tour({ index, onIndex, onClose, onShow, focusKeys, motion = "system", logoAnimation = true, stops = TOUR_STOPS }) {
  const box = useRef(null);
  const heading = useRef(null);
  const [place, setPlace] = useState(null);
  // The stop whose popover has been placed against its settled target.
  const [placedIndex, setPlacedIndex] = useState(-1);
  // True while a resize, scroll or header change waits to place it again.
  const [pending, setPending] = useState(false);
  // Places the popover; the target lookup calls it again once the target shows.
  const reposition = useRef(null);
  const end = index >= stops.length;
  const stop = end ? null : stops[index];
  // The hippo in the corner: it blinks when the stop changes and when the
  // pointer or focus comes to the popover, and is pleased on the last stop.
  const last = end || index === stops.length - 1;
  const [cue, setCue] = useState({ kind: "blink", key: 0 });
  useEffect(() => setCue((c) => ({ kind: last ? "happy" : "blink", key: c.key + 1 })), [index]);
  const nudge = () => setCue((c) => ({ kind: "blink", key: c.key + 1 }));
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
      if (found && !found.getClientRects().length && ++tries < 120) return (frame = requestAnimationFrame(find));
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
  // Place the popover once its target is shown, highlighted and has kept
  // the same box for one frame (a tab or pane that opens for the stop, and
  // the scroll that brings the target into view, move it first). Focus moves
  // only then. After that, resizing, scrolling and an explicit reposition
  // place it again.
  // Between stops the popover stays where it is (it keeps focus) until the
  // next one is placed.
  useLayoutEffect(() => {
    let frame;
    let settled = false;
    let last = null;
    let frames = 0;
    const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });
    const size = () => box.current?.getBoundingClientRect() || { width: 320, height: 160 };
    const apply = (rect) => {
      const next = placePopover(rect, size(), viewport());
      setPlace((p) => (p && p.left === next.left && p.top === next.top && p.side === next.side ? p : next));
    };
    const settle = () => {
      const el = stop && document.querySelector(stop.target);
      const ready = !stop || (el && el.getClientRects().length && el.classList.contains("tour-target"));
      // A target that never shows (180 frames, about three seconds) gets a centred popover.
      if (!ready && ++frames < 180) return (frame = requestAnimationFrame(settle));
      const r = ready && el ? el.getBoundingClientRect() : null;
      const key = r && [r.left, r.top, r.width, r.height].map(Math.round).join(",");
      if (r && key !== last && ++frames < 180) {
        last = key;
        return (frame = requestAnimationFrame(settle));
      }
      settled = true;
      apply(r && r.width && r.height ? r : null);
      setPlacedIndex(index);
      setPending(false);
    };
    const update = () => {
      if (!settled) return;
      setPending(true);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = stop && document.querySelector(stop.target);
        const r = el?.getClientRects().length ? el.getBoundingClientRect() : null;
        apply(r && r.width && r.height ? r : null);
        setPending(false);
      });
    };
    reposition.current = () => {
      cancelAnimationFrame(frame);
      setPending(true);
      settled = false;
      last = null;
      frames = 0;
      frame = requestAnimationFrame(settle);
    };
    frame = requestAnimationFrame(settle);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    // A notice arriving in the header, or a tab bar whose status changes,
    // moves the target without a scroll or resize event.
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    for (const el of document.querySelectorAll(".app-header, .narrow-tabs")) observer?.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [index]);
  // Each stop takes focus once the popover is placed (a hidden popover
  // cannot take it), so it is announced and the keys work at once. A dialog
  // that closes and gives focus back (the palette) goes first.
  const placed = placedIndex === index;
  // The first stop takes focus; later stops take it only while it is still
  // in the tour (or nowhere), so a learner who has moved on to try something
  // is not pulled back when the next stop is placed.
  const focusedOnce = useRef(false);
  useEffect(() => {
    if (!placed) return;
    const timer = setTimeout(() => {
      const active = document.activeElement;
      const inTour = !active || active === document.body || box.current?.contains(active);
      if (focusedOnce.current && !inTour) return;
      focusedOnce.current = true;
      heading.current?.focus({ preventScroll: true });
    }, 0);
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
      style={place ? { left: place.left + "px", top: place.top + "px" } : { visibility: "hidden" }}
      data-side={place?.side}
      data-placed={placed && !pending ? "true" : "false"}
      onMouseEnter={nudge}
      onFocus={(event) => !event.currentTarget.contains(event.relatedTarget) && nudge()}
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
      <div className="tour-head">
        <HippoLogo decorative className="hippo-mark" motion={motion} enabled={logoAnimation} cue={cue} />
        <p className="tour-count">{end ? "Tour complete" : index + 1 + " of " + stops.length}</p>
      </div>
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
          {end ? "Done" : index === stops.length - 1 ? "Finish" : "Next"}
        </Button>
      </div>
    </div>
  );
}
