// Where a sponsor showing's start and end go (sponsor airtime plan T4b, R61; capture spec 2026-11-30 §6.1.1). A STRATEGY:
// the two trackers (`trackSponsorQueue` for break cards, `trackCarousel` for scene showings) decide WHEN a card started
// and ended — one set of rules, one set of tests — and hand each event to the sink the stage picked by host
// (`core/overlay-core.tsx`):
//
//   consoleSink   the compositor's: one proof-of-play line on the console channel, byte-identical to what the tracker
//                 printed before the sink existed (`sponsorLine`, spec 2026-10-27 §3.6). Dormant since Stage A; kept.
//   phoneSink     the phone's (`host=phone`): the item goes to the airing report queue (`live/overlay-airing-report.ts`) and
//                 the card word to the title queue (`live/overlay-title-queue.ts`) — the phone's own proof capture is
//                 triggered by the word, the server's airing row by the report.
//
// A sink answers each event true (taken) or false (dropped). A start a sink drops is never tracked, so no end follows it.
import { droppingSponsorLine, type SponsorAiringEvent, type SponsorLineBuilder } from "@/lib/overlay-compositor";
import { OVERLAY_MOMENT_ID_RE } from "@/lib/overlay-title";
import type { RelayAiring } from "@/server/api-v1/schemas";
import type { TitleChannel } from "./live/overlay-title-queue";

export interface SponsorAiringSink {
  accept(event: SponsorAiringEvent): boolean;
}

/** The compositor's sink: each event as its console line. A line the builder refuses (a body past the 512-byte bound, a key
 *  set other than the spec's) is dropped with ONE warning per sink (`droppingSponsorLine`), never thrown into the tree. */
export function consoleSink(build: SponsorLineBuilder = droppingSponsorLine()): SponsorAiringSink {
  return {
    accept(e) {
      const line = build(e.kind, e.body);
      if (line === null) return false;
      console.info(line);
      return true;
    },
  };
}

/** The phone's sink. An id outside the title contract's encoding is no signal (`OVERLAY_MOMENT_ID_RE`: the card word would
 *  not be written and the route would refuse the item `invalid_item`), so the event is dropped here, whole. */
export function phoneSink(deps: {
  report: (item: RelayAiring) => void;
  titles: Pick<TitleChannel, "cardOn" | "cardOff">;
}): SponsorAiringSink {
  return {
    accept(e) {
      if (!OVERLAY_MOMENT_ID_RE.test(e.body.momentId)) return false;
      if (e.kind === "start") {
        deps.titles.cardOn(e.body.momentId);
        deps.report({ kind: "start", ...e.body });
      } else {
        deps.titles.cardOff(e.body.momentId);
        deps.report({ kind: "end", ...e.body });
      }
      return true;
    },
  };
}
