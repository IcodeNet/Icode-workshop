// Which step-list modules are open. The learner's choices are kept in the
// course preferences (`modules`: { [moduleId]: open }); a module with no
// choice is open only when it holds the current step.

/** Whether a module is open: the learner's choice for it, otherwise whether it holds the current step. */
export const isModuleOpen = (choices, moduleId, currentId) => (choices && Object.hasOwn(choices, moduleId) ? choices[moduleId] === true : moduleId === currentId);

/** Choices that open (or close) every module. */
export const allModules = (modules, open) => Object.fromEntries((modules || []).map((m) => [m.id, open]));
