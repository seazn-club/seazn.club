// Per-sport overlay groups 1-2 G3 — the producer of a break card: the engine's own natural break (`naturalBreaks`, sized by
// the sport's declaration) the window says an event OPENED, once per break the page did not mount into. Pure and
// client-safe. The card is DRAWN by a group 1/2 design (G4b, G5b) from `OverlayMoment.breakCard`; a design that does not
// list `break-card` in `draws` (the legacy bug, cricket) never stages one, and one whose `breakCards` omits a kind (the
// clock-goal designs' `after_goal`, a goal being a slab) never sees it.
//
// WHERE IT READS: `RecentEvent.derived.breaksOpened` — `naturalBreaks.opensAt` over the event's own fold, replayed server
// side (`server/overlay/recent.ts`), never re-derived here. No rule about when a break opens lives in this file.
//
// LEDGER-KEYED (guard v3 rule 1, R40): the card's `seq` is the OPENER's ledger seq, which a void never returns and a redo
// never reuses, so it carries no `retractBy` and the queue never forgets its id; and it is read off the window, so it
// carries no `source` (absent = "window"). An undo of the whistle drops the event from the window and the queue pulls the
// card on a read whose window is known.
//
// R56 (a Correct of the whistle is the SAME card): the opener's seq is its ROOT's (`rootSeq`, `correctionRootOf`) — the
// replacement of an HT whistle answers the original's seq, so the card keeps its id and a page that mounted past the
// original stages nothing for its correction. R58: the id's slot is declared HERE (`breakCard`, and `breakCard.<i>` for a
// second break one event opens), so a correction that changes the break's KIND keeps the same id and swaps the face.
//
// KNOWN GAP (R60, recorded for G5c): a Correct that OPENS a carded break the original never did is root-keyed at the
// original's seq, which a page mounted between the original and the Correct holds at or below its tip. The sponsor card
// closes the same gap with `openedSeq`; the break card's wire carries no opener seq, so it stages nothing for that page.
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { OverlayMsg } from "@/lib/overlay-model";
import type { RecentEvent } from "@/lib/overlay-recent-types";

/** C3: how long a break card holds. */
export const BREAK_CARD_HOLD_MS = 6_000;

/**
 * The headline word per engine break kind — EVERY kind any design cards (`CLOCK_GOAL_BREAK_CARDS`, `SET_BREAK_CARDS`,
 * `OTHER_BREAK_CARDS`), held to them by the test. Stated as literals, never `overlay.break.${kind}`: the dictionary gate
 * scans for key literals, and a template would excuse every key under its prefix from the orphan check.
 */
export const BREAK_CARD_KEYS: Readonly<Record<string, string>> = {
  half_time: "overlay.break.half_time",
  period_end: "overlay.break.period_end",
  quarter_end: "overlay.break.quarter_end",
  shootout_break: "overlay.break.shootout_break",
  changeover: "overlay.break.changeover",
  set_end: "overlay.break.set_end",
  game_end: "overlay.break.game_end",
  board_end: "overlay.break.board_end",
  interval: "overlay.break.interval",
  timeout: "overlay.break.timeout",
};

/**
 * The break cards a window raises: one per carded break, on each window event whose ROOT seq is past `baselineSeq`, oldest
 * first. `baselineSeq` is EXCLUSIVE and is the stage's mount tip (`StageBaselines.moment`): a page opened at half-time
 * replays nothing. A kind the design does not card (`breakCards`), or that has no headline word, raises nothing.
 */
export function breakCardMoment(a: {
  recent: readonly RecentEvent[] | undefined;
  baselineSeq: number;
  breakCards: readonly string[];
  msg: OverlayMsg;
}): OverlayMoment[] {
  const out: OverlayMoment[] = [];
  if (a.breakCards.length === 0) return out;
  for (const ev of [...(a.recent ?? [])].sort((x, y) => x.seq - y.seq)) {
    const seq = ev.rootSeq ?? ev.seq;
    if (seq <= a.baselineSeq) continue;
    let slotIndex = 0;
    for (const opened of ev.derived?.breaksOpened ?? []) {
      if (!a.breakCards.includes(opened.kind)) continue;
      if (!Object.hasOwn(BREAK_CARD_KEYS, opened.kind)) continue;
      const key = BREAK_CARD_KEYS[opened.kind]!;
      out.push({
        seq,
        kind: "breakCard",
        graphic: "breakCard",
        tone: "led",
        headline: a.msg(key),
        holdMs: BREAK_CARD_HOLD_MS,
        // The opener's own phases ride the card (I-1); absent for a sport whose state carries none.
        breakCard: {
          kind: opened.kind,
          size: opened.size,
          ...(opened.closedPhase !== undefined && opened.nextPhase !== undefined
            ? { closedPhase: opened.closedPhase, nextPhase: opened.nextPhase }
            : {}),
        },
        slot: slotIndex === 0 ? "breakCard" : `breakCard.${slotIndex}`,
      });
      slotIndex++;
    }
  }
  return out;
}
