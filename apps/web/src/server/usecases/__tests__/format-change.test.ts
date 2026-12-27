// FMT5 (owner-approved mock, 2026-11-03): the division's format changes freely until the first result exists.
// `replaceStages` used to refuse FORMAT_LOCKED on ANY fixture row, which left "delete every stage, last first" as the
// only way to change a generated-but-unplayed division. Now:
//   - a result anywhere in the division (`fixtureHasResultSql`, the one played set rebuild and history read) is
//     FORMAT_LOCKED;
//   - otherwise the clear (fixtures, their schedule and setup) and the rebuild run in ONE transaction, behind the token
//     of a preview (`previewReplaceStages`, the route's `?dry_run=1`) whose counts are the rows the delete takes.
//
// Expected values are read off the rows (what existed before, what is gone after), never typed: a preview count is
// asserted equal to the number of rows the confirmed change actually deleted. Real Postgres; skipped without one.
import { afterAll, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { FORMAT_CHANGE_REFUSALS, type FormatChangePreview } from "@/lib/format-change";
import { appendEvent } from "@/server/engine-db";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { CreateStages } from "@/server/api-v1/schemas";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { applySchedule, putScheduleSettings, startDivision } from "../schedule";
import {
  createStages,
  DELETE_STAGE_NOT_LAST_MESSAGE,
  deleteStage,
  divisionFormatLocked,
  generateStageFixtures,
  previewReplaceStages,
  replaceStages,
} from "../stages";
import { fixtureHasResultSql } from "../fixture-results-sql";
import { createCourt, createVenue } from "../venues";
import { withdrawEntrantCascade } from "../withdrawal";
import { rigTarget } from "@/server/relay/__tests__/_session-rig";
import { truthRig } from "./_americano-truth-rig";
import { makeUser } from "./_seed";
import { attachTvScreenScoringLink } from "./_stage-setup-rig";

const HAS_DB = !!process.env.DATABASE_URL;
vi.stubEnv("DEVICE_LINK_KEK", randomBytes(32).toString("hex")); // every mint seals; a throwaway key, never the developer's

// The cleared boards leave the public pages after the commit (`afterScheduleWrite`, deleteStage's publish): a passthrough
// spy on the division fire, so the change still revalidates for real and the test can see that it did, and when.
const fired = vi.hoisted(() => [] as string[]);
vi.mock("@/server/public-site/revalidate", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/public-site/revalidate")>();
  return {
    ...real,
    fireDivisionRevalidate: (...args: Parameters<typeof real.fireDivisionRevalidate>) => {
      fired.push(args[0]);
      return real.fireDivisionRevalidate(...args);
    },
  };
});
const firedFor = (divisionId: string) => fired.filter((d) => d === divisionId).length;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

type Body = Extract<CreateStages, unknown[]>;
const league = (seq: number, name = `League ${seq}`) => ({ seq, kind: "league" as const, name, config: {}, progression: null });
const knockout = (seq: number, name = "Knockout") => ({ seq, kind: "knockout" as const, name, config: {}, progression: null });

async function seedOrg(): Promise<AuthCtx> {
  const suffix = randomUUID().slice(0, 8);
  const owner = await makeUser("fmt5-owner");
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by) values (${"Fmt5 " + suffix}, ${"fmt5-" + suffix}, ${owner.id})
    returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${owner.id}, 'owner')`;
  await setOrgPlan(orgId, "pro");
  await invalidateOrgEntitlements(orgId);
  return { orgId, via: "session", userId: owner.id, role: "owner", keyId: null };
}

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  competitionId: string;
  entrantIds: string[];
}

async function seedDivision(opts: { entrants: number; sport?: string; variant?: string }): Promise<Rig> {
  const auth = await seedOrg();
  const comp = await createCompetition(auth, {
    ends_on: "2030-12-31",
    name: "Fmt5 Cup " + randomUUID().slice(0, 6),
    visibility: "private",
    branding: {},
  });
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + randomUUID().slice(0, 6),
    sport_key: opts.sport ?? "badminton",
    variant_key: opts.variant ?? "bwf",
    config: {},
  });
  const entrants = await createEntrants(
    auth,
    division.id,
    Array.from({ length: opts.entrants }, (_, i) => ({
      kind: "individual" as const,
      display_name: `P${i + 1}`,
      seed: i + 1,
      members: [],
    })),
  );
  return { auth, divisionId: division.id, competitionId: comp.id, entrantIds: entrants.map((e) => e.id) };
}

/** The division as rows: its stages in board order and its fixtures. */
async function board(divisionId: string) {
  const stages = await sql<{ id: string; name: string; kind: string }[]>`
    select id, name, kind from stages where division_id = ${divisionId} order by seq`;
  const fixtures = await sql<{ id: string; scheduled_at: Date | null; court_id: string | null; status: string }[]>`
    select f.id, f.scheduled_at, f.court_id, f.status from fixtures f join stages s on s.id = f.stage_id
     where s.division_id = ${divisionId} order by f.id`;
  return { stages, fixtures, fixtureIds: fixtures.map((f) => f.id) };
}

/** The setup rows hanging off `fixtureIds`, per table, by id — what the cascade takes. */
const SETUP_TABLES = [
  "lineups",
  "fixture_officials",
  "device_links",
  "fixture_calls",
  "fixture_availability",
  "fixture_play_flags",
  "fixture_stream_settings",
  "fixture_stream_codes",
] as const;
type SetupTable = (typeof SETUP_TABLES)[number];

async function setupRows(fixtureIds: readonly string[]): Promise<Record<SetupTable, number>> {
  const out = {} as Record<SetupTable, number>;
  for (const t of SETUP_TABLES) {
    const [{ n }] = fixtureIds.length === 0
      ? [{ n: 0 }]
      : await sql<{ n: number }[]>`select count(*)::int as n from ${sql(t)} where fixture_id in ${sql(fixtureIds)}`;
    out[t] = n;
  }
  return out;
}

/** Two courts, and every placeable fixture (both seats or none decided yet, not a bye) given a time on one of them. */
async function schedule(rig: Rig, stageId: string): Promise<{ courts: string[]; placed: number }> {
  const venue = await createVenue(rig.auth, { name: "Hall " + randomUUID().slice(0, 4), sort: 0 });
  const c1 = await createCourt(rig.auth, venue.id, { name: "C1", sort: 0, tags: [] });
  const c2 = await createCourt(rig.auth, venue.id, { name: "C2", sort: 1, tags: [] });
  const rows = await sql<{ id: string }[]>`
    select id from fixtures where stage_id = ${stageId} and status = 'scheduled' order by fixture_no`;
  await applySchedule(rig.auth, stageId, {
    source: "manual",
    assignments: rows.map((r, i) => ({
      fixture_id: r.id,
      scheduled_at: new Date(Date.UTC(2030, 5, 1, 9 + Math.floor(i / 2))).toISOString(),
      court_id: i % 2 === 0 ? c1.id : c2.id,
    })),
  });
  return { courts: [c1.id, c2.id], placed: rows.length };
}

/** A code in the stream-code alphabet (`fixture_stream_codes_code_check`: 12 of 0-9 a-z without i, l, o, u). */
const streamCode = (): string =>
  Array.from({ length: 12 }, () => "0123456789abcdefghjkmnpqrstvwxyz"[Math.floor(Math.random() * 32)]).join("");

/** Raises the change's refusal, or returns what it raised: the error as the caller sees it. */
async function refusal(p: Promise<unknown>): Promise<{ status?: number; code?: string; extra?: Record<string, unknown> }> {
  return p.then(
    () => {
      throw new Error("expected a refusal, the change went through");
    },
    (e: unknown) => e as { status?: number; code?: string; extra?: Record<string, unknown> },
  );
}

describe.skipIf(!HAS_DB)("FMT5 — a generated, unplayed division changes format in one confirmed step", () => {
  it("a 6-entrant knockout (its byes included): the preview names what the change clears, and the confirm clears exactly that", async () => {
    const rig = await seedDivision({ entrants: 6 });
    const [stage] = await createStages(rig.auth, rig.divisionId, [knockout(1)]);
    await generateStageFixtures(rig.auth, stage!.id);
    const { courts, placed } = await schedule(rig, stage!.id);
    const before = await board(rig.divisionId);
    // The differential the brief's typed status list would get wrong: a fresh knockout of 6 holds its byes as
    // `forfeited` rows, and no result.
    expect(before.fixtures.filter((f) => f.status === "forfeited").length, "premise: the draw holds byes").toBeGreaterThan(0);
    expect(placed, "premise: fixtures are on the schedule").toBeGreaterThan(0);
    expect(await divisionFormatLocked(rig.auth, rig.divisionId), "a bye is not a result").toBe(false);

    const firedBefore = firedFor(rig.divisionId);
    const preview = await previewReplaceStages(rig.auth, rig.divisionId, [league(1)]);
    expect(firedFor(rig.divisionId), "a dry run publishes nothing").toBe(firedBefore);
    expect(preview.stages).toEqual(before.stages.map((s) => ({ id: s.id, name: s.name })));
    expect(preview.fixtures).toBe(before.fixtures.length);
    expect(preview.slots).toBe(before.fixtures.filter((f) => f.scheduled_at !== null).length);
    expect(preview.courts).toBe(new Set(before.fixtures.map((f) => f.court_id).filter((c) => c !== null)).size);
    expect(preview.courts, "both courts carry a fixture").toBe(courts.length);
    expect(typeof preview.token).toBe("string");
    // The preview wrote nothing: the very same rows stand.
    const unchanged = await board(rig.divisionId);
    expect(unchanged.stages).toEqual(before.stages);
    expect(unchanged.fixtureIds).toEqual(before.fixtureIds);

    const rows = await replaceStages(rig.auth, rig.divisionId, [league(1)], { clear: preview.token! });
    expect(rows.map((r) => r.kind)).toEqual(["league"]);
    // Fired by the time the change resolves (a voided fire after the request is dropped: stage-revalidate-settles).
    expect(firedFor(rig.divisionId), "the cleared boards leave the public pages").toBe(firedBefore + 1);
    const after = await board(rig.divisionId);
    expect(after.stages.map((s) => s.id)).toEqual(rows.map((r) => r.id));
    // What the preview said is what went: every one of the fixtures it counted, and its schedule with it.
    const [{ left }] = await sql<{ left: number }[]>`select count(*)::int as left from fixtures where id in ${sql(before.fixtureIds)}`;
    expect(left, "the counted fixtures are gone").toBe(0);
    expect(before.fixtures.length - left).toBe(preview.fixtures);
    expect(after.fixtures).toEqual([]);

    // The structural ledger names the change, and the division's watermark moves with it.
    const [event] = await sql<{ seq: number; type: string; payload: { fixtures: number; stages: { id: string }[] } }[]>`
      select seq::int, type, payload from division_events where division_id = ${rig.divisionId} order by seq desc limit 1`;
    expect(event!.type).toBe("stages_replaced");
    expect(event!.payload.fixtures).toBe(preview.fixtures);
    expect(event!.payload.stages.map((s) => s.id)).toEqual(before.stages.map((s) => s.id));
    const [{ seq }] = await sql<{ seq: number }[]>`select seq::int from divisions where id = ${rig.divisionId}`;
    expect(seq).toBe(event!.seq);
  });

  it("no token: 409 FORMAT_CHANGE_CONFIRM with the preview; a token from before a schedule edit: FORMAT_CHANGE_STALE with the fresh one; nothing changes", async () => {
    const rig = await seedDivision({ entrants: 4 });
    const [stage] = await createStages(rig.auth, rig.divisionId, [league(1)]);
    await generateStageFixtures(rig.auth, stage!.id);
    const before = await board(rig.divisionId);

    const firedBefore = firedFor(rig.divisionId);
    const asked = await refusal(replaceStages(rig.auth, rig.divisionId, [knockout(1)]));
    expect(asked).toMatchObject({ status: 409, code: "FORMAT_CHANGE_CONFIRM" });
    expect(firedFor(rig.divisionId), "a refused change publishes nothing").toBe(firedBefore);
    const offered = asked.extra?.preview as FormatChangePreview;
    expect(offered.fixtures).toBe(before.fixtures.length);
    expect(offered.slots, "nothing is scheduled yet").toBe(0);
    expect(await board(rig.divisionId)).toEqual(before);

    const old = await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]);
    expect(old.token, "the preview and the refusal's preview name the same board").toBe(offered.token);
    await schedule(rig, stage!.id); // the board moves under the open confirm
    const stale = await refusal(replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: old.token! }));
    expect(stale).toMatchObject({ status: 409, code: "FORMAT_CHANGE_STALE" });
    const fresh = stale.extra?.preview as FormatChangePreview;
    expect(fresh.token).not.toBe(old.token);
    expect(fresh.slots).toBe((await board(rig.divisionId)).fixtures.filter((f) => f.scheduled_at !== null).length);
    expect((await board(rig.divisionId)).fixtureIds).toEqual(before.fixtureIds);

    // The positive pair: the fresh token goes through.
    await replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: fresh.token! });
    expect((await board(rig.divisionId)).stages.map((s) => s.kind)).toEqual(["knockout"]);
  });

  it("one result anywhere locks the format: the preview and the change are FORMAT_LOCKED, the board untouched", async () => {
    const rig = await seedDivision({ entrants: 4 });
    const [s1, s2] = await createStages(rig.auth, rig.divisionId, [league(1), league(2, "Second")]);
    await generateStageFixtures(rig.auth, s1!.id);
    const open = await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]);
    expect(await divisionFormatLocked(rig.auth, rig.divisionId)).toBe(false);
    const [first] = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${s1!.id} order by fixture_no limit 1`;
    await appendEvent(rig.auth.orgId, first!.id, 0, { type: "core.start", payload: {} });
    const before = await board(rig.divisionId);

    expect(await divisionFormatLocked(rig.auth, rig.divisionId)).toBe(true);
    const locked = { status: 409, code: "FORMAT_LOCKED" };
    expect(await refusal(previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]))).toMatchObject(locked);
    expect(await refusal(replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: open.token! }))).toMatchObject(locked);
    // Division-wide: the untouched second stage is part of the same locked format.
    expect(s2).toBeDefined();
    expect(await board(rig.divisionId)).toEqual(before);
    expect(FORMAT_CHANGE_REFUSALS.FORMAT_LOCKED.message).toBe("Format is locked once scoring starts.");
  });
});

describe.skipIf(!HAS_DB)("FMT5 — what refuses the clear even with a token, and what goes with it", () => {
  /** A league of 4 with its fixtures, the token of a change to a knockout, and the board before. */
  async function ready() {
    const rig = await seedDivision({ entrants: 4 });
    const [stage] = await createStages(rig.auth, rig.divisionId, [league(1)]);
    await generateStageFixtures(rig.auth, stage!.id);
    const before = await board(rig.divisionId);
    return { rig, stageId: stage!.id, before, fixtureId: before.fixtureIds[0]! };
  }
  const change = async (rig: Rig, body: Body = [knockout(1)]) => {
    const p = await previewReplaceStages(rig.auth, rig.divisionId, body);
    return replaceStages(rig.auth, rig.divisionId, body, { clear: p.token! });
  };

  it("an ACTIVE stream session refuses (FORMAT_STREAM_LIVE, naming the match), at the preview too; an ended one does not, and its record survives unbound", async () => {
    const { rig, before, fixtureId } = await ready();
    const targetId = await rigTarget(rig.auth.orgId);
    const [session] = await sql<{ id: string }[]>`
      insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id,
                                           division_id, entitlement_via_override)
      select f.id, ${rig.auth.orgId}, 'passthrough', 'live', ${targetId}, ${rig.auth.userId}, d.sport_key, d.competition_id,
             f.division_id, true
        from fixtures f join divisions d on d.id = f.division_id where f.id = ${fixtureId}
      returning id`;
    const [{ fixture_no }] = await sql<{ fixture_no: number }[]>`select fixture_no from fixtures where id = ${fixtureId}`;
    const live = { status: 409, code: "FORMAT_STREAM_LIVE", extra: { fixture_id: fixtureId, fixture_no } };
    expect(await refusal(previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]))).toMatchObject(live);
    expect((await board(rig.divisionId)).fixtureIds).toEqual(before.fixtureIds);

    await sql`update fixture_stream_sessions set state = 'completed', ended_at = now() where id = ${session!.id}`;
    await change(rig);
    const [kept] = await sql<{ fixture_id: string | null }[]>`select fixture_id from fixture_stream_sessions where id = ${session!.id}`;
    expect(kept, "the session's record is kept (billing and history)").toEqual({ fixture_id: null });
  });

  it("an online game on a board refuses (ONLINE_GAME_EXISTS); the board untouched", async () => {
    const { rig, before, fixtureId } = await ready();
    await sql`
      insert into fixture_external_play (fixture_id, org_id, scheduled_at_basis, status, challenge_id)
      values (${fixtureId}, ${rig.auth.orgId}, now(), 'ready', ${"gm-" + randomUUID().slice(0, 12)})`;
    expect(await refusal(previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]))).toMatchObject({
      status: 409,
      code: "ONLINE_GAME_EXISTS",
    });
    expect((await board(rig.divisionId)).fixtureIds).toEqual(before.fixtureIds);
  });

  it("a match with its own format refuses by name (FIXTURE_HAS_OWN_FORMAT); set back, the change goes through", async () => {
    const { rig, before, fixtureId } = await ready();
    await sql`update fixtures set rules_override = ${sql.json({ bestOf: 1 } as never)} where id = ${fixtureId}`;
    const [{ fixture_no }] = await sql<{ fixture_no: number }[]>`select fixture_no from fixtures where id = ${fixtureId}`;
    expect(await refusal(previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]))).toMatchObject({
      status: 409,
      code: "FIXTURE_HAS_OWN_FORMAT",
      extra: { fixture_id: fixtureId, fixture_no },
    });
    expect((await board(rig.divisionId)).fixtureIds).toEqual(before.fixtureIds);
    await sql`update fixtures set rules_override = null where id = ${fixtureId}`;
    await change(rig);
    expect((await board(rig.divisionId)).stages.map((s) => s.kind)).toEqual(["knockout"]);
  });

  it("a frozen schedule refuses the clear (422 SCHEDULE_LOCKED); with no fixtures the freeze has nothing to guard", async () => {
    const { rig, before } = await ready();
    await sql`update divisions set schedule_locked = true where id = ${rig.divisionId}`;
    expect(await refusal(previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]))).toMatchObject({
      status: 422,
      code: "SCHEDULE_LOCKED",
    });
    expect((await board(rig.divisionId)).fixtureIds).toEqual(before.fixtureIds);
    // The empty case: a frozen division with no fixtures replaces its stages as it always has.
    const bare = await seedDivision({ entrants: 2 });
    await createStages(bare.auth, bare.divisionId, [league(1)]);
    await sql`update divisions set schedule_locked = true where id = ${bare.divisionId}`;
    const rows = await replaceStages(bare.auth, bare.divisionId, [knockout(1)]);
    expect(rows.map((r) => r.kind)).toEqual(["knockout"]);
  });

  it("setup goes with the fixtures (ON DELETE CASCADE), and the preview counts what the confirm then deletes", async () => {
    const { rig, before, stageId } = await ready();
    const { courts } = await schedule(rig, stageId);
    const [a, b] = before.fixtureIds;
    const person = async (name: string) =>
      (await sql<{ id: string }[]>`insert into persons (org_id, full_name) values (${rig.auth.orgId}, ${name}) returning id`)[0]!.id;
    const p1 = await person("Umpire");
    const p2 = await person("Player");
    const [official] = await sql<{ id: string }[]>`
      insert into officials (org_id, person_id, display_name, role_keys)
      values (${rig.auth.orgId}, ${p1}, 'Umpire', ${sql.json(["umpire"])}) returning id`;
    await sql`insert into fixture_officials (org_id, fixture_id, official_id, role_key, response)
              values (${rig.auth.orgId}, ${a!}, ${official!.id}, 'umpire', 'accepted')`;
    const [home] = await sql<{ home_entrant_id: string }[]>`select home_entrant_id from fixtures where id = ${a!}`;
    await sql`insert into lineups (fixture_id, entrant_id, person_id, org_id, slot, order_no)
              values (${a!}, ${home!.home_entrant_id}, ${p2}, ${rig.auth.orgId}, 'starting', 1)`;
    // Controller ruling I1 (fix round 1): two LIVE remote-scoring links, plus a revoked one and an expired one. All four go
    // with their boards; only the two live ones stop anything, so only they are counted.
    const link = (f: string, dead: "revoked" | "expired" | null) => sql`
      insert into device_links (org_id, fixture_id, token_hash, issued_by, revoked_at, expires_at)
      values (${rig.auth.orgId}, ${f}, ${createHash("sha256").update(randomUUID()).digest("hex")}, ${rig.auth.userId},
              ${dead === "revoked" ? sql`now() - interval '1 hour'` : null},
              ${dead === "expired" ? sql`now() - interval '1 minute'` : sql`now() + interval '1 day'`})`;
    const LIVE = [a!, b!];
    for (const f of LIVE) await link(f, null);
    await link(a!, "revoked");
    await link(b!, "expired");
    const [placed] = await sql<{ court_id: string; scheduled_at: Date }[]>`select court_id, scheduled_at from fixtures where id = ${b!}`;
    await sql`insert into fixture_calls (fixture_id, org_id, court_id, called_at)
              values (${b!}, ${rig.auth.orgId}, ${placed!.court_id}, ${placed!.scheduled_at})`;
    await sql`insert into fixture_availability (fixture_id, person_id, org_id, status) values (${a!}, ${p2}, ${rig.auth.orgId}, 'in')`;
    await sql`insert into fixture_play_flags (fixture_id, org_id, kind) values (${a!}, ${rig.auth.orgId}, 'camera_lost')`;
    await sql`insert into fixture_stream_settings (fixture_id, org_id) values (${a!}, ${rig.auth.orgId})`;
    await sql`insert into fixture_stream_codes (org_id, fixture_id, code, tok_hash, issued_by)
              values (${rig.auth.orgId}, ${a!}, ${streamCode()}, ${createHash("sha256").update(randomUUID()).digest("hex")}, ${rig.auth.userId})`;

    const had = await setupRows(before.fixtureIds);
    const seeded = SETUP_TABLES.filter((t) => had[t] > 0);
    expect(seeded, "anti-vacuity: every setup table carries a row").toEqual([...SETUP_TABLES]);

    const preview = await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]);
    expect(await setupRows(before.fixtureIds), "the preview deleted nothing").toEqual(had);
    expect(preview.courts).toBe(courts.length);
    await replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: preview.token! });
    const left = await setupRows(before.fixtureIds);
    for (const t of SETUP_TABLES) expect(left[t], `${t}: cascaded with its fixture`).toBe(0);
    // The counts the confirm named are the rows it took.
    expect(preview.officials).toBe(had.fixture_officials - left.fixture_officials);
    expect(preview.lineups).toBe(had.lineups - left.lineups);
    // Live links only: the two inserted live, never the revoked or the expired one - which went all the same.
    expect(had.device_links, "premise: live, revoked and expired links stood").toBe(LIVE.length + 2);
    expect(preview.device_links, "the live remote-scoring links the confirm names").toBe(LIVE.length);
    expect(had.device_links - left.device_links, "every link went with its board").toBe(had.device_links);
    expect(preview.calls).toBe(had.fixture_calls - left.fixture_calls);
    expect(preview.voided_scores, "nothing was recorded, so nothing voided").toBe(0);
    // The official survives (only the appointment goes), and so does the person.
    expect(await sql`select 1 from officials where id = ${official!.id}`).toHaveLength(1);
  });

  // Hall TV court screens, Task 9 (gap ruling): the confirm names the live remote-scoring links the clear takes. A screen's own
  // scoring link (`tv_link_id`) goes with its board too, but the screen mints and retires it by itself: it is no device to name.
  it("the confirm does not name a hall TV screen's scoring link as a scoring device; a plain live link on another match is still named", async () => {
    const { rig, before, stageId } = await ready();
    await schedule(rig, stageId);
    const [onScreen, onPlain] = before.fixtureIds;
    const screen = await attachTvScreenScoringLink(rig.auth, rig.competitionId, onScreen!);
    const [premise] = await sql<{ n: number }[]>`
      select count(*)::int as n from device_links where tv_link_id = ${screen.tvLinkId} and revoked_at is null and expires_at is null`;
    expect(premise!.n, "premise: a live, non-expiring screen link stands on a match").toBe(1);
    expect((await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)])).device_links, "the screen's link alone: none to name").toBe(0);

    await sql`
      insert into device_links (org_id, fixture_id, token_hash, issued_by, expires_at)
      values (${rig.auth.orgId}, ${onPlain!}, ${createHash("sha256").update(randomUUID()).digest("hex")}, ${rig.auth.userId}, now() + interval '1 day')`;
    const preview = await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]);
    expect(preview.device_links, "the plain link is named, the screen's still is not").toBe(1);
    await replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: preview.token! });
    expect(await setupRows(before.fixtureIds), "both went with their board").toMatchObject({ device_links: 0 });
  });
});

describe.skipIf(!HAS_DB)("FMT5 — one transaction; the plan gates and the billing freeze answer as before", () => {
  it("a refusal raised AFTER the clear (a progression with no source) rolls the clear back: fixtures, stages and ledger as they were", async () => {
    const rig = await seedDivision({ entrants: 4 });
    const [stage] = await createStages(rig.auth, rig.divisionId, [league(1)]);
    await generateStageFixtures(rig.auth, stage!.id);
    const before = await board(rig.divisionId);
    const [{ events }] = await sql<{ events: number }[]>`select count(*)::int as events from division_events where division_id = ${rig.divisionId}`;
    const orphan = {
      seq: 1,
      kind: "knockout" as const,
      name: "Cup",
      config: {},
      progression: {
        sources: [{ stage: "previous" as const, take: [{ kind: "rankRange" as const, from: 1, to: 2 }] }],
        placement: "rank_order" as const,
        timing: "on_complete" as const,
      },
    };
    // The preview runs the same body, so it raises the same refusal before any confirm is offered.
    expect(await refusal(previewReplaceStages(rig.auth, rig.divisionId, [orphan]))).toMatchObject({ code: "SEEDING_RULES_MISSING" });
    const token = (await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)])).token!;
    expect(await refusal(replaceStages(rig.auth, rig.divisionId, [orphan], { clear: token }))).toMatchObject({
      status: 422,
      code: "SEEDING_RULES_MISSING",
    });
    expect(await board(rig.divisionId)).toEqual(before);
    const [{ after }] = await sql<{ after: number }[]>`select count(*)::int as after from division_events where division_id = ${rig.divisionId}`;
    expect(after, "no ledger row for a change that did not happen").toBe(events);
  });

  it("a plan gate (formats.double_elim denied) is 402 with fixtures on the board, preview and change alike; nothing changes", async () => {
    const rig = await seedDivision({ entrants: 4 });
    const [stage] = await createStages(rig.auth, rig.divisionId, [league(1)]);
    await generateStageFixtures(rig.auth, stage!.id);
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
      values (${rig.auth.orgId}, 'formats.double_elim', false, 'test')
      on conflict (org_id, feature_key) do update set bool_value = false`;
    await invalidateOrgEntitlements(rig.auth.orgId);
    const before = await board(rig.divisionId);
    const de = [{ seq: 1, kind: "double_elim" as const, name: "DE", config: {}, progression: null }];
    const gate = { status: 402, featureKey: "formats.double_elim" };
    expect(await refusal(previewReplaceStages(rig.auth, rig.divisionId, de))).toMatchObject(gate);
    const token = (await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)])).token!;
    expect(await refusal(replaceStages(rig.auth, rig.divisionId, de, { clear: token }))).toMatchObject(gate);
    expect(await board(rig.divisionId)).toEqual(before);
  });

  it("a billing-frozen competition is 402 competitions.max_active, with or without fixtures; nothing changes", async () => {
    const rig = await seedDivision({ entrants: 4 });
    const [stage] = await createStages(rig.auth, rig.divisionId, [league(1)]);
    await generateStageFixtures(rig.auth, stage!.id);
    const token = (await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)])).token!;
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, int_value)
      values (${rig.auth.orgId}, 'competitions.max_active', 0)
      on conflict (org_id, feature_key) do update set int_value = 0, bool_value = null`;
    await invalidateOrgEntitlements(rig.auth.orgId);
    const before = await board(rig.divisionId);
    const freeze = { status: 402, featureKey: "competitions.max_active" };
    expect(await refusal(previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]))).toMatchObject(freeze);
    expect(await refusal(replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: token }))).toMatchObject(freeze);
    expect(await board(rig.divisionId)).toEqual(before);
  });
});

describe.skipIf(!HAS_DB)("FMT5 — sequences", () => {
  it("the format changed twice: each preview names the stages the last change made", async () => {
    const rig = await seedDivision({ entrants: 4 });
    const [stage] = await createStages(rig.auth, rig.divisionId, [league(1)]);
    await generateStageFixtures(rig.auth, stage!.id);
    const first = await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]);
    const [ko] = await replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: first.token! });
    await generateStageFixtures(rig.auth, ko!.id);
    const second = await previewReplaceStages(rig.auth, rig.divisionId, [league(1, "Round robin"), knockout(2, "Final")]);
    expect(second.stages).toEqual([{ id: ko!.id, name: "Knockout" }]);
    expect(second.fixtures).toBe((await board(rig.divisionId)).fixtures.length);
    expect(second.token).not.toBe(first.token);
    const rows = await replaceStages(rig.auth, rig.divisionId, [league(1, "Round robin"), knockout(2, "Final")], { clear: second.token! });
    expect(rows.map((r) => r.name)).toEqual(["Round robin", "Final"]);
    const types = await sql<{ type: string }[]>`
      select type from division_events where division_id = ${rig.divisionId} and type = 'stages_replaced'`;
    expect(types, "one ledger row per confirmed change").toHaveLength(2);
  });

  it("after a withdrawal (before Start, a plain status flip): the format still changes, and the new board leaves the withdrawn entrant out", async () => {
    const rig = await seedDivision({ entrants: 5 });
    const [stage] = await createStages(rig.auth, rig.divisionId, [league(1)]);
    await generateStageFixtures(rig.auth, stage!.id);
    const gone = rig.entrantIds[0]!;
    await withdrawEntrantCascade(rig.auth, gone);
    expect(await divisionFormatLocked(rig.auth, rig.divisionId), "a pre-Start withdrawal records no result").toBe(false);
    const p = await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]);
    const [ko] = await replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: p.token! });
    await generateStageFixtures(rig.auth, ko!.id);
    const seated = await sql<{ n: number }[]>`
      select count(*)::int as n from fixtures where stage_id = ${ko!.id} and ${gone} in (home_entrant_id, away_entrant_id)`;
    expect(seated[0]!.n).toBe(0);
    expect((await board(rig.divisionId)).fixtures.length, "the new board was drawn").toBeGreaterThan(0);
  });

  it("another sport: a started chess Swiss with round 1 paired (5 players, so a system bye) changes format; the bye is no result", async () => {
    const rig = await seedDivision({ entrants: 5, sport: "boardgame", variant: "classical" });
    const [swiss] = await createStages(rig.auth, rig.divisionId, [
      { seq: 1, kind: "swiss", name: "Swiss", config: { rounds: 3 }, progression: null },
    ]);
    await startDivision(rig.auth, rig.divisionId);
    await generateStageFixtures(rig.auth, swiss!.id);
    const [{ byes }] = await sql<{ byes: number }[]>`
      select count(*)::int as byes from fixtures where stage_id = ${swiss!.id} and ext_key ~ '-bye$' and home_entrant_id is not null`;
    expect(byes, "premise: round 1 seats a bye").toBeGreaterThan(0);
    expect(await divisionFormatLocked(rig.auth, rig.divisionId)).toBe(false);
    const before = await board(rig.divisionId);
    const p = await previewReplaceStages(rig.auth, rig.divisionId, [league(1, "All play all")]);
    expect(p.fixtures).toBe(before.fixtures.length);
    const rows = await replaceStages(rig.auth, rig.divisionId, [league(1, "All play all")], { clear: p.token! });
    expect(rows.map((r) => r.kind)).toEqual(["league"]);
    expect((await board(rig.divisionId)).fixtures).toEqual([]);
    // And the new stage draws on the started division.
    await generateStageFixtures(rig.auth, rows[0]!.id);
    expect((await board(rig.divisionId)).fixtures.length).toBeGreaterThan(0);
  });

  it("generated with no schedule: the preview has no slots and no courts, and the change goes through", async () => {
    const rig = await seedDivision({ entrants: 4 });
    const [stage] = await createStages(rig.auth, rig.divisionId, [league(1)]);
    await generateStageFixtures(rig.auth, stage!.id);
    const p = await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]);
    expect(p.fixtures).toBeGreaterThan(0);
    expect([p.slots, p.courts]).toEqual([0, 0]);
    await replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: p.token! });
    expect((await board(rig.divisionId)).stages.map((s) => s.kind)).toEqual(["knockout"]);
  });

  it("a schedule set up but nothing generated: no fixture to clear, so no token is asked and the stages are simply replaced", async () => {
    const rig = await seedDivision({ entrants: 4 });
    await createStages(rig.auth, rig.divisionId, [league(1)]);
    const venue = await createVenue(rig.auth, { name: "Hall", sort: 0 });
    const court = await createCourt(rig.auth, venue.id, { name: "C1", sort: 0, tags: [] });
    await putScheduleSettings(rig.auth, rig.divisionId, {
      config: {
        startAt: "2030-06-01T09:00:00.000Z",
        matchMinutes: 30,
        gapMinutes: 0,
        courts: [court.id],
        perEntrantMinRest: 0,
        blackouts: [],
        sessionWindows: [],
      },
      tz: "UTC",
    });
    const p = await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]);
    expect(p).toMatchObject({ fixtures: 0, slots: 0, courts: 0, token: null });
    const rows = await replaceStages(rig.auth, rig.divisionId, [knockout(1)]);
    expect(rows.map((r) => r.kind)).toEqual(["knockout"]);
    const types = await sql`select 1 from division_events where division_id = ${rig.divisionId} and type = 'stages_replaced'`;
    expect(types, "nothing was cleared, so nothing is ledgered").toHaveLength(0);
  });
});

describe.skipIf(!HAS_DB)("FMT5 fix round 1 — the lock is a result that STANDS (controller ruling I2), and its edges", () => {
  /** Standing / voided events on one fixture, as the ledger holds them. */
  async function ledger(fixtureId: string) {
    const rows = await sql<{ id: string; seq: number; type: string; voids: string | null }[]>`
      select id, seq::int, type, voids_event_id as voids from score_events where fixture_id = ${fixtureId} order by seq`;
    const voided = new Set(rows.flatMap((r) => (r.voids === null ? [] : [r.voids])));
    return { rows, standing: rows.filter((r) => r.type !== "core.void" && !voided.has(r.id)) };
  }
  /** History's played set over one fixture (`fixtureHasResultSql`): the monotonic one the format lock no longer follows. */
  async function inHistorysPlayedSet(fixtureId: string): Promise<boolean> {
    const [row] = await sql<{ r: boolean }[]>`
      select ${fixtureHasResultSql(sql as never)} as r from fixtures f where f.id = ${fixtureId}`;
    return row!.r;
  }

  it("the empty case first: a division with no stage and no fixture is not locked, and its preview names nothing", async () => {
    const rig = await seedDivision({ entrants: 4 });
    expect((await board(rig.divisionId)).stages, "premise: no stage").toEqual([]);
    expect(await divisionFormatLocked(rig.auth, rig.divisionId)).toBe(false);
    const p = await previewReplaceStages(rig.auth, rig.divisionId, [league(1)]);
    expect(p).toMatchObject({ stages: [], fixtures: 0, slots: 0, courts: 0, device_links: 0, voided_scores: 0, token: null });
  });

  it("score, void, score again: locked, then open (the deleteStage copy's way out works), then locked; voided again, the change clears the voided ledger", async () => {
    const rig = await seedDivision({ entrants: 4 });
    const [s1, s2] = await createStages(rig.auth, rig.divisionId, [league(1), league(2, "Second")]);
    await generateStageFixtures(rig.auth, s1!.id);
    const [fx] = await sql<{ id: string; home_entrant_id: string }[]>`
      select id, home_entrant_id from fixtures where stage_id = ${s1!.id} and home_entrant_id is not null
         and away_entrant_id is not null order by fixture_no limit 1`;
    const id = fx!.id;
    const locked = { status: 409, code: "FORMAT_LOCKED" };

    // Score: a Start and a rally.
    await appendEvent(rig.auth.orgId, id, 0, { type: "core.start", payload: {} });
    await appendEvent(rig.auth.orgId, id, 1, { type: "badminton.rally", payload: { wonBy: fx!.home_entrant_id } });
    expect((await ledger(id)).standing.map((e) => e.type), "premise: two standing events").toEqual(["core.start", "badminton.rally"]);
    expect(await divisionFormatLocked(rig.auth, rig.divisionId), "scored: locked").toBe(true);
    expect(await refusal(previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]))).toMatchObject(locked);

    // Void the rally only: the Start still stands, so it is still a result.
    const rally = (await ledger(id)).standing.find((e) => e.type === "badminton.rally")!;
    await appendEvent(rig.auth.orgId, id, 2, { type: "core.void", payload: {}, voids: rally.id });
    expect(await divisionFormatLocked(rig.auth, rig.divisionId), "the Start still stands: locked").toBe(true);

    // Void the Start too: nothing stands.
    const start = (await ledger(id)).standing.find((e) => e.type === "core.start")!;
    await appendEvent(rig.auth.orgId, id, 3, { type: "core.void", payload: {}, voids: start.id });
    const after = await ledger(id);
    expect(after.standing, "premise: every event was taken back").toEqual([]);
    expect(after.rows.length, "premise: the ledger keeps all four rows").toBe(4);
    const [row] = await sql<{ status: string; snapshot: boolean }[]>`
      select status, config_snapshot is not null as snapshot from fixtures where id = ${id}`;
    expect(row, "premise: the fold walked the status back; the snapshot stays frozen").toEqual({ status: "scheduled", snapshot: true });
    // The differential: history's played set still holds this board (its evidence is monotonic); the format lock does not.
    expect(await inHistorysPlayedSet(id), "history still holds it").toBe(true);
    expect(await divisionFormatLocked(rig.auth, rig.divisionId), "all voided: open again").toBe(false);
    // The deleteStage refusal points at Format (DELETE_STAGE_NOT_LAST_MESSAGE) - and in this state Format is open: its
    // dry run answers, with a token for the board it would clear.
    expect(s2, "premise: a later stage makes the first undeletable").toBeDefined();
    expect(await refusal(deleteStage(rig.auth, s1!.id))).toMatchObject({ status: 409, message: DELETE_STAGE_NOT_LAST_MESSAGE });
    const open = await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]);
    expect(open.fixtures).toBe((await board(rig.divisionId)).fixtures.length);
    expect(typeof open.token).toBe("string");
    // Re-review r1-m1: the clear deletes the voided entries, and the preview names how many - the ledger's recorded rows
    // that are not voids (the Start and the rally), never the void rows themselves.
    const voidedEntries = after.rows.filter((r) => r.type !== "core.void").length;
    expect(voidedEntries, "premise: a Start and a rally were taken back").toBe(2);
    expect(open.voided_scores).toBe(voidedEntries);

    // Score again: locked again, and the open preview's token is refused with it.
    await appendEvent(rig.auth.orgId, id, 4, { type: "core.start", payload: {} });
    expect(await divisionFormatLocked(rig.auth, rig.divisionId), "scored again: locked").toBe(true);
    expect(await refusal(replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: open.token! }))).toMatchObject(locked);

    // Voided again: the change goes through, and the voided ledger goes with its board.
    const again = (await ledger(id)).standing.find((e) => e.type === "core.start")!;
    await appendEvent(rig.auth.orgId, id, 5, { type: "core.void", payload: {}, voids: again.id });
    expect(await divisionFormatLocked(rig.auth, rig.divisionId)).toBe(false);
    const p = await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]);
    const final = await ledger(id);
    expect(p.voided_scores, "three entries taken back: Start, rally, the second Start").toBe(final.rows.filter((r) => r.type !== "core.void").length);
    expect(p.voided_scores).toBe(3);
    const rows = await replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: p.token! });
    expect(rows.map((r) => r.kind)).toEqual(["knockout"]);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from score_events where fixture_id = ${id}`;
    expect(n, "the voided ledger cascaded with its board").toBe(0);
  });

  it("an extra game's kept history (V605): locked while the draw stands, refused while the extra game is in play, else gone with its board", async () => {
    const rig = await seedDivision({ entrants: 4 });
    const [stage] = await createStages(rig.auth, rig.divisionId, [league(1)]);
    await generateStageFixtures(rig.auth, stage!.id);
    const id = (await board(rig.divisionId)).fixtureIds[0]!;
    const { orgId } = rig.auth;
    // Game 1 is over and kept, and the board waits for game 2: the rows a drawn online knockout game leaves behind (extra-games.ts).
    await sql`
      insert into fixture_external_games (fixture_id, org_id, game_no, game_id, clock_limit_s, clock_increment_s, white_side,
                                          white_lichess_id, black_lichess_id, ended_by, ended_at)
      values (${id}, ${orgId}, 1, ${"gm-" + randomUUID().slice(0, 12)}, 600, 5, 'home', 'w', 'b', 'draw', now())`;
    await sql`
      insert into fixture_external_play (fixture_id, org_id, scheduled_at_basis, status, game_no, ready_by)
      values (${id}, ${orgId}, now(), 'pending', 2, now())`;
    const kept = async () => (await sql`select 1 from fixture_external_games where fixture_id = ${id}`).length;
    const change = () => previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]);

    await appendEvent(orgId, id, 0, { type: "core.start", payload: {} });
    expect(await refusal(change()), "the match is on the ledger").toMatchObject({ status: 409, code: "FORMAT_LOCKED" });
    const start = (await ledger(id)).standing[0]!;
    await appendEvent(orgId, id, 1, { type: "core.void", payload: {}, voids: start.id });

    await sql`update fixture_external_play set status = 'ready', challenge_id = ${"gm-" + randomUUID().slice(0, 12)} where fixture_id = ${id}`;
    expect(await refusal(change()), "game 2 is being played").toMatchObject({ status: 409, code: "ONLINE_GAME_EXISTS" });
    await sql`update fixture_external_play set game_over_at = now() where fixture_id = ${id}`;

    const { token } = await change();
    expect(await kept(), "premise: the kept game stands until the confirm").toBe(1);
    await replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: token! });
    expect(await kept(), "the kept game went with its board").toBe(0);
  });

  it("a stale token over a board that now has nothing to clear is refused STALE (review m2); the other change's stages stand", async () => {
    const rig = await seedDivision({ entrants: 4 });
    const [stage] = await createStages(rig.auth, rig.divisionId, [league(1)]);
    await generateStageFixtures(rig.auth, stage!.id);
    // A opens the confirm for a knockout ...
    const a = await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]);
    // ... while B changes the format to Groups and generates nothing.
    const b = await previewReplaceStages(rig.auth, rig.divisionId, [league(1, "Groups")]);
    await replaceStages(rig.auth, rig.divisionId, [league(1, "Groups")], { clear: b.token! });
    const before = await board(rig.divisionId);
    expect(before.fixtures, "premise: nothing left to clear").toEqual([]);
    const stale = await refusal(replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: a.token! }));
    expect(stale).toMatchObject({ status: 409, code: "FORMAT_CHANGE_STALE" });
    const fresh = stale.extra?.preview as FormatChangePreview;
    expect(fresh).toMatchObject({ fixtures: 0, token: null });
    expect(fresh.stages.map((st) => st.name), "the fresh preview names B's stages").toEqual(["Groups"]);
    expect(await board(rig.divisionId), "B's stages stand").toEqual(before);
    // The positive pair: with no token (the fresh preview's null), the change is a plain replace.
    expect((await replaceStages(rig.auth, rig.divisionId, [knockout(1)])).map((r) => r.kind)).toEqual(["knockout"]);
  });

  // Before Start a withdrawal is a status flip and writes nothing (the "after a withdrawal" sequence above). After Start it
  // writes to the ledger of every board the entrant still had - a walkover, or an expunge's abandon (spec 05 §5, whichever
  // the policy picks). A walkover is a result and locks the format. An expunge of a board nobody played is not (owner decision
  // 2026-12-04, the league/group withdrawal lock fix; `expungedBeforePlaySql`): before any play the league's policy expunges, so
  // the format stays open, and the confirm names no voided score. table-withdrawal-format-locks.test.ts holds every door.
  it("after a withdrawal AFTER Start (review m7b, revised): a league's expunge of boards nobody played leaves the format open; a start then locks it", async () => {
    const rig = await seedDivision({ entrants: 5 });
    const [stage] = await createStages(rig.auth, rig.divisionId, [league(1)]);
    await generateStageFixtures(rig.auth, stage!.id);
    await startDivision(rig.auth, rig.divisionId);
    expect(await divisionFormatLocked(rig.auth, rig.divisionId), "started, nothing played: open").toBe(false);
    const out = await withdrawEntrantCascade(rig.auth, rig.entrantIds[0]!);
    const written = await sql<{ type: string; n: number }[]>`
      select e.type, count(*)::int as n from score_events e join fixtures f on f.id = e.fixture_id
       where f.stage_id = ${stage!.id} and e.type <> 'core.void'
         and not exists (select 1 from score_events v where v.voids_event_id = e.id)
       group by e.type order by e.type`;
    expect(out.policy, "premise: nothing played, so the league expunged").toBe("expunge");
    expect(written.map((w) => w.type), "premise: the expunge recorded standing events").toEqual(["core.abandon"]);
    // differential: true and 409 FORMAT_LOCKED before the fix.
    expect(await divisionFormatLocked(rig.auth, rig.divisionId), "expunged, nothing played: open").toBe(false);
    const p = await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]);
    expect(p.voided_scores, "the expunges are no voided score").toBe(0);
    // A start on a board still in play is play: the format locks as before.
    const [live] = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${stage!.id} and status = 'scheduled' order by id limit 1`;
    await appendEvent(rig.auth.orgId, live!.id, 0, { type: "core.start", payload: {} });
    expect(await divisionFormatLocked(rig.auth, rig.divisionId), "started: locked").toBe(true);
    expect(await refusal(previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)]))).toMatchObject({ status: 409, code: "FORMAT_LOCKED" });
  });
});

/** Backends waiting on a lock `pid` holds. */
async function waitersOn(pid: number): Promise<number[]> {
  const rows = await sql<{ pid: number }[]>`select pid from pg_locks where not granted and ${pid} = any(pg_blocking_pids(pid))`;
  return [...new Set(rows.map((r) => r.pid))];
}

async function until(what: string, done: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe.skipIf(!HAS_DB)("FMT5 — a first score racing the change", () => {
  it("a score event committed while the change waits on that board's append lock is read under it: FORMAT_LOCKED, nothing deleted", async () => {
    const rig = await seedDivision({ entrants: 4 });
    const [stage] = await createStages(rig.auth, rig.divisionId, [league(1)]);
    await generateStageFixtures(rig.auth, stage!.id);
    const before = await board(rig.divisionId);
    const token = (await previewReplaceStages(rig.auth, rig.divisionId, [knockout(1)])).token!;
    const target = before.fixtureIds[0]!;
    let change!: Promise<unknown>;
    let settled = false;
    await sql.begin(async (holder) => {
      // The lock every score append takes (append-event.ts): scoring serialises on the fixture, never the division.
      await holder`select pg_advisory_xact_lock(hashtext(${"fixture:" + target}))`;
      const [held] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
      change = replaceStages(rig.auth, rig.divisionId, [knockout(1)], { clear: token });
      change.then(
        () => (settled = true),
        () => (settled = true),
      );
      await until("the change parks on the board's append lock (or finishes without waiting for it)", async () =>
        settled || (await waitersOn(held!.pid)).length === 1);
      expect(settled, "the change waits for the scorer").toBe(false);
      await holder`
        insert into score_events (fixture_id, org_id, seq, type, payload)
        values (${target}, ${rig.auth.orgId}, 1, 'core.start', '{}'::jsonb)`;
    });
    expect(await refusal(change)).toMatchObject({ status: 409, code: "FORMAT_LOCKED" });
    expect((await board(rig.divisionId)).fixtureIds).toEqual(before.fixtureIds);
  });
});

describe("FMT5 W7a: an americano's presence rows go with its stage (T15 F13b)", () => {
  it.skipIf(!HAS_DB)("a Format change deletes the drawn session's presence rows, and the next Generate writes the new stage's own", async () => {
    const r = await truthRig({ players: 8, rounds: 3, start: false });
    const presence = async (stageId: string) =>
      (await sql<{ person_id: string }[]>`select person_id from americano_presence where stage_id = ${stageId}`).map((x) => x.person_id).sort();
    expect(await presence(r.stageId), "premise: Generate wrote round 1's field").toEqual([...r.persons].sort());
    const body = [{ seq: 1, kind: "americano" as const, name: "Mexicano", config: { mode: "mexicano", courtCount: 2, rounds: 3 }, progression: null }] as unknown as Body;
    const token = (await previewReplaceStages(r.auth, r.divisionId, body)).token!;
    await replaceStages(r.auth, r.divisionId, body, { clear: token });
    expect(await presence(r.stageId), "the old stage's rows are gone").toEqual([]);
    const [next] = await sql<{ id: string }[]>`select id from stages where division_id = ${r.divisionId}`;
    expect(next!.id).not.toBe(r.stageId);
    await generateStageFixtures(r.auth, next!.id);
    expect(await presence(next!.id), "the new stage's first Generate writes its own field").toEqual([...r.persons].sort());
  });
});

describe.skipIf(!HAS_DB)("FMT5 — every table that points at a fixture, a stage or a pool is handled on purpose", () => {
  // The decision per foreign key (the report's FK table). `refused` names the guard that refuses the change while such a
  // row holds a result or a live thing; every other row goes with the clear. A NEW foreign key reds here until it is
  // given a decision.
  const DECLARED: Record<string, { action: "c" | "n"; handling: string }> = {
    // W7a app PR B V580 (an americano's field by round): plan state of its stage, never a result. A Format change deletes the stages, and the
    // rows go with them; the new stage's first Generate writes round 1's field afresh.
    "americano_presence(stage_id)->stages": { action: "c", handling: "cascade with its stage (a Format change deletes the stages; round 1's field is rewritten by the next first Generate)" },
    "capture_records(fixture_id)->fixtures": { action: "c", handling: "cascade (a capture that reached the ledger is evidence: FORMAT_LOCKED)" },
    "device_links(fixture_id)->fixtures": { action: "c", handling: "cascade, the LIVE ones counted (preview.device_links; ruling I1: never refused)" },
    "entrants(swiss_first_round_stage_id)->stages": { action: "n", handling: "set null: the entrant stays" },
    "event_imports(fixture_id)->fixtures": { action: "c", handling: "cascade (an import that appended is evidence: FORMAT_LOCKED)" },
    // W7a V576 (an americano no-show's per-player absent mark): it rides the walkover (`core.forfeit`) that recorded it, which is a result on the
    // ledger - FORMAT_LOCKED while that event stands. A ledger voided whole cascades its fixtures, and the marks go with them.
    "fixture_absences(fixture_id)->fixtures": { action: "c", handling: "cascade; the walkover it rides is a result (FORMAT_LOCKED) unless its ledger was voided whole" },
    "fixture_availability(fixture_id)->fixtures": { action: "c", handling: "cascade" },
    "fixture_calls(fixture_id)->fixtures": { action: "c", handling: "cascade, counted (preview.calls)" },
    // V605 (online knockout extra games): the finished games of a match that went to extra games. Each was scored on the ledger before its copy
    // was made (extra-games.ts), so the ledger speaks for it ("an extra game's kept history", above).
    "fixture_external_games(fixture_id)->fixtures": { action: "c", handling: "cascade; the draw it was kept after is a result (FORMAT_LOCKED) unless its ledger was voided whole, and an extra game in play refuses (ONLINE_GAME_EXISTS)" },
    "fixture_external_play(fixture_id)->fixtures": { action: "c", handling: "refused while a game exists (ONLINE_GAME_EXISTS), else cascade" },
    "fixture_officials(fixture_id)->fixtures": { action: "c", handling: "cascade, counted (preview.officials)" },
    "fixture_play_flags(fixture_id)->fixtures": { action: "c", handling: "cascade" },
    "entrants(knockout_waiting_stage_id)->stages": { action: "n", handling: "set null: the entrant stays and stops waiting on a knockout that is gone" },
    // W5 V535 (rulebook RB5-L10): the root table stage a late automatic arrival waits to join.
    "entrants(table_waiting_stage_id)->stages": { action: "n", handling: "set null: the entrant stays and stops waiting on a table that is gone" },
    "fixture_seat_asks(fixture_id)->fixtures": { action: "c", handling: "cascade" },
    "fixture_seat_line(fixture_id)->fixtures": { action: "c", handling: "cascade" },
    "fixture_stream_codes(fixture_id)->fixtures": { action: "c", handling: "cascade" },
    "fixture_stream_sessions(fixture_id)->fixtures": { action: "n", handling: "refused while active (FORMAT_STREAM_LIVE), else set null" },
    // Seazn replays (V542). Gap G1, routed to Task 31: nothing reads or cleans a fixtureless replay yet.
    "fixture_video_replays(fixture_id)->fixtures": { action: "n", handling: "set null: the replay leaves the public view (it inner-joins fixtures), and its Bunny copy stays stored and billed with no reader until Task 31 cleans fixtureless rows" },
    "fixture_stream_settings(fixture_id)->fixtures": { action: "c", handling: "cascade" },
    "fixture_video_meetings(fixture_id)->fixtures": { action: "c", handling: "cascade (its trigger parks the room for ending)" },
    "fixtures(loser_to_fixture)->fixtures": { action: "n", handling: "set null (every fixture goes)" },
    "fixtures(parent_fixture_id)->fixtures": { action: "c", handling: "cascade (every fixture goes)" },
    "fixtures(pool_id)->pools": { action: "n", handling: "set null (every fixture goes)" },
    "fixtures(stage_id)->stages": { action: "c", handling: "deleted first, counted (preview.fixtures, slots, courts)" },
    "fixtures(winner_to_fixture)->fixtures": { action: "n", handling: "set null (every fixture goes)" },
    // W7b V607 (a ladder's log and its challenges). A played challenge is a result on the ledger - FORMAT_LOCKED while its event stands - so by the
    // time a Format change deletes the stage, what the log still holds is plan state (the starting order, placements, joins, leaves) and voided results.
    "ladder_challenges(fixture_id)->fixtures": { action: "c", handling: "cascade: a challenge goes with its match (a played one is a result: FORMAT_LOCKED, unless its ledger was voided whole)" },
    "ladder_challenges(stage_id)->stages": { action: "c", handling: "cascade with its stage" },
    "ladder_events(fixture_id)->fixtures": { action: "c", handling: "cascade; the result it records is on the ledger (FORMAT_LOCKED) unless that was voided whole" },
    "ladder_events(stage_id)->stages": { action: "c", handling: "cascade with its stage (the order is derived from it; the same ladder saved again starts in the order this one stood in, W7b)" },
    "lineups(fixture_id)->fixtures": { action: "c", handling: "cascade, counted (preview.lineups)" },
    "match_reports(fixture_id)->fixtures": { action: "c", handling: "evidence: FORMAT_LOCKED" },
    "match_states(fixture_id)->fixtures": { action: "c", handling: "an event-less award (seq 0, but the generator's own) is a result: FORMAT_LOCKED; a row folding events cascades - the ledger speaks for it" },
    "official_marks(fixture_id)->fixtures": { action: "c", handling: "evidence: FORMAT_LOCKED" },
    "officials(home_pool_id)->pools": { action: "n", handling: "set null: the official stays" },
    "online_chess_audit(fixture_id)->fixtures": { action: "c", handling: "cascade (a live game refuses first)" },
    "pools(stage_id)->stages": { action: "c", handling: "cascade with its stage" },
    "score_events(fixture_id)->fixtures": { action: "c", handling: "an event no void took back is a result: FORMAT_LOCKED; a ledger voided whole cascades (ruling I2)" },
    // R4 sponsors on stream (V492). The two HISTORY tables keep their rows: a card that aired and a visit that happened are
    // facts about the sponsor, not about the fixture, and they feed the sponsor report and the hub's Overview.
    "sponsor_airings(fixture_id)->fixtures": { action: "n", handling: "set null: the showing stays in the sponsor's report and Overview (its match reads as removed), and its competition_id snapshot (V492, taken at insert) keeps it in a competition-scoped period or link" },
    "sponsor_assignments(fixture_id)->fixtures": { action: "c", handling: "cascade: the card a break of THIS fixture was handed is plan state, and the break never comes; what aired is in sponsor_airings, with the sponsor's name snapshotted" },
    "sponsor_clicks(fixture_id)->fixtures": { action: "n", handling: "set null: the visit stays in the Overview and the report's stream visits, and its competition_id snapshot (V492, taken at insert) keeps it in a competition-scoped period or link" },
    "sponsor_short_codes(fixture_id)->fixtures": { action: "n", handling: "set null: a code already printed on a stream keeps resolving to its sponsor" },
    "stage_lots_draws(stage_id,org_id)->stages": { action: "c", handling: "cascade with its stage" },
    "stage_round_court_tags(stage_id,org_id)->stages": { action: "c", handling: "cascade with its stage" },
    "stage_round_opens(stage_id,org_id)->stages": { action: "c", handling: "cascade with its stage" },
    "stage_seed_proposals(stage_id)->stages": { action: "c", handling: "cascade with its stage" },
    "standings_snapshots(stage_id)->stages": { action: "c", handling: "cascade with its stage (derived)" },
    "suspensions(fixture_id)->fixtures": { action: "n", handling: "evidence: FORMAT_LOCKED (else set null)" },
    "youtube_broadcasts(fixture_id)->fixtures": { action: "c", handling: "cascade (one being streamed has an active session: FORMAT_STREAM_LIVE; one still open in its post-Stop grace window goes with its board - review m4, deleteStage's existing gap)" },
  };

  it("the catalog's foreign keys are exactly the declared ones, each with its declared delete action", async () => {
    const rows = await sql<{ fk: string; action: string }[]>`
      select regexp_replace(c.conrelid::regclass::text, '^.*\\.', '') || '(' ||
             (select string_agg(a.attname, ',' order by k.ord)
                from unnest(c.conkey) with ordinality k(attnum, ord)
                join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) || ')->' ||
             regexp_replace(c.confrelid::regclass::text, '^.*\\.', '') as fk,
             c.confdeltype as action
        from pg_constraint c
       where c.contype = 'f' and c.confrelid in ('fixtures'::regclass, 'stages'::regclass, 'pools'::regclass)
       order by 1`;
    expect(rows.length, "anti-vacuity: foreign keys checked").toBeGreaterThan(0);
    expect(Object.fromEntries(rows.map((r) => [r.fk, r.action]))).toEqual(
      Object.fromEntries(Object.entries(DECLARED).map(([k, v]) => [k, v.action])),
    );
  });
});
