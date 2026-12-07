// The toolchain check of each track in a real browser (docs/course-tracks.md):
// every track card shows its check, a missing toolchain never blocks the
// choice, and Run tests names the tool, its minimum version and the install
// link the course declares. Fixture: serve.mjs with
// ICODE_TRACKS_FIXTURE=missing-toolchain (the Python track's toolchain is missing).
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { shot } from "../browser/screenshots.mjs";
import { API_ORIGIN } from "../ports.mjs";

test.describe.configure({ mode: "serial" });
const API = `${API_ORIGIN}/api`;
const INSTALL = "https://example.com/fixture-sdk/install";
function guard(page) {
  const problems = [];
  page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && problems.push("console: " + m.text()));
  return problems;
}
const api = (request, path) => request.fetch(API + path).then(async (r) => ({ status: r.status(), body: await r.json() }));
async function axe(page, selector) {
  const results = await new AxeBuilder({ page }).include(selector).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

test("each track card shows its toolchain check; a missing toolchain names the tool and its install link", async ({ page, request }) => {
  const problems = guard(page);
  const { body } = await api(request, "/tracks/checks");
  expect(body.checks.node).toMatchObject({ ready: true, tool: "Node.js", minVersion: "22" });
  expect(body.checks.python).toMatchObject({ ready: false, tool: "Fixture SDK", minVersion: "9", installUrl: INSTALL });
  expect((await api(request, "/tracks")).body.selected).toBeNull();

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Choose your track" })).toBeFocused();
  const node = page.locator('.track-option:has([data-track="node"])');
  const python = page.locator('.track-option:has([data-track="python"])');
  await expect(node.locator(".track-check")).toContainText("Ready");
  await expect(node.locator(".track-check")).toContainText("Uses Node.js 22 or later");
  await expect(node.getByRole("link")).toHaveCount(0);
  await expect(python.locator(".track-check")).toContainText("Needs Fixture SDK 9 or later");
  const link = python.getByRole("link", { name: "Install Fixture SDK" });
  await expect(link).toHaveAttribute("href", INSTALL);
  await expect(link).toHaveAttribute("target", "_blank");
  // The check is part of the card's description for assistive technology.
  await expect(page.getByRole("button", { name: /^Python/ })).toHaveAccessibleDescription(/Needs Fixture SDK 9 or later/);
  // Every card shows its language line, and the step counts and checks line up.
  await expect(node.locator(".track-card small").first()).toHaveText("JavaScript");
  const box = async (locator) => (await locator.boundingBox()) ?? { y: NaN, height: NaN };
  const [a, b] = [await box(node), await box(python)];
  expect(a.y).toBe(b.y);
  expect(a.height).toBe(b.height);
  expect((await box(node.locator(".track-steps"))).y).toBe((await box(python.locator(".track-steps"))).y);
  expect((await box(node.locator(".track-check"))).y).toBe((await box(python.locator(".track-check"))).y);
  await axe(page, ".track-chooser");
  await page.screenshot({ path: shot("track-chooser-toolchain-1366.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(python.locator(".track-check")).toBeVisible();
  await page.screenshot({ path: shot("track-chooser-toolchain-390.png"), fullPage: true });
  await page.setViewportSize({ width: 1366, height: 768 });
  // Nothing was selected by the check.
  expect((await api(request, "/tracks")).body.selected).toBeNull();

  // The missing toolchain does not block the choice.
  await page.locator('.track-card[data-track="python"]').click();
  await expect(page).toHaveURL(/\?track=python$/);
  await expect(page.locator('[data-ui="track"]')).toContainText("Python");
  expect((await api(request, "/tracks")).body.selected).toBe("python");
  expect(problems).toEqual([]);
});

test("Run tests without the toolchain names the tool, the minimum version and the install link", async ({ page, request }) => {
  const problems = guard(page);
  await page.goto("/?track=python&step=02");
  await expect(page.locator(".heading h1")).toHaveText("Newest first");
  await page.getByRole("button", { name: "Run tests", exact: true }).click();
  const output = page.getByRole("region", { name: "Output messages" }).first();
  await expect(output).toContainText("Fixture SDK unavailable. This track needs Fixture SDK 9 or later. Install it from " + INSTALL + ", then run the tests again.");
  await expect(output).not.toContainText("Install/configure its toolchain");
  const summary = page.locator(".execution-summary");
  await expect(summary).toContainText("unavailable");
  await expect(summary.getByRole("link", { name: INSTALL })).toHaveAttribute("href", INSTALL);
  await expect(page.locator(".step-heading .step-tests")).toContainText("last run did not finish");
  // The run measured nothing: the banner and the console say it did not finish, never that it failed.
  const verdict = page.locator(".test-verdict");
  await expect(verdict).toHaveText(/^Tests did not finish: Fixture SDK not found/);
  await expect(verdict).toHaveClass(/test-verdict-unfinished/);
  await expect(verdict).not.toContainText(/fail/i);
  await expect(output).toContainText("DID NOT FINISH · Fixture SDK not found · playground");
  await expect(output).not.toContainText("FAIL · playground");
  await page.screenshot({ path: shot("track-toolchain-run-unavailable.png") });
  // The saved track choice is unchanged.
  expect((await api(request, "/tracks")).body.selected).toBe("python");
  expect(problems).toEqual([]);
});
