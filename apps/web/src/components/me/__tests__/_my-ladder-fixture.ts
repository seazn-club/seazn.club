// A ladder as `myLadders` hands it to the player's own page: ten pairs, the reader on rung 6 (Petrov & Dunn), three rungs of reach. Khan & Ellis are
// 3, Osei & Lindqvist 4, Mori & Bell 5; Fraser & Sato, on 7, are right below.
import { ladderSettingsOf } from "@/lib/ladder/settings";
import type { FinalScoreForm, FinalScoreInput } from "@/lib/ladder/final-score";
import type { MyLadder, MyLadderBlock, MyLadderChallenge, ShownReport } from "@/server/usecases/ladder-selfserve";

export const NAMES = ["Adler & Cho", "Reid & Novak", "Khan & Ellis", "Osei & Lindqvist", "Mori & Bell", "Petrov & Dunn", "Fraser & Sato", "Nair & Whitlock", "Bauer & Hill", "Lopez & Grant"];
export const ME = "Petrov & Dunn";
const id = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, "-");
const rungOf = (name: string) => NAMES.indexOf(name) + 1;
const seat = (name: string) => ({ entrant_id: id(name), name, rung: rungOf(name) });
export const block = (code: MyLadderBlock["code"], side: MyLadderBlock["side"] = null, extra: MyLadderBlock["extra"] = null): MyLadderBlock => ({ code, side, extra });

/** Who the reader may challenge, nearest first; `blocked` by name. */
export const reach = (blocked: Record<string, MyLadderBlock> = {}) =>
  ["Mori & Bell", "Osei & Lindqvist", "Khan & Ellis"].map((name) => ({ entrant_id: id(name), blocked: blocked[name] ?? null }));

export const BADMINTON: FinalScoreForm = {
  kind: "sets",
  unit: "game",
  bestOf: 3,
  sets: Array.from({ length: 3 }, () => ({ target: 21, max: 30, tiebreakAt: null, matchTiebreak: false })),
  draw: false,
};
/** The challenger won in three games. */
export const SCORE: FinalScoreInput = { kind: "sets", sets: [{ home: 21, away: 18 }, { home: 19, away: 21 }, { home: 21, away: 19 }] };

/** A challenge the reader sent to `them`, or one `them` sent to the reader. */
export function challenge(from: string, to: string, over: Partial<MyLadderChallenge> = {}): MyLadderChallenge {
  const sent = from === ME;
  return {
    fixture_id: `f-${id(from)}`,
    entrant_id: id(ME),
    sent,
    challenger: seat(from),
    opponent: seat(to),
    status: "open",
    match_status: "scheduled",
    issued_at: "2026-12-27T10:15:00.000Z",
    reply_due_at: "2026-12-30T23:59:59.999Z",
    play_due_at: null,
    organiser_decides: false,
    report: null,
    can: { accept: !sent, report: false, answer: false, change: false },
    change_limit_reached: false,
    score_form: null,
    ...over,
  };
}
/** Accepted, and to be played by 9 January. */
export const accepted = (from: string, to: string, over: Partial<MyLadderChallenge> = {}): MyLadderChallenge =>
  challenge(from, to, { status: "accepted", play_due_at: "2099-01-09T23:59:59.999Z", can: { accept: false, report: true, answer: false, change: false }, score_form: BADMINTON, ...over });
export const report = (by: string, over: Partial<ShownReport> = {}): ShownReport => ({
  by_entrant_id: id(by),
  at: "2026-12-27T10:15:00.000Z",
  score: SCORE,
  headline: "2 — 1",
  winner_entrant_id: id("Petrov & Dunn"),
  counts_at: "2026-12-29T10:15:00.000Z",
  disputed_at: null,
  dispute_note: null,
  ...over,
});

export function myLadder(over: Partial<MyLadder> = {}): MyLadder {
  const challenges = over.challenges ?? [];
  return {
    stage_id: "s1",
    org: { name: "Harbour Vale Sports Club", slug: "harbour-vale" },
    competition: { name: "Winter Badminton", slug: "winter", visibility: "public" },
    division: { name: "Doubles Ladder", slug: "doubles" },
    sport_key: "badminton",
    venue_tz: "Europe/London",
    state: "running",
    settings: ladderSettingsOf({}),
    rungs: NAMES.map((name) => ({
      ...seat(name),
      mine: name === ME,
      away: name === "Bauer & Hill",
      challenged_by: challenges.filter((c) => c.opponent.name === name).map((c) => c.challenger.name),
    })),
    mine: [{ entrant_id: id(ME), name: ME, rung: 6, away: false, reach: reach(), last: null }],
    challenges,
    ...over,
  };
}
