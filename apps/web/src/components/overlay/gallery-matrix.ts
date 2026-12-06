// The staff overlay gallery's cells and moment samples (R2007; spec 2026-10-15 §4.8). PURE: no server import, no
// React — the gallery page builds the cell list on the server and the e2e renders it 1:1, so this file is the gallery's
// ONE cell source (review I3) and every sweep over the gallery is a sweep over these cells.
//
// A cell is one (sport's design × scene × snapshot kind), plus one per moment sample in each scene whose moments fire,
// plus one per Result-card variant, plus (R4 S7) one per sponsor slot the sport's design declares, and one per carousel
// scene for each carousel sport. The design comes from the lookup passed IN (per-sport overlay T1; the page passes
// `designFor`), never from the design table directly: `design-extensibility.test.ts` hands it a probe design and
// expects that design's cells. Type-only, so this file stays free of React.
import type { OverlaySideInput } from "@/lib/overlay-model";
import type { RecentEvent } from "@/lib/overlay-recent-types";
import { SPONSOR_STYLE_BY_TIER, planSponsors, type SponsorCard, type SponsorPlan, type SponsorStyle } from "@/lib/sponsor-plan";
import { SPONSOR_STYLES } from "@/lib/sponsor-styles";
import { SPONSOR_TIERS, type SponsorTier } from "@/lib/sponsor-tiers";
import { OVERLAY_SPORT_KEYS } from "./overlay-tokens";
import { OVERLAY_SCENES, SPONSOR_CAROUSEL_SCENES, type OverlaySceneDef, type SceneId } from "./overlay-scenes";
import type { OnAirItem, SportDesign } from "./designs/types";
// DATA-ONLY modules (no React): the engine break kinds each design airs a card for — the one declaration the designs read
// (`CLOCK_GOAL_BREAK_CARDS[sport]`, `SET_BREAK_CARDS[sport]`, `OTHER_BREAK_CARDS[sport]`), so the gallery's break axis cannot drift from the design's own.
import { CLOCK_GOAL_BREAK_CARDS } from "./designs/clock-goal/break-cards";
import { OTHER_BREAK_CARDS } from "./designs/other/break-cards";
import { SET_BREAK_CARDS } from "./designs/set/break-cards";

/** What a cell needs of a sport's design: its id and the kinds it draws. The id is any string here, so the
 *  extensibility test's probe design (a sport's NEXT design) runs through the same cell source. The sponsor looks are
 *  NOT part of it (per-sport overlay T8): every design declares a slot per look (`SportDesign.sponsorSlots` is a
 *  `Record<SponsorStyle, …>`), and a tier airs in any of them, so the cells follow `SPONSOR_STYLES`, the one list. */
export type GalleryDesign = {
  id: string;
  draws: SportDesign["draws"];
  /** Groups 1-2 G7: the engine break kinds the design airs a card for — the gallery's break axis (a card cell and an interval cell per kind). */
  breakCards: SportDesign["breakCards"];
  /** Groups 1-2 G7: the outcome producers the design lets the core stage — MATCH WON's cells exist only where it says `matchWon`. */
  outcomeMoments: SportDesign["outcomeMoments"];
};

/** Per-sport overlay T8: the break and opener cards a design can draw — the `OnAirItem` kinds that are neither a slab nor a
 *  sponsor. A card cell draws one of them through the REAL producer (`endOfOverMoment`, `batterCardMoment`,
 *  `inningsCardMoment`, `tossMoment`, and since groups 1-2 G4b `breakCardMoment`), over the snapshot state that producer reads. */
export const GALLERY_CARD_KINDS = ["over-card", "batter-card", "innings-card", "toss", "break-card"] as const satisfies readonly OnAirItem["kind"][];
export type GalleryCardKind = (typeof GALLERY_CARD_KINDS)[number];

/** The match state a card's producer reads: `live` is the sport's live sample; `toss` is the match with its toss recorded
 *  and no ball bowled; `innings-break` is the interval between innings; `break` is the match at its FIRST break its design
 *  cards (half-time, the end of a quarter or a period) — `gallery-snapshots.ts` `galleryCardSnapshots`. */
export type GalleryCardState = "live" | "toss" | "innings-break" | "break";

export interface CardSample {
  id: string;
  sportKey: string;
  kind: GalleryCardKind;
  state: GalleryCardState;
  /** Groups 1-2 G7: a `break-card` sample's engine break kind (`SportDesign.breakCards`): the match is drawn AT that break, and the cell
   *  exists only while the design still cards it. Absent on every other sample. */
  breakKind?: string;
}

/** The engine break kinds each sport's design cards, by sport — the three designs' own declarations, merged (no sport is in two; group 3's H9 adds carrom's board end and game end). */
export const BREAK_KINDS_BY_SPORT: Readonly<Record<string, readonly string[]>> = { ...CLOCK_GOAL_BREAK_CARDS, ...SET_BREAK_CARDS, ...OTHER_BREAK_CARDS };

/** The id of the break card (or interval state) a sport's design draws for one engine break kind. */
export const breakCardSampleId = (sportKey: string, kind: string): string => `${sportKey}-break-card-${kind}`;
export const intervalSampleId = (sportKey: string, kind: string): string => `${sportKey}-interval-${kind}`;

/** Groups 1-3 G4b/G5b/G7/H9: one break card per carded kind per sport — the designs' own `breakCards` tables, not a typed list. */
export const GALLERY_BREAK_CARD_SAMPLES: readonly CardSample[] = Object.entries(BREAK_KINDS_BY_SPORT).flatMap(([sportKey, kinds]) =>
  kinds.map((breakKind): CardSample => ({ id: breakCardSampleId(sportKey, breakKind), sportKey, kind: "break-card", state: "break", breakKind })),
);

/** Cricket's four cards, the tennis toss card, and the groups 1-2 break cards (one per carded kind, derived). A cell exists only where the sport's design DRAWS the kind
 *  (`SportDesign.draws`) — and, for a break card, only while the design still cards that break kind (`SportDesign.breakCards`) — so a sport's
 *  next design that leaves one out gets no cell for it, never a blank one. */
export const GALLERY_CARD_SAMPLES: readonly CardSample[] = [
  { id: "cricket-over-card", sportKey: "cricket", kind: "over-card", state: "live" },
  { id: "cricket-batter-card", sportKey: "cricket", kind: "batter-card", state: "live" },
  { id: "cricket-innings-card", sportKey: "cricket", kind: "innings-card", state: "innings-break" },
  { id: "cricket-toss", sportKey: "cricket", kind: "toss", state: "toss" },
  // Groups 1-2 G5a/G7: the tennis toss card (`tennis.toss`: who serves first), over a match whose toss is taken and no point played.
  { id: "tennis-toss", sportKey: "tennis", kind: "toss", state: "toss" },
  // Group 3 H12: carrom's toss card (`carrom.toss`: who breaks first), over a match whose toss is taken and no board banked. Drawn only where the design
  // draws a toss (`SportDesign.draws`): chess and generic have none.
  { id: "carrom-toss", sportKey: "carrom", kind: "toss", state: "toss" },
  ...GALLERY_BREAK_CARD_SAMPLES,
];

export type GallerySnapshotKind = "warming" | "live" | "ended";
export const GALLERY_SNAPSHOT_KINDS: readonly GallerySnapshotKind[] = ["warming", "live", "ended"];

/** The states the Overlay preview card draws (WBR I2): the gallery's three plus an ABANDONED fixture and (groups 1-2 G4b) the match at
 *  its first carded BREAK — the picture the Break chip's break card is drawn over; for a sport whose design cards no break it is the live state, unused. The gallery's own cells stay
 *  on `GallerySnapshotKind` — a phone or a browser source reaches `final` only for a match that is decided or abandoned, so the
 *  card's Stream ended chip needs the second of those, and no gallery cell does. */
export type PreviewStateKind = GallerySnapshotKind | "abandoned" | "break";
export const PREVIEW_STATE_KINDS: readonly PreviewStateKind[] = [...GALLERY_SNAPSHOT_KINDS, "abandoned", "break"];

export interface MomentSample {
  id: string;
  sportKey: string;
  /** The `MOMENT_RULES` key this sample exercises — an engine event type, or a `derived.*` key (`derived.setWon`, `derived.pointState`,
   *  group 3's `derived.carromBoard` and `derived.carromGame`). */
  ruleKey: string;
  event: RecentEvent;
}

const AT = "2026-10-15T19:30:00.000Z";
/** A sample event: `seq` 41 throughout (any value above the slab's baseline of `seq − 1`), at a fixed instant. */
const ev = (type: string, payload: RecentEvent["payload"], derived?: RecentEvent["derived"]): RecentEvent => ({
  seq: 41,
  type,
  at: AT,
  payload,
  ...(derived ? { derived } : {}),
});
const person = (name: string) => ({ name, masked: false });

/**
 * Decision 7: at least one sample per `(sport, rule key)` in `MOMENT_RULES`, and three for cricket's `cricket.ball`
 * (six, four, wicket — spec §4.8 names all three): 19 at pin, and groups 1-2 G3 added one for each of its six new rules (the
 * football penalty and shoot-out kick, the hockey and ice hockey shoot-out attempt and set piece) — 25, and group 3 H5 one for each of
 * its five (chess's result, carrom's board, game and adjustment, generic's press) — 30. Each is a `RecentEvent` carrying exactly the fields its
 * rule reads (`server/overlay/recent.ts` is the shape's producer); the gallery derives the slab from it through the real
 * `momentsFor`, never a typed headline. `gallery-matrix.test.ts` holds the coverage exact and proves each one fires
 * through its own rule.
 */
export const GALLERY_MOMENT_SAMPLES: readonly MomentSample[] = [
  {
    id: "cricket-six",
    sportKey: "cricket",
    ruleKey: "cricket.ball",
    event: ev("cricket.ball", { person: person("Rashida Okonkwo"), runs: 6, boundary: 6 }),
  },
  {
    id: "cricket-four",
    sportKey: "cricket",
    ruleKey: "cricket.ball",
    event: ev("cricket.ball", { person: person("Tomasz Wiśniewski"), runs: 4, boundary: 4 }),
  },
  {
    id: "cricket-wicket",
    sportKey: "cricket",
    ruleKey: "cricket.ball",
    event: ev("cricket.ball", { person: person("Rashida Okonkwo"), runs: 0, wicketKind: "caught" }, { batter: { runs: 47, balls: 31 } }),
  },
  {
    id: "cricket-superover-six",
    sportKey: "cricket",
    ruleKey: "cricket.superover.ball",
    event: ev("cricket.superover.ball", { person: person("Tomasz Wiśniewski"), runs: 6, boundary: 6 }),
  },
  {
    id: "football-goal",
    sportKey: "football",
    ruleKey: "football.goal",
    event: ev("football.goal", { side: 0, person: person("Ada Okafor"), penalty: true }),
  },
  {
    id: "football-card",
    sportKey: "football",
    ruleKey: "football.card",
    event: ev("football.card", { side: 1, person: person("Callum MacLeod-Brennan"), colour: "yellow" }),
  },
  {
    id: "football-penalty",
    sportKey: "football",
    ruleKey: "football.penalty",
    event: ev("football.penalty", { side: 1, person: person("Callum MacLeod-Brennan"), outcome: "saved" }),
  },
  {
    id: "football-shootout-kick",
    sportKey: "football",
    ruleKey: "football.shootout.kick",
    event: ev("football.shootout.kick", { side: 0, person: person("Ada Okafor"), scored: true }),
  },
  {
    id: "hockey-goal",
    sportKey: "hockey",
    ruleKey: "hockey.goal",
    event: ev("hockey.goal", { side: 0, person: person("Ines van der Berg"), kind: "pc" }),
  },
  {
    id: "hockey-card",
    sportKey: "hockey",
    ruleKey: "hockey.suspension.start",
    event: ev("hockey.suspension.start", { side: 1, person: person("Priya Raghunathan"), class: "green" }),
  },
  {
    id: "hockey-shootout-attempt",
    sportKey: "hockey",
    ruleKey: "hockey.shootout.attempt",
    event: ev("hockey.shootout.attempt", { side: 1, person: person("Priya Raghunathan"), scored: false }),
  },
  {
    id: "hockey-set-piece",
    sportKey: "hockey",
    ruleKey: "hockey.set_piece",
    event: ev("hockey.set_piece", { side: 0, person: person("Ines van der Berg"), setPiece: "stroke", outcome: "scored" }),
  },
  {
    id: "icehockey-goal",
    sportKey: "icehockey",
    ruleKey: "icehockey.goal",
    event: ev("icehockey.goal", { side: 0, person: person("Mikko Lehtonen"), kind: "pp" }),
  },
  {
    id: "icehockey-penalty",
    sportKey: "icehockey",
    ruleKey: "icehockey.suspension.start",
    event: ev("icehockey.suspension.start", { side: 1, person: person("Jean-Sébastien Tremblay"), class: "minor" }),
  },
  {
    id: "icehockey-shootout-attempt",
    sportKey: "icehockey",
    ruleKey: "icehockey.shootout.attempt",
    event: ev("icehockey.shootout.attempt", { side: 0, person: person("Mikko Lehtonen"), scored: true }),
  },
  {
    id: "icehockey-set-piece",
    sportKey: "icehockey",
    ruleKey: "icehockey.set_piece",
    event: ev("icehockey.set_piece", { side: 1, person: person("Jean-Sébastien Tremblay"), setPiece: "ps", outcome: "missed" }),
  },
  {
    id: "tennis-ace",
    sportKey: "tennis",
    ruleKey: "tennis.point",
    event: ev("tennis.point", { side: 0, person: person("Elena Kovačević"), kind: "ace" }),
  },
  {
    id: "tennis-set",
    sportKey: "tennis",
    ruleKey: "derived.setWon",
    event: ev("tennis.point", { side: 0 }, { setWon: { set: 1, winner: 0, home: 6, away: 4 } }),
  },
  {
    id: "tennis-match-point",
    sportKey: "tennis",
    ruleKey: "derived.pointState",
    event: ev("tennis.point", { side: 0 }, { pointState: { kind: "match", side: 0, fresh: true } }),
  },
  {
    id: "badminton-game",
    sportKey: "badminton",
    ruleKey: "derived.setWon",
    event: ev("badminton.rally", { side: 0 }, { setWon: { set: 1, winner: 0, home: 21, away: 17 } }),
  },
  {
    id: "badminton-game-point",
    sportKey: "badminton",
    ruleKey: "derived.pointState",
    event: ev("badminton.rally", { side: 1 }, { pointState: { kind: "set", side: 1, fresh: true } }),
  },
  {
    id: "tabletennis-game",
    sportKey: "tabletennis",
    ruleKey: "derived.setWon",
    event: ev("tabletennis.rally", { side: 1 }, { setWon: { set: 2, winner: 1, home: 9, away: 11 } }),
  },
  {
    id: "tabletennis-match-point",
    sportKey: "tabletennis",
    ruleKey: "derived.pointState",
    event: ev("tabletennis.rally", { side: 0 }, { pointState: { kind: "match", side: 0, fresh: true } }),
  },
  {
    id: "volleyball-set",
    sportKey: "volleyball",
    ruleKey: "derived.setWon",
    event: ev("volleyball.rally", { side: 0 }, { setWon: { set: 3, winner: 0, home: 25, away: 23 } }),
  },
  {
    id: "volleyball-set-point",
    sportKey: "volleyball",
    ruleKey: "derived.pointState",
    event: ev("volleyball.rally", { side: 1 }, { pointState: { kind: "set", side: 1, fresh: true } }),
  },
  // Group 3 (H5): one sample per new rule — chess's result, carrom's board, game and adjustment, generic's press.
  {
    id: "chess-checkmate",
    sportKey: "boardgame",
    ruleKey: "boardgame.result",
    event: ev("boardgame.result", { side: 0, method: "checkmate", outcome: "win" }, { resultHeadline: "1 \u2014 0" }),
  },
  {
    id: "carrom-board",
    sportKey: "carrom",
    ruleKey: "derived.carromBoard",
    event: ev("carrom.board.summary", { side: 0 }, { carromBoard: { game: 1, board: 2, side: 0, points: 5, queenScored: true } }),
  },
  {
    id: "carrom-game",
    sportKey: "carrom",
    ruleKey: "derived.carromGame",
    event: ev("carrom.board.summary", { side: 1 }, { carromGame: { game: 1, result: 1, score: [14, 25], games: [0, 1], matchOver: false } }),
  },
  {
    id: "carrom-foul",
    sportKey: "carrom",
    ruleKey: "carrom.game.adjust",
    event: ev("carrom.game.adjust", { side: 0, delta: 2, reason: "foul", offender: 1, person: person("Dev Raghunathan") }),
  },
  {
    id: "generic-score",
    sportKey: "generic",
    ruleKey: "generic.score",
    event: ev("generic.score", { side: 1, points: 2, person: person("Ngozi Adeyemi") }),
  },
];

/**
 * Groups 1-2 G7 — the match STATES a group 1/2 design draws that no moment, card or snapshot kind names. Each is one cell in the live scene,
 * the sport's own snapshot at that state (`galleryStateSnapshots`: the engine's events folded through the loader's own projection, never a typed
 * payload). The kinds:
 *  - `interval`            the match AT one engine break kind its design cards (`SportDesign.breakCards`) — the clock cell's HT / END Q1
 *                          word, the set box between games — with no card over it; one per kind per sport, DERIVED from the design;
 *  - `shootout-*`          the shoot-out running, in sudden death and decided, for a design that cards `shootout_break` (the design's own
 *                          declaration that its sport has one);
 *  - `suspension`          hockey's suspension countdowns under the bug; `power-play` ice hockey's strength and countdown;
 *  - `tiebreak`, `deuce`, `advantage`  tennis's orange tie-break tab, the 40-40 level and the engine's `Ad` cell;
 *  - `match-won`           MATCH WON over a decided match the HOME side won; `match-won-away` the AWAY side's win (the sets tally and the
 *                          score read winner first); `match-won-shootout` a shoot-out win with the PENS tally.
 *  - group 3 (H12)         `black-home` Black on the home board; `method-decisive` / `method-drawn` a game ended by the first method of the engine's own
 *                          decisive / drawn list, `method-none` a win recorded with no method; `tiebreak-pending` / `tiebreak-decided` a drawn game owing, then settled by, the tie-break;
 *                          `extra-board` carrom's board past the cap; `tally` generic's running score; `win-loss` / `win-loss-decided` its win/loss
 *                          fixture in play and decided.
 * `gallery-matrix.test.ts` holds this table to the registry's declarations (every design's break kinds, shoot-out, suspension and power-play
 * ledgers) and `gallery-snapshots.test.ts` holds each snapshot to the state it names.
 */
export const GALLERY_STATE_KINDS = [
  "interval",
  "shootout-running",
  "shootout-sudden-death",
  "shootout-decided",
  "suspension",
  "power-play",
  "tiebreak",
  "deuce",
  "advantage",
  "match-won",
  "match-won-away",
  "match-won-shootout",
  "draw",
  "credited",
  // Group 3 H12 - the "other" design's own states: chess's pairing colour, the method families and the tie-break; carrom's extra board; generic's
  // running tally and its win/loss lines.
  "black-home",
  "method-decisive",
  "method-drawn",
  "method-none",
  "tiebreak-pending",
  "tiebreak-decided",
  "extra-board",
  "tally",
  "win-loss",
  "win-loss-decided",
] as const;
export type GalleryStateKind = (typeof GALLERY_STATE_KINDS)[number];

export interface StateSample {
  id: string;
  sportKey: string;
  kind: GalleryStateKind;
  /** `interval` only: the engine break kind the match stands at. */
  breakKind?: string;
}

/** The sports of the groups 1-2 designs — the two designs' own tables' keys (group 3's carrom cards breaks too, but it is a group 3 sport: `GROUP3_SPORTS`). */
export const GROUP12_SPORTS: readonly string[] = [...Object.keys(CLOCK_GOAL_BREAK_CARDS), ...Object.keys(SET_BREAK_CARDS)];

/** Group 3 H12: the sports of the "other" design (chess is the engine's `boardgame`). Held to the registry by `gallery-matrix.test.ts` - a sport the design
 *  adds that is not listed here reds there, never goes undrawn. Carrom's break kinds (H9: `OTHER_BREAK_CARDS`) ride the same break axis as groups 1-2's, so its card,
 *  interval and sponsor-at-break cells follow from the design's own `breakCards`. */
export const GROUP3_SPORTS: readonly string[] = ["boardgame", "carrom", "generic"];

const stateOf = (sportKey: string, kind: Exclude<GalleryStateKind, "interval">): StateSample => ({ id: `${sportKey}-${kind}`, sportKey, kind });

/** Every state sample: the group 1 sports' shoot-out and MATCH WON states, hockey's suspensions and ice hockey's power play, tennis's three level
 *  states and every set sport's MATCH WON — plus one `interval` per carded break kind per sport, derived from the designs' own tables. */
export const GALLERY_STATE_SAMPLES: readonly StateSample[] = [
  ...Object.keys(CLOCK_GOAL_BREAK_CARDS).flatMap((sport) => [
    stateOf(sport, "shootout-running"),
    stateOf(sport, "shootout-sudden-death"),
    stateOf(sport, "shootout-decided"),
    stateOf(sport, "match-won"),
    stateOf(sport, "match-won-away"),
    stateOf(sport, "match-won-shootout"),
  ]),
  // A level result is a Result card for the sports whose league play can end level (football, hockey; ice hockey plays on to a winner), and
  // every group 1/2 sport can be CREDITED after play (a walkover mid-match: the card states the award in a sentence, never a score).
  stateOf("football", "draw"),
  stateOf("hockey", "draw"),
  ...GROUP12_SPORTS.map((sport) => stateOf(sport, "credited")),
  stateOf("hockey", "suspension"),
  stateOf("icehockey", "power-play"),
  stateOf("tennis", "tiebreak"),
  stateOf("tennis", "deuce"),
  stateOf("tennis", "advantage"),
  ...Object.keys(SET_BREAK_CARDS).flatMap((sport) => [stateOf(sport, "match-won"), stateOf(sport, "match-won-away")]),
  // Group 3 H12: every sport of the "other" design can end level (chess by agreement, carrom under the tie-board draw rule, generic's score variant) and be credited
  // after play; carrom and generic stage MATCH WON (chess does not: `outcomeMoments: []`, C2).
  ...GROUP3_SPORTS.flatMap((sport) => [stateOf(sport, "draw"), stateOf(sport, "credited")]),
  ...["carrom", "generic"].flatMap((sport) => [stateOf(sport, "match-won"), stateOf(sport, "match-won-away")]),
  ...(["black-home", "method-decisive", "method-drawn", "method-none", "tiebreak-pending", "tiebreak-decided"] as const).map((kind) => stateOf("boardgame", kind)),
  stateOf("carrom", "extra-board"),
  ...(["tally", "win-loss", "win-loss-decided"] as const).map((kind) => stateOf("generic", kind)),
  ...Object.entries(BREAK_KINDS_BY_SPORT).flatMap(([sportKey, kinds]) =>
    kinds.map((breakKind): StateSample => ({ id: intervalSampleId(sportKey, breakKind), sportKey, kind: "interval", breakKind })),
  ),
];

/** Does `def` draw this state? A cell exists only where the sport's design declares what the state is: the break kind it cards, the shoot-out
 *  break it cards, the MATCH WON it stages. A design that stops declaring it loses the cell, never keeps a blank one. */
export function designDrawsState(def: GalleryDesign, sample: StateSample): boolean {
  switch (sample.kind) {
    case "interval":
      return sample.breakKind !== undefined && def.breakCards.includes(sample.breakKind);
    case "shootout-running":
    case "shootout-sudden-death":
    case "shootout-decided":
      return def.breakCards.includes("shootout_break");
    case "match-won":
    case "match-won-away":
      return def.outcomeMoments.includes("matchWon");
    case "match-won-shootout":
      return def.outcomeMoments.includes("matchWon") && def.breakCards.includes("shootout_break");
    case "suspension":
    case "power-play":
    case "tiebreak":
    case "deuce":
    case "advantage":
    case "draw":
    case "credited":
    case "black-home":
    case "method-decisive":
    case "method-drawn":
    case "method-none":
    case "tiebreak-pending":
    case "tiebreak-decided":
    case "extra-board":
    case "tally":
    case "win-loss":
    case "win-loss-decided":
      return true;
  }
}

/** The snapshot kind a state cell reports (`data-snapshot`): the decided states draw the Result card under their slab or tracker, as on air. */
export const stateSnapshotKind = (kind: GalleryStateKind): GallerySnapshotKind =>
  kind === "match-won" ||
  kind === "match-won-away" ||
  kind === "match-won-shootout" ||
  kind === "shootout-decided" ||
  kind === "draw" ||
  kind === "credited" ||
  kind === "method-decisive" ||
  kind === "method-drawn" ||
  kind === "method-none" ||
  kind === "tiebreak-decided" ||
  kind === "win-loss-decided"
    ? "ended"
    : "live";

/**
 * Groups 1-2 G7 — the sides a cell draws instead of the gallery's two (`OverlaySideInput`, the page doors' own shape): the long names (R23), the
 * labels the box and the bug read (R51: the name itself up to 8 code points, a code for a longer one, an individual's masked "ARUN K.", a
 * pair's "O/P"). Applicability is per sport (`sports`); `gallery-matrix.test.ts` holds the person and pair lists to the engine's entrant kinds.
 */
export const GALLERY_SIDE_VARIANT_IDS = ["long-names", "label-8cp", "label-code", "masked-youth", "label-pair"] as const;
export type GallerySideVariantId = (typeof GALLERY_SIDE_VARIANT_IDS)[number];

export interface SideVariant {
  id: GallerySideVariantId;
  sports: readonly string[];
  sides: readonly [OverlaySideInput, OverlaySideInput];
}

/** The groups 1-3 sports that play individuals (the engine's entrant kinds include `individual`), and pairs (`pair`): held to the engine in the test. */
export const GALLERY_INDIVIDUAL_SPORTS: readonly string[] = ["tennis", "badminton", "tabletennis", ...GROUP3_SPORTS];
export const GALLERY_PAIR_SPORTS: readonly string[] = ["tennis", "badminton", "tabletennis", "volleyball", "carrom", "generic"];
/** The sports a side variant that every sport takes is drawn for: groups 1-2 and (H12) the "other" design's. */
const SIDED_SPORTS: readonly string[] = [...GROUP12_SPORTS, ...GROUP3_SPORTS];

export const GALLERY_SIDE_VARIANTS: readonly SideVariant[] = [
  {
    id: "long-names",
    sports: SIDED_SPORTS,
    sides: [
      { id: "home", name: "Royal Winchester University Athletic Club II", kind: "team", masked: false },
      { id: "away", name: "Northern Counties Harriers Academy", kind: "team", masked: false },
    ],
  },
  {
    id: "label-8cp",
    sports: SIDED_SPORTS,
    sides: [
      { id: "home", name: "Hawthorn", kind: "team", short: "HAWTHORN", masked: false },
      { id: "away", name: "Kestrels", kind: "team", short: "KESTRELS", masked: false },
    ],
  },
  {
    id: "label-code",
    sports: SIDED_SPORTS,
    sides: [
      { id: "home", name: "Alexandra Athletic", kind: "team", short: "ALE", masked: false },
      { id: "away", name: "Beaumont United", kind: "team", short: "BEA", masked: false },
    ],
  },
  {
    id: "masked-youth",
    sports: GALLERY_INDIVIDUAL_SPORTS,
    sides: [
      { id: "home", name: "Arun K.", kind: "person", short: "ARUN K.", masked: true },
      { id: "away", name: "Priya S.", kind: "person", short: "PRIYA S.", masked: true },
    ],
  },
  {
    id: "label-pair",
    sports: GALLERY_PAIR_SPORTS,
    sides: [
      { id: "home", name: "Okonkwo / Penn", kind: "pair", short: "O/P", masked: false },
      { id: "away", name: "Varga / Lindqvist", kind: "pair", short: "V/L", masked: false },
    ],
  },
];

/** A Result-card variant other than "decided by play" (void, walkover, abandoned, …; review m11). */
export interface ResultVariant {
  status: string;
  sportKey: string;
}

/** The sports result variants are drawn for: cricket (the longest card text), badminton, and (groups 1-2 G7) every sport of the two new designs —
 *  each design lays the Result card out in its own boxes. The group 1/2 sports are the designs' own table keys, so a sport added to a design is
 *  drawn here without an edit. Group 3 H12 adds the "other" design's three sports (`GROUP3_SPORTS`), whose Result card, Stream ended and no-result screens are H11's. */
export const GALLERY_RESULT_VARIANT_SPORTS: readonly string[] = ["cricket", "badminton", ...GROUP12_SPORTS.filter((k) => k !== "badminton"), ...GROUP3_SPORTS];

/** R4 S7: the sports carousel cells are drawn for — the card layout is sport-agnostic apart from the palette, which the sponsor slot cells already
 *  sweep across every sport; each DESIGN has its own banner slot, so G7 adds one sport of each new design (football: clock-and-goal, tennis: set). */
export const GALLERY_CAROUSEL_SPORTS: readonly string[] = ["cricket", "badminton", "football", "tennis"];

export interface GalleryCell {
  key: string;
  designId: string;
  sportKey: string;
  scene: SceneId;
  snapshot: GallerySnapshotKind;
  momentSampleId: string | null;
  resultStatus: string | null;
  /** R4 S7: a sponsor card pinned in this slot (scene "live", snapshot "live"); null otherwise. */
  sponsorSlot: SponsorStyle | null;
  /** R4 S7: WHICH gallery card a sponsor cell pins (`GALLERY_SPONSOR_CARDS`); null on every other cell. */
  sponsorCard: string | null;
  /** R4 S7: the scene carousel's cell (a carousel scene, its cards and no airing). */
  carousel: boolean;
  /** T8: a break or opener card pinned over the live scene (`GALLERY_CARD_SAMPLES` by id); null otherwise. */
  cardSampleId: string | null;
  /** T8: the title sponsor's "presented by" lockup on its own (scene "live", snapshot "live", a plan with no airing). */
  lockup: boolean;
  /** Groups 1-2 G7: a match state of the sport's design (`GALLERY_STATE_SAMPLES` by id) drawn in the live scene; null otherwise. */
  stateSampleId: string | null;
  /** Groups 1-2 G7: the sides this cell draws instead of the gallery's two (`GALLERY_SIDE_VARIANTS` by id); null otherwise. */
  sideVariant: GallerySideVariantId | null;
  /** Groups 1-2 G7: a sponsor of this TIER aired at the sport's own break `sponsorBreakKind` (the design's `breakCards`), in the look its tier gives —
   *  the title tier's banner carries its break caption (C12). Both null on every other cell; `sponsorSlot` stays null so the slot sweep never reads it. */
  sponsorTier: SponsorTier | null;
  sponsorBreakKind: string | null;
}

/** Fix round 2: the gallery card whose name is too long for any slot — the ellipsis's and the clamp's witness. */
export const GALLERY_SPONSOR_WITNESS_ID = "gallery-card-witness";

/** R4 S7: the gallery's sponsor cards. The title carries the brief's realistic 43-character name, a logo and a short code
 *  — every part of the card's face at its longest; the gold has neither logo nor code (the monogram, no link). */
export const GALLERY_SPONSOR_CARDS: readonly SponsorCard[] = [
  {
    id: "gallery-card-title",
    sponsorId: "gallery-sponsor-title",
    name: "Northbridge Athletic Football & Social Club",
    logoUrl: `data:image/svg+xml,${encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='12' fill='#16365c'/><path d='M14 46 32 14l18 32z' fill='#f2b705'/></svg>",
    )}`,
    tier: "title",
    onStream: true,
    shortCode: "NB7K",
  },
  { id: "gallery-card-gold", sponsorId: "gallery-sponsor-gold", name: "Harbourside Building Supplies", logoUrl: null, tier: "gold", onStream: true },
  // Fix round 2: the CUT witness. The 43-character name fits whole on every slot (758 px of Barlow Condensed Bold at
  // 48 px in the lower third's 816 px text column; two lines in the banner's 480), so the ellipsis and the clamp need a
  // name that cannot fit: the longest an organiser can enter (`CreateSponsor.name`, 80 characters) — 1448 px, so one
  // line overflows the lower third and the banner wraps to four lines against its two. Every face part at its longest:
  // a logo and an 8-character code. `sponsor-card.test.tsx` derives both claims from the font and the declared slots.
  {
    id: GALLERY_SPONSOR_WITNESS_ID,
    sponsorId: "gallery-sponsor-witness",
    name: "The Northbridge and District Amateur Football, Cricket, Hockey and Bowling Trust",
    logoUrl: `data:image/svg+xml,${encodeURIComponent(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='12' fill='#1f4d2b'/><circle cx='32' cy='32' r='16' fill='#f2f2f2'/></svg>",
    )}`,
    tier: "silver",
    onStream: true,
    shortCode: "WTN8X3QR",
  },
];

/** Fix round 1 (m3) and round 2: the sports whose sponsor cells pin EVERY gallery card, not only the title — the gold
 *  card's plain face (no logo, so the monogram; no short code, so no link) and the witness's cut name — the result
 *  variants' pair. */
export const GALLERY_SPONSOR_FACE_SPORTS: readonly string[] = ["cricket", "badminton"];

/** The REAL planner's plan for a gallery sponsor cell: one minor break at the sample seq (41) aired by `cardId`
 *  (default: the title, the first gallery card), the only card ticked, in the slot's look. Since per-sport overlay T4 the
 *  look is the card's TIER (`SPONSOR_STYLE_BY_TIER`), so the cell's card carries the first tier that airs in `style` —
 *  its face (name, logo, link) is the gallery card's own — and the airing is exactly what a broadcast would draw there.
 *  `null` style: the carousel's plan — every card, no airing. Refuses by name when the planner plans otherwise.
 *  `cards` (per-sport overlay T7, m6-6): the cards the plan is made of and `cardId` is found among — the gallery's own by
 *  default, or the Overlay preview card's (a club's SAMPLE sponsors, an org's real ones).
 *  `at` (groups 1-2 G7): the card's TIER (default: the first that airs in `style`; refused when its look is another) and the
 *  break the airing is at (default: an over's end) — a group 1/2 sport's own break kind, so the title banner's caption
 *  (C12, read off the airing's moment id) and each tier's look at a carded break are what a broadcast would draw. The break's SIZE is not
 *  an input: it moves only the hold and the airing's source, which no static cell draws. */
export function gallerySponsorPlan(
  style: SponsorStyle | null,
  cardId: string = GALLERY_SPONSOR_CARDS[0]!.id,
  cards: readonly SponsorCard[] = GALLERY_SPONSOR_CARDS,
  at: { tier?: SponsorTier; breakKind?: string } = {},
): SponsorPlan {
  const tier = style === null ? undefined : (at.tier ?? SPONSOR_TIERS.find((t) => SPONSOR_STYLE_BY_TIER[t] === style));
  if (style !== null && (tier === undefined || SPONSOR_STYLE_BY_TIER[tier] !== style)) throw new Error(`overlay gallery: no tier airs in ${style}`);
  const face = cards.find((c) => c.id === cardId);
  if (face === undefined) throw new Error(`overlay gallery: no gallery card ${cardId}`);
  const plan = planSponsors({
    breaks: tier === undefined ? [] : [{ seq: 41, at: AT, kind: at.breakKind ?? "over_end", size: "minor" }],
    windowSeqs: tier === undefined ? [] : [41],
    settings: { enabled: true, frequency: "busy" },
    cards: tier === undefined ? cards : [{ ...face, tier }],
    assignedCards: [],
    assigned: [],
    operatorLog: [],
    nextPosition: 0,
    titleCursor: 0,
    now: Date.parse(AT) + 1_000,
    complete: true,
  }).plan;
  if (plan === null || plan.airings.length !== (tier === undefined ? 0 : 1)) {
    throw new Error(`overlay gallery: the planner planned ${plan?.airings.length ?? "no plan"} airing(s) for ${String(style)}`);
  }
  if (tier !== undefined && (plan.airings[0]!.cardId !== cardId || plan.airings[0]!.style !== style)) {
    throw new Error(`overlay gallery: no gallery card ${cardId} aired in ${String(style)}`);
  }
  return plan;
}

/** A cell with no kind of its own: every field a kind sets is off. Each push below names only what makes its cell what it is. */
const PLAIN_FIELDS = {
  momentSampleId: null,
  resultStatus: null,
  sponsorSlot: null,
  sponsorCard: null,
  carousel: false,
  cardSampleId: null,
  lockup: false,
  stateSampleId: null,
  sideVariant: null,
  sponsorTier: null,
  sponsorBreakKind: null,
} as const satisfies Omit<GalleryCell, "key" | "designId" | "sportKey" | "scene" | "snapshot">;

/**
 * One design per sport (per-sport overlay T1): `designOf(sport)`.
 * Plain cells: sport × scene × snapshot kind.
 * Moment cells: the sample's sport × sample × every scene whose `momentsFire` is true (snapshot "live"; decision 8).
 * A scene with `momentsFire: false` gets none.
 * Variant cells: the variant's sport × variant (scene "live", snapshot "ended").
 * Sponsor cells (R4 S7, spec 2026-10-27 §3.5; T8): sport × EVERY sponsor look (`SPONSOR_STYLES`, the one list — banner,
 * lower third and the partner's chip; every design declares a slot per look) (scene "live", snapshot "live"), pinning the
 * title card's full face; for `faceSports`, one more cell per look per other gallery card: the gold's plain face (no
 * logo, no link; fix round 1, m3) and the witness's cut name (fix round 2).
 * Lockup cells (T8): sport × the title sponsor's lockup alone (scene "live", snapshot "live").
 * Card cells (T8): a card sample's sport × sample, for the cards that sport's design DRAWS (`draws`), scene "live"; a break
 * card (groups 1-2 G7) one per engine break kind the design cards (`breakCards`) — a kind the design leaves out has no cell.
 * State cells (groups 1-2 G7): a state sample's sport × sample, where the design declares the state (`designDrawsState`), scene "live".
 * Side-variant cells (G7): a variant's sport × variant, the sport's live snapshot drawn over the variant's sides.
 * Carousel cells (R4 S7): a carousel sport × each scene in `scenes` that carries the carousel
 * (`SPONSOR_CAROUSEL_SCENES`); Starting soon reads the warming snapshot, any other the live one.
 */
export function galleryMatrix(
  designOf: (sportKey: string) => GalleryDesign,
  sports: readonly string[],
  scenes: readonly OverlaySceneDef[],
  samples: readonly MomentSample[],
  variants: readonly ResultVariant[],
  carouselSports: readonly string[],
  faceSports: readonly string[] = [],
  cardSamples: readonly CardSample[] = [],
  stateSamples: readonly StateSample[] = [],
  sideVariants: readonly SideVariant[] = [],
  sponsorTiers: readonly SponsorTier[] = [],
): GalleryCell[] {
  const cells: GalleryCell[] = [];
  // `scene.id` is a SceneId for every shipped scene; a test may pass its own scene list to prove the momentsFire rule,
  // and those cells are never rendered.
  const sceneId = (scene: OverlaySceneDef) => scene.id as SceneId;
  for (const sportKey of sports) {
    {
      const def = designOf(sportKey);
      for (const scene of scenes) {
        for (const snapshot of GALLERY_SNAPSHOT_KINDS) {
          cells.push({
            ...PLAIN_FIELDS,
            key: `${def.id}|${sportKey}|${scene.id}|${snapshot}`,
            designId: def.id,
            sportKey,
            scene: sceneId(scene),
            snapshot,
          });
        }
      }
      cells.push({ ...PLAIN_FIELDS, key: `${def.id}|${sportKey}|live|lockup`, designId: def.id, sportKey, scene: "live", snapshot: "live", lockup: true });
      for (const sample of cardSamples) {
        if (sample.sportKey !== sportKey || !def.draws.includes(sample.kind)) continue;
        // G7: a break card is one cell per break kind, and only for a kind the design still cards.
        if (sample.breakKind !== undefined && !def.breakCards.includes(sample.breakKind)) continue;
        cells.push({
          ...PLAIN_FIELDS,
          key: `${def.id}|${sportKey}|live|card|${sample.kind}${sample.breakKind === undefined ? "" : `|${sample.breakKind}`}`,
          designId: def.id,
          sportKey,
          scene: "live",
          snapshot: "live",
          cardSampleId: sample.id,
        });
      }
      for (const sample of stateSamples) {
        if (sample.sportKey !== sportKey || !designDrawsState(def, sample)) continue;
        cells.push({
          ...PLAIN_FIELDS,
          key: `${def.id}|${sportKey}|live|state|${sample.kind}${sample.breakKind === undefined ? "" : `|${sample.breakKind}`}`,
          designId: def.id,
          sportKey,
          scene: "live",
          snapshot: stateSnapshotKind(sample.kind),
          stateSampleId: sample.id,
        });
      }
      for (const variant of sideVariants) {
        if (!variant.sports.includes(sportKey)) continue;
        cells.push({
          ...PLAIN_FIELDS,
          key: `${def.id}|${sportKey}|live|sides|${variant.id}`,
          designId: def.id,
          sportKey,
          scene: "live",
          snapshot: "live",
          sideVariant: variant.id,
        });
      }
      // G7: every tier's sponsor at every break the design cards — the look its tier gives and, for the title, the break's caption.
      for (const tier of sponsorTiers) {
        for (const breakKind of def.breakCards) {
          cells.push({
            ...PLAIN_FIELDS,
            key: `${def.id}|${sportKey}|live|sponsor-break|${tier}|${breakKind}`,
            designId: def.id,
            sportKey,
            scene: "live",
            snapshot: "live",
            sponsorTier: tier,
            sponsorBreakKind: breakKind,
          });
        }
      }
      for (const slot of SPONSOR_STYLES) {
        const faces = (faceSports as readonly string[]).includes(sportKey) ? GALLERY_SPONSOR_CARDS : [GALLERY_SPONSOR_CARDS[0]!];
        for (const [i, face] of faces.entries()) {
          cells.push({
            ...PLAIN_FIELDS,
            key: `${def.id}|${sportKey}|live|sponsor|${slot}${i === 0 ? "" : `|${face.tier}`}`,
            designId: def.id,
            sportKey,
            scene: "live",
            snapshot: "live",
            sponsorSlot: slot,
            sponsorCard: face.id,
          });
        }
      }
    }
  }
  for (const sample of samples) {
    {
      const def = designOf(sample.sportKey);
      for (const scene of scenes) {
        if (!scene.momentsFire) continue;
        cells.push({
          ...PLAIN_FIELDS,
          key: `${def.id}|${sample.sportKey}|${scene.id}|moment|${sample.id}`,
          designId: def.id,
          sportKey: sample.sportKey,
          scene: sceneId(scene),
          snapshot: "live",
          momentSampleId: sample.id,
        });
      }
    }
  }
  for (const variant of variants) {
    {
      const def = designOf(variant.sportKey);
      cells.push({
        ...PLAIN_FIELDS,
        key: `${def.id}|${variant.sportKey}|live|result|${variant.status}`,
        designId: def.id,
        sportKey: variant.sportKey,
        scene: "live",
        snapshot: "ended",
        resultStatus: variant.status,
      });
    }
  }
  for (const sportKey of carouselSports) {
    {
      const def = designOf(sportKey);
      for (const scene of scenes) {
        if (!SPONSOR_CAROUSEL_SCENES.includes(sceneId(scene))) continue;
        cells.push({
          ...PLAIN_FIELDS,
          key: `${def.id}|${sportKey}|${scene.id}|carousel`,
          designId: def.id,
          sportKey,
          scene: sceneId(scene),
          snapshot: scene.id === "starting" ? "warming" : "live",
          carousel: true,
        });
      }
    }
  }
  return cells;
}

/** The gallery's ONE cell source (review I3): `galleryMatrix` over the shipped sports, scenes and samples. The page
 *  calls it with `designFor`, and the extensibility test with a probe lookup. */
export function galleryCells(designOf: (sportKey: string) => GalleryDesign, variants: readonly ResultVariant[]): GalleryCell[] {
  return galleryMatrix(
    designOf,
    OVERLAY_SPORT_KEYS,
    OVERLAY_SCENES,
    GALLERY_MOMENT_SAMPLES,
    variants,
    GALLERY_CAROUSEL_SPORTS,
    GALLERY_SPONSOR_FACE_SPORTS,
    GALLERY_CARD_SAMPLES,
    GALLERY_STATE_SAMPLES,
    GALLERY_SIDE_VARIANTS,
    SPONSOR_TIERS,
  );
}
