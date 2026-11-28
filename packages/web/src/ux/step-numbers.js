// Step numbers that learners see: the module's number, a dot, and the step's
// position in that module (0.1, 0.2, 1.1 …). Folder ids stay internal: URLs,
// storage and the API use them. A course with one module, or none, numbers
// its steps 1, 2, 3 …

const moduleSteps = (module) => (module.exercises ? module.exercises.flatMap((e) => e.steps || []) : module.steps || []);
const leadingNumber = (title) => /^\s*(?:module\s+)?(\d+)(?!\d)/i.exec(String(title ?? ""))?.[1];

/**
 * Module numbers: the number a module's title starts with ("Module 0 · …",
 * "01 · …") when every module has a distinct one, otherwise its position
 * counted from 1.
 */
export function moduleNumbers(modules) {
  const parsed = modules.map((m) => leadingNumber(m.title));
  const numbers = parsed.map((n) => (n === undefined ? NaN : Number(n)));
  const usable = numbers.every((n) => Number.isInteger(n)) && new Set(numbers).size === numbers.length;
  return usable ? numbers : modules.map((_, i) => i + 1);
}

/** Map of folder id → the number shown to learners. */
export function stepNumbers(course, ids = []) {
  const modules = (course?.modules || []).filter((m) => moduleSteps(m).length);
  const labels = new Map();
  if (modules.length > 1) {
    const numbers = moduleNumbers(modules);
    modules.forEach((module, m) => moduleSteps(module).forEach((id, i) => labels.has(id) || labels.set(id, numbers[m] + "." + (i + 1))));
  }
  // One module, no modules, or steps outside every module: 1, 2, 3 … in course order.
  let next = 1;
  const order = modules.length > 1 ? ids.filter((id) => !labels.has(id)) : [...modules.flatMap(moduleSteps), ...ids];
  for (const id of order) if (!labels.has(id)) labels.set(id, String(next++));
  return labels;
}

/** The learner-facing number of one step, falling back to its folder id. */
export const stepNumber = (labels, id) => labels?.get(id) ?? String(id ?? "");
