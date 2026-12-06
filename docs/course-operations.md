# Running and operating a course

Course actions, indicators, sidecars, processes, live reload, editor launch and the install check. Everything here is declared by the course author in `course.json` and runs **trusted** course scripts with the learner's permissions. Learners never type a command: the engine only runs scripts that already exist in the course root `package.json`.

## Manifest

```json
{
  "schemaVersion": 1,
  "title": "Senior AI Engineering",
  "modules": [{ "id": "labs", "title": "Labs", "steps": ["01", "02"] }],
  "actions": [
    {
      "id": "deploy",
      "label": "Deploy to Azure",
      "script": "azure:deploy",
      "group": "Cloud",
      "description": "Creates an Azure AI Search instance (billable).",
      "destructive": true,
      "cancelGraceSeconds": 120
    },
    { "id": "teardown", "label": "Tear down Azure resources", "script": "azure:teardown", "group": "Cloud" }
  ],
  "indicators": [
    {
      "path": ".workshop/azure-deployed.json",
      "message": "Azure resources are running and cost money. Run “Tear down Azure resources” when you finish.",
      "level": "danger"
    }
  ],
  "sidecars": {
    "mock-api": { "script": "mock-api" }
  }
}
```

with, in the course root `package.json`:

```json
{
  "scripts": {
    "azure:deploy": "node scripts/deploy.mjs",
    "azure:teardown": "node scripts/teardown.mjs",
    "mock-api": "node scripts/mock-api.mjs"
  }
}
```

A course that only needs operations (for example an apps-layout course) can omit `modules`; step order then falls back to discovery.

Validation (`workshop validate`, every API call): IDs and sidecar names match `[A-Za-z0-9][A-Za-z0-9_-]{0,39}`; every `script` must be a key of `package.json#scripts` and start with a letter or digit (names only, never a command line or an npm flag); `cancelGraceSeconds` is an integer from 1 to 3600 (default 30); labels ≤ 80 characters, descriptions ≤ 500; `destructive` is a boolean; indicator `level` is `info`, `warning` (default) or `danger`; indicator `path` is relative to the course root, uses `/`, and has no empty, `.` or `..` segment and no drive letter. Symlinks on an indicator path are rejected.

## Actions

The **Actions** output tab lists actions by `group`. Running one executes `npm run <script>` in the course root (npm is located the same way as `workshop setup`, so it works on Windows without a shell) with:

- `ICODE_ACTION=1`, `ICODE_ACTION_ID=<id>` and `ICODE_CONFIRM_TOKEN=<random per-run token>`, plus the course `node_modules/.bin` on `PATH` and `WORKSHOP_CONTENT`;
- stdin piped to the engine; stdout/stderr streamed to the UI with ANSI colours.

### Runs are detached from the browser

Starting an action returns immediately; the run lives in the engine, not in the HTTP request. Reloading or closing the tab, a crashed tab or a sleeping laptop **never** cancels it. The engine keeps a run record (status, the last 200,000 characters of output with an `[earlier output truncated]` marker, and any pending confirmation); when the page loads again the UI re-attaches to the running (or last) run, shows its output and restores a pending confirmation dialog. While a run is in progress the banner shows that the action is running, alongside any cost indicators.

Only one action runs at a time. While it runs, other course-level operations (another action, sidecar restart/stop, freeing a port, stopping other processes) wait; lessons, files, tests and previews stay available. Answering the confirmation and cancelling are always allowed.

### Cancelling

Only an explicit **Cancel action** (confirmed in a dialog) or **Stop** in the Processes tab stops a run. On Linux and macOS the engine sends SIGINT to the action's process group (a graceful Ctrl+C), waits `cancelGraceSeconds` (default 30) and only then force-kills it. **On Windows cancel is not graceful yet:** the engine asks the process tree to close (`taskkill` without `/F`), which console programs such as `node`, `az` or `terraform` normally ignore, so the script's interrupt handler does not run and the tree is force-killed after the grace period (known limitation; see "Follow-ups"). **Cancelling a deployment part-way can leave cloud resources running and billing**; the UI says so. Write scripts that handle SIGINT by cleaning up or recording what exists, and **write the indicator marker before you start provisioning** (remove it after a successful tear-down) so the cost banner appears even if a run is interrupted. Stopping the workshop itself (Ctrl+C, closed terminal, crash) stops running actions quickly (SIGTERM, then SIGKILL).

### Typed confirmation protocol

To ask the learner to confirm, print one line that carries the run's token from `ICODE_CONFIRM_TOKEN`:

```
::icode-confirm:<ICODE_CONFIRM_TOKEN>::{"expected":"deploy-prod","message":"This creates billable resources in your subscription."}
```

The UI hides that line, opens a dialog that requires typing `expected` exactly (the button stays disabled until it matches), and writes the typed text plus a newline to the script's stdin. **Cancel** writes an empty line. The server accepts only the exact `expected` text or an empty line, and only while a confirmation is pending. The script must still re-check the input itself; it is authoritative.

The token is random per run and only exists in the action's environment, so output the script merely relays (a CLI error message, a downloaded file, a dependency's install log) cannot forge or pre-answer a prompt: lines starting with `::icode-confirm` (after any leading ANSI colour codes, which are ignored) without the right token are shown as `[ignored confirmation request without this run's token]`. Child processes inherit the environment, so a helper the script runs can prompt too; do not pass the token to anything untrusted. `expected` is 1–200 characters and, like `message` (≤ 1000), may not contain control, formatting (for example bidirectional overrides) or line-separator characters. Protocol lines are detected on the complete output stream; no output limit can drop them.

```js
// scripts/deploy.mjs
import { createInterface } from "node:readline";
import { writeFileSync, rmSync } from "node:fs";
const expected = "deploy-prod";
const token = process.env.ICODE_CONFIRM_TOKEN;
if (token)
  console.log(`::icode-confirm:${token}::` + JSON.stringify({ expected, message: "Creates billable resources." }));
else
  console.log(`Type ${expected} to continue:`); // running outside Icode
const rl = createInterface({ input: process.stdin });
const answer = await new Promise((resolve) => rl.once("line", resolve));
rl.close();
process.stdin.destroy(); // let the process exit while the engine keeps stdin open
if (answer !== expected) {
  console.log("Cancelled.");
  process.exit(1);
}
writeFileSync(".workshop/azure-deployed.json", "{}"); // marker first: the banner shows even if interrupted
process.on("SIGINT", () => {
  console.log("Interrupted: some resources may exist. Run the tear-down action.");
  process.exit(130);
});
// … deploy
```

## Indicators (cost banner)

While the file at `path` exists, every lesson shows a banner with `message`, styled by `level`. The UI checks when an action starts and finishes and every 30 seconds. Have the deploy script create the marker before provisioning and the teardown script delete it.

Indicators fail closed: they are validated separately from actions and sidecars (a broken action does not hide them), and if `course.json`, an indicator entry or an indicator path cannot be checked (invalid, symlinked, unreadable, or the API is unreachable) the banner shows **Cost status unknown** with the reason instead of nothing.

## Sidecars

Sidecars are long-lived course scripts (a mock API, a local vector store) started when the workshop API starts (`workshop start`, or `node packages/web/server.mjs`). Set `ICODE_SIDECARS=0` to disable them. Each runs `npm run <script>` in the course root with `ICODE_SIDECAR=<name>`. Their output is never capped in total: the last 500 lines are retained (rolling), each prefixed `[name] ` (a single line longer than 10,000 characters is cut), and viewable (with colours) from the **Processes** tab, where sidecars can also be restarted and stopped. On shutdown (SIGINT, SIGTERM, SIGHUP when the terminal closes, SIGBREAK on Windows) the engine stops every process it owns — previews, tests, actions and sidecars — as whole process trees (process groups on Linux/macOS, `taskkill /T` on Windows), and an exit handler force-kills anything left, including after a crash. CI checks this on all three systems.

## Processes and ports

The **Processes** tab lists every process the engine owns — previews, test runs, actions and sidecars — with kind, command, PID, port and start time, and can stop any of them.

When a preview cannot start because its configured port is held by another process, the Preview tab offers **Free port**. It identifies the listener (`lsof`, `/proc` on Linux or `netstat` on Windows; never a shell), shows its PID, command and listening addresses, and terminates it only after confirmation. Lookups run only for configured preview ports and are rate-limited. It refuses:

- ports that are not a configured preview port;
- the workshop itself and the programs that started it (its ancestors);
- anything in a workshop-owned process tree: a registered process, any descendant of one (for example the `node` behind `npm run`), anything in a registered process group, or anything the engine started — stop those from the Processes tab;
- listeners bound to a specific non-loopback address;
- shared system and container services that multiplex many ports (Docker Desktop's `com.docker.*`, `docker-proxy`, `vpnkit`, `containerd`, `svchost`, `launchd`, `systemd`, `ssh`, VS Code/Cursor port forwarding, PID ≤ 4 on Windows);
- processes owned by another user.

A listener on a wildcard address (`0.0.0.0`, `::`) holds the loopback port too, but because it is reachable from the network the learner must also type the process name. Only that process is stopped, never its children (no `taskkill /T` for foreign processes): SIGTERM (or `taskkill` without `/F`), then — after 1.5 s and only if the same process, identified by PID **and start time**, still exists — SIGKILL (`taskkill /F`). A reused PID is never killed. Free port fails closed: if the process list cannot be read (`ps` or PowerShell missing, failing, timing out or printing something unparseable), if the holder is not in it, or if its owner cannot be determined (POSIX uid; on Windows the `tasklist /V` user), nothing is stopped and the dialog says why.

## Live reload

While a lesson is open, the UI subscribes to `/api/events?id=<step>` (server-sent events; at most 16 at once) and the engine watches that step's playground. The endpoint is read-only: it never creates or seeds a playground (opening a lesson does that, under the mutation lock) (`fs.watch`, recursive; dotfiles and generated directories ignored). When the open file changes on disk (another editor, an AI assistant, a script), a clean editor reloads it; an editor with unsaved edits shows a “changed on disk” notice with **Load disk version** / **Keep my edits**. The file list refreshes, and a running playground preview frame reloads (toggle in the Preview tab). The preview process itself is not restarted; servers that cache modules still need **Restart app**.

## Opening files in an editor

**Open in editor** launches a detected editor at line/column with an argument array (no shell):

| Editor | Detected as | Arguments |
|---|---|---|
| VS Code / Cursor | `code`, `code-insiders`, `cursor` | `--goto file:line:column` |
| WebStorm / IntelliJ IDEA | `webstorm`, `idea` | `--line N --column N file` |
| Sublime Text | `subl` | `file:line:column` |
| vim / nvim / nano / emacs | `$VISUAL`, `$EDITOR` | `+…` cursor argument; only when the engine runs in a terminal |

Terminal editors are never chosen by default: an inherited `EDITOR=vi` (npm exports one) would otherwise take over the workshop's terminal when a learner clicks a file. They are launched only when the learner picks them explicitly in the Editor list.

Order of preference: `ICODE_EDITOR` (an executable, or a JSON array such as `["/opt/editor/bin/ed","--reuse-window"]`), `$VISUAL`, `$EDITOR`, then the GUI editors on `PATH`. On Windows only `PATHEXT` files are considered (the extensionless `bin\code` next to `code.cmd` is a Git Bash script), only `.exe`/`.com` files are spawned directly, and batch-file launchers are mapped to the editor executable: `bin\code.cmd` → `Code.exe`, `bin\code-insiders.cmd` → `Code - Insiders.exe`, Cursor's `resources\app\bin\cursor.cmd` → `Cursor.exe`. Other batch launchers and script shims (`.js`, `.vbs`, …) are reported as unavailable. Line and column are clamped to 1…10,000,000. Only one terminal editor can be open at a time, since it shares the workshop's terminal. **Open in VS Code** (`vscode://` link) remains as a fallback.

## Install check

`workshop doctor`, `workshop setup` and a banner in the UI report whether the course root dependencies are installed and match `package-lock.json` (every locked package's installed version, ignoring optional packages for other platforms and workspace links). The report includes the exact command, for example `cd "/path/to/course" && npm ci`, or `npm install` when `package-lock.json` no longer matches `package.json`.

## Workspace and diffs

Design notes: [`workspace-and-diffs.md`](workspace-and-diffs.md). Everything below is optional.

### Playground hooks

```json
{
  "hooks": {
    "preSetPlayground": "playground:pre",
    "postSetPlayground": "playground:post",
    "postUpdate": "postupdate",
    "timeoutSeconds": 120
  }
}
```

Values are `package.json#scripts` names, validated like action scripts. A step's `lab.json` may override `preSetPlayground`/`postSetPlayground`. Apps-layout courses use the layout's own hook files instead: `pre-set-playground.js` and `post-set-playground.js` in the layout's hook folder (the problem/solution app's own first, then the workshop root; never files inside a playground, backup or saved playground) and the settings' `scripts.postupdate` (split into words without an implicit shell; shell operators are refused. This is not a sandbox: an author can still name a shell explicitly, for example `sh -c …`, as course code is trusted).

The playground is "set" when it is created (first opening of a lesson), reset, replaced (Reset your code to the starter, Replace your code with the solution, Start from your previous step's code, Restore a backup), migrated (Bring your code from the previous step), or restored from a saved playground. Order: pre hook → automatic save → stop the step's preview → change → post hook → restart the preview if it was running. A pre hook that fails, times out or is stopped aborts with nothing changed; a post hook failure is reported. Hooks run in the course root as process trees (listed in Processes, stoppable, killed after `timeoutSeconds`, default 120) and receive:

| Variable | Value |
|---|---|
| `ICODE_HOOK` | `pre-set-playground`, `post-set-playground` or `post-update` |
| `ICODE_HOOK_CONTEXT` | JSON: `operation`, `step`, `source` (`{step, variant, savedId?}`), `srcDir`, `destDir`, `timestamp`, `wasRunning`, and for post hooks `isStillRunning`, `restartPlayground`; for `post-update`: `from`, `to`, `changedSteps` |
| `ICODE_PLAYGROUND_*` (and the apps layout's own prefix) | `TIMESTAMP`, `SRC_DIR`, `DEST_DIR`, `WAS_RUNNING`, `IS_STILL_RUNNING`, `RESTART_PLAYGROUND` as `true`/`false` strings |
| `ICODE_UPDATE_FROM`, `ICODE_UPDATE_TO` | commits, for `post-update` |

Hook output (last 20,000 characters, ANSI colours kept) is shown in the Console.

### Saved playgrounds

`.workshop/saved-playgrounds/<step>/<savedId>/` holds copies of every file and directory (dotfiles, binaries, modes, times and empty directories included). What is left out: `node_modules` at any depth, plus build output declared by the step's runtime adapter (`outputs`, root-anchored: Python `/.venv/`, `/.pytest_cache/`, `**/*.pyc`; Rust `/target/`; .NET `/bin/`, `/obj/`) or by the course (`"buildOutput": ["/dist/", "**/*.log"]`, root-anchored paths or explicit globs only). No directory is ever dropped by bare name at any depth, so `src/bin`, `cli/bin` or `lib/target` are always kept. A copy is made automatically before every operation that replaces a playground (learners can turn this off in the **Saved** tab) and on demand with a label. Learners can restore (the current playground is saved first; what saves leave out is carried over at the same path), diff, pin and delete. Limits: `"savedPlaygrounds": { "limit": 20, "maxMegabytes": 50 }` (1–100 and 1–500); the oldest unpinned copies are pruned first; at most 5,000 files per copy.

### Touched files

The workbench lists the files the step changes (problem → solution) with the first changed line and the learner's state for each (not started, edited, matches solution, missing), plus other files the learner changed. Each file opens in the playground editor at that line, in a detected GUI editor, in the diff, or can be reset to the problem version.

### Diffs

The **Diff** tab compares any two of problem, solution, playground or a saved playground, of any lessons: side by side or unified (unified in a pane narrower than 700 px and side by side in a wider one, until the learner chooses a layout, which the preferences keep), word highlights (side by side marks the changed characters of each paired line; unified has no character marks), ignore whitespace, 3/10 lines or whole-file context, per-file accordion. Binary files and files over 1 MB are compared by hash; very large diffs are loaded per file on demand. A side that is a playground offers **Use … version** per file (copy or, with confirmation, delete; the playground is saved first). Diffs need no login.

Ignore rules: `.git/`, `.DS_Store`, `.vscode/`, `.idea/`, `node_modules` and the declared build output above (never bare directory names), `*.db`/`*.sqlite`, `README.*`, `package-lock.json`, the apps-layout hook folder, a `package.json` whose only change is `name`, then `"diff": { "ignore": ["data/**", "!data/keep.json"] }`, the root `.gitignore` and, in the apps layout, the hook folder's `.diffignore` (root and app). Patterns are gitignore-style.

Links: `?diff=01.problem..01.solution&file=index.mjs&view=unified&ws=ignore` opens a diff directly (`view` is `split` or `unified`; without it the layout follows the learner's choice or the pane width); `?diff=01` (problem → solution), `?diff=01.playground` (against the solution), `?diff=01..02` (solution of 01 → problem of 02). In lessons: `[diff](#diff=step)`, `#diff=next`, `#diff=prev`, `#diff=01.solution..02.problem`. Keyboard in the diff: `j`/`k` file, `n`/`p` change, `u` layout, `w` whitespace, `o` expand/collapse, `c` copy link, `?` help.

### Workshop update

The **Update** tab (and `workshop update`) reports the course repository's branch, upstream and uncommitted changes (`.workshop/` excluded). **Check for updates** runs `git fetch` (no prompts, 60 s timeout; offline changes nothing) and lists incoming commits and changed lessons. **Update workshop** requires typing `update`; it refuses diverged or local-ahead branches and uncommitted changes unless the learner opts to stash them (stashed by exact path, re-applied afterwards, kept in the stash on conflict), fast-forwards with `git merge --ff-only`, reinstalls dependencies if `package.json`/`package-lock.json` changed (`npm ci`, or `npm install` when the lock is outdated), then runs the `postUpdate` hook. Before anything changes, and before any file is moved, it decides every refusal. It refuses an upstream that touches `.workshop/` in any case or Unicode normalisation (`.Workshop/`, `.WORKSHOP/`; engine state and playgrounds), and refuses to overwrite local files git does not track (ignored or untracked, including a file where a directory is needed) unless the learner opts to back them up by exact path to `.workshop/update-backups/<time>/`. On case-insensitive filesystems (`core.ignorecase`), names are matched case-insensitively, and a case-only rename of a tracked file is not a conflict. The merge is always `--ff-only`, whatever `merge.ff` or `pull.rebase` say. The server fetches once at startup (`ICODE_UPDATE_CHECK=0` disables it) so a banner can announce available updates. ssh runs with `BatchMode=yes` unless `GIT_SSH_COMMAND`/`GIT_SSH` is set.

### CLI

`workshop diff <side> <side> [--ignore-whitespace]`, `workshop saved <id> [list|save [label]|restore <savedId>]`, `workshop update [--offline]`, `workshop update --apply --confirm update [--stash]`. `workshop certificate [--name <name>]`, `workshop certificate --verify <file>` (see [Certificate of completion](#certificate-of-completion)). `workshop validate` also checks hooks, saved-playground limits and diff ignore rules.

### Workspace and diffs API

`GET /api/diff?a=&b=&ws=ignore&context=3|10|all`, `GET /api/diff/file?a=&b=&path=`, `GET /api/touched?id=`, `POST /api/file/sync {id, name, from, remove?}`, `GET|POST|PATCH|DELETE /api/saved-playgrounds`, `POST /api/saved-playgrounds/restore {id, savedId}`, `GET|PUT /api/preferences`, `GET /api/update`, `POST /api/update/check`, `POST /api/update/apply {confirm: "update", stash?}` (NDJSON). Operations that set a playground return `hooks`, `saved` and `previewRestarted`; a refused pre hook returns 400 with `hooks`. All keep the Host/Origin/`Sec-Fetch-Site` checks; mutations take the mutation gate, and update waits for a running course action.

## Certificate of completion

When every hands-on step has a passing Your code run, the **Finish** page offers a certificate of completion. Hands-on steps are the steps with tests: a recap (`isRecap: true`) and a step whose starter holds no tests are not counted. Each passing Your code run (in the workbench or with `workshop test <id>`) is recorded with its time in `passes.json` in the course's state folder (`.workshop/`, or `.workshop/tracks/<track>/` in a course with tracks); Problem and Solution runs are not recorded. The CLI and the server each queue their own writes, so a pass recorded at the same instant by both can be lost (the file is never corrupted); running the tests again records it.

**Issue certificate** (or `workshop certificate [--name <name>]`) writes `certificate.json` beside the progress. It holds the course title, the course repository from `course.json` (or `null`), the learner's display name if they entered one (optional, one line, at most 100 characters), the issue time, the engine version and git commit when the engine runs from its own checkout, every hands-on step id with the time of its most recent passing run, the SHA-256 of the course manifest (`course.json`, otherwise `workshop.json`), the track in a course with tracks, and the public key with its SHA-256 fingerprint. The record is signed with Ed25519 over its canonical JSON (keys sorted at every level, no whitespace, every field except `signature`). The key pair is generated once per course folder in `.workshop/certificate/`; the private key file is mode 0600 and never leaves the machine, and that folder holds its own `.gitignore` (`*`). Keep `.workshop/` in the course's `.gitignore` as well: a workshop update refuses to touch it. Issuing again signs a fresh record with the same key. The engine refuses to issue while any hands-on step has no passing run.

**Open the printable certificate** opens `GET /api/certificate/print`, a page of its own with no app chrome and print CSS for A4 or Letter landscape. It shows the words "Certificate of completion", the course title, the learner's name, the issue date, the number of hands-on steps passed and a verification code: the first 16 hex digits of SHA-256 of the key fingerprint and the signature. `workshop certificate --verify <file>` checks any record and prints the same code.

What it proves, and what it does not: the signature shows that the record is unchanged since it was issued with that key, and the code on the page ties the page to that record. It is a self-signed, local record. Anyone with the course folder can edit the tests (they are practice feedback, not an exam), record passes or generate another key and issue a new record. It is not tamper-proof proof of learning or of identity.

API: `GET /api/certificate` (`{complete, handsOn, passed, missing, issued}`), `POST /api/certificate {name?}` (mutation gate), `GET /api/certificate/print` (HTML; 404 before a certificate is issued, 409 when the saved record does not verify).

## API

All endpoints keep the loopback Host/Origin checks and also refuse requests whose `Sec-Fetch-Site` is not `same-origin` or `none`, so another website cannot trigger even side-effecting GETs (for example through `<img src>`). `GET /api/operations`, `POST /api/actions/run` (starts a detached run; returns its snapshot), `GET /api/actions/run?runId=` (snapshot of the running or last run), `GET /api/actions/stream?runId=` (NDJSON: `snapshot`, `stdout`/`stderr`, `confirm`, `answered`, `status`, `result`; disconnecting never cancels), `POST /api/actions/input`, `POST /api/actions/cancel`, `GET /api/indicators`, `GET /api/processes`, `POST /api/processes/stop`, `GET /api/ports/holder?port=`, `POST /api/ports/free` (`{port, pid, confirm: true, confirmName?}`), `GET /api/sidecars`, `GET /api/sidecars/logs?name=`, `POST /api/sidecars/restart|stop`, `GET /api/events?id=` (SSE), `GET /api/editors`, `POST /api/editor/launch`, `GET /api/doctor`.

## Known limits

- Reset/replace/restore backups (`<id>.backup-*`) are bounded by `"backups": { "limit": 5, "maxMegabytes": 500 }` (oldest evicted first; the newest is always kept).
- The diff engine caps the edit distance at 2,000 per file and then shows a whole-file replacement; a linear-space Myers is planned to remove the cap.
- After an update, sidecars keep running their loaded code until restarted (Processes tab).

- Cancel on Windows ends the process tree; a graceful console interrupt is planned.
- `POST /api/ports/free` re-scans without the 500 ms lookup limit (it is gated and same-origin only); `/api/actions/stream` followers are not capped like `/api/events`; the UI re-attaches to an action on page load, not when the stream drops while the tab stays open.
- An action script that reads `.workshop/playgrounds` may observe a learner's concurrent save or reset (playground work is not blocked during actions).
