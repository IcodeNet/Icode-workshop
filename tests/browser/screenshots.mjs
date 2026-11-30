// Where browser tests save their screenshots. A normal run writes them to
// test-results/screenshots/ (temporary, uploaded by CI as evidence), so running
// the suite never changes docs/screenshots/. `pnpm screenshots:update` sets
// ICODE_UPDATE_SCREENSHOTS=1 to refresh the documented images on purpose.
import { join } from "node:path";

export const UPDATE_SCREENSHOTS = process.env.ICODE_UPDATE_SCREENSHOTS === "1";
/** The path for screenshot `name` (for example "workshop-diff.png"). */
export const shot = (name) => (UPDATE_SCREENSHOTS ? join("docs", "screenshots", name) : join("test-results", "screenshots", name));
