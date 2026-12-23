"use client";

// What the scoring pad tells analytics: that it came on the screen, the first entry of a match, and the use of a control that is not a
// score key. Never one event a ball, and never who, the score, which match or which link: `PadEventFields` is all that can be sent.
// It asks no sport anything. A skin names its own picks and entries as data (`SkinDefV3.phoneCounts`).
//
// Everything here runs after the pad has done its own work, and nothing it does can reach the tap: a tracker that throws is not heard.
// `track` sends nothing without the visitor's consent, and what was done before the Accept is never sent later.
import { useEffect, useRef, useState } from "react";
import { EVENTS, track } from "@/lib/analytics";
import { useAnalyticsConsent } from "@/lib/use-analytics-consent";
import type { UsePadPipelineResult } from "../use-pad-pipeline";
import type { PadHostV3Props } from "./pad-host";
import { fitBoard } from "./phone/fit-board";
import { usePhonePad } from "./phone/use-phone-pad";
import type { PadNamedAction } from "./types";

type PadAction = "undo" | "players_opened" | "more_opened";
/** The part of the phone pad a named action was reached from. */
type PadPart = "board" | "more" | "players";
type HeightBand = "under_655" | "655_758" | "759_820" | "821_up";

type Pad<Layout extends "phone" | "standard" = "phone" | "standard"> = { sport_key: string; layout: Layout; surface: "courtside" | "console" };
type PadEventFields = {
  [EVENTS.SCORING_PAD_OPENED]: Pad<"standard"> | (Pad<"phone"> & { height: HeightBand });
  [EVENTS.SCORING_PAD_FIRST_ENTRY]: Pad;
  [EVENTS.SCORING_PAD_ACTION]: (Pad & { action: PadAction }) | (Pad & { action: PadNamedAction; from: PadPart });
};

function say<E extends keyof PadEventFields>(event: E, fields: PadEventFields[E]): void {
  try {
    track(event, fields);
  } catch {
    // Not the scorer's problem.
  }
}

/** What this page load has said already, by event and match. The match's id stays here. */
const said = new Set<string>();
const onceKey = (event: string, fixtureId: string) => `${event} ${fixtureId}`;
/** True the first time only. */
function first(event: string, fixtureId: string): boolean {
  const key = onceKey(event, fixtureId);
  if (said.has(key)) return false;
  said.add(key);
  return true;
}

/** How much of the match detail a phone has room for, as the board itself decides it. The names are the heights where it gains the
 *  Change button, the over before, and the boxes; pad-events.test.tsx fails when fit-board.ts moves one. */
function heightBand(height: number): HeightBand {
  const { action, previous, facts } = fitBoard(height);
  return facts ? "821_up" : previous ? "759_820" : action ? "655_758" : "under_655";
}

/** What the pad knows of its entries, in one render. */
type Entries = Pick<UsePadPipelineResult, "events" | "ownEventIds" | "lastRejection">;
/** How many entries of a type this pad has made. One the server refuses is taken off again. */
const ownCount = ({ events, ownEventIds }: Entries, type: string) => events.filter((event) => event.type === type && ownEventIds.has(event.id)).length;
/** An entry as it was when it was tapped: the server may take its time, and the phone be turned or another sheet opened meanwhile. */
type Tap = { type: string; count: number; rejection: Entries["lastRejection"]; pad: Pad; action: PadNamedAction | undefined; from: PadPart };

export interface PadEvents {
  /** The phone pad is on the screen, with this much height for its board. */
  shown: (height: number) => void;
  /** An entry is on its way to the pad. Call what it returns when the pad has done its work with it: only then is it looked at. */
  tapped: (type: string) => () => void;
  used: (action: PadAction) => void;
  /** Somebody was picked for a context slot. Sent when the skin has a name for that slot. */
  picked: (slotId: string, from: PadPart) => void;
  /** The board's own button opened the sheet of an entry. Without this call it was reached through More. */
  openedOnBoard: () => void;
}

export function usePadEvents({ fixtureId, module, auth, skin, phone }: Pick<PadHostV3Props, "fixtureId" | "module" | "auth" | "skin" | "phone">, entries: Entries): PadEvents {
  const mode = usePhonePad();
  const consented = useAnalyticsConsent();
  const sport_key = module.key;
  const surface = auth.kind === "session" ? "console" : "courtside";
  // As the host chooses between its two trees.
  const layout = mode === "phone" && phone !== undefined && skin.phoneBoard !== undefined ? "phone" : "standard";
  const pad: Pad = { sport_key, layout, surface };
  const names = layout === "phone" ? skin.phoneCounts : undefined;

  // The width is unknown on the server and in the first render of a page it sent. The phone pad says for itself that it is there.
  const standardShown = consented && mode !== "unknown" && layout === "standard";
  useEffect(() => {
    if (standardShown && first(EVENTS.SCORING_PAD_OPENED, fixtureId)) say(EVENTS.SCORING_PAD_OPENED, { sport_key, layout: "standard", surface });
  }, [standardShown, fixtureId, sport_key, surface]);

  const reachedFrom = useRef<PadPart>("more");
  const waiting = useRef<Tap[]>([]);
  // Whether an entry was taken is seen in the render that has the answer, so each is judged there, once, and by its own entry: a
  // refusal on the screen may be another's.
  const [answered, setAnswered] = useState<readonly Tap[]>([]);
  const judged = useRef(0);
  useEffect(() => {
    for (const tap of answered.slice(judged.current)) {
      // Refused by the server, or by the pad itself, which then keeps the entry for the server to decide.
      const { lastRejection } = entries;
      if (ownCount(entries, tap.type) <= tap.count || (lastRejection?.source === "fold" && lastRejection !== tap.rejection)) continue;
      if (first(EVENTS.SCORING_PAD_FIRST_ENTRY, fixtureId)) say(EVENTS.SCORING_PAD_FIRST_ENTRY, tap.pad);
      if (tap.action !== undefined) say(EVENTS.SCORING_PAD_ACTION, { ...tap.pad, action: tap.action, from: tap.from });
    }
    judged.current = answered.length;
  });

  return {
    shown: (height) => {
      if (consented && first(EVENTS.SCORING_PAD_OPENED, fixtureId)) say(EVENTS.SCORING_PAD_OPENED, { sport_key, layout: "phone", surface, height: heightBand(height) });
    },
    tapped: (type) => {
      const action = names?.[type];
      // The pad is drawn once more for an answer, so only for an entry there is something to say about.
      if (action === undefined && said.has(onceKey(EVENTS.SCORING_PAD_FIRST_ENTRY, fixtureId))) return () => {};
      const tap: Tap = { type, count: ownCount(entries, type), rejection: entries.lastRejection, pad, action, from: reachedFrom.current };
      waiting.current.push(tap);
      return () => {
        const before = waiting.current.slice(0, waiting.current.indexOf(tap));
        waiting.current = waiting.current.filter((other) => other !== tap);
        // Entries are answered in their order. One that is done before an earlier one of its type is a key pressed twice at once: the pad
        // turned the second press away, and the first speaks for itself.
        if (!before.some((other) => other.type === type)) setAnswered((taps) => [...taps, tap]);
      };
    },
    used: (action) => {
      if (action === "more_opened") reachedFrom.current = "more";
      say(EVENTS.SCORING_PAD_ACTION, { ...pad, action });
    },
    picked: (slotId, from) => {
      const action = names?.[slotId];
      if (action !== undefined) say(EVENTS.SCORING_PAD_ACTION, { ...pad, action, from });
    },
    openedOnBoard: () => {
      reachedFrom.current = "board";
    },
  };
}

/** For the phone pad: says it is on the screen once its height is measured. */
export function usePhonePadShown(events: PadEvents, height: number | null): void {
  useEffect(() => {
    if (height !== null) events.shown(height);
  }, [events, height]);
}
