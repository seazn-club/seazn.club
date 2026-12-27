import "server-only";
// The book of a ladder: everything its rules read, loaded once, and the rules themselves, pure over it (RB7-D14, D15, D18, D19, D23, D25).
// `issueChallenge` and the organiser's placement refuse with these, and the read model (view.ts) asks the same two for every player and
// pair it shows, so what a screen offers and what a write refuses cannot differ.
import type postgres from "postgres";
import { HttpError } from "@/lib/errors";
import { ladderSettingsOf, type LadderSettings } from "@/lib/ladder/settings";
import type { LadderErrorCode } from "@/lib/ladder-error";
import { joinMissingEntrants, readLadder, type OpenedLadder } from "./log";

type Tx = postgres.TransactionSql;

export interface LadderBook {
  ladder: OpenedLadder;
  /** The players in the field, top rung first, and the rung of each (1 is the top): what a challenge is measured in and a screen shows. */
  rungs: string[];
  rungOf: ReadonlyMap<string, number>;
  settings: LadderSettings;
  finished: boolean;
  away: ReadonlySet<string>;
  /** The challenges sent and not decided yet, oldest first. */
  open: readonly { fixtureId: string; challenger: string; defender: string }[];
  /** Until when a pair waits for its rematch, by `pairOf`; only the pairs that still wait. */
  againAt: ReadonlyMap<string, Date>;
}

/** Whose doing a refusal is, when it is one of the two players'. */
export type LadderSide = "challenger" | "defender";

export interface LadderRefusal {
  code: LadderErrorCode;
  /** The server's own English, for a client that does not know the code. */
  message: string;
  extra?: Record<string, unknown>;
  side?: LadderSide;
}

/** The refusal as every ladder door throws it. */
export const refused = ({ code, message, extra }: LadderRefusal, status = 422) => new HttpError(status, message, code, extra);

/** A number of days as hours. The deadlines and the cooldown are lengths of time, and a calendar day is an hour short or long when the
 *  clocks change. */
export const hoursOf = (days: number) => 24 * days;

const pairOf = (a: string, b: string) => (a < b ? `${a} ${b}` : `${b} ${a}`);

/** The list of players who are Away, as the stage's config holds it (written by players.ts alone). */
export const awayOf = (config: Readonly<Record<string, unknown>> | null): string[] =>
  Array.isArray(config?.ladder_away) ? (config.ladder_away as string[]) : [];

/** The book for a writer, who holds the `division:` lock: the ladder is started if it was not, and everyone in the field is on it. */
export const openLadderBook = async (tx: Tx, stageId: string): Promise<LadderBook> => bookOf(tx, stageId, await joinMissingEntrants(tx, stageId));

/** The book for a reader: no lock, nothing written. A player the log does not hold yet stands at the bottom, where the next write puts them. */
export const readLadderBook = async (tx: Tx, stageId: string): Promise<LadderBook> => bookOf(tx, stageId, await readLadder(tx, stageId));

async function bookOf(tx: Tx, stageId: string, ladder: OpenedLadder): Promise<LadderBook> {
  const [stage] = await tx<{ config: Record<string, unknown> | null; status: string }[]>`select config, status from stages where id = ${stageId}`;
  const settings = ladderSettingsOf(stage!.config);
  const wait = hoursOf(settings.rematchCooldownDays);
  // The cooldown runs from the result (`closed_at`), whoever sent the challenge, and a cancelled one has none (RB7-D18). A cooldown of 0
  // finds nothing by the dates alone, save a result confirmed after this transaction began: `now()` is its start.
  const challenges = await tx<{ fixtureId: string; challenger: string; defender: string; again_at: Date | null }[]>`
    select c.fixture_id as "fixtureId", c.challenger_entrant_id as challenger, c.defender_entrant_id as defender, c.closed_at + make_interval(hours => ${wait}) as again_at
      from ladder_challenges c
     where c.stage_id = ${stageId}
       and (c.status in ('open', 'accepted')
            or (${wait} > 0 and c.status in ('played', 'walkover') and c.closed_at > now() - make_interval(hours => ${wait})))
     order by c.issued_at, c.id`;
  const againAt = new Map<string, Date>();
  for (const { challenger, defender, again_at: at } of challenges) {
    const pair = pairOf(challenger, defender);
    if (at !== null && at > (againAt.get(pair) ?? new Date(0))) againAt.set(pair, at);
  }
  const finished = stage!.status === "complete";
  const rungs = finished ? finalRungsOf(ladder) : rungsOf(ladder);
  return {
    ladder,
    rungs,
    rungOf: new Map(rungs.map((id, i) => [id, i + 1])),
    settings,
    finished,
    away: new Set(awayOf(stage!.config)),
    open: challenges.filter((c) => c.again_at === null),
    againAt,
  };
}

/** The ladder's order without who is out of the field, and everyone in it the log does not hold yet at the bottom. */
export function rungsOf({ order, field }: OpenedLadder): string[] {
  const live = new Set(field.live);
  const held = new Set(order);
  return [...order.filter((id) => live.has(id)), ...field.live.filter((id) => !held.has(id))];
}

/** The order of a finished ladder. It stands as it ended: who left or came to the division since is not its business. */
export const finalRungsOf = ({ order, field }: OpenedLadder): string[] => order.filter((id) => field.known.has(id));

export const FINISHED: LadderRefusal = { code: "LADDER_FINISHED", message: "this ladder is finished - it takes no new challenges and no changes" };
export const NOT_ON_LADDER: LadderRefusal = { code: "LADDER_PLAYER_NOT_ON_LADDER", message: "this player is not on the ladder" };

/**
 * Why `challenger` may not challenge `defender` now, or null when they may. In this order: the ladder is finished; one of the two has left,
 * or was never on it; the one challenged stands below (D14); too far up, counted in players still in the field, so somebody who left is no
 * distance (owner, 2026-09-21) and an Away player still is (D19); one of the two is Away (D19); the pair has a challenge open, which is also one
 * sent and one received, and those would name the wrong reason (D15); the limits; the wait after the pair's last match (D18).
 */
export function challengeRefusal(book: LadderBook, challenger: string, defender: string): LadderRefusal | null {
  const { settings, open, rungOf } = book;
  if (book.finished) return FINISHED;
  const left = (id: string) => book.ladder.field.known.has(id) && !rungOf.has(id);
  if (left(challenger) || left(defender)) {
    return { code: "LADDER_ENTRANT_WITHDRAWN", message: "a player who has withdrawn from this division can neither issue nor receive a challenge" };
  }
  const [from, to] = [rungOf.get(challenger), rungOf.get(defender)];
  if (from === undefined || to === undefined) return { code: "LADDER_ENTRANT_FOREIGN", message: "both players must be on the ladder" };
  if (to >= from) return { code: "LADDER_CHALLENGE_NOT_UPWARD", message: "you can only challenge upward" };
  const range = settings.challengeRange;
  if (from - to > range) {
    // The number rides in `extra` too: the copy in every language names it, and a client cannot read it out of an English sentence.
    return {
      code: "LADDER_CHALLENGE_OUT_OF_RANGE",
      message: `challenges reach at most ${range} places up the ladder, counting only players still in the field`,
      extra: { range },
    };
  }
  if (book.away.has(challenger)) {
    return { code: "LADDER_CHALLENGER_AWAY", message: "the challenger is away, so they cannot send a challenge", side: "challenger" };
  }
  if (book.away.has(defender)) {
    return { code: "LADDER_OPPONENT_AWAY", message: "the player being challenged is away, so they cannot be challenged", side: "defender" };
  }
  const pair = pairOf(challenger, defender);
  if (open.some((c) => pairOf(c.challenger, c.defender) === pair)) {
    return { code: "LADDER_CHALLENGE_ALREADY_OPEN", message: "these two players already have an open challenge" };
  }
  const sent = open.filter((c) => c.challenger === challenger).length;
  if (sent >= settings.maxOpenSent) {
    return {
      code: "LADDER_CHALLENGE_SENT_LIMIT",
      message: `the challenger already has the most open challenges a player may send (${settings.maxOpenSent})`,
      extra: { max: settings.maxOpenSent },
      side: "challenger",
    };
  }
  const received = open.filter((c) => c.defender === defender).length;
  if (received >= settings.maxOpenReceived) {
    return {
      code: "LADDER_CHALLENGE_RECEIVED_LIMIT",
      message: `the player challenged already has the most open challenges a player may receive (${settings.maxOpenReceived})`,
      extra: { max: settings.maxOpenReceived },
      side: "defender",
    };
  }
  const until = book.againAt.get(pair)?.toISOString();
  if (until !== undefined) {
    return {
      code: "LADDER_REMATCH_COOLDOWN",
      message: `these two players have just met: they can play each other again from ${until}`,
      extra: { until, days: settings.rematchCooldownDays },
    };
  }
  return null;
}

/**
 * Why the organiser may not put `entrant` on another rung now, or null when they may (D23, D25): a newcomer before their first match, somebody
 * who came back before their next one. A match counts once it has a result, whoever won it. With a challenge open they are not placed either:
 * it was sent from the rung they stand on, and its result would then move them from another. The organiser cancels it first.
 */
export function placementRefusal(book: LadderBook, entrant: string): LadderRefusal | null {
  if (book.finished) return FINISHED;
  if (!book.rungOf.has(entrant)) return NOT_ON_LADDER;
  if (playedSinceJoining(book.ladder, entrant)) {
    return { code: "LADDER_PLACE_PLAYED", message: "this player has played a match on the ladder since joining it, so only results move them now" };
  }
  if (book.open.some((c) => c.challenger === entrant || c.defender === entrant)) {
    return { code: "LADDER_PLACE_OPEN_CHALLENGE", message: "this player has an open challenge: cancel it first" };
  }
  return null;
}

/** The log holds a result of theirs after they last joined, or after the ladder started if they were on it then. */
function playedSinceJoining({ events }: OpenedLadder, entrant: string): boolean {
  const joined = events.findLastIndex((e) => e.kind === "join" && e.entrant === entrant);
  return events.slice(joined + 1).some((e) => e.kind === "result" && (e.challenger === entrant || e.defender === entrant));
}
