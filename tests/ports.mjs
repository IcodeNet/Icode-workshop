// The addresses the browser tests use. The Playwright configs pick free ports for each run (see free-ports.mjs) and
// put them in these environment variables, which the web servers and the test workers inherit. With nothing set,
// the workshop's usual ports apply, so a hand-started `npm start` still matches.
export const API_PORT = process.env.WORKSHOP_API_PORT ?? "4317";
export const UI_PORT = process.env.WORKSHOP_UI_PORT ?? "5173";
export const SANDBOX_PORT = process.env.WORKSHOP_SANDBOX_PORT ?? "4318";
// The small fixture service the fixture course's tools and media point at.
export const FIXTURE_PORT = process.env.ICODE_FIXTURE_PORT ?? "4404";
export const API_ORIGIN = `http://127.0.0.1:${API_PORT}`;
export const UI_ORIGIN = `http://127.0.0.1:${UI_PORT}`;
export const SANDBOX_ORIGIN = `http://127.0.0.1:${SANDBOX_PORT}`;
export const FIXTURE_ORIGIN = `http://127.0.0.1:${FIXTURE_PORT}`;
