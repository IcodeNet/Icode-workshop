// Course navigation: the step header above the lesson and the step list in
// the sidebar and on the course home page. Each step appears once, as a
// compact row with its state; modules are disclosure sections that start
// closed, except the one holding the current step, and the learner's choices
// are kept in the course's preferences; the arrow keys move through the list.
import React, { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { Badge, Icon, PageHeader, TipButton, shortBinding } from "./controls.jsx";
import { isChecked, useQuestionProgress } from "./questions.jsx";
import { stepNumber } from "./ux/step-numbers.js";
import { chipText, codeTestState } from "./ux/run-state.js";
import { STEP_STATE_KEY, recordTests, savedTests, trackTestsKey } from "./ux/step-tests.js";
import { allModules, isModuleOpen } from "./ux/modules.js";
import { PAID_LABEL, isPaid } from "./ux/paid.js";

// ---------- per-step state, kept in this browser ----------
// Visits and question counts are per step; the Your code result is per step
// and, in a course with tracks, per track (ux/step-tests.js).
const STATE_KEY = STEP_STATE_KEY;
const listeners = new Set();
const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
let stepState = read(STATE_KEY, {});
// The active track, the course's default track and the active track's saved results.
let trackContext = { track: null, defaultTrack: null };
let trackTests = {};
// What components read: replaced on every change, so React sees each one.
let snapshot = { steps: stepState, tests: trackTests, ...trackContext };
const emit = () => {
  snapshot = { steps: stepState, tests: trackTests, ...trackContext };
  listeners.forEach((listener) => listener());
};
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
  emit();
};

export const stepStore = {
  /** Uses the saved results of `track` (null in a course without tracks). */
  setTrack(track = null, defaultTrack = null) {
    if (trackContext.track === track && trackContext.defaultTrack === defaultTrack) return;
    trackContext = { track, defaultTrack };
    trackTests = track ? read(trackTestsKey(track), {}) : {};
    emit();
  },
  /** Records what is known about a step: { visited, tests, questions }. */
  note(id, patch) {
    if (!id) return;
    if (trackContext.track && "tests" in patch) {
      // A track's result goes to its own map; the step's shared entry keeps its `tests` field as it is.
      const { tests, ...rest } = patch;
      const next = recordTests({ id, tests, steps: stepState, trackTests, track: trackContext.track });
      if (next.trackTests !== trackTests) {
        trackTests = next.trackTests;
        write(trackTestsKey(trackContext.track), trackTests);
      }
      patch = rest;
      if (!Object.keys(patch).length) return;
    }
    const before = stepState[id] || {};
    if (Object.entries(patch).every(([k, v]) => before[k] === v)) return;
    stepState = { ...stepState, [id]: { ...before, ...patch } };
    write(STATE_KEY, stepState);
  },
};
const subscribe = (listener) => (listeners.add(listener), () => listeners.delete(listener));
const useStepSnapshot = () => useSyncExternalStore(subscribe, () => snapshot);
const testsIn = (snap, id) => savedTests({ id, steps: snap.steps, trackTests: snap.tests, track: snap.track, defaultTrack: snap.defaultTrack });
/** The saved result of a step's last Your code run in the active track: "passing", "failing" or undefined. */
export const useStepTests = (id) => useSyncExternalStore(subscribe, () => testsIn(snapshot, id));

/** Groups of a module: `exercises` when the course declares them, else one group. */
export const moduleGroups = (module) => module.exercises || [{ id: module.id, title: "", steps: module.steps || [], ...(module.allSteps ? { allSteps: module.allSteps } : {}) }];
export const moduleSteps = (module) => moduleGroups(module).flatMap((group) => group.steps);

const STATUS = {
  "not-started": "Not started",
  "in-progress": "In progress",
  "tests-passing": "Tests passing",
  "questions-done": "Questions done",
  complete: "Complete",
};
/** One state per step, from what this browser knows about it. */
function statusOf(id, { completed, state, progress, tests }) {
  const s = state[id] || {};
  const saved = progress[id] || {};
  const answered = Object.values(saved).filter(isChecked).length;
  const questionsDone = s.questions > 0 && answered >= s.questions;
  const testsPassing = tests === "passing";
  if (completed.includes(id) || (testsPassing && (questionsDone || s.questions === 0))) return "complete";
  if (testsPassing) return "tests-passing";
  if (questionsDone) return "questions-done";
  if (s.visited || tests || answered) return "in-progress";
  return "not-started";
}

function StatusMark({ status }) {
  return <span className={"step-mark step-mark-" + status} aria-hidden="true" />;
}

// ---------- step header ----------
/**
 * The header above the lesson and the workbench: the step's place in its
 * module, its title (the page's one h1), the Your code test state (on steps
 * that have tests) and question state, and previous and next.
 */
export function StepHeader({ course, ids, selected, exercise, testState, testRun = null, busy, bindings, onChoose, onActions, onReport, labels }) {
  const progress = useQuestionProgress();
  const stored = useStepTests(selected);
  const questions = exercise.documents?.flatMap((doc) => doc.questions || []) || [];
  useEffect(() => {
    stepStore.note(selected, { visited: true, questions: questions.length });
  }, [selected, questions.length]);
  const module = (course?.modules || []).find((m) => moduleSteps(m).includes(selected));
  const steps = module ? moduleSteps(module) : ids;
  const index = ids.indexOf(selected);
  // The workbench passes the one Your code test state its strip shows too.
  const tests = testState ?? codeTestState({ stored });
  const checked = questions.filter((q) => isChecked(progress[selected]?.[q.id])).length;
  const prev = index > 0 ? ids[index - 1] : null;
  const next = index >= 0 && index < ids.length - 1 ? ids[index + 1] : null;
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
          {exercise.hasTests !== false && (
            <Badge className={"step-tests step-tests-" + tests} tone={tests === "passing" ? "success" : tests === "failing" ? "danger" : "neutral"}>
              {chipText(tests, testRun)}
            </Badge>
          )}
          {questions.length > 0 && (
            <Badge className={"step-questions" + (checked >= questions.length ? " done" : "")} tone={checked >= questions.length ? "success" : "neutral"}>
              Questions {checked}/{questions.length}
            </Badge>
          )}
          {onReport && <TipButton iconOnly icon="report" label="Report a problem with this step" data-ui="report-step" align="end" tip="Report a problem with this step" onClick={onReport} />}
          <TipButton iconOnly icon="chevron-left" label="Previous step" data-ui="previous-step" align="end" tip="Previous step" binding={shortBinding(bindings["nav.prev"])} disabled={busy || !prev} onClick={() => onChoose(prev)} />
          <TipButton iconOnly icon="chevron-right" label="Next step" data-ui="next-step" align="end" tip="Next step" binding={shortBinding(bindings["nav.next"])} disabled={busy || !next} onClick={() => onChoose(next)} />
        </>
      }
      description={exercise.description}
    >
      {exercise.cost && <CostNotice cost={exercise.cost} onActions={onActions} />}
    </PageHeader>
  );
}

/**
 * A paid step says so before any Azure resource exists: a calm notice in the step header (the warning style, not the
 * danger banner that appears while resources exist), plain text and not a live region, with a link to the Actions tab.
 */
export function CostNotice({ cost, onActions }) {
  return (
    <p className={"cost-notice cost-" + cost.kind} data-ui="cost-notice">
      <Icon name="warning" />
      <span>{cost.note}</span>{" "}
      {onActions && (
        <button type="button" className="link-button" data-ui="cost-actions" onClick={onActions}>
          {cost.link}
        </button>
      )}
    </p>
  );
}

// ---------- sidebar step list ----------
/** Shows the full title as a tooltip only when the row (or module toggle) cuts it short. */
function titleIfTruncated(event, title, selector = ".step-title") {
  const row = event.currentTarget;
  const text = row.querySelector(selector);
  if (text) row.title = text.scrollHeight > text.clientHeight + 1 || text.scrollWidth > text.clientWidth + 1 ? title : "";
}

/** Rows and module toggles that are shown, in order, for the arrow keys. */
const visibleItems = (nav) => [...nav.querySelectorAll(".module-toggle, .exercise")].filter((el) => !el.closest("[hidden]"));

/**
 * The one source of step state for the sidebar: rows, module counts and the
 * course summary all read it.
 */
export function useStepStatuses(ids, completed) {
  const snap = useStepSnapshot();
  const progress = useQuestionProgress();
  return Object.fromEntries(ids.map((id) => [id, statusOf(id, { completed, state: snap.steps, progress, tests: testsIn(snap, id) })]));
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

/** A step the active track does not provide: listed in its place, never a button, skipped by keyboard navigation. */
function NotInTrackRow({ id, course, trackTitle, labels }) {
  const entry = course.notInTrack?.find((item) => item.id === id);
  const owners = (entry?.tracks || []).map(trackTitle);
  return (
    <div className="exercise not-in-track-step" data-step={id}>
      <span className="number">{stepNumber(labels, id)}</span>
      <span className="step-title">{entry?.title || "Step " + stepNumber(labels, id)}</span>
      <small className="not-in-track-note">{"Not in this track" + (owners.length ? " · in " + owners.join(", ") : "")}</small>
    </div>
  );
}

export function StepList({ course, ids, catalog, completed, selected, busy, onChoose, labels, moduleChoices, onModules, idPrefix = "module-steps-", label = "Steps", openStep = null, separator = false, moduleHeadings = true, trackTitle = (id) => id }) {
  // The course home outline sits under its own heading; its module rows are not headings, so the page has one set.
  const ModuleHead = moduleHeadings ? "h3" : "div";
  const GroupHead = moduleHeadings ? "h4" : "p";
  const nav = useRef(null);
  const modules = course?.modules || [];
  const current = modules.find((m) => moduleSteps(m).includes(selected ?? openStep));
  const closed = modules.filter((m) => !isModuleOpen(moduleChoices, m.id, current?.id)).map((m) => m.id);
  const setCollapsed = (moduleId, value) => onModules?.({ ...(moduleChoices || {}), [moduleId]: !value });
  // The current module opens whenever the step changes, even if the learner closed it earlier.
  useEffect(() => {
    if (selected && current && closed.includes(current.id)) setCollapsed(current.id, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, current?.id]);
  // The current step stays in view in the sidebar.
  useLayoutEffect(() => {
    nav.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: "nearest" });
    // Only when the step or the open modules change, not on every render.
  }, [selected, closed.join("|")]);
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
        if (isToggle) setCollapsed(moduleId, true);
        else focus(el.closest("[data-module]")?.querySelector(".module-toggle"));
        return;
      case "ArrowRight":
        event.preventDefault();
        if (isToggle && el.getAttribute("aria-expanded") === "false") setCollapsed(moduleId, false);
        else if (isToggle) focus(items[at + 1]);
        return;
    }
  }

  return (
    <nav className="step-list" aria-label={label} ref={nav} onKeyDown={onKeyDown}>
      {modules.map((module) => {
        const steps = moduleSteps(module);
        const open = !closed.includes(module.id);
        const done = steps.filter((id) => statuses[id] === "complete").length;
        return (
          <section key={module.id} className="course-module" data-module={module.id}>
            <ModuleHead className="module-head">
              <button
                type="button"
                className="module-toggle"
                tabIndex={!stopRow && module === stopModule ? 0 : -1}
                aria-expanded={open}
                aria-controls={idPrefix + module.id}
                onPointerEnter={(event) => titleIfTruncated(event, module.title, ".module-title")}
                onFocus={(event) => titleIfTruncated(event, module.title, ".module-title")}
                onClick={() => setCollapsed(module.id, open)}
              >
                <Icon name={open ? "expand" : "chevron-right"} />
                <span className="module-title">{module.title}</span>
                <span className="module-progress">
                  <span aria-hidden="true">{done}/{steps.length}</span>
                  <span className="visually-hidden">, {done} of {steps.length} complete</span>
                </span>
              </button>
            </ModuleHead>
            <div id={idPrefix + module.id} hidden={!open}>
              {moduleGroups(module).map((group) => {
                // A group label only when it adds something: two or more steps.
                const label = group.title && group.steps.length > 1 ? group.title : "";
                return (
                  <div key={group.id} className="exercise-group">
                    {label && <GroupHead className="group-head">{label}</GroupHead>}
                    {(group.allSteps || group.steps).map((id) => {
                      if (!group.steps.includes(id)) return <NotInTrackRow key={id} id={id} course={course} trackTitle={trackTitle} labels={labels} />;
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
                          {separator && <span className="number-sep"> · </span>}
                          <span className="step-title">{title(id)}</span>
                          {isPaid(catalog.find((item) => item.id === id)) && (
                            <span className="step-paid" role="img" aria-label={PAID_LABEL} title={PAID_LABEL} data-ui="step-paid">
                              <Icon name="warning" />
                            </span>
                          )}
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

/** Expand all and Collapse all, as icon buttons: in the sidebar header and on the course home outline. */
export function ModuleToggles({ modules, onModules, align = "end" }) {
  if (!modules?.length || !onModules) return null;
  return (
    <>
      <TipButton iconOnly icon="expand-all" label="Expand all modules" data-ui="expand-modules" align={align} tip="Expand all modules" onClick={() => onModules(allModules(modules, true))} />
      <TipButton iconOnly icon="collapse-all" label="Collapse all modules" data-ui="collapse-modules" align={align} tip="Collapse all modules" onClick={() => onModules(allModules(modules, false))} />
    </>
  );
}

/** Next incomplete, expand and collapse all, and export progress, as icon buttons in the sidebar header. */
export function StepListActions({ ids, completed, busy, bindings, onChoose, modules, onModules }) {
  const next = ids.find((id) => !completed.includes(id));
  return (
    <span className="step-list-actions">
      <ModuleToggles modules={modules} onModules={onModules} />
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
