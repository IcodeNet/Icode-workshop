export function* approvedStream(documents) {
  for (const document of documents) if (document.status === "approved") yield document;
}
