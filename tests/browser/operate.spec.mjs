import { test, expect } from "@playwright/test";
import { editorText, expectEditor, fillEditor, moreAction, moreControl } from "./editor.mjs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { connect } from "node:net";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shot } from "./screenshots.mjs";
import { API_ORIGIN } from "../ports.mjs";

const API = `${API_ORIGIN}/api`;
// The fixture gives lesson 03's preview a free port; read it, never assume 4403.
async function previewPort(request) {
  return (await (await request.get(API + "/exercise?id=03")).json()).preview.port;
}
// Resolves once nothing accepts connections on the port.
async function portReleased(port, ms = 15000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const open = await new Promise((resolve) => {
      const socket = connect(port, "127.0.0.1");
      socket.once("connect", () => (socket.destroy(), resolve(true)));
      socket.once("error", () => resolve(false));
    });
    if (!open) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("Port " + port + " still in use");
}

// Stops every preview the server runs and waits for the lesson 03 port, so a test that fails part-way never hands a
// running preview (and its busy port) to the next test.
async function stopAllPreviews(request) {
  const { processes } = await (await request.get(API + "/processes")).json();
  for (const { id } of processes.filter((p) => p.kind === "preview")) {
    const stopped = await request.post(API + "/processes/stop", { data: { id } });
    expect(stopped.status(), "stopping preview " + id).toBe(200);
  }
  await portReleased(await previewPort(request));
}

// Start app returns when the preview answers: the server polls the app's port for up to 100 attempts of at most
// 400 ms each, so under load it can take far longer than an assertion's default 5 s. Wait for the state the server
// reports (the button turns into Stop app), within that same bound, and only then for the frame.
const PREVIEW_READY_MS = 45000;
// The default 30 s test timeout would end a test before that bound, so a test that waits on a preview gets room for
// each wait plus this much for the rest of the test.
const PREVIEW_TEST_SLACK_MS = 30000;
async function startPreview(page) {
  await page.getByRole("button", { name: "Start app", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop app", exact: true })).toBeVisible({ timeout: PREVIEW_READY_MS });
  await expect(page.getByTitle("Live preview")).toBeVisible();
}
// Stop app returns when the preview has stopped; wait for that state and for the port, so the next test starts clean.
async function stopPreview(page, port) {
  await page.getByRole("button", { name: "Stop app", exact: true }).click();
  await expect(page.getByRole("button", { name: "Start app", exact: true })).toBeVisible({ timeout: PREVIEW_READY_MS });
  await portReleased(port);
}

// A test that starts a preview and fails before it stops it would leave the port busy for the next one.
test.afterEach(async ({ request }) => {
  await stopAllPreviews(request);
});

test("course action requires typed confirmation, renders ANSI and drives the cost banner", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByRole("button", { name: /1\.1 Approved/ }).click();
  // Opening a lesson can run the course's set-playground hook; wait for it.
  await expect(page.locator(".heading h1")).toHaveText("Approved documents only");
  await expect(page.getByRole("log", { name: "Workshop activity" })).toHaveText(/^Ready/);
  const banner = page.getByRole("region", { name: "Course status" });
  await expect(banner).toHaveCount(0);
  await page.getByRole("tab", { name: "Actions", exact: true }).click();
  await expect(page.getByText("Creates billable demo resources")).toBeVisible();

  // Cancel sends an empty line; the script refuses on its own.
  await page.getByRole("button", { name: "Deploy demo", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("This creates billable resources.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  const output = page.getByRole("region", { name: "Action output" });
  await expect(output).toContainText("Deployment cancelled");
  await expect(page.getByLabel("Action run")).toContainText("failed");

  await page.getByRole("button", { name: "Deploy demo", exact: true }).click();
  const confirm = dialog.getByRole("button", { name: "Continue" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Confirmation text").fill("deploy-dem");
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Confirmation text").fill("deploy-demo");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(output).toContainText("deployed");
  await expect(output).toContainText("ICODE_ACTION=1");
  await expect(output).not.toContainText("icode-confirm");
  await expect(output.locator(".ansi-fg-green").first()).toHaveText(
    "Planning deployment",
  );
  await expect(page.getByLabel("Action run")).toContainText("passed");
  await expect(banner).toContainText(
    "Demo resources are running and incur cost.",
  );
  await page.screenshot({
    path: shot("workshop-actions.png"),
    fullPage: true,
  });

  // The banner persists across lessons and clears after teardown.
  await page.getByRole("button", { name: /1\.2 Python/ }).click();
  // Opening a lesson holds the mutation gate (creating the playground); an
  // action started before it finishes is refused with "Another workshop
  // operation is still running". Wait for the lesson, not a fixed time.
  await expect(page.locator(".heading h1")).toHaveText("Python approved documents");
  await expect(page.getByRole("log", { name: "Workshop activity" })).toHaveText(/^Ready/);
  await expect(banner).toBeVisible();
  await page.getByRole("tab", { name: "Actions", exact: true }).click();
  await page
    .getByRole("button", { name: "Tear down demo", exact: true })
    .click();
  await expect(output).toContainText("torn down");
  await expect(banner).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a running action survives a page reload, re-attaches, and is only stopped by an explicit, warned cancel", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: /1\.1 Approved/ }).click();
  await expect(page.locator(".heading h1")).toHaveText("Approved documents only");
  await expect(page.getByRole("log", { name: "Workshop activity" })).toHaveText(/^Ready/);
  await page.getByRole("tab", { name: "Actions", exact: true }).click();
  await page.getByRole("button", { name: "Long job", exact: true }).click();
  const output = page.getByRole("region", { name: "Action output" });
  await expect(output).toContainText("step 2");
  const banner = page.getByRole("region", { name: "Course status" });
  await expect(banner).toContainText("Long job");
  await page.reload();
  await page.getByRole("button", { name: /1\.1 Approved/ }).click();
  await page.getByRole("tab", { name: "Actions ●", exact: true }).click();
  // Re-attached: earlier output plus new output, still running.
  await expect(output).toContainText("step 1");
  await expect(output).toContainText("step 8");
  await expect(page.getByLabel("Action run")).toContainText("running");
  await expect(
    page.getByText("keeps running if you reload or close this tab"),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Cancel action", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("can leave cloud resources running");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByLabel("Action run")).toContainText("running");
  await page
    .getByRole("button", { name: "Cancel action", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Cancel action", exact: true })
    .click();
  await expect(page.getByLabel("Action run")).toContainText("cancelled", {
    timeout: 15000,
  });
  await expect(output).toContainText("cleaning up after cancel");
  await expect(banner).toHaveCount(0);
});

test("the cost banner fails closed when indicators cannot be checked", async ({
  page,
}) => {
  await page.route("**/api/indicators", (route) =>
    route.fulfill({ status: 500, json: { error: "manifest unreadable" } }),
  );
  await page.goto("/");
  const banner = page.getByRole("region", { name: "Course status" });
  await expect(banner).toContainText("Cost status unknown");
  await expect(banner).toContainText("manifest unreadable");
});

test("a paid step shows a calm cost notice in its header, with a link to the Actions tab", async ({ page }) => {
  // The step's lab.json `cost`, as the API returns it (validated and normalised by labConfig).
  const note = "Paid Azure step: the live tests use Azure resources that cost money. The offline tests are free.";
  await page.route("**/api/exercise?id=01", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, cost: { kind: "paid-optional", note, link: "Azure set-up and shutdown" } } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: /1\.1 Approved/ }).click();
  await expect(page.locator(".heading h1")).toHaveText("Approved documents only");
  const notice = page.locator(".step-heading .cost-notice");
  await expect(notice).toHaveText(note + " Azure set-up and shutdown");
  // Plain text in the header: no live region, and the warning style, not the danger banner.
  expect(await notice.evaluate((el) => [el.tagName, el.getAttribute("role"), el.getAttribute("aria-live"), !!el.closest("[aria-live], [role=alert], [role=status]")])).toEqual(["P", null, null, false]);
  expect(await notice.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.borderColor = "var(--warning)";
    el.append(probe);
    const warning = getComputedStyle(probe).borderColor;
    probe.remove();
    return getComputedStyle(el).borderTopColor === warning;
  })).toBe(true);
  await notice.getByRole("button", { name: "Azure set-up and shutdown" }).click();
  await expect(page.getByRole("tab", { name: "Actions", exact: true })).toHaveAttribute("aria-selected", "true");
  // A step without `cost` has no notice.
  await page.getByRole("button", { name: /1\.2 Python approved/ }).click();
  await expect(page.locator(".step-heading .cost-notice")).toHaveCount(0);
});

test("action endpoints reject unknown actions and unsolicited input", async ({
  request,
}) => {
  expect(
    (
      await request.post(API + "/actions/run", { data: { id: "node -e 1" } })
    ).status(),
  ).toBe(400);
  expect(
    (
      await request.post(API + "/actions/input", {
        data: { runId: "x", text: "y" },
      })
    ).status(),
  ).toBe(400);
  const hostile = await request.post(API + "/actions/run", {
    headers: { origin: "https://untrusted.example" },
    data: { id: "deploy" },
  });
  expect(hostile.status()).toBe(403);
});

test("processes view lists previews and sidecars, shows sidecar logs and stops processes", async ({
  page,
  request,
}) => {
  test.setTimeout(PREVIEW_READY_MS + PREVIEW_TEST_SLACK_MS); // one start
  const port = await previewPort(request);
  await page.goto("/");
  await page
    .getByRole("button", { name: /2\.1 Your first live preview/ })
    .click();
  await page.getByRole("tab", { name: "Preview", exact: true }).click();
  await startPreview(page);
  await page.getByRole("tab", { name: "Processes", exact: true }).click();
  const table = page.getByRole("table", { name: "Running processes" });
  await expect(table).toContainText("Sidecar: mock-api");
  await expect(table).toContainText("Preview 03 (playground)");
  await expect(table).toContainText(String(port));
  // The log keeps the last 500 lines and the fixture's mock API logs a heartbeat every second, so its start-up line
  // has left the log of a server that has run for more than about eight minutes (a full suite before this file).
  // A restart writes a fresh one, whatever ran before.
  // Restarting starts a new process, so the pid shown after it differs from the one before.
  const pidText = page.getByText(/running · pid \d+/);
  const pidBefore = (await pidText.textContent()).match(/pid (\d+)/)[1];
  await page.getByRole("button", { name: "Restart mock-api" }).click();
  await expect(page.getByText(new RegExp("running · pid (?!" + pidBefore + "\\b)\\d+"))).toBeVisible();
  await page.getByRole("button", { name: "Logs mock-api" }).click();
  const logs = page.getByRole("log", { name: "Sidecar logs" });
  await expect(logs).toContainText("[mock-api] restarting");
  await expect(logs.locator(".ansi-fg-cyan").last()).toHaveText(
    "mock api listening",
  );
  await page
    .getByRole("button", { name: "Stop Preview 03 (playground)" })
    .click();
  await expect(table).not.toContainText("Preview 03");
  await portReleased(port);
});

test("a foreign process on the preview port can be freed after confirmation", async ({
  page,
  request,
}) => {
  test.setTimeout(2 * PREVIEW_READY_MS + PREVIEW_TEST_SLACK_MS); // a start and a stop
  const port = await previewPort(request);
  // No workshop preview may hold the port, from this file or an earlier one.
  await stopAllPreviews(request);
  const squatter = spawn(
    process.execPath,
    [
      "-e",
      `require("node:net").createServer(s=>s.end("HTTP/1.1 200 OK\\r\\n\\r\\nsquatter")).listen(${port},"127.0.0.1",()=>console.log("up"))`,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const closed = once(squatter, "close");
  try {
    await once(squatter.stdout, "data");
    await page.goto("/");
    await page
      .getByRole("button", { name: /2\.1 Your first live preview/ })
      .click();
    await page.getByRole("tab", { name: "Preview", exact: true }).click();
    await page.getByRole("button", { name: "Start app", exact: true }).click();
    const conflict = page.getByRole("region", { name: "Port conflict" });
    await expect(conflict).toContainText(
      `Port ${port} is used by another process.`,
    );
    await conflict.getByRole("button", { name: `Free port ${port}…` }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(String(squatter.pid));
    await expect(dialog).toContainText("127.0.0.1");
    await dialog
      .getByRole("button", { name: "Stop process " + squatter.pid })
      .click();
    await closed;
    await expect(conflict).toHaveCount(0);
    await startPreview(page);
    await stopPreview(page, port);
  } finally {
    if (squatter.exitCode === null && squatter.signalCode === null)
      squatter.kill("SIGKILL");
  }
});

test("live reload updates a clean editor and flags conflicting unsaved edits", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: /1\.1 Approved/ }).click();
  await page.getByRole("tab", { name: "Your code", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Your code editor" });
  await expectEditor(page).not.toBe("");
  const original = await editorText(page);
  // Wait until the live-reload stream is connected, then an external writer
  // (another editor, an AI assistant) changes the file.
  await expect(page.locator('[data-live-reload="ready"]')).toHaveCount(1);
  await page.request.put("/api/file", {
    data: { id: "01", name: "index.mjs", code: "// changed on disk 1\n" },
  });
  await expectEditor(page).toBe("// changed on disk 1\n");
  await fillEditor(page, "// my unsaved edit\n");
  await page.request.put("/api/file", {
    data: { id: "01", name: "index.mjs", code: "// changed on disk 2\n" },
  });
  const notice = page.locator(".disk-change");
  await expect(notice).toContainText(
    "changed on disk while you have unsaved edits",
  );
  await expectEditor(page).toBe("// my unsaved edit\n");
  await notice.getByRole("button", { name: "Load disk version" }).click();
  await expectEditor(page).toBe("// changed on disk 2\n");
  await page.request.put("/api/file", {
    data: { id: "01", name: "index.mjs", code: original },
  });
  await expectEditor(page).toBe(original);
});

test("launch editor spawns the configured editor and keeps the VS Code fallback", async ({
  page,
}) => {
  const log = join(tmpdir(), "icode-browser-editor.json");
  await rm(log, { force: true });
  await page.goto("/");
  await page.getByRole("button", { name: /1\.1 Approved/ }).click();
  await expect(await moreControl(page, "Editor")).toHaveValue(
    "override",
  );
  await expect(await moreAction(page, "Open in VS Code")).toBeVisible();
  await (await moreAction(page, "Open in editor")).click();
  await expect(page.getByRole("region", { name: "Output messages" })).toContainText(
    "Opened index.mjs in Configured editor (node)",
  );
  await expect
    .poll(() => readFile(log, "utf8").catch(() => ""))
    .toMatch(/playgrounds/);
  const args = JSON.parse(await readFile(log, "utf8"));
  expect(args).toHaveLength(1);
  expect(args[0]).toMatch(
    /[\\/]\.workshop[\\/]playgrounds[\\/]01[\\/]index\.mjs$/,
  );
  const traversal = await page.request.post("/api/editor/launch", {
    data: { id: "01", name: "../../course.json" },
  });
  expect(traversal.status()).toBe(400);
});

test("setup check is quiet when installed and shows the exact install command otherwise", async ({
  page,
}) => {
  // The fixture course has its locked dependency installed.
  const report = await (await page.request.get("/api/doctor")).json();
  expect(
    report.checks.find((c) => c.name === "Course dependencies"),
  ).toMatchObject({ ok: true, status: "installed" });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Choose a step" }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Setup check" })).toHaveCount(
    0,
  );
  // A missing install (the unit tests cover detection) is rendered with its fix command.
  await page.route("**/api/doctor", (route) =>
    route.fulfill({
      json: {
        ok: false,
        checks: [
          {
            name: "Course dependencies",
            ok: false,
            status: "missing",
            message: "Missing: icode-fixture-dependency",
            fix: 'cd "/course" && npm ci',
          },
        ],
      },
    }),
  );
  await page.reload();
  const setup = page.getByRole("region", { name: "Setup check" });
  await expect(setup).toContainText("Missing: icode-fixture-dependency");
  await expect(setup.locator("code")).toHaveText('cd "/course" && npm ci');
});
