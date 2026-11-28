// The one-line task shown in the workbench's "What to do" strip.
//
// A step's lab.json can set `task`. Without it the line names the functions
// the starter leaves unimplemented (`throw new Error("Not implemented: fn")`)
// and the entry file; with neither, it asks for passing tests in the entry.

const NOT_IMPLEMENTED = /Not implemented:\s*([A-Za-z_$][\w$]*)/g;

/** Function names the starter marks as not implemented, in order, once each. */
export function unimplemented(code) {
  const names = [];
  for (const match of String(code ?? "").matchAll(NOT_IMPLEMENTED)) if (!names.includes(match[1])) names.push(match[1]);
  return names;
}

/** "a", "a and b", "a, b and c". */
export function listNames(names) {
  if (names.length < 2) return names.join("");
  return names.slice(0, -1).join(", ") + " and " + names.at(-1);
}

/** The task line for a step: { text, names, entry }. */
export function taskLine({ task, entry, problem } = {}) {
  if (typeof task === "string" && task.trim()) return { text: task.trim(), names: [], entry };
  const names = unimplemented(problem);
  if (names.length)
    return { text: "Implement " + listNames(names) + " in " + entry + ", then run the tests.", names, entry };
  return { text: "Make the tests pass in " + entry + ".", names, entry };
}
