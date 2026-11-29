// Narrow screens: one pane at a time behind a tab bar (Lesson, Your code,
// Output). Each tab shows its pane's state; 1, 2 and 3 switch between them.
import React, { useRef } from "react";
import { Keys } from "./palette.jsx";

const TABS = [
  ["lesson", "Lesson", "pane-lesson"],
  ["code", "Your code", "pane-workbench"],
  ["output", "Output", "pane-workbench"],
];

export function NarrowTabs({ current, onSelect, status, bindings }) {
  const list = useRef(null);
  function onKeyDown(event) {
    const at = TABS.findIndex(([name]) => name === current);
    const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const to = move ? (at + move + TABS.length) % TABS.length : event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : -1;
    if (to < 0) return;
    event.preventDefault();
    onSelect(TABS[to][0]);
    requestAnimationFrame(() => list.current?.querySelector(`#narrow-tab-${TABS[to][0]}`)?.focus());
  }
  return (
    <div className="narrow-tabs" role="tablist" aria-label="Panes" ref={list} onKeyDown={onKeyDown}>
      {TABS.map(([name, label, controls]) => {
        const binding = bindings["pane.show." + name]?.[0];
        return (
          <button
            key={name}
            id={"narrow-tab-" + name}
            type="button"
            role="tab"
            className={"tab narrow-tab" + (current === name ? " selected" : "")}
            aria-selected={current === name}
            aria-controls={controls}
            tabIndex={current === name ? 0 : -1}
            onClick={() => onSelect(name)}
          >
            <span className="narrow-tab-label">{label}</span>
            {status[name] && <span className="narrow-tab-status">{status[name]}</span>}
            {binding && <span className="narrow-tab-key" aria-hidden="true"><Keys binding={binding} /></span>}
          </button>
        );
      })}
    </div>
  );
}
