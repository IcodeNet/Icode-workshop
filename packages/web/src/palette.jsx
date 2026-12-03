// UI: command palette, keyboard shortcuts dialog and the
// focus trap shared by every modal dialog. This module has no API client:
// commands are callbacks supplied by main.jsx, the same functions the buttons
// call, so they keep every confirmation the buttons have (ux.test.mjs checks
// that no fetch appears here).
import { HippoLogo } from "./logo.jsx";
import { SECTION_CAP, groupResults } from "./ux/palette-groups.js";
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { search, highlightParts, parseQuery } from "./ux/fuzzy.js";
import { COMMANDS, FIXED_SHORTCUTS, formatBinding } from "./ux/shortcuts.js";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
export const isMac = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || globalThis.navigator?.userAgent || "");

/**
 * Keep Tab/Shift+Tab inside `ref` while active, focus `initial` (or the first
 * focusable element) on open, and give focus back to the opener on close.
 */
export function useFocusTrap(ref, active, initial) {
  useLayoutEffect(() => {
    if (!active) return;
    const opener = document.activeElement;
    const node = ref.current;
    const first = () => (initial?.current || node?.querySelector(FOCUSABLE))?.focus();
    first();
    const onKey = (event) => {
      if (event.key !== "Tab" || !node) return;
      const items = [...node.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!items.length) {
        event.preventDefault();
        return;
      }
      const index = items.indexOf(document.activeElement);
      const next = event.shiftKey ? (index <= 0 ? items.length - 1 : index - 1) : index === items.length - 1 ? 0 : index + 1;
      event.preventDefault();
      items[next].focus();
    };
    const keepInside = (event) => {
      if (node && !node.contains(event.target)) first();
    };
    node?.addEventListener("keydown", onKey);
    document.addEventListener("focusin", keepInside);
    return () => {
      node?.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", keepInside);
      if (opener && opener.isConnected && typeof opener.focus === "function") opener.focus();
    };
  }, [active]);
}

export function Keys({ binding }) {
  const parts = formatBinding(binding, isMac());
  return (
    <span className="shortcut-keys" aria-label={parts.join(" ")}>
      {parts.map((p, i) => (p === "then" ? <span key={i} className="then">then</span> : <kbd key={i}>{p}</kbd>))}
    </span>
  );
}

function Highlighted({ text, ranges }) {
  return highlightParts(text, ranges).map((part, i) => (part.match ? <mark key={i}>{part.text}</mark> : <React.Fragment key={i}>{part.text}</React.Fragment>));
}

// ARIA id references are space-separated lists: ids must have no spaces.
export const slug = (text) => "sg-" + String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// The keys of the last few items run from the palette, newest first. They are
// palette keys only ("lesson:01", "command:nav.next"), kept in this browser.
const RECENT_KEY = "icode.palette.recent";
const RECENT_MAX = 5;
function readRecent() {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(RECENT_KEY) || "[]");
    return Array.isArray(value) ? value.filter((key) => typeof key === "string" && key.length < 300).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
function remember(key) {
  try {
    globalThis.localStorage?.setItem(RECENT_KEY, JSON.stringify([key, ...readRecent().filter((k) => k !== key)].slice(0, RECENT_MAX)));
  } catch {
    // Storage can be full or blocked: the palette works without it.
  }
}

/**
 * items: [{ key, kind: "command"|"lesson"|"review"|"file", label, detail?,
 * keywords?, disabled?: string (the reason), binding?, run() }]
 */
export function CommandPalette({ items, onClose, onTextSearch }) {
  const [raw, setRaw] = useState("");
  // The highlighted row is kept by its key, so it stays on the same entry when the list is rebuilt while open (an
  // entry that becomes available joins Recent and shifts every row below it). New text, no key, or a key that is
  // gone: the first row.
  const [activeKey, setActiveKey] = useState(null);
  const dialog = useRef(null);
  const input = useRef(null);
  const list = useRef(null);
  const ids = useId();
  const recentKeys = useMemo(readRecent, []);
  useFocusTrap(dialog, true, input);
  const { kind, query } = parseQuery(raw);
  const groups = useMemo(() => {
    const pool = kind ? items.filter((i) => i.kind === kind) : items;
    const recent = raw.trim()
      ? []
      : recentKeys.map((key) => pool.find((i) => i.key === key)).filter((i) => i && !i.disabled).map((item) => ({ item, ranges: [] }));
    return groupResults(search(query, pool, query.trim() ? 50 : pool.length), recent, { cap: query.trim() ? Infinity : SECTION_CAP });
  }, [items, kind, query, raw, recentKeys]);
  // With no prefix and two or more characters, the last row searches the lesson text (the sidebar search).
  const textRow = onTextSearch && !kind && query.trim().length >= 2;
  const allGroups = useMemo(() => {
    if (!textRow) return groups;
    const text = query.trim();
    const item = { key: "text-search", kind: "text", label: "Search lesson text for “" + text + "”", detail: "Opens the search in the steps pane", run: () => onTextSearch(text) };
    return [...groups, { id: "text", label: "Lesson text", rows: [{ item, ranges: [] }], total: 1 }];
  }, [groups, textRow, query]);
  const results = useMemo(() => allGroups.flatMap((g) => g.rows), [allGroups]);
  const active = Math.max(0, results.findIndex((r) => r.item.key === activeKey));
  const setActive = (i) => setActiveKey(results[i]?.item.key ?? null);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [active, results]);
  const optionId = (i) => ids + "-option-" + i;
  function runAt(index) {
    const result = results[index];
    if (!result || result.item.disabled) return;
    if (result.item.kind !== "text") remember(result.item.key);
    onClose();
    // After the dialog has closed and focus is back on the opener, so that a
    // confirmation the command opens gets focus and the opener gets it back.
    setTimeout(() => result.item.run(), 0);
  }
  function onKeyDown(event) {
    const last = results.length - 1;
    const moves = { ArrowDown: active + 1, ArrowUp: active - 1, Home: 0, End: last, PageDown: active + 8, PageUp: active - 8 };
    // Home/End move the caret while there is text to edit.
    if ((event.key === "Home" || event.key === "End") && raw) return;
    if (event.key in moves) {
      event.preventDefault();
      setActive(Math.max(0, Math.min(last, moves[event.key])));
    } else if (event.key === "Enter") {
      event.preventDefault();
      runAt(active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  }
  const current = results[active]?.item;
  let index = 0;
  return (
    <div className="dialog-backdrop palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} className="dialog palette" role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={onKeyDown}>
        <input
          ref={input}
          className="palette-input"
          role="combobox"
          aria-expanded="true"
          aria-controls={ids + "-list"}
          aria-autocomplete="list"
          aria-activedescendant={results.length ? optionId(active) : undefined}
          aria-label="Search commands, lessons and files"
          aria-describedby={ids + "-hint"}
          placeholder="Search, or type > commands, # lessons, @ files"
          autoComplete="off"
          spellCheck="false"
          maxLength={200}
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value);
            setActiveKey(null);
          }}
        />
        <div ref={list} id={ids + "-list"} className="palette-list" role="listbox" aria-label="Results">
          {allGroups.map((group) => (
            <div key={group.id} className="palette-group" role="group" aria-labelledby={ids + "-group-" + group.id}>
              <div className="palette-group-label" aria-hidden="true">
                <span id={ids + "-group-" + group.id}>{group.label}</span>
                {group.total > group.rows.length && <span className="palette-group-count"> · {group.rows.length} of {group.total}</span>}
              </div>
              {group.rows.map(({ item, ranges }) => {
                const i = index++;
                const detail = item.disabled ? "Unavailable: " + item.disabled : item.detail;
                return (
                  <div
                    key={item.key}
                    id={optionId(i)}
                    role="option"
                    className="palette-option"
                    aria-selected={i === active}
                    aria-disabled={item.disabled ? "true" : undefined}
                    data-kind={item.kind}
                    title={item.disabled ? "Unavailable: " + item.disabled : undefined}
                    onMouseMove={() => setActive(i)}
                    onClick={() => runAt(i)}
                  >
                    <span className="label">
                      <Highlighted text={item.label} ranges={ranges} />
                    </span>
                    {detail ? <span className="detail">{detail}</span> : <span className="detail" aria-hidden="true" />}
                    {item.binding && <Keys binding={item.binding} />}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {!results.length && <p className="palette-empty">No results for “{query}”.</p>}
        <p id={ids + "-hint"} className="palette-footer">
          <span className="visually-hidden">Type &gt; for commands, # for lessons or @ for files.</span>
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>Enter</kbd> run
          </span>
          <span>
            <kbd>Esc</kbd> close
          </span>
          {groups.some((g) => g.total > g.rows.length) && (
            <span className="palette-more">Type to search all {groups.reduce((n, g) => n + (g.id === "recent" ? 0 : g.total), 0)}</span>
          )}
        </p>
        <p className="visually-hidden" aria-live="polite">
          {results.length} {results.length === 1 ? "result" : "results"}
        </p>
        <p className="visually-hidden" aria-live="polite">
          {current?.disabled ? current.label + ". Unavailable: " + current.disabled : ""}
        </p>
      </div>
    </div>
  );
}

export function ShortcutsDialog({ bindings, onClose, onTour, onReport, motion = "system", logoAnimation = true }) {
  // The hippo in the corner blinks when the dialog opens and when the pointer comes to it.
  const [cue, setCue] = useState({ kind: "blink", key: 0 });
  const nudge = () => setCue((c) => ({ kind: "blink", key: c.key + 1 }));
  const dialog = useRef(null);
  const close = useRef(null);
  useFocusTrap(dialog, true, close);
  const groups = new Map();
  for (const command of COMMANDS) {
    const list = bindings[command.id] || [];
    if (!list.length) continue;
    if (!groups.has(command.group)) groups.set(command.group, []);
    groups.get(command.group).push([command, list]);
  }
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialog}
        className="dialog shortcuts"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        onMouseEnter={nudge}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="page-head">
          <HippoLogo decorative className="hippo-mark" motion={motion} enabled={logoAnimation} cue={cue} />
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button ref={close} className="close-dialog" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="muted">
          Letter shortcuts work when focus is not in a text field. Every command is also in the palette, and you can change these keys in Preferences.
        </p>
        {onTour && (
          <p>
            <button className="link-button" onClick={onTour}>
              Start the tour
            </button>{" "}
            <span className="muted">A short walk through the lesson, your code, the tests and Compare.</span>
          </p>
        )}
        {onReport && (
          <p>
            <button className="link-button" data-ui="report-issue" onClick={onReport}>
              Report an issue
            </button>{" "}
            <span className="muted">Opens the course's issue form on GitHub, with this step filled in.</span>
          </p>
        )}
        <div className="shortcut-groups">
          {[...groups].map(([group, entries]) => (
            <section key={group} aria-labelledby={slug(group)}>
              <h3 id={slug(group)}>{group}</h3>
              <dl>
                {entries.map(([command, list]) => (
                  <React.Fragment key={command.id}>
                    <dt>
                      {list.map((b, i) => (
                        <React.Fragment key={b}>
                          {i > 0 && " or "}
                          <Keys binding={b} />
                        </React.Fragment>
                      ))}
                    </dt>
                    <dd>{command.label}</dd>
                  </React.Fragment>
                ))}
              </dl>
            </section>
          ))}
          {FIXED_SHORTCUTS.map((group) => (
            <section key={group.group} aria-labelledby={slug(group.group)}>
              <h3 id={slug(group.group)}>{group.group}</h3>
              <dl>
                {group.items.map(([keys, text]) => (
                  <React.Fragment key={keys + text}>
                    <dt>
                      <kbd>{keys}</kbd>
                    </dt>
                    <dd>{text}</dd>
                  </React.Fragment>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
