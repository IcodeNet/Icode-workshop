// A course reachable two ways, for the tests that check every entry point applies the same safe-path rule.
import { rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { nativeCourse } from "./workspace-course.mjs";

// A course with two ways to reach it: through a symlinked parent folder (allowed) and as a symlinked course folder
// (refused). `real` is the course's true location.
export async function courseWithLinks() {
  const real = await nativeCourse();
  const base = join(real, "..");
  const parentLink = join(base, "parent-link-" + process.pid + "-" + Date.now());
  const courseLink = join(base, "course-link-" + process.pid + "-" + Date.now());
  await symlink(base, parentLink);
  await symlink(real, courseLink);
  const name = real.slice(base.length + 1);
  return {
    real,
    viaParent: join(parentLink, name),
    asLink: courseLink,
    clean: () => Promise.all([rm(real, { recursive: true, force: true }), rm(parentLink, { force: true }), rm(courseLink, { force: true })]),
  };
}
