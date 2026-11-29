// The track of this tab (docs/course-tracks.md). Every /api request the UI
// makes carries it in x-icode-track, so a tab keeps working in its own track
// whatever is selected elsewhere. Imported after session.js by main.jsx.
const TRACK_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
let track = null;
/** A syntactically valid track id from `?track=`, or null. */
export function trackFromUrl(search = window.location.search) {
  const value = new URLSearchParams(search).get("track");
  return value !== null && TRACK_ID.test(value) ? value : null;
}
export const hasTrackParameter = (search = window.location.search) => new URLSearchParams(search).has("track");
export const getTrack = () => track;
export function setTrack(id) {
  track = typeof id === "string" && TRACK_ID.test(id) ? id : null;
}
/** "/t/<track>" for sandbox URLs built in the UI; "" for a course without tracks. */
export const trackPath = () => (track ? "/t/" + track : "");
/** Add this tab's track to a query string ("", "?diff=…"); other parameters are kept. */
export function withTrack(search = "", id = track) {
  const params = new URLSearchParams(search);
  params.delete("track");
  const rest = params.toString();
  if (!id) return rest ? "?" + rest : "";
  return "?track=" + encodeURIComponent(id) + (rest ? "&" + rest : "");
}
/** A URL of this page in another track, optionally at a step. */
export function trackUrl(id, { step } = {}) {
  return window.location.pathname + withTrack(step ? "?step=" + encodeURIComponent(step) : "", id);
}
/** Query suffix for requests that cannot send headers (EventSource): "&track=<id>" or "". */
export const trackParameter = () => (track ? "&track=" + encodeURIComponent(track) : "");

const previousFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  if (!track) return previousFetch(input, init);
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const local = url.startsWith("/api/") || url.startsWith(location.origin + "/api/");
  // The track routes name their track themselves.
  if (!local || /\/api\/tracks?(\?|$)/.test(url)) return previousFetch(input, init);
  const headers = new Headers(init.headers || (typeof input === "object" && !(input instanceof URL) ? input.headers : undefined));
  if (!headers.has("x-icode-track")) headers.set("x-icode-track", track);
  return previousFetch(input, { ...init, headers });
};
