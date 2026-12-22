"use client";

// The pilot pages' silent product clips: the player ("the whole event in six clips") and the phone clip in the hero. The behaviour is the
// affiliate kit's player's (affiliate-kit/clip-player.tsx), without the download: a clip shows its poster until the video plays, plays only
// while it is on screen, and stays still for a visitor who prefers reduced motion until they press Play. It differs in one way: nothing of
// a video is fetched before it is first played (preload="none"), so it is the first play, not the metadata, that brings the video in.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { PilotFrame } from "@/lib/pilot";
import "./pilot.css";

export interface PilotClipView {
  id: string;
  video: string;
  poster: string;
  width: number;
  height: number;
  frame: PilotFrame;
  title: string;
  blurb: string;
  caption: string;
  alt: string;
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const prefersReducedMotion = () => window.matchMedia(REDUCED_MOTION).matches;
function subscribeMotion(notify: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

type ClipLabels = { play: string; pause: string };

/** One clip in its frame, with its caption and its Play/Pause button under it. Mount a fresh one per clip (`key`): its state is the clip's. */
function Clip({
  clip,
  labels,
  eager = false,
}: {
  clip: Omit<PilotClipView, "id" | "title" | "blurb">;
  labels: ClipLabels;
  /** The poster is on screen when the page opens, so it is not left to load lazily. */
  eager?: boolean;
}) {
  const [state, setState] = useState<"poster" | "clip" | "failed">("poster");
  // Whether the clip is on screen. Without IntersectionObserver there is nothing to wait for, so it counts as on screen.
  const [onScreen, setOnScreen] = useState(() => typeof window !== "undefined" && !("IntersectionObserver" in window));
  // The visitor's own Pause/Play, when they have pressed it; until then the clip follows their motion preference. The server (and the
  // first client render) assume "reduce", so a clip they asked not to see never starts.
  const reduceMotion = useSyncExternalStore(subscribeMotion, prefersReducedMotion, () => true);
  const [userPaused, setUserPaused] = useState<boolean | null>(null);
  const paused = userPaused ?? reduceMotion;
  const media = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  // The page has two players whose buttons share a name, so each button is described by its own caption.
  const captionId = useId();

  useEffect(() => {
    const node = media.current;
    if (!node || !("IntersectionObserver" in window)) return;
    const watcher = new IntersectionObserver((entries) => setOnScreen(entries.at(-1)?.isIntersecting ?? false), { threshold: 0.35 });
    watcher.observe(node);
    return () => watcher.disconnect();
  }, []);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (!onScreen || paused) {
      el.pause();
      return;
    }
    // A play cut short by our own pause (scrolled past, or another clip picked, while the file was still loading) rejects as AbortError
    // and says nothing about the visitor. Any other refusal is the browser's (a phone in low power mode): offer Play instead.
    el.play().catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === "AbortError")) setUserPaused(true);
    });
  }, [onScreen, paused]);

  const shown = state === "clip";
  return (
    <figure className={`plt-clip plt-clip-${clip.frame}`} data-state={state}>
      <div className="plt-frame">
        <div className="plt-media" ref={media} style={{ aspectRatio: `${clip.width} / ${clip.height}` }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- fixed, pre-sized poster */}
          <img
            src={clip.poster}
            width={clip.width}
            height={clip.height}
            alt={shown ? "" : clip.alt}
            loading={eager ? "eager" : "lazy"}
            fetchPriority={eager ? "high" : undefined}
            decoding="async"
          />
          <video
            ref={video}
            src={clip.video}
            width={clip.width}
            height={clip.height}
            muted
            loop
            playsInline
            preload="none"
            aria-label={shown ? clip.alt : undefined}
            aria-hidden={shown ? undefined : true}
            onPlaying={() => setState("clip")}
            onError={() => setState("failed")}
          />
        </div>
      </div>
      {/* A clip that could not load keeps its poster, and has nothing to play. */}
      {state === "failed" ? null : (
        <button
          type="button"
          className="plt-toggle"
          aria-label={paused ? labels.play : labels.pause}
          aria-describedby={captionId}
          data-paused={paused || undefined}
          data-testid="pilot-clip-toggle"
          onClick={() => setUserPaused(!paused)}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d={paused ? "M8 5v14l11-7z" : "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"} />
          </svg>
        </button>
      )}
      <figcaption id={captionId}>{clip.caption}</figcaption>
    </figure>
  );
}

/** One stage and a numbered list of the clips, in the order the event runs. Picking a clip puts it on the stage and plays it. */
export function PilotClips({ clips, labels }: { clips: PilotClipView[]; labels: ClipLabels & { list: string } }) {
  const [current, setCurrent] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const clip = clips[current]!;

  // On a phone the list is under the stage, so a clip can be picked with the stage scrolled away: bring it back, or the visitor's tap
  // shows them nothing. After the render, because the clip that has just arrived can be a different height.
  const picked = useRef(false);
  useEffect(() => {
    if (!picked.current) return;
    picked.current = false;
    const node = stage.current;
    if (node && node.getBoundingClientRect().top < 0) {
      node.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
  }, [current]);

  return (
    <div className="plt-clips" data-testid="pilot-clips">
      <div className="plt-stage" ref={stage} data-testid="pilot-stage">
        <Clip key={clip.id} clip={clip} labels={labels} />
      </div>
      <ol className="plt-tabs" aria-label={labels.list}>
        {clips.map((c, i) => (
          <li key={c.id}>
            <button
              type="button"
              className="plt-tab"
              aria-pressed={i === current}
              data-testid="pilot-clip-tab"
              onClick={() => {
                if (i === current) return;
                picked.current = true;
                setCurrent(i);
              }}
            >
              <span className="plt-tab-n" aria-hidden>
                {i + 1}
              </span>
              <span className="plt-tab-t">
                <b>{c.title}</b>
                <span>{c.blurb}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The clip beside the headline: a phone. */
export function PilotHeroClip({
  labels,
  ...clip
}: {
  video: string;
  poster: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
  labels: ClipLabels;
}) {
  return <Clip clip={{ ...clip, frame: "phone" }} labels={labels} eager />;
}
