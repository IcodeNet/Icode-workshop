// Pane layout model, shared by the preference schema (validation) and the UI.
//
// The lesson view has four panes: Steps (the course sidebar), Lesson,
// Workbench (editor) and Output (the drawer under the editor). Sizes are
// fractions, not pixels, so a layout survives a window resize; the UI clamps
// them to each pane's minimum size. A layout is kept per viewport class.

export const VIEWPORT_CLASSES = ["narrow", "laptop", "wide"];
export const PANES = ["steps", "lesson", "workbench", "output"];
export const MAXIMISABLE = ["lesson", "workbench", "output"];
export const PANE_LABELS = { steps: "Steps", lesson: "Lesson", workbench: "Workbench", output: "Output" };

/** Below `narrow` the lesson and the workbench stack; from `wide` the steps pane gets more room. */
export const BREAKPOINTS = { narrow: 900, wide: 1500 };
export function viewportClass(width) {
  if (width < BREAKPOINTS.narrow) return "narrow";
  return width >= BREAKPOINTS.wide ? "wide" : "laptop";
}

/** Minimum sizes in CSS pixels. */
export const MIN = { steps: 180, stepsMax: 400, lesson: 320, workbench: 420, editor: 160, output: 120, stackedLesson: 120, stackedWork: 160 };

// steps: share of the shell width; lesson: share of the lesson + workbench
// width (height when stacked); editor: share of the workbench height.
export const RANGES = { steps: [0.08, 0.5], lesson: [0.1, 0.9], editor: [0.1, 0.95] };

export const DEFAULT_LAYOUTS = Object.freeze({
  narrow: Object.freeze({ steps: 0.3, lesson: 0.5, editor: 0.6, collapsed: Object.freeze(["steps"]) }),
  laptop: Object.freeze({ steps: 0.17, lesson: 0.42, editor: 0.58, collapsed: Object.freeze([]) }),
  wide: Object.freeze({ steps: 0.16, lesson: 0.4, editor: 0.6, collapsed: Object.freeze([]) }),
});

const plain = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const fail = (what) => {
  throw new Error("Invalid preferences: layout" + (what ? "." + what : ""));
};

/** Validate one viewport class entry. Keys may be partial; unknown keys and out-of-range values are refused. */
export function validateLayoutEntry(entry, where) {
  if (!plain(entry)) fail(where);
  const out = {};
  for (const key of Reflect.ownKeys(entry)) {
    if (typeof key !== "string") fail(where);
    const value = entry[key];
    if (Object.hasOwn(RANGES, key)) {
      const [lo, hi] = RANGES[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value < lo || value > hi) fail(where + "." + key);
      out[key] = Math.round(value * 10000) / 10000;
    } else if (key === "collapsed") {
      if (!Array.isArray(value) || value.length > PANES.length || !value.every((v) => PANES.includes(v))) fail(where + ".collapsed");
      out.collapsed = PANES.filter((p) => value.includes(p));
    } else fail(where);
  }
  return out;
}

/** Validate the whole `layout` preference: an object keyed by viewport class. */
export function validateLayout(value) {
  if (!plain(value)) fail("");
  const out = {};
  for (const key of Reflect.ownKeys(value)) {
    if (!VIEWPORT_CLASSES.includes(key)) fail("");
    out[key] = validateLayoutEntry(value[key], key);
  }
  return out;
}

/** The layout to show for a viewport class: the stored entry over the defaults. */
export function resolveLayout(vclass, stored) {
  const base = DEFAULT_LAYOUTS[vclass] ?? DEFAULT_LAYOUTS.laptop;
  let entry = {};
  try {
    entry = stored === undefined ? {} : validateLayoutEntry(stored, vclass);
  } catch {
    entry = {};
  }
  const layout = { ...base, ...entry, collapsed: [...(entry.collapsed ?? base.collapsed)] };
  // The lesson and the workbench are never both collapsed.
  if (layout.collapsed.includes("lesson") && layout.collapsed.includes("workbench"))
    layout.collapsed = layout.collapsed.filter((p) => p !== "workbench");
  return layout;
}

/** Collapse or expand a pane; collapsing the lesson or the workbench expands the other. */
export function toggleCollapsed(collapsed, pane, value = !collapsed.includes(pane)) {
  let next = collapsed.filter((p) => p !== pane);
  if (value) {
    next.push(pane);
    if (pane === "lesson") next = next.filter((p) => p !== "workbench");
    if (pane === "workbench") next = next.filter((p) => p !== "lesson");
  }
  return PANES.filter((p) => next.includes(p));
}

export const clamp = (value, lo, hi) => Math.min(Math.max(value, lo), Math.max(lo, hi));

/** Keep a stored fraction inside its schema range. */
export const clampFraction = (key, value) => clamp(value, RANGES[key][0], RANGES[key][1]);
