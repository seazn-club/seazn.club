"use client";
// What the watch link shows, and how it keeps up (quick match streaming, the watch link; spec
// docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §12): the live video, or the newest replay, or that there is nothing yet.
// Everyone here only watches: there is nothing to press but "Report this video" and, with replays of several matches, which one to play.
//
//   - IT TURNS BY ITSELF. The link is often opened before the stream starts, so the open page keeps asking. How often is `watchPollMs`'s: less
//     and less while nothing happens, as often as at first once somebody comes back to the tab. Never while the tab is hidden.
//   - IT NEVER TAKES THE FOCUS: no change here is the viewer's own. The status line says each one, and whose match it is.
//   - A link that has died while the page was open (the match was deleted) says so and asks no more. Any other failure leaves the screen as it
//     was.
import { useEffect, useMemo, useState } from "react";
import type { SeaznVideoLabels } from "@/components/public-site/match-centre/seazn-video-labels";
import { documentVisibility } from "@/components/public-site/match-centre/seazn-video-poll";
import { useMsg } from "@/components/i18n/dict-provider";
import { StreamDoorError, startStreamPoll, watchDoor } from "@/lib/quick-match-stream-client";
import { WATCH_GONE, watchPollMs, type WatchStep, type WatchedMatch, type WatchedStream } from "@/lib/quick-match-watch";
import { replayChoices } from "@/lib/quick-match-stream-view";
import { FOCUS } from "./ghost-button";
import { type ReplayChoice, replayPicker } from "./replay-picker";
import { streamFrame } from "./stream-frame";
import { streamPlayer, useReplayWait } from "./stream-player";
import { watchGone } from "./watch-page";

export interface QuickMatchWatchProps {
  /** `routes.quickMatchWatchStream(code)`. */
  base: `/watch/${string}`;
  /** What to show, as the page read it. */
  initial: WatchedStream;
  /** `videoReportHref`. */
  reportHref: string;
  videoLabels: SeaznVideoLabels;
}

const PLAYS: ReadonlySet<WatchStep> = new Set(["live", "preparing", "replay"]);

export function QuickMatchWatch({ base, initial, reportHref, videoLabels }: QuickMatchWatchProps) {
  const msg = useMsg();
  /** Null: the link opens nothing any more. */
  const [shown, setShown] = useState<WatchedStream | null>(initial);
  /** The status line is empty until something changes: nothing is read out over the page's own first words. */
  const [turned, setTurned] = useState(false);
  /** The match whose replay this person chose, and the match the page was about then: a new stream ends the choice. */
  const [picked, setPicked] = useState<{ id: string; about: string | null } | null>(null);
  const door = useMemo(() => watchDoor(base), [base]);

  const step = shown?.step ?? null;
  const fixtureId = shown?.match?.fixtureId ?? null;
  const waitUntil = useReplayWait(fixtureId, step === "preparing");
  useEffect(() => {
    if (step === null) return;
    const visibility = documentVisibility();
    let since = Date.now();
    const unlisten = visibility?.onChange(() => {
      since = Date.now();
    });
    const show = (next: WatchedStream | null) => {
      setShown(next);
      if (next?.step === "live" || next?.step === "starting") setPicked(null);
      if (next?.step !== step || next.match?.fixtureId !== (fixtureId ?? undefined)) setTurned(true);
    };
    const stop = startStreamPoll({
      everyMs: () => watchPollMs(step, Date.now() - since),
      read: async (signal) => {
        const next = await door.state(signal).catch((err: unknown) => {
          if (err instanceof StreamDoorError && err.code === WATCH_GONE) return null;
          throw err;
        });
        show(next);
      },
      notBefore: door.notBefore,
      visibility,
    });
    return () => {
      unlisten?.();
      stop();
    };
  }, [door, step, fixtureId]);

  const known = shown === null ? [] : [...(shown.match === null ? [] : [shown.match]), ...shown.replays];
  const choices = shown === null ? [] : replayChoices(shown.step, fixtureId, shown.replays.map((m) => m.fixtureId));
  const playing = picked !== null && picked.about === fixtureId && choices.includes(picked.id) ? picked.id : fixtureId;
  const other = playing !== fixtureId;
  const namesOf = (m: WatchedMatch | undefined) => (m?.home && m.away ? `${m.home} ${msg("quickMatch.home.versus")} ${m.away}` : null);
  const line = shown === null ? msg("quickMatch.watch.gone.title") : lineOf(other ? "replay" : shown.step, msg);
  const names = namesOf(known.find((m) => m.fixtureId === playing));
  // With the names: a replay may give way to another match's. `left-4`: the page has no margin on a phone, and `sr-only` alone sits a pixel past its edge.
  const status = <p role="status" data-testid="qm-watch-status" className="sr-only left-4">{turned ? [line, names].filter(Boolean).join(". ") : ""}</p>;
  if (shown === null) return <>{status}{watchGone(line, msg("quickMatch.watch.gone.body"))}</>;

  const plays = PLAYS.has(shown.step) && fixtureId !== null;
  const hint = other ? null : shown.step === "preparing" ? msg(shown.earlier ? "quickMatch.stream.preparing.again" : "quickMatch.stream.preparing.body")
    : shown.step === "waiting" || shown.step === "starting" || shown.step === "over" ? msg(`quickMatch.watch.${shown.step}.body`)
    : null;
  // The page has one heading: the frame's own line, or under a video the names, or its line where there are none.
  const Names = plays ? "h1" : "p";
  const Line = plays && names === null ? "h1" : "p";
  const player = plays && playing !== null
    ? streamPlayer({ fixtureId: playing, endpoint: base, labels: videoLabels, live: shown.step === "live", waitUntil: other ? null : waitUntil })
    : null;
  const called = choices.map((id) => ({ fixtureId: id, label: namesOf(known.find((m) => m.fixtureId === id)) ?? msg("quickMatch.stream.replay.untitled") }));
  return (
    <div data-testid="qm-watch-view" data-step={shown.step}>
      {status}
      {replayPicker({ choices: numbered(called), shown: playing, label: msg("quickMatch.stream.replay.untitled"), onPick: (id) => setPicked({ id, about: fixtureId }), className: "px-4 pb-3 pt-3 sm:px-0 sm:pt-0" })}
      {player ?? streamFrame(null, line, hint, { heading: true })}
      <div className="min-w-0 px-4 pt-4 empty:hidden sm:px-0">
        {plays ? (
          <Line data-testid="qm-watch-line" className="flex items-center gap-2 text-[15px] font-semibold leading-snug text-[color:var(--mk-lime)]">
            {shown.step === "live" ? <span aria-hidden="true" className="h-2 w-2 flex-none rounded-full bg-[color:var(--mk-lime)]" /> : null}
            {line}
          </Line>
        ) : null}
        {names === null ? null : (
          <Names data-testid="qm-watch-names" className="app-display mt-1 text-2xl font-bold leading-tight text-cream [overflow-wrap:anywhere]">{names}</Names>
        )}
        {plays && hint !== null ? <p className="mt-1 text-sm leading-relaxed text-[#b7aede] [overflow-wrap:anywhere]">{hint}</p> : null}
        {plays ? (
          <a
            data-testid="qm-watch-report"
            href={reportHref}
            className={`ph-no-capture mt-2 inline-flex min-h-11 items-center text-[13px] text-[#b7aede] underline decoration-[#4a3885] underline-offset-4 hover:text-cream ${FOCUS}`}
          >
            {msg("quickMatch.stream.report")}
          </a>
        ) : null}
      </div>
    </div>
  );
}

/** Two matches of the same sides are told apart by a number, the oldest first. */
function numbered(choices: ReplayChoice[]): ReplayChoice[] {
  return choices.map((c, i) => {
    const same = choices.filter((o) => o.label === c.label).length;
    return same < 2 ? c : { ...c, label: `${c.label} (${choices.slice(i).filter((o) => o.label === c.label).length})` };
  });
}

function lineOf(step: WatchStep, msg: ReturnType<typeof useMsg>): string {
  if (step === "live") return msg("quickMatch.stream.live.title");
  if (step === "replay") return msg("quickMatch.stream.replay.untitled");
  return msg(`quickMatch.watch.${step}.title`);
}
