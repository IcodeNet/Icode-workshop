import "./session.js";
import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useState, useRef, useId } from "react";
import { trackParameter, withTrack } from "./track-client.js";
import { DiagnosticMessage, NotInTrack, TrackButton, TrackGate, switchTrack } from "./tracks.jsx";
import { createRoot } from "react-dom/client";
import "./tokens.css";
import "./styles.css";
import "./components.css";
import {
  AnsiOutput,
  ActionsPanel,
  ConfirmDialog,
  FreePort,
  IndicatorBanner,
  ProcessesPanel,
  SetupBanner,
  TrackDoctor,
  tail,
  useActions,
  useIndicators,
} from "./operations.jsx";
import { DiffView, resolveDiffLink } from "./diff.jsx";
import { HighlightedCode } from "./highlighted.jsx";
// The editor and its languages load on demand, outside the first bundle.
const CodeEditor = lazy(() => import("./code-editor.jsx"));
// How keyboard users leave the editor, where Tab indents. Screen readers hear
// it once, as the editor's description (a hidden element); the editor footer
// shows it while the editor has focus, in the short form on narrow screens.
const EDITOR_KEYS = "Tab indents. Press Escape, then Tab, to leave the editor.";
const EDITOR_KEYS_SHORT = "Esc, then Tab: leave the editor";
import { QuestionSummary, ReviewList, questionStore, focusQuestion, useQuestionProgress, useReviewItems } from "./questions.jsx";
import { NarrowTabs } from "./narrow-tabs.jsx";
import { SavedPanel, TouchedFiles, UpdateBanner, UpdatePanel, operationSummary } from "./workspace.jsx";
import {
  AppBrowser,
  BrowserTests,
  CloudLinks,
  CoursePage,
  ExerciseComplete,
  LessonHtml,
  Notifications,
  handleContentLink,
  useContentConfig,
} from "./content.jsx";
import { CommandPalette, ShortcutsDialog, isMac } from "./palette.jsx";
import { HippoLogo } from "./logo.jsx";
import { SkipLinks, focusInto, usePaneCycle } from "./keyboard.jsx";
import { Tour, tourStops } from "./tour.jsx";
import { LessonSearch, revealMatch } from "./search.jsx";
import { ReportIssueDialog } from "./report-issue.jsx";
import {
  ConnectionBanner,
  ConnectionStatus,
  PanelBoundary,
  PreferencesPage,
  THEME_LABELS,
  WarningBanner,
  nextTheme,
  useConnection,
  usePreferences,
  useScrollRestore,
  useShortcuts,
  useSteadyWhilePressed,
  useTheme,
  useWarnings,
} from "./ux.jsx";
import { StepHeader, StepList, StepListActions, StepSummary, stepStore, useStepTests } from "./steps.jsx";
import { stepNumber, fullOutline, stepNumbers } from "./ux/step-numbers.js";
import { UiNotice, useUiReveal } from "./ui-reveal.jsx";
import { Badge, Button, ExternalLink, Icon, PageHeader, Prose, Select, Tab, TabList, TabOverflow, Tip, TipButton, TipLayer, shortBinding } from "./controls.jsx";
import { taskLine } from "./ux/task.js";
import { codeTestState, nextAction, stripStatus as stripLine } from "./ux/run-state.js";
import { savesResult } from "./ux/step-tests.js";
import { COMMANDS, formatBinding, resolveBindings } from "./ux/shortcuts.js";
import { THEMES } from "./ux/preferences.js";
import { DEFAULT_LAYOUTS } from "./ux/layout.js";
import { afterLayout, consoleLabel, failingTests, revealWhenSettled, testVerdict, verdictTone } from "./ux/results.js";
import { LIMITS, PaneControls, PaneRail, Splitter, usePaneLayout, useSize } from "./panes.jsx";
const api = async (path, options) => {
  const response = await fetch("/api" + path, {
    ...options,
    headers: { "content-type": "application/json", ...options?.headers },
  });
  const data = await response.json();
  if (!response.ok)
    throw Object.assign(new Error(data.error ?? "Request failed"), { data });
  return data;
};

// Captured before effects rewrite the URL.
const initialSearch = window.location.search;
function FileTree({ names, selected, busy, onSelect }) {
  const root = Object.create(null);
  for (const name of names) {
    let cursor = root;
    const parts = name.split("/");
    parts.forEach((part, index) => {
      cursor[part] ??= index === parts.length - 1 ? name : Object.create(null);
      cursor = cursor[part];
    });
  }
  const render = (node) => (
    <ul>
      {Object.entries(node).map(([name, value]) => (
        <li key={name}>
          {typeof value === "string" ? (
            <Tip text={"Open " + value + " in this view. Changes nothing."}>
              <button
                className="tree-item"
                disabled={busy}
                aria-current={selected === value ? "true" : undefined}
                onClick={() => onSelect(value)}
              >
                {name}
              </button>
            </Tip>
          ) : (
            <details open>
              <summary>{name}/</summary>
              {render(value)}
            </details>
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <details className="project-tree">
      <Tip text="Show or hide every file in this view, as a tree. Changes nothing.">
        <summary>Project file tree</summary>
      </Tip>
      {render(root)}
    </details>
  );
}
// The workbench's views, in the learner's words: the tab label, the line
// under the tab bar, and the tooltip.
/** Display names for runtime ids; unknown ids show as they are. */
const RUNTIME_NAMES = { node: "Node.js", python: "Python", dotnet: ".NET", rust: "Rust", go: "Go", java: "Java", deno: "Deno", bun: "Bun" };
const runtimeName = (id) => RUNTIME_NAMES[id] || id;
/** Share of the workbench column the results take after a failed run. */
const FAILED_OUTPUT_SHARE = 0.6;
/** Lines of Your code that stay in view beside the results. */
const KEEP_EDITOR_LINES = 8;
/** Lines of Your code that stay in view on a column too short for the kept lines and the results. */
const FEW_EDITOR_LINES = 4;
/** The editor's own padding around its lines. */
const EDITOR_PADDING = 8;
/** Around the editor and the results: the view line, the editor footer, the splitter, the output tabs, borders and
 * the reveal margin. */
const DRAWER_CHROME = 132;
/** The results body never gets smaller than the verdict and one failing test. */
const MIN_DRAWER_BODY = 96;
const VIEWS = {
  playground: { label: "Your code", line: "where you write and run", tip: "Your working copy of this step. Edits are saved in your course folder. Nothing here changes the starter or the solution." },
  problem: { label: "Starter", line: "what you began with, read-only", tip: "The code this step starts from. Read-only: looking at it never changes your code." },
  solution: { label: "Solution", line: "a reference answer, read-only", tip: "One way to solve this step. Read-only: opening it does not change your code." },
  diff: { label: "Compare", line: "the differences between two versions, read-only", tip: "Shows the differences between two versions, for example the starter and the solution. Read-only." },
};
const OUTPUT_TIPS = {
  preview: "The running app for this step, when it has one.",
  tools: "Tools this step provides, such as an inspector.",
  console: "Messages from the workshop: saves, resets and errors.",
  tests: "Results of the last test run for this step.",
  actions: "Scripts the course provides, such as set-up and shutdown. Paid or destructive ones are marked and ask first.",
  processes: "Programs the workshop started, with a stop button for each.",
  saved: "Copies of your code, kept automatically before every reset or replace.",
  update: "Check for and apply updates to this course.",
  tutor: "Ask the configured model about this step.",
};

/**
 * The task of a step: two lines at most, with the whole task as its tooltip. When it is longer, "Show all"
 * expands it in place (and "Show less" folds it again), so every word can be read with the keyboard too.
 */
function TaskLine({ text }) {
  const line = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  useEffect(() => setExpanded(false), [text]);
  useLayoutEffect(() => {
    const node = line.current;
    if (!node) return;
    // Measured only while folded: folding back keeps "Show all" beside the task, so the task is measured at the
    // width it has with the button, and the two never take turns.
    const measure = () => {
      if (!expanded) setClipped(node.scrollHeight > node.clientHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [text, expanded]);
  const id = useId();
  return (
    <>
      <Tip text={text + " This is the task for this step."}>
        <p id={id} ref={line} className={"task-line" + (expanded ? " expanded" : "")}>
          {text}
        </p>
      </Tip>
      {(clipped || expanded) && (
        <button type="button" className="task-more" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded((value) => !value)}>
          {expanded ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}

const TOUR_KEY = "icode.tour";
const tourSeen = () => {
  try {
    return localStorage.getItem(TOUR_KEY) === "done";
  } catch {
    return false;
  }
};

function App({ trackInfo = null }) {
  const [missingStep, setMissingStep] = useState(null);
  const trackTitle = (id) => trackInfo?.tracks.find((t) => t.id === id)?.title ?? id;
  // Saved Your code results are per track: read the active track's.
  useLayoutEffect(() => {
    stepStore.setTrack(trackInfo?.active ?? null, trackInfo?.default ?? null);
  }, [trackInfo?.active, trackInfo?.default]);
  const leaving = useRef(false);
  const [preview, setPreview] = useState(null);
  const [integrations, setIntegrations] = useState([]);
  const [serviceData, setServiceData] = useState(null);
  const [serviceError, setServiceError] = useState("");
  const [tutorEnabled, setTutorEnabled] = useState(false);
  const [question, setQuestion] = useState("");
  const [conversation, setConversation] = useState([]);
  const [tutorError, setTutorError] = useState("");
  const [toolId, setToolId] = useState("");
  const [diffInitial, setDiffInitial] = useState(null);
  const [workspaceKey, setWorkspaceKey] = useState(0);
  const editorRef = useRef(null);
  const [files, setFiles] = useState([]);
  const [file, setFile] = useState("");
  const [reference, setReference] = useState("");
  const [catalog, setCatalog] = useState([]);
  const [completed, setCompleted] = useState([]);
  const [course, setCourse] = useState(null);
  const [activity, setActivity] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [referenceFiles, setReferenceFiles] = useState([]);
  const [referenceFile, setReferenceFile] = useState("");
  const [referenceCode, setReferenceCode] = useState("");
  const [previewVariant, setPreviewVariant] = useState("playground");
  const testController = useRef(null);
  const [ids, setIds] = useState([]);
  const [selected, setSelected] = useState(null);
  const selectedRef = useRef(null);
  selectedRef.current = selected;
  const [exercise, setExercise] = useState(null);
  const [tab, setTab] = useState("playground");
  const [draft, setDraft] = useState("");
  const [dirty, setDirty] = useState(false);
  const [result, setResult] = useState("");
  const [testSummary, setTestSummary] = useState(null);
  // Results in view: the verdict line, where "Back to your code" returns to,
  // and the polite announcement of the last result.
  const [verdict, setVerdict] = useState(null);
  const [returnTo, setReturnTo] = useState(null);
  const [announcement, setAnnouncement] = useState("");
  const [panel, setPanel] = useState("console");
  const [busy, setBusy] = useState(false);
  // The last test run of this step ("What to do" strip): passed, status, variant, edited since.
  const [run, setRun] = useState(null);
  // The run after which the learner resized the editor: from then on the splitter decides, not the results drawer.
  const drawerResized = useRef(null);
  // Your code changed since its last run (kept until the next Your code run or another step).
  const [codeEdited, setCodeEdited] = useState(false);
  // Narrow screens show one pane at a time behind a tab bar; each pane keeps
  // its own scroll position.
  const [narrowTab, setNarrowTab] = useState(() => {
    try {
      return ["lesson", "code", "output"].includes(sessionStorage.getItem("icode:narrow-tab")) ? sessionStorage.getItem("icode:narrow-tab") : "lesson";
    } catch {
      return "lesson";
    }
  });
  const tabScroll = useRef({});
  const questionProgress = useQuestionProgress();
  const [menuOpen, setMenuOpen] = useState(false);
  // Guided tour: the open stop, or null. It starts once, on the first step a
  // learner opens, until it is finished or skipped (preference tourDone; the
  // same flag is kept in this browser so it never flashes before preferences load).
  const [tourIndex, setTourIndex] = useState(null);
  const tourStarted = useRef(false);
  // Where focus was when the tour started; it goes back there when the tour
  // ends. Focus inside the tour or a modal dialog (the palette that starts it)
  // does not count.
  const tourReturn = useRef(null);
  const lastFocus = useRef(null);
  useEffect(() => {
    const note = (event) => {
      if (!event.target.closest?.(".tour, [aria-modal='true']")) lastFocus.current = event.target;
    };
    document.addEventListener("focusin", note);
    return () => document.removeEventListener("focusin", note);
  }, []);
  const startTour = () => {
    tourStarted.current = true;
    tourReturn.current = lastFocus.current;
    setMenuOpen(false);
    setTourIndex(0);
  };
  // The More actions menu closes on Escape and on a click outside it.
  useEffect(() => {
    if (!menuOpen) return;
    // While the menu is open the bar scrolls with the column (styles.css): start at the top so the menu is in view.
    if (workRef.current) workRef.current.scrollTop = 0;
    const close = (event) => !event.target.closest?.(".menu-host") && setMenuOpen(false);
    const escape = (event) => event.key === "Escape" && setMenuOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [menuOpen]);
  const [portConflict, setPortConflict] = useState(null);
  const [editors, setEditors] = useState([]);
  const [editorId, setEditorId] = useState("");
  const [diskChange, setDiskChange] = useState(null);
  const [reloadPreview, setReloadPreview] = useState(true);
  const [previewKey, setPreviewKey] = useState(0);
  const [liveReload, setLiveReload] = useState("off");
  // Course pages and workshop-served apps.
  const contentConfig = useContentConfig();
  // "Report an issue": shown only when the course names its GitHub repository (course.json#repository).
  const issuesBase = contentConfig?.repository?.issues || null;
  const [reportOpen, setReportOpen] = useState(false);
  // The sidebar search over lesson text: "/" and the palette focus it.
  const lessonSearch = useRef(null);
  const sandboxOrigin = contentConfig?.sandboxOrigin || "";
  const [page, setPage] = useState(null);
  const [appInfo, setAppInfo] = useState(null);
  const [appVariant, setAppVariant] = useState("playground");
  const [appNavigate, setAppNavigate] = useState(null);
  const [indicators, refreshIndicators] = useIndicators();
  // Preferences, theme, shortcuts, palette, status and warnings.
  const prefs = usePreferences();
  // Module open/closed choices in the step lists, kept in the course preferences.
  // Only once the server copy is read: an early default must not overwrite the learner's stored choices.
  const setModules = (modules) => prefs.loaded && prefs.update({ modules });
  const theme = useTheme(prefs.ui);
  const bindings = useMemo(() => resolveBindings(prefs.ui.shortcuts), [prefs.ui.shortcuts]);
  // Learner-facing step numbers (0.1, 1.2 …); folder ids stay internal.
  const stepLabels = useMemo(() => stepNumbers(fullOutline(course), ids), [course, ids]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Pane shell: sizes, collapsed and maximised panes (panes.jsx).
  const panes = usePaneLayout(prefs);
  // Lesson UI references ([Run tests](ui:run-tests)) reveal their control.
  const ui = useUiReveal({
    panes,
    exercise,
    setPage,
    setTab,
    setPanel,
    openPane: (name) => panes.view[name] && panes.setCollapsed(name, false),
  });
  const shellRef = useRef(null);
  const layoutRef = useRef(null);
  const workRef = useRef(null);
  const [observeWork, workSize] = useSize();
  // The pinned bar's height: scrolling a control into view in the column keeps it clear of the bar.
  const [observeBar, barSize] = useSize();
  const outputTabs = useRef(null);
  const workColumn = useCallback((node) => {
    workRef.current = node;
    observeWork(node);
  }, [observeWork]);
  // Maximise belongs to the lesson view; a course page shows the full shell.
  useEffect(() => {
    if ((page || !exercise) && panes.maximised) panes.restore();
  }, [page, exercise, panes.maximised]);
  // On a narrow screen the steps pane is an overlay: choosing a step closes it.
  useEffect(() => {
    if (panes.vclass === "narrow" && !panes.view.steps) panes.setCollapsed("steps", true);
  }, [selected, page]);
  const connection = useConnection();
  const warnings = useWarnings(workspaceKey);
  useScrollRestore(page ? "page:" + page : selected ? "step:" + selected : "home", prefs.ui.restoreScroll);
  // The first step a learner opens starts the tour, once.
  useEffect(() => {
    if (!exercise || page || !prefs.loaded || tourStarted.current) return;
    tourStarted.current = true;
    if (!prefs.ui.tourDone && !tourSeen()) {
      tourReturn.current = lastFocus.current;
      setTourIndex(0);
    }
  }, [exercise, page, prefs.loaded, prefs.ui.tourDone]);
  useEffect(() => {
    if (course?.title) document.title = course.title + " · Icode Workshop";
  }, [course?.title]);
  const actions = useActions({
    onFinished: refreshIndicators,
    onChange: refreshIndicators,
  });
  function announce(text) {
    setAnnouncement("");
    afterLayout(() => setAnnouncement(text));
  }
  /** Bring a result in the output drawer into view in its pane; focus stays put. The whole drawer lines up with
   * the pane's bottom, so as much of the code as fits stays in view above it. */
  function revealOutput(selector) {
    revealWhenSettled(
      () => (selector && document.querySelector(selector)) || document.getElementById("pane-output"),
      (moved) => setReturnTo((previous) => previous ?? moved),
      1000,
      { end: !selector },
    );
  }
  function backToCode() {
    if (returnTo?.pane.isConnected) returnTo.pane.scrollTop = returnTo.top;
    setReturnTo(null);
    editorRef.current?.focus();
  }
  const backLink = returnTo && (
    <button type="button" className="link-button back-link" onClick={backToCode}>
      Back to your code
    </button>
  );
  // A course action started here opens its output; its end is announced.
  const ACTION_RUN = '#pane-output [aria-label="Action run"]';
  useEffect(() => {
    if (!actions.started) return;
    setPanel("actions");
    if (panes.view.output) panes.setCollapsed("output", false);
    setReturnTo(null);
    revealOutput(ACTION_RUN);
  }, [actions.started]);
  const actionStatus = useRef(null);
  useEffect(() => {
    const current = actions.run;
    const previous = actionStatus.current;
    actionStatus.current = current ? { id: current.runId, status: current.status } : null;
    if (!current || !previous || previous.id !== current.runId) return;
    const wasActive = ["running", "cancelling"].includes(previous.status);
    if (wasActive && !["running", "cancelling"].includes(current.status)) {
      announce(current.label + ": " + current.status);
      revealOutput(ACTION_RUN);
    }
  }, [actions.run?.runId, actions.run?.status]);
  const variant = ["problem", "solution"].includes(tab) ? tab : "playground";
  // The step's saved Your code result, shared with the step header and the step list.
  const storedTests = useStepTests(selected);
  // Latest values for long-lived event handlers (live reload).
  const latest = useRef({});
  latest.current = { file, draft, dirty, preview, previewVariant, reloadPreview, busy, app: appInfo?.type && appVariant === "playground" };
  useEffect(() => {
    api("/integrations")
      .then((data) => setIntegrations(data.integrations))
      .catch(() => {});
    api("/tutor")
      .then((data) => setTutorEnabled(data.enabled))
      .catch(() => {});
    api("/editors")
      .then((data) => {
        setEditors(data.editors);
        // A terminal editor ($EDITOR=vi) is never the default.
        setEditorId(data.editors.find((e) => e.available && !e.terminal)?.id || "");
      })
      .catch(() => {});
    api("/progress")
      .then((data) => {
        setCompleted(data.completed);
        questionStore.fromServer(data.questions);
      })
      .catch((e) => setResult(e.message));
    api("/exercises")
      .then(({ ids, exercises, course }) => {
        setCourse(course);
        questionStore.configure(course?.title + "|" + ids.join(","));
        setIds(ids);
        setCatalog(exercises);
        // Deep link: ?diff=<a>..<b>&file=&view=&ws=
        const params = new URLSearchParams(initialSearch);
        // Deep link: ?track=<id>&step=<NN> (the track is resolved by TrackGate).
        const step = params.get("step");
        if (step && !params.get("diff")) {
          if (ids.includes(step)) choose(step);
          else {
            const missing = course.notInTrack?.find((item) => item.id === step);
            if (missing) setMissingStep(missing);
          }
        }
        const value = params.get("diff");
        if (value) {
          const sides = resolveDiffLink(value, { selected: ids[0], ids });
          const step = sides?.[0]?.slice(0, 2);
          if (sides && ids.includes(step))
            choose(step, { diff: { a: sides[0], b: sides[1], file: params.get("file") || undefined, view: params.get("view") || undefined, ws: params.get("ws") === "ignore" } });
        }
      })
      .catch((e) => setResult(e.message));
  }, []);
  useEffect(() => {
    // Deep links describe the open diff only.
    if (tab !== "diff" && window.location.search.includes("diff="))
      window.history.replaceState(null, "", window.location.pathname + withTrack(trackInfo && selected ? "?step=" + selected : ""));
  }, [tab]);
  useEffect(() => {
    // With tracks, the address bar is a link to the open step in this track.
    if (trackInfo && selected && tab !== "diff")
      window.history.replaceState(null, "", window.location.pathname + withTrack("?step=" + selected));
  }, [selected]);
  async function changeTrack(id, step = exercise && exercise.handsOn !== "own" ? selected : undefined) {
    if (!trackInfo || id === trackInfo.active) return;
    if (dirty && !window.confirm("Your changes are not saved. Switch track and discard them?")) return;
    setBusy(true);
    setActivity("Switching track");
    leaving.current = true;
    try {
      await switchTrack(id, { step: step || undefined });
    } catch (e) {
      leaving.current = false;
      setResult(e.message);
      setBusy(false);
    }
  }
  useEffect(() => {
    const warn = (e) => {
      if (dirty && !leaving.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => {
    if (!selected || typeof EventSource === "undefined") return;
    const source = new EventSource("/api/events?id=" + encodeURIComponent(selected) + trackParameter());
    setLiveReload("connecting");
    source.addEventListener("ready", () => setLiveReload("ready"));
    source.addEventListener("error", () => setLiveReload("connecting"));
    let refreshTimer;
    source.addEventListener("change", async (message) => {
      const { name } = JSON.parse(message.data);
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        api("/files?id=" + encodeURIComponent(selected))
          .then((data) => setFiles(data.files))
          .catch(() => {});
      }, 200);
      const now = latest.current;
      if ((now.preview && now.previewVariant === "playground" || now.app) && now.reloadPreview)
        setPreviewKey((key) => key + 1);
      if (!name || name !== now.file) return;
      let code;
      try {
        code = (
          await api("/file?id=" + encodeURIComponent(selected) + "&name=" + encodeURIComponent(name))
        ).code;
      } catch {
        return; // deleted or unreadable; the file list refresh shows it
      }
      const current = latest.current;
      if (current.file !== name || code === current.draft) return;
      if (!current.dirty && !current.busy) {
        setDraft(code);
        setDiskChange(null);
        setActivity("Reloaded " + name + " from disk");
      } else setDiskChange({ name, code });
    });
    return () => {
      clearTimeout(refreshTimer);
      source.close();
    };
  }, [selected]);
  async function openFile(name, id = selected) {
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    setBusy(true);
    setActivity("Opening project file");
    try {
      const data = await api(
        "/file?id=" +
          encodeURIComponent(id) +
          "&name=" +
          encodeURIComponent(name),
      );
      setFile(name);
      setDraft(data.code);
      setDirty(false);
      setDiskChange(null);
    } finally {
      setBusy(false);
    }
  }
  async function refreshFiles(id = selected) {
    const data = await api("/files?id=" + encodeURIComponent(id));
    setFiles(data.files);
    return data.files;
  }
  async function toggleComplete() {
    setBusy(true);
    setActivity("Saving progress");
    try {
      const data = await api("/progress", {
        method: "PUT",
        body: JSON.stringify({
          id: selected,
          complete: !completed.includes(selected),
        }),
      });
      setCompleted(data.completed);
    } catch (e) {
      setResult(e.message);
      setPanel("console");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!busy) return;
    setElapsed(0);
    const started = Date.now();
    const timer = setInterval(
      () => setElapsed(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [busy]);
  // A reference file the learner picks wins over the default one a slower
  // tab load would choose.
  const referencePick = useRef(0);
  useEffect(() => {
    if (!selected || !["problem", "solution"].includes(tab)) return;
    let cancelled = false;
    const pick = referencePick.current;
    setReferenceFiles([]);
    setReferenceCode("");
    setReferenceFile("");
    api("/files?id=" + selected + "&variant=" + tab)
      .then(async (data) => {
        const name = data.files.includes(file) ? file : data.files[0];
        const item = name
          ? await api(
              "/file?id=" +
                selected +
                "&variant=" +
                tab +
                "&name=" +
                encodeURIComponent(name),
            )
          : { code: "" };
        if (!cancelled) {
          setReferenceFiles(data.files);
          if (pick !== referencePick.current) return;
          setReferenceFile(name || "");
          setReferenceCode(item.code);
        }
      })
      .catch((e) => {
        if (!cancelled) setResult(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [selected, tab, file]);
  async function openReference(name) {
    referencePick.current += 1;
    setBusy(true);
    setActivity("Loading reference");
    try {
      const data = await api(
        "/file?id=" +
          selected +
          "&variant=" +
          variant +
          "&name=" +
          encodeURIComponent(name),
      );
      setReferenceFile(name);
      setReferenceCode(data.code);
    } catch (e) {
      setResult(e.message);
    } finally {
      setBusy(false);
    }
  }
  function openDiff(spec = {}) {
    setDiffInitial({
      a: spec.a ?? selected + ".playground",
      b: spec.b ?? selected + ".solution",
      file: spec.file,
      view: spec.view,
      ws: spec.ws,
      key: Date.now(),
    });
    setTab("diff");
  }
  /** Open a playground file and move the cursor to `line`. */
  async function openAtLine(name, line = 1) {
    setTab("playground");
    await openFile(name);
    requestAnimationFrame(() => {
      const view = editorRef.current;
      if (!view) return;
      const target = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines));
      view.focus();
      view.dispatch({ selection: { anchor: target.from }, scrollIntoView: true });
    });
  }
  async function launchAt(name, line) {
    setBusy(true);
    setActivity("Launching editor");
    try {
      const data = await api("/editor/launch", {
        method: "POST",
        body: JSON.stringify({ id: selected, variant: "playground", name, line, column: 1, editor: editorId || undefined }),
      });
      setResult("Opened " + name + " at line " + line + " in " + data.label + ".");
    } catch (e) {
      setResult(e.message);
      setPanel("console");
    } finally {
      setBusy(false);
    }
  }
  /** Put one file back to the step's problem version. */
  async function resetFile(name) {
    if (!window.confirm("Reset " + name + " to the starter? A copy of your code is saved first, so you can restore it from Saved.")) return;
    setBusy(true);
    setActivity("Resetting " + name);
    try {
      const data = await api("/file/sync", {
        method: "POST",
        body: JSON.stringify({ id: selected, name, from: selected + ".problem" }),
      });
      await refreshFiles();
      if (name === file) {
        const item = await api("/file?id=" + selected + "&name=" + encodeURIComponent(name));
        setDraft(item.code);
        setDirty(false);
      }
      setWorkspaceKey((k) => k + 1);
      setResult("Reset " + name + " to the starter." + (data.saved ? " Your previous code is in the Saved tab." : ""));
    } catch (e) {
      setResult(e.message);
      setPanel("console");
    } finally {
      setBusy(false);
    }
  }
  const showFailure = (e) => {
    setResult(e.message + (e.data?.hooks?.length ? "\n" + operationSummary(e.data) : ""));
    setPanel("console");
  };
  async function reset() {
    // The one reset path, for the Starter view's button, the More actions
    // menu and the palette: it names unsaved edits and keeps a backup.
    setActivity("Resetting your code");
    if (
      !window.confirm(
        "Reset your code to the starter? All your files for this step are replaced. A backup of your saved files is kept; restore it with More actions → Restore a backup." +
          (dirty ? "\n\nYou have unsaved edits in " + file + ". They are lost." : ""),
      )
    )
      return;
    setBusy(true);
    try {
      const data = await api("/reset", {
        method: "POST",
        body: JSON.stringify({ id: selected }),
      });
      await refreshFiles();
      setFile(exercise.entry);
      setDraft(data.code);
      setReference(exercise.solution);
      setDirty(false);
      setTab("playground");
      setPreview(null);
      setWorkspaceKey((k) => k + 1);
      if (data.previewRestarted && typeof data.previewRestarted === "string") setPreview(data.previewRestarted);
      setResult("Reset completed. Backup: " + data.backup + "\n" + operationSummary(data));
    } catch (e) {
      showFailure(e);
    } finally {
      setBusy(false);
    }
  }
  async function migrate() {
    const sourceId = ids[ids.indexOf(selected) - 1];
    if (
      !sourceId ||
      !window.confirm(
        "Bring your code from the previous step? Your saved changes there are applied on top of this step's starter. Your current files are backed up first; unsaved edits here are discarded only if this succeeds.",
      )
    )
      return;
    setBusy(true);
    setActivity("Reconciling lesson changes");
    try {
      const data = await api("/migrate", {
        method: "POST",
        body: JSON.stringify({ sourceId, targetId: selected, apply: true }),
      });
      if (!data.applied) {
        setResult(
          "Your edits were not brought over: they conflict with this step. Your code is unchanged.\n" +
            data.conflicts.map((item) => item.name).join("\n"),
        );
        setPanel("console");
        return;
      }
      await refreshFiles();
      const item = await api("/select", {
        method: "POST",
        body: JSON.stringify({ id: selected }),
      });
      setFile(item.entry);
      setDraft(item.code);
      setDirty(false);
      setPreview(null);
      setTab("playground");
      setPanel("console");
      setWorkspaceKey((k) => k + 1);
      setResult("Migration completed. Previous target files are backed up.\n" + operationSummary(data));
    } catch (e) {
      showFailure(e);
    } finally {
      setBusy(false);
    }
  }
  async function openEditor() {
    setBusy(true);
    setActivity("Opening external editor");
    try {
      const name = ["problem", "solution"].includes(tab) ? referenceFile : file;
      const data = await api(
        "/editor?id=" +
          selected +
          "&variant=" +
          variant +
          "&name=" +
          encodeURIComponent(name),
      );
      window.location.href = data.url;
    } catch (e) {
      setResult(e.message);
      setPanel("console");
    } finally {
      setBusy(false);
    }
  }
  async function launchInEditor() {
    setBusy(true);
    setActivity("Launching editor");
    try {
      const name = ["problem", "solution"].includes(tab) ? referenceFile : file;
      const data = await api("/editor/launch", {
        method: "POST",
        body: JSON.stringify({ id: selected, variant, name, line: 1, column: 1, editor: editorId || undefined }),
      });
      setResult("Opened " + name + " in " + data.label + ".");
    } catch (e) {
      setResult(e.message + "\nUse “Open in VS Code” as a fallback.");
      setPanel("console");
    } finally {
      setBusy(false);
    }
  }
  async function replaceFrom(sourceId, sourceVariant, backup) {
    const what = backup
      ? "Restore this backup over your code?"
      : sourceVariant === "solution"
        ? "Replace your code with the solution?"
        : sourceId !== selected
          ? "Start from your previous step's code?"
          : "Replace your code with the starter?";
    if (
      !window.confirm(
        what + " Your current files are backed up first." + (dirty ? " Your unsaved edits are lost." : ""),
      )
    )
      return;
    setBusy(true);
    setActivity("Replacing your code");
    try {
      const data = await api("/replace-workspace", {
        method: "POST",
        body: JSON.stringify({
          id: selected,
          sourceId,
          variant: sourceVariant,
          backup,
        }),
      });
      await refreshFiles();
      setFile(data.entry);
      setDraft(data.code);
      setDirty(false);
      setPreview(null);
      setTab("playground");
      setPanel("console");
      setWorkspaceKey((k) => k + 1);
      if (typeof data.previewRestarted === "string") setPreview(data.previewRestarted);
      setResult("Your code is replaced. A backup keeps the previous files.\n" + operationSummary(data));
    } catch (e) {
      showFailure(e);
    } finally {
      setBusy(false);
    }
  }
  async function restoreBackup() {
    setBusy(true);
    setActivity("Loading backups");
    try {
      const data = await api("/backups?id=" + selected);
      if (!data.backups.length) {
        setResult("No backups available for this lesson.");
        setPanel("console");
        return;
      }
      const backup = window.prompt(
        "Enter a backup name to restore:\n" + data.backups.join("\n"),
        data.backups[0],
      );
      if (backup) await replaceFrom(undefined, undefined, backup);
    } catch (e) {
      setResult(e.message);
      setPanel("console");
    } finally {
      setBusy(false);
    }
  }
  async function fileAction(action) {
    setActivity("Updating project files");
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    const name =
      action === "create"
        ? window.prompt("New file path (for example src/helper.py)")
        : file;
    if (!name) return;
    const to =
      action === "rename" ? window.prompt("New path", name) : undefined;
    if (action === "rename" && !to) return;
    if (action === "delete" && !window.confirm("Delete " + name + " from your code?")) return;
    setBusy(true);
    try {
      await api("/file", {
        method:
          action === "create"
            ? "POST"
            : action === "delete"
              ? "DELETE"
              : "PATCH",
        body: JSON.stringify({ id: selected, name, to, code: "" }),
      });
      setDirty(false);
      const names = await refreshFiles();
      const next =
        action === "create" ? name : action === "rename" ? to : names[0];
      if (next) {
        const data = await api(
          "/file?id=" + selected + "&name=" + encodeURIComponent(next),
        );
        setFile(next);
        setDraft(data.code);
        let ref = "";
        try {
          ref = (
            await api(
              "/file?id=" +
                selected +
                "&variant=solution&name=" +
                encodeURIComponent(next),
            )
          ).code;
        } catch {}
        setReference(ref);
      } else {
        setFile("");
        setDraft("");
      }
    } catch (e) {
      setResult(e.message);
      setPanel("console");
    } finally {
      setBusy(false);
    }
  }
  async function previewAction(start) {
    setActivity(
      start ? "Starting " + variant + " preview" : "Stopping preview",
    );
    setBusy(true);
    try {
      const data = await api(start ? "/start" : "/stop", {
        method: "POST",
        body: JSON.stringify({ id: selected, variant }),
      });
      setPreviewVariant(variant);
      setPreview(data.running ? data.url : null);
      setPortConflict(null);
      setPanel("preview");
    } catch (e) {
      setResult(e.message);
      if (e.data?.code === "PORT_OCCUPIED") {
        setPortConflict(e.data.port);
        setPanel("preview");
      } else setPanel("console");
    } finally {
      setBusy(false);
    }
  }
  async function choose(id, { diff } = {}) {
    setActivity("Opening lesson");
    if (
      dirty &&
      !window.confirm(
        "Your code has unsaved edits. Switch step and discard them?",
      )
    )
      return;
    setBusy(true);
    setResult("");
    try {
      const item = await api("/exercise?id=" + encodeURIComponent(id));
      const data = await api("/select", {
        method: "POST",
        body: JSON.stringify({ id }),
      });
      await refreshFiles(id);
      setFile(data.entry);
      setReference(item.solution);
      if (selected)
        await api("/stop", {
          method: "POST",
          body: JSON.stringify({ id: selected }),
        });
      setPreview(null);
      setPortConflict(null);
      setDiskChange(null);
      setToolId(item.tools?.[0]?.id || "");
      setConversation([]);
      setQuestion("");
      setTutorError("");
      setSelected(id);
      setMissingStep(null);
      setExercise(item);
      setPage(null);
      setAppVariant("playground");
      setAppNavigate(null);
      api("/content/app?id=" + encodeURIComponent(id) + "&variant=playground")
        .then(setAppInfo)
        .catch(() => setAppInfo(null));
      setDraft(data.code);
      setDirty(false);
      setTab(diff ? "diff" : "playground");
      // The previous step's run, verdict and summary belong to that step.
      setRun(null);
      setVerdict(null);
      setTestSummary(null);
      setCodeEdited(false);
      setMenuOpen(false);
      if (diff) setDiffInitial({ ...diff, key: Date.now() });
      setWorkspaceKey((k) => k + 1);
      const summary = operationSummary(data);
      setResult(
        "Your workspace is ready for this step. Earlier edits are kept." + (summary ? "\n" + summary : ""),
      );
    } catch (e) {
      showFailure(e);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    setActivity("Saving");
    setBusy(true);
    try {
      await api("/file", {
        method: "PUT",
        body: JSON.stringify({ id: selected, name: file, code: draft }),
      });
      setDirty(false);
      setDiskChange(null);
      setWorkspaceKey((k) => k + 1);
      setResult("Saved " + file + " in your course folder.");
    } catch (e) {
      setResult(e.message);
      setPanel("console");
    } finally {
      setBusy(false);
    }
  }
  async function loadIntegration(id) {
    setBusy(true);
    setActivity("Reading " + id);
    setServiceError("");
    setServiceData(null);
    try {
      setServiceData(
        await api("/integrations/read", {
          method: "POST",
          body: JSON.stringify({ id }),
        }),
      );
    } catch (e) {
      setServiceError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function ask() {
    if (!question.trim() || busy) return;
    setBusy(true);
    setActivity("Waiting for tutor");
    setTutorError("");
    try {
      const data = await api("/tutor", {
        method: "POST",
        body: JSON.stringify({
          id: selected,
          name: file || undefined,
          question,
          history: conversation.slice(-12),
        }),
      });
      setConversation((previous) => [
        ...previous,
        { role: "user", content: question },
        { role: "assistant", content: data.answer },
      ]);
      setQuestion("");
    } catch (e) {
      setTutorError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function test() {
    // A step without tests offers no run (no button, and the shortcut is off).
    if (exercise?.hasTests === false) return;
    setBusy(true);
    setActivity("Running " + variant + " tests");
    setTestSummary(null);
    setVerdict(null);
    setReturnTo(null);
    setRun({ running: true, variant });
    if (variant === "playground") setCodeEdited(false);
    setPanel("tests");
    if (panes.view.output) panes.setCollapsed("output", false);
    // The editor is read-only during the run; focus returns to it after.
    const keepFocus = Boolean(editorRef.current?.hasFocus);
    revealOutput();
    setResult("Starting tests…\n");
    const controller = new AbortController();
    testController.current = controller;
    try {
      if (dirty && variant === "playground") {
        await api("/file", {
          method: "PUT",
          body: JSON.stringify({ id: selected, name: file, code: draft }),
        });
        setDirty(false);
      }
      const response = await fetch("/api/test-stream", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: selected, variant }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error((await response.json()).error);
      const reader = response.body.getReader(),
        decoder = new TextDecoder();
      let pending = "",
        finished = false;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        const lines = pending.split("\n");
        pending = lines.pop();
        for (const line of lines) {
          if (!line) continue;
          const event = JSON.parse(line);
          if (event.type === "result") {
            finished = true;
            setTestSummary(event.summary);
            const outcome = { passed: event.passed, status: event.summary?.status, diagnostics: event.summary?.diagnostics };
            const line = testVerdict({ ...outcome, output: event.output });
            const tone = verdictTone(outcome);
            setVerdict({ text: line, passed: Boolean(event.passed), tone, failures: tone === "fail" ? failingTests(event.output) : [] });
            announce(line);
            revealOutput();
            setRun({ passed: event.passed, status: event.summary?.status, diagnostics: event.summary?.diagnostics, variant });
            // Only a finished run measured the code. A run that did not finish (no tests, toolchain
            // missing, cancelled, timed out, error) leaves the saved result as it was.
            if (variant === "playground" && savesResult(event.summary?.status))
              stepStore.note(selected, { tests: event.summary.status === "passed" ? "passing" : "failing" });
            setResult(
              consoleLabel(outcome) +
                " · " +
                variant +
                "\n" +
                event.output,
            );
          } else if (event.text)
            setResult((previous) => tail(previous + event.text));
        }
      }
      if (!finished)
        throw new Error("Test connection ended before a result was received.");
    } catch (e) {
      setResult(e.name === "AbortError" ? "Test run cancelled." : e.message);
      announce(e.name === "AbortError" ? "Test run cancelled" : "Tests could not run");
      setRun({ passed: false, status: e.name === "AbortError" ? "cancelled" : "error", variant });
    } finally {
      testController.current = null;
      setBusy(false);
      if (keepFocus) afterLayout(() => editorRef.current?.focus());
    }
  }
  // ---------- "What to do" strip ----------
  const position = ids.indexOf(selected);
  const nextId = position >= 0 ? ids[position + 1] : undefined;
  const task = exercise ? taskLine(exercise) : null;
  // Recap steps and steps whose starter has no test files: no Run tests, no test state.
  const testable = exercise?.hasTests !== false;
  const testState = codeTestState({ stored: storedTests, run });
  // One Your code test state drives both the header chip and this strip.
  const edited = dirty || codeEdited;
  const viewLabel = (v) => VIEWS[v].label;
  const stripStatus = !testable ? "No tests in this step" : stripLine({ state: testState, run, edited, label: viewLabel });
  // The narrow Output tab names the same state, without the edit note.
  const runStatus = !testable ? "No tests in this step" : stripLine({ state: testState, run, edited: false, label: viewLabel });
  // The next action: run, read what failed, or move on.
  const next = !testable
    ? nextId ? "next" : null
    : nextAction({ state: testState, run, edited, view: variant, hasNext: Boolean(nextId) });
  function showFailures() {
    setPanel("tests");
    if (panes.view.output) panes.setCollapsed("output", false);
    revealOutput();
  }
  const runTip =
    variant === "playground"
      ? "Saves your code, then runs this step's tests against it. Results open in the output below."
      : "Runs this step's tests against the " + VIEWS[variant].label.toLowerCase() + ", in a temporary copy. Changes nothing.";
  const readOnlyView = ["problem", "solution"].includes(tab);
  const shownFile = readOnlyView ? referenceFile : file;
  const menuItem = (label, tip, onClick, disabled = false, danger = false) => (
    <Tip key={label} text={tip}>
      <Button
        variant={danger ? "danger" : "secondary"}
        disabled={busy || disabled}
        onClick={() => {
          setMenuOpen(false);
          onClick();
        }}
      >
        {label}
      </Button>
    </Tip>
  );
  // Engine links: #app=, #course=, #h- headings.
  function contentClick(event) {
    return handleContentLink(event, {
      ui: (id, anchor, options) => ui.reveal(id, anchor, options),
      app: (path) => {
        setPage(null);
        setPanel("preview");
        setAppNavigate({ path, key: Date.now() });
      },
      course: (path) => {
        const match = path.match(/^exercises\/(\d{2})(?:\/(problem|solution)\/(.+))?/);
        if (match && ids.includes(match[1])) {
          setPage(null);
          if (match[1] !== selected) choose(match[1]);
          else if (match[3] && match[2] === "problem") {
            setTab("playground");
            openFile(match[3]).catch((e) => setResult(e.message));
          }
        } else setResult("This link points to a course file that the workshop does not open: " + path);
      },
    });
  }
  // Every palette entry and shortcut maps to one of these.
  // They call the same functions as the buttons, with the same confirmations.
  const index = ids.indexOf(selected);
  const wait = busy ? "wait for the current operation to finish" : "";
  const noStep = exercise ? "" : "open a lesson first";
  function endTour() {
    setTourIndex(null);
    // Back to where the learner was, or to the step's primary control when
    // that element is gone (or was the page itself).
    const back = tourReturn.current;
    tourReturn.current = null;
    requestAnimationFrame(() => {
      const usable = (el) => el && el.isConnected && el !== document.body && !el.disabled && el.getClientRects().length;
      const primary = document.querySelector(".task-strip .primary:not(:disabled)") || document.querySelector('[data-tour="run"]');
      (usable(back) ? back : primary)?.focus({ preventScroll: true });
    });
    prefs.update({ tourDone: true });
    try {
      localStorage.setItem(TOUR_KEY, "done");
    } catch {}
  }
  const lessonOnly = (run, extra = "") => ({ disabled: noStep || wait || extra, run: () => (setPage(null), run()) });
  const commandTable = {
    "palette.open": { run: () => setPaletteOpen(true) },
    "shortcuts.open": { run: () => setShortcutsOpen(true) },
    "tour.start": lessonOnly(startTour),
    "tour.focus": { disabled: tourIndex === null ? "the tour is not open" : "", run: () => document.getElementById("tour-title")?.focus() },
    "preferences.open": { disabled: wait, run: () => setPage("preferences") },
    "theme.cycle": { run: () => prefs.update({ theme: nextTheme(prefs.ui.theme) }) },
    // Hidden, not just unavailable, when the course has no repository.
    "issue.report": { hidden: !issuesBase, run: () => setReportOpen(true) },
    "search.focus": { run: () => focusSearch() },
    "connection.retry": { run: () => connection.retry() },
    "nav.home": { disabled: wait, run: () => setPage("intro") },
    "nav.guide": { disabled: wait, run: () => setPage("guide") },
    "nav.finish": { disabled: wait, run: () => setPage("finished") },
    "nav.next": { disabled: wait || (!ids.length ? "no lessons" : index >= ids.length - 1 ? "this is the last step" : ""), run: () => choose(ids[index + 1]) },
    "nav.prev": { disabled: wait || (index < 1 ? (exercise ? "this is the first step" : "open a lesson first") : ""), run: () => choose(ids[index - 1]) },
    "nav.last": { disabled: wait || (!ids.length ? "no lessons" : ""), run: () => choose(ids[ids.length - 1]) },
    "nav.incomplete": { disabled: wait || (ids.some((id) => !completed.includes(id)) ? "" : "every step is complete"), run: () => choose(ids.find((id) => !completed.includes(id))) },
    "view.diff": lessonOnly(() => openDiff()),
    "view.playground": lessonOnly(() => setTab("playground")),
    "view.problem": lessonOnly(() => setTab("problem")),
    "view.solution": lessonOnly(() => setTab("solution")),
    "file.save": { disabled: noStep || wait || (!dirty ? "nothing to save" : ""), run: save },
    "tests.run": { disabled: noStep || wait || (testable ? "" : "this step has no tests"), run: test },
    "file.new": lessonOnly(() => (setTab("playground"), fileAction("create"))),
    "file.delete": lessonOnly(() => fileAction("delete"), file ? "" : "no file is open"),
    "playground.reset": lessonOnly(reset),
    "playground.solution": lessonOnly(() => replaceFrom(selected, "solution")),
    "playground.previous": lessonOnly(() => replaceFrom(ids[index - 1], "playground"), index < 1 ? "this is the first step" : ""),
    "playground.migrate": lessonOnly(migrate, index < 1 ? "this is the first step" : ""),
    "lesson.complete": lessonOnly(toggleComplete),
    // One key per pane: on narrow screens they switch tabs, elsewhere they open and focus the pane.
    ...Object.fromEntries(
      [["lesson", "lesson", "pane-lesson"], ["code", "workbench", "pane-workbench"], ["output", "output", "pane-output"]].map(([name, pane, id]) => [
        "pane.show." + name,
        {
          disabled: noStep,
          run: () => {
            setPage(null);
            if (tabbed) return showNarrowTab(name);
            if (panes.view[pane]) panes.setCollapsed(pane, false);
            requestAnimationFrame(() => document.getElementById(id)?.querySelector("[data-scroll-pane], .tabs, button")?.focus?.());
          },
        },
      ]),
    ),
    "pane.steps": { run: () => panes.setCollapsed("steps") },
    ...Object.fromEntries(
      ["lesson", "workbench", "output"].flatMap((name) => [
        ["pane." + name, { disabled: noStep, run: () => (setPage(null), panes.setCollapsed(name)) }],
        ["pane.maximise." + name, { disabled: noStep, run: () => (setPage(null), panes.maximise(name)) }],
      ]),
    ),
    "pane.maximise": {
      disabled: noStep,
      run: () => {
        if (panes.maximised) return panes.restore();
        const focused = document.activeElement?.closest?.("#pane-output, #pane-workbench, #pane-lesson")?.id.slice(5);
        setPage(null);
        panes.maximise(focused || "workbench");
      },
    },
    "layout.reset": { run: () => panes.reset() },
    ...Object.fromEntries(
      ["preview", "console", "tests", "actions", "processes", "saved", "update", "tools", "tutor"].map((name) => [
        "panel." + name,
        { disabled: noStep, run: () => (setPage(null), setPanel(name), panes.view.output && panes.setCollapsed("output", false)) },
      ]),
    ),
  };
  function runCommand(id) {
    const command = commandTable[id];
    if (!command || command.hidden) return false;
    if (command.disabled) {
      setActivity("Unavailable: " + command.disabled);
      // Ctrl/Cmd+S and Ctrl/Cmd+Enter never fall through to the browser.
      return id === "file.save" || id === "tests.run";
    }
    command.run();
    return true;
  }
  const runLatest = useRef(runCommand);
  runLatest.current = runCommand;
  useShortcuts(bindings, (id) => runLatest.current(id), { diffActive: Boolean(exercise && !page && tab === "diff") });
  usePaneCycle();
  // Skip links: open the pane if it is collapsed, then move focus into it.
  const skipTo = (pane) => {
    const name = pane === "lesson" ? "lesson" : "workbench";
    // On a narrow screen the skip link opens its tab.
    if (tabbed) showNarrowTab(pane === "lesson" ? "lesson" : "code");
    else if (panes.view[name] || panes.maximised && panes.maximised !== name) panes.setCollapsed(name, false);
    if (pane === "code" && tab !== "playground") setTab("playground");
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (pane === "lesson") focusInto(document.querySelector("#pane-lesson .lesson-panel"));
        else {
          editorRef.current?.focus();
          if (!document.getElementById("workbench-view")?.contains(document.activeElement))
            focusInto(document.querySelector("#workbench-view .cm-content") || document.getElementById("workbench-view"));
        }
      }),
    );
  };
  const reviewItems = useReviewItems();
  // Late header notices never move the panes between a press and its release.
  const bannersRef = useRef(null);
  useSteadyWhilePressed(bannersRef);
  // Opens a check question (review list and palette): its step, then focus.
  function openQuestion(step, qid) {
    setPage(null);
    if (step === selected && focusQuestion(step, qid)) return;
    questionStore.focusLater(step, qid);
    if (step !== selected) choose(step);
  }
  // Focus the sidebar search, showing the steps pane first when it is collapsed.
  function focusSearch(text) {
    if (panes.view.steps) panes.setCollapsed("steps", false);
    setTimeout(() => lessonSearch.current?.focus(text), 0);
  }
  // Opens a search result: its step (or course page), then scrolls the lesson to the match.
  function openSearchResult(result, terms) {
    if (result.kind === "page") setPage(result.id);
    else {
      setPage(null);
      if (result.id !== selected) choose(result.id);
    }
    revealMatch({ anchor: result.anchor, terms }, { root: () => (result.kind === "page" ? document : selectedRef.current === result.id ? document.querySelector("#pane-lesson") : null) });
  }
  const paletteItems = useMemo(() => {
    if (!paletteOpen) return [];
    const items = COMMANDS.filter((c) => !commandTable[c.id]?.hidden).map((c) => ({
      key: "command:" + c.id,
      kind: "command",
      label: c.label,
      keywords: [c.group, c.id],
      binding: bindings[c.id]?.[0],
      disabled: commandTable[c.id]?.disabled || "",
      run: () => runLatest.current(c.id),
    }));
    for (const t of THEMES)
      items.push({ key: "theme:" + t, kind: "command", label: "Theme: " + THEME_LABELS[t], keywords: ["theme", "colour", "color", "appearance"], detail: prefs.ui.theme === t ? "current" : "", run: () => prefs.update({ theme: t }) });
    for (const track of trackInfo?.tracks || [])
      items.push({
        key: "track:" + track.id,
        kind: "command",
        label: "Switch to track: " + track.title,
        keywords: ["track", "switch", track.id, track.runtime],
        detail: track.id === trackInfo.active ? "current" : track.steps + " steps",
        disabled: track.id === trackInfo.active ? "this is the current track" : wait,
        run: () => changeTrack(track.id),
      });
    for (const action of actions.actions)
      items.push({
        key: "action:" + action.id,
        kind: "command",
        label: "Run course action: " + action.label,
        keywords: [action.group || "", action.description || "", "action"],
        detail: action.destructive ? "Destructive; asks for typed confirmation" : action.group || "",
        disabled: actions.running ? "another action is running" : "",
        // Same entry point as the Actions panel button: the server's typed
        // confirmation still opens the confirmation dialog.
        run: () => (setPage(null), setPanel("actions"), actions.start(action)),
      });
    for (const module of course?.modules || [])
      for (const group of module.exercises || [{ id: module.id, title: "", steps: module.steps }])
        for (const id of group.steps || []) {
          const title = catalog.find((item) => item.id === id)?.title || "Exercise " + id;
          items.push({
            key: "lesson:" + id,
            kind: "lesson",
            label: stepNumber(stepLabels, id) + " " + title + (completed.includes(id) ? " ✓" : ""),
            keywords: [String(group.title || ""), String(module.title || "")],
            detail: [module.title, group.title].filter(Boolean).join(" › "),
            disabled: wait,
            run: () => {
              setPage(null);
              if (id !== selected) choose(id);
            },
          });
        }
    for (const item of reviewItems)
      items.push({
        key: "review:" + item.step + "/" + item.id,
        kind: "review",
        label: "Review again: " + (item.prompt || "Check question"),
        keywords: ["review", "question", "quiz", "check"],
        detail: "Step " + stepNumber(stepLabels, item.step) + (item.mark === "review" ? " · marked review again" : " · answered incorrectly"),
        disabled: wait,
        run: () => openQuestion(item.step, item.id),
      });
    for (const name of exercise ? files : [])
      items.push({
        key: "file:" + name,
        kind: "file",
        label: name,
        detail: "playground of " + selected,
        disabled: wait,
        run: () => {
          setPage(null);
          setTab("playground");
          openFile(name).catch((e) => setResult(e.message));
        },
      });
    return items;
    // Rebuilt while open when an operation starts or ends, or a list it shows
    // changes (files, course actions once /operations answers, questions to
    // review, the catalog, tracks), so an entry that was waiting or missing
    // appears without closing and reopening the palette. Each of these keeps
    // its identity between renders: state, a prop from TrackGate's state, or
    // the memoised review list.
  }, [paletteOpen, busy, actions.running, files, actions.actions, reviewItems, catalog, trackInfo]);
  // Grid tracks for the panes: CSS clamps each to its minimum size, so the
  // stored fractions apply at any window size and interface zoom.
  const narrow = panes.vclass === "narrow";
  const tabbed = narrow && !page && Boolean(exercise);
  const outputFull = panes.maximised === "output" || (tabbed && narrowTab === "output");
  const editorHidden = panes.view.editorHidden || (tabbed && narrowTab === "output");
  const lessonQuestions = exercise?.documents?.flatMap((doc) => doc.questions || []) || [];
  // Each tab keeps its scroll position: its pane's own, or the page's when a
  // short screen scrolls the page as a whole.
  const tabScroller = (name) => document.querySelector(name === "lesson" ? '[data-scroll-pane="lesson"]' : '[data-scroll-pane="workbench"]');
  const ownsScroll = (node) => node && /(auto|scroll)/.test(getComputedStyle(node).overflowY);
  function showNarrowTab(name) {
    if (name === narrowTab) return;
    const node = tabScroller(narrowTab);
    // When the page scrolls as a whole, keep the place within the pane: a
    // notice that arrives in the header meanwhile moves the pane down.
    tabScroll.current[narrowTab] = ownsScroll(node) ? { pane: node.scrollTop } : { page: node ? -node.getBoundingClientRect().top : document.scrollingElement.scrollTop, inPane: Boolean(node) };
    setNarrowTab(name);
    try {
      sessionStorage.setItem("icode:narrow-tab", name);
    } catch {}
  }
  useLayoutEffect(() => {
    if (!tabbed) return;
    const saved = tabScroll.current[narrowTab] || { pane: 0, page: 0 };
    const node = tabScroller(narrowTab);
    const apply = () => {
      if (ownsScroll(node)) node.scrollTop = saved.pane ?? 0;
      else if (saved.inPane && node) document.scrollingElement.scrollTop += node.getBoundingClientRect().top + saved.page;
      else document.scrollingElement.scrollTop = saved.page ?? 0;
    };
    apply();
    // Once more after the browser's own focus and scroll handling for the click.
    requestAnimationFrame(apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narrowTab, tabbed]);
  const shellColumns = panes.view.stepsHidden
    ? "minmax(0, 1fr)"
    : narrow
      ? "40px minmax(0, 1fr)"
      : panes.view.steps
        ? "40px 8px minmax(0, 1fr)"
        : // Steps leaves room for its splitter (8), the content padding (40), the
        // lesson (320), the lesson splitter (12) and the workbench (420).
        `clamp(180px, ${(panes.layout.steps * 100).toFixed(2)}%, min(400px, 100% - 800px)) 8px minmax(0, 1fr)`;
  const f = panes.layout.lesson.toFixed(4);
  const learningStyle = panes.maximised || tabbed
    ? { gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: "minmax(0, 1fr)" }
    : narrow
      ? {
          // Flex factors sum to 100: a track held at its minimum leaves the
          // other one all of the remaining height.
          gridTemplateColumns: "minmax(0, 1fr)",
          gridTemplateRows: panes.view.lesson ? "40px 12px minmax(0, 1fr)" : panes.view.workbench ? "minmax(0, 1fr) 12px 40px" : `minmax(120px, ${(f * 100).toFixed(2)}fr) 12px minmax(160px, ${((1 - f) * 100).toFixed(2)}fr)`,
        }
      : {
          gridTemplateRows: "minmax(0, 1fr)",
          gridTemplateColumns: panes.view.lesson
            ? "40px 12px minmax(0, 1fr)"
            : panes.view.workbench
              ? "minmax(0, 1fr) 12px 40px"
              : // Where even that is too narrow, the lesson gives way first.
                `clamp(min(320px, 100% - 432px), calc(${f} * (100% - 12px)), calc(100% - 432px)) 12px minmax(0, 1fr)`,
        };
  // Editor and output heights inside the workbench pane (layout pixels).
  const workH = workSize.height;
  let workStyle;
  if (workH > 0) {
    let editor = panes.view.output ? Math.max(160, workH - 190) : Math.round(Math.min(Math.max(panes.layout.editor * workH, 160), Math.max(160, workH - 48)));
    let output = outputFull ? Math.max(160, workH - 70) : Math.max(110, Math.round(workH - editor - 96));
    let body = null;
    // A failed run opens the results as a drawer under the pinned bar: they grow towards most of the column, the
    // editor gives way down to eight lines (never below), and the results scroll inside what is left. Without the
    // editor beside them, the results simply grow.
    if (run && !run.passed && run.status !== "cancelled" && !outputFull && !panes.view.output) {
      const grown = Math.max(output, Math.round(workH * FAILED_OUTPUT_SHARE));
      if (tabbed || editorHidden || drawerResized.current === run) output = grown;
      else {
        const lineH = editorRef.current?.defaultLineHeight || 22;
        const room = workH - barSize.height - DRAWER_CHROME;
        const keep = Math.min(editor, Math.round(KEEP_EDITOR_LINES * lineH + EDITOR_PADDING));
        // The results never get less room than before the run; on a short column the kept lines give way to that,
        // down to a few, so the code's first lines stay in view without scrolling.
        const least = Math.max(MIN_DRAWER_BODY, output);
        const floor = Math.min(keep, Math.max(Math.round(room - least), Math.round(FEW_EDITOR_LINES * lineH + EDITOR_PADDING)));
        editor = Math.max(floor, Math.min(editor, Math.round(room - grown)));
        body = Math.max(least, Math.round(room - editor));
        output = body;
      }
    }
    workStyle = { "--editor-h": editor + "px", "--output-h": output + "px", "--workbench-bar-h": Math.round(barSize.height) + "px" };
    if (body) workStyle["--output-body-max"] = body + "px";
  }
  return (
    <div className={theme.className} style={theme.style}>
      {exercise && !page && <SkipLinks onLesson={() => skipTo("lesson")} onCode={() => skipTo("code")} />}
      <header className="app-header">
      <div className="topbar">
        <div className="brand">
          <HippoLogo
            motion={prefs.ui.motion}
            enabled={prefs.ui.logoAnimation}
            paused={busy || paletteOpen || shortcutsOpen || tourIndex !== null || Boolean(actions.confirm)}
          />
          <div>
            <strong>Icode Workshop</strong>
            <small>Learn by building</small>
          </div>
        </div>
        <div className="top-actions">
          {course?.title && <span className="mode">{course.title}</span>}
          <TrackButton info={trackInfo} onOpen={() => setPage("preferences")} disabled={busy} />
          <ConnectionStatus state={connection.state} onRetry={connection.retry} />
          <TipButton
            iconOnly
            icon="command"
            label="Commands"
            tip="Command palette"
            binding={shortBinding(bindings["palette.open"])}
            align="end"
            className="commands-button"
            data-ui="palette"
            onClick={() => setPaletteOpen(true)}
            aria-keyshortcuts="Control+Shift+P Meta+Shift+P Control+K Meta+K"
          />
          <TipButton
            iconOnly
            icon="keyboard"
            label="Shortcuts"
            tip="Keyboard shortcuts"
            binding={shortBinding(bindings["shortcuts.open"])}
            align="end"
            className="commands-button"
            data-ui="shortcuts"
            onClick={() => setShortcutsOpen(true)}
            aria-keyshortcuts="Shift+?"
          />

        </div>
      </div>
      <p id="results-live" className="visually-hidden" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
      <div className="activity-row">
        <div
          className="activity-bar"
          role="log"
          aria-live="polite"
          aria-label="Workshop activity"
        >
          {busy ? (
            <>
              <span className="spinner" aria-hidden="true" />
              {activity || "Working"} <span aria-live="off">· {elapsed}s</span>
            </>
          ) : (
            "Ready"
          )}
          {busy && testController.current && (
            <button onClick={() => testController.current?.abort()}>
              Cancel test run
            </button>
          )}
        </div>
        {/* The update check answers after the first paint. Its notice sits beside the status row (not inside its live log), out of the layout, so it never moves the panes. */}
        <UpdateBanner busy={busy} onOpen={() => setPanel("update")} />
      </div>
      {/* Status, cost, setup and course notices stay in the header: they are
          in view whatever the panes below are scrolled to. */}
      <div className="header-banners" ref={bannersRef}>
        <ConnectionBanner connection={connection} />
        <WarningBanner
          warnings={warnings}
          dismissed={prefs.ui.dismissedWarnings}
          onDismissForever={(id) => prefs.update({ dismissedWarnings: [...prefs.ui.dismissedWarnings, id] })}
        />
        <IndicatorBanner indicators={indicators} />
        <SetupBanner />
        <Notifications sandboxOrigin={sandboxOrigin} />
      </div>
      </header>
      <UiNotice notice={ui.notice} onDismiss={ui.dismiss} />
      {paletteOpen && (
        <PanelBoundary name="command palette">
          <CommandPalette items={paletteItems} onClose={() => setPaletteOpen(false)} onTextSearch={(text) => focusSearch(text)} />
        </PanelBoundary>
      )}
      {shortcutsOpen && (
        <ShortcutsDialog
          motion={prefs.ui.motion}
          logoAnimation={prefs.ui.logoAnimation}
          bindings={bindings}
          onClose={() => setShortcutsOpen(false)}
          onTour={exercise ? () => (setShortcutsOpen(false), startTour()) : undefined}
          onReport={issuesBase ? () => (setShortcutsOpen(false), setReportOpen(true)) : undefined}
        />
      )}
      {reportOpen && issuesBase && (
        <ReportIssueDialog
          base={issuesBase}
          info={{
            stepNumber: exercise ? stepNumber(stepLabels, selected) : undefined,
            stepTitle: exercise?.title,
            track: trackInfo ? trackInfo.tracks.find((t) => t.id === trackInfo.active)?.title : undefined,
          }}
          onClose={() => setReportOpen(false)}
        />
      )}
      {tourIndex !== null && exercise && (
        <Tour
          motion={prefs.ui.motion}
          logoAnimation={prefs.ui.logoAnimation}
          index={tourIndex}
          onIndex={setTourIndex}
          onClose={endTour}
          stops={tourStops(Boolean(trackInfo), { tests: testable })}
          focusKeys={bindings["tour.focus"]?.[0] ? formatBinding(bindings["tour.focus"][0], isMac()).join(" ") : ""}
          onShow={(stop) => {
            if (stop.view && tab !== stop.view) setTab(stop.view);
            // On a narrow screen each stop opens the tab that holds its target.
            const narrowTabFor = { lesson: "lesson", code: "code", strip: "code", run: "code", views: "code", output: "output" }[stop.id];
            if (tabbed && narrowTabFor) showNarrowTab(narrowTabFor);
            if (stop.id === "lesson" && panes.view.lesson) panes.setCollapsed("lesson", false);
            if (["code", "strip", "run", "views"].includes(stop.id) && panes.view.workbench) panes.setCollapsed("workbench", false);
            if (stop.id === "output" && panes.view.output) panes.setCollapsed("output", false);
          }}
        />
      )}
      {actions.confirm && (
        <ConfirmDialog
          title={"Confirm: " + (actions.run?.label || "course action")}
          message={actions.confirm.message}
          expected={actions.confirm.expected}
          confirmLabel="Continue"
          onConfirm={(typed) => actions.answer(typed)}
          onCancel={() => actions.answer("")}
        />
      )}
      <div className="shell" ref={shellRef} data-viewport={panes.vclass} data-maximised={panes.maximised || undefined} style={{ gridTemplateColumns: shellColumns }}>
        {/* One landmark for the steps pane, its rail and its splitter; it adds no box. */}
        <aside className="steps-region" aria-label="Course navigation">
        {!panes.view.stepsHidden && (panes.view.steps || narrow) && (
          <PaneRail pane="steps" expanded={!panes.view.steps} binding={shortBinding(bindings["pane.steps"])} onExpand={() => panes.setCollapsed("steps", !panes.view.steps)} />
        )}
        <div
          id="pane-steps"
          className={"sidebar" + (panes.view.steps || panes.view.stepsHidden ? " pane-hidden" : "") + (narrow ? " pane-overlay" : "")}
        >
          <div className="pane-bar sidebar-bar">
            <span className="pane-title">Steps</span>
            <StepListActions ids={ids} completed={completed} busy={busy} bindings={bindings} onChoose={choose} modules={course?.modules} onModules={setModules} />
            <PaneControls pane="steps" panes={panes} bindings={bindings} maximisable={false} />
          </div>
          <h2 className="course-title">{course?.title || "Course"}</h2>
          <StepSummary ids={ids} completed={completed} />
          <LessonSearch ref={lessonSearch} api={api} labels={stepLabels} disabled={busy} onOpen={openSearchResult} onReport={issuesBase ? () => setReportOpen(true) : undefined} />
          <nav className="course-pages" aria-label="Course pages">
            <button disabled={busy} aria-current={page === "intro" ? "page" : undefined} onClick={() => setPage("intro")}>Course home</button>
            <button disabled={busy} aria-current={page === "guide" ? "page" : undefined} onClick={() => setPage("guide")}>Guide</button>
            {(contentConfig?.support || contentConfig?.community) && (
              <button disabled={busy} aria-current={page === "support" ? "page" : undefined} onClick={() => setPage("support")}>Support</button>
            )}
            <button disabled={busy} aria-current={page === "finished" ? "page" : undefined} onClick={() => setPage("finished")}>Finish</button>
            <button disabled={busy} data-ui="preferences" aria-current={page === "preferences" ? "page" : undefined} onClick={() => setPage("preferences")}>Preferences</button>
          </nav>
          <StepList course={course} ids={ids} catalog={catalog} completed={completed} selected={selected} busy={busy} onChoose={choose} labels={stepLabels} moduleChoices={prefs.ui.modules} onModules={setModules} trackTitle={trackTitle} />
          <ReviewList disabled={busy} items={reviewItems} onOpen={openQuestion} labels={stepLabels} />
          {trackInfo && <TrackDoctor track={trackInfo.tracks.find((t) => t.id === trackInfo.active)} />}
          <div className="sidebar-footer">
            Each step keeps its own copy of your code, saved in your course
            folder.
          </div>
        </div>
        {!narrow && !panes.view.stepsHidden && (
          <Splitter
            orientation="vertical"
            label="Resize the steps pane"
            controls="steps"
            value={panes.layout.steps}
            collapsed={panes.view.steps}
            container={shellRef}
            limits={LIMITS.steps}
            onChange={(v, commit) => panes.setSize("steps", v, commit)}
            onToggle={() => panes.setCollapsed("steps")}
            onReset={() => panes.setSize("steps", DEFAULT_LAYOUTS[panes.vclass].steps, true)}
          />
        )}
        </aside>
        <main className={!page && exercise ? "content lesson-view" : "content"} data-scroll-pane="content">
          {page === "preferences" && (
            <PanelBoundary name="preferences page">
              <PreferencesPage prefs={prefs} resolvedTheme={theme.resolved} onClose={exercise ? () => setPage(null) : null} track={trackInfo && { info: trackInfo, busy, onSwitch: (id) => changeTrack(id) }} />
            </PanelBoundary>
          )}
          {page && page !== "preferences" && (
            <PanelBoundary name="course page" resetKey={page}>
            <CoursePage
                  trackTitle={trackTitle}
                  moduleChoices={prefs.ui.modules}
                  onModules={setModules}
                  labels={stepLabels}
              name={page}
              stepId={selected}
              config={contentConfig}
              course={course}
              ids={ids}
              completed={completed}
              catalog={catalog}
              onChoose={(id) => {
                setPage(null);
                if (id !== selected) choose(id);
              }}
              onClose={exercise ? () => setPage(null) : null}
              onLink={contentClick}
            />
            </PanelBoundary>
          )}
          {page ? null : exercise ? (
            <>
              <StepHeader
                course={course}
                ids={ids}
                selected={selected}
                exercise={exercise}
                testState={testState}
                testRun={run}
                busy={busy}
                bindings={bindings}
                onChoose={choose}
                onReport={issuesBase ? () => setReportOpen(true) : undefined}
                onActions={() => {
                  runCommand("panel.actions");
                  if (tabbed) showNarrowTab("output");
                  revealOutput();
                }}
                labels={stepLabels}
              />
              {tabbed && (
                <NarrowTabs
                  current={narrowTab}
                  onSelect={showNarrowTab}
                  bindings={bindings}
                  status={{
                    lesson: lessonQuestions.length ? "Questions " + lessonQuestions.filter((q) => questionProgress[selected]?.[q.id]?.status).length + "/" + lessonQuestions.length : "",
                    code: dirty ? "Unsaved" : "",
                    output: run ? runStatus : "",
                  }}
                />
              )}
              <div className="learning-layout" ref={layoutRef} data-stacked={narrow || undefined} data-tab={tabbed ? narrowTab : undefined} style={learningStyle}>
                {!tabbed && panes.view.lesson && <PaneRail pane="lesson" binding={shortBinding(bindings["pane.lesson"])} onExpand={() => panes.setCollapsed("lesson", false)} />}
                <section id="pane-lesson" className={"pane lesson-pane" + ((tabbed ? narrowTab !== "lesson" : panes.view.lesson || panes.view.lessonHidden) ? " pane-hidden" : "")} aria-label="Lesson" {...(tabbed ? { role: "tabpanel", "aria-labelledby": "narrow-tab-lesson" } : {})}>
                <div className="pane-bar">
                  <span className="pane-title">Lesson</span>
                  <PaneControls pane="lesson" panes={panes} bindings={bindings} />
                </div>
                <PanelBoundary name="lesson panel" resetKey={selected}>
                <article className="lesson-panel" data-scroll-pane="lesson" onClick={(event) => {
                  if (contentClick(event)) return;
                  const href = event.target.closest("a")?.getAttribute("href");
                  if (href?.startsWith("#file=")) {
                    event.preventDefault();
                    if (!busy) { setTab("playground"); openFile(decodeURIComponent(href.slice(6))).catch(e=>setResult(e.message)); }
                  } else if (href === "#comparison") {
                    event.preventDefault(); if (!busy) openDiff();
                  } else if (href?.startsWith("#diff=")) {
                    // Lesson diff links: #diff=step|next|prev|<a>..<b> (DiffLink).
                    event.preventDefault();
                    const sides = resolveDiffLink(decodeURIComponent(href.slice(6)), { selected, ids });
                    if (!busy && sides) openDiff({ a: sides[0], b: sides[1] });
                    else if (!sides) setResult("This diff link does not apply to this lesson.");
                  }
                }}>
                  <div className="eyebrow">STEP · {stepNumber(stepLabels, selected)}</div>
                  <QuestionSummary step={selected} questions={exercise.documents?.flatMap((doc) => doc.questions || [])} />
                  {exercise.lesson?.html !== undefined ? (
                    <LessonHtml html={exercise.lesson.html} toc={exercise.lesson.toc} sandboxOrigin={sandboxOrigin} label={exercise.title} stepId={selected} softWrap={prefs.ui.softWrap} />
                  ) : (
                    <Prose>{exercise.instructions}</Prose>
                  )}
                  {exercise.documents?.filter(doc => doc.path !== exercise.lesson?.path).map(doc => (
                    <details key={doc.path}><summary>{doc.title}</summary>{doc.html !== undefined ? <LessonHtml html={doc.html} toc={[]} sandboxOrigin={sandboxOrigin} stepId={selected} softWrap={prefs.ui.softWrap} /> : <Prose>{doc.content}</Prose>}</details>
                  ))}
                  <ExerciseComplete app={appInfo} hasTests={testable} />
                  {exercise.media && (
                    <section className="lesson-media">
                      {exercise.media.src && (
                        <video
                          controls
                          crossOrigin={
                            exercise.media.captions ? "anonymous" : undefined
                          }
                          preload="metadata"
                          src={exercise.media.src}
                          aria-label="Lesson video"
                        >
                          {exercise.media.captions && (
                            <track
                              kind="captions"
                              src={exercise.media.captions}
                              srcLang="en"
                              label="English"
                              default
                            />
                          )}
                        </video>
                      )}
                      {exercise.media.transcript && (
                        <details>
                          <summary>Lesson transcript</summary>
                          <Prose>{exercise.media.transcript}</Prose>
                        </details>
                      )}
                    </section>
                  )}
                  <div className="lesson-nav">
                    <button
                      disabled={busy || ids.indexOf(selected) === 0}
                      onClick={() => choose(ids[ids.indexOf(selected) - 1])}
                    >
                      ← Previous
                    </button>
                    <button disabled={busy} onClick={toggleComplete}>
                      {completed.includes(selected)
                        ? "Mark incomplete"
                        : "Mark complete"}
                    </button>
                    <button
                      disabled={
                        busy || ids.indexOf(selected) === ids.length - 1
                      }
                      onClick={() => choose(ids[ids.indexOf(selected) + 1])}
                    >
                      Next →
                    </button>
                  </div>
                  <small>
                    Completion is self-reported and saved with this course on
                    disk. Test results are reported separately.
                  </small>
                </article>
                </PanelBoundary>
                </section>
                {!panes.maximised && !tabbed && (
                  <Splitter
                    orientation={narrow ? "horizontal" : "vertical"}
                    label="Resize the lesson and the workbench"
                    controls="lesson"
                    value={panes.layout.lesson}
                    collapsed={panes.view.lesson}
                    container={layoutRef}
                    gap={12}
                    limits={narrow ? LIMITS.stacked(12) : LIMITS.lesson(12)}
                    onChange={(v, commit) => panes.setSize("lesson", v, commit)}
                    onToggle={() => panes.setCollapsed("lesson")}
                    onReset={() => panes.setSize("lesson", DEFAULT_LAYOUTS[panes.vclass].lesson, true)}
                  />
                )}
                <section id="pane-workbench" className={"pane work-pane" + ((tabbed ? narrowTab === "lesson" : panes.view.workbench || panes.view.workHidden) ? " pane-hidden" : "")} aria-label="Workbench" {...(tabbed ? { role: "tabpanel", "aria-labelledby": "narrow-tab-" + (narrowTab === "output" ? "output" : "code") } : {})}>
                <div className="pane-bar">
                  <span className="pane-title">Workbench</span>
                  <PaneControls pane="workbench" panes={panes} bindings={bindings} />
                </div>
                <div className="workspace-column" data-scroll-pane="workbench" ref={workColumn} style={workStyle}>
                  <PanelBoundary name="code workbench" resetKey={selected}>
                  {/* The task strip and the toolbar stay at the top of the scrolling column, so Run tests and the
                      code views stay in reach while the column scrolls to the results. */}
                  <div className={"workbench-bar" + (editorHidden ? " pane-hidden" : "")} ref={observeBar}>
                    <section className="task-strip" aria-label="What to do" data-tour="strip">
                      <span className="task-where">
                        <span className="task-label">What to do</span>
                        <span className="task-step">Step {stepNumber(stepLabels, selected)}</span>
                      </span>
                      <div className="task-text">
                        <TaskLine text={task?.text ?? ""} />
                      </div>
                      {/* The status and the actions stay together on the strip's first row; the task gives way. */}
                      <div className="task-actions">
                        <span className="task-status">{stripStatus}</span>
                        {next === "failures" && (
                          <Tip text="Opens the test results at the top, where the first failing check is named. Changes nothing.">
                            <Button variant="primary" onClick={showFailures}>See what failed</Button>
                          </Tip>
                        )}
                        {next === "next" && (
                          <Tip text={(testable ? "All tests pass. Opens step " : "Opens step ") + stepNumber(stepLabels, nextId) + "; your code for this step is kept."} binding={bindings["nav.next"]?.[0]}>
                            <Button variant="primary" disabled={busy} onClick={() => choose(nextId)}>Next step →</Button>
                          </Tip>
                        )}
                        {testable && (
                          <Tip text={runTip} binding={bindings["tests.run"]?.[0]}>
                            <Button variant={next === "run" ? "primary" : "secondary"} disabled={busy} onClick={test} data-ui="run-tests" data-tour="run">
                              Run tests
                            </Button>
                          </Tip>
                        )}
                      </div>
                    </section>
                    <div className="workbench-toolbar">
                      <TabList aria-label="Code view" data-tour="views">
                        {["playground", "problem", "solution", "diff"].map((item) => (
                          <Tip key={item} text={VIEWS[item].tip}>
                            <Tab
                              selected={tab === item}
                              data-ui={{ playground: "your-code", problem: "starter", solution: "solution", diff: "compare" }[item]}
                              aria-controls="workbench-view"
                              disabled={busy}
                              onClick={() => {
                                setMenuOpen(false);
                                item === "diff" ? openDiff() : setTab(item);
                              }}
                            >
                              {VIEWS[item].label}
                            </Tab>
                          </Tip>
                        ))}
                      </TabList>
                      <div className="toolbar-actions">
                        {readOnlyView ? (
                          <>
                            <Tip text={"Choose which " + VIEWS[tab].label.toLowerCase() + " file to read. Changes nothing."}>
                              <Select aria-label="Reference file" value={referenceFile} disabled={busy} onChange={(e) => openReference(e.target.value)}>
                                {referenceFiles.map((name) => (
                                  <option key={name}>{name}</option>
                                ))}
                              </Select>
                            </Tip>
                            {tab === "problem" ? (
                              <Tip text="Replaces all your files for this step with the starter. Destructive: asks first, and keeps a backup of your current code.">
                                <Button variant="danger" disabled={busy} onClick={reset} data-ui="reset">
                                  Reset your code to the starter
                                </Button>
                              </Tip>
                            ) : (
                              <Tip text="Copies the solution over your code, so you can run it or move on. Destructive: asks first, and keeps a backup of your current code.">
                                <Button variant="danger" disabled={busy} onClick={() => replaceFrom(selected, "solution")} data-ui="replace-with-solution">
                                  Replace your code with the solution
                                </Button>
                              </Tip>
                            )}
                          </>
                        ) : tab === "playground" ? (
                          <>
                            <Tip text="Choose which of your files to edit. Changes nothing.">
                              <Select aria-label="Project file" disabled={busy} value={file} onChange={(e) => openFile(e.target.value).catch((e) => setResult(e.message))}>
                                {files.map((name) => (
                                  <option key={name}>{name}</option>
                                ))}
                              </Select>
                            </Tip>
                            <Tip text={dirty ? "Saves this file to your course folder. Run tests also saves first." : "Nothing to save: this file matches your course folder."} binding={bindings["file.save"]?.[0]}>
                              <Button disabled={busy || !dirty || !file} onClick={save} data-ui="save">
                                Save
                              </Button>
                            </Tip>
                          </>
                        ) : null}
                        <span className="menu-host">
                          <Tip text="More actions for this view: files, resets, the previous step and editors. Changes nothing until you choose one.">
                            <Button
                              variant="icon"
                              icon="more"
                              label="More actions"
                              title=""
                              data-ui="more-actions"
                              aria-expanded={menuOpen}
                              aria-controls={menuOpen ? "workbench-menu" : undefined}
                              onClick={() => setMenuOpen((open) => !open)}
                            />
                          </Tip>
                          {menuOpen && (
                            <div
                              id="workbench-menu"
                              className="workbench-menu"
                              role="group"
                              aria-label="More actions"
                              onKeyDown={(event) => {
                                if (event.key === "Escape") {
                                  setMenuOpen(false);
                                  event.currentTarget.parentElement.querySelector("button")?.focus();
                                }
                              }}
                            >
                              {tab === "playground" && (
                                <>
                                  {menuItem("Reload from disk", "Reads this file from your course folder again, for example after editing it in another editor. Asks first if you have unsaved edits.", () => openFile(file).catch((e) => setResult(e.message)), !file)}
                                  {menuItem("New file", "Adds a file to your code. Asks for a name.", () => fileAction("create"))}
                                  {menuItem("Rename", "Renames this file in your code. Asks for the new name.", () => fileAction("rename"), !file)}
                                  {menuItem("Delete", "Deletes this file from your code. Destructive: asks first.", () => fileAction("delete"), !file, true)}
                                  <hr />
                                  {menuItem("Reset this file to the starter", "Replaces only this file with its starter version. Destructive: asks first, and saves a copy of your code.", () => resetFile(file), !file, true)}
                                  {menuItem("Reset your code to the starter", "Replaces all your files for this step with the starter. Destructive: asks first, and keeps a backup of your current code.", reset, false, true)}
                                  {menuItem("Restore a backup", "Brings back your code from a backup taken before a reset or replace. Destructive: asks which backup, then replaces your files.", restoreBackup)}
                                  <hr />
                                  {menuItem("Start from your previous step's code", (position < 1 ? "Not available on the first step. " : "") + "Replaces your code for this step with what you wrote in the previous step. Destructive: asks first, and keeps a backup.", () => replaceFrom(ids[position - 1], "playground"), position < 1, true)}
                                  {menuItem("Bring your code from the previous step", (position < 1 ? "Not available on the first step. " : "") + "Applies the changes you made in the previous step on top of this step's starter. Asks first, and keeps a backup.", migrate, position < 1)}
                                  <hr />
                                </>
                              )}
                              {editors.some((e) => e.available) && (
                                <>
                                  <label className="field">
                                    Editor{" "}
                                    <Tip text="The editor that Open in editor uses. Changes nothing.">
                                      <Select aria-label="Editor" value={editorId} disabled={busy} onChange={(e) => setEditorId(e.target.value)}>
                                        {editors
                                          .filter((e) => e.available)
                                          .map((e) => (
                                            <option key={e.id} value={e.id}>
                                              {e.label}
                                            </option>
                                          ))}
                                      </Select>
                                    </Tip>
                                  </label>
                                  {menuItem("Open in editor", "Opens " + (shownFile || "this file") + " in the chosen editor. Changes you save there appear here.", launchInEditor, !shownFile)}
                                </>
                              )}
                              {menuItem("Open in VS Code", "Opens " + (shownFile || "this file") + " in VS Code through a vscode: link. Changes you save there appear here.", openEditor, !shownFile)}
                            </div>
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                  <section className={"workbench" + (editorHidden ? " pane-hidden" : "")} data-live-reload={liveReload}>
                    <p className="tab-description" id="workbench-view-description">
                      <strong>{VIEWS[tab]?.label}</strong>: {VIEWS[tab]?.line}
                      {tab !== "diff" && shownFile ? <span className="tab-file"> · {shownFile}</span> : null}
                    </p>
                    {tab === "playground" && diskChange?.name === file && (
                      <div className="disk-change" role="alert">
                        {file} changed on disk while you have unsaved edits.{" "}
                        <Tip text="Replaces your unsaved edits with the file on disk. Destructive: your unsaved edits are lost.">
                          <Button
                            onClick={() => {
                              setDraft(diskChange.code);
                              setDirty(false);
                              setDiskChange(null);
                            }}
                          >
                            Load disk version
                          </Button>
                        </Tip>{" "}
                        <Tip text="Keeps your edits here. Saving later overwrites the file on disk.">
                          <Button onClick={() => setDiskChange(null)}>Keep my edits</Button>
                        </Tip>
                      </div>
                    )}
                    <div id="workbench-view" role="tabpanel" aria-label={VIEWS[tab]?.label} aria-describedby="workbench-view-description" data-tour={tab === "playground" ? "code" : undefined}>
                    {tab === "playground" ? (
                      <Suspense fallback={<div className="code">Loading the editor…</div>}>
                        <CodeEditor
                          viewRef={editorRef}
                          disabled={busy || !file}
                          label="Your code editor"
                          describedBy="editor-keys-description"
                          fileName={file}
                          value={draft}
                          softWrap={prefs.ui.softWrap}
                          dark={theme.resolved !== "light"}
                          onChange={(code) => {
                            setDraft(code);
                            setDirty(true);
                            setCodeEdited(true);
                          }}
                        />
                      </Suspense>
                    ) : tab === "diff" ? (
                      <DiffView
                        catalog={catalog}
                        labels={stepLabels}
                        selected={selected}
                        initial={diffInitial}
                        layout={prefs.ui.diffLayout}
                        onLayout={(diffLayout) => prefs.update({ diffLayout })}
                        dirty={dirty}
                        busy={busy}
                        onOpenFile={(name, line) => openAtLine(name, line).catch((e) => setResult(e.message))}
                        onSynced={(step, name) => {
                          setWorkspaceKey((k) => k + 1);
                          if (step === selected) refreshFiles().catch(() => {});
                          if (step === selected && name === file)
                            api("/file?id=" + selected + "&name=" + encodeURIComponent(name))
                              .then((item) => { setDraft(item.code); setDirty(false); })
                              .catch(() => {});
                        }}
                        onMessage={setResult}
                      />
                    ) : (
                      <HighlightedCode
                        side={selected + "." + tab}
                        path={referenceFile}
                        code={referenceCode}
                        empty="Empty reference file."
                        label={"Read-only " + VIEWS[tab].label.toLowerCase() + " code"}
                      />
                    )}
                    </div>
                    {tab === "playground" && (
                      <p id="editor-keys-description" hidden>
                        {EDITOR_KEYS}
                      </p>
                    )}
                    <div className="editor-footer">
                      <span>
                        {tab === "playground" ? (dirty ? "Unsaved changes" : "Saved") : "Read-only"}
                      </span>
                      {tab === "playground" && (
                        <span className="editor-keys" aria-hidden="true">
                          <span className="editor-keys-long">{EDITOR_KEYS}</span>
                          <span className="editor-keys-short">{EDITOR_KEYS_SHORT}</span>
                        </span>
                      )}
                      <span>{runtimeName(exercise.runtime)}</span>
                    </div>
                  </section>
                  </PanelBoundary>
                  {!editorHidden && !tabbed && (
                    <Splitter
                      orientation="horizontal"
                      label="Resize the editor and the output"
                      controls="output"
                      value={panes.layout.editor}
                      collapsed={panes.view.output}
                      container={workRef}
                      limits={LIMITS.editor}
                      onChange={(v, commit) => {
                        drawerResized.current = run;
                        panes.setSize("editor", v, commit);
                      }}
                      onToggle={() => panes.setCollapsed("output")}
                      onReset={() => {
                        drawerResized.current = run;
                        panes.setSize("editor", DEFAULT_LAYOUTS[panes.vclass].editor, true);
                      }}
                    />
                  )}
                  <PanelBoundary name="output panel" resetKey={selected}>
                  <section id="pane-output" className={"output-panel" + (tabbed ? (narrowTab === "code" ? " pane-hidden" : "") : panes.view.output ? " output-collapsed" : "") + (outputFull ? " output-maximised" : "")} aria-label="Output">
                    <div className="output-head">
                    <div className="output-tabs" ref={outputTabs}>
                    <TabList aria-label="Output panels">
                      {["preview", "tools", "console", "tests", "actions", "processes", "saved", "update", "tutor"].map(
                        (item) => (
                          <Tip key={item} text={OUTPUT_TIPS[item] + " Changes nothing."} binding={bindings["panel." + item]?.[0]}>
                            <Tab
                              selected={panel === item}
                              data-ui={item === "tests" ? "test-results" : item}
                              onClick={() => {
                                setPanel(item);
                                if (panes.view.output) panes.setCollapsed("output", false);
                              }}
                            >
                              {item === "tests"
                                ? "Test results"
                                : item === "saved"
                                  ? "Saved"
                                : item === "actions" && actions.running
                                  ? "Actions ●"
                                  : item[0].toUpperCase() + item.slice(1)}
                            </Tab>
                          </Tip>
                        ),
                      )}
                    </TabList>
                    </div>
                    <TabOverflow row={outputTabs} noun="panels" />
                    <PaneControls pane="output" panes={panes} bindings={bindings} collapsed={panes.view.output} />
                    </div>
                    <div className="output-body">
                    {panel === "saved" ? (
                      <SavedPanel
                        selected={selected}
                        refreshKey={workspaceKey}
                        busy={busy}
                        setBusy={setBusy}
                        onRestored={async (data) => {
                          await refreshFiles();
                          setFile(data.entry);
                          setDraft(data.code);
                          setDirty(false);
                          if (typeof data.previewRestarted === "string") setPreview(data.previewRestarted);
                          setWorkspaceKey((k) => k + 1);
                        }}
                        onDiff={(side) => openDiff({ a: side, b: selected + ".playground" })}
                      />
                    ) : panel === "update" ? (
                      <UpdatePanel
                        busy={busy}
                        setBusy={setBusy}
                        onUpdated={() =>
                          api("/exercises")
                            .then(({ ids, exercises, course }) => {
                              setCourse(course);
                              setIds(ids);
                              setCatalog(exercises);
                              setWorkspaceKey((k) => k + 1);
                            })
                            .catch(() => {})
                        }
                      />
                    ) : panel === "actions" ? (
                      <ActionsPanel state={actions} backLink={backLink} />
                    ) : panel === "processes" ? (
                      <ProcessesPanel />
                    ) : panel === "tutor" ? (
                      <div className="tutor-panel">
                        {!tutorEnabled ? (
                          <p>
                            The tutor is not configured. Set a model endpoint
                            and model on the workshop server to enable it.
                          </p>
                        ) : (
                          <>
                            <p>
                              Asking sends this lesson, the saved selected file
                              and recent conversation to your configured model.
                              Unsaved edits are not sent. Answers are guidance,
                              not verified test results.
                            </p>
                            <div
                              className="tutor-conversation"
                              aria-label="Tutor conversation"
                            >
                              {conversation.map((message, index) => (
                                <section key={index}>
                                  <strong>
                                    {message.role === "user" ? "You" : "Tutor"}
                                  </strong>
                                  <Prose>{message.content}</Prose>
                                </section>
                              ))}
                            </div>
                            <label htmlFor="tutor-question">
                              Ask about this lesson
                            </label>
                            <textarea
                              id="tutor-question"
                              maxLength={4000}
                              value={question}
                              disabled={busy}
                              onChange={(e) => setQuestion(e.target.value)}
                            />
                            <button
                              className="primary"
                              disabled={busy || !question.trim()}
                              onClick={ask}
                            >
                              Ask tutor
                            </button>
                          </>
                        )}
                        {tutorError && <p role="alert">{tutorError}</p>}
                      </div>
                    ) : panel === "preview" && appInfo?.type ? (
                      <div className="tools-panel app-panel">
                        <div className="app-panel-head">
                          <span>{appInfo.type === "export" ? "Export app: console output and exported values" : "Workshop-served app"}</span>
                          <label className="field">
                            Variant{" "}
                            <Select
                              aria-label="App variant"
                              value={appVariant}
                              onChange={(e) => {
                                const v = e.target.value;
                                setAppVariant(v);
                                api("/content/app?id=" + encodeURIComponent(selected) + "&variant=" + v).then(setAppInfo).catch(() => {});
                              }}
                            >
                              <option value="playground">Your code</option>
                              <option value="problem">Starter</option>
                              <option value="solution">Solution</option>
                            </Select>
                          </label>
                          <label>
                            <input type="checkbox" checked={reloadPreview} onChange={(e) => setReloadPreview(e.target.checked)} /> Reload when your code changes
                          </label>
                        </div>
                        {sandboxOrigin && appInfo.url && (
                          <AppBrowser
                            base={appInfo.url}
                            initialRoute={appInfo.type === "export" ? "/" : appInfo.initialRoute}
                            kind="sandbox"
                            sandboxOrigin={sandboxOrigin}
                            title={"App preview " + selected}
                            reloadKey={previewKey}
                            navigate={appNavigate}
                          />
                        )}
                        <BrowserTests
                          key={selected + appVariant}
                          id={selected}
                          variant={appVariant}
                          tests={appInfo.browserTests}
                          sandboxOrigin={sandboxOrigin}
                          onSummary={(status) => setActivity("Browser tests " + status)}
                        />
                      </div>
                    ) : panel === "preview" && exercise.preview ? (
                      <div className="tools-panel">
                        <button
                          disabled={busy}
                          onClick={() => previewAction(!preview)}
                        >
                          {preview ? "Stop app" : "Start app"}
                        </button>
                        {preview && (
                          <button
                            disabled={busy}
                            onClick={() => previewAction(true)}
                          >
                            Restart app
                          </button>
                        )}
                        <p>
                          Preview target: {preview ? previewVariant : variant}
                        </p>
                        <label>
                          <input
                            type="checkbox"
                            checked={reloadPreview}
                            onChange={(e) => setReloadPreview(e.target.checked)}
                          />{" "}
                          Reload preview when playground files change
                        </label>
                        {portConflict && !preview && (
                          <FreePort
                            port={portConflict}
                            onFreed={(message) => {
                              setPortConflict(null);
                              setResult(message);
                            }}
                          />
                        )}
                        {preview && (
                          <>
                            <ExternalLink href={preview}>
                              Open preview externally
                            </ExternalLink>
                            <AppBrowser
                              base={preview}
                              kind="preview"
                              title="Live preview"
                              reloadKey={previewKey}
                              navigate={appNavigate}
                            />
                          </>
                        )}
                      </div>
                    ) : panel === "tools" ? (
                      <div className="tools-panel">
                        <h3>Connected services</h3>
                        <p>
                          Load a read-only snapshot from a configured service.
                        </p>
                        {integrations.map((item) => (
                          <p key={item.id}>
                            <button
                              disabled={busy || !item.enabled}
                              onClick={() => loadIntegration(item.id)}
                            >
                              {item.title}
                            </button>{" "}
                            {item.enabled ? "Configured" : "Not configured"}
                          </p>
                        ))}
                        {serviceError && <p role="alert">{serviceError}</p>}
                        {serviceData && (
                          <section>
                            <h4>{serviceData.title}</h4>
                            <pre className="notice">
                              {JSON.stringify(serviceData.rows, null, 2)}
                            </pre>
                          </section>
                        )}
                        <label className="field">
                          Local tool{" "}
                          <Select
                            aria-label="Local tool"
                            value={toolId}
                            onChange={(e) => setToolId(e.target.value)}
                          >
                            {exercise.tools?.map((tool) => (
                              <option key={tool.id} value={tool.id}>
                                {tool.title}
                              </option>
                            ))}
                          </Select>
                        </label>
                        {!exercise.tools?.length && (
                          <p>
                            No tools configured for this lab. Course authors can
                            add local service links to lab.json.
                          </p>
                        )}
                        {exercise.tools
                          ?.filter((tool) => tool.id === toolId)
                          .map((tool) => (
                            <div key={tool.id}>
                              <p>
                                <ExternalLink href={tool.url}>
                                  Open {tool.title} externally
                                </ExternalLink>
                              </p>
                              {tool.mode === "embed" ? (
                                <>
                                  <p>
                                    If the service blocks embedding or is not
                                    running, use the external link.
                                  </p>
                                  <iframe
                                    title={tool.title}
                                    src={tool.url}
                                    sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
                                    referrerPolicy="no-referrer"
                                  />
                                </>
                              ) : (
                                <p>
                                  This tool opens externally because its
                                  interface may block embedding. Your lesson and
                                  edits stay here.
                                </p>
                              )}
                            </div>
                          ))}
                      </div>
                    ) : (
                      <>
                        {panel === "tests" && verdict && (
                          <p className={"test-verdict test-verdict-" + (verdict.tone ?? (verdict.passed ? "pass" : "fail"))}>
                            <strong>{verdict.text}</strong>
                            {backLink}
                          </p>
                        )}
                        {panel === "tests" && verdict?.failures?.length > 0 && (
                          <ul className="failing-tests" aria-label="Failing tests">
                            {verdict.failures.map((failure, index) => (
                              <li key={index}>
                                <details>
                                  <summary>{failure.name}</summary>
                                  {failure.message && <p className="failing-message">{failure.message}</p>}
                                  {(failure.expected || failure.received) && (
                                    <dl className="failing-values">
                                      <dt>Expected</dt>
                                      <dd><pre>{failure.expected || "(not reported)"}</pre></dd>
                                      <dt>Received</dt>
                                      <dd><pre>{failure.received || "(not reported)"}</pre></dd>
                                    </dl>
                                  )}
                                </details>
                              </li>
                            ))}
                          </ul>
                        )}
                        {panel === "tests" && testSummary && (
                          <div className="execution-summary">
                            <strong>{testSummary.status}</strong> ·{" "}
                            {runtimeName(testSummary.runtime)} ·{" "}
                            {(testSummary.durationMs / 1000).toFixed(2)}s
                            {testSummary.diagnostics.map((item, index) => (
                              <p key={index}>
                                {item.level}: <DiagnosticMessage item={item} />
                              </p>
                            ))}
                          </div>
                        )}
                        {/* Streamed output is not a live region: the finished run's
                            summary is announced once through #results-live. */}
                        <AnsiOutput
                          className="notice"
                          role="region"
                          aria-label="Output messages"
                          data-testid="test-output"
                          tabIndex={0}
                          text={
                            panel === "preview"
                              ? "Preview shows steps that build a browser app. This step uses the console and the tests."
                              : panel === "tests" && !testable
                                ? "This step has no tests. Read the lesson, then go on."
                                : panel === "tests" && !run
                                ? "No run yet — Run tests to see which checks fail."
                                : result || "Nothing yet. Messages about saving, resetting and running appear here."
                          }
                        />
                      </>
                    )}
                    </div>
                  </section>
                  </PanelBoundary>
                  {/* The step's files sit below the output, so the editor and the results it produces are neighbours. */}
                  <PanelBoundary name="step files" resetKey={selected}>
                  <div className={"workbench-files" + (editorHidden ? " pane-hidden" : "")}>
                    {tab !== "diff" && (
                      <TouchedFiles
                        selected={selected}
                        refreshKey={workspaceKey}
                        busy={busy}
                        canLaunch={editors.some((e) => e.available && !e.terminal)}
                        onOpen={(name, line) => openAtLine(name, line).catch((e) => setResult(e.message))}
                        onLaunch={launchAt}
                        onReset={resetFile}
                        onDiff={(name) => openDiff({ a: selected + ".problem", b: selected + ".solution", file: name })}
                      />
                    )}
                    {tab !== "diff" && (
                      <FileTree
                        names={readOnlyView ? referenceFiles : files}
                        selected={shownFile}
                        busy={busy}
                        onSelect={(name) =>
                          (readOnlyView ? openReference(name) : openFile(name)).catch((e) => {
                            setResult(e.message);
                            setPanel("console");
                          })
                        }
                      />
                    )}
                    <CloudLinks cloud={appInfo?.cloud} />
                  </div>
                  </PanelBoundary>
                  <section className={"hint" + (panes.maximised === "output" ? " pane-hidden" : "")}>
                    <span className="hint-icon">i</span>
                    <div>
                      <strong>How the workbench works</strong>
                      <p>
                        <strong>Your code</strong> is where you write and run.{" "}
                        <strong>Starter</strong> is what you began with.{" "}
                        <strong>Solution</strong> is a reference answer. Starter
                        and Solution are read-only: looking at them never changes
                        your code. Each step keeps its own copy of your code, so
                        you can return to earlier work.
                      </p>
                    </div>
                  </section>
                </div>
                </section>
                {!tabbed && panes.view.workbench && <PaneRail pane="workbench" side="right" binding={shortBinding(bindings["pane.workbench"])} onExpand={() => panes.setCollapsed("workbench", false)} />}
              </div>
            </>
          ) : (
            <>
              <PageHeader
                className="heading"
                badges={<Badge tone="accent">Get started</Badge>}
                title="Choose a step"
                description="Pick a step on the left. Each step gives you your own copy of the code to edit."
              />
              {ids.length > 0 && (
                <CoursePage
                  trackTitle={trackTitle}
                  moduleChoices={prefs.ui.modules}
                  onModules={setModules}
                  labels={stepLabels}
                  name="intro"
                  config={contentConfig}
                  course={course}
                  ids={ids}
                  completed={completed}
                  catalog={catalog}
                  onChoose={(id) => choose(id)}
                  onLink={contentClick}
                />
              )}
            </>
          )}
          <TipLayer />
          {!page && !exercise && missingStep && trackInfo && (
            <NotInTrack
              step={missingStep}
              info={trackInfo}
              busy={busy}
              number={(id) => stepNumber(stepLabels, id)}
              stepTitle={(id) => catalog.find((item) => item.id === id)?.title}
              nearest={ids.find((id) => id > missingStep.id) ?? ids.at(-1)}
              onOpen={(id) => choose(id)}
              onSwitch={(id, step) => changeTrack(id, step)}
            />
          )}
          {!exercise && result && (
            <pre className="notice" role="status">
              {result}
            </pre>
          )}
        </main>
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<TrackGate>{(trackInfo) => <App trackInfo={trackInfo} />}</TrackGate>);
