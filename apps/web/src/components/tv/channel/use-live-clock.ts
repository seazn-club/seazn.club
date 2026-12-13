"use client";
// The running time the channel draws on a live match, between answers and across them (hall TV slideshow, Task 6).
//
// The data says `match.elapsed` as whole seconds at the SERVER's read, and `generatedAt` is that same instant. A hall TV's own date
// is not to be trusted (`tv-midnight.ts`), so the screen holds two numbers on the server's clock, never on its own:
//   - the LEAD: how far the server's clock is ahead of the TV's (an answer's `generatedAt` less the moment it arrived). An answer's
//     age only ever LOWERS it, so the largest seen is the closest to true and is the one kept; one lower by more than a read may
//     take (`CHANNEL_READ_DEADLINE_MS`) is not age but a TV whose clock was moved, and is taken (`heldLead`, the court clock's rule).
//   - each match's KICK-OFF: the answer's `generatedAt` less its `elapsed`. The floor of whole seconds makes that wobble by up to a
//     second from one answer to the next, so the EARLIER mark is held against a wobble up to `KICKOFF_JITTER_MS`; an earlier one is
//     taken (the match began sooner than thought), a later one by more than the jitter is a real move (the scorer restarted it).
// What is drawn is then `deviceNow + lead - kickoff`: it counts on by itself between answers, and no answer, however late, steps it
// backwards or runs it ahead of the server.
import { useEffect, useState } from "react";
import { clockAfter } from "../core/use-match-clock";
import { heldLead } from "../core/use-court-clock";
import { CHANNEL_READ_DEADLINE_MS } from "./channel-clock";
import type { ChannelData, ChannelLive } from "./types";

/** How much the floor of whole seconds may move a kick-off estimate from one answer to the next without it being a real change. */
export const KICKOFF_JITTER_MS = 2_000;

/** Each match in play's kick-off on the server's clock (ms), given the marks held and the newest answer. PURE. A match no longer in
 *  play is let go; a match whose answer has no running time has no mark. */
export function kickoffMarks(held: Readonly<Record<string, number>>, data: ChannelData): Record<string, number> {
  const marks: Record<string, number> = {};
  const generated = Date.parse(data.generatedAt);
  for (const { match } of data.live) {
    if (match.elapsed === null || !Number.isFinite(generated)) continue;
    const estimate = generated - match.elapsed * 1000;
    const before = held[match.fixtureId];
    marks[match.fixtureId] = before !== undefined && estimate > before && estimate - before <= KICKOFF_JITTER_MS ? before : estimate;
  }
  return marks;
}

export interface LiveClock {
  /** The server's clock less the TV's, ms. */
  lead: number;
  kickoffs: Readonly<Record<string, number>>;
  /** The TV's own clock, as the screen reads it (a seam in tests). */
  now: () => number;
}

/** The seconds to draw for a match at the TV's time `deviceNow`, or null: no running time to count, or past the overlay's cap (a
 *  match nobody ended). Where the held marks do not know the match (it is in a kept answer only), its own answer is the mark. PURE. */
export function elapsedNow(clock: LiveClock, live: ChannelLive, deviceNow: number, data: ChannelData): number | null {
  if (live.match.elapsed === null) return null;
  const kickoff = clock.kickoffs[live.match.fixtureId] ?? Date.parse(data.generatedAt) - live.match.elapsed * 1000;
  return clockAfter(0, deviceNow + clock.lead - kickoff);
}

export function useLiveClock(data: ChannelData, deviceNow?: () => number): LiveClock {
  // The source the screen STARTED with, and not a default parameter: the production minifier inlines a default as a fresh function
  // per render, which the effect below would then re-run for.
  const [now] = useState(() => deviceNow ?? Date.now);
  const [lead, setLead] = useState(() => Date.parse(data.generatedAt) - now());
  const [marks, setMarks] = useState(() => ({ data, kickoffs: kickoffMarks({}, data) }));
  // A new answer re-judges the marks as it arrives (held against the previous ones), in the render that has it.
  if (marks.data !== data) setMarks({ data, kickoffs: kickoffMarks(marks.kickoffs, data) });

  // The lead is measured at the answer's arrival and judged a tick later, so no state is set in the effect itself. It is keyed on
  // `generatedAt` alone: an answer that says nothing new is no new measurement.
  const generatedAt = data.generatedAt;
  useEffect(() => {
    const at = Date.parse(generatedAt);
    if (!Number.isFinite(at)) return;
    const measured = at - now();
    const timer = setTimeout(() => setLead((held) => heldLead(held, measured, CHANNEL_READ_DEADLINE_MS) ?? held), 0);
    return () => clearTimeout(timer);
  }, [generatedAt, now]);

  return { lead, kickoffs: marks.kickoffs, now };
}
