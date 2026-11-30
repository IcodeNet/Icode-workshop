// Step numbers that learners see: the module's label, a dot, and the step's
// position in that module (0.1, 1.2, A1.3 …). Folder ids stay internal: URLs,
// storage and the API use them. A course with one module, or none, numbers
// its steps 1, 2, 3 …

/** A module label: digits with an optional short letter prefix ("0", "12", "A1"). */
export const MODULE_LABEL = /^[A-Za-z]{0,3}[0-9]{1,4}$/;

const moduleSteps = (module) => (module.exercises ? module.exercises.flatMap((e) => e.steps || []) : module.steps || []);
/** "007" → "7", "a1" → "A1". */
const normalise = (label) => (/^[0-9]+$/.test(label) ? String(Number(label)) : label.toUpperCase());

/** The label a module declares in `number`, when valid. */
function declaredLabel(module) {
  const value = module?.number;
  if (Number.isInteger(value) && value >= 0) return String(value);
  if (typeof value === "string" && MODULE_LABEL.test(value.trim())) return normalise(value.trim());
  return undefined;
}

/**
 * The label a module title starts with: "Module 0 · …" gives 0, "Advanced
 * A1 · …" gives A1, "01 · …" gives 1. At most one word may come before it.
 */
export function titleLabel(title) {
  const match = /^\s*(?:[A-Za-z]+\s+)?([A-Za-z]{0,3}[0-9]{1,4})(?![A-Za-z0-9])/.exec(String(title ?? ""));
  return match ? normalise(match[1]) : undefined;
}

/**
 * Module labels: each module's `number`, else the label its title starts
 * with. When no module has either, modules are counted from 1. A module
 * without one in a numbered course, or with a label already taken, gets the
 * next free number after the highest so far.
 */
export function moduleLabels(modules) {
  const found = modules.map((m) => declaredLabel(m) ?? titleLabel(m.title));
  if (found.every((label) => label === undefined)) return modules.map((_, i) => String(i + 1));
  const used = new Set();
  let highest = 0;
  return found.map((label) => {
    if (label === undefined || used.has(label)) {
      do highest += 1;
      while (used.has(String(highest)));
      label = String(highest);
    } else if (/^[0-9]+$/.test(label)) highest = Math.max(highest, Number(label));
    used.add(label);
    return label;
  });
}

/**
 * The outline with every step of the course: in a course with tracks, modules
 * carry `allSteps` beside the track's `steps`. Numbering the full outline gives
 * each step the same number in every track, steps that are not in it included.
 */
export function fullOutline(course) {
  if (!course?.modules) return course;
  const all = (group) => (group.allSteps ? { ...group, steps: group.allSteps } : group);
  return { ...course, modules: course.modules.map((module) => ({ ...all(module), ...(module.exercises ? { exercises: module.exercises.map(all) } : {}) })) };
}

/** Map of folder id → the number shown to learners. */
export function stepNumbers(course, ids = []) {
  const modules = (course?.modules || []).filter((m) => moduleSteps(m).length);
  const labels = new Map();
  if (modules.length > 1) {
    const names = moduleLabels(modules);
    modules.forEach((module, m) => moduleSteps(module).forEach((id, i) => labels.has(id) || labels.set(id, names[m] + "." + (i + 1))));
  }
  // One module, no modules, or steps outside every module: 1, 2, 3 … in course order.
  let next = 1;
  const order = modules.length > 1 ? ids.filter((id) => !labels.has(id)) : [...modules.flatMap(moduleSteps), ...ids];
  for (const id of order) if (!labels.has(id)) labels.set(id, String(next++));
  return labels;
}

/** The learner-facing number of one step, falling back to its folder id. */
export const stepNumber = (labels, id) => labels?.get(id) ?? String(id ?? "");
