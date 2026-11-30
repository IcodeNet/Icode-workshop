// "Report an issue": a short note, then GitHub's new-issue form in a new tab
// with the step, track, commits and browser filled in (src/ux/report-issue.js).
// Nothing leaves the workshop here: the learner reads and submits the form on GitHub.
import React, { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "./palette.jsx";
import { browserLine, issueUrl } from "./ux/report-issue.js";

/** The engine and course commits, asked for once per page. */
let versions;
const loadVersions = () =>
  (versions ??= fetch("/api/version", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({})));

export function ReportIssueDialog({ base, info, onClose }) {
  const dialog = useRef(null);
  const open = useRef(null);
  const [commits, setCommits] = useState({});
  useFocusTrap(dialog, true, open);
  useEffect(() => {
    let live = true;
    loadVersions().then((v) => live && setCommits(v ?? {}));
    return () => {
      live = false;
    };
  }, []);
  const href = issueUrl(base, { ...info, engine: commits.engine, course: commits.course, browser: browserLine() });
  return (
    <div className="dialog-backdrop">
      <div
        ref={dialog}
        className="dialog report-issue"
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-issue-title"
        aria-describedby="report-issue-note"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
      >
        <h2 id="report-issue-title">Report an issue</h2>
        <p id="report-issue-note" className="dialog-message">
          Opens GitHub in a new tab. Nothing is sent until you submit there.
        </p>
        <p className="muted">
          The form names {info.stepNumber ? "step " + info.stepNumber : "the course"}
          {info.track ? ", your track" : ""}, the workshop and course versions and your browser. It holds no code, file contents or paths.
        </p>
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          {href && (
            <a ref={open} className="button primary" href={href} target="_blank" rel="noopener noreferrer" data-ui="report-issue-open" onClick={onClose}>
              Open GitHub
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
