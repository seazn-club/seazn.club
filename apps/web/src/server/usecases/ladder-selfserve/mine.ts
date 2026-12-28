import "server-only";
// The ladders a player is on, as their own page draws them (RB7-D7): the rungs, who they may challenge and why not, their open challenges and what
// waits on them. It asks the same judges the writes ask (ladder/book.ts, challenge-row.ts), so an offer on the page is one the write accepts.
//
// Cross-club, as the rest of /me: the superuser client, every row reached from `ladderSeatsOf`. Two rules follow from that. Other players' names are
// the ones the public page shows (a youth division's are masked); only the reader's own entries are named as stored. And nothing here is a write.
import { sql } from "@/lib/db";
import { divisionScoringClosed } from "@/lib/division-phase";
import { finalScoreForm, type FinalScoreForm, type FinalScoreInput } from "@/lib/ladder/final-score";
import { REPORT_CHANGES_MAX, REPORT_STANDS_AFTER_HOURS } from "@/lib/ladder/self-serve";
import type { LadderSettings } from "@/lib/ladder/settings";
import { SCHEDULE_LOCKED_CODE } from "@/lib/schedule-lock";
import { resolveVenueTz } from "@/lib/tz";
import { log } from "@/server/logger";
import { maskPublicEntrantNames } from "@/server/public-site/data";
import type { OwnSideScoreRow } from "@/server/public-site/public-player-matches";
import { loadFixturePadCfg } from "../fixtures";
import { blockOf, challengeRefusal, readLadderBook, type LadderBlock, type LadderBook, type LadderPlayer } from "../ladder";
// By its path, never the barrel: it reads through public-site/ (ladder/index.ts).
import { lastResults, shownLastResult, type ShownLastResult } from "../ladder/public-view";
import { ladderActorsOf, ladderSeatsOf, type LadderSeatHeld } from "./acting";
import { asPlayer } from "./challenge";
import { countsByItself, organiserEnds, reportLiveSql, toldInTimeSql, type ChallengeRow, type ReportedResult } from "./challenge-row";

/** Why one cannot be challenged: the ladder's own codes (`LadderBlock`), or one of the two that stop the whole ladder. */
export type MyLadderBlock = Omit<LadderBlock, "code"> & { code: LadderBlock["code"] | "LADDER_NOT_STARTED" | typeof SCHEDULE_LOCKED_CODE };

export interface MyLadder {
  stage_id: string;
  org: { name: string; slug: string };
  competition: { name: string; slug: string; visibility: string };
  division: { name: string; slug: string };
  sport_key: string;
  /** The club's zone: every date here is a day on its clock. */
  venue_tz: string;
  /** `not_started`: the division has not started, so nobody may challenge yet. */
  state: "not_started" | "running" | "finished";
  settings: LadderSettings;
  /** Every rung, top first. */
  rungs: (LadderPlayer & {
    /** The reader acts for them. */
    mine: boolean;
    away: boolean;
    /** Who has challenged them and is not answered by a result yet, oldest first. */
    challenged_by: string[];
  })[];
  /** The entrants the reader acts for: one, save for somebody who plays in two entries. */
  mine: {
    entrant_id: string;
    name: string;
    rung: number;
    away: boolean;
    /** Everybody within reach above them, nearest first; `blocked` is null for one they may challenge now. */
    reach: { entrant_id: string; blocked: MyLadderBlock | null }[];
    last: ShownLastResult | null;
  }[];
  challenges: MyLadderChallenge[];
}

export interface MyLadderChallenge {
  fixture_id: string;
  /** The side the reader acts for; the challenger, when both are theirs. */
  entrant_id: string;
  /** That side sent it. */
  sent: boolean;
  challenger: { entrant_id: string; name: string; rung: number | null };
  opponent: { entrant_id: string; name: string; rung: number | null };
  status: "open" | "accepted";
  /** The match's own status; anything but `scheduled` is the organiser scoring it. */
  match_status: string;
  issued_at: string;
  reply_due_at: string;
  play_due_at: string | null;
  /** Not accepted by the reply date, and no walkover will come of it: the organiser decides. It can still be accepted. False while the hourly job may
   *  still give the walkover. */
  organiser_decides: boolean;
  /** The result that waits, if one does. */
  report: ShownReport | null;
  /** The steps open to the reader now. */
  can: { accept: boolean; report: boolean; answer: boolean; change: boolean };
  /** The reader's side could change the score that waits, had it not done so as often as it may (`REPORT_CHANGES_MAX`). */
  change_limit_reached: boolean;
  /** How to ask for the score, home the challenger. Null: this sport or format is the organiser's to enter. */
  score_form: FinalScoreForm | null;
}

export interface ShownReport {
  by_entrant_id: string;
  at: string;
  score: FinalScoreInput;
  /** The score as the sport prints it, the challenger's side first. */
  headline: string | null;
  winner_entrant_id: string | null;
  /** When it counts if nobody answers; null once it is disputed, and where it does not count by itself: the organiser decides both. */
  counts_at: string | null;
  disputed_at: string | null;
  dispute_note: string | null;
}

export interface MyLadders {
  ladders: MyLadder[];
  /** The challenges to accept and the results to answer, over every ladder. */
  waiting: number;
}

interface StageRow {
  id: string;
  org_id: string;
  org_name: string;
  org_slug: string;
  tz: string | null;
  competition_name: string;
  competition_slug: string;
  visibility: string;
  division_name: string;
  division_slug: string;
  division_status: string;
  schedule_locked: boolean;
  youth: boolean;
  player_name_display: string | null;
  sport_key: string;
  module_version: string;
}

export interface OpenChallengeRow {
  fixture_id: string;
  challenger: string;
  defender: string;
  status: "open" | "accepted";
  match_status: string;
  issued_at: Date;
  reply_due_at: Date;
  play_due_at: Date | null;
  report_live: boolean;
  reported_result: ReportedResult | null;
  reported_by_entrant_id: string | null;
  reported_by_user_id: string | null;
  reported_at: Date | null;
  report_asked: boolean | null;
  disputed_at: Date | null;
  dispute_note: string | null;
}

/** The report as a screen shows it, or null when none waits. The events it would write are nobody's to see. `actors`: `ladderActorsOf` both sides. */
export function shownReport(c: OpenChallengeRow, actors: ReadonlyMap<string, readonly string[]>): ShownReport | null {
  if (!c.report_live) return null;
  const { score, headline, winner } = c.reported_result!;
  const at = c.reported_at!;
  return {
    by_entrant_id: c.reported_by_entrant_id!,
    at: at.toISOString(),
    score,
    headline,
    winner_entrant_id: winner,
    counts_at: c.disputed_at === null && countsByItself(c, actors) ? new Date(at.getTime() + REPORT_STANDS_AFTER_HOURS * 3_600_000).toISOString() : null,
    disputed_at: c.disputed_at?.toISOString() ?? null,
    dispute_note: c.dispute_note,
  };
}

/** Every ladder the reader acts on, the ones with something waiting first, then by club and competition. */
export async function myLadders(userId: string): Promise<MyLadders> {
  const held = Map.groupBy(await ladderSeatsOf(sql, userId), (s) => s.stageId);
  const ladders: MyLadder[] = [];
  for (const [stageId, seats] of held) {
    const ladder = await myLadder(userId, stageId, seats);
    if (ladder !== null) ladders.push(ladder);
  }
  const waitingOn = (l: MyLadder) => l.challenges.filter((c) => c.can.accept || c.can.answer).length;
  const sorted = ladders.sort(
    (a, b) =>
      Number(waitingOn(b) > 0) - Number(waitingOn(a) > 0) || Number(a.state === "finished") - Number(b.state === "finished") ||
      a.org.name.localeCompare(b.org.name) || a.competition.name.localeCompare(b.competition.name) || a.division.name.localeCompare(b.division.name),
  );
  return { ladders: sorted, waiting: ladders.reduce((n, l) => n + waitingOn(l), 0) };
}

async function myLadder(userId: string, stageId: string, seats: readonly LadderSeatHeld[]): Promise<MyLadder | null> {
  const ids = seats.map((s) => s.entrantId);
  // One snapshot, as the public page's: everybody on a rung is among the entrants read after it, and every match is the one the log was read with.
  const { stage, book, last, entrants, challenges, actors, matches } = await sql.begin("isolation level repeatable read read only", async (tx) => {
    const [stage] = await tx<StageRow[]>`
      select s.id, s.org_id, o.name as org_name, o.slug as org_slug, o.timezone as tz, c.name as competition_name, c.slug as competition_slug, c.visibility,
             d.name as division_name, d.slug as division_slug, d.status as division_status, d.schedule_locked, d.youth, d.player_name_display,
             d.sport_key, d.module_version
        from stages s
        join divisions d on d.id = s.division_id
        join competitions c on c.id = d.competition_id
        join organizations o on o.id = s.org_id
       where s.id = ${stageId}`;
    const book = await readLadderBook(tx, stageId);
    const last = lastResults(book.ladder);
    const shown = ids.flatMap((id) => last.get(id)?.fixtureId ?? []);
    const entrants = await tx<{ id: string; kind: string; display_name: string }[]>`
      select e.id, e.kind, e.display_name from entrants e join stages s on s.division_id = e.division_id where s.id = ${stageId}`;
    const challenges = await tx<(OpenChallengeRow & Pick<ChallengeRow, "tip" | "told_in_time" | "report_changes"> & { reply_late: boolean })[]>`
      select c.fixture_id, c.challenger_entrant_id as challenger, c.defender_entrant_id as defender, c.status, f.status as match_status, c.issued_at,
             c.reply_due_at, c.play_due_at, ${reportLiveSql(tx)} as report_live, c.reported_result, c.reported_by_entrant_id, c.reported_by_user_id,
             c.reported_at, c.report_asked, c.report_changes, c.disputed_at, c.dispute_note, c.status = 'open' and c.reply_due_at < now() as reply_late,
             ${toldInTimeSql(tx)} as told_in_time, (select coalesce(max(e.seq), 0)::int from score_events e where e.fixture_id = f.id) as tip
        from ladder_challenges c join fixtures f on f.id = c.fixture_id
       where c.stage_id = ${stageId} and c.status in ('open', 'accepted') and f.outcome is null and f.status <> 'cancelled'
         and (c.challenger_entrant_id = any(${ids}::uuid[]) or c.defender_entrant_id = any(${ids}::uuid[]))
       order by c.issued_at, c.id`;
    const actors = await ladderActorsOf(tx, challenges.filter((c) => c.report_live || c.reply_late).flatMap((c) => [c.challenger, c.defender]));
    const matches = await tx<(Pick<OwnSideScoreRow, "id" | "outcome" | "summary" | "away_state" | "home_entrant_id"> & { status: string })[]>`
      select f.id, f.status, f.outcome, m.summary, m.state as away_state, f.home_entrant_id
        from fixtures f left join match_states m on m.fixture_id = f.id where f.id = any(${shown}::uuid[])`;
    return { stage: stage!, book, last, entrants, challenges, actors, matches };
  });
  // Entered in the division and not on this ladder: a finished one ended without them.
  const mine = ids.filter((id) => book.rungOf.has(id));
  if (mine.length === 0) return null;

  const masked = await maskPublicEntrantNames(entrants, stage);
  const nameOf = new Map([...masked, ...entrants.filter((e) => ids.includes(e.id))].map((e) => [e.id, e.display_name]));
  const seat = (id: string) => ({ entrant_id: id, name: nameOf.get(id)!, rung: book.rungOf.get(id) ?? null });
  const matchOf = new Map(matches.map((m) => [m.id, m]));
  const started = !divisionScoringClosed(stage.division_status);
  const state = book.finished ? "finished" : started ? "running" : "not_started";
  return {
    stage_id: stageId,
    org: { name: stage.org_name, slug: stage.org_slug },
    competition: { name: stage.competition_name, slug: stage.competition_slug, visibility: stage.visibility },
    division: { name: stage.division_name, slug: stage.division_slug },
    sport_key: stage.sport_key,
    venue_tz: resolveVenueTz(stage.tz),
    state,
    settings: book.settings,
    rungs: book.rungs.map((id, i) => ({
      entrant_id: id,
      name: nameOf.get(id)!,
      rung: i + 1,
      mine: mine.includes(id),
      away: book.away.has(id),
      challenged_by: book.open.filter((c) => c.defender === id).map((c) => nameOf.get(c.challenger)!),
    })),
    mine: mine.map((id) => {
      const result = last.get(id);
      return {
        entrant_id: id,
        name: nameOf.get(id)!,
        rung: book.rungOf.get(id)!,
        away: book.away.has(id),
        reach: reachOf(book, id, state === "not_started" ? "LADDER_NOT_STARTED" : stage.schedule_locked ? SCHEDULE_LOCKED_CODE : null),
        last: (result && shownLastResult(id, result, matchOf.get(result.fixtureId), nameOf, stage)) ?? null,
      };
    }),
    challenges: await Promise.all(
      challenges.map(async (c): Promise<MyLadderChallenge> => {
        const form = c.status === "accepted" ? await formOf(asPlayer(stage.org_id, userId), c.fixture_id, stage.sport_key) : null;
        const [sender, receiver] = [mine.includes(c.challenger), mine.includes(c.defender)];
        const open = state !== "finished" && c.match_status === "scheduled";
        const own = c.reported_by_user_id === userId || mine.includes(c.reported_by_entrant_id ?? "");
        const changeable = open && started && c.report_live && mine.includes(c.reported_by_entrant_id!) && c.disputed_at === null && form !== null;
        const spent = c.report_changes >= REPORT_CHANGES_MAX;
        return {
          fixture_id: c.fixture_id,
          entrant_id: sender ? c.challenger : c.defender,
          sent: sender,
          challenger: seat(c.challenger),
          opponent: seat(c.defender),
          status: c.status,
          match_status: c.match_status,
          issued_at: c.issued_at.toISOString(),
          reply_due_at: c.reply_due_at.toISOString(),
          play_due_at: c.play_due_at?.toISOString() ?? null,
          organiser_decides: open && c.reply_late && organiserEnds({ ...c, started }, actors),
          report: shownReport(c, actors),
          can: {
            accept: open && receiver && c.status === "open",
            report: open && started && c.status === "accepted" && !c.report_live && form !== null,
            answer: open && started && c.report_live && !own && c.disputed_at === null,
            change: changeable && !spent,
          },
          change_limit_reached: changeable && spent,
          score_form: form,
        };
      }),
    ),
  };
}

/** Nobody is in reach on a finished ladder: it takes no challenge at all. `stopped` is what stops the whole ladder, asked before its rules, as the
 *  write asks it. */
function reachOf(book: LadderBook, id: string, stopped: "LADDER_NOT_STARTED" | typeof SCHEDULE_LOCKED_CODE | null): MyLadder["mine"][number]["reach"] {
  if (book.finished) return [];
  const from = book.rungOf.get(id)! - 1;
  return book.rungs
    .slice(Math.max(0, from - book.settings.challengeRange), from)
    .reverse()
    .map((above) => ({ entrant_id: above, blocked: stopped === null ? blockOf(challengeRefusal(book, id, above)) : { code: stopped, extra: null, side: null } }));
}

/** How to ask for this match's score, by the rules it is played by. A format that cannot be read costs the page its form, and nothing else. */
async function formOf(auth: Parameters<typeof loadFixturePadCfg>[0], fixtureId: string, sportKey: string): Promise<FinalScoreForm | null> {
  try {
    return finalScoreForm(sportKey, (await loadFixturePadCfg(auth, fixtureId)).cfg);
  } catch (err) {
    log.warn({ err, fixtureId, sportKey }, "my ladders: this match's rules could not be read, so its result cannot be reported here");
    return null;
  }
}
