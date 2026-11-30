// "Report an issue": the step header button, the palette command and the shortcuts dialog open a short note,
// whose link is GitHub's new-issue form with the step filled in and nothing private in it.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const courseRoot = () => readFile(process.env.ICODE_BROWSER_ROOT_FILE || join(tmpdir(), "icode-browser-root.txt"), "utf8");
const BASE = "https://github.com/IcodeNet/Icode-workshop/issues/new";
async function openStep(page, label) {
  await page.getByRole("button", { name: label }).first().click();
  await expect(page.getByRole("region", { name: "Output messages" }).first()).toContainText("workspace is ready");
}
const dialog = (page) => page.getByRole("dialog", { name: "Report an issue" });

test("the step header opens a note, then GitHub's form with the step filled in and nothing private", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  const button = page.getByRole("button", { name: "Report a problem with this step" });
  await button.hover();
  await expect(page.getByRole("tooltip").filter({ hasText: "Report a problem with this step" })).toBeVisible();
  await button.click();
  await expect(dialog(page)).toContainText("Opens GitHub in a new tab. Nothing is sent until you submit there.");
  const link = dialog(page).getByRole("link", { name: "Open GitHub" });
  await expect(link).toBeFocused();
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener/);
  // The commits arrive with /api/version; the link is final once they are in.
  await expect.poll(async () => new URL(await link.getAttribute("href")).searchParams.get("body")).toMatch(/Engine commit: [0-9a-f]{7,40}/);
  const href = await link.getAttribute("href");
  const url = new URL(href);
  expect(url.origin + url.pathname).toBe(BASE);
  expect(href.length).toBeLessThanOrEqual(7000);
  expect(url.searchParams.get("title")).toMatch(/^Step 1\.1: Approved/);
  const body = url.searchParams.get("body");
  for (const part of ["### What happened", "### What you expected", "### Steps to reproduce", "- Step: 1.1", "- Browser and OS: "]) expect(body).toContain(part);
  // Nothing private: no session token, no course or home path, no file contents.
  const { token } = await page.evaluate(async () => (await fetch("/api/session")).json());
  const root = (await courseRoot()).trim();
  const code = await page.evaluate(async () => (await (await fetch("/api/file?id=01&name=index.mjs")).json()).code ?? "");
  for (const secret of [token, root, "/home/", "/Users/", "/tmp/", code.trim().split("\n")[0]].filter(Boolean)) expect(href, secret).not.toContain(encodeURIComponent(secret));
  await expect(page.locator(".report-issue")).toHaveCount(1);
  const results = await new AxeBuilder({ page }).include(".report-issue").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  // Escape closes it and focus goes back to the button.
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(button).toBeFocused();
  expect(errors).toEqual([]);
});

test("the command palette and the shortcuts dialog open the same note", async ({ page }) => {
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  await page.getByRole("button", { name: "Commands" }).click();
  await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill(">report an issue");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Shortcuts" }).click();
  await page.getByRole("dialog", { name: "Keyboard shortcuts" }).getByRole("button", { name: "Report an issue" }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole("link", { name: "Open GitHub" })).toHaveAttribute("href", new RegExp("^" + BASE.replaceAll(".", "\\.") + "\\?title="));
});

test("without a repository, there is no Report an issue control anywhere", async ({ page }) => {
  await page.route("**/api/content/config", async (route) => {
    const response = await route.fetch();
    const { repository, ...rest } = await response.json();
    await route.fulfill({ response, json: rest });
  });
  await page.goto("/");
  await openStep(page, /1\.1 Approved/);
  await expect(page.getByRole("button", { name: "Report a problem with this step" })).toHaveCount(0);
  await page.getByRole("button", { name: "Commands" }).click();
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill(">report");
  await expect(palette.getByRole("option", { name: /Report an issue/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Shortcuts" }).click();
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" }).getByRole("button", { name: "Report an issue" })).toHaveCount(0);
});
