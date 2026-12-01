// Paid steps in the step list. A step is paid when its lab.json declares
// `cost` (validated by validateCost in runtime.mjs); the sidebar row then
// carries the cost notice's warning icon with this label. The engine serves
// any course, so the label names no provider; `cost` has no label field.

/** The accessible name and tooltip of the paid-step mark. */
export const PAID_LABEL = "Uses paid cloud resources";

/** Whether a step from the catalog is paid: its lab.json declares `cost`. */
export const isPaid = (step) => Boolean(step?.cost?.kind);
