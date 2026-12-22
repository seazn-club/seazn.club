// #293: the public page read "Finished" while a round or a stage was still to come. Driven through the real usecases, the real hub
// build and the Overview tab a spectator reads (`data-kind` on its status line). Real Postgres required; skipped without DATABASE_URL.
// Single sport (generic) on purpose: whether a stage is still to be drawn is a fact about stages, not about how a sport is scored.
import { afterAll, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/cache", () => ({ unstable_cache: (fn: (...args: unknown[]) => unknown) => fn, revalidateTag: vi.fn(), revalidatePath: vi.fn() }));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn(async () => undefined) }));

import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition, patchCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { startDivision } from "@/server/usecases/schedule";
import { completeStage, createStages, generateStageFixtures, issueChallenge } from "@/server/usecases/stages";
import { GENERIC_CONFIG, seedOrg } from "@/server/usecases/__tests__/_seed";
import { fixturesOf, playGeneric, playRoundGeneric, truthRig } from "@/server/usecases/__tests__/_americano-truth-rig";
import { OverviewTab } from "@/components/public-site/matches-hub/overview-tab";
import enPublic from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { loadCompetitionHub } from "../competition-hub";
import { CompetitionHubDoc } from "../competition-hub-schema";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

/** What the public page says about the competition now: the Overview's status rung, and how many of its matches are done. */
async function publicPage(competitionId: string) {
  await sql`update competitions set visibility = 'public' where id = ${competitionId}`;
  const [slugs] = await sql<{ org: string; comp: string }[]>`
    select o.slug as org, c.slug as comp from competitions c join organizations o on o.id = c.org_id where c.id = ${competitionId}`;
  const doc = CompetitionHubDoc.parse(await loadCompetitionHub(slugs!.org, slugs!.comp, new Date(), { uncached: true }));
  const html = renderToStaticMarkup(createElement(OverviewTab, { doc, dict: enPublic as Dict, locale: "en", now: Date.now() }));
  return {
    kind: /data-testid="mh-status" data-kind="([^"]+)"/.exec(html)?.[1] ?? null,
    done: doc.matches.filter((m) => m.bucket === "completed").length,
    total: doc.matches.length,
  };
}

type StageSpec = { kind: string; name: string; config: Record<string, unknown>; progression?: Record<string, unknown> };
/** A league whose top two go to a final, drawn only once the organiser completes the league. */
const LEAGUE_THEN_FINAL: StageSpec[] = [
  { kind: "league", name: "League", config: {} },
  { kind: "knockout", name: "Finals", config: {}, progression: { sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 2 }] }], placement: "rank_order", timing: "on_complete" } },
];

async function division(stages: StageSpec[]) {
  const { auth } = await seedOrg("pro");
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Autumn Open", visibility: "private", branding: {} });
  const div = await createDivision(auth, comp.id, { name: "Open", slug: "open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG } as never);
  const entrants = await createEntrants(auth, div.id, [1, 2, 3, 4].map((n) => ({ kind: "individual" as const, display_name: `E${n}`, seed: n, members: [] })));
  const rows = await createStages(auth, div.id, stages.map((s, i) => ({ seq: i + 1, progression: null, ...s })) as never);
  const first = rows.find((s) => s.seq === 1)!.id;
  await generateStageFixtures(auth, first);
  await startDivision(auth, div.id);
  return { auth, competitionId: comp.id, first, entrants };
}

/** Every seated match of the stage that is still to play, 2-1 to the home side. */
async function playSeated(auth: AuthCtx, stageId: string): Promise<number> {
  const open = (await fixturesOf(stageId)).filter((f) => f.status === "scheduled" && f.home !== null && f.away !== null);
  for (const f of open) await playGeneric(auth, f.id, 2, 1);
  return open.length;
}

describe.runIf(HAS_DB)("the public page's status line while something is still to come", () => {
  it("a Swiss between rounds is not Finished", async () => {
    const d = await division([{ kind: "swiss", name: "Swiss", config: { rounds: 2 } }]);
    await generateStageFixtures(d.auth, d.first); // Pair round 1
    expect(await playSeated(d.auth, d.first), "round 1").toBe(2);
    const page = await publicPage(d.competitionId);
    expect(page, "round 2's boards are on the page, not paired yet").toMatchObject({ done: 2, total: 4 });
    expect(page.kind).toBe("dates");
  });

  it("a league played out, its knockout not drawn yet, is not Finished", async () => {
    const d = await division(LEAGUE_THEN_FINAL);
    expect(await playSeated(d.auth, d.first), "the whole league").toBe(6);
    const page = await publicPage(d.competitionId);
    expect(page, "premise: every match on the page is done").toMatchObject({ done: 6, total: 6 });
    expect(page.kind).toBe("dates");
  });

  it("the same competition is Finished once the organiser marks it completed, its knockout never drawn", async () => {
    const d = await division(LEAGUE_THEN_FINAL);
    expect(await playSeated(d.auth, d.first), "the whole league").toBe(6);
    await patchCompetition(d.auth, d.competitionId, { status: "completed" });
    expect(await publicPage(d.competitionId)).toEqual({ kind: "finished", done: 6, total: 6 });
  });

  it("a second division with no stages yet keeps a played-out one from reading Finished", async () => {
    const d = await division([{ kind: "league", name: "League", config: {} }]);
    expect(await playSeated(d.auth, d.first)).toBe(6);
    const juniors = await createDivision(d.auth, d.competitionId, { name: "Juniors", slug: "juniors", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG } as never);
    expect(await publicPage(d.competitionId)).toEqual({ kind: "dates", done: 6, total: 6 });
    // An archived division is not on the page, so it owes the page nothing.
    await sql`update divisions set archived_at = now() where id = ${juniors.id}`;
    expect(await publicPage(d.competitionId)).toEqual({ kind: "finished", done: 6, total: 6 });
  });

  it("a ladder between challenges is not Finished", async () => {
    const d = await division([{ kind: "ladder", name: "Ladder", config: { challengeRange: 2 } }]);
    await issueChallenge(d.auth, d.first, { challenger_id: d.entrants[1]!.id, opponent_id: d.entrants[0]!.id });
    expect(await playSeated(d.auth, d.first), "the one challenge").toBe(1);
    expect(await publicPage(d.competitionId)).toEqual({ kind: "dates", done: 1, total: 1 });
  });

  it("a mexicano between rounds is not Finished, and is once the organiser completes it", async () => {
    const r = await truthRig({ mode: "mexicano" });
    expect(await playRoundGeneric(r, 1), "round 1, two courts").toBe(2);
    const page = await publicPage(r.competitionId);
    expect(page, "premise: only round 1 is drawn, and it is done").toMatchObject({ done: 2, total: 2 });
    expect(page.kind).toBe("dates");
    expect((await completeStage(r.auth, r.stageId)).completed).toBe(true);
    expect(await publicPage(r.competitionId)).toEqual({ kind: "finished", done: 2, total: 2 });
  });

  it("a league played out with nothing after it is Finished, before and after the organiser completes the stage", async () => {
    const d = await division([{ kind: "league", name: "League", config: {} }]);
    expect(await playSeated(d.auth, d.first)).toBe(6);
    expect((await publicPage(d.competitionId)).kind).toBe("finished");
    await completeStage(d.auth, d.first);
    expect((await publicPage(d.competitionId)).kind).toBe("finished");
  });
});
