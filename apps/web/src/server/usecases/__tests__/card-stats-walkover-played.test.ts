// A walkover is a recorded result, so a division card counts it as PLAYED. Seen on production (2026-12-18): a Knockout + Swiss division with
// every match resolved read "11 of 12 played · complete", because a forfeited fixture with BOTH entrants present (the Forfeit button's
// two-sided walkover) was kept out of the count; only a forfeit over an empty seat was in. The denominator is unchanged: matches, no cancelled.
//
// Driven through the real producers - the scorer's quick result (decided), `finalizeFixture` (finalized) and the Forfeit button's
// `core.forfeit` (forfeited, both entrants seated) - into the real consumers: the division card, the competition card, the desk, and the
// status line the competition page prints from the desk row (`statusLine`, as page.tsx calls it).
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { statusLine } from "@/lib/division-status-line";
import { t } from "@/lib/i18n-runtime";
import en from "@/dictionaries/en/ui.json";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { finalizeFixture, scoreEvent } from "../scoring";
import { getFixtureState } from "../fixtures";
import { createStages, generateStageFixtures } from "../stages";
import { listCompetitionCardStats, listDivisionCardStats } from "../card-stats";
import { getCompetitionDesk } from "../competition-desk";
import { seedOrg } from "./_seed";

vi.mock("next/cache", () => ({ unstable_cache: (fn: (...args: unknown[]) => unknown) => fn, revalidateTag: vi.fn(), revalidatePath: vi.fn() }));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn(async () => undefined) }));

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

/** The scorer's quick result: home wins 21-10, 21-10. Leaves the fixture `decided`. */
async function decide(auth: AuthCtx, fixtureId: string): Promise<void> {
  await scoreEvent(auth, fixtureId, { expected_seq: 0, type: "core.start", payload: {} });
  for (const seq of [1, 2]) {
    await scoreEvent(auth, fixtureId, { expected_seq: seq, type: "badminton.game.summary", payload: { home: 21, away: 10 } });
  }
}

describe.runIf(HAS_DB)("a walkover counts as played on the division card", () => {
  it("a league of 3 with one decided, one finalized and one two-sided walkover reads 3 of 3 played - card, competition card, desk and status line", async () => {
    const { auth } = await seedOrg("pro");
    const suffix = randomUUID().slice(0, 8);
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Walkover played " + suffix, visibility: "private", branding: {} });
    const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + suffix, sport_key: "badminton", variant_key: "bwf", config: {} });
    await createEntrants(
      auth,
      division.id,
      ["A", "B", "C"].map((n, i) => ({ kind: "individual" as const, display_name: n, seed: i + 1, members: [] })),
    );
    const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {}, progression: null });
    await startDivision(auth, division.id);
    await generateStageFixtures(auth, stage!.id);

    const rows = await sql<{ id: string; home_entrant_id: string; away_entrant_id: string }[]>`
      select id, home_entrant_id, away_entrant_id from fixtures where division_id = ${division.id} order by round_no, seq_in_round`;
    expect(rows.length, "premise: a league of three is three matches").toBe(3);

    await decide(auth, rows[0]!.id);
    await decide(auth, rows[1]!.id);
    await finalizeFixture(auth, rows[1]!.id, (await getFixtureState(auth, rows[1]!.id)).last_seq);
    const noShow = rows[2]!;
    await scoreEvent(auth, noShow.id, {
      expected_seq: (await getFixtureState(auth, noShow.id)).last_seq,
      type: "core.forfeit",
      payload: { by: noShow.away_entrant_id, reason: "walkover" },
    });

    const stored = await sql<{ status: string; home_entrant_id: string | null; away_entrant_id: string | null }[]>`
      select status, home_entrant_id, away_entrant_id from fixtures where division_id = ${division.id} order by status`;
    expect(stored.map((r) => r.status), "premise: the three statuses the card must read").toEqual(["decided", "finalized", "forfeited"]);
    expect(stored.every((r) => r.home_entrant_id !== null && r.away_entrant_id !== null), "premise: the walkover has both entrants present").toBe(true);

    const card = (await listDivisionCardStats(auth, comp.id)).get(division.id)!;
    expect({ played: card.played, total: card.total }, "division card").toEqual({ played: 3, total: 3 });
    const competition = (await listCompetitionCardStats(auth)).get(comp.id)!;
    expect({ played: competition.played, total: competition.total }, "competition card").toEqual({ played: 3, total: 3 });

    // The competition page prints the desk's row through `statusLine`; this is its own call, over the real desk.
    const desk = (await getCompetitionDesk(auth, comp.id)).divisions.get(division.id)!;
    expect({ played: desk.played, total: desk.total, phase: desk.phase }, "desk").toEqual({ played: 3, total: 3, phase: "finished" });
    const line = statusLine(en, {
      phase: desk.phase, played: desk.played, total: desk.total, unscheduled: desk.unscheduled, inPlay: desk.in_play,
      entrants: desk.entrants, next: null, needsDrawStageName: null, finalDecidedStageName: null,
      locale: "en", displayTz: desk.display_tz, now: new Date().toISOString(),
    });
    expect(line).toBe(t(en, "desk.status.finished", { played: 3, total: 3 }));
    expect(line).toBe("3 of 3 played · complete");
  }, 240_000);
});
