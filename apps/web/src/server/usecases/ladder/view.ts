import "server-only";
// The ladder as its organiser's screen draws it, read whole in one call and a fixed number of queries: who may challenge whom, and why not.
// It reads the log and the book the writers read (log.ts, book.ts) and asks its two judges, so an offer on the screen is one the write
// accepts. Nothing here writes or locks. A ladder nobody has challenged on shows the seeds. The public page's is public-view.ts.
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import type { LadderSettings } from "@/lib/ladder/settings";
import type { AuthCtx } from "@/server/api-v1/auth";
import { liveStaleSql } from "@/server/engine-db/live-stale-sql";
import { challengeRefusal, placementRefusal, readLadderBook, type LadderBook, type LadderRefusal, type LadderSide } from "./book";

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
    /** The last moment to play it; null until it is accepted. */
    play_due_at: string | null;
    /** The side that reported a result the other has not answered yet. Null when none waits, and once the other side disputes it: that one waits for
     *  the organiser (`ladderQueue`). */
    reported_by_entrant_id: string | null;
  }[];
  /** The players who have left the division, the latest first; `left_at` is null for one who left before the ladder started. */
  left: { entrant_id: string; name: string; status: string; left_at: string | null }[];
}

interface LadderSeat {
  entrant_id: string | null;
  name: string | null;
  rung: number | null;
}

export const blockOf = (refusal: LadderRefusal | null): LadderBlock | null =>
  refusal && { code: refusal.code, extra: refusal.extra ?? null, side: sideOf(refusal.side) };
const sideOf = (side: LadderSide | undefined): LadderBlock["side"] => (side === "defender" ? "opponent" : (side ?? null));

/** The ladder as its organiser sees it. 404 for no such stage, 422 for one that is not a ladder. */
export async function organiserLadder(auth: AuthCtx, stageId: string): Promise<OrganiserLadder> {
  // At the call, never at module load: it reads through this folder.
  const { reportLiveSql } = await import("../ladder-selfserve/challenge-row");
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
      { id: string; home: string | null; away: string | null; match_status: string; live_stale: boolean; status: "open" | "accepted" | null; issued_at: Date | null; reply_due_at: Date | null; overdue: boolean; play_due_at: Date | null; reported_by: string | null }[]
    >`
      select f.id, f.home_entrant_id as home, f.away_entrant_id as away, f.status as match_status, ${liveStaleSql(tx)} as live_stale,
             c.status, c.issued_at, c.reply_due_at, coalesce(c.status = 'open' and f.status = 'scheduled' and c.reply_due_at < now(), false) as overdue,
             c.play_due_at, case when ${reportLiveSql(tx)} and c.disputed_at is null then c.reported_by_entrant_id end as reported_by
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
        play_due_at: c.play_due_at?.toISOString() ?? null,
        reported_by_entrant_id: c.reported_by,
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
