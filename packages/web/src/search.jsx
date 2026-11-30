// UI: the sidebar search over lesson text. The server builds the index (search.mjs) from the rendered
// lessons of the active track, so answers and explanations of check questions are never searched. This
// component only asks GET /api/search and lists what comes back: a combobox with a listbox of results
// (step number, title, snippet with the matched words marked), a live count and, when nothing matches,
// a way to report the gap.
import React, { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { goToHeading } from "./content.jsx";
import { stepNumber } from "./ux/step-numbers.js";

const DEBOUNCE_MS = 150;
export const MIN_QUERY = 2;

/** Split `text` at the `[start, end)` ranges into plain and marked parts. */
export function markParts(text, ranges = []) {
  const parts = [];
  let at = 0;
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (start < at || end <= start || end > text.length) continue;
    if (start > at) parts.push({ text: text.slice(at, start), match: false });
    parts.push({ text: text.slice(start, end), match: true });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false });
  return parts;
}

/**
 * Scroll the lesson pane to a search result once its lesson is on screen: the matching section's heading
 * when the result has one, otherwise the first element whose text holds the first search word, and moves
 * focus there. It waits for the lesson to render (up to `timeout` ms) and gives up quietly.
 */
export function revealMatch({ anchor, terms = [] }, { root = () => document.querySelector("#pane-lesson"), timeout = 3000 } = {}) {
  const started = Date.now();
  const find = () => {
    const container = root();
    if (!container) return null;
    if (anchor) {
      const target = [...container.querySelectorAll(".lesson-html [id]")].find((el) => el.id === anchor);
      if (target) return target;
    }
    const word = terms[0];
    if (!word) return null;
    for (const html of container.querySelectorAll(".lesson-html")) {
      const walker = document.createTreeWalker(html, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode())
        if (node.nodeValue.toLowerCase().includes(word) && node.parentElement?.offsetParent !== null) return node.parentElement;
    }
    return null;
  };
  return new Promise((resolve) => {
    const tick = () => {
      const target = find();
      if (target) {
        // After the new view's own scroll reset (useScrollRestore), which runs in the next frames: the same
        // scroll and focus as a table of contents link, applied again if that reset came later still.
        const go = () => goToHeading(target);
        requestAnimationFrame(() => requestAnimationFrame(go));
        setTimeout(() => {
          const pane = target.closest("[data-scroll-pane]")?.getBoundingClientRect();
          const box = target.getBoundingClientRect();
          if (pane && (box.bottom < pane.top || box.top > pane.bottom)) go();
        }, 400);
        target.setAttribute("data-search-match", "");
        setTimeout(() => target.removeAttribute("data-search-match"), 2000);
        return resolve(target);
      }
      if (Date.now() - started > timeout) return resolve(null);
      setTimeout(tick, 50);
    };
    tick();
  });
}

/**
 * The search field. `api(path)` fetches JSON; `labels` gives step numbers; `onOpen(result, terms)` opens
 * a result; `onReport` (optional) opens Report an issue. The ref has `focus(text?)`.
 */
export const LessonSearch = forwardRef(function LessonSearch({ api, labels, onOpen, onReport, disabled = false }, ref) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(null);
  const [active, setActive] = useState(0);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const input = useRef(null);
  const ids = useId();
  const latest = useRef(0);
  useImperativeHandle(ref, () => ({
    focus(text) {
      if (typeof text === "string") setQuery(text);
      setOpen(true);
      input.current?.focus();
      input.current?.select();
    },
  }));
  const trimmed = query.trim();
  useEffect(() => {
    setActive(0);
    if (trimmed.length < MIN_QUERY) {
      setFound(null);
      setError("");
      return;
    }
    const ticket = ++latest.current;
    const timer = setTimeout(async () => {
      try {
        const data = await api("/search?q=" + encodeURIComponent(trimmed));
        if (ticket === latest.current) (setFound(data), setError(""));
      } catch {
        if (ticket === latest.current) (setFound(null), setError("Search is not available right now."));
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [trimmed]);
  const results = found?.results || [];
  const shown = open && trimmed.length >= MIN_QUERY;
  const optionId = (i) => ids + "-result-" + i;
  function openAt(index) {
    const result = results[index];
    if (!result || disabled) return;
    setOpen(false);
    onOpen(result, found.terms);
  }
  function onKeyDown(event) {
    const last = results.length - 1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (last >= 0) setActive((a) => (event.key === "ArrowDown" ? (a >= last ? 0 : a + 1) : a <= 0 ? last : a - 1));
    } else if (event.key === "Enter") {
      if (!shown) return;
      event.preventDefault();
      openAt(active);
    } else if (event.key === "Escape") {
      if (!query && !open) return;
      event.preventDefault();
      event.stopPropagation();
      if (open && shown) setOpen(false);
      else setQuery("");
    }
  }
  const status = !shown ? "" : error ? error : !found ? "Searching" : found.total === 0 ? "No results" : found.total === 1 ? "1 result" : found.total > results.length ? found.total + " results, showing the first " + results.length : found.total + " results";
  return (
    <div className="lesson-search" role="search" aria-label="Lesson text">
      <label htmlFor={ids + "-input"} className="visually-hidden">
        Search lesson text
      </label>
      <input
        ref={input}
        id={ids + "-input"}
        className="lesson-search-input"
        type="search"
        role="combobox"
        aria-expanded={shown && results.length > 0 ? "true" : "false"}
        aria-controls={ids + "-list"}
        aria-autocomplete="list"
        aria-activedescendant={shown && results.length ? optionId(active) : undefined}
        aria-describedby={ids + "-status"}
        aria-keyshortcuts="/"
        placeholder="Search lessons  /"
        autoComplete="off"
        spellCheck="false"
        maxLength={100}
        value={query}
        onChange={(e) => (setQuery(e.target.value), setOpen(true))}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        data-ui="lesson-search"
      />
      <ul id={ids + "-list"} className="lesson-search-results" role="listbox" aria-label="Search results" hidden={!shown || !results.length}>
        {shown &&
          results.map((result, i) => (
            <li
              key={result.id + "#" + (result.anchor || "")}
              id={optionId(i)}
              role="option"
              className="lesson-search-result"
              aria-selected={i === active}
              onMouseMove={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => openAt(i)}
            >
              <span className="lesson-search-title">
                {result.kind === "lesson" && <span className="lesson-search-number">{stepNumber(labels, result.step)}</span>}
                <span>{result.title}</span>
              </span>
              {result.heading && <span className="lesson-search-heading">{result.heading}</span>}
              {result.snippet && (
                <span className="lesson-search-snippet">
                  {markParts(result.snippet, result.highlights).map((part, j) => (part.match ? <mark key={j}>{part.text}</mark> : <React.Fragment key={j}>{part.text}</React.Fragment>))}
                </span>
              )}
            </li>
          ))}
      </ul>
      <p id={ids + "-status"} className={shown && status ? "lesson-search-status" : "visually-hidden"} role="status" aria-live="polite">
        {status}
      </p>
      {shown && found && found.total === 0 && onReport && (
        <p className="lesson-search-empty">
          Expected to find this?{" "}
          <button type="button" className="link-button" onClick={onReport} data-ui="search-report">
            Report an issue
          </button>
        </p>
      )}
    </div>
  );
});
