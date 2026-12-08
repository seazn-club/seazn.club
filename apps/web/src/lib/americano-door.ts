// W7a app PR A Task 10 (RB7-M5..M8, E1..E3, E5, E6): the mexicano "Draw next round" door, read the same way on both sides of the wire.
//
// `mexicanoDoor` is the ONE reading of whether the next round can be drawn: every fixture of the HIGHEST (current) round is in the one terminal
// set (`roundIsTerminal` over `PAIR_ROUND_TERMINAL_STATUSES`, the set `stageOpenCount`'s americano reading - Finish, auto-advance - reads too),
// so an abandoned or cancelled court of the current round never holds the door shut while Finish is offered. The door reads the current
// round only (M5): a void that reopens a court of an EARLIER round holds Finish (the open count reads every round) but not the door. The server's door
// (`americanoGen` under `requireNextRound`, usecases/stages/generators.ts) refuses with the courts THIS function names, and the stage card
// (`stageActions`' `mexicano` input) disables the button naming the same courts.
//
// The refusals' codes and English sentences live here, beside the door, so the server and the organiser's copy
// (`lib/americano-error.ts`) read one list. The English is for API clients; the organiser reads the code in their own language (RB7-R4).
// No `server-only`: the stage card reads `mexicanoDoor`.
import { HttpError } from "@/lib/errors";
import { roundIsTerminal } from "@/lib/americano-standings";

/** A stage's fixture as the door reads it: its round, its court (`seq_in_round`) and its stored status. */
export interface DoorFixture {
  readonly round_no: number | null;
  readonly seq_in_round: number | null;
  readonly status: string;
}

/**
 * Whether "Draw next round" can be pressed, and the courts of the highest round still open (sorted, by `seq_in_round`).
 *
 * Empty case first: a stage with no fixture has no round to finish - its first round is Generate's, not the door's - so the door is shut
 * and names no court (a vacuous "every court is terminal" would offer the door on nothing). A fixture with no round number reads as round
 * 0, as the generator reads it. An open court with no number cannot be named: `openCourts` is then `null` (the door still shut), and the
 * refusal says the sentence that names no court - never a 500 on a Start or a Generate that should wait.
 */
export function mexicanoDoor(fixtures: readonly DoorFixture[]): { drawable: boolean; openCourts: number[] | null } {
  if (fixtures.length === 0) return { drawable: false, openCourts: [] };
  const rows = fixtures.map((f) => ({ round_no: f.round_no ?? 0, seq_in_round: f.seq_in_round, status: f.status }));
  const highest = Math.max(...rows.map((f) => f.round_no));
  if (roundIsTerminal(rows, highest)) return { drawable: true, openCourts: [] };
  const open = rows.filter((f) => f.round_no === highest && !roundIsTerminal([f], highest));
  if (open.some((f) => f.seq_in_round === null)) return { drawable: false, openCourts: null };
  return { drawable: false, openCourts: open.map((f) => f.seq_in_round as number).sort((a, b) => a - b) };
}

/**
 * The server's door verdict over a mexicano's stored fixtures (generators.ts `americanoGen`, under the `division:` lock): `"draw"` the next
 * round, `"wait"` quietly (today's `[]` for Start and the Generate route), or - only for Draw next round (`requireNextRound`) - a named
 * refusal. Fix round 1 (m1, m5):
 *  - no round drawn: Generate/Start draw round 1; the door refuses (STAGE_NOT_READY `mexicano_not_drawn` - the first round is Generate's);
 *  - an open court of the current round: the door refuses MEXICANO_ROUND_OPEN naming the open courts, or naming none when one has no
 *    number (`openCourts: null`; `fixtures.seq_in_round` is NOT NULL in the schema today, so that is the client type's case) - never a 500.
 */
export function mexicanoDoorVerdict(fixtures: readonly DoorFixture[], stageId: string, requireNextRound: boolean): "draw" | "wait" {
  const highest = doorRound(fixtures);
  if (highest === 0) {
    if (requireNextRound) throw mexicanoNotDrawnRefusal(stageId);
    return "draw";
  }
  const door = mexicanoDoor(fixtures);
  if (door.drawable) return "draw";
  if (!requireNextRound) return "wait";
  throw mexicanoDoorRefusal("MEXICANO_ROUND_OPEN", { stage_id: stageId, round: highest, ...(door.openCourts === null ? {} : { courts: door.openCourts }) });
}

/** The highest round of a stage's fixtures (0 when it has none) - the round the door waits on. */
export function doorRound(fixtures: readonly Pick<DoorFixture, "round_no">[]): number {
  return fixtures.length === 0 ? 0 : Math.max(...fixtures.map((f) => f.round_no ?? 0));
}

export type MexicanoDoorRefusalCode = "MEXICANO_ROUND_OPEN" | "MEXICANO_WITHDRAWAL_RUNNING" | "STAGE_NOT_MEXICANO";

/** Each door refusal's status and the server's English sentence. 409 when the stage's state refuses it (a court is still playing: press
 *  again once it finishes); 422 when re-sending can never succeed (the stage is not a mexicano). */
export const MEXICANO_DOOR_REFUSALS: Readonly<Record<MexicanoDoorRefusalCode, { status: number; en: string }>> = {
  MEXICANO_ROUND_OPEN: {
    status: 409,
    en: "This round is still being played. Draw next round once every court of the round has finished.",
  },
  // T15 fix wave (review m2): a withdrawal cascade writes the leaver's status LAST, after expunging her court; a draw in between would
  // seat her. Press again once it has finished - the same 409 the no-show and the Format change answer while one runs.
  MEXICANO_WITHDRAWAL_RUNNING: {
    status: 409,
    en: "A withdrawal is being applied in this division. Draw next round once it has finished.",
  },
  STAGE_NOT_MEXICANO: {
    status: 422,
    en: "Draw next round is for a mexicano session only. Generate draws every other stage.",
  },
};

export function mexicanoDoorRefusal(code: MexicanoDoorRefusalCode, details: Record<string, unknown>): HttpError {
  const { status, en } = MEXICANO_DOOR_REFUSALS[code];
  return new HttpError(status, en, code, details);
}

/** Fix round 1 (m1): the door pressed on a mexicano with no round drawn yet. STAGE_NOT_READY (re-sendable once Generate draws round 1),
 *  named by its reason so the organiser reads "generate the first round" in their language (lib/americano-error.ts). */
export const MEXICANO_NOT_DRAWN = "mexicano_not_drawn";
export function mexicanoNotDrawnRefusal(stageId: string): HttpError {
  return new HttpError(422, "No round of this mexicano is drawn yet. Generate draws the first round; Draw next round draws the ones after it.", "STAGE_NOT_READY", {
    stage_id: stageId,
    reason: MEXICANO_NOT_DRAWN,
  });
}

/** T15 F1 (review I1, B4 D-5): a court the table cannot read (a counted court with no folded state) may degrade alone on the panel, but
 *  the stored table, the completion's places and the next mexicano draw are never computed without its points: each refuses by name,
 *  STAGE_NOT_READY `americano_court_unreadable` naming the fixture and its round (re-sendable once the court reads again). */
export const AMERICANO_COURT_UNREADABLE_REASON = "americano_court_unreadable";
export function americanoCourtUnreadableRefusal(stageId: string, fixtureId: string, round: number): HttpError {
  return new HttpError(
    422,
    "A court of this session could not be read, so the table would be missing its points. Open that court's scorer to check its result, then try again.",
    "STAGE_NOT_READY",
    { stage_id: stageId, reason: AMERICANO_COURT_UNREADABLE_REASON, fixture_id: fixtureId, round },
  );
}

/** RB7-M8: Add match on an americano or mexicano names the door that exists. One code, the session's mode in `extra.mode`. */
export const AMERICANO_ADHOC_REFUSED = "AMERICANO_ADHOC_REFUSED";
export const AMERICANO_ADHOC_REFUSED_EN: Readonly<Record<"americano" | "mexicano", string>> = {
  mexicano: "Mexicano rounds are drawn with Draw next round, once every court of the round has finished.",
  americano: "Every round of an americano is drawn when you generate it; a single match can't be added.",
};

export function americanoAdhocRefusal(mode: "americano" | "mexicano"): HttpError {
  return new HttpError(422, AMERICANO_ADHOC_REFUSED_EN[mode], AMERICANO_ADHOC_REFUSED, { mode });
}

/** RB7-E1, E2, E5, E6, E3: the two `STAGE_NOT_READY` reasons an americano or mexicano Generate (and the door) is refused with - fewer than
 *  4 active individual players (`{ players }`, 0 included: never an empty draw), and a stored court count under 1. */
export const AMERICANO_TOO_FEW_PLAYERS = "americano_too_few_players";
export const AMERICANO_NO_COURTS = "americano_no_courts";
/** The fewest players an americano or mexicano round seats (one court of two pairs). */
export const AMERICANO_MIN_PLAYERS = 4;
