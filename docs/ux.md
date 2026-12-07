# Command palette, shortcuts, themes and preferences

This page covers the command palette, keyboard shortcuts, themes, preferences, connection status and error boundaries, the exercise warning banner, the OG image and robots file, scroll restoration and accessibility: the design, the accessibility bar and the security model.

Everything here is UI-side apart from four small API routes (`/api/preferences` extended, `/api/health`, `/api/warnings`, `/api/og.svg`). A course that declares nothing gets all of it.

## Modules

| File | What it holds | Tests |
|---|---|---|
| `web/src/ux/preferences.js` | Preference schema, defaults and `validatePreferences` (shared by the server and the UI) | `ux.test.mjs`, `preferences.integration.test.mjs` |
| `web/src/ux/shortcuts.js` | Command ids, default bindings, binding grammar, sequence matcher, conflict checks, display labels | `ux.test.mjs` |
| `web/src/ux/layout.js` | Pane layout model: viewport classes, defaults, minimum sizes and `validateLayout` (shared by the server and the UI) | `ux.test.mjs`, `preferences.integration.test.mjs` |
| `web/src/panes.jsx` | `usePaneLayout`, `Splitter`, `PaneRail`, `PaneControls` | `tests/browser/panes.spec.mjs` |
| `web/src/ux/fuzzy.js` | Fuzzy matcher with match ranges (rendered as text, never HTML) | `ux.test.mjs` |
| `web/src/ux/contrast.js` | WCAG 2.x relative luminance and contrast ratio | `ux.test.mjs` (checks every theme's token pairs in `styles.css`) |
| `web/src/palette.jsx` | `CommandPalette`, `ShortcutsDialog`, `useFocusTrap` (no API client) | `tests/browser/ux.spec.mjs` (with axe) |
| `web/src/ux.jsx` | `usePreferences`, `PreferencesPage`, `useTheme`, `useShortcuts`, `useScrollRestore`, `useConnection`, `ConnectionStatus`, `ConnectionBanner`, `useWarnings`, `WarningBanner`, `PanelBoundary` | `tests/browser/ux.spec.mjs` |
| `web/public/theme-boot.js` | Applies the stored theme before React renders (no flash; external file, so the CSP needs no change) | browser |
| `web/ux-routes.mjs` | `/api/health`, `/api/warnings`, `/api/og.svg` | `preferences.integration.test.mjs` |

## Workbench

The workbench explains itself, in the learner's words:

- **Views:** **Your code** (where you write and run), **Starter** (what you began with, read-only), **Solution** (a reference answer, read-only) and **Compare**. A step opens on Your code. One line under the tab bar says what the open view is and names its file. "Playground" and "problem" remain internal ids and folder names only.
- **"What to do" strip** at the top: the task in one line (`lab.json#task`, or the functions the starter marks as not implemented), the Your code test state ("No run yet", "✗ Tests fail", "✓ Tests pass", "edited since the last run", and a Starter or Solution run named beside it, such as "· Solution: tests pass") as a polite live region, and the next action as the primary button: **Run tests**, **See what failed** (opens Test results) or **Next step →**. Run tests is in the strip once, on every step that has tests. A step without tests (a recap, or a starter without test files) shows its task or "Read the recap, then go on.", the status "No tests in this step" and **Next step →**, with no Run tests and no tests chip in the step header.
- **One test state:** the step header chip ("Your code: not run", "Your code: running", "Your code: failing", "Your code: passing") and the strip read the same state: the step's last Your code run that finished, kept in this browser per track, so after a reload both show the saved result. A run that does not finish (toolchain missing, no tests found, cancelled, timed out or an error) leaves the saved result as it is: the strip adds "Tests did not finish: <reason>" (".NET SDK not found") and the chip adds "last run did not finish". A Starter or Solution run never changes it. In a course with tracks each track keeps its own results (`icode:step-tests:<track>`); the course's default track also shows results saved in the step's `icode:step-state` entry, which is never rewritten, and other tracks start as not run.
- **One toolbar row:** the views, the file picker, **Save** and **More actions** (`⋯`). The menu holds Reload from disk, New file, Rename, Delete, Reset this file to the starter, Reset your code to the starter, Restore a backup, Start from your previous step's code, Bring your code from the previous step, the editor picker, Open in editor and Open in VS Code. Starter and Solution show their main action in the toolbar: **Reset your code to the starter** and **Replace your code with the solution**.
- **Tooltips:** every control has one, on hover and on keyboard focus (`Tip` and `TipLayer` in `controls.jsx`). It says what the control does, whether it changes anything ("Changes nothing", "Read-only", or "Destructive: asks first…") and its shortcut. The text is the control's accessible description; the floating tooltip is visual only, stays inside the window and hides on Escape, scroll and leave. Destructive actions keep their confirmations.
- **Empty states:** Test results says "No run yet — Run tests to see which checks fail." before the first run.

## Guided tour

A first-run tour (`tour.jsx`) walks a new learner through seven stops: the lesson, Your code, the "What to do" strip, Run tests, the output, Starter · Solution · Compare, and the step header's check questions and next step, then a closing card. The closing card also mentions `/` for searching every lesson.

- **When:** once, on the first step a learner opens. Finishing or skipping it sets the `tourDone` preference (and a flag in this browser), so it does not start again. **Start the tour** replays it from the command palette and from the keyboard shortcuts dialog.
- **Each stop** is a small popover beside a real control, which is highlighted and brought into view; the stop opens the view it points at (for example Your code). "3 of 7", **Back**, **Next** and **Skip tour** are on every stop.
- **Never blocking:** no backdrop and not modal, so the learner can use the highlighted control while the tour is open.
- **Keyboard and focus:** the popover is a non-modal dialog (`aria-modal="false"`) named by its stop's title. Each stop takes focus, so it is announced. Enter goes on, Shift+Enter goes back, Escape ends the tour (except inside the code editor or another dialog). Focus may leave to try the page; Ctrl/⌘ . (`tour.focus`, remappable) brings it back, as the popover says. When the tour ends, focus returns to where it was before the tour started, or to the step's primary control (Run tests) when that element is gone.
- **Motion:** the highlight pulses twice only when motion is allowed; with reduced motion (system or preference) it stays still.


- **Open:** Ctrl/Cmd+Shift+P and Ctrl/Cmd+K. Both are remappable. Also reachable from the "Commands" button in the top bar, so a pointer or a screen-reader user can find it without knowing the shortcut.
- **One search across everything.** Commands, lessons (step id, step title, exercise and module titles) and the current step's playground files are matched together. Prefixes narrow the search: `>` commands, `#` lessons, `@` files.
- **Fuzzy matching** (`fuzzy.js`): case-insensitive subsequence match, scored by contiguous runs, word starts and an exact-prefix bonus. Up to 50 results. Matched characters are highlighted with `<mark>` elements built from ranges. Labels are always React text, so a crafted course title, module title, lesson name or file name is shown literally (hostile test: `<img src=x onerror=…>` titles in step 08 of the browser fixture).
- **Commands** call the same functions as the buttons they mirror. The palette has no API client of its own: `palette.jsx` contains no `fetch`, and a unit test asserts it. Mutating commands therefore keep their confirmations:
  - Resetting, replacing with the solution, starting from or bringing code from the previous step, and deleting a file go through the same `window.confirm` as the buttons; cancelling does nothing.
  - Course actions run through `useActions().start`, so the server's typed confirmation (`::icode-confirm::`) still opens the typed `ConfirmDialog`. Nothing in the palette can answer it. The browser test runs the destructive "Deploy demo" action from the palette, checks that the typed dialog appears and that the deployment marker is not written until `deploy-demo` is typed.
  - "Update workshop" and "Free port" only open their panels. The typed `update` confirmation and the port confirmation stay where they are.
  - Commands that are unavailable (no lesson open, a run in progress, `busy`) are listed as disabled with the reason instead of failing.
- **Accessibility:** a modal `role="dialog"` with `aria-modal="true"` and a label. The input is a `role="combobox"` with `aria-expanded`, `aria-controls`, `aria-autocomplete="list"` and `aria-activedescendant`. Results are a `role="listbox"` of `role="option"` items grouped by kind, each with `aria-selected` and `aria-disabled`. Arrow keys, Home/End and PageUp/PageDown move, Enter runs, Escape closes. Focus is trapped inside the dialog while it is open and returns to the element that opened it. A polite live region announces the number of results.

## Lesson search

The steps pane has a search field over the text of every lesson in the active track and the course home and finish pages (`search.jsx`, `search.mjs`).

- **Open:** `/` (when focus is not in a text field; remappable as `search.focus`), or Ctrl/Cmd+K: with no prefix and two or more characters, the palette's last row, **Search lesson text for "…"**, opens the field with the query. A collapsed steps pane is expanded first.
- **Index:** `GET /api/search?q=` (the same host, origin and session-token checks as the other reads). The server renders each lesson with plain code blocks and indexes its visible text by section, split at headings. Check questions add their prompt and options; their label and static instructions, and author-warning or withheld callouts, are not lesson text and are left out. Answers and explanations are never indexed, because the rendered lesson never holds them. As a second guard, a step whose text would contain an explanation or a free-text answer of any of its questions (from any of its lessons) is indexed by its title only, and so is a step whose questions cannot be read. A lesson reached through a symlink is left out. The index is cached per course and track until `course.json`, `workshop.json`, a lesson file, a step's `lab.json` (its title) or a page changes. When the index cannot be built, the route answers 500 with a short message that names no paths.
- **Query:** at most 100 characters, control characters dropped, words of two or more letters or digits, at most 8 words; every word must match. Ranking: title (more at a word start), then headings, then body (up to five occurrences), with a bonus when the words appear as a phrase. Ties keep course order. Up to 20 results.
- **Results:** step number, title, the matching section's heading and a snippet of about 180 characters around the first match. Matched words are `<mark>` elements built from the server's offsets, as React text. Enter or a click opens the step (or page), scrolls the lesson to the matching section below the table of contents and moves focus there, as a table of contents link does.
- **Accessibility:** the field is a `role="combobox"` with `aria-controls`, `aria-autocomplete="list"` and `aria-activedescendant`. Results are a `role="listbox"` of options. The arrow keys move and wrap, Enter opens and Escape closes the list, then clears the field. A `role="status"` line gives the count ("3 results", "No results"). With no results and a repository configured, **Report an issue** opens the report dialog.

## Keyboard shortcuts

- **Dialog:** `?` (when focus is not in a text field) or the palette. Lists every binding by group (General, Navigation, Editor, Diff, Video). It is a modal dialog with the same focus trap and restore, and Escape closes it. Inside the Diff tab, `?` opens the diff's own help and the dialog is reached with Ctrl/Cmd+/ or the palette.
- **Sequences:** `/` searches lesson text, `g h` course home, `g n` / `g p` next / previous step, `g l` last step, `g i` next incomplete step, `g d` diff, `g f` finish page, `g ,` preferences, `s p` reset the playground to the current step's problem (with its confirmation). A sequence must be completed within 1.5 s. Single keys and sequences never fire while focus is in an input, textarea, select or contenteditable element, while a modifier other than Shift is held, or while another dialog is open. Modifier chords (Ctrl/Cmd+S, Ctrl/Cmd+Enter) work everywhere.
- **Remappable:** Preferences → Shortcuts records a new binding per command or disables it. The grammar is `mod`/`ctrl`/`alt`/`shift` plus one key, or a sequence of up to three plain keys separated by spaces. A binding that is already used, that is a prefix of another sequence, or that the browser reserves (Ctrl/Cmd+W, T, N, Q, L, R, Tab) is refused with a message. Bindings are stored with the other preferences.
- Video shortcuts are the browser's native `<video>` controls ; the dialog lists the native keys rather than inventing new ones.

## Theme

- **Light, dark, high contrast and system.** The default is **dark**; "system" is one click away. System follows `prefers-color-scheme` and `prefers-contrast: more`, and updates live).
- All colours are CSS custom properties on `.app`. `.app.dark` marks a dark scheme (dark and high contrast), so Shiki's dual theme (`github-light` / `github-dark`) and the Mermaid frame (which re-renders when the class changes) follow the theme without new code paths. The `color-scheme` property follows too, so native controls and scrollbars match.
- `theme-boot.js` (an external script in `public/`, allowed by `script-src 'self'`) reads the stored theme from `localStorage`, validates it and sets `data-theme` on `<html>` before the first paint. A missing or invalid value means the default (dark). The server copy wins once `/api/preferences` answers.
- **Code contrast:** Shiki's `github-light`/`github-dark` colours are checked against every background a code line can have (plain, highlighted line, diff add/remove, and the high-contrast backgrounds). Any colour below 4.5:1 is darkened (light) or lightened (dark and high contrast) at highlighter start-up through Shiki's `colorReplacements` (target 4.6:1). This covers every language, because token colours come from the theme. Example: `#E36209` (3.48:1 on white) renders as `#AD4A07`. Dark code spans never paint token backgrounds. A unit test checks every theme colour, and axe runs on lessons with code in all 242 bundled languages (fixture steps 09–18) in every theme.
- **Contrast:** every theme's text/background, muted text, accent text, link, focus-ring and border token pairs are checked against WCAG AA in a unit test (4.5:1 for text, 3:1 for focus rings and UI borders). High contrast aims for AAA (7:1) on text. axe runs on the main views in each theme.

## Preferences

- **Page:** "Preferences" in the course-pages navigation, `g ,`, or the palette. Settings: theme; UI text size (87.5–150 %); editor font family (system monospace, Menlo/Monaco, Consolas, Courier, or "the UI font") and editor font size (11–24 px); soft wrap in the Playground editor; motion (system, reduce, allow); restore scroll positions; save playgrounds automatically (the Stage 2 preference, now also here); dismissed warnings (reset); keyboard shortcuts.
- **Storage:** `.workshop/preferences.json` in the course (with the other workshop state), through `PUT /api/preferences`, plus a `localStorage` mirror so the theme applies before the API answers. Both are validated by the same `validatePreferences`:
  - only known keys; unknown keys, prototype keys (`__proto__`, `constructor`, `prototype`) and non-plain objects are refused;
  - enums and integer ranges only; no free-form strings except shortcut bindings, which must match the binding grammar and refer to a known command id;
  - at most 64 shortcut entries and 4 KB of JSON;
  - a bad `localStorage` value is discarded (defaults), never applied.
  Values reach the page only as class names chosen from the enum and as numbers in CSS custom properties, never as raw CSS or HTML.
- **Security:** `/api/preferences` is an ordinary API route. It sits behind the Host check, the Origin check, the `Sec-Fetch-Site` check, the session token for browser mutations and the mutation gate. A write during another operation gets the gate's 409. The UI keeps the change locally and retries with backoff, and the page says "Saved" or "Will save when the current operation finishes".

## Connection status and error boundaries

- `/api/health` (GET, no side effects) is polled every 15 s, on `online`/`offline` events and when the tab becomes visible. Backoff doubles to 60 s while the server is down.
- The top bar shows a status with text, not only colour: "Connected", "Offline (browser)" or "Workshop server not reachable". It is the only live region for the connection (`aria-live="polite"`), and its text changes only when the state changes, so each change is announced once. When the server is unreachable, a banner (a named region, not an alert) explains that work in the editor is kept, offers "Retry now" (no full-screen overlay) and counts down to the next attempt. The countdown is `aria-live="off"`, so its per-second updates are never read out.
- **Error boundaries** around the lesson, the workbench, the output panel, course pages and the palette: a crash in one panel shows "This panel failed to render" with the message and a "Try again" button; the rest of the workshop keeps working.

## Warning banner

- `/api/warnings` reports when files under the course's `exercises/` directory differ from the committed course (`git status --porcelain -z -- exercises`, run with an argument array, a 5 s timeout and no prompts; no git means no warning). Learners should work in their playground; editing the course sources by mistake (for example in an external editor) is what this banner warns about.
- The banner lists up to five paths as text and says where the playground is. "Dismiss" hides it until the set of changed paths changes; "Don't warn me again" stores `exercises-changed` in the dismissed warnings preference. It is a named `role="region"`.
- Every step has its own playground, so there is no warning about a playground set to a different step.

## OG image and robots

- `/api/og.svg?title=&subtitle=` returns a 1200×630 SVG card with the course (or given) title. It is generated with string templates and XML escaping: no network, no font downloads and no emoji CDN, so it works offline. Text is cut to 120 characters and wrapped. The API's `Content-Security-Policy: default-src 'none'; sandbox` stays on the response, so the SVG cannot run script even when opened directly.
- `index.html` carries `og:title`, `og:image` and `twitter:card` meta tags; the UI updates the title from the course.
- `public/robots.txt` disallows indexing: the workshop is a local application.
- PNG output (most social crawlers want PNG) and a sitemap need a hosted, read-only workshop with public URLs. Both are planned with a deployed mode.

## Panes and layout

The lesson view has four panes: **Steps** (the course sidebar), **Lesson**, **Workbench** (the editor) and **Output** (the drawer under the editor). The page itself never scrolls; each pane scrolls on its own beneath the fixed header.

![The lesson view at 1366×768 with Steps, Lesson and Workbench side by side](screenshots/panes-default.png)

- **Splitters** sit between Steps and the content, between Lesson and Workbench, and between the editor and Output. Each is a focusable `role="separator"` with `aria-orientation`, `aria-controls`, `aria-valuenow`, `aria-valuemin` and `aria-valuemax` (percentages of the space it divides). Drag with a mouse, pen or finger (pointer events). Arrow keys move 16 px, Shift+arrow 64 px, Home and End go to the limits, Enter collapses or restores the pane, and a double-click resets the default size.
- **Minimum sizes:** Steps 180–400 px, Lesson 320 px, Workbench 420 px, editor 160 px. CSS `clamp()` holds them at any window size and interface zoom, so a stored size never squeezes a pane below its minimum.
- **Collapse and expand:** every pane header has a collapse control (the output drawer's sits beside its tabs). A collapsed pane leaves a rail; one click restores it. Lesson and Workbench are never both collapsed. A collapsed output drawer keeps its tabs: choosing a tab, running the tests or a "Show …" panel command opens it.
- **Maximise:** Lesson, Workbench or Output fills the lesson view with the pane's maximise button, `Ctrl/Cmd+Shift+M` (the pane with focus, or the workbench) or the palette. The same button, the shortcut or Escape restores the layout. Maximising applies to the lesson view only and lasts for the session.
- **Palette and shortcuts** (group "Layout", all remappable): collapse or expand each pane (`Ctrl/Cmd+B` for Steps, `Ctrl/Cmd+J` for Output), maximise each pane, maximise the focused pane, and "Reset layout to the defaults for this screen size".
- **Saved layouts:** the `layout` preference holds one entry per viewport class, `narrow` (under 900 px), `laptop` (900–1499 px) and `wide` (1500 px and up): `steps`, `lesson` and `editor` fractions and the `collapsed` panes. Fractions survive window resizes. It is stored with the other preferences (`.workshop/preferences.json` and the local mirror) through `PUT /api/preferences`, so it goes through the same Host, Origin, `Sec-Fetch-Site`, session-token and mutation-gate checks. `validateLayout` accepts only the three classes, the four pane names and fractions within fixed ranges; anything else is refused with a 400, and a bad stored entry falls back to the defaults for its class. "Reset layout" removes the entry for the current class.
- **Laptop screens:** a 1366 px laptop at 125% browser zoom gives about 1093 px. That is the `laptop` class: Steps, Lesson and Workbench stay side by side with the output drawer under the editor, and Steps or Output collapse when more room is needed.
- **Narrow screens** (under 900 px): Lesson and Workbench stack, each still scrolling on its own, with a horizontal splitter between them. Steps is collapsed to a rail and opens over the content; choosing a step closes it. Only screens shorter than 480 px fall back to a single scrolling page.

## Scroll restoration

- Changing view (step or course page) starts at the top. The window scroll position is saved per view (step id plus course page) in `sessionStorage` when the learner leaves a view, and restored after the view has rendered. Returning to a lesson puts the learner where they were. Heading links and deep links win over the stored position. The "Restore scroll positions" preference turns it off. Positions are numbers, capped at 200 entries.

## Accessibility

- Every new control is a native button, input, select or link, or follows the ARIA pattern named above. Everything is keyboard-operable, including recording a shortcut (Escape cancels).
- **Visible focus:** a 3 px focus ring in the `--focus` token on every focusable element (`:focus-visible`), checked at 3:1 against the background in every theme.
- **Dialogs:** `useFocusTrap` keeps Tab and Shift+Tab inside the open dialog, focuses the first field, and restores focus to the opener when it closes. The `ConfirmDialog` for course actions uses the same trap.
- **Floating layers are opaque:** everything that floats over scrolling content (the pinned workbench bar, sticky headers, the lesson's table of contents, the narrow steps overlay, menus, tooltips, dialogs, notices) has an opaque background token in every theme and every button state, so content never shows through it. A lesson code block's Copy and Wrap buttons sit in their own toolbar row above the code (in the title row when the block has a title), so they never cover a line of code at any width.
- **Motion:** `prefers-reduced-motion: reduce` or the "reduce" preference stops animations and transitions and turns smooth scrolling off.
- **Automated checks:** `@axe-core/playwright` with WCAG 2.0/2.1 A and AA rules on the course home, a lesson, the palette, the shortcuts dialog and the preferences page, in light, dark and high-contrast themes, and with reduced motion. A violation fails the test. A keyboard-only journey (open palette, search, run a command, change the theme, remap a shortcut, close dialogs) runs without a mouse.

## Tests

- `packages/web/ux.test.mjs` (also on macOS and Windows in CI): preference schema including hostile input (CSS/HTML injection strings, `__proto__`/`constructor` keys, wrong types, oversize), per-key salvage of stored values, binding grammar, matcher, conflicts and reserved keys, fuzzy ranking, WCAG contrast of every theme token pair, OG escaping, and the palette's no-`fetch` rule.
- `packages/web/preferences.integration.test.mjs`: the real server; validated partial writes, 400 without side effects for 13 hostile bodies, tampered files salvaged, 403 for foreign Origin/Host/`Sec-Fetch-Site` and for the UI origin without (or with a wrong) session token, 409 under the mutation gate, health, git-based warnings and the escaped OG SVG.
- `tests/browser/panes.spec.mjs`: at 1366×768, 1366×768 at 125% zoom and 1440×900, splitters with mouse, touch and keyboard (limits, Enter, double-click reset), collapse and restore of every pane by header, rail, palette and shortcut, maximise and restore by button, Escape, shortcut and palette, layouts saved per viewport class across reloads, Reset layout, no page scroll, and axe in every theme with resized, collapsed and maximised panes; the stacked layout at 640 px.
- `tests/browser/ux.spec.mjs` (14 tests): keyboard-only palette journey with ARIA and focus trap/restore; crafted titles and file names (`<img onerror>`, `<script>`, `<svg onload>`) shown as text with no script run; palette and `s p` cannot skip `window.confirm`, and a destructive course action from the palette still needs the typed word (the palette cannot be opened over the confirmation); shortcuts dialog, sequences, typing guard, Diff `?`, remapping with conflict/reserved errors and persistence; themes with Shiki and Mermaid following, system/contrast media, fonts, zoom and motion; hostile `localStorage` and API preferences; server-down banner and retry; warning banner; scroll restoration; offline OG and robots; axe in three themes and with reduced motion.
- `tests/browser/overlays.spec.mjs` (with `overlay-audit.mjs`): on the course home, a lesson with code blocks, a long lesson, the workbench with its code scrolled, Compare, the output, the lesson search with its results list (which must itself be opaque), the narrow steps overlay and the palette, in every theme at 1366, 1360 and 390 wide, every scroll container is scrolled to the top and then part way. Every sticky, fixed or absolute element painted over content must have an opaque background (its own, or an ancestor's that paints above that content), must be the element its own text hit-tests to, and inside a lesson must not cover the lesson's text. `packages/web/overlay-styles.test.mjs` rejects any sticky, fixed or absolute rule whose background is translucent in any theme. `tests/browser/codeblock-toolbar.spec.mjs` checks that the code toolbar never overlaps a code line, wrapped or not, and that every button state is opaque.
- The axe checks wait for the workbench's entrance animation to finish, because faded text during the animation would count as low contrast. The Mermaid source fallback does not scroll, so it is not a non-focusable scroll region.

## Known limits

- **Test runs pick their own ports.** `launcher.test.mjs` and the three Playwright configs choose free ports for the web UI, the API, the sandbox and the fixture service (`tests/free-ports.mjs`), so two runs on one machine do not collide. The web UI's port is set by `WORKSHOP_UI_PORT` (port 5173 if you set nothing), read by `vite.config.mjs` and `origins.mjs`. The web server checks it once, when it starts, and its origin check reuses that value instead of re-reading the environment on each request. The tool and preview checks (`packages/web/tools.mjs` and `previews.mjs`) still read it on every call. Wherever it is read, it must be a whole number from 1 to 65535 written in plain digits (a leading zero such as `05173` is refused), it must differ from the sandbox's port and the API's port (whatever `WORKSHOP_SANDBOX_PORT` and `WORKSHOP_API_PORT` say), because the sandbox is the isolated area where learner code runs and stays isolated only while its origin differs from the UI's, and anything else (an empty value, letters, `0`, a host name) stops `workshop start` and both servers with the message `WORKSHOP_UI_PORT must be a whole number from 1 to 65535; got '<value>'.` The reason is that the web UI's address (127.0.0.1 plus this port) is the only origin allowed to call the workshop's API. You can pin any of `WORKSHOP_UI_PORT`, `WORKSHOP_API_PORT`, `WORKSHOP_SANDBOX_PORT`, `ICODE_FIXTURE_PORT` yourself. Normal `npm start` still uses port 5173 (the web UI), port 4317 (the API) and port 4318 (the sandbox).
- Remap rules (reserved keys, conflicts) are enforced in the UI only. The API validates the schema and the binding grammar. Confirmations are unaffected either way.
- "Allow animations" cannot bring back the workbench entrance animation under the OS reduce setting: that animation is defined only for `prefers-reduced-motion: no-preference`.
- Palette entries for lessons and course actions are a snapshot taken when the palette opens. Commands re-check their state when they run.
- While a dialog is open, Ctrl/Cmd+S reaches the browser.

## Security summary

- CSP, frame rules, the sandbox origin and the session token are described in [content](content.md). The only extra script is `public/theme-boot.js`, an engine file on the UI origin.
- Course-supplied strings (titles, module titles, step titles, file names, warning paths) are rendered as React text. The OG SVG escapes `& < > " '` and strips control characters.
- Preferences are validated on both sides and stored locally only. The preference API goes through the existing Host, Origin, `Sec-Fetch-Site`, session-token and mutation-gate checks.
- The palette and shortcuts cannot skip a confirmation: they call the same handlers as the buttons, and server-side typed confirmations remain server-side.

## Highlights

1. One fuzzy search across commands, lessons and files, with `>`/`#`/`@` prefixes and highlighted matches.
2. Remappable shortcuts with conflict and reserved-key checks.
3. A high-contrast theme (AAA text contrast).
4. UI text size, editor font family and editor font size preferences.
5. A motion preference that overrides the OS setting.
6. Offline/server-down indicator with "Retry now" and backoff, without a blocking overlay.
7. Per-panel error boundaries with "Try again".
8. An OG image generated offline.
9. Disabled palette commands explain why they are unavailable.
