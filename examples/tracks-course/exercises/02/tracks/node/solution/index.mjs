export const newestFirst = (documents) => documents.toSorted((a, b) => b.updated.localeCompare(a.updated));
