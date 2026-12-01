// Shared controls: the one select component, and links that leave the
// workshop. Every dropdown and every new-tab link in the UI uses these, so
// geometry, contrast and the "opens in a new tab" hint are the same everywhere.
import Markdown from "react-markdown";
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Keys, isMac } from "./palette.jsx";
import { formatBinding } from "./ux/shortcuts.js";

// ---------- icons ----------
// One small set: 16 px grid, 1.5 px round strokes, drawn in the text colour.
const ICONS = {
  warning: "M8 2.5l6 10.5H2z M8 6.75v2.75 M8 11.25h.01",
  command: "M5.5 5.5h5v5h-5z M5.5 5.5H4A1.5 1.5 0 1 1 5.5 4z M10.5 5.5V4A1.5 1.5 0 1 1 12 5.5z M10.5 10.5H12a1.5 1.5 0 1 1-1.5 1.5z M5.5 10.5V12A1.5 1.5 0 1 1 4 10.5z",
  keyboard: "M3 4h10a1.5 1.5 0 0 1 1.5 1.5v5A1.5 1.5 0 0 1 13 12H3a1.5 1.5 0 0 1-1.5-1.5v-5A1.5 1.5 0 0 1 3 4z M4.25 6.75h.01 M6.75 6.75h.01 M9.25 6.75h.01 M11.75 6.75h.01 M4.25 9.25h.01 M11.75 9.25h.01 M6.5 9.25h3",
  layers: "M8 2.5l5.5 3L8 8.5l-5.5-3z M2.5 8.5L8 11.5l5.5-3 M2.5 11L8 14l5.5-3",
  report: "M3.5 14V2.5 M3.5 3h8l-1.5 2.75L11.5 8.5h-8",
  sections: "M2.5 4h.01 M5.5 4h8 M2.5 8h.01 M5.5 8h8 M2.5 12h.01 M5.5 12h8",
  expand: "M4 6l4 4 4-4",
  "expand-all": "M4 3.5l4 4 4-4 M4 8.5l4 4 4-4",
  "collapse-all": "M4 7.5l4-4 4 4 M4 12.5l4-4 4 4",
  "chevron-left": "M10 4L6 8l4 4",
  "chevron-right": "M6 4l4 4-4 4",
  "chevron-up": "M4 10l4-4 4 4",
  maximise: "M3 6.5V3h3.5 M9.5 3H13v3.5 M13 9.5V13H9.5 M6.5 13H3V9.5",
  more: "M3.5 8h.01 M8 8h.01 M12.5 8h.01",
  restore: "M6.5 3v3.5H3 M13 6.5H9.5V3 M9.5 13V9.5H13 M3 9.5h3.5V13",
  skip: "M3.5 4l5 4-5 4z M12.5 4v8",
  download: "M8 2.5v8 M4.5 7L8 10.5 11.5 7 M3 13.5h10",
};
export function Icon({ name }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** The shortest of a command's bindings, for a tooltip. */
export const shortBinding = (list) => [...(list || [])].sort((a, b) => a.split(/[+ ]/).length - b.split(/[+ ]/).length)[0] || "";

/**
 * A button with a tooltip that says what it does and shows its shortcut, on
 * hover and on keyboard focus. With `iconOnly` the label is the accessible
 * name; otherwise it is the visible text. Escape hides the tooltip.
 */
export function TipButton({ icon, label, tip, binding, iconOnly = false, align = "center", className = "", children, ...props }) {
  const id = useId();
  const [dismissed, setDismissed] = useState(false);
  const show = () => setDismissed(false);
  return (
    <span
      className={"tip-host" + (dismissed ? " tip-dismissed" : "")}
      data-align={align}
      onMouseLeave={show}
      onBlur={show}
      onKeyDown={(event) => event.key === "Escape" && setDismissed(true)}
    >
      <button {...props} className={((iconOnly ? "icon-button " : "") + className).trim()} aria-label={iconOnly ? label : undefined} aria-describedby={id}>
        {icon && <Icon name={icon} />}
        {!iconOnly && <span>{children ?? label}</span>}
      </button>
      <span role="tooltip" id={id} className="tooltip">
        {tip}
        {binding && <Keys binding={binding} />}
      </span>
    </span>
  );
}

/**
 * Gives one control a tooltip: what it does, whether it changes anything, and
 * its shortcut. The text is the control's accessible description (a hidden
 * element named by aria-describedby); TipLayer shows it on hover and focus.
 */
export function Tip({ text, binding, children }) {
  const id = useId();
  const child = React.Children.only(children);
  const keys = binding ? formatBinding(binding, isMac()).join(" ") : "";
  const describedBy = [child.props["aria-describedby"], id].filter(Boolean).join(" ");
  return (
    <>
      {React.cloneElement(child, { "aria-describedby": describedBy, "data-tip": id })}
      <span hidden id={id}>
        {text}
        {keys ? " Shortcut: " + keys + "." : ""}
      </span>
    </>
  );
}

/**
 * One floating tooltip for every Tip on the page: shown on hover and on
 * keyboard focus, hidden on Escape, scroll and leave. It is visual only; the
 * same words are already the control's description.
 */
export function TipLayer() {
  const [tip, setTip] = useState(null);
  const box = useRef(null);
  useEffect(() => {
    const host = document;
    let current = null;
    const show = (el) => {
      const text = document.getElementById(el.getAttribute("data-tip"))?.textContent;
      if (!text) return;
      current = el;
      const r = el.getBoundingClientRect();
      setTip({ text, top: r.bottom, above: r.top, left: r.left, width: r.width });
    };
    const hide = () => {
      current = null;
      setTip(null);
    };
    const over = (event) => {
      const el = event.target.closest?.("[data-tip]");
      if (el && el !== current) show(el);
    };
    const out = (event) => {
      if (!current || current.contains(event.relatedTarget)) return;
      if (current === document.activeElement && current.matches(":focus-visible")) return;
      hide();
    };
    const focus = (event) => {
      const el = event.target.closest?.("[data-tip]");
      el ? show(el) : hide();
    };
    const key = (event) => event.key === "Escape" && current && hide();
    host.addEventListener("pointerover", over);
    host.addEventListener("pointerout", out);
    host.addEventListener("focusin", focus);
    host.addEventListener("focusout", hide);
    host.addEventListener("click", hide);
    host.addEventListener("keydown", key);
    window.addEventListener("scroll", hide, true);
    return () => {
      host.removeEventListener("pointerover", over);
      host.removeEventListener("pointerout", out);
      host.removeEventListener("focusin", focus);
      host.removeEventListener("focusout", hide);
      host.removeEventListener("click", hide);
      host.removeEventListener("keydown", key);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);
  // Below the control when it fits, otherwise above; always inside the window.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !tip) return;
    const { width, height } = el.getBoundingClientRect();
    const left = Math.min(Math.max(8, tip.left + tip.width / 2 - width / 2), window.innerWidth - width - 8);
    const top = tip.top + 4 + height > window.innerHeight - 8 ? tip.above - 4 - height : tip.top + 4;
    el.style.left = left + "px";
    el.style.top = top + "px";
  }, [tip]);
  if (!tip) return null;
  return (
    <div ref={box} className="tooltip tip-layer" aria-hidden="true">
      {tip.text}
    </div>
  );
}

/**
 * The workshop's dropdown: a native select with the control height, padding
 * and inset arrow shared with buttons (styles: ".select").
 */
export function Select({ className = "", children, ...props }) {
  return (
    <span className={"select" + (className ? " " + className : "")}>
      <select {...props}>{children}</select>
      <span className="select-arrow" aria-hidden="true" />
    </span>
  );
}

// ---------- base components (styles: components.css) ----------
export const BUTTON_VARIANTS = ["primary", "secondary", "ghost", "danger", "icon"];

/**
 * The workshop's button. `variant` is one of BUTTON_VARIANTS; `compact` is
 * the 28 px size; `loading` keeps the label for assistive technology, shows
 * a spinner and disables the button. An icon variant needs a `label`, which
 * becomes its accessible name and tooltip.
 */
export function Button({ variant = "secondary", compact = false, loading = false, icon, label, className = "", disabled, type = "button", children, ...props }) {
  const classes = [variant === "icon" ? "icon-button" : variant === "secondary" ? "" : variant, compact ? "compact" : "", className].filter(Boolean).join(" ");
  return (
    <button
      {...props}
      type={type}
      className={classes || undefined}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-label={variant === "icon" ? label : props["aria-label"]}
      title={variant === "icon" ? props.title ?? label : props.title}
    >
      {icon && <Icon name={icon} />}
      {variant !== "icon" && (children ?? label)}
    </button>
  );
}

/**
 * A tab in a tab row (role="tab"); `selected` marks the current one. Only the
 * selected tab is a Tab stop; TabList moves between tabs with the arrow keys.
 */
export function Tab({ selected = false, className = "", children, ...props }) {
  return (
    <button {...props} type="button" role="tab" aria-selected={selected} tabIndex={selected ? 0 : -1} className={("tab " + (selected ? "selected " : "") + className).trim()}>
      {children}
    </button>
  );
}

const enabledTabs = (list) => [...list.querySelectorAll('[role="tab"]')].filter((t) => !t.disabled);

/**
 * A row of Tabs with one Tab stop (roving tabindex). Left and Right move to
 * the previous and next tab and open it, Home and End go to the first and
 * last. If no tab is selected, the first one takes the Tab stop.
 */
export function TabList({ children, className = "tabs", ...props }) {
  const list = useRef(null);
  useLayoutEffect(() => {
    const tabs = enabledTabs(list.current);
    if (tabs.length && !tabs.some((t) => t.tabIndex === 0)) tabs[0].tabIndex = 0;
  });
  return (
    <div
      {...props}
      ref={list}
      className={className}
      role="tablist"
      onKeyDown={(event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const tabs = enabledTabs(list.current);
        const at = tabs.indexOf(event.target.closest('[role="tab"]'));
        if (at < 0) return;
        const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: tabs.length - 1 }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        const tab = tabs[(to + tabs.length) % tabs.length];
        tab.focus();
        tab.click();
      }}
    >
      {children}
    </div>
  );
}

/**
 * The end of a tab row that scrolls sideways (`row` holds the TabList). While
 * tabs are out of view, a button says how many and names them, and scrolls
 * them into view; while every tab fits, it renders nothing.
 */
export function TabOverflow({ row, noun = "tabs" }) {
  const [out, setOut] = useState({ side: "", names: [] });
  useLayoutEffect(() => {
    const list = row.current?.querySelector('[role="tablist"]');
    if (!list) return;
    const measure = () => {
      const box = list.getBoundingClientRect();
      const tabs = [...list.querySelectorAll('[role="tab"]')];
      const name = (tab) => tab.textContent.trim();
      const after = tabs.filter((tab) => tab.getBoundingClientRect().right > box.right + 1).map(name);
      const before = tabs.filter((tab) => tab.getBoundingClientRect().left < box.left - 1).map(name);
      const next = after.length ? { side: "after", names: after } : before.length ? { side: "before", names: before } : { side: "", names: [] };
      setOut((prev) => (prev.side === next.side && prev.names.join("|") === next.names.join("|") ? prev : next));
      // The row fades out at the side where tabs continue, so a cut tab reads as "more this way".
      row.current.dataset.overflow = [after.length ? "after" : "", before.length ? "before" : ""].join(" ").trim();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    for (const tab of list.querySelectorAll('[role="tab"]')) observer.observe(tab);
    list.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", measure);
    };
  }, [row]);
  if (!out.side) return null;
  const count = out.names.length;
  const words = count + " more " + noun + ": " + out.names.join(", ");
  return (
    <Tip text={"Scrolls the row to " + out.names.join(", ") + ". Changes nothing."}>
      <Button
        compact
        variant="ghost"
        className="tab-overflow"
        icon={out.side === "after" ? "chevron-right" : "chevron-left"}
        aria-label={"Show " + words}
        data-overflow={out.side}
        onClick={() => {
          const list = row.current?.querySelector('[role="tablist"]');
          if (list) list.scrollLeft = out.side === "after" ? list.scrollWidth : 0;
        }}
      >
        {count + " more"}
      </Button>
    </Tip>
  );
}

/** A short label with a tone: neutral, accent, info, success, warning or danger. */
export function Badge({ tone = "neutral", className = "", children, ...props }) {
  return (
    <span {...props} className={("badge " + className).trim()} data-tone={tone}>
      {children}
    </span>
  );
}

/** A bordered surface. `as` picks the element (section, article, div). */
export function Card({ as: Tag = "div", className = "", children, ...props }) {
  return (
    <Tag {...props} className={("card " + className).trim()}>
      {children}
    </Tag>
  );
}

/**
 * The header at the top of every page: badges and title on one row, actions
 * aligned with them on the right, an optional description, and the
 * --page-header-gap below it.
 */
export function PageHeader({ title, titleId, titleRef, badges, actions, description, children, className = "" }) {
  return (
    <div className={("page-header " + className).trim()}>
      <div className="page-header-main">
        {badges}
        {title != null && (
          <h1 id={titleId} ref={titleRef} tabIndex={titleRef ? -1 : undefined}>
            {title}
          </h1>
        )}
      </div>
      {actions && <div className="page-header-actions">{actions}</div>}
      {description && <p className="page-header-description">{description}</p>}
      {children}
    </div>
  );
}

/** Same wording as the lesson sanitiser (markdown.mjs, NEW_TAB_HINT). */
export const NEW_TAB_HINT = " (opens in a new tab)";

/** True for an http(s) URL on another origin than the workshop page. */
export function isExternalHref(href) {
  if (typeof href !== "string" || !href) return false;
  try {
    const url = new URL(href, window.location.href);
    return /^https?:$/.test(url.protocol) && url.origin !== window.location.origin;
  } catch {
    return false;
  }
}

/**
 * A link that opens a new tab, so the workshop page stays where it is. The
 * hint is visually hidden text inside the link, part of its accessible name;
 * the arrow drawn by the stylesheet is decorative.
 */
export function ExternalLink({ href, children, className = "", rel = "noopener noreferrer", hint = true, ...rest }) {
  return (
    <a {...rest} href={href} target="_blank" rel={rel} className={("external-link " + className).trim()}>
      {children}
      {hint && <span className="visually-hidden new-tab-hint">{NEW_TAB_HINT}</span>}
    </a>
  );
}

const proseComponents = {
  a({ node, href, children, ...props }) {
    return isExternalHref(href) ? (
      <ExternalLink href={href} rel="noopener noreferrer nofollow">
        {children}
      </ExternalLink>
    ) : (
      <a {...props} href={href}>
        {children}
      </a>
    );
  },
};
/** Markdown rendered in the page (tutor answers, transcripts, plain lessons). */
export function Prose({ children }) {
  return <Markdown components={proseComponents}>{children}</Markdown>;
}
