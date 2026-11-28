// Pane shell: resizable, collapsible and maximisable panes for the lesson
// view, with the layout saved per viewport class as a preference
// (ux/layout.js holds the model and its validation).
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { MIN, PANE_LABELS, clamp, clampFraction, resolveLayout, toggleCollapsed, viewportClass } from "./ux/layout.js";
import { Icon, TipButton, shortBinding } from "./controls.jsx";

const SCROLLERS = { steps: ".sidebar", lesson: '[data-scroll-pane="lesson"]', workbench: '[data-scroll-pane="workbench"]' };
const typing = (el) => Boolean(el && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable));

function useViewportClass() {
  const [vclass, setVclass] = useState(() => viewportClass(window.innerWidth));
  useEffect(() => {
    const on = () => setVclass(viewportClass(window.innerWidth));
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return vclass;
}

/** Layout size of an element (its own CSS pixels, so CSS zoom does not change it). */
export function useSize() {
  const [node, setNode] = useState(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!node) return;
    const read = () => setSize((s) => (s.width === node.clientWidth && s.height === node.clientHeight ? s : { width: node.clientWidth, height: node.clientHeight }));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, size];
}

/**
 * The lesson view's layout: sizes and collapsed panes for the current
 * viewport class (saved through the preferences), plus the maximised pane
 * (for this session only).
 */
export function usePaneLayout(prefs) {
  const vclass = useViewportClass();
  const [draft, setDraft] = useState(null);
  const [maximised, setMaximised] = useState(null);
  const base = resolveLayout(vclass, prefs.ui.layout?.[vclass]);
  const layout = draft && draft.vclass === vclass ? { ...base, [draft.key]: draft.value } : base;
  const latest = useRef();
  latest.current = { prefs, vclass, layout };
  // Hidden panes lose their scroll position: keep it until they show again.
  const scroll = useRef({});
  const focusAfter = useRef(null);
  const remember = () => {
    for (const [pane, selector] of Object.entries(SCROLLERS)) {
      const el = document.querySelector(selector);
      if (el && el.scrollTop > 0) scroll.current[pane] = el.scrollTop;
    }
  };
  useLayoutEffect(() => {
    for (const [pane, top] of Object.entries(scroll.current)) {
      const el = document.querySelector(SCROLLERS[pane]);
      if (el && el.clientHeight > 0) {
        if (el.scrollTop === 0) el.scrollTop = top;
        delete scroll.current[pane];
      }
    }
    if (focusAfter.current) {
      document.querySelector(focusAfter.current)?.focus({ preventScroll: true });
      focusAfter.current = null;
    }
  });
  const save = useCallback((entry) => {
    const { prefs, vclass } = latest.current;
    prefs.update({ layout: { ...prefs.ui.layout, [vclass]: entry } });
  }, []);
  /** Live while dragging; saved on commit. */
  const setSize = useCallback(
    (key, value, commit) => {
      const v = clampFraction(key, value);
      if (!commit) return setDraft({ vclass: latest.current.vclass, key, value: v });
      setDraft(null);
      save({ ...latest.current.layout, [key]: v });
    },
    [save],
  );
  const setCollapsed = useCallback(
    (pane, value) => {
      const { layout } = latest.current;
      const collapsing = value ?? !layout.collapsed.includes(pane);
      // Focus inside a pane that goes away moves to what replaces it.
      const active = document.activeElement;
      const inPane = active?.closest?.("#pane-" + pane + ", [data-rail='" + pane + "']");
      if (inPane) focusAfter.current = collapsing ? `[data-rail="${pane}"]` : `[data-pane-toggle="${pane}"]`;
      remember();
      // The output drawer belongs to a maximised workbench; any other pane restores the layout.
      setMaximised((current) => (current === pane || (pane === "output" && current === "workbench") ? current : null));
      save({ ...layout, collapsed: toggleCollapsed(layout.collapsed, pane, collapsing) });
    },
    [save],
  );
  const maximise = useCallback((pane) => {
    remember();
    setMaximised((current) => (current === pane ? null : pane));
  }, []);
  const restore = useCallback(() => setMaximised(null), []);
  const reset = useCallback(() => {
    const { prefs, vclass } = latest.current;
    remember();
    setDraft(null);
    setMaximised(null);
    const next = { ...prefs.ui.layout };
    delete next[vclass];
    prefs.update({ layout: next });
  }, []);
  // Escape restores a maximised pane (not while typing or in a dialog).
  useEffect(() => {
    if (!maximised) return;
    const onKey = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || typing(event.target)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      setMaximised(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [maximised]);
  const has = (pane) => layout.collapsed.includes(pane);
  const view = {
    stepsHidden: Boolean(maximised),
    lessonHidden: maximised === "workbench" || maximised === "output",
    workHidden: maximised === "lesson",
    editorHidden: maximised === "output",
    steps: !maximised && has("steps"),
    lesson: !maximised && has("lesson"),
    workbench: !maximised && has("workbench"),
    output: maximised !== "output" && has("output"),
  };
  return { vclass, layout, maximised, view, setSize, setCollapsed, maximise, restore, reset };
}

/**
 * A focusable splitter (`role="separator"`). Drag with a mouse, pen or touch;
 * arrow keys move it 16 px (Shift: 64 px), Home and End go to the limits,
 * Enter collapses or restores the pane it controls, and a double-click resets
 * the default size. The value is a fraction of the container's size less
 * `gap` (the splitter's own track); `limits(size)` gives its [min, max].
 */
export function Splitter({ orientation, label, controls, value, collapsed = false, container, gap = 0, limits, onChange, onToggle, onReset }) {
  const vertical = orientation === "vertical";
  const drag = useRef(null);
  const [size, setSize] = useState(0);
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    const read = () => setSize(vertical ? node.clientWidth : node.clientHeight);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [container, vertical]);
  const [min, max] = size > 0 ? limits(size) : [0, 1];
  const current = clamp(value, min, max);
  const set = (v, commit) => onChange(clamp(v, min, max), commit);
  const pct = (v) => Math.round(v * 100);
  const name = PANE_LABELS[controls] || controls;
  return (
    <div
      role="separator"
      tabIndex={0}
      className={"splitter splitter-" + orientation + (collapsed ? " splitter-collapsed" : "")}
      aria-orientation={orientation}
      aria-label={label}
      aria-controls={"pane-" + controls}
      aria-valuemin={collapsed ? 0 : pct(min)}
      aria-valuemax={pct(max)}
      aria-valuenow={collapsed ? 0 : pct(current)}
      aria-valuetext={collapsed ? name + " collapsed" : name + " " + pct(current) + "%"}
      data-splitter={controls}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        if (collapsed) return;
        const rect = container.current.getBoundingClientRect();
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // No active pointer to capture (synthetic events): moves still arrive on the splitter.
        }
        // Pointer distances are in viewport pixels; the fraction is of the tracks less the gap.
        const total = (vertical ? rect.width : rect.height) * (size > gap ? (size - gap) / size : 1);
        drag.current = { from: vertical ? event.clientX : event.clientY, total, value: current, last: current };
      }}
      onPointerMove={(event) => {
        const d = drag.current;
        if (!d || !d.total) return;
        d.last = clamp(d.value + ((vertical ? event.clientX : event.clientY) - d.from) / d.total, min, max);
        onChange(d.last, false);
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (d) onChange(d.last, true);
      }}
      onPointerCancel={() => {
        const d = drag.current;
        drag.current = null;
        if (d) onChange(d.last, true);
      }}
      onClick={() => collapsed && onToggle()}
      onDoubleClick={() => !collapsed && onReset()}
      onKeyDown={(event) => {
        const step = (event.shiftKey ? 64 : 16) / (size > gap ? size - gap : 1000);
        let next;
        if (event.key === "Enter") {
          event.preventDefault();
          return onToggle();
        }
        if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = current - step;
        else if (event.key === "ArrowRight" || event.key === "ArrowDown") next = current + step;
        else if (event.key === "Home") next = min;
        else if (event.key === "End") next = max;
        else return;
        event.preventDefault();
        if (collapsed) return onToggle();
        set(next, true);
      }}
    />
  );
}

/** The narrow bar a collapsed pane leaves behind: one click restores it. */
export function PaneRail({ pane, binding, onExpand, side = "left", expanded = false }) {
  const label = PANE_LABELS[pane];
  return (
    <button
      type="button"
      className={"pane-rail pane-rail-" + side}
      data-rail={pane}
      aria-label={(expanded ? "Collapse " : "Expand ") + label.toLowerCase()}
      aria-expanded={expanded}
      aria-controls={"pane-" + pane}
      title={(expanded ? "Collapse " : "Expand ") + label.toLowerCase() + (binding ? " (" + binding + ")" : "")}
      onClick={onExpand}
    >
      <Icon name={side === "right" ? "chevron-left" : "chevron-right"} />
      <span className="pane-rail-label">{label}</span>
    </button>
  );
}

const COLLAPSE_ICON = { steps: "chevron-left", lesson: "chevron-left", workbench: "chevron-right", output: "expand" };

/** Collapse and maximise controls for a pane header. */
export function PaneControls({ pane, panes, bindings, maximisable = true, collapsed = false }) {
  const label = PANE_LABELS[pane].toLowerCase();
  const max = panes.maximised === pane;
  const stacked = panes.vclass === "narrow" && (pane === "lesson" || pane === "workbench");
  const icon = collapsed ? "chevron-up" : stacked ? (pane === "lesson" ? "chevron-up" : "expand") : COLLAPSE_ICON[pane];
  return (
    <span className="pane-controls">
      {maximisable && (
        <TipButton
          iconOnly
          icon={max ? "restore" : "maximise"}
          label={max ? "Restore layout" : "Maximise " + label}
          tip={max ? "Restore layout (Escape)" : "Maximise the " + label}
          binding={shortBinding(bindings["pane.maximise." + pane]) || shortBinding(bindings["pane.maximise"])}
          align="end"
          aria-pressed={max}
          data-pane-maximise={pane}
          onClick={() => (max ? panes.restore() : panes.maximise(pane))}
        />
      )}
      <TipButton
        iconOnly
        icon={icon}
        label={(collapsed ? "Expand " : "Collapse ") + label}
        tip={(collapsed ? "Expand the " : "Collapse the ") + label}
        binding={shortBinding(bindings["pane." + pane])}
        align="end"
        aria-expanded={!collapsed}
        aria-controls={"pane-" + pane}
        data-pane-toggle={pane}
        onClick={() => panes.setCollapsed(pane, !collapsed)}
      />
    </span>
  );
}

/** Fractions of a container that keep each side at its minimum size. */
export const LIMITS = {
  // The shell holds Steps, its 8 px splitter, the content padding (40 px), the
  // lesson, the 12 px lesson splitter and the workbench.
  steps: (w) => [MIN.steps / w, Math.max(MIN.steps, Math.min(MIN.stepsMax, w - 8 - 40 - MIN.lesson - 12 - MIN.workbench)) / w],
  lesson: (gap) => (w) => {
    const min = Math.max(0, Math.min(MIN.lesson, w - gap - MIN.workbench));
    return [min / (w - gap), Math.max(min, w - gap - MIN.workbench) / (w - gap)];
  },
  stacked: (gap) => (h) => [MIN.stackedLesson / (h - gap), Math.max(MIN.stackedLesson, h - gap - MIN.stackedWork) / (h - gap)],
  // The workbench pane scrolls, so the editor may take nearly all of its height.
  editor: (h) => [Math.min(1, MIN.editor / h), Math.max(MIN.editor, h - 48) / h],
};
