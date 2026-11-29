// The header hippo. The mascot is a raster image (public/hippo.png), so the
// motion is an SVG overlay in the image's own coordinates (1312 × 1199) rather
// than a redrawn mascot:
//
// - Shine: a soft diagonal band sweeps left to right. It is masked by the
//   image's alpha channel, so it only lights the hippo, never the background.
// - Blink: one eyelid per eye, an ellipse-clipped rectangle in the skin tone
//   that scales down from the top of the eye and back up.
//
// The eye ellipses are measured on the image; if the artwork changes, measure
// the eyes again and update EYES. Both layers are drawn with
// preserveAspectRatio="xMidYMid meet", which matches the image's
// object-fit: contain, so they stay aligned at any logo size.
//
// Motion happens every 6–10 s at random (a shine, a blink or both) and on
// hover (a blink). It is static under reduced motion or when the "Animate the
// logo" preference is off, and it waits while the tab is hidden, while tests
// run, and while a dialog or the tour is open. data-motion on the root says
// which: "animated", "paused" or "static". The overlay shapes rest out of
// sight (the band off to the left, the lids at zero height); CSS plays them
// only while data-anim is set.
import React, { useEffect, useRef, useState } from "react";
import "./logo.css";

const WIDTH = 1312;
const HEIGHT = 1199;
// [cx, cy, rx, ry] of each eye opening, in image pixels.
export const EYES = [
  [400, 466, 54, 68],
  [783, 476, 84, 70],
];
export const INTERVAL = [6000, 10000];
const SHINE_MS = 1100;
const BLINK_MS = 220;

const reducedQuery = () => (typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null);

const dialogOpen = () => Boolean(document.querySelector('[role="dialog"], [role="alertdialog"], .tour'));

export function HippoLogo({ motion = "system", enabled = true, paused = false }) {
  const [systemReduced, setSystemReduced] = useState(() => Boolean(reducedQuery()?.matches));
  const [hidden, setHidden] = useState(() => typeof document !== "undefined" && document.hidden);
  const [anim, setAnim] = useState(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const end = useRef(null);

  useEffect(() => {
    const query = reducedQuery();
    if (!query) return;
    const change = () => setSystemReduced(query.matches);
    query.addEventListener?.("change", change);
    return () => query.removeEventListener?.("change", change);
  }, []);
  useEffect(() => {
    const change = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);

  const still = enabled === false || motion === "reduce" || (motion === "system" && systemReduced);
  const waiting = paused || hidden;
  const state = still ? "static" : waiting ? "paused" : "animated";

  const play = (kind) => {
    if (pausedRef.current || document.hidden || dialogOpen()) return;
    clearTimeout(end.current);
    setAnim(kind);
    end.current = setTimeout(() => setAnim(null), kind === "blink" ? BLINK_MS + 40 : SHINE_MS + 40);
  };

  // One timer at a time, rescheduled after each beat; none while static or paused.
  useEffect(() => {
    if (state !== "animated") {
      clearTimeout(end.current);
      setAnim(null);
      return;
    }
    let timer;
    const schedule = () => {
      const wait = INTERVAL[0] + Math.random() * (INTERVAL[1] - INTERVAL[0]);
      timer = setTimeout(() => {
        const r = Math.random();
        play(r < 0.4 ? "shine" : r < 0.8 ? "blink" : "both");
        schedule();
      }, wait);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [state]);
  useEffect(() => () => clearTimeout(end.current), []);

  return (
    <span
      className="hippo-logo"
      data-motion={state}
      data-anim={anim || undefined}
      onMouseEnter={() => state === "animated" && play("blink")}
    >
      <img src="/hippo.png" alt="Icode hippo" />
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="hippo-shine-band" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset="0.5" stopColor="#fff" stopOpacity="0.55" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="hippo-lid-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#5b5c63" />
            <stop offset="1" stopColor="#3b3c42" />
          </linearGradient>
          <mask id="hippo-alpha" maskUnits="userSpaceOnUse" x="0" y="0" width={WIDTH} height={HEIGHT} style={{ maskType: "alpha" }}>
            <image href="/hippo.png" width={WIDTH} height={HEIGHT} />
          </mask>
          {EYES.map(([cx, cy, rx, ry], i) => (
            <clipPath key={i} id={"hippo-eye-" + i}>
              <ellipse cx={cx} cy={cy} rx={rx} ry={ry} />
            </clipPath>
          ))}
        </defs>
        <g mask="url(#hippo-alpha)">
          <rect className="hippo-shine" x={-520} y={-200} width={420} height={HEIGHT + 400} fill="url(#hippo-shine-band)" />
        </g>
        {EYES.map(([cx, cy, rx, ry], i) => (
            <g key={i} clipPath={`url(#hippo-eye-${i})`}>
              <rect className="hippo-lid" x={cx - rx} y={cy - ry} width={rx * 2} height={ry * 2} fill="url(#hippo-lid-fill)" />
            </g>
          ))}
      </svg>
    </span>
  );
}
