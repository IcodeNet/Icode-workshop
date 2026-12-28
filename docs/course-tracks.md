# Course tracks

A course can offer the same lessons in several languages or stacks, called tracks. Concepts, theory and check questions are shared; each track has its own hands-on code and test runner. A course without a `tracks` key works exactly as before.

The engine serves a course with tracks through the workbench, the API, the CLI and the MCP server: selection, per-track state, and every step operation in the active track.

## Data model

| Concept | Meaning |
|---|---|
| Track | An entry of `course.json#tracks`: an id, a title, a runtime adapter and optional setup, doctor, inclusion and entitlement settings |
| Step ID | Two digits, `00`–`99`, unique **within a track**. Two tracks can use the same ID for different steps, so each track holds up to 100 steps and a course can hold more than 100 steps in total |
| Shared step | A step folder whose `problem/` and `solution/` serve every track |
| Track hands-on | A step with a shared lesson and a `problem/` and `solution/` per track |
| Track-own step | A step that exists in one track only, with its own lesson |
| Selected track | The learner's current choice, stored in `.workshop/track.json`. The CLI, the MCP server and requests that name no track use it |
| Active track | The track one request, command or tool call runs in: the track it names, otherwise the selected track |

### Track context

The engine resolves the active track once, at the edge (an HTTP request, a CLI command, an MCP tool call), and carries it through the whole operation with `AsyncLocalStorage` (`packages/core/tracks.mjs`: `runWithTrack`, `activeTrack`). Layout discovery, lab manifests, playground paths, saved playgrounds, progress and disposable test copies read it from there. An operation therefore keeps its track from start to finish: a test run, a hook or a playground replacement that is in flight when the learner switches track finishes in the track it started in.

Long-lived things that outlive a request capture their track when they start: previews, watchers, registered processes, action runs and sidecars are keyed by track and step, never by step alone.

## Declaring tracks

`course.json#tracks` is a list of 1–20 tracks:

```json
{
  "schemaVersion": 1,
  "title": "Search labs",
  "tracks": [
    { "id": "node", "title": "Node.js", "language": "JavaScript", "runtime": "node" },
    { "id": "python", "title": "Python", "language": "Python", "runtime": "python", "testScript": "test:python" }
  ],
  "modules": [{ "id": "basics", "title": "Basics", "steps": ["01", "02", "08"] }]
}
```

| Field | Required | Rule |
| --- | --- | --- |
| `id` | yes | Lower-case letters, digits and hyphens, at most 32 characters, starting with a letter or digit. Device names such as `con` or `nul` are refused. The id names folders, so it never contains `.`, `/` or `\`. |
| `title` | yes | The label learners see, at most 60 characters, without control characters. |
| `language` | no | Display name of the language, at most 30 characters (for example `C#`, `Python`). |
| `runtime` | yes | The runtime adapter for the track's hands-on (`node`, `python`, or a registered adapter id). |
| `testScript` | no | A `package.json#scripts` name: the test runner of the track's hands-on (letters, digits, `:`, `_`, `-`, starting with a letter or digit). Without it, the runtime adapter runs the tests. |
| `description` | no | At most 300 characters. |
| `setup`, `doctor` | no | `package.json#scripts` names for track setup and checks. |
| `modules`, `steps` | no | Limit the track to these module ids or step ids. Without them, the track has every step. |
| `exclude` | no | Step ids the track leaves out. |
| `entitlement` | no | An opaque label (`[A-Za-z0-9._:-]{1,64}`) for access policies. |
| `requires` | no | The toolchain the track needs: `{"tool": ".NET SDK", "minVersion": "10", "installUrl": "https://dotnet.microsoft.com/download"}`. `tool` (at most 40 characters) is required; `minVersion` (a version such as `10` or `3.12`) and `installUrl` (an `https` link without credentials, at most 300 characters) are optional. The track chooser and the message of a run that finds no toolchain name them (see below). |

Any other key is refused, so a typo fails validation instead of being ignored.

## Per-step code folders

For each track and step, the first matching rule wins:

1. The track leaves the step out (`modules`, `steps` or `exclude`): the step is not in the track.
2. `tracks/<track>/exercises/NN/` exists: a step of the track's own, with its own lesson, `lab.json`, `problem/` and `solution/`.
3. `exercises/NN/tracks/<track>/problem/` exists: track hands-on. The lesson (`README.md`, lesson fields of `lab.json`) is shared from `exercises/NN/`; the code is in `exercises/NN/tracks/<track>/problem/` and `solution/`.
4. `exercises/NN/problem/` exists: a shared step, the same code in every track.

```text
exercises/
  01/                       shared step
    README.md  lab.json  problem/  solution/
  02/                       one lesson, code per track
    README.md
    lab.json                lesson fields: title, description, media
    tracks/
      node/    lab.json  problem/  solution/
      python/  lab.json  problem/  solution/
tracks/
  python/exercises/08/      a step only the python track has
```

### In the apps layout

A course in the apps layout (`workshop.json` `"format": "apps"`, see [the apps layout](apps-layout.md)) uses the same three kinds of step, with app pairs in place of `problem/` and `solution/`:

```text
exercises/
  01.basics/
    README.mdx                    shared exercise introduction
    01.problem.hello/             shared apps: every track
    01.solution.hello/
    tracks/
      ts/02.problem.sort/         track hands-on: the TypeScript apps of step 02
      ts/02.solution.sort/
      py/02.problem.sort/         the Python apps of the same step
      py/02.solution.sort/
tracks/
  py/exercises/03.py-extras/      a module only the py track has
    01.problem.typed/
    01.solution.typed/
```

For each track and step, the first match wins, as in the native layout: left out by the track; the track's own module (`tracks/<track>/exercises/NN.<module>/`); the track's apps in the module (`exercises/NN.<module>/tracks/<track>/`); the shared apps. A step is a module folder and a step number. Step IDs are the order of every step of the course, at most 99, so a step has the same ID in every track and answers to its shared check questions count in every track. Without `modules` in `course.json`, the outline groups steps by module folder, and a track's `modules` list names module folders (`"modules": ["01.basics"]`).

The exercise introduction and wrap-up of a module are shared. The problem lesson and the solution explanation are the `README.mdx` files of the apps the track uses. Run tests runs the track's `testScript` when it declares one, otherwise `workshop.json#testScript`; the script runs in the app, so each of the track's apps needs it in its own `package.json`, which validation checks. Apps have no `lab.json`; validation checks that both apps exist and hold the same test files.

### Lab manifests

- **Shared step:** `exercises/NN/lab.json` applies as it is, in every track.
- **Track hands-on:** lesson fields come from `exercises/NN/lab.json`. Hands-on fields (`runtime`, `entry`, `testScript`, `testArgs`, `preview`, `app`, `browserTests`, `cloudEditor`, `testTab`, `tools`, `hooks`, `testTimeoutSeconds`) come only from `exercises/NN/tracks/<track>/lab.json`, never from the shared file.
- **Track-own step:** `tracks/<track>/exercises/NN/lab.json`.

For track hands-on and track-own steps, `runtime` defaults to the track's `runtime` and `testScript` to the track's `testScript`. A step's own `lab.json` overrides both.

### Lessons and check questions

The lesson (`README.md`, `FINISHED.md`) of a shared step or a step with track hands-on is one file, so its text and its check questions are the same in every track. A track can add `exercises/NN/tracks/T/README.md`, served as a "Track notes" lesson document after the lesson. Answers to the check questions of a shared lesson are stored once, at course level, so a question answered in one track is answered in every track. A track-own step keeps its answers with the track.

## State on disk

| Path | Scope |
|---|---|
| `.workshop/track.json` | The selected track: `{"selected": "dotnet"}` |
| `.workshop/tracks/<track>/playgrounds/<step>/` | Playgrounds and their backups, per track |
| `.workshop/tracks/<track>/saved-playgrounds/<step>/<savedId>/` | Saved playgrounds, per track |
| `.workshop/tracks/<track>/progress.json` | Completed steps, per track |
| `.workshop/tracks/<track>/runs/` | Disposable copies for problem and solution test runs |
| `.workshop/preferences.json`, `.workshop/notifications.json`, `.workshop/update-backups/` | Shared by every track |
| `.workshop/progress.json` | Answers to check questions of shared lessons |

Switching track never copies, moves or deletes anything. Each track's playgrounds, saved playgrounds and progress stay where they are and are there again when the learner switches back. A course without tracks keeps `.workshop/playgrounds/`, `.workshop/saved-playgrounds/`, `.workshop/progress.json` and `.workshop/runs/`.

A course update never touches `.workshop/`, so track state is protected in the same way as every other learner state.

## Step IDs, progress and the 100-step limit

Step IDs are two digits and are scoped to a track. Progress is stored per track, and completing step `05` in one track says nothing about step `05` in another. The 100-step limit (`00`–`99`) therefore applies to each track, not to the course: shared folders and track-own folders together give each track at most 100 IDs, while the course as a whole can hold more. `packages/web/tracks.runtime.test.mjs` builds a course with two tracks of 100 steps each (60 shared, 40 own per track, 140 steps in total) and checks that validation passes, that each track lists exactly its own 100 and that ID `99` is a different step in each track.

## Selecting a track

The selected track is stored in `.workshop/track.json` (`{"selected": "<id>"}`), written atomically and never through a symlink. `workshop track <id>` and `PUT /api/track` select one; each client can also name its track per request (see API), so two clients on two tracks work independently. A course with tracks and no selected track answers track-dependent requests with `TRACK_REQUIRED` until a track is chosen. Nothing is created in a track's state folder until the learner works in it.

**State from before tracks.** A course that adds tracks keeps each track's state in `.workshop/tracks/<track>/`. On the first command in a tracked course (the CLI, the workbench server or the MCP server), state at the old place (`.workshop/playgrounds/`, `saved-playgrounds/`, `runs/`, and a `progress.json` with a `completed` list) moves into the default track, the first track without an `entitlement` that the learner may use. This happens only when that track has no state yet: no folder, an empty one, or one that holds only untouched starters. Untouched starters are `playgrounds/<step>/` folders in which every file has the same bytes as the same file of that step's starter in the track, with at most a `progress.json` that records nothing (no completed step, no answer). Anything else in the folder is the learner's state.
- A folder of untouched starters is never deleted. It moves into the backup (`tracks/<track>/` inside it) in one rename and is checked again there. If anything changed in it meanwhile, it goes back and nothing moves.
- A backup of everything that moves goes to `.workshop/update-backups/<time>/` first.
- Everything is staged in `.workshop/tracks/.<track>.migrating-<uuid>/` and then renamed into place in one step. Across devices, folders are copied and then removed.
- If any step fails, the entries go back to `.workshop/`. A staging folder left by an interrupted run is put back on the next run, before the move is tried again.
- The workbench server, the MCP server and the CLI all try at start, so the move holds an exclusive lock, `.workshop/tracks/.migrate.lock`: a folder holding `owner.json` (a random id and the holder's process id), made complete under a temporary name and renamed into place. Another process that finds a live lock does nothing and says nothing. A lock is stale when its holder's process is gone (it is reclaimed at once, so stopping a command at startup hides nothing) or when it is older than 10 minutes. Reclaiming goes through a claim named after the stale lock's owner, so only one process reclaims it, and a process that judged an old lock stale never takes a newer one. Only the lock holder touches staging folders.
- A `.migrate.lock` that is a symlink or a file is never followed: each start says so in one line, and nothing moves until it is removed.
- Messages name paths relative to the course, never absolute ones.
- If a run stops after the move but before the course-level `progress.json` is rewritten, the next run finishes that step.
- `progress.json` is copied. At course level it keeps only the answers to shared lessons' questions.
- One line says what moved where, or where the state is if it did not move. Nothing is overwritten: when the track already has state, the old state stays in `.workshop/` and the line says so.
- Symlinks are refused (`.workshop`, `tracks`, `update-backups`, the backup folder or any entry that moves), and then nothing moves. Nothing outside `.workshop` is written; outside it, only the track's starters are read, for the comparison.

**Track prompts.** Messages that ask for a track name the command `workshop track <id>`. A course wrapper can set `ICODE_TRACK_CMD` to its own command (for example `npm run track`), and the prompts show that instead. Only letters, digits, spaces and `._:/-` are accepted, up to 60 characters.

A step the active track does not provide is never served from another track: `GET /api/exercise` answers `STEP_NOT_IN_TRACK` with the tracks that have it, and the outline (`GET /api/exercises`) lists such steps in `notInTrack`.

## In the workbench

- **First open.** When a course has tracks and none is selected, the workbench shows the track chooser before anything else: one card per track with its title, language, description and number of steps. Nothing is created until the learner chooses.
- **Toolchain on the card.** Each card shows the result of its track's toolchain check (`GET /api/tracks/checks`), in one of four states:
  - **Ready**: the tool is found and its version is `requires.minVersion` or later, or the track declares no `minVersion`. The card names the tool and the version found ("Uses Node.js 22 or later · Found 22.23.5").
  - **Needs .NET SDK 10 or later** with the version found: the version is lower than `minVersion`.
  - **Needs .NET SDK 10 or later** with no version: the tool is missing.
  - **Found .NET SDK**, "Version not checked; this track needs 10 or later": the tool is found but its adapter reports no version, so it is never shown as Ready.

  With `requires.installUrl` (https only), a missing or too-old tool also shows an install link. The check runs the track's runtime adapter's `detect()`. A diagnostic can carry the `version` found: the Node.js adapter reports `process.versions.node` and the .NET adapter reports what `dotnet --version` prints. The Python, Rust, Jupyter and Docker adapters report none. Versions compare by their numeric parts (`10.0.100` is `10` or later, `22.1` is lower than `22.10`). A missing toolchain never blocks the choice: the learner can read the lessons and install the tool later. The sidebar's track checks use the same words for the track's runtime.
- **Which track.** The top bar names the tab's track. Its tooltip says what the track decides: the lessons and check questions are the same in every track; your code, its tests and **Run tests** use the track's language and tools; each track keeps its own code and progress. In a course with tracks the guided tour has a stop for it, right after the lesson ("Your track").
- **Changing it.** Preferences has a **Course track** setting, one choice per track; the top-bar button opens it, and the command palette has one "Switch to track" command per track. Unsaved editor text is confirmed first. The workbench then loads the same step in the other track (when that track does not have it, a short page offers the nearest step), with that track's playgrounds, saved versions and progress exactly as they were left. The choice is stored for the course in `.workshop/track.json`.
- **Deep links.** `?track=<id>` opens the course in that track and combines with the other link parameters (`?track=python&step=03`). Opening a link makes its track the selected track, through the same authenticated request as the setting. An unknown or malformed value shows the chooser with a notice; it is never used as a path.
- **Several tabs.** Each tab sends its own track with every request (`x-icode-track`), so two tabs on two tracks keep working independently.
- **Steps that are not in the track.** The sidebar and the course outline list every step of the course. A step the track does not provide is shown in its place as **Not in this track**, with the tracks that have it; it is not a button, and Next, Previous, "Next incomplete step", the palette and the progress count skip it. A deep link to it shows a short page that offers the tracks that provide it and the nearest step in the track.
- **Track checks.** The sidebar's "Track checks" panel runs the track's `doctor` script.

All of it uses the design tokens (`src/tokens.css`), like the rest of the workbench.

## Runtimes: doctor, install check and setup per track

`workshop doctor` and `GET /api/doctor` check the active track only:

- Node.js, npm and the course root dependencies, as for any course;
- the track's `runtime` adapter and the adapters of the runtimes its steps use (`detect()`), so a TypeScript learner is never told to install .NET;
- package roots that belong to the track: folders under another track (`exercises/NN/tracks/<other>/`, `tracks/<other>/`) are skipped;
- the track's `doctor` script, when the caller asks for it (`workshop doctor`, `POST /api/doctor`, the **Run track checks** button). It runs as a process tree with a 120 s limit; its last 20,000 characters of output are reported. `GET /api/doctor` never runs a script.

When a run finds no toolchain and the track declares `requires`, the message names the tool, the minimum version and the install link, for example `.NET SDK unavailable. This track needs .NET SDK 10 or later. Install it from https://dotnet.microsoft.com/download, then run the tests again.` The diagnostic also carries `tool`, `minVersion`, `installUrl` and the adapter's own message as `detail`; the workbench shows the link as a link. Without `requires`, the adapter's message stands.

`workshop doctor --all-tracks` checks every track and is meant for authors and CI. `workshop setup` installs the course dependencies and then runs the active track's `setup` script. With no track selected and none named, `workshop setup` and `workshop doctor` run in the course default, the first declared track without an `entitlement` that the learner may use, and print one line saying so and how to choose. They do not select it: the workbench still shows the track chooser on first open.

## Actions, sidecars and the cost banner

Actions, indicators and sidecars are shared by default. Each accepts an optional `tracks` list that scopes it:

```json
{
  "actions": [
    { "id": "seed", "label": "Seed the index", "script": "seed" },
    { "id": "aspire", "label": "Start Aspire dashboard", "script": "aspire", "tracks": ["dotnet"] }
  ],
  "indicators": [
    { "path": ".workshop/azure-deployed.json", "message": "Azure resources are running and cost money.", "level": "danger" },
    { "path": ".workshop/dotnet-deployed.json", "message": "The .NET container app is running.", "tracks": ["dotnet"] }
  ],
  "sidecars": {
    "mock-api": { "script": "mock-api" },
    "py-worker": { "script": "py-worker", "tracks": ["fastapi"] }
  }
}
```

- **Actions.** `GET /api/operations` lists shared actions and those scoped to the active track. Starting an action of another track is refused. An action receives `ICODE_TRACK=<id>`. One action runs at a time for the whole course, whatever the track; a run keeps going when the learner switches track.
- **Sidecars.** Shared sidecars start with the workshop. A scoped sidecar runs while one of its tracks is the selected track: it starts when the learner selects that track and stops when they select a track outside its list. While a course action is running, that adjustment waits until the action ends. A scoped sidecar receives `ICODE_TRACK`.
- **Cost banner.** A scoped indicator belongs to its tracks, but **it is checked in every track**: resources that cost money keep costing money after a switch, so the indicator never disappears because the learner changed track. Seen from another track, the message is prefixed with the owning track's title. Indicators keep failing closed.
- **Hooks.** Playground hooks run in the active track and receive `ICODE_TRACK` and `track` in `ICODE_HOOK_CONTEXT`. A track's `lab.json` can override the playground hooks of its hands-on.
- Tests, previews and seed scripts also receive `ICODE_TRACK`.

## Diffs, hooks, touched files and tests

Everything a step offers works inside the active track, on that track's problem, solution, playground and saved playgrounds: the Diff tab and diff deep links, touched files, per-file sync, playground hooks, saved playgrounds, backups, migration from the previous step (the previous step **of the track**), previews, in-browser apps and in-browser tests. Diff sides (`03.problem`, `03.playground`, `03.saved.<id>`) name steps of the active track.

The sandbox origin serves a track's apps under `/t/<track>/app/<step>/<variant>/` (and `/t/<track>/export/…`, `/t/<track>/__icode/test-bundle/…`). The track segment is validated against the declared tracks before any path is built.

## API

Every route keeps its Host, Origin, `Sec-Fetch-Site` and session-token checks. A request names its track with the `x-icode-track` header or the `track` query parameter (the header and the parameter must agree when both are present); without either, the selected track applies. A track id is checked against the grammar and the declared tracks before use. Errors carry a `code`:

| Code | Status | Meaning |
|---|---|---|
| `TRACK_REQUIRED` | 409 | The course has tracks, none is selected and the request names none |
| `UNKNOWN_TRACK` | 400 | The id is malformed or not declared (also: a track named for a course without tracks) |
| `TRACK_LOCKED` | 403 | The access policy refuses the track (see below) |
| `STEP_NOT_IN_TRACK` | 404 | The step exists in the course, not in this track; the body lists `tracks` that have it |

| Route | Method | Notes |
|---|---|---|
| `/api/tracks` | GET | `{tracks: [{id, title, description, runtime, steps, entitlement?}], selected, active, default}`; `default` is the course's default track (null without tracks); `tracks` is empty for a course without tracks |
| `/api/tracks/checks` | GET | `{checks: {<id>: {ready, state, tool, version?, minVersion?, installUrl?, message}}}`: the toolchain check of every track, for the chooser. `state` is `ready`, `too-old`, `unchecked` or `missing`, and `ready` is true only for `ready`. `tool` comes from the track's `requires`, otherwise from the runtime adapter's diagnostics, otherwise from the runtime id (`.NET SDK` for `dotnet`). Read-only; it answers before a track is chosen |
| `/api/track` | PUT | `{track}` selects a track. A mutation: it needs the session token like every other one. It only writes `.workshop/track.json` and adjusts scoped sidecars, so it is allowed while a test or an action runs |
| `/api/exercises` | GET | The active track's steps. `course.track`, `course.notInTrack` (`[{id, title, tracks}]`) and, per module and exercise, `allSteps` (the outline including steps not in the track) are added for a course with tracks |
| `/api/exercise` | GET | `track` and `handsOn` (`shared`, `track` or `own`) are added |
| `/api/progress` | GET, PUT | Progress of the active track. `GET /api/progress?all=1` adds `tracks: {<id>: {completed, total}}` |
| `/api/doctor` | GET, POST | See above |
| `/api/operations`, `/api/indicators`, `/api/sidecars` | GET | Scoped as described above; entries carry `tracks` |
| `/api/events` | GET | Server-sent events cannot send headers: a client passes `track` in the query |
| `/api/content/app` | GET | `url` includes the `/t/<track>/` prefix |
| `/api/content/config`, `/api/preferences`, `/api/notifications`, `/api/indicators`, `/api/health`, `/api/editors`, `/api/update` | | Do not depend on a track; they answer before one is chosen |

All other routes are unchanged and act on the active track.

## CLI

```sh
workshop tracks                       # list tracks, their steps and the selected one
workshop track                        # print the selected track
workshop track dotnet                 # select a track
workshop test 03 --track fastapi      # any command can name its track
workshop doctor [--track id | --all-tracks]
workshop setup [--track id]
workshop validate [--track id] [--run]
workshop progress [--all-tracks]
```

Without `--track`, commands use the selected track and fail with a clear message when none is selected. `workshop start` serves every track.

## MCP

The MCP server follows the selected track: it reads `.workshop/track.json` for every call, so it sees a switch made in the browser or the CLI. Every tool that takes a step accepts an optional `track`.

- `list_tracks`: the declared tracks, their step counts and the selected track.
- `list_course`: includes `track`, `tracks` and `notInTrack`.
- `read_progress`: progress of the active track plus `tracks: {<id>: {completed, total}}`.
- Resources: `icode://course/track` (the selected track and the list of tracks) and `icode://course/progress` (per-track progress).

Solutions stay hidden unless the server is started with `WORKSHOP_MCP_SOLUTIONS=1`, in every track.

## Entitlements (extension point)

The local engine has no accounts and grants every track. Two hooks exist for the platform:

- `tracks[].entitlement` is carried, unchanged, in `/api/tracks`, `workshop tracks` and the MCP track list.
- `setTrackAccessPolicy(policy)` (`packages/core/tracks.mjs`) installs a function `({root, track}) => true | string`. The engine calls it whenever it resolves the active track; a string is the reason for a refusal, reported as `TRACK_LOCKED`. The default policy allows every track.

Progress is already shaped for per-track sync: `GET /api/progress?all=1` returns each track's completed steps.

## Security notes

- A track id reaches the filesystem only after it matches the id grammar **and** is one of the ids declared in `course.json`. `../x`, `a/b`, `a\b`, `.`, encoded separators, upper case, empty and over-long values are refused with `UNKNOWN_TRACK`, in the header, the query, the request body, the sandbox URL, the CLI flag, MCP arguments and `.workshop/track.json`.
- Track folders go through `assertSafePath`: a symlinked track folder or state folder is refused.
- `PUT /api/track` is a mutation: cross-origin requests, cross-site requests and browser requests without the session token are refused. `GET /api/tracks` is read-only.
- A request for a step of another track never falls back to a different track's files: the step resolves in the active track or the request fails.
- Track titles and descriptions come from the course author and are rendered as text everywhere.

## Validation

`workshop validate` checks a course with tracks before anything else:

- the declaration (the rules above);
- folders under `exercises/NN/tracks/` or `tracks/` that name an undeclared track;
- references: a registered runtime adapter, the `setup`, `doctor` and `testScript` scripts in `package.json`, and `modules`, `steps` and `exclude` naming modules and steps that exist;
- gaps: a shared step folder (`exercises/NN`) the track includes but has no code for, or a step the track lists in `steps` or through `modules` that has no code for it, with the folders that fix it. A step that exists only as another track's own step is not a gap for a track that does not list it;
- contradictions: a step the track leaves out but has a folder for, or a step that is both track-own and track hands-on;
- per track and step: `problem/` and `solution/` both exist, both hold the entry file and the same test files, and every file the editor lists is text of at most 100,000 bytes (symlinks are refused);
- tracks with no steps, and steps no track provides.

`workshop validate --track <id>` limits the per-step checks to one track. `workshop validate --run` is the acceptance run: in disposable copies, each step's starter tests must fail and its solution tests must pass, in every track (or the one named). `workshop validate --json` prints `{ valid, errors?, tracks, ... }` with each track's steps (`shared`, `track` or `own`), excluded steps and gaps.

## Example and tests

- `examples/tracks-course/`: a Node.js track and a Python track. Step 01 is shared, step 02 has hands-on per track, step 03 is in the Node.js track only, and step 04 is a Python-own step.
- Unit: `packages/core/test/tracks.test.mjs`, `packages/web/tracks.test.mjs`, `packages/web/tracks.runtime.test.mjs`; HTTP: `packages/web/tracks.integration.test.mjs`; CLI and MCP: `packages/web/tracks.cli.test.mjs`, `packages/mcp/tracks.test.mjs`.
- Unit, toolchain check: `packages/web/track-check.test.mjs` (the card status and the install link of a run diagnostic).
- Browser: `tests/browser-tracks/tracks.spec.mjs` with `playwright.tracks.config.mjs`, and `tests/browser-tracks/toolchain.spec.mjs` with `playwright.toolchain.config.mjs` (the same fixture with a missing toolchain); `pnpm test:browser` runs both after the main suite.

