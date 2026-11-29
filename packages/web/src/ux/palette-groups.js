// Command palette sections: ranked rows grouped under headers.

export const GROUP_LABEL = { recent: "Recent", command: "Commands", lesson: "Lessons", review: "Review again", file: "Files" };

/**
 * Group ranked results under section headers. Groups appear in the order of
 * their best result, so the first row is still the best match. Unavailable
 * rows sort last inside their group. `recent` rows (only for an empty query)
 * come first and are not repeated in their own group.
 */
export const SECTION_CAP = 50;
export function groupResults(results, recent = [], { cap = Infinity } = {}) {
  const groups = new Map();
  const add = (id, row) => {
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  };
  const recentKeys = new Set(recent.map((row) => row.item.key));
  for (const row of recent) add("recent", row);
  for (const row of results) if (!recentKeys.has(row.item.key)) add(row.item.kind, row);
  // With an empty query each section shows its first `cap` rows; typing searches them all.
  return [...groups].map(([id, rows]) => {
    const sorted = [...rows.filter((r) => !r.item.disabled), ...rows.filter((r) => r.item.disabled)];
    const shown = id === "recent" ? sorted : sorted.slice(0, cap);
    return { id, label: GROUP_LABEL[id] || id, rows: shown, total: sorted.length };
  });
}
