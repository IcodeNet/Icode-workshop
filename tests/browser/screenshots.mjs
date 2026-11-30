// Where browser tests save their screenshots. A normal run writes them to
// screenshot-results/ (git-ignored, uploaded by CI as evidence; Playwright never
// cleans it, so a later Playwright run keeps them), so running the suite never
// changes docs/screenshots/. `pnpm screenshots:update` sets
// ICODE_UPDATE_SCREENSHOTS=1 to refresh the documented images on purpose.
import { join } from "node:path";

export const UPDATE_SCREENSHOTS = process.env.ICODE_UPDATE_SCREENSHOTS === "1";
/** The path for screenshot `name` (for example "workshop-diff.png"). */
export const shot = (name) => (UPDATE_SCREENSHOTS ? join("docs", "screenshots", name) : join("screenshot-results", name));
