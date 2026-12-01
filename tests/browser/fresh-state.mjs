// A known starting point for a test, whatever ran before it. Interface
// preferences live in the shared fixture course (.workshop/preferences.json)
// and a PUT merges into what is stored, so a test that stores only a few keys
// inherits every other key an earlier spec left behind (density, interface
// size, soft wrap, motion, the guided tour, closed modules). These helpers
// store every key, and wait for the notices that load after the page.
import { expect } from "@playwright/test";

/** Every preference key at its default; the guided tour has run, every module in the step list is open. */
export const FRESH_UI = Object.freeze({
  theme: "dark",
  uiScale: 100,
  density: "comfortable",
  editorFont: "system-mono",
  editorFontSize: 12,
  softWrap: false,
  motion: "system",
  logoAnimation: true,
  restoreScroll: true,
  tourDone: true,
  dismissedWarnings: [],
  shortcuts: {},
  layout: {},
});

/**
 * Store every preference key (FRESH_UI with `ui` on top) and clear this
 * browser's per-tab state (scroll positions, the open narrow tab). The page
 * must be on the workshop; reload it afterwards to start from the stored state.
 */
export async function putFreshPreferences(page, ui = {}) {
  await page.evaluate(
    async (ui) => {
      sessionStorage.clear();
      localStorage.removeItem("icode:preferences");
      const { token } = await (await fetch("/api/session")).json();
      const { course } = await (await fetch("/api/exercises")).json();
      const modules = Object.fromEntries((course?.modules ?? []).map((m) => [m.id, true]));
      for (let i = 0; i < 20; i++) {
        const r = await fetch("/api/preferences", {
          method: "PUT",
          headers: { "content-type": "application/json", "x-icode-session": token },
          body: JSON.stringify({ ui: { modules, ...ui } }),
        });
        if (r.ok) return;
        await new Promise((res) => setTimeout(res, 250));
      }
      throw new Error("could not store preferences");
    },
    { ...FRESH_UI, ...ui },
  );
}

/** Open the workshop with every preference at its default (plus `ui`). */
export async function startFresh(page, ui = {}) {
  await page.goto("/");
  await putFreshPreferences(page, ui);
  await page.reload();
}

/**
 * Wait until the notices that load after the page (update check, setup checks,
 * indicators, notifications) have answered and the header has kept its height
 * for ten frames: a notice that arrives later moves the panes below it.
 */
export async function headerSettled(page) {
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          ["/api/update", "/api/doctor", "/api/indicators", "/api/notifications"].every((path) =>
            performance.getEntriesByType("resource").some((e) => new URL(e.name).pathname === path),
          ),
        ),
      { timeout: 15000 },
    )
    .toBe(true);
  await page.evaluate(async () => {
    const height = () => document.querySelector(".app-header")?.getBoundingClientRect().height;
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    let last = height();
    for (let still = 0; still < 10; ) {
      await frame();
      const now = height();
      still = now === last ? still + 1 : 0;
      last = now;
    }
  });
}
