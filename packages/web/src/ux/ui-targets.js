// UI references: the stable ids lesson authors use to point at the
// workshop's controls, written as a link `[Run tests](ui:run-tests)`. In
// another Markdown renderer the link reads as its text; in the workshop it
// reveals the control (opening its pane or tab first), scrolls it into view,
// highlights it briefly and moves focus to it.
//
// Each target names where it lives:
//   pane:  the pane to open first (steps, lesson, workbench, output)
//   view:  the code view to select (playground, problem, solution, diff)
//   panel: the output panel to select
//   selector: how to find it when it carries no data-ui attribute
//   absent: what the learner reads when it is not on the page
//   disabled: what the learner reads when it is on the page but disabled
// `auto: true` marks labels that are specific enough to link automatically
// when a lesson writes them in bold (see the course setting uiReferences).

export const UI_TARGETS = [
  { id: "run-tests", label: "Run tests", pane: "workbench", auto: true, absent: "Run tests is shown on steps that have tests." },
  { id: "your-code", label: "Your code", pane: "workbench", auto: true, absent: "Open a step to see your code." },
  { id: "starter", label: "Starter", pane: "workbench", auto: true, absent: "Open a step to see its starter." },
  { id: "solution", label: "Solution", pane: "workbench", auto: true, absent: "Open a step to see its solution." },
  { id: "compare", label: "Compare", pane: "workbench", auto: true, absent: "Open a step to compare its code." },
  { id: "save", label: "Save", pane: "workbench", view: "playground", absent: "Save is shown with Your code.", disabled: "Nothing to save: your code matches your course folder." },
  { id: "reset", label: "Reset your code to the starter", pane: "workbench", view: "problem", auto: true, absent: "Reset is shown with the Starter." },
  { id: "replace-with-solution", label: "Replace your code with the solution", pane: "workbench", view: "solution", auto: true, absent: "This is shown with the Solution." },
  { id: "more-actions", label: "More actions", pane: "workbench", auto: true },
  { id: "what-to-do", label: "What to do", pane: "workbench", selector: ".task-strip", auto: true },
  { id: "test-results", label: "Test results", pane: "output", panel: "tests", auto: true },
  { id: "console", label: "Console", pane: "output", panel: "console" },
  { id: "preview", label: "Preview", pane: "output", panel: "preview" },
  { id: "tools", label: "Tools", pane: "output", panel: "tools" },
  { id: "actions", label: "Actions", pane: "output", panel: "actions", auto: true },
  { id: "processes", label: "Processes", pane: "output", panel: "processes" },
  { id: "saved", label: "Saved", pane: "output", panel: "saved" },
  { id: "tutor", label: "Tutor", pane: "output", panel: "tutor" },
  { id: "cost-banner", label: "cost banner", auto: true, absent: "The cost banner appears here while course resources are running and cost money. Nothing is running now." },
  { id: "step-header", label: "step header", selector: ".step-heading", absent: "Open a step to see its header." },
  { id: "next-step", label: "Next step", auto: true, absent: "This is the last step.", disabled: "This is the last step." },
  { id: "previous-step", label: "Previous step", auto: true, absent: "This is the first step.", disabled: "This is the first step." },
  { id: "steps", label: "Steps", pane: "steps", selector: "#pane-steps .step-list" },
  { id: "next-incomplete", label: "Next incomplete step", pane: "steps", auto: true },
  { id: "export-progress", label: "Export progress", pane: "steps", auto: true },
  { id: "lesson", label: "Lesson", pane: "lesson", selector: "#pane-lesson" },
  { id: "check-questions", label: "Check questions", pane: "lesson", selector: ".lesson-panel .check-question", auto: true, absent: "This lesson has no check questions." },
  { id: "palette", label: "Commands", auto: true },
  { id: "shortcuts", label: "Shortcuts", auto: true },
  { id: "preferences", label: "Preferences", pane: "steps", auto: true },
];

export const UI_TARGET_IDS = new Set(UI_TARGETS.map((t) => t.id));
export const uiTarget = (id) => UI_TARGETS.find((t) => t.id === id);

/** Bold text that links itself: exact label → id, for `auto` targets only. */
export const AUTO_LINK_LABELS = new Map(UI_TARGETS.filter((t) => t.auto).map((t) => [t.label, t.id]));

/** The id in a `ui:` href, or null when the href is not a UI reference. */
export function uiHref(href) {
  const match = /^ui:([a-z0-9-]{1,40})$/.exec(String(href ?? "").trim());
  return match ? match[1] : null;
}
