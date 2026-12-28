# Authoring a course

Icode Workshop runs trusted local course content. Keep the engine repository separate from your lab repository. Point `WORKSHOP_CONTENT` (web/API) or `--content` (CLI) at the course root.

## Course manifest

An optional `course.json` controls the title and module → exercise → step order:

```json
{
  "schemaVersion": 1,
  "title": "Senior AI Engineering",
  "modules": [{
    "id": "retrieval",
    "title": "Trusted retrieval",
    "exercises": [{
      "id": "approval",
      "title": "Approval filtering",
      "steps": ["01", "02"]
    }]
  }]
}
```

Each step resolves to `exercises/01/`, `exercises/02/`, etc. IDs remain globally unique two-digit IDs (00–99). Every discovered step must occur exactly once. A simple module can use `steps` directly instead of `exercises`. Missing course manifests fall back to a flat sorted list.

Learners see step numbers within each module (`0.1`, `1.2`, `A1.3`): the module's label, a dot, and the step's position in the module. Folder ids stay internal, so ids can leave gaps for future steps. A module's label is its optional `number` field, a whole number or a short label such as `"A1"` (letters then digits, unique across the course). Without `number`, the label is the number at the start of the module title: "Module 0 · Welcome" gives `0`, "Advanced A1 · Agents" gives `A1`, "02 · Retrieval" gives `2`. In a numbered course, a module without a label takes the next free number. When no module has a label, modules are counted from 1. A course with a single module numbers its steps 1, 2, 3.

Each step contains `lab.json`, `README.md`, and complete `problem/` and `solution/` projects. The entry file must exist in both variants. Example:

```json
{
  "schemaVersion": 1,
  "title": "Approved documents only",
  "description": "Filter records using their authoritative approval state.",
  "runtime": "node",
  "entry": "index.mjs",
  "task": "Make approvedOnly in index.mjs return approved documents only, then run the tests.",
  "media": {
    "src": "https://your-media-host.example/lesson.mp4",
    "captions": "https://your-media-host.example/lesson.en.vtt",
    "transcript": "## Transcript\nAuthor-supplied Markdown transcript."
  }
}
```

`task` is optional: one line of text, at most 200 characters, shown in the workbench's "What to do" strip. Without it the strip names the functions the starter entry file marks with `throw new Error("Not implemented: <name>")` ("Implement parseVersion and atLeast in index.ts, then run the tests."), or asks for passing tests in the entry file. `workshop validate` rejects a `task` that is empty, longer than 200 characters or more than one line.

`isRecap` is optional: `true` marks a step with no hands-on, such as a module recap. A recap step, and any step whose starter holds no test files (for the Node.js and Python runtimes, which find tests by file name), has no tests: the workbench shows no Run tests button and no tests chip, and the "What to do" strip shows the step's `task`, or "Read the recap, then go on." ("Read the lesson, then go on." for a step that is not a recap). In a track, the lesson's `isRecap` applies to every track.

`cost` is optional and marks a step that can cost money, before any cloud resource exists. It is shown as a calm notice in the step header: plain text in the warning style, not a live region, with a link to the Actions tab. The step's row in the sidebar and on the course outline carries the same warning icon, named "Uses paid cloud resources" for screen readers and in its tooltip. The course's indicator banner, which appears while resources exist, is separate and unchanged.

```json
"cost": { "kind": "paid-optional", "note": "Paid Azure step: the live tests use Azure resources that cost money. The offline tests are free.", "link": "Azure set-up and shutdown" }
```

- `kind` is `paid-optional` (live tests cost money; the offline tests are free) or `paid` (the step itself uses paid resources).
- `note` replaces the default notice for the kind. It is one line of at most 200 characters.
- `link` labels the link to the Actions tab. It is one line of at most 60 characters.
- No other keys are allowed. `workshop validate` rejects anything else.
- In a track, a step's lesson `cost` applies to its track hands-on, and a track's own `lab.json` can set its own.

`testTimeoutSeconds` is optional: how long the step's tests may run before the engine stops them. Most steps do not need it. Without it the limit is 15 seconds for the Node.js and Python runtimes and 120 seconds for every other runtime. Set it when a correct solution's tests take longer than that, for example a step that runs `dbt build` or starts Spark:

```json
"testTimeoutSeconds": 120
```

- It is a whole number of seconds, from 1 to 600 (10 minutes). `workshop validate` rejects anything else, such as `0`, `1.5`, `601` or `"120"`.
- **Run tests** in the workbench, `workshop test <id>` and `workshop validate --run` all use it.
- Give a slow machine room: measure the solution's tests on an ordinary laptop and set about twice that time.
- When the limit is reached, the run is stopped and counts as not finished, never as failing. The learner sees "Tests did not finish: ran out of time after 120 seconds", and the output ends with "Tests ran out of time after 120 seconds."
- It is a hands-on field: in a track hands-on it comes from the track's own `lab.json` (see [Course tracks](course-tracks.md)).
- It is the limit for the whole run. The Jupyter runtime also stops any single notebook cell that runs for more than 30 seconds (`packages/adapter-api/notebook-runner.py`); `testTimeoutSeconds` does not change that per-cell limit.
- A test run holds the workbench's change lock while it runs. Other changes, such as updating the course or stopping a sidecar, are refused (HTTP 409, "conflict") until it ends, so a longer limit can keep them waiting longer. Cancel, and stopping the run in Processes, always work.

Media is optional. The video element uses native playback controls; captions need an appropriate WebVTT asset and host CORS policy. Transcripts are supplied by the author, not generated automatically. No demonstration video is bundled.

Use `runtime: "python"` with `entry: "main.py"` for pytest. Tests are part of the learning project and can be edited; this is practice feedback, not tamper-resistant grading. Third-party runtimes must be installed and explicitly loaded by the host; naming a runtime in a manifest does not install it.

## Tracks

`course.json#tracks` declares tracks: the same lessons with hands-on code per language or stack, each with its own runtime and test runner. Learners choose a track on first open and can change it in Preferences. See [Course tracks](course-tracks.md) for the schema, the folder rules in both layouts and what validation checks.

Writing a step for several tracks:

1. Write the lesson (`README.md`, and its check questions) once, in `exercises/NN/`. Name what is the same in every track; put what differs in each track's notes (`exercises/NN/tracks/<track>/README.md`).
2. Give each track its hands-on in `exercises/NN/tracks/<track>/problem` and `solution`, with its own `lab.json` for `entry`, `testScript` and the like. A step whose code is the same everywhere keeps a shared `problem/` and `solution/`.
3. A step only one track needs goes in `tracks/<track>/exercises/NN/`; a step a track skips goes in that track's `exclude`.
4. Keep the test files of `problem/` and `solution/` the same in every track: the starter fails them and the solution passes them.
5. Check every track: `workshop validate` (structure and parity in every track), `workshop validate --run` (starters fail, solutions pass, in every track) and `--track <id>` for one track.

In the apps layout the same steps apply with app pairs; see [the apps layout](apps-layout.md#tracks).

## Validate and run

From the engine checkout:

```sh
node packages/cli/bin.mjs validate --content /absolute/path/to/course
node packages/cli/bin.mjs validate --run --content /absolute/path/to/course   # starters fail, solutions pass
node packages/cli/bin.mjs start --content /absolute/path/to/course
node packages/cli/bin.mjs set 01 --content /absolute/path/to/course
node packages/cli/bin.mjs test 01 --content /absolute/path/to/course
node packages/cli/bin.mjs diff 01 --content /absolute/path/to/course
node packages/cli/bin.mjs progress --content /absolute/path/to/course
```

In a course with tracks every command runs in the selected track (`workshop track <id>`), or in the one named with `--track <id>`.

`validate` also checks actions, indicators and sidecars against `package.json` scripts. `doctor` reports whether course dependencies are installed and match `package-lock.json`, with the command to fix them. `start` starts the development API (and the course sidecars) and Vite UI. The UI stays on port 5173 and fails clearly if occupied. `WORKSHOP_API_PORT` is honoured by both the API and Vite proxy. CLI tests and the UI use the same per-step workspace. The CLI `reset <id>` creates a backup before replacing work.

## Persistence and reference execution

Playgrounds live at `.workshop/playgrounds/<id>/`; progress lives at `.workshop/progress.json` beneath the course root. Progress is self-reported, shared by browsers accessing that course, and exportable from the sidebar or CLI.

Problem and Solution views have independent file lists. Test and preview execution uses disposable `.workshop/runs/` copies, protecting authored source trees. Execution output streams to the Tests panel; cancellation closes the request and aborts its process group. Timeouts still apply. Use only one engine process per course: API mutations are serialised within one process, not across multiple engine/CLI processes.

Replacing a playground from a reference or the previous step stages the source first and backs up existing files. Restore a backup selects an earlier saved directory; the current state is backed up before restoration. Unsaved editor text is not included in filesystem backups. Backup retention is manual. Start from your previous step's code replaces the whole project. Bring your code from the previous step instead performs a conservative three-way comparison of the source starter, saved source edits and target starter. Independent file changes carry forward; conflicting files stop migration without overwriting the target. It does not merge conflicting hunks automatically. Matching runtimes are required.

The Compare tab compares saved files of any two versions (Your code, Starter, Solution or a saved version, of this step or another), side by side or unified, and detects renames of identical files. Lessons can link to a diff with `[see the diff](#diff=step)`, `#diff=next`, `#diff=prev` or `#diff=01.solution..02.problem`; course `diff.ignore` patterns hide files. See [workspace and diffs](course-operations.md#workspace-and-diffs) for hooks, saved playgrounds, touched files and updates. File editing still excludes hidden/generated content and binary/large files.

## Actions, indicators and sidecars

`course.json` can also declare learner-runnable **actions** (course `package.json` scripts with optional typed confirmation), **indicators** (a persistent banner, such as a running-cost warning, while a file exists) and **sidecars** (long-lived scripts started with the workshop). Only scripts already present in the course root `package.json` can run; learners never enter commands.

```json
{
  "schemaVersion": 1,
  "title": "Senior AI Engineering",
  "modules": [{ "id": "labs", "title": "Labs", "steps": ["01"] }],
  "actions": [
    { "id": "deploy", "label": "Deploy to Azure", "script": "azure:deploy", "group": "Cloud", "destructive": true },
    { "id": "teardown", "label": "Tear down", "script": "azure:teardown", "group": "Cloud" }
  ],
  "indicators": [
    { "path": ".workshop/azure-deployed.json", "message": "Azure resources are running and cost money.", "level": "danger" }
  ],
  "sidecars": { "mock-api": { "script": "mock-api" } }
}
```

A script asks for confirmation by printing `::icode-confirm:<ICODE_CONFIRM_TOKEN>::{"expected":"deploy-prod","message":"…"}`, using the per-run token from its environment; the UI requires the learner to type `expected` and sends it to the script's stdin (Cancel sends an empty line), and the script re-checks it. Runs are detached from the browser: reloading or closing the tab never cancels them, the UI re-attaches, and only an explicit Cancel stops a run (SIGINT first, SIGKILL after `cancelGraceSeconds`, default 30). See [running and operating a course](course-operations.md) for the full protocol, validation rules, the Processes view, port freeing, live reload, editor launch and the install check.

## Hooks for course tests

Course browser tests can rely on these hooks. They stay stable across engine releases:

| Hook | Element | Contents |
|---|---|---|
| `[data-testid="test-output"]` | The output text of the Output panel: a region named "Output messages" | Workspace messages, and the test run as it streams. A finished run starts with `PASS · <view>` or `FAIL · <view>` |
| `[data-testid="action-output"]` | A course action's output: a region named "Action output" | The action's output as it streams |
| `#results-live` | A polite live region, visually hidden | The summary of the last finished test run or action, announced once (for example "3 of 8 tests failing") |

The streamed output regions are not live regions, so screen readers announce only the summary. Locate them with these hooks, not with ARIA roles.

## Embedded services

See `local-tools-and-ai-courses.md` for `tools` configuration. An embed/external link is not a managed Langfuse or Cosmos deployment, authentication integration or verified live connection. Those services must be supplied and independently tested.

## Pointing at the workshop's controls

A lesson can point at a control with a link whose URL is `ui:` followed by a target id:

```md
Press [Run tests](ui:run-tests), then read the [Test results](ui:test-results).
```

In the workshop the link is drawn like a small button. Clicking it reveals the control:
- the control's pane opens if it is collapsed, and a maximised layout that hides it is restored;
- the right code view or output panel is selected;
- the control scrolls into view, is highlighted briefly and receives focus.

The highlight pulse respects the learner's motion preference. A disabled control is marked, with a note on why. A control that is not on the page (for example the cost banner while nothing costs money) gets a short note beside the link instead. In other Markdown renderers the link reads as its text.

`workshop validate` warns about `ui:` links to unknown targets, with the file and line. An unknown target renders as bold text.

**Bold labels link themselves.** Bold text that is exactly one of the labels marked "auto" below, such as `**Run tests**` or `**Your code**`, becomes a UI reference too. Matching is case-sensitive. Bold text inside headings, links and code is never linked. Labels that are also everyday words (Tools, Preview, Console, Steps, Lesson) never link themselves: write a `ui:` link when you mean the control. To turn automatic linking off for a course, set this in `course.json`:

```json
{ "uiReferences": { "autoLink": false } }
```

| Target id | Label | Where it is | Links itself when bold |
|---|---|---|---|
| `run-tests` | Run tests | workbench | yes |
| `your-code` | Your code | workbench | yes |
| `starter` | Starter | workbench | yes |
| `solution` | Solution | workbench | yes |
| `compare` | Compare | workbench | yes |
| `save` | Save | workbench, Your code view | no |
| `reset` | Reset your code to the starter | workbench, Starter view | yes |
| `replace-with-solution` | Replace your code with the solution | workbench, Solution view | yes |
| `more-actions` | More actions | workbench | yes |
| `what-to-do` | What to do | workbench | yes |
| `test-results` | Test results | output panel, its tab | yes |
| `console` | Console | output panel, its tab | no |
| `preview` | Preview | output panel, its tab | no |
| `tools` | Tools | output panel, its tab | no |
| `actions` | Actions | output panel, its tab | yes |
| `processes` | Processes | output panel, its tab | no |
| `saved` | Saved | output panel, its tab | no |
| `tutor` | Tutor | output panel, its tab | no |
| `cost-banner` | cost banner | header | yes |
| `step-header` | step header | header | no |
| `next-step` | Next step | header | yes |
| `previous-step` | Previous step | header | yes |
| `steps` | Steps | steps pane | no |
| `next-incomplete` | Next incomplete step | steps pane | yes |
| `export-progress` | Export progress | steps pane | yes |
| `lesson` | Lesson | lesson pane | no |
| `check-questions` | Check questions | lesson pane | yes |
| `palette` | Commands | header | yes |
| `shortcuts` | Shortcuts | header | yes |
| `preferences` | Preferences | steps pane | yes |


## Lessons, apps and pages

Lessons can use GFM, callout elements (`<callout-warning>`) and GFM alerts (`> [!TIP]`), `<InlineFile>`, `<LinkToApp>`, the diff links, highlighted code (a `js filename=app.js {2}` fence) and Mermaid. A step can declare a workshop-served app with `lab.json#app` (`{"type": "simple" | "export", "browserTests": [...]}`). The course can add `subtitle`, `instructor`, `repository`, `forms`, `notifications`, `support`, `community` and `pages` to `course.json`. Every field is optional. See [Stage 3: content](content.md) for the schema and the security model (sanitiser, URL policy, sandbox origin).

Check questions are fenced `question` blocks with YAML (`prompt`, optional `options`, `answer`, `explanation`, optional `source` and `id`). `workshop validate` reports invalid blocks with file and line. See [Check questions](check-questions.md).
