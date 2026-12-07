// The overlay stage's ONE incoming moment list, the key its queue hook dispatches on, and what each read proves.
//
// Lifted out of `components/overlay/overlay-stage.tsx` (R4 S15 fix round 1, m1). The stage calls `stageIncoming` on
// every render, and the sponsor seam test (`server/sponsors/__tests__/seam.test.ts`) calls the same function over the
// real loader's payload. So the composition the seam proves is the one that ships, not a copy of it.
//
// The order is the stage's contract:
//   1. score moments, behind the mount's tip;
//   1a. groups 1-2 (G3): MATCH WON (only for a design that lists `"matchWon"` in `outcomeMoments`, C14), group 3's DRAW (H1: only for
//      a design that lists `"matchDrawn"`; the two never both answer one decision) and the break cards
//      (only the kinds the design's `breakCards` names), both behind the mount's tip — a sport's decision and its breaks,
//      ahead of the over card and the sponsors a break also raises;
//   2. the end-of-over card, newer than the mount's closed over, so OUT precedes the over card;
//   2a. cricket's innings card (behind the mount's tip) and batter card (past the mount's crease) — per-sport overlay T5;
//   3. the toss, only while no match card is up (the card owns the warming openers);
//   4. the plan's sponsor cards, behind the mount's tip like every moment (OBS opened mid-broadcast must not replay a
//      break).
// Everything sits in ONE list because the queue's `sync` drops every id missing from it (on a read whose source is
// known), so a second list would lose a queued card. While the URL's delay is still awaited, the list is empty. Only
// the kinds the design draws are staged (per-sport overlay T3, N6): a moment the design cannot draw would hold the queue.
//
// Per-sport overlay T3 (R40, Calls rules 1–8) adds what a READ proves, beside what it lists:
//   - `stageRead`: which loader sources this read could see (`known`, from the wire's `fellBack`) and where each
//     position producer stands (`positions`, null where its source fell back). The queue pulls an absent id only when
//     its source is known, and forgets a position-keyed id only when its position falls below it. A ledger-keyed id is
//     never forgotten.
//   - `nextBaselines`: the mount's moment baseline (the ROW's `last_seq`, which no fallback touches) and the closed-over
//     baseline, taken from the first read whose cricket source is known and lowered when that position falls.
//   - `nextFaces`: the last good data per source, so an item kept across a fallback is still DRAWN from what it was
//     drawn from, never from the read that fell back.
import type { OverlayLiveData, OverlaySource } from "@/components/public-site/live-score-data";
import type { OnAirItem, OutcomeMoment } from "@/components/overlay/designs/types";
import { CARROM_BOARD_KEY_STRIDE, momentsFor, sponsorMoments, type OverlayMoment, type PositionProducer } from "@/lib/overlay-moments";
import {
  closedOverBaselineOf,
  endOfOverMoment,
  endOfOverSeq,
  lowerClosedOverBaseline,
  type ClosedOverBaseline,
} from "@/lib/overlay-end-of-over";
import { breakCardMoment } from "@/lib/overlay-break-card";
import { matchWonMoment, type DecisionFacts } from "@/lib/overlay-match-won";
import { matchDrawnMoment } from "@/lib/overlay-match-drawn";
import { tossMoment } from "@/lib/overlay-openers";
import { TOSS_ABSENT, overlayTossOf, tossPositionOf, tossSourceOf } from "@/lib/overlay-toss";
import {
  batterCardBaselineOf,
  batterCardMoment,
  batterCardPosition,
  firstOverPosition,
  nextInningsFloor,
  inningsCardMoment,
  lowerBatterCardBaseline,
  type BatterCardBaseline,
} from "@/lib/overlay-cricket-cards";
import { sponsorMomentId, type SponsorPlan } from "@/lib/sponsor-plan";

type TossArgs = Parameters<typeof tossMoment>[0];

/** Every loader source, in the order `readKey` names them. */
export const OVERLAY_SOURCES = ["fold", "window", "cricket", "plan"] as const satisfies readonly OverlaySource[];
// tsc holds the list complete: a source added to the union and not here leaves this `true` unassignable.
const _ALL_SOURCES_LISTED: Exclude<OverlaySource, (typeof OVERLAY_SOURCES)[number]> extends never ? true : never = true;
void _ALL_SOURCES_LISTED;

/** The toss's position when its source is KNOWN and carries no toss (rule 8). Declared in `overlay-toss.ts` (the position
 *  reader there needs it); re-exported so every importer of the incoming module keeps its import. */
export { TOSS_ABSENT };

/** What one presented read proves (R40 rules 2–4). */
export type MomentRead = {
  /** The row's `last_seq` (`server/overlay/project.ts`): `readKey`'s input. */
  lastSeq: number | null;
  /** One bit per loader source, from the wire's `fellBack`. `fold` falling back makes all four unknown; an absent
   *  `recent` (the panel's row seed) makes the window unknown. */
  known: Readonly<Record<OverlaySource, boolean>>;
  /** Each position producer's live position. `null` = no evidence (its source fell back, or nothing to show): never
   *  proves an undo. */
  positions: Readonly<Record<PositionProducer, number | null>>;
};

/** A position producer's registration (rule 2): the source it reads and its live position on a snapshot. */
export interface PositionArm {
  sourceOf(d: OverlayLiveData, sportKey: string): OverlaySource;
  of(d: OverlayLiveData, sportKey: string): number | null;
}

/**
 * THE REGISTRATION POINT for a position-keyed id (Calls, R40 rule 2). Typed per member, so tsc refuses a
 * `PositionProducer` with no arm. A new producer adds its member, its arm here, and stamps `retractBy` and `source` on
 * its moment; `position-producers.test.ts` then sweeps it with no new test code. `stageRead` nulls the position itself
 * whenever the arm's source fell back, so no arm can forget to.
 *
 * The page's `sportKey` reaches every arm (round 12, the groups plan's P26). T3's three arms are cricket's; the over and
 * batter arms read it only for the pre-match floor (`nextInningsFloor`, T5 review I2), so another sport's page proves
 * nothing there.
 */
export const POSITION_OF: { readonly [P in PositionProducer]: PositionArm } = {
  endOfOver: {
    sourceOf: () => "cricket",
    // T5: an innings with no complete over answers its block's floor, so an undo of its FIRST over's closing ball proves
    // that card undone instead of reading as no evidence. T5 review I2: with no live innings and no closed over (over 1
    // voided before the match), the NEXT innings' floor.
    of: (d, sportKey) =>
      d.lastClosedOver ? endOfOverSeq(d.lastClosedOver) : (firstOverPosition(d.cricketLive) ?? nextInningsFloor(d, sportKey)),
  },
  batterCard: {
    sourceOf: () => "cricket",
    // T5: the live innings' block plus the pair's highest batting order. T5 review I2: with no live innings, the NEXT
    // innings' floor (pre-match, or a named break), so an undo back past an innings' first ball proves its cards undone.
    of: (d, sportKey) => batterCardPosition(d.cricketLive) ?? nextInningsFloor(d, sportKey),
  },
  // Groups 1-2 (G1, P21/P26): the toss is generic. Its source is where the SPORT's wire toss is produced (cricket's bundle,
  // tennis's and carrom's the fold), its position `0` while one stands and `TOSS_ABSENT` once the source knows there is none.
  toss: {
    sourceOf: (_d, sportKey) => tossSourceOf(sportKey),
    of: (d, sportKey) => tossPositionOf(sportKey, overlayTossOf(d)),
  },
  // Group 3 (H5, R52, C14): carrom's BOARD n. The slab is staged from the window (`recent`), so the arm's source is `window` — the
  // moment stamps this very source (R3), and a window or fold fallback leaves the position unknown (rule 4).
  carromBoard: {
    sourceOf: () => "window",
    of: (d, sportKey) => carromBoardPositionOf(sportKey, d.summary),
  },
};

const POSITION_PRODUCERS = Object.keys(POSITION_OF) as PositionProducer[];

/**
 * Group 3 (H5, R52, C14): where the carrom BOARD n producer stands — `carromBoardKey`'s form over the engine's own count: the LAST game
 * (`detail.games.length`, the open one, or the deciding one) times the stride, plus the boards it holds. `bankGame` opens the next game
 * the moment one closes with the match undecided, so right after a game-closing board the position is `(g + 1) × stride` — above every
 * key in game g, below game g+1's first (`stride + 1`). A take back lowers it; a Correct (same game, same board) does not.
 *
 * NULL — no evidence, which never proves an undo — for any other sport, a null summary, a `detail` that is no object, a `games` list that
 * is empty or whose last game carries no readable `boards` list, and a game at or past the stride (no key exists for its boards). NEVER 0:
 * a 0 would sit below every id and forget every BOARD slab. Reads the ROW's summary (`d.summary`), which `match_states` writes in the one
 * transaction that writes `last_seq`, so it agrees with the fold the window is bounded at.
 */
export function carromBoardPositionOf(sportKey: string, summary: OverlayLiveData["summary"]): number | null {
  if (sportKey !== "carrom") return null;
  const detail: unknown = summary?.detail;
  if (typeof detail !== "object" || detail === null) return null;
  const games: unknown = (detail as { games?: unknown }).games;
  if (!Array.isArray(games) || games.length === 0) return null;
  const last: unknown = games[games.length - 1];
  const boards: unknown = typeof last === "object" && last !== null ? (last as { boards?: unknown }).boards : undefined;
  if (!Array.isArray(boards) || boards.length >= CARROM_BOARD_KEY_STRIDE) return null;
  return games.length * CARROM_BOARD_KEY_STRIDE + boards.length;
}

/** Which loader sources a snapshot could see (rule 4). */
function knownOf(d: OverlayLiveData): Record<OverlaySource, boolean> {
  const fell = new Set(d.fellBack ?? []);
  const fold = !fell.has("fold");
  return {
    fold,
    window: fold && !fell.has("window") && d.recent !== undefined,
    cricket: fold && !fell.has("cricket"),
    plan: fold && !fell.has("plan"),
  };
}

/** What the PRESENTED snapshot proves (rules 2–4). The core passes the page's `sportKey`. */
export function stageRead(d: OverlayLiveData, sportKey: string): MomentRead {
  const known = knownOf(d);
  const positions = {} as Record<PositionProducer, number | null>;
  for (const p of POSITION_PRODUCERS) {
    const arm = POSITION_OF[p];
    positions[p] = known[arm.sourceOf(d, sportKey)] ? arm.of(d, sportKey) : null;
  }
  return { lastSeq: d.lastSeq ?? null, known, positions };
}

/** The seq a queue id (`${seq}:${slot ?? kind}`) names. */
function seqOfId(id: string): number {
  return Number(id.slice(0, id.indexOf(":")));
}

/** Rule 2, the ONE test that forgets an id: its producer's live position is a number BELOW the id's seq. Called for
 *  position-keyed (`retractBy`) ids only; a ledger id is never tested. */
export function isProvenUndone(id: string, by: PositionProducer, read: MomentRead): boolean {
  const p = read.positions[by];
  return p !== null && p < seqOfId(id);
}

/** Rule 4: the source a moment reads — `window` when it does not say (every slab). */
export function momentSource(m: OverlayMoment): OverlaySource {
  return m.source ?? "window";
}

/** Rule 8 and r9-m1: the queue hook's second key. Every new `lastSeq` runs `sync` (a toss undone under a match card
 *  changes no id in the list), and so does a change of known-ness at an EQUAL `lastSeq` (the recovery read after a
 *  fallback that carried an undo). */
export function readKey(read: MomentRead): string {
  return `${read.lastSeq ?? 0}|${OVERLAY_SOURCES.filter((s) => !read.known[s]).join(",")}`;
}

/** The stage's mount baselines (rule 7). `closedOver` null = not taken yet: no over card stages until it is; `batter`
 *  likewise for the batter card (T5).
 *  `sponsorsAtMount` (T3 review I1): the sponsor moment ids the MOUNT snapshot's known plan airs — what may have aired
 *  before this page loaded. Null when the mount's plan fell back: nothing is proven, so no card is let past the baseline
 *  by its opener (`sponsorAfterMount`). Taken once and never moved. */
export type StageBaselines = {
  moment: number;
  closedOver: ClosedOverBaseline | null;
  batter: BatterCardBaseline | null;
  sponsorsAtMount: ReadonlySet<string> | null;
  /** T5 review m1: the innings break seqs the MOUNT snapshot showed (none, or its one `cricketInningsBreak`), for the
   *  innings card's Correct test (`inningsCardMoment`). Null when the mount's cricket fell back. Taken once and never moved. */
  inningsBreaksAtMount: ReadonlySet<number> | null;
};

/**
 * Called first with `prev` null on the MOUNT snapshot (the server render), then on each presented snapshot.
 *  - `moment` is the mount snapshot's `lastSeq` (null ≡ 0) — the ROW's, which no fold, window or cricket fallback
 *    touches — and never moves: a redo is a new seq above it.
 *  - `closedOver` is taken from the first snapshot whose cricket source is known (the mount's, if it is), then lowered
 *    when a known read's `endOfOver` position falls below it (`lowerClosedOverBaseline`).
 *  - `batter` (T5, P3) the same way: the crease of the first cricket-known snapshot (`BATTER_CARD_BASELINE_NONE` with no
 *    live innings there), with no per-wicket capture, lowered when the `batterCard` position falls below it.
 * The same object when nothing changed.
 */
export function nextBaselines(prev: StageBaselines | null, d: OverlayLiveData, read: MomentRead): StageBaselines {
  const moment = prev === null ? (d.lastSeq ?? 0) : prev.moment;
  const sponsorsAtMount =
    prev !== null ? prev.sponsorsAtMount : read.known.plan ? new Set((d.sponsorPlan?.airings ?? []).map((a) => a.momentId)) : null;
  const inningsBreaksAtMount =
    prev !== null
      ? prev.inningsBreaksAtMount
      : read.known.cricket
        ? new Set(d.cricketInningsBreak ? [d.cricketInningsBreak.seq] : [])
        : null;
  let closedOver = prev?.closedOver ?? null;
  let batter = prev?.batter ?? null;
  if (read.known.cricket) {
    closedOver =
      closedOver === null ? closedOverBaselineOf(d.lastClosedOver) : lowerClosedOverBaseline(closedOver, read.positions.endOfOver);
    batter = batter === null ? batterCardBaselineOf(d.cricketLive) : lowerBatterCardBaseline(batter, read.positions.batterCard);
  }
  if (prev !== null && prev.moment === moment && prev.closedOver === closedOver && prev.batter === batter) return prev;
  return { moment, closedOver, batter, sponsorsAtMount, inningsBreaksAtMount };
}

/**
 * T3 review I1 (class 13): whether a sponsor card is NEW to a page that mounted at `baseline`. By its seq, as every
 * ledger-keyed moment — or, for a break an atomic Correct opened (`sponsor.openedSeq`; its seq and id stay the ROOT's),
 * by the replacement's own seq, when the mount's plan did not already air that id. A Correct that opens a break the
 * original never did (R60), or a bigger one (R60a minor → major, its own id), airs once; one the freeze pairs with what
 * the mount already aired (the same size, major → minor) never airs twice. `atMount` null (the mount's plan fell back)
 * proves nothing: the opener is not consulted.
 */
export function sponsorAfterMount(m: OverlayMoment, baseline: number, atMount: ReadonlySet<string> | null): boolean {
  if (m.seq > baseline) return true;
  const opened = m.sponsor?.openedSeq;
  if (opened === undefined || opened <= baseline || atMount === null) return false;
  return !atMount.has(sponsorMomentId(m.seq, m.sponsor!.breakKind));
}

/** Round 12 (r9-I1): the last good data per source — what a kept item's face is drawn from. */
export type StageFaces = { plan: SponsorPlan; cricket: OverlayLiveData | null };

/** Never takes a face from a source that fell back on this read: a source that fell back keeps the previous face (null
 *  when there is none yet — nothing can be on air from it). The same object when nothing changed. */
export function nextFaces(prev: StageFaces | null, d: OverlayLiveData, read: MomentRead): StageFaces {
  const plan = read.known.plan ? (d.sponsorPlan ?? null) : (prev?.plan ?? null);
  const cricket = read.known.cricket ? d : (prev?.cricket ?? null);
  if (prev !== null && prev.plan === plan && prev.cricket === cricket) return prev;
  return { plan, cricket };
}

/** The `OnAirItem` kind a moment airs as — what `SportDesign.draws` lists. */
export function onAirKindOf(m: OverlayMoment): OnAirItem["kind"] {
  switch (m.graphic) {
    case "toss":
      return "toss";
    case "sponsor":
      return "sponsor";
    case "endOfOver":
      return "over-card";
    case "inningsCard":
      return "innings-card";
    case "batterCard":
      return "batter-card";
    case "breakCard":
      return "break-card";
    default:
      return "moment";
  }
}

export interface StageIncomingInput {
  sportKey: string;
  recent: Parameters<typeof momentsFor>[1] | undefined;
  lastClosedOver: OverlayLiveData["lastClosedOver"];
  /** The wire's toss for the page's sport (`overlayTossOf(data)`): cricket's, carrom's or tennis's. */
  toss: TossArgs["toss"];
  scoringStarted: boolean;
  sponsorPlan: Parameters<typeof sponsorMoments>[0];
  /** The highest ledger seq the page mounted with: nothing at or below it airs (a sponsor card: `sponsorAfterMount`). */
  momentBaseline: number;
  /** `StageBaselines.sponsorsAtMount`: the ids the mount's plan aired, or null (its plan fell back). */
  sponsorsAtMount: ReadonlySet<string> | null;
  /** The over the page mounted with: only a newer closed over airs its card. Null (rule 7: no cricket-known snapshot
   *  yet) stages no over card. */
  closedOverBaseline: ClosedOverBaseline | null;
  /** T5: the live crease (`OverlayLiveData.cricketLive`) — the batter card's input. */
  cricketLive: OverlayLiveData["cricketLive"];
  /** T5: the innings break (`OverlayLiveData.cricketInningsBreak`) — the innings card's input. */
  cricketInningsBreak: OverlayLiveData["cricketInningsBreak"];
  /** T5 review m1: `StageBaselines.inningsBreaksAtMount` — the break seqs the mount showed, or null (its cricket fell back). */
  inningsBreaksAtMount: ReadonlySet<number> | null;
  /** T5: `StageBaselines.batter`. Null (no cricket-known snapshot yet) stages no batter card. */
  batterBaseline: BatterCardBaseline | null;
  /** The design's over-card beat (`SportDesign.overCard`). */
  overCard: { holdMs: number; beats: 1 | 2 };
  /** The kinds the design draws (`SportDesign.draws`): nothing else is staged (N6). */
  draws: readonly OnAirItem["kind"][];
  /** Groups 1-2 (G3): the engine break kinds the design airs a card for (`SportDesign.breakCards`). `[]` stages no break card. */
  breakCards: readonly string[];
  /** Groups 1-2 (G3, C14): the outcome producers the design lets the core stage (`SportDesign.outcomeMoments`). MATCH WON is
   *  staged only when this lists `"matchWon"` and DRAW (group 3, H1) only when it lists `"matchDrawn"`, so neither airs on the
   *  legacy bug or cricket, and group 3's switches opt in themselves. */
  outcomeMoments: readonly OutcomeMoment[];
  /** Groups 1-2 (G3): the PRESENTED snapshot's decision (`outcome`, `decidedSeq`, `decidedType`) — MATCH WON's and DRAW's input. Each
   *  field may be ABSENT on an unfolded frame. */
  decision: DecisionFacts;
  /** Groups 1-2 (G3, C9): a side has departed (`OverlaySideInput.departed`): MATCH WON airs nothing. */
  departed: boolean;
  /** What this snapshot proves (`stageRead`). A read whose plan is unknown stages no sponsor (rule 3). */
  read: MomentRead;
  msg: Parameters<typeof momentsFor>[3];
  sideShorts: Parameters<typeof momentsFor>[4];
  /** Group 3 (H5, C7 / R44): each side's name, entrant kind and masking decision, so a slab names a side the way every design does. Absent
   *  → a side reads as its short code. The core passes `model.sides`; no other caller needs it. */
  sideLabels?: Parameters<typeof momentsFor>[5];
  sideNames: TossArgs["sideNames"];
  /** A match card is up (a scene's or the slate's): no toss. */
  showMatchCard: boolean;
  /** The URL's delay has not run out yet: nothing at all. */
  awaitingDelay: boolean;
}

const EMPTY_MOMENTS: readonly OverlayMoment[] = [];

export function stageIncoming(i: StageIncomingInput): readonly OverlayMoment[] {
  if (i.awaitingDelay) return EMPTY_MOMENTS;
  const moments = momentsFor(i.sportKey, i.recent ?? [], i.momentBaseline, i.msg, i.sideShorts, i.sideLabels);
  // Groups 1-2 (G3): the two producers read the mount's tip, `StageBaselines.moment` (the row's `last_seq`, which no fold,
  // window or cricket fallback touches — guard v3 rule 7), and carry no baseline of their own. MATCH WON is gated by the
  // design here (C14), so a design that does not list it never reaches the producer.
  const matchWon = i.outcomeMoments.includes("matchWon")
    ? matchWonMoment({ live: i.decision, baselineSeq: i.momentBaseline, departed: i.departed, msg: i.msg })
    : null;
  // Group 3 (H1): DRAW, the level result's own slab, gated by the design the same way (a design that does not list `"matchDrawn"`
  // never reaches the producer — none is registered with it until H6-H8 switch the designs).
  const matchDrawn = i.outcomeMoments.includes("matchDrawn")
    ? matchDrawnMoment({ live: i.decision, baselineSeq: i.momentBaseline, departed: i.departed, msg: i.msg })
    : null;
  const breakCards = breakCardMoment({ recent: i.recent, baselineSeq: i.momentBaseline, breakCards: i.breakCards, msg: i.msg });
  const eoo =
    i.closedOverBaseline === null
      ? null
      : endOfOverMoment({ closed: i.lastClosedOver, since: i.closedOverBaseline, msg: i.msg, ...i.overCard });
  // T5: the innings card after the mount's tip (ledger-keyed, like every moment), the batter card past the mount's crease.
  const innings = inningsCardMoment({
    brk: i.cricketInningsBreak,
    baselineSeq: i.momentBaseline,
    atMount: i.inningsBreaksAtMount,
    msg: i.msg,
  });
  const batter =
    i.batterBaseline === null ? null : batterCardMoment({ live: i.cricketLive, baseline: i.batterBaseline, msg: i.msg });
  const toss = i.showMatchCard
    ? null
    : tossMoment({ toss: i.toss, sideNames: i.sideNames, scoringStarted: i.scoringStarted, msg: i.msg });
  // Rule 3 (round 12): a sponsor ENTERS only from a read whose plan is known. A fold fallback makes the plan unknown
  // while the loader may still answer one, and a card staged from it would be drawn from `faces.plan`, which lacks it.
  const cards = i.read.known.plan
    ? sponsorMoments(i.sponsorPlan).filter((m) => sponsorAfterMount(m, i.momentBaseline, i.sponsorsAtMount))
    : EMPTY_MOMENTS;
  const all = [...moments, ...(matchWon ? [matchWon] : []), ...(matchDrawn ? [matchDrawn] : []), ...breakCards, ...(eoo ?? []), ...(innings ? [innings] : []), ...(batter ? [batter] : []), ...(toss ? [toss] : []), ...cards];
  return all.filter((m) => i.draws.includes(onAirKindOf(m)));
}

/** What `use-moment-queue` keys its sync + enqueue on: the moments' IDENTITIES and kinds. `incoming` is a fresh array on
 *  every read even when nothing changed, so a read that brings the same moments dispatches nothing — unless the read
 *  itself is new (`readKey`). */
export function incomingKey(incoming: readonly OverlayMoment[]): string {
  return incoming.map((m) => `${m.seq}:${m.kind}`).join(",");
}
