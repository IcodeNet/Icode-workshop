# Icode Workshop

A local-first learning workbench for programming and AI engineering. **Development preview: the platform features below are implemented; live service acceptance and release decisions are separate gates.**

## Running application

These are real Chromium captures from the automated learner journeys, not design mock-ups. They show the current build, not a promise of the final product.

![Icode Workshop: lesson beside a working application preview](docs/screenshots/workshop-live-preview.png)

![Icode Workshop: Python exercise passing pytest](docs/screenshots/workshop-python.png)

## Watch how it works

[![How Icode Workshop works: video](docs/video/workshop-how-it-works-thumbnail.png)](docs/video/workshop-how-it-works-90s.mp4)

A narrated walkthrough, filmed in the Workshop running the free [LangChain and LangGraph course](https://github.com/IcodeNet/langchain-langgraph-course): the [90-second version](docs/video/workshop-how-it-works-90s.mp4) and the [full 3-minute tour](docs/video/workshop-how-it-works-3min.mp4), which covers reset, the playground, tests, compare, processes and every other feature. Captions, chapters and credits are in [docs/video](docs/video/README.md). The voice is AI-generated.

## Implemented

- Persistent Markdown lessons, module → exercise → step navigation, next-incomplete navigation and course-scoped completion saved on disk.
- Independent filesystem playgrounds, a browsable file tree, create/rename/delete, reset and in-app backup restore, cross-step copying and arbitrary saved-project comparisons.
- Real Node.js and Python execution with streamed output, elapsed activity status, cancellation, save/run shortcuts and automated failing-starter → passing-solution journeys.
- Managed loopback preview with start/stop/restart and readiness checks. Problem/Solution tests and previews run in disposable copies; authored sources remain unchanged.
- Hippo branding and favicon; optional authored video/captions/Markdown transcript; progress export.
- Per-lab Tools tabs: embedded local services when permitted, or external links when embedding is blocked.
- Course actions (course `package.json` scripts) with typed confirmation, cost/indicator banners, sidecar processes with retained logs, a Processes view, confirmed freeing of a configured preview port, ANSI-coloured output, live reload from disk, local editor launch at line/column and a dependency install check. See [running and operating a course](docs/course-operations.md).
- Workspace and diffs: pre/post set-playground hooks, bounded saved playgrounds with exact restore, the files each step touches, rich side-by-side/unified diffs between any two lesson versions with deep links (`?diff=01.problem..01.solution`), lesson diff links, keyboard shortcuts and per-file sync, and a confirmed, offline-safe workshop update with a post-update hook. See [workspace and diffs](docs/course-operations.md#workspace-and-diffs).
- Content: lessons rendered server-side through a sanitiser and URL policy, with Shiki highlighting, callouts and lesson components, a table of contents, copy buttons and sandboxed, offline Mermaid; workshop-served simple and export apps in an in-workshop browser on a separate sandbox origin; in-browser tests with no login; course home, finished, guide and support pages; notifications; feedback forms; StackBlitz/CodeSandbox/GitHub links. See [content](docs/content.md).
- Check questions: a `question` block in lesson Markdown (multiple choice or free text) that the learner answers before the answer and explanation are revealed, with self-marking, per-step progress and a review-again list. See [Check questions](docs/check-questions.md).
- Courses in the nested **apps layout** (`exercises/NN.module/NN.problem.name`) run unchanged once they opt in with `workshop.json`. See [the apps layout](docs/apps-layout.md).
- Versioned adapter registry, TypeScript contract, explicit third-party module loading, author conformance helper and cancellable process/session helper.

## Run locally

Prerequisites: Node.js 22+, pnpm 10, Python 3 and pytest for Python labs.

```sh
pnpm install --frozen-lockfile
python3 -m pip install pytest
# Terminal 1
node packages/web/server.mjs
# Terminal 2
pnpm --dir packages/web dev
```

Open http://127.0.0.1:5173. Labs 01/02 teach an approval filter in Node/Python. Lab 03 demonstrates a real live preview. Workspaces live at `examples/.workshop/playgrounds/<id>/`. Reset/replacement keeps a backup beside the playground; Restore Backup recovers a selected saved state and preserves current files in another backup.

Only run trusted local exercises and adapters. Code executes with your local permissions; loopback binding, Host/Origin checks and file validation are not an execution sandbox. Do not expose the API publicly. The file editor excludes dotfiles, generated directories, binary content and files over 100 KB. Symlinks are rejected by file operations; concurrent external filesystem mutation is outside the threat model.

In GitHub Codespaces, the engine reads `CODESPACES=true`, `CODESPACE_NAME` and `GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN`. It works out exactly two forwarded origins: the UI at `https://<name>-5173.<domain>` and the sandbox at `https://<name>-<sandbox port>.<domain>`. The Vite allowed host, CORS, HMR (`wss`, port 443), the API's allowed Origin, `sandboxOrigin`, and the sandbox Host check and CSPs use those exact values. The API stays behind the Vite proxy. Everything still binds to 127.0.0.1. If `CODESPACES` is not exactly `true`, the engine keeps the loopback origins. If it is `true` but the name or domain is missing or not a strict lower-case hostname, the engine also logs why. There is no override variable and no wildcard. See [packages/web/origins.mjs](packages/web/origins.mjs). `app.github.dev` isn't on the Public Suffix List, so every other codespace counts as same-site. That is why, in a codespace, the sandbox serves course and workspace content with `Cross-Origin-Resource-Policy: same-origin`, and accepts a same-site request only as a frame, which `frame-ancestors` limits to the UI, or as a course image from `/asset/` for a lesson's `<img>`. Keep the forwarded ports private. The Codespaces port forwarder rewrites `Host` and `Origin` to `localhost` on the forwarded port and keeps the public host in `X-Forwarded-Host`, so the API also accepts the loopback UI Origin when `X-Forwarded-Host` is the forwarded UI host; `Sec-Fetch-Site` and the session token still decide. Opening the UI from the Ports panel, the editor or the port sign-in redirect is a same-site or cross-site top-level navigation: in a codespace only, the UI server serves `/` and `/index.html` to such a navigation, and redirects one with a query to `/`, so another page can open the UI but can't make it act (see [packages/web/ui-guard.mjs](packages/web/ui-guard.mjs)). Frames, embeds and every other path stay refused. The browser signs in to each private forwarded port host separately, and until it has signed in to the sandbox port, a frame there is redirected to GitHub's sign-in page, which can't be framed, so Chrome shows "This content is blocked". In a codespace only, the Workbench preview, the browser tests and a lesson's diagrams and course images first load the sandbox's `/__icode/signed-in` page in a hidden frame; if it doesn't report back, they show **Open preview in new tab**, which signs in to the port in a tab, and check again on Retry or when the window regains focus (see [packages/web/src/sandbox-signin.js](packages/web/src/sandbox-signin.js)). A success is remembered for the page until a preview frame stays silent, an image fails or a browser test times out; then the port is checked again. That page is engine text only, and is the one sandbox page served to a cross-site top-level navigation, since the tab arrives through the sign-in redirect; if the redirect brings the tab back with a query, the sandbox sends a 303 to the bare page.

`WORKSHOP_CONTENT` selects an external content directory containing `exercises/<id>/lab.json`, `README.md`, `problem/` and `solution/`. A step's tests are stopped after 15 seconds (Node.js and Python) or 120 seconds (other runtimes); a step whose correct tests take longer sets its own limit in `lab.json`, for example `"testTimeoutSeconds": 120` (1 to 600 seconds). See [Authoring a course](docs/course-authoring.md) for every `lab.json` field. `WORKSHOP_API_PORT` changes the API port and Vite proxy together. `WORKSHOP_ADAPTERS` explicitly lists installed plugin modules as a JSON array. See the [adapter contract](packages/adapter-api/README.md).

## Verify

```sh
pnpm test
pnpm --dir packages/web build
pnpm exec playwright install chromium
pnpm test:browser
```

CI installs the required language runtimes, requires real Rust/.NET/Jupyter/Docker failing/passing/no-assessment checks without skips, runs unit/integration tests and typecheck, builds React, runs Chromium acceptance tests and uploads screenshot evidence (`screenshot-results/`; the images in `docs/screenshots/` change only with `pnpm screenshots:update`). A separate Linux/macOS/Windows matrix checks process-tree cancellation. Browser tests use disposable content directories. An optional `PLAYWRIGHT_CHROMIUM_EXECUTABLE` selects an already installed browser for restricted environments.

Each pull request also gets an advisory review from EIP (`.github/workflows/eip-review.yml`, policy in `.github/eip/policy.yml`). It runs rule-based checks only: secret patterns, browser code that pulls in Node.js built-ins or the adapter package, source changes under `packages/` without a test change, and PR size and risk. It posts one sticky comment, sets an `eip-risk-*` label and uploads `findings.json` and `report.md` as run artefacts. It is advisory: findings never fail the job or block a merge, and it uses no AI service or keys.

The CLI uses the same per-step playgrounds as the UI. Its start command owns API and Vite process trees and stops both on interruption or when either service exits. Run `pnpm workshop validate --content ./examples`, `pnpm workshop start --content ./examples`, or `pnpm workshop test 01 --content ./examples`. See [course authoring](docs/course-authoring.md) for the complete workflow.

## Scope and roadmap

Icode keeps instructions beside the working area and adds hierarchy, runnable references, cross-step comparison and copy, authored media, shortcuts, streamed output and a unified CLI. Editor launch with a VS Code link fallback, conservative three-way file reconciliation and structured execution summaries are implemented. Live authenticated integration acceptance is a separate gate. Automatic transcription and line-level conflict resolution are not part of the current implementation.

Rust, .NET (VSTest), Jupyter and Docker Compose adapters are implemented. CI requires real failing/passing/no-assessment journeys for all four; local unavailable runtimes are explicitly reported. See [AI and runtime setup](docs/ai-and-runtime-setup.md) for contracts and environment requirements.

- [AI, MCP, service and runtime setup](docs/ai-and-runtime-setup.md)
- [Dependency licence inventory](docs/dependency-licenses.json)
- [Course authoring and persistence](docs/course-authoring.md)
- [Running and operating a course: actions, indicators, sidecars, processes](docs/course-operations.md)
- [Content (lessons, apps, in-browser tests, pages) and its security model](docs/content.md)
- [Workspace and diffs](docs/workspace-and-diffs.md)
- [Command palette, shortcuts, themes and preferences](docs/ux.md)
- [The apps layout](docs/apps-layout.md)
- [Check questions in lessons: format, behaviour and how answers stay hidden](docs/check-questions.md)
- [Runtime architecture](docs/multi-language-architecture.md)
- [Langfuse, evaluation courses and embedded tools](docs/local-tools-and-ai-courses.md)

No package is published. Real model/service acceptance requires configured endpoints and credentials.
