"use client";
// Per-sport overlay T6b (slice 2) — the Starting soon countdown, drawn with NO timer (`countdown-math.ts` says how: six CSS
// digit columns, `steps()`, started part-way through their cycle by a negative delay).
//
// The one stateful piece of the scene cards, so it is a CHILD the hookless top component renders. It reads the page's clock
// ONCE per scheduled start — after layout, before the first paint of a client render — and never again: the browser's
// animation clock counts, so there is no interval to drift, throttle or leak. The server render (and a browser source with
// JS still starting) has no clock to read, so it draws the face PENDING: the same boxes, hidden, so nothing shifts when the
// numbers arrive.
import { useLayoutEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { OverlayMsg } from "@/lib/overlay-model";
import { REEL_SPECS, countdownOf, type Countdown, type Reel } from "./countdown-math";

/** The unit labels under each pair (`overlay.scene.count.*`). */
const GROUPS: readonly { pair: readonly [string, string]; label: string }[] = [
  { pair: ["h10", "h1"], label: "overlay.scene.count.hours" },
  { pair: ["m10", "m1"], label: "overlay.scene.count.minutes" },
  { pair: ["s10", "s1"], label: "overlay.scene.count.seconds" },
];

/** The six columns with nothing started yet: the boxes at rest, hidden until a clock is read. */
const PENDING_REELS: readonly Reel[] = REEL_SPECS.map((spec) => ({ ...spec, cycleMs: 0, delayMs: 0 }));

function ReelColumn({ reel, running }: { reel: Reel; running: boolean }): ReactNode {
  // Descending, so each step of the column is one count down (`countdown-math.ts`: element j shows digit m - 1 - j).
  const digits = Array.from({ length: reel.digits }, (_, j) => reel.digits - 1 - j);
  const style = running
    ? ({
        "--cx-m": reel.digits,
        "--cx-dur": `${reel.cycleMs}ms`,
        "--cx-delay": `${reel.delayMs}ms`,
        "--cx-ease": `steps(${reel.digits}, end)`,
      } as CSSProperties)
    : ({ "--cx-m": reel.digits } as CSSProperties);
  return (
    <span data-testid="cricket-scene-reel" data-reel={reel.id} className="cx-reel">
      <span className={`cx-reel-strip${running ? " cx-reel-strip--run" : ""}`} style={style}>
        {digits.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </span>
    </span>
  );
}

/**
 * The face for one state of the countdown: `pending` (no clock read yet), `due` (STARTING SHORTLY), `far` (nothing to
 * count), or `counting` (six columns, and STARTING SHORTLY waiting behind them for its second). Hookless and pure.
 */
export function CountdownFace({ state, msg }: { state: Countdown | "pending"; msg: OverlayMsg }): ReactNode {
  if (state !== "pending" && state.kind === "due") {
    return (
      <div data-testid="cricket-scene-countdown" data-count-state="due" className="cx-count cx-count--due">
        <span data-testid="cricket-scene-shortly" className="cx-shortly">
          {msg("overlay.scene.startingShortly")}
        </span>
      </div>
    );
  }
  if (state !== "pending" && state.kind === "far") {
    return (
      <div data-testid="cricket-scene-countdown" data-count-state="far" className="cx-count cx-count--due">
        <span data-testid="cricket-scene-shortly" className="cx-shortly">
          {msg("overlay.scene.startingSoon")}
        </span>
      </div>
    );
  }
  const counting = state === "pending" ? null : state;
  const reels = counting === null ? PENDING_REELS : counting.reels;
  const swap = counting === null ? undefined : ({ "--cx-swap": `${counting.swapMs}ms` } as CSSProperties);
  return (
    <div
      data-testid="cricket-scene-countdown"
      data-count-state={counting === null ? "pending" : "counting"}
      className={`cx-count${counting === null ? " cx-count--pending" : ""}`}
      style={swap}
    >
      <div className={`cx-count-digits${counting === null ? "" : " cx-count-digits--run cx-swap"}`}>
        <span data-testid="cricket-scene-startsin" className="cx-sn-startsin">
          {msg("overlay.scene.startsIn")}
        </span>
        <div className="cx-count-groups">
          {GROUPS.map((g, gi) => (
            <div key={g.pair[0]} className="cx-count-group">
              {gi > 0 ? (
                <span className="cx-count-colon" aria-hidden="true">
                  :
                </span>
              ) : null}
              <div className="cx-count-unit">
                <div className="cx-count-pair">
                  {g.pair.map((id) => (
                    <ReelColumn key={id} reel={reels.find((r) => r.id === id)!} running={counting !== null} />
                  ))}
                </div>
                <span className="cx-count-label">{msg(g.label)}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
      {counting === null ? null : (
        <span data-testid="cricket-scene-shortly" className="cx-shortly cx-shortly--later cx-swap">
          {msg("overlay.scene.startingShortly")}
        </span>
      )}
    </div>
  );
}

/** The countdown to `scheduledAtMs`, started from the page's clock as it was when this mounted (or when the start moved). */
export function Countdown({ scheduledAtMs, msg }: { scheduledAtMs: number; msg: OverlayMsg }): ReactNode {
  const [state, setState] = useState<{ at: number; read: number } | null>(null);
  useLayoutEffect(() => {
    // Reads the clock, never writes one: no timer, no interval, no frame loop — the columns count themselves.
    const read = () => setState({ at: scheduledAtMs, read: Date.now() });
    read();
  }, [scheduledAtMs]);
  // A start that moved since the last read has no numbers yet: pending, never the old start's countdown.
  const current = state !== null && state.at === scheduledAtMs ? state : null;
  return (
    <CountdownFace
      key={current === null ? "pending" : `${current.at}:${current.read}`}
      state={current === null ? "pending" : countdownOf(current.at - current.read)}
      msg={msg}
    />
  );
}
