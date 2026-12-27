// Fix round N1 — the PUBLIC text for a side still waiting on a match.
//
// A slot fed by an earlier match stores `{ key: "slot.winner_match" |
// "slot.loser_match", params: { round, seq } }`: the FEEDER's `round_no` and
// `seq_in_round` (`usecases/stages/generate-tx.ts`, `matchSlotLabel`). `resolveSlotLabel`
// (`lib/slot-label.ts`) renders that as "Winner of R3·2" — `matchRef`, the
// organiser schedule board's short code, which the board depends on and which
// means nothing on a public page. A spectator reading a Semi-finals card under
// a rail that says "Quarter-finals" saw "Winner of R3·2".
//
// So the public surfaces (the hub's cards and Draw nodes, the match centre)
// name the feeder's ROUND the way the Knockout rail names it, plus the match's
// place in that round: "Winner of Quarter-finals, match 2". Both come from here
// so the two builders cannot word it differently, and the round name comes from
// `fixtureRoundLabel` — the one namer the hub also labels every round with, so
// a slot's round and the rail chip above it are the same string.
//
// When the feeder's round holds ONE match the number says nothing, so the
// sentence names the round alone: "Winner of Grand final" (N1 fix round 1, M2).
//
// Every public caller builds its names through `publicRoundNamer` below, so the
// ranking, the round name and the one-match count are computed one way:
//   - the competition hub (`competition-hub.ts`);
//   - the match centre (`match-centre-load.ts`);
//   - the division calendar feed (`[divisionSlug]/calendar.ics/route.ts`);
//   - the embed widgets, schedule AND bracket (`embed/divisions/[id]/[widget]/page.tsx`);
//   - the public division page, its bracket AND its schedule tab (`[divisionSlug]/page.tsx`);
//   - the public kiosk's fixtures and bracket slides (`server/slideshow-data.ts`,
//     `buildPublicDivisionSlides`, behind both `/present` pages).
//
// A seat with NO stored label is the other half of this (2026-09-21). A
// `timing: "setup"` progression bracket leaves a sibling-fed seat's
// `*_slot_label` null on purpose, so `slot()` above had nothing to read and a
// spectator got "TBD" on the same match an organiser saw as "Winner of R1·1".
// `seat()` consults the fixture's FEED EDGES in that case, through the SAME
// `seatLabel` precedence the organiser surfaces use — so the two sides share
// the rule and differ only in vocabulary, which is the intended split.
//
// Pure: no `server-only`, no database. The callers own the reads.
import { resolveSlotLabel, type SlotLabelLookup } from "@/lib/slot-label";
// `lib/schedule-board.ts` is isomorphic by design (its own header: "used by
// the server page (feed labels) and the client board"). Sharing it here is
// what makes the public seat rule the SAME rule the organiser surfaces use —
// a second implementation is how the two sides drifted in the first place.
import { feedLabels, seatLabel, type FeedRow } from "@/lib/schedule-board";
import { laneRoundRank, roundRoleFor, roundRoleLabel, roundRoleShort, type LaneRoundFixture } from "@/lib/round-role-label";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import type { SlotLabel } from "@/server/usecases/stage-seeding";

/** The fields a fixture's round ROLE is read from. `PublicFixture` declares the
 *  flags optional, so they are coerced here rather than at every caller. */
export interface RoundRoleFixture {
  round_no: number;
  lane?: "WB" | "LB" | "GF" | null;
  is_final?: boolean | null;
  third_place?: boolean | null;
  conditional?: boolean | null;
  /** The generator's stable id ("pp-q1", "pp-elim"): the only thing that tells
   *  a page playoff's Qualifier 1 from its Eliminator (fix round 1, M3). */
  ext_key?: string | null;
}

/**
 * A fixture's round name — "Quarter-finals", "Losers' round 2", "Round 3" —
 * ranked within `laneRows`, which MUST be the fixture's own stage.
 *
 * `roundRoleFor` answers for EVERY stage kind (a non-bracket stage's rounds
 * come back as `plain_round`), so there is no bracket-kind guard. But its rank
 * filters by LANE only, and `lane` is null for a league AND for a
 * single-elimination bracket: pool two stages and a knockout final in a
 * division whose league ran more rounds reads "Semi-finals". Stage scoping is
 * the caller's job, and both callers do it.
 */
export function fixtureRoundLabel(
  ui: SlotLabelLookup,
  laneRows: readonly LaneRoundFixture[],
  fixture: RoundRoleFixture,
  stageKind: string,
): string {
  // A ladder's round_no counts its challenges, one match each: "Round 7" would name nothing a spectator knows (W7b T7).
  if (stageKind === "ladder") return ui("schedule.challenge");
  return roundRoleLabel(
    ui,
    roundRoleFor(
      laneRows,
      {
        round_no: fixture.round_no,
        lane: fixture.lane ?? null,
        is_final: fixture.is_final === true,
        third_place: fixture.third_place === true,
        conditional: fixture.conditional === true,
      },
      stageKind,
      fixture.ext_key ?? null,
    ),
  );
}

/**
 * `(round, seq)` → the fixture at that place in ONE stage's rows. The pair
 * names exactly one fixture of a stage: `bracketToGen` offsets `round_no` per
 * lane (losers' past winners', grand final past both) and counts
 * `seq_in_round` per (lane, round) — which is also why the bronze match, sharing
 * the final's round, is its seq 2.
 */
export function stageFixtureAt<T extends { round_no: number; seq_in_round: number }>(
  stageRows: readonly T[],
): (round: number, seq: number) => T | undefined {
  const at = new Map(stageRows.map((f) => [`${f.round_no}:${f.seq_in_round}`, f]));
  return (round, seq) => at.get(`${round}:${seq}`);
}

export type FeederPhraseKey =
  | "knockout.feederWinner"
  | "knockout.feederLoser"
  | "knockout.feederWinnerOnly"
  | "knockout.feederLoserOnly";

/** The feeder match's round, as a waiting side names it: the rail's round name,
 *  and how many matches that round holds. */
export interface FeederRound {
  name: string;
  matches: number;
}

/**
 * An unfilled side's public text.
 *
 * A feeder label whose `{round, seq}` names a match of the side's stage reads
 * that match's round name plus its place in the round — "Winner of
 * Quarter-finals, match 2" — or, when the round holds ONE match, the round name
 * alone: "Winner of Grand final". Anything else keeps exactly today's text
 * (`resolveSlotLabel`, "TBD" fallback): a group-finish label, a bye, no label at
 * all — and a feeder label that maps to no match, so a stale reference never
 * renders a sentence with a hole in it.
 *
 * `roundOf` returns the round of the stage's match at `(round, seq)`, or null
 * when there is none.
 */
export function publicSlotLabel(
  label: SlotLabel | null,
  ui: SlotLabelLookup,
  phrase: (key: FeederPhraseKey, vars: Record<string, string | number>) => string,
  roundOf: (round: number, seq: number) => FeederRound | null,
): string {
  const winner = label?.key === "slot.winner_match";
  if (label !== null && (winner || label.key === "slot.loser_match")) {
    const seq = Number(label.params.seq);
    const round = roundOf(Number(label.params.round), seq);
    if (round !== null) {
      return round.matches === 1
        ? phrase(winner ? "knockout.feederWinnerOnly" : "knockout.feederLoserOnly", { round: round.name })
        : phrase(winner ? "knockout.feederWinner" : "knockout.feederLoser", { round: round.name, seq });
    }
  }
  return resolveSlotLabel(label, ui, "schedule.tbd");
}

/** A fixture as `publicRoundNamer` reads it: its stage, its place in its round,
 *  and the flags its round's role is read from. */
export interface NamedFixture extends RoundRoleFixture {
  id: string;
  stage_id: string;
  seq_in_round: number;
  /** The bracket feed edges, when the caller's read selects them. Optional
   *  because several public reads predate them; a caller that omits them gets
   *  exactly today's behaviour (`seat()` falls back to the stored label), so
   *  adding this is additive rather than a cutover. */
  winner_to_fixture?: string | null;
  winner_to_slot?: number | null;
  loser_to_fixture?: string | null;
  loser_to_slot?: number | null;
}

export interface PublicRoundNamer {
  /** The fixture's round name, the text the Knockout rail shows for its round;
   *  null when the fixture's stage is unknown. */
  roundLabel(fixtureId: string): string | null;
  /** What heads the group of matches the schedule's round view puts this one in: its round's name ("Round {n}" when its stage is unknown); a
   *  ladder's matches share one group, "Challenges". */
  roundHeading(fixture: { id: string; stage_id: string; round_no: number }): string;
  /** An unfilled side's text, its feeder looked up in `stageId`: the side's OWN
   *  stage, because a league's round 1 match 2 and a knockout's share a
   *  `{round, seq}`.
   *
   *  Reads the STORED label only. Prefer `seat()` — a seat that a sibling
   *  feeds may have no stored label at all, and this returns "TBD" for it. */
  slot(stageId: string, label: SlotLabel | null): string;
  /**
   * One SEAT's public text — the same thing `slot()` returns, except that a
   * seat with no stored label falls back to what its FEED EDGES say.
   *
   * The precedence is `lib/schedule-board.ts`'s `seatLabel`, shared with the
   * draw list, the bracket tree and the schedule board, so a spectator and an
   * organiser cannot be looking at two different rules. What differs is the
   * VOCABULARY, not the rule: the organiser's resolver renders
   * `slot.winner_match` as "Winner of R1·1" (the board's short code) and this
   * one renders it as "Winner of Semi-finals, match 1" (the rail's round
   * name). Both read the SAME `{round, seq}`.
   *
   * A fixture id this namer does not know falls back to the stored label
   * alone, which is exactly today's behaviour.
   */
  seat(fixtureId: string, seat: "home" | "away", stored: SlotLabel | null): string;
  /**
   * The same resolution as `seat()`, stopping one step earlier: the SlotLabel
   * a seat really has (`stored ?? feed`), or null when it has none.
   *
   * It exists because a caller that owns its own "to be decided" word cannot
   * use `seat()`. `components/public-site/bracket.tsx` is the one: a side with
   * no label at all keeps `bracket.tbd`, which is a DIFFERENT string from the
   * namer's `schedule.tbd` in es, fr and nl ("Por definir" vs "Por confirmar",
   * "À définir" vs "À déterminer", "N.t.b." vs "NNB"). Handing that caller a
   * pre-resolved string would silently retranslate three locales.
   *
   * Same `seatLabel` precedence as `seat()` — literally the same call — so
   * there is one rule here, not two.
   */
  seatLabelOf(fixtureId: string, seat: "home" | "away", stored: SlotLabel | null): SlotLabel | null;
  /**
   * The short form of a seat waiting on a NUMBERED match, in the product's own round codes ("Winner of QF·2"), for a screen
   * too narrow for `seat()`'s sentence: cut, that sentence loses its match number and every waiting side reads the same.
   * Null for any other seat (no feeder, a round of one match, a round with no code).
   */
  short(fixtureId: string, seat: "home" | "away", stored: SlotLabel | null): string | null;
}

/**
 * The one public namer for a set of fixtures — a division's, or one stage's.
 *
 * Each fixture is ranked within its OWN stage. `laneRoundRank` filters by lane
 * only, and `lane` is null for a league AND for a single-elimination bracket,
 * so a list pooled across stages puts a league's rounds and a knockout's in one
 * sorted sequence: a knockout final in a division whose league ran more rounds
 * printed "Semi-finals" (measured, on the ordinary league-then-knockout shape).
 * `fixtureRoundLabel` answers for every stage kind (a non-bracket stage's rounds
 * come back as `plain_round`), so there is no bracket-kind guard here.
 *
 * A feeder's round holds the fixtures of its stage at its `round_no` that carry
 * its round name — the rail's own round — counted from these fixtures, never a
 * table.
 */
export function publicRoundNamer(a: {
  ui: SlotLabelLookup;
  /** The PUBLIC dictionary, in the same locale as `ui`. */
  dict: Dict;
  fixtures: readonly NamedFixture[];
  /** The stage's kind, or undefined for a stage the caller does not know. */
  stageKind: (stageId: string) => string | undefined;
}): PublicRoundNamer {
  const byStage = new Map<string, NamedFixture[]>();
  for (const f of a.fixtures) {
    const rows = byStage.get(f.stage_id) ?? [];
    rows.push(f);
    byStage.set(f.stage_id, rows);
  }

  const nameById = new Map<string, string | null>();
  const matchesInRound = new Map<string, number>();
  const roundKey = (stageId: string, roundNo: number, name: string) => JSON.stringify([stageId, roundNo, name]);
  for (const [stageId, rows] of byStage) {
    const kind = a.stageKind(stageId);
    const laneRows = rows.map((f) => ({ round_no: f.round_no, lane: f.lane ?? null }));
    for (const f of rows) {
      const name = kind === undefined ? null : fixtureRoundLabel(a.ui, laneRows, f, kind);
      nameById.set(f.id, name);
      if (name === null) continue;
      const key = roundKey(stageId, f.round_no, name);
      matchesInRound.set(key, (matchesInRound.get(key) ?? 0) + 1);
    }
  }
  const fixtureAt = new Map([...byStage].map(([stageId, rows]) => [stageId, stageFixtureAt(rows)]));

  // The feed-label map, built ONE STAGE AT A TIME and merged — never over the
  // division's whole list.
  //
  // This is a correctness constraint, not a tidiness one. A feed label is
  // `{round, seq}` and nothing else, and `say` below resolves those numbers
  // inside the SEAT's stage. A cross-stage edge — `wireCrossFeeds`
  // (usecases/stages/) writes them, from a league into a knockout — would
  // hand the seat a `{round, seq}` that means something in the SOURCE stage,
  // and the seat's own stage would then either miss it (falling back to
  // `resolveSlotLabel`, which prints the ORGANISER board's "Winner of R1·1"
  // on a public page) or, worse, find a DIFFERENT fixture sitting at that
  // coordinate and name the wrong match. Both are worse than the "TBD" this
  // branch exists to remove, because neither is visibly wrong.
  //
  // Feeding `feedLabels` one stage's rows at a time makes its own
  // `!byId.has(target)` clause drop every cross-stage edge, so a seat is named
  // only from a feeder whose `{round, seq}` its own stage can resolve. Targets
  // are unique per stage, so merging the per-stage records cannot collide.
  const toFeedRow = (f: NamedFixture): FeedRow => ({
    id: f.id,
    round_no: f.round_no,
    seq_in_round: f.seq_in_round,
    winner_to_fixture: f.winner_to_fixture ?? null,
    winner_to_slot: f.winner_to_slot ?? null,
    loser_to_fixture: f.loser_to_fixture ?? null,
    loser_to_slot: f.loser_to_slot ?? null,
  });
  const feeds: ReturnType<typeof feedLabels> = {};
  for (const rows of byStage.values()) Object.assign(feeds, feedLabels(rows.map(toFeedRow)));
  const stageOf = new Map(a.fixtures.map((f) => [f.id, f.stage_id]));

  const say = (stageId: string, label: SlotLabel | null): string =>
    publicSlotLabel(
      label,
      a.ui,
      (key, vars) => t(a.dict, key, vars),
      (round, seq) => {
        const feeder = fixtureAt.get(stageId)?.(round, seq);
        const name = feeder === undefined ? null : (nameById.get(feeder.id) ?? null);
        if (feeder === undefined || name === null) return null;
        // The feeder is one of the fixtures counted under its own key.
        return { name, matches: matchesInRound.get(roundKey(stageId, feeder.round_no, name)) ?? 1 };
      },
    );

  const seatLabelOf = (fixtureId: string, which: "home" | "away", stored: SlotLabel | null) =>
    seatLabel(stored, feeds[fixtureId], which);

  const short = (fixtureId: string, which: "home" | "away", stored: SlotLabel | null): string | null => {
    const stageId = stageOf.get(fixtureId);
    const label = seatLabelOf(fixtureId, which, stored);
    if (stageId === undefined || label === null || (label.key !== "slot.winner_match" && label.key !== "slot.loser_match")) return null;
    const seq = Number(label.params.seq);
    const feeder = fixtureAt.get(stageId)?.(Number(label.params.round), seq);
    const kind = a.stageKind(stageId);
    const name = feeder === undefined ? null : (nameById.get(feeder.id) ?? null);
    if (feeder === undefined || kind === undefined || name === null) return null;
    // A round of one match has no number to keep.
    if ((matchesInRound.get(roundKey(stageId, feeder.round_no, name)) ?? 1) < 2) return null;
    const laneRows = byStage.get(stageId)!.map((f) => ({ round_no: f.round_no, lane: f.lane ?? null }));
    const role = roundRoleFor(
      laneRows,
      { round_no: feeder.round_no, lane: feeder.lane ?? null, is_final: feeder.is_final === true, third_place: feeder.third_place === true, conditional: feeder.conditional === true },
      kind,
      feeder.ext_key ?? null,
    );
    // The role's own code, with no lane passed: a winners' round reads as its name does (R16, QF), not as the board's WB2.
    const code = roundRoleShort(a.ui, role, { lane: null, roundInLane: laneRoundRank(laneRows, feeder.lane ?? null, feeder.round_no).roundInLane });
    return code === null ? null : a.ui(label.key, { ext: `${code}·${seq}` });
  };

  return {
    roundLabel: (fixtureId) => nameById.get(fixtureId) ?? null,
    roundHeading: (f) =>
      a.stageKind(f.stage_id) === "ladder" ? a.ui("schedule.challenges") : (nameById.get(f.id) ?? a.ui("schedule.round", { n: f.round_no })),
    slot: say,
    seat: (fixtureId, which, stored) => {
      const stageId = stageOf.get(fixtureId);
      if (stageId === undefined) return say("", stored);
      return say(stageId, seatLabelOf(fixtureId, which, stored));
    },
    seatLabelOf,
    short,
  };
}
