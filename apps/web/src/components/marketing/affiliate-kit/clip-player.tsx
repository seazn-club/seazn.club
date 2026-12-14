"use client";

// "Three things to show": three silent clips of the real product with demo data. Each clip shows its poster until the video is ready,
// plays only while it is on screen, and stays still for a visitor who prefers reduced motion until they press Play. None of the clips
// shows a QR code or a scoring or pairing link (the assets test pins the vetted files).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DownloadIcon } from "./kit-icons";

export interface ClipCopy {
  id: string;
  width: number;
  height: number;
  video: string;
  poster: string;
  title: string;
  description: string;
  alt: string;
}

export interface ClipLabels {
  still: string;
  clip: string;
  pause: string;
  play: string;
  download: string;
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
function subscribeMotion(notify: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

export function ClipPlayer({ clips, labels }: { clips: ClipCopy[]; labels: ClipLabels }) {
  const [current, setCurrent] = useState(0);
  const [ready, setReady] = useState(false);
  // Whether the stage is on screen. Without IntersectionObserver there is nothing to wait for, so it counts as on screen.
  const [onScreen, setOnScreen] = useState(() => typeof window !== "undefined" && !("IntersectionObserver" in window));
  // The visitor's own Pause/Play, when they have pressed it; until then the clip follows their motion preference. The server (and the
  // first client render) assume "reduce", so a clip they asked not to see never starts.
  const reduceMotion = useSyncExternalStore(
    subscribeMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => true,
  );
  const [userPaused, setUserPaused] = useState<boolean | null>(null);
  const paused = userPaused ?? reduceMotion;
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const clip = clips[current]!;

  // Play only while the stage is on screen.
  useEffect(() => {
    const node = stage.current;
    if (!node || !("IntersectionObserver" in window)) return;
    const watcher = new IntersectionObserver((entries) => setOnScreen(entries[0]?.isIntersecting ?? false), { threshold: 0.35 });
    watcher.observe(node);
    return () => watcher.disconnect();
  }, []);

  // A fresh <video> per clip (keyed below). It may have loaded before React attached its handlers, so ask it as well when it mounts.
  const attachVideo = useCallback((el: HTMLVideoElement | null) => {
    video.current = el;
    if (el && el.readyState >= 1) setReady(true);
  }, []);

  useEffect(() => {
    const el = video.current;
    if (!el || !ready) return;
    if (onScreen && !paused) {
      void el.play().catch(() => setUserPaused(true));
    } else {
      el.pause();
    }
  }, [ready, onScreen, paused, current]);

  const playing = ready && onScreen && !paused;
  return (
    <div className="ak-clips" data-testid="kit-clips">
      <div className="ak-stage" ref={stage} data-state={ready ? "clip" : "still"} style={{ "--ak-stage-ar": `${clip.width} / ${clip.height}` } as React.CSSProperties}>
        {/* eslint-disable-next-line @next/next/no-img-element -- fixed, pre-sized poster */}
        <img src={clip.poster} width={clip.width} height={clip.height} alt={ready ? "" : clip.alt} decoding="async" />
        <video
          key={clip.id}
          ref={attachVideo}
          src={clip.video}
          poster={clip.poster}
          width={clip.width}
          height={clip.height}
          muted
          loop
          playsInline
          preload="metadata"
          aria-label={ready ? clip.alt : undefined}
          aria-hidden={ready ? undefined : true}
          onLoadedMetadata={() => setReady(true)}
          onError={() => setReady(false)}
        />
        <span className="ak-stage-tag">{ready ? labels.clip : labels.still}</span>
        {ready ? (
          <button type="button" className="ak-stage-toggle" data-testid="kit-clip-toggle" onClick={() => setUserPaused(playing)}>
            {playing ? labels.pause : labels.play}
          </button>
        ) : null}
      </div>
      <div>
        <ul className="ak-clip-cards">
          {clips.map((c, i) => (
            <li key={c.id}>
              <button
                type="button"
                className="ak-clip-card"
                aria-pressed={i === current}
                data-testid={`kit-clip-${c.id}`}
                onClick={() => {
                  if (i === current) return;
                  setReady(false);
                  setCurrent(i);
                }}
              >
                <b>{c.title}</b>
                <span>{c.description}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="ak-clip-dl">
          {ready ? (
            <a href={clip.video} download data-testid="kit-clip-download">
              <DownloadIcon />
              {labels.download}
            </a>
          ) : null}
        </p>
      </div>
    </div>
  );
}
