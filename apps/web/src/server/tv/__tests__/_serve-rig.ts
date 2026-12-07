// Hall TV court screens, plan Task 2: the rig that proves `serving` through its REAL producer and consumer (AGENTS.md class 1,
// "the inert seam"): a badminton ledger recorded through the real write path (`appendEvent`), read back by `getCourtView`.
//
// The expected side is the ENGINE's, never a rule typed here: the pad's own call (`setBasedServeContext`, skins/badminton.tsx) over a
// pure fold of the same recorded stream, as Match Day's serve test does (usecases/__tests__/match-day.test.ts, "S1"). The stream is
// the engine's own golden corpus (`goldenCorpora`), so a change to the corpus moves the test with it.
import { foldMatchWithStoppage, initSquads, summaryOf, type EventEnvelope } from "@seazn/engine/core";
import { resolvePositions } from "@seazn/engine/sport";
import { badminton, setBasedServeContext, type SetBasedState } from "@seazn/engine/sports/setbased";
import { defaultLineupPair, goldenCorpora } from "@seazn/engine/testkit";
import { sql } from "@/lib/db";
import { appendEvent } from "@/server/engine-db/append-event";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { putScheduleSettings } from "@/server/usecases/schedule";
import { generateStageFixtures } from "@/server/usecases/stages";
import { createStagesOnLegacyOnline } from "@/server/usecases/__tests__/_legacy-online-stage";

export interface GoldenEvent {
  type: string;
  payload: unknown;
  /** Test-local: the index of the event this one voids. */
  voids?: number;
}

/** The badminton corpus's rally-by-rally stream: game 1 entered as its summary, game 2 point by point. */
export const BWF = (() => {
  const corpus = goldenCorpora()
    .map(({ corpus }) => corpus as { key: string; configs: Record<string, unknown>; streams: { config: string; events: GoldenEvent[] }[] })
    .find((c) => c.key === "badminton")!;
  const stream = corpus.streams.find(
    (st) =>
      st.events.some((e) => e.type === "badminton.game.summary") &&
      st.events.filter((e) => e.type === "badminton.rally").length >= 20 &&
      st.events.every((e) => e.type.startsWith("core.start") || e.type.startsWith("badminton.")),
  )!;
  return { cfg: badminton.configSchema.parse(corpus.configs[stream.config]), events: stream.events };
})();

const envelopesOf = (events: readonly GoldenEvent[]): EventEnvelope[] =>
  events.map((e, i) => ({
    id: `e-${i}`,
    fixtureId: "f-golden",
    seq: i,
    type: e.type,
    payload: e.payload,
    recordedAt: new Date(Date.UTC(2026, 10, 7, 10, 0, i)).toISOString(),
    recordedBy: null,
    ...(e.voids === undefined ? {} : { voids: `e-${e.voids}` }),
  }));

/** The engine's fold of `events` as the corpus seats them ("H" home, "A" away): who it says serves next, and its summary. */
export function engineSays(events: readonly GoldenEvent[]): {
  serving: "home" | "away" | null;
  summary: ReturnType<typeof summaryOf>;
} {
  const lineups = defaultLineupPair(resolvePositions(badminton, BWF.cfg));
  const envelopes = envelopesOf(events);
  const folded = foldMatchWithStoppage(badminton, BWF.cfg, lineups, envelopes);
  const state = folded.state as SetBasedState;
  const ctx = setBasedServeContext(badminton, { ...state, squads: state.squads ?? initSquads(lineups) }, envelopes);
  return { serving: ctx.side, summary: summaryOf(badminton, folded) };
}

/** The void of event `i`, as the test's own events say it. */
export const voidOf = (i: number): GoldenEvent => ({ type: "core.void", payload: {}, voids: i });

/** The ledger indexes after which a game-2 rally has just been recorded (so a moment of game 2 can be picked from the stream). */
export const GAME2_RALLY_ENDS: readonly number[] = BWF.events.flatMap((e, i) =>
  e.type === "badminton.rally" && i > BWF.events.findIndex((x) => x.type === "badminton.game.summary") ? [i + 1] : [],
);

export interface BadmintonFixture {
  id: string;
  home: string;
  away: string;
}

/** A badminton singles division of `competitionId` on `courtId`: four players, its round robin's six fixtures (unplaced), published
 *  (`scheduled`) unless `opts.published` is false. */
export async function badmintonFixtures(
  auth: AuthCtx,
  competitionId: string,
  courtId: string,
  opts: { published?: boolean } = {},
): Promise<BadmintonFixture[]> {
  const d = await createDivision(auth, competitionId, { name: "Singles", sport_key: "badminton", variant_key: "bwf", config: {} });
  await createEntrants(
    auth,
    d.id,
    ["Ivy Iles", "Jon Judd", "Kim Kerr", "Lou Lane"].map((n, i) => ({ kind: "individual" as const, display_name: n, seed: i + 1, members: [] })),
  );
  await putScheduleSettings(auth, d.id, {
    config: { startAt: "2026-11-01T00:00:00.000Z", matchMinutes: 30, gapMinutes: 0, courts: [courtId], perEntrantMinRest: 0, blackouts: [], sessionWindows: [] },
  });
  const [stage] = await createStagesOnLegacyOnline(auth, d.id, { seq: 1, kind: "league", name: "League", config: {} });
  await generateStageFixtures(auth, stage!.id);
  // A division in `setup` is invisible on a court (the publish gate): publish it unless the test is about the gate. After the
  // fixtures exist, so the setup writes above ran on a division still in setup.
  if (opts.published !== false) await sql`update divisions set status = 'scheduled' where id = ${d.id}`;
  return sql<BadmintonFixture[]>`
    select id, home_entrant_id as home, away_entrant_id as away from fixtures where stage_id = ${stage!.id} order by round_no, seq_in_round`;
}

/** Records `events` on the fixture through the real write path, the corpus's "H"/"A" seated on its own sides. With `from`, only the
 *  events from that ledger index on (the ledger already holds the first `from`), so a test can read the view after each event. */
export async function record(orgId: string, f: BadmintonFixture, events: readonly GoldenEvent[], from = 0): Promise<void> {
  const seat = (v: unknown): unknown =>
    v === "H"
      ? f.home
      : v === "A"
        ? f.away
        : Array.isArray(v)
          ? v.map(seat)
          : typeof v === "object" && v !== null
            ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, seat(x)]))
            : v;
  for (const [i, e] of events.entries()) {
    if (i < from) continue;
    const voids =
      e.voids === undefined
        ? undefined
        : (await sql<{ id: string }[]>`select id from score_events where fixture_id = ${f.id} order by seq offset ${e.voids} limit 1`)[0]!.id;
    await appendEvent(orgId, f.id, i, { type: e.type, payload: seat(e.payload), ...(voids === undefined ? {} : { voids }) });
  }
}
