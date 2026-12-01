// The layout Compare opens in (diff.jsx): the learner's choice when there is
// one, otherwise one that fits the pane.

/** Below this pane width (px) side by side leaves too little room per side, so Compare opens unified. */
export const NARROW_DIFF_WIDTH = 700;

/** A stored preference or a diff link's view as a layout choice: "split", "unified" or null (no choice). */
export const layoutChoice = (value) => (value === "split" || value === "unified" ? value : null);

/**
 * The layout Compare shows: the learner's choice ("split" or "unified") when
 * there is one, otherwise unified in a narrow pane and side by side in a wide
 * one. An unmeasured pane (width 0) counts as wide.
 */
export function diffLayout(choice, width) {
  const chosen = layoutChoice(choice);
  if (chosen) return chosen;
  return width > 0 && width < NARROW_DIFF_WIDTH ? "unified" : "split";
}
