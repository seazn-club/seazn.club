import "server-only";
// What a screen draws of a ladder, read whole in one call and a fixed number of queries: the organiser's (`organiserLadder`), with who may
// challenge whom and why not, and the public page's (`publicLadder`), with everybody's last result and how it moved them. Both read the log
// and the book the writers read (log.ts, book.ts) and ask its two judges, so an offer on a screen is one the write accepts. Nothing here
// writes or locks. A ladder nobody has challenged on shows the seeds.
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { forfeitTag, NO_LEDGER } from "@/lib/forfeit-tag";
import { replayLadder, rungOf } from "@/lib/ladder/replay";
import type { LadderSettings } from "@/lib/ladder/settings";
import type { AuthCtx } from "@/server/api-v1/auth";
import { liveStaleSql } from "@/server/engine-db/live-stale-sql";
import { maskPublicEntrantNames } from "@/server/public-site/data";
import { ownSideScoreLine, playerMatchResult, type OwnSideScoreRow } from "@/server/public-site/public-player-matches";
import { challengeRefusal, placementRefusal, readLadderBook, type LadderBook, type LadderRefusal, type LadderSide } from "./book";
import type { OpenedLadder } from "./log";

/** Why something is not possible now, as the write would refuse it: `ladderErrorMessage(locale, code, extra, …)` says it in words. */
export interface LadderBlock {
  code: LadderRefusal["code"];
  extra: Record<string, unknown> | null;
  /** The player whose doing it is, when it is one of the two: `opponent` is the player who would be challenged. */
  side: "challenger" | "opponent" | null;
}

/** A player on a rung, 1 at the top. */
export interface LadderPlayer {
  entrant_id: string;
  name: string;
  rung: number;
}

export interface OrganiserLadderRung extends LadderPlayer {
  away: boolean;
  /** They joined after the ladder started, or came back to it, and have had no result since. */
  newcomer: boolean;
  /** Null when the organiser may put them on another rung now. */
  place_blocked: LadderBlock | null;
  /** Everybody within reach above them, nearest first; `blocked` is null for one they may challenge now. */
  reach: { entrant_id: string; blocked: LadderBlock | null }[];
}

export interface OrganiserLadder {
  stage_id: string;
  /** It has had its first challenge, or somebody was placed by hand. Until then it stands in the order of the seeds, and a player who comes back
   *  returns to theirs; from then on they join on the bottom rung. */
  started: boolean;
  finished: boolean;
  /** The division's schedule is locked: a challenge, a cancel, a placement and an Away change are refused until it is unlocked. */
  schedule_locked: boolean;
  settings: LadderSettings;
  /** The ladder has had its first challenge, so its settings no longer change. */
  settings_locked: boolean;
  rungs: OrganiserLadderRung[];
  /** Every match still owed a result, the late replies first and then by the date a reply is due; `rung` is where each stands now, null for one
   *  who has left. */
  challenges: {
    fixture_id: string;
    challenger: LadderSeat;
    opponent: LadderSeat;
    status: "open" | "accepted";
    /** The match's own status: `scheduled`, `in_play`, `needs_decision` (a tie-break owed) or `abandoned` (not settled yet). */
    match_status: string;
    /** In play, but nothing has been scored for a day: it is not being played now. */
    live_stale: boolean;
    /** Null on a challenge sent before the ladder kept its dates. */
    issued_at: string | null;
    reply_due_at: string | null;
    /** The reply is late: the date has passed and nobody has accepted, or begun to play. */
    reply_overdue: boolean;
  }[];
  /** The players who have left the division, the latest first; `left_at` is null for one who left before the ladder started. */
  left: { entrant_id: string; name: string; status: string; left_at: string | null }[];
}

interface LadderSeat {
  entrant_id: string | null;
  name: string | null;
  rung: number | null;
}

const blockOf = (refusal: LadderRefusal | null): LadderBlock | null =>
  refusal && { code: refusal.code, extra: refusal.extra ?? null, side: sideOf(refusal.side) };
const sideOf = (side: LadderSide | undefined): LadderBlock["side"] => (side === "defender" ? "opponent" : (side ?? null));

/** The ladder as its organiser sees it. 404 for no such stage, 422 for one that is not a ladder. */
export async function organiserLadder(auth: AuthCtx, stageId: string): Promise<OrganiserLadder> {
  return withTenant(auth.orgId, async (tx) => {
    const [stage] = await tx<{ kind: string; challenged: boolean; schedule_locked: boolean }[]>`
      select s.kind, d.schedule_locked, exists (select 1 from fixtures f where f.stage_id = s.id) as challenged
        from stages s join divisions d on d.id = s.division_id where s.id = ${stageId}`;
    if (!stage) throw new HttpError(404, "stage not found");
    if (stage.kind !== "ladder") throw new HttpError(422, "this stage is not a ladder", "STAGE_NOT_LADDER");
    const book = await readLadderBook(tx, stageId);
    // Whoever holds a rung was read with their name, in one statement: an entrant added since is on no rung here and is named nowhere.
    const { known } = book.ladder.field;
    // By the match: one sent before V607 has no challenge row, and it is still the organiser's to play or cancel.
    const challenges = await tx<
      { id: string; home: string | null; away: string | null; match_status: string; live_stale: boolean; status: "open" | "accepted" | null; issued_at: Date | null; reply_due_at: Date | null; overdue: boolean }[]
    >`
      select f.id, f.home_entrant_id as home, f.away_entrant_id as away, f.status as match_status, ${liveStaleSql(tx)} as live_stale,
             c.status, c.issued_at, c.reply_due_at, coalesce(c.status = 'open' and f.status = 'scheduled' and c.reply_due_at < now(), false) as overdue
        from fixtures f left join ladder_challenges c on c.fixture_id = f.id left join match_states m on m.fixture_id = f.id
       where f.stage_id = ${stageId} and f.outcome is null and f.status <> 'cancelled'
       order by overdue desc, c.reply_due_at nulls last, f.round_no, f.id`;
    const isNew = newcomers(book);
    const seat = (id: string | null): LadderSeat => ({ entrant_id: id, name: id && (known.get(id)?.name ?? null), rung: (id && book.rungOf.get(id)) || null });
    return {
      stage_id: stageId,
      started: book.ladder.started,
      finished: book.finished,
      schedule_locked: stage.schedule_locked,
      settings: book.settings,
      settings_locked: stage.challenged,
      rungs: book.rungs.map((id, i) => ({
        entrant_id: id,
        name: known.get(id)!.name,
        rung: i + 1,
        away: book.away.has(id),
        newcomer: isNew.has(id),
        place_blocked: blockOf(placementRefusal(book, id)),
        reach: reachOf(book, i),
      })),
      challenges: challenges.map((c) => ({
        fixture_id: c.id,
        challenger: seat(c.home),
        opponent: seat(c.away),
        status: c.status ?? "open",
        match_status: c.match_status,
        live_stale: c.live_stale,
        issued_at: c.issued_at?.toISOString() ?? null,
        reply_due_at: c.reply_due_at?.toISOString() ?? null,
        reply_overdue: c.overdue,
      })),
      left: leftOf(book),
    };
  });
}

/** Nobody is in reach on a finished ladder: it takes no challenge at all. */
function reachOf(book: LadderBook, from: number): OrganiserLadderRung["reach"] {
  if (book.finished) return [];
  const above = book.rungs.slice(Math.max(0, from - book.settings.challengeRange), from).reverse();
  return above.map((id) => ({ entrant_id: id, blocked: blockOf(challengeRefusal(book, book.rungs[from]!, id)) }));
}

/** Whoever joined after the start and has had no result since; the log may not hold the latest of them yet (`rungsOf`). */
function newcomers({ ladder: { started, order, events }, rungs, finished }: LadderBook): ReadonlySet<string> {
  if (!started || finished) return new Set();
  const held = new Set(order);
  const fresh = new Set(rungs.filter((id) => !held.has(id)));
  for (const event of events) {
    if (event.kind === "join") fresh.add(event.entrant);
    if (event.kind === "result") for (const id of [event.challenger, event.defender]) fresh.delete(id);
  }
  return fresh;
}

function leftOf(book: LadderBook): OrganiserLadder["left"] {
  const { known, live } = book.ladder.field;
  const leftAt = new Map(book.ladder.log.flatMap(({ event, at }) => (event.kind === "leave" ? [[event.entrant, at.toISOString()] as const] : [])));
  return [...known]
    .filter(([id]) => !book.rungOf.has(id) && !live.includes(id))
    .map(([id, { name, status }]) => ({ entrant_id: id, name, status, left_at: leftAt.get(id) ?? null }))
    .sort((a, b) => (b.left_at ?? "").localeCompare(a.left_at ?? "") || a.name.localeCompare(b.name));
}

/** The public page's ladder. No ids but entrants' and matches', which the page already links to. */
export interface PublicLadder {
  stage_id: string;
  finished: boolean;
  settings: LadderSettings;
  rungs: (LadderPlayer & {
    away: boolean;
    /** Their last result on the ladder; null before the first. */
    last: {
      fixture_id: string;
      result: "won" | "lost" | "drawn";
      /** Decided without being played: somebody did not turn up or withdrew. "drawn" is then a match neither side turned up for. */
      walkover: boolean;
      /** Null for an opponent whose entry was deleted. */
      opponent: { entrant_id: string; name: string } | null;
      /** Their own side first, as the player page prints it; null when the match holds no score, and for any forfeit: what a sport prints for
       *  one is a scoreboard's code ("W/O") or a score nobody played. */
      score: string | null;
      at: string;
      /** How many rungs that result took them: 3 is up 3, -1 down 1. */
      moved: number;
    } | null;
  })[];
  /** The challenges sent and not decided yet, oldest first. */
  challenges: { fixture_id: string; challenger: LadderPlayer; opponent: LadderPlayer; issued_at: string; in_play: boolean }[];
}

/**
 * The ladder as anybody may see it, or null when the public views do not show it (a private competition, an archived division, a stage that is not
 * a ladder, no such stage). Names are the public entrant list's, masked by the same policy (`maskPublicEntrantNames`); a match is read from `public_fixtures_v`.
 */
export async function publicLadder(stageId: string): Promise<PublicLadder | null> {
  // One snapshot: everybody on a rung is among the entrants read after it, and every match shown is the one the log was read with.
  const read = await sql.begin("isolation level repeatable read read only", async (tx) => {
    const [stage] = await tx<{ division_id: string; youth: boolean; player_name_display: string | null; sport_key: string; module_version: string }[]>`
      select v.division_id, d.youth, d.player_name_display, d.sport_key, d.module_version
        from public_stages_v v join public_divisions_v pd on pd.id = v.division_id join divisions d on d.id = pd.id where v.id = ${stageId} and v.kind = 'ladder'`;
    if (!stage) return null;
    const book = await readLadderBook(tx, stageId);
    const last = lastResults(book.ladder);
    const entrants = await tx<{ id: string; kind: string; display_name: string }[]>`
      select id, kind, display_name from public_entrants_v where division_id = ${stage.division_id}`;
    const matches = await tx<(Pick<OwnSideScoreRow, "id" | "outcome" | "summary" | "away_state" | "home_entrant_id"> & { status: string; live_stale: boolean; issued_at: Date | null })[]>`
      select v.id, v.status, v.live_stale, v.outcome, v.summary, ms.state as away_state, v.home_entrant_id, c.issued_at
        from public_fixtures_v v
        left join match_states ms on ms.fixture_id = v.id
        left join ladder_challenges c on c.fixture_id = v.id
       where v.stage_id = ${stageId}
         and (c.status in ('open', 'accepted') or v.id = any(${[...new Set([...last.values()].map((r) => r.fixtureId))]}::uuid[]))`;
    return { stage, book, last, entrants, matchOf: new Map(matches.map((m) => [m.id, m])) };
  });
  if (read === null) return null;
  const { stage, book, last, matchOf } = read;
  const nameOf = new Map((await maskPublicEntrantNames(read.entrants, stage)).map((e) => [e.id, e.display_name]));
  const player = (id: string): LadderPlayer => ({ entrant_id: id, name: nameOf.get(id)!, rung: book.rungOf.get(id)! });

  const lastOf = (id: string): PublicLadder["rungs"][number]["last"] => {
    const result = last.get(id);
    const match = result && matchOf.get(result.fixtureId);
    if (!match) return null;
    const verdict = playerMatchResult(match.status, match.outcome, id);
    const forfeit = forfeitTag(match.outcome, NO_LEDGER);
    const opponent = nameOf.get(result.opponent);
    return {
      fixture_id: match.id,
      // A match neither side turned up for has no winner and is no draw to the sport; on a ladder it moves nobody, as a draw does (RB7-D31).
      result: verdict === "won" || verdict === "lost" ? verdict : "drawn",
      // A player who retired or was disqualified did play: the line says who won, and calls it no walkover.
      walkover: forfeit !== null && forfeit.kind !== "retired" && forfeit.kind !== "disqualified",
      opponent: opponent === undefined ? null : { entrant_id: result.opponent, name: opponent },
      score: forfeit !== null ? null : ownSideScoreLine({ ...match, my_entrant_id: id, sport_key: stage.sport_key, module_version: stage.module_version }),
      at: result.at.toISOString(),
      moved: result.moved,
    };
  };
  return {
    stage_id: stageId,
    finished: book.finished,
    settings: book.settings,
    rungs: book.rungs.map((id) => ({ ...player(id), away: book.away.has(id), last: lastOf(id) })),
    challenges: book.open.flatMap(({ fixtureId, challenger, defender }) => {
      const match = matchOf.get(fixtureId);
      if (match === undefined || !book.rungOf.has(challenger) || !book.rungOf.has(defender)) return [];
      const issued_at = match.issued_at!.toISOString();
      // A match left open for a day is not being played now, as on the schedule and the hub (V585).
      const in_play = match.status === "in_play" && !match.live_stale;
      return [{ fixture_id: fixtureId, challenger: player(challenger), opponent: player(defender), issued_at, in_play }];
    }),
  };
}

interface LastResult {
  fixtureId: string;
  opponent: string;
  at: Date;
  moved: number;
}

/** Everybody's last result since they last joined, and the rungs it moved them: the ladder played event by event, looked at before and after. */
function lastResults({ from, log }: OpenedLadder): Map<string, LastResult> {
  const last = new Map<string, LastResult>();
  let order = [...from];
  for (const { event, fixtureId, at } of log) {
    const before = order;
    order = replayLadder(before, [event]);
    if (event.kind === "leave") last.delete(event.entrant);
    if (event.kind !== "result" || fixtureId === null) continue;
    for (const [me, opponent] of [[event.challenger, event.defender], [event.defender, event.challenger]] as const) {
      last.set(me, { fixtureId, opponent, at, moved: (rungOf(before, me) ?? 0) - (rungOf(order, me) ?? 0) });
    }
  }
  return last;
}
