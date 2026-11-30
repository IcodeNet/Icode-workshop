// Where the saved result of a step's last Your code run lives, in this browser.
//
// A course without tracks keeps it in the `tests` field of the step's entry in
// `icode:step-state` ("passing" or "failing"). A course with tracks keeps one
// map per track, `icode:step-tests:<track>` ({ "01": "failing" }), because each
// track has its own code. The course's default track also reads the step's
// `tests` field when its own map has nothing for the step, so results saved
// before the per-track maps keep showing there; other tracks start as not run.
// The `tests` field is read, never rewritten or removed, in a course with tracks.

export const STEP_STATE_KEY = "icode:step-state";
/** The localStorage key of a track's saved results. */
export const trackTestsKey = (track) => "icode:step-tests:" + track;

const result = (value) => (value === "passing" || value === "failing" ? value : undefined);

/**
 * The saved Your code result of step `id`: "passing", "failing" or undefined.
 * `steps` is the parsed `icode:step-state`; `trackTests` the active track's map;
 * `track` and `defaultTrack` are track ids (null in a course without tracks).
 */
export function savedTests({ id, steps, trackTests, track = null, defaultTrack = null }) {
  if (!id) return undefined;
  if (!track) return result(steps?.[id]?.tests);
  return result(trackTests?.[id]) ?? (track === defaultTrack ? result(steps?.[id]?.tests) : undefined);
}

/**
 * Where a new Your code result for step `id` goes: `{ steps, trackTests }`,
 * the values to store (each the same object when it does not change). In a
 * course with tracks only the track's map changes; `steps` is returned as it
 * came, so its entries and their `tests` fields stay as they were.
 */
export function recordTests({ id, tests, steps, trackTests, track = null }) {
  if (track) return { steps, trackTests: trackTests?.[id] === tests ? trackTests : { ...trackTests, [id]: tests } };
  return { steps: steps?.[id]?.tests === tests ? steps : { ...steps, [id]: { ...steps?.[id], tests } }, trackTests };
}

/** Only a run that finished measured the code: a pass or a fail is saved, nothing else is. */
export const savesResult = (status) => status === "passed" || status === "failed";
