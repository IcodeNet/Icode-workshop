// Course navigation: the step header above the lesson and the step list in
// the sidebar. Each step appears once, as a compact row with its state;
// modules collapse and remember it; the arrow keys move through the list.
import React, { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { Badge, Icon, PageHeader, TipButton, shortBinding } from "./controls.jsx";
import { isChecked, useQuestionProgress } from "./questions.jsx";
import { stepNumber } from "./ux/step-numbers.js";

// ---------- per-step state, kept in this browser ----------
const STATE_KEY = "icode:step-state";
const COLLAPSED_KEY = "icode:collapsed-modules";
const listeners = new Set();
const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
let stepState = read(STATE_KEY, {});
let collapsed = read(COLLAPSED_KEY, []);
const emit = () => listeners.forEach((listener) => listener());
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
  emit();
};

export const stepStore = {
  /** Records what is known about a step: { visited, tests, questions }. */
  note(id, patch) {
    if (!id) return;
    const before = stepState[id] || {};
    if (Object.entries(patch).every(([k, v]) => before[k] === v)) return;
    stepState = { ...stepState, [id]: { ...before, ...patch } };
    write(STATE_KEY, stepState);
  },
  setCollapsed(moduleId, value) {
    const next = collapsed.filter((id) => id !== moduleId);
    if (value) next.push(moduleId);
    collapsed = next;
    write(COLLAPSED_KEY, collapsed);
  },
};
const subscribe = (listener) => (listeners.add(listener), () => listeners.delete(listener));
const useStepState = () => useSyncExternalStore(subscribe, () => stepState);
const useCollapsed = () => useSyncExternalStore(subscribe, () => collapsed);

/** Groups of a module: `exercises` when the course declares them, else one group. */
export const moduleGroups = (module) => module.exercises || [{ id: module.id, title: "", steps: module.steps || [] }];
export const moduleSteps = (module) => moduleGroups(module).flatMap((group) => group.steps);

const STATUS = {
  "not-started": "Not started",
  "in-progress": "In progress",
  "tests-passing": "Tests passing",
  "questions-done": "Questions done",
  complete: "Complete",
};
/** One state per step, from what this browser knows about it. */
function statusOf(id, { completed, state, progress }) {
  const s = state[id] || {};
  const saved = progress[id] || {};
  const answered = Object.values(saved).filter(isChecked).length;
  const questionsDone = s.questions > 0 && answered >= s.questions;
  const testsPassing = s.tests === "passing";
  if (completed.includes(id) || (testsPassing && (questionsDone || s.questions === 0))) return "complete";
  if (testsPassing) return "tests-passing";
  if (questionsDone) return "questions-done";
  if (s.visited || s.tests || answered) return "in-progress";
  return "not-started";
}

function StatusMark({ status }) {
  return <span className={"step-mark step-mark-" + status} aria-hidden="true" />;
}

// ---------- step header ----------
/**
 * The header above the lesson and the workbench: the step's place in its
 * module, its title (the page's one h1), test and question state, and
 * previous and next.
 */
export function StepHeader({ course, ids, selected, exercise, busy, bindings, onChoose, labels }) {
  const progress = useQuestionProgress();
  const state = useStepState();
  const questions = exercise.documents?.flatMap((doc) => doc.questions || []) || [];
  useEffect(() => {
    stepStore.note(selected, { visited: true, questions: questions.length });
  }, [selected, questions.length]);
  const module = (course?.modules || []).find((m) => moduleSteps(m).includes(selected));
  const steps = module ? moduleSteps(module) : ids;
  const index = ids.indexOf(selected);
  const tests = state[selected]?.tests || "not-run";
  const checked = questions.filter((q) => isChecked(progress[selected]?.[q.id])).length;
  const prev = index > 0 ? ids[index - 1] : null;
  const next = index >= 0 && index < ids.length - 1 ? ids[index + 1] : null;
  const testsLabel = tests === "not-run" ? "not run" : tests;
  return (
    <PageHeader
      className="heading step-heading"
      badges={
        <>
          <Badge className="step-position">
            Step {stepNumber(labels, selected)} · {module ? module.title + " · " : ""}{steps.indexOf(selected) + 1} of {steps.length}
          </Badge>
          {exercise.topic && <Badge tone="accent">{exercise.topic}</Badge>}
        </>
      }
      title={exercise.title}
      actions={
        <>
          <Badge className={"step-tests step-tests-" + tests} tone={tests === "passing" ? "success" : tests === "failing" ? "danger" : "neutral"}>
            Tests: {testsLabel}
          </Badge>
          {questions.length > 0 && (
            <Badge className={"step-questions" + (checked >= questions.length ? " done" : "")} tone={checked >= questions.length ? "success" : "neutral"}>
              Questions {checked}/{questions.length}
            </Badge>
          )}
          <TipButton iconOnly icon="chevron-left" label="Previous step" data-ui="previous-step" align="end" tip="Previous step" binding={shortBinding(bindings["nav.prev"])} disabled={busy || !prev} onClick={() => onChoose(prev)} />
          <TipButton iconOnly icon="chevron-right" label="Next step" data-ui="next-step" align="end" tip="Next step" binding={shortBinding(bindings["nav.next"])} disabled={busy || !next} onClick={() => onChoose(next)} />
        </>
      }
      description={exercise.description}
    />
  );
}

// ---------- sidebar step list ----------
/** Shows the full title as a tooltip only when the row cuts it short. */
function titleIfTruncated(event, title) {
  const row = event.currentTarget;
  const text = row.querySelector(".step-title");
  if (text) row.title = text.scrollHeight > text.clientHeight + 1 || text.scrollWidth > text.clientWidth + 1 ? title : "";
}

/** Rows and module toggles that are shown, in order, for the arrow keys. */
const visibleItems = (nav) => [...nav.querySelectorAll(".module-toggle, .exercise")].filter((el) => !el.closest("[hidden]"));

/**
 * The one source of step state for the sidebar: rows, module counts and the
 * course summary all read it.
 */
export function useStepStatuses(ids, completed) {
  const state = useStepState();
  const progress = useQuestionProgress();
  return Object.fromEntries(ids.map((id) => [id, statusOf(id, { completed, state, progress })]));
}

/** "N of M steps complete", counted from the same states as the rows. */
export function StepSummary({ ids, completed }) {
  const statuses = useStepStatuses(ids, completed);
  const done = ids.filter((id) => statuses[id] === "complete").length;
  return (
    <p className="course-progress">
      {done} of {ids.length} steps complete
    </p>
  );
}

export function StepList({ course, ids, catalog, completed, selected, busy, onChoose, labels }) {
  const closed = useCollapsed();
  const nav = useRef(null);
  const modules = course?.modules || [];
  const current = modules.find((m) => moduleSteps(m).includes(selected));
  // The current module opens whenever the step changes.
  useEffect(() => {
    if (current && closed.includes(current.id)) stepStore.setCollapsed(current.id, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, current?.id]);
  // The current step stays in view in the sidebar.
  useLayoutEffect(() => {
    nav.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: "nearest" });
  }, [selected, closed]);
  const title = (id) => catalog.find((item) => item.id === id)?.title || "Step " + stepNumber(labels, id);
  // One source for step state: the rows and the module counts both read it.
  const statuses = useStepStatuses(ids, completed);
  // Exactly one tab stop for the list: the current step, or its module's
  // header when that module is closed; with no current step, the first module.
  const stopModule = current || modules[0];
  const stopRow = current && !closed.includes(current.id) ? selected : !current && stopModule && !closed.includes(stopModule.id) ? moduleSteps(stopModule)[0] : null;

  function onKeyDown(event) {
    const items = visibleItems(nav.current);
    const at = items.indexOf(document.activeElement);
    if (at < 0) return;
    const el = items[at];
    const focus = (target) => {
      if (!target) return;
      event.preventDefault();
      target.focus();
    };
    const isToggle = el.classList.contains("module-toggle");
    const moduleId = el.closest("[data-module]")?.dataset.module;
    switch (event.key) {
      case "ArrowDown":
        return focus(items[at + 1]);
      case "ArrowUp":
        return focus(items[at - 1]);
      case "Home":
        return focus(items[0]);
      case "End":
        return focus(items.at(-1));
      case "ArrowLeft":
        event.preventDefault();
        if (isToggle) stepStore.setCollapsed(moduleId, true);
        else focus(el.closest("[data-module]")?.querySelector(".module-toggle"));
        return;
      case "ArrowRight":
        event.preventDefault();
        if (isToggle && el.getAttribute("aria-expanded") === "false") stepStore.setCollapsed(moduleId, false);
        else if (isToggle) focus(items[at + 1]);
        return;
    }
  }

  return (
    <nav className="step-list" aria-label="Steps" ref={nav} onKeyDown={onKeyDown}>
      {modules.map((module) => {
        const steps = moduleSteps(module);
        const open = !closed.includes(module.id);
        const done = steps.filter((id) => statuses[id] === "complete").length;
        return (
          <section key={module.id} className="course-module" data-module={module.id}>
            <h3>
              <button
                type="button"
                className="module-toggle"
                tabIndex={!stopRow && module === stopModule ? 0 : -1}
                aria-expanded={open}
                aria-controls={"module-steps-" + module.id}
                onClick={() => stepStore.setCollapsed(module.id, open)}
              >
                <Icon name={open ? "expand" : "chevron-right"} />
                <span className="module-title">{module.title}</span>
                <span className="module-progress">
                  <span aria-hidden="true">{done}/{steps.length}</span>
                  <span className="visually-hidden">, {done} of {steps.length} complete</span>
                </span>
              </button>
            </h3>
            <div id={"module-steps-" + module.id} hidden={!open}>
              {moduleGroups(module).map((group) => {
                // A group label only when it adds something: two or more steps.
                const label = group.title && group.steps.length > 1 ? group.title : "";
                return (
                  <div key={group.id} className="exercise-group">
                    {label && <h4>{label}</h4>}
                    {group.steps.map((id) => {
                      const status = statuses[id];
                      return (
                        <button
                          type="button"
                          key={id}
                          disabled={busy}
                          tabIndex={id === stopRow ? 0 : -1}
                          className={id === selected ? "exercise active" : "exercise"}
                          aria-current={id === selected ? "step" : undefined}
                          onPointerEnter={(event) => titleIfTruncated(event, title(id))}
                          onFocus={(event) => titleIfTruncated(event, title(id))}
                          onClick={() => onChoose(id)}
                        >
                          <span className="number">{stepNumber(labels, id)}</span>
                          <span className="step-title">{title(id)}</span>
                          <StatusMark status={status} />
                          <span className="visually-hidden">, {STATUS[status]}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </nav>
  );
}

/** Next incomplete and export progress, as icon buttons in the sidebar header. */
export function StepListActions({ ids, completed, busy, bindings, onChoose }) {
  const next = ids.find((id) => !completed.includes(id));
  return (
    <span className="step-list-actions">
      <TipButton
        iconOnly
        icon="skip"
        label="Next incomplete step"
        data-ui="next-incomplete"
        align="end"
        tip={next ? "Next incomplete step" : "Every step is complete"}
        binding={shortBinding(bindings["nav.incomplete"])}
        disabled={busy || !next}
        onClick={() => onChoose(next)}
      />
      <span className="tip-host" data-align="end">
        <a className="icon-button" data-ui="export-progress" href="/api/progress" download="workshop-progress.json" aria-label="Export progress" aria-describedby="export-progress-tip">
          <Icon name="download" />
        </a>
        <span role="tooltip" id="export-progress-tip" className="tooltip">
          Download your progress as JSON
        </span>
      </span>
    </span>
  );
}
