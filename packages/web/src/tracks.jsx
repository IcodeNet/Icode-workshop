// Course tracks in the UI (docs/course-tracks.md): the gate that decides the
// tab's track before the workbench loads, the chooser, the top-bar track button, the Preferences setting
// and the page for a step that is not in the track. Titles and descriptions
// are course text and are always rendered as text.
import React, { useEffect, useRef, useState } from "react";
import { hasTrackParameter, setTrack, trackFromUrl, trackUrl, withTrack } from "./track-client.js";
import { TipButton } from "./controls.jsx";
import { splitInstallLink, trackCheckText } from "./ux/track-check.js";

async function request(path, options) {
  const response = await fetch("/api" + path, { ...options, headers: { "content-type": "application/json", ...options?.headers } });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error ?? "Request failed"), { data });
  return data;
}
/** Select a track on the server, then load it in this tab. */
export async function switchTrack(id, { step } = {}) {
  await request("/track", { method: "PUT", body: JSON.stringify({ track: id }) });
  window.location.assign(trackUrl(id, { step }));
}

// Before the workbench (and its preferences) load: the theme theme-boot.js applied.
function gateClass() {
  const theme = document.documentElement.getAttribute("data-theme");
  return "app track-gate " + (theme === "light" ? "theme-light" : theme === "high-contrast" ? "dark theme-hc" : "dark theme-dark");
}
function TrackCheck({ id, check }) {
  const text = trackCheckText(check);
  if (!text) return null;
  return (
    <p className="track-check" id={"track-check-" + id}>
      <span className="badge" data-tone={text.tone}>
        {text.label}
      </span>
      {text.detail && <small>{text.detail}</small>}
      {check && !check.ready && check.installUrl && (
        <a href={check.installUrl} target="_blank" rel="noopener noreferrer">
          Install {check.tool}
        </a>
      )}
    </p>
  );
}
export function TrackChooser({ tracks, notice, onChoose, busy, checks }) {
  const heading = useRef(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <main className="track-chooser" aria-labelledby="track-chooser-title">
      <div className="eyebrow">COURSE TRACKS</div>
      <h1 id="track-chooser-title" tabIndex={-1} ref={heading}>
        Choose your track
      </h1>
      <p>
        This course has {tracks.length} tracks. {TRACK_EXPLAINED} You can change the track at any time in Preferences.
      </p>
      {notice && (
        <p className="indicator warning" role="alert">
          {notice}
        </p>
      )}
      <ul className="track-cards">
        {tracks.map((track) => {
          const check = checks === undefined ? undefined : (checks?.[track.id] ?? null);
          const shown = Boolean(trackCheckText(check));
          return (
            <li key={track.id} className="track-option">
              <button className="track-card" disabled={busy} onClick={() => onChoose(track.id)} data-track={track.id} aria-describedby={shown ? "track-check-" + track.id : undefined}>
                <strong>{track.title}</strong>
                {track.language && <small>{track.language}</small>}
                {track.description && <span>{track.description}</span>}
                <small className="track-steps">
                  {track.steps} {track.steps === 1 ? "step" : "steps"}
                </small>
              </button>
              {shown && <TrackCheck id={track.id} check={check} />}
            </li>
          );
        })}
      </ul>
    </main>
  );
}

/** A run diagnostic as text, with the install link of the track's toolchain as a link. */
export function DiagnosticMessage({ item }) {
  const [before, url, after] = splitInstallLink(item);
  if (!url) return item.message;
  return (
    <>
      {before}
      <a href={url} target="_blank" rel="noopener noreferrer">
        {url}
      </a>
      {after}
    </>
  );
}

/** The toolchain check of every track ({<id>: check}), or null when it cannot be read. */
function useTrackChecks(active) {
  const [checks, setChecks] = useState(undefined);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    request("/tracks/checks")
      .then((data) => !cancelled && setChecks(data.checks && typeof data.checks === "object" ? data.checks : null))
      .catch(() => !cancelled && setChecks(null));
    return () => {
      cancelled = true;
    };
  }, [active]);
  return checks;
}

/**
 * Decides this tab's track before the workbench renders. A course without
 * tracks renders its children at once, with `trackInfo` null.
 */
export function TrackGate({ children }) {
  const [state, setState] = useState({ status: "loading" });
  const [busy, setBusy] = useState(false);
  const checks = useTrackChecks(state.status === "choose");
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let info;
      try {
        info = await request("/tracks");
      } catch (error) {
        // An engine without the route, or an invalid declaration: the workbench reports it.
        if (!cancelled) setState({ status: "ready", info: null, error: error.message });
        return;
      }
      if (cancelled) return;
      if (!info.tracks.length) return setState({ status: "ready", info: null });
      const known = (id) => info.tracks.some((track) => track.id === id);
      const fromUrl = trackFromUrl();
      if (hasTrackParameter() && !(fromUrl && known(fromUrl)))
        return setState({ status: "choose", info, notice: "The link names a track this course does not have. Choose a track to continue." });
      const id = fromUrl ?? info.selected;
      if (!id) return setState({ status: "choose", info });
      try {
        // A link to a track makes it the selected track (authenticated, same-origin).
        if (id !== info.selected) await request("/track", { method: "PUT", body: JSON.stringify({ track: id }) });
      } catch (error) {
        if (!cancelled) setState({ status: "choose", info, notice: error.message });
        return;
      }
      if (cancelled) return;
      setTrack(id);
      if (!fromUrl) window.history.replaceState(null, "", window.location.pathname + withTrack(window.location.search, id) + window.location.hash);
      setState({ status: "ready", info: { ...info, active: id, selected: id } });
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  // The app frame (themed, full height) is there from the first paint.
  if (state.status === "loading")
    return (
      <div className={gateClass()}>
        <p className="track-loading" role="status">
          Loading the course…
        </p>
      </div>
    );
  if (state.status === "choose")
    return (
      <div className={gateClass()}>
        <TrackChooser
          tracks={state.info.tracks}
          notice={state.notice}
          busy={busy}
          checks={checks}
          onChoose={async (id) => {
            setBusy(true);
            try {
              const step = new URLSearchParams(window.location.search).get("step");
              await switchTrack(id, { step: /^\d{2}$/.test(step ?? "") ? step : undefined });
            } catch (error) {
              setState((current) => ({ ...current, notice: error.message }));
              setBusy(false);
            }
          }}
        />
      </div>
    );
  return children(state.info);
}

/** What the track decides, for the tooltip, the chooser and Preferences. */
export const TRACK_EXPLAINED = "Lessons and check questions are the same in every track. Your code, its tests and Run tests use the track's language and tools. Each track keeps its own code and progress.";
const trackLabel = (track) => track.title + (track.language && track.language !== track.title ? " (" + track.language + ")" : "");

/** Top bar: the track of this tab, with a tooltip that explains it; opens Preferences to change it. */
export function TrackButton({ info, onOpen, disabled }) {
  if (!info) return null;
  const track = info.tracks.find((item) => item.id === info.active);
  if (!track) return null;
  return (
    <TipButton
      icon="layers"
      label={"Track: " + track.title}
      tip={"Track: " + trackLabel(track) + ". " + TRACK_EXPLAINED + " Change it in Preferences."}
      align="end"
      className="track-button"
      data-tour="track"
      data-ui="track"
      disabled={disabled}
      onClick={onOpen}
    >
      {track.title}
    </TipButton>
  );
}

/** Preferences: the course track, one choice per track. Switching loads the other track. */
export function TrackSetting({ info, busy, onSwitch }) {
  return (
    <fieldset className="track-setting">
      <legend>Course track</legend>
      <p className="muted">{TRACK_EXPLAINED} Stored for this course in <code>.workshop/track.json</code>.</p>
      {info.tracks.map((track) => (
        <label key={track.id}>
          <input type="radio" name="track" value={track.id} checked={info.active === track.id} disabled={busy} onChange={() => onSwitch(track.id)} />
          <span>
            {trackLabel(track)}
            {track.description && <small className="muted">{" · " + track.description}</small>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Shown when a link opens a step the track does not provide. */
export function NotInTrack({ step, info, nearest, onOpen, onSwitch, busy, number = (id) => id, stepTitle = () => undefined }) {
  const title = (id) => info.tracks.find((track) => track.id === id)?.title ?? id;
  const next = nearest && [number(nearest), stepTitle(nearest)].filter(Boolean).join(" ");
  return (
    <section className="not-in-track" role="region" aria-labelledby="not-in-track-title">
      <span className="pill">Not in this track</span>
      <h1 id="not-in-track-title">
        Step {number(step.id)} is not in the {title(info.active)} track
      </h1>
      <p>{step.title}</p>
      {step.tracks.length > 0 && (
        <p>
          It is part of:{" "}
          {step.tracks.map((id) => (
            <button key={id} className="link-button" disabled={busy} onClick={() => onSwitch(id, step.id)}>
              {title(id)}
            </button>
          ))}
        </p>
      )}
      {nearest && (
        <button className="primary" disabled={busy} onClick={() => onOpen(nearest)}>
          Continue with step {next} →
        </button>
      )}
    </section>
  );
}
