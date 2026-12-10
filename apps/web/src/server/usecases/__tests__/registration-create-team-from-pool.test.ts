// An organiser forming a NEW team out of pooled solo sign-ups. Before this a
// division with no registered team was a dead end: `assignSoloSignUp` needs a
// team to assign onto, and nothing could make one.
//
// Football on purpose: a team sport with a real roster (the cap is read off the
// engine's own declaration, never typed here). Single sport because the rules
// under test are the registration ones, which read nothing sport-specific but
// that cap.
//
// Real Postgres required; skipped without DATABASE_URL. Fixtures follow
// registration-assign.test.ts's direct-SQL pattern.
import { describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { football } from "@seazn/engine/sports/football";

const authState = vi.hoisted(() => ({ userId: "" }));
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    requireUser: async () => ({ id: authState.userId }),
    getCurrentUser: async () => ({ id: authState.userId }),
    getActiveOrgId: async () => null,
  };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));

import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { getDictionary, t } from "@/lib/i18n";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import {
  putRegistrationSettings,
  resendRegistrationConfirmation,
  sweepRegistrations,
  withdrawRegistrationOrganiser,
} from "../registrations";
import {
  assignSoloSignUp,
  createTeamFromPool,
  listAssignTargets,
  listPoolCandidates,
  unassignSoloSignUp,
} from "../registration-assign";
import { GET as poolCandidatesRoute } from "@/app/api/v1/divisions/[id]/registrations/pool-candidates/route";
import { POST as createTeamRoute } from "@/app/api/v1/divisions/[id]/registrations/create-team/route";
import { makeUser, seedFootballCatalog, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

const lineup = (football.positions as unknown as { lineup: { size: number; benchMax: number } }).lineup;
const ROSTER_CAP = lineup.size + lineup.benchMax;

function farFutureDate(daysFromNow = 60): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysFromNow);
  return d.toISOString().slice(0, 10);
}

async function seedTeamDivision(
  auth: AuthCtx,
  opts: { category?: "open" | "mixed"; capacity?: number | null } = {},
): Promise<{ divisionId: string; competitionId: string }> {
  await seedFootballCatalog();
  const comp = await createCompetition(auth, {
    name: "Pool Team Cup " + randomUUID().slice(0, 6),
    visibility: "public",
    branding: {},
    starts_on: farFutureDate(),
    ends_on: farFutureDate(65),
  });
  const div = await createDivision(auth, comp.id, {
    name: "Open " + randomUUID().slice(0, 6),
    sport_key: "football",
    variant_key: "default",
    category: opts.category ?? "open",
    config: {},
  });
  await putRegistrationSettings(auth, div.id, {
    enabled: true,
    entrant_kind: "team",
    fee_cents: 0,
    form_fields: [],
    opens_at: null,
    closes_at: null,
    capacity: opts.capacity ?? null,
    refund_lock_at: null,
    allow_free_agents: true,
  });
  return { divisionId: div.id, competitionId: comp.id };
}

type SeedStatus = "pending" | "paid" | "confirmed" | "waitlisted" | "withdrawn" | "rejected" | "expired";

async function seedEntry(
  divisionId: string,
  opts: {
    name: string;
    freeAgent?: boolean;
    status?: SeedStatus;
    gender?: "m" | "f" | null;
    locale?: "en" | "fr";
    playerEmail?: string | null;
  },
): Promise<{ id: string; email: string }> {
  const [{ competition_id: competitionId }] = await sql<{ competition_id: string }[]>`
    select competition_id from divisions where id = ${divisionId}`;
  const email = `solo-${randomUUID().slice(0, 8)}@test.local`;
  const [group] = await sql<{ id: string }[]>`
    insert into registration_groups (competition_id, contact_name, contact_email, access_token_hash, currency, locale)
    values (${competitionId}, ${opts.name}, ${email}, ${`tok-${randomUUID()}`}, 'gbp', ${opts.locale ?? null})
    returning id`;
  const [reg] = await sql<{ id: string }[]>`
    insert into registrations (group_id, division_id, display_name, free_agent, status)
    values (${group.id}, ${divisionId}, ${opts.name}, ${opts.freeAgent ?? true}, ${opts.status ?? "confirmed"})
    returning id`;
  await sql`
    insert into registration_players (registration_id, full_name, email, gender, source, consent_status, consent_at)
    values (${reg.id}, ${opts.name}, ${opts.playerEmail ?? null}, ${opts.gender ?? null}, 'captain_entered', 'granted', now())`;
  return { id: reg.id, email };
}

async function seedSolos(divisionId: string, count: number, gender: "m" | "f" | null = null): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 1; i <= count; i++) {
    ids.push((await seedEntry(divisionId, { name: `Solo ${gender ?? ""}${i}`, gender })).id);
  }
  return ids;
}

const poolIds = async (auth: AuthCtx, divisionId: string) =>
  (await listPoolCandidates(auth, divisionId)).candidates.map((c) => c.registration_id);

/** Team entries (never solos) in the division: what a create must add exactly one of, and a refusal none. */
async function teamCount(divisionId: string): Promise<number> {
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from registrations where division_id = ${divisionId} and free_agent = false`;
  return n;
}

async function statusOf(registrationId: string): Promise<string> {
  const [row] = await sql<{ status: string }[]>`select status from registrations where id = ${registrationId}`;
  return row!.status;
}

async function waitUntilBlockedBy(pid: number): Promise<void> {
  for (let i = 0; i < 400; i++) {
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`;
    if (n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("createTeamFromPool never blocked on the locked player row");
}

describe.skipIf(!HAS_DB)("createTeamFromPool: a division with no registered team", () => {
  it("forms two confirmed teams out of the pool, seats their players and mails each one", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const solos = await seedSolos(divisionId, 10);

    // The dead end this closes: nothing to assign onto.
    expect((await listAssignTargets(auth, solos[0]!)).targets).toEqual([]);
    expect(await poolIds(auth, divisionId)).toHaveLength(10);

    const teamA = await createTeamFromPool(auth, divisionId, {
      display_name: "  Pool Sharks  ",
      registration_ids: solos.slice(0, 5),
    });
    expect(teamA).toMatchObject({ display_name: "Pool Sharks", assigned_count: 5, roster_count: 5, roster_cap: ROSTER_CAP });
    expect(teamA.player_ids).toHaveLength(5);
    expect(await statusOf(teamA.registration_id)).toBe("confirmed");
    expect(await poolIds(auth, divisionId)).toEqual(solos.slice(5));

    const members = await sql<{ full_name: string }[]>`
      select p.full_name from entrant_members em
      join persons p on p.id = em.person_id
      where em.entrant_id = ${teamA.entrant_id}
      order by p.full_name`;
    expect(members.map((m) => m.full_name)).toEqual(["Solo 1", "Solo 2", "Solo 3", "Solo 4", "Solo 5"]);

    const teamB = await createTeamFromPool(auth, divisionId, {
      display_name: "Pool Tigers",
      registration_ids: solos.slice(5, 9),
    });
    expect(teamB.assigned_count).toBe(4);

    const queued = await sql<{ ref_id: string }[]>`
      select ref_id from email_outbox where kind = 'solo_signup_assigned' and ref_id in ${sql(solos)}`;
    expect(queued.map((q) => q.ref_id).sort()).toEqual(solos.slice(0, 9).sort());
  });

  it("offers the new team as an assign target, and the next solo can be put on it", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const [first, late] = await seedSolos(divisionId, 2);

    const team = await createTeamFromPool(auth, divisionId, { display_name: "Latecomers", registration_ids: [first!] });

    const { targets } = await listAssignTargets(auth, late!);
    expect(targets.map((x) => [x.registration_id, x.display_name, x.roster_count])).toEqual([
      [team.registration_id, "Latecomers", 1],
    ]);
    await assignSoloSignUp(auth, { registration_id: late!, target_registration_id: team.registration_id });
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from entrant_members where entrant_id = ${team.entrant_id}`;
    expect(n).toBe(2);
  });

  it("records no privacy consent for a cart nobody submitted", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const [solo] = await seedSolos(divisionId, 1);
    const team = await createTeamFromPool(auth, divisionId, { display_name: "No Consent Row", registration_ids: [solo!] });

    const [group] = await sql<{ privacy_consent_at: Date | null; privacy_consent_version: string | null; contact_email: string }[]>`
      select g.privacy_consent_at, g.privacy_consent_version, g.contact_email
      from registrations r join registration_groups g on g.id = r.group_id
      where r.id = ${team.registration_id}`;
    expect(group).toEqual({ privacy_consent_at: null, privacy_consent_version: null, contact_email: "" });
  });

  it("mails each placed player in their own language", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const french = await seedEntry(divisionId, { name: "Amélie", locale: "fr" });
    const english = await seedEntry(divisionId, { name: "Edith", locale: "en" });

    await createTeamFromPool(auth, divisionId, { display_name: "Bilingual", registration_ids: [french.id, english.id] });

    const rows = await sql<{ ref_id: string; recipient: string; subject: string }[]>`
      select ref_id, recipient, subject from email_outbox
      where kind = 'solo_signup_assigned' and ref_id in ${sql([french.id, english.id])}`;
    const expected = async (locale: "en" | "fr") =>
      t(await getDictionary(locale, "emails"), "soloSignUpAssigned.subject", { teamName: "Bilingual" });
    expect(await expected("fr")).not.toBe(await expected("en"));
    expect(new Map(rows.map((r) => [r.ref_id, [r.recipient, r.subject]]))).toEqual(
      new Map([
        [french.id, [french.email, await expected("fr")]],
        [english.id, [english.email, await expected("en")]],
      ]),
    );
  });

  it("has no inbox of its own: resend is refused, and withdrawing it queues no mail to an empty address", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const [solo] = await seedSolos(divisionId, 1);
    const team = await createTeamFromPool(auth, divisionId, { display_name: "Short Lived", registration_ids: [solo!] });
    // The control: a team somebody registered, withdrawn the same way, IS told.
    const registered = await seedEntry(divisionId, { name: "Registered Team", freeAgent: false });

    await expect(resendRegistrationConfirmation(auth, team.registration_id, "https://test.local")).rejects.toMatchObject({
      status: 422,
    });

    const errors = vi.spyOn(log, "error");
    await withdrawRegistrationOrganiser(auth, team.registration_id);
    // Skipped, not attempted: an attempt dies on the outbox's non-empty recipient check and is logged as an error every time.
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    await withdrawRegistrationOrganiser(auth, registered.id);
    const mails = await sql<{ ref_id: string; recipient: string }[]>`
      select ref_id, recipient from email_outbox where org_id = ${auth.orgId} and kind = 'registration_withdrawn'`;
    expect(mails).toEqual([{ ref_id: registered.id, recipient: registered.email }]);
  });

  it("returns players to the pool on unassign and when the new team is withdrawn", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const solos = await seedSolos(divisionId, 3);
    const team = await createTeamFromPool(auth, divisionId, { display_name: "Round Trip", registration_ids: solos });
    expect(await poolIds(auth, divisionId)).toEqual([]);

    await unassignSoloSignUp(auth, { registration_id: solos[0]! });
    expect(await poolIds(auth, divisionId)).toEqual([solos[0]!]);

    await withdrawRegistrationOrganiser(auth, team.registration_id);
    expect(await poolIds(auth, divisionId)).toEqual(solos);
    // And they can be grouped again.
    await expect(
      createTeamFromPool(auth, divisionId, { display_name: "Second Life", registration_ids: solos }),
    ).resolves.toMatchObject({ assigned_count: 3 });
  });

  it("survives the pool deadline: the sweep withdraws the unplaced solo and leaves the placed ones", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const [placedA, placedB, unplaced] = await seedSolos(divisionId, 3);
    const team = await createTeamFromPool(auth, divisionId, {
      display_name: "Made In Time",
      registration_ids: [placedA!, placedB!],
    });
    await sql`update registration_settings set place_by_at = now() - interval '1 hour' where division_id = ${divisionId}`;

    await sweepRegistrations("https://test.local");

    expect(await statusOf(unplaced!)).toBe("withdrawn");
    expect(await statusOf(placedA!)).toBe("confirmed");
    expect(await statusOf(placedB!)).toBe("confirmed");
    expect(await statusOf(team.registration_id)).toBe("confirmed");
  });
});

describe.skipIf(!HAS_DB)("createTeamFromPool: refusals", () => {
  it("refuses anyone who is not a placeable solo of this division, and writes nothing", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const other = await seedTeamDivision(auth);
    const good = await seedEntry(divisionId, { name: "Good" });
    const bad = async (name: string, o: Partial<Parameters<typeof seedEntry>[1]>) =>
      (await seedEntry(divisionId, { name, ...o })).id;

    const { auth: stranger } = await seedOrg();
    const foreign = await seedTeamDivision(stranger);

    const cases: { name: string; id: string; error: RegExp }[] = [
      { name: "unpaid", id: await bad("Una", { status: "pending" }), error: /Una is pending/ },
      { name: "waitlisted", id: await bad("Walt", { status: "waitlisted" }), error: /promote it/ },
      { name: "withdrawn", id: await bad("Wes", { status: "withdrawn" }), error: /Wes is withdrawn/ },
      { name: "rejected", id: await bad("Rae", { status: "rejected" }), error: /Rae is rejected/ },
      { name: "expired", id: await bad("Eli", { status: "expired" }), error: /Eli is expired/ },
      { name: "a team entry", id: await bad("Real Team", { freeAgent: false }), error: /Only solo sign-ups/ },
      { name: "another division", id: (await seedEntry(other.divisionId, { name: "Elsewhere" })).id, error: /same division/ },
      { name: "another club", id: (await seedEntry(foreign.divisionId, { name: "Foreign" })).id, error: /no longer exist/ },
      { name: "no such entry", id: randomUUID(), error: /no longer exist/ },
    ];
    const teamsBefore = await teamCount(divisionId);

    let checked = 0;
    for (const c of cases) {
      await expect(
        createTeamFromPool(auth, divisionId, { display_name: "Nope", registration_ids: [good.id, c.id] }),
        c.name,
      ).rejects.toThrow(c.error);
      checked++;
    }
    expect(checked).toBe(9);
    expect(await teamCount(divisionId)).toBe(teamsBefore);
    expect(await poolIds(auth, divisionId)).toEqual([good.id]);
    const mails = await sql`select 1 from email_outbox where kind = 'solo_signup_assigned' and ref_id = ${good.id}`;
    expect(mails).toHaveLength(0);
  });

  it("refuses an empty selection and a blank name", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const [solo] = await seedSolos(divisionId, 1);
    await expect(createTeamFromPool(auth, divisionId, { display_name: "Empty", registration_ids: [] })).rejects.toMatchObject({
      status: 422,
    });
    await expect(createTeamFromPool(auth, divisionId, { display_name: "   ", registration_ids: [solo!] })).rejects.toMatchObject({
      status: 422,
    });
    expect(await teamCount(divisionId)).toBe(0);
  });

  it("holds the roster cap and the mixed rule that assign holds", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth, { category: "mixed" });
    const men = await seedSolos(divisionId, ROSTER_CAP, "m");
    const [woman] = await seedSolos(divisionId, 1, "f");

    await expect(
      createTeamFromPool(auth, divisionId, { display_name: "Too Big", registration_ids: [...men, woman!] }),
    ).rejects.toThrow(`up to ${ROSTER_CAP} players`);
    // Full, and all one gender.
    await expect(
      createTeamFromPool(auth, divisionId, { display_name: "All Men", registration_ids: men }),
    ).rejects.toThrow(/mixed/);
    expect(await teamCount(divisionId)).toBe(0);
    // Full, with one of each.
    await expect(
      createTeamFromPool(auth, divisionId, { display_name: "Mixed XI", registration_ids: [...men.slice(1), woman!] }),
    ).resolves.toMatchObject({ roster_count: ROSTER_CAP });
    // One short of full and single-gendered is a team still filling.
    await expect(
      createTeamFromPool(auth, divisionId, { display_name: "Still Filling", registration_ids: [men[0]!] }),
    ).resolves.toMatchObject({ roster_count: 1 });
  });

  // The billing freeze (freeze-guard-sites.test.ts is the ledger): a competition over `competitions.max_active` gets no new team.
  it("402s a frozen competition and writes nothing; the same call passes once it thaws", async () => {
    const { auth } = await seedOrg();
    const { divisionId, competitionId } = await seedTeamDivision(auth);
    const solos = await seedSolos(divisionId, 2);
    const input = { display_name: "Frozen Out", registration_ids: solos };
    const carts = async () =>
      (await sql<{ n: number }[]>`select count(*)::int as n from registration_groups where competition_id = ${competitionId}`)[0]!.n;
    const cartsBefore = await carts();
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, int_value)
      values (${auth.orgId}, 'competitions.max_active', 0)`;
    await invalidateOrgEntitlements(auth.orgId);

    await expect(createTeamFromPool(auth, divisionId, input)).rejects.toMatchObject({
      status: 402,
      featureKey: "competitions.max_active",
    });
    expect(await teamCount(divisionId)).toBe(0);
    expect(await carts()).toBe(cartsBefore);
    expect(await poolIds(auth, divisionId)).toEqual(solos);
    const mails = await sql`select 1 from email_outbox where kind = 'solo_signup_assigned' and ref_id in ${sql(solos)}`;
    expect(mails).toHaveLength(0);

    await sql`delete from org_entitlement_overrides where org_id = ${auth.orgId} and feature_key = 'competitions.max_active'`;
    await invalidateOrgEntitlements(auth.orgId);
    await expect(createTeamFromPool(auth, divisionId, input)).resolves.toMatchObject({ assigned_count: 2 });
  });

  it("asks before taking the division over its capacity, then creates", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth, { capacity: 1 });
    const [a, b] = await seedSolos(divisionId, 2);
    await createTeamFromPool(auth, divisionId, { display_name: "First", registration_ids: [a!] });

    await expect(
      createTeamFromPool(auth, divisionId, { display_name: "Second", registration_ids: [b!] }),
    ).rejects.toMatchObject({ status: 409, code: "PROMOTE_OVER_CAPACITY" });
    expect(await poolIds(auth, divisionId)).toEqual([b!]);

    await expect(
      createTeamFromPool(auth, divisionId, { display_name: "Second", registration_ids: [b!], confirm_over_capacity: true }),
    ).resolves.toMatchObject({ assigned_count: 1 });
  });
});

describe.skipIf(!HAS_DB)("createTeamFromPool: one player, one team", () => {
  it("refuses a repeat submit with 409 and makes no second team", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const solos = await seedSolos(divisionId, 2);
    const input = { display_name: "Once Only", registration_ids: solos };
    await createTeamFromPool(auth, divisionId, input);

    // The message names the team they are on: the unique index would also answer 409, but could not say which.
    await expect(createTeamFromPool(auth, divisionId, input)).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/Solo [12] is already on Once Only/),
    });
    expect(await teamCount(divisionId)).toBe(1);
  });

  it("lets exactly one of two simultaneous creates win", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const solos = await seedSolos(divisionId, 3);

    const results = await Promise.allSettled(
      ["Racer A", "Racer B"].map((display_name) =>
        createTeamFromPool(auth, divisionId, { display_name, registration_ids: solos }),
      ),
    );

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ status: 409 });
    expect(await teamCount(divisionId)).toBe(1);
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from registration_players where assigned_from_registration_id in ${sql(solos)}`;
    expect(n).toBe(3);
  });

  it("seats a solo once when an assign and a create race for them", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const [founder, contested] = await seedSolos(divisionId, 2);
    const existing = await createTeamFromPool(auth, divisionId, { display_name: "Existing", registration_ids: [founder!] });

    const results = await Promise.allSettled([
      assignSoloSignUp(auth, { registration_id: contested!, target_registration_id: existing.registration_id }),
      createTeamFromPool(auth, divisionId, { display_name: "Rival", registration_ids: [contested!] }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ status: 409 });
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from registration_players where assigned_from_registration_id = ${contested!}`;
    expect(n).toBe(1);
  });

  it("locks the players before the division, so a door already holding a player cannot deadlock it", async () => {
    // The house order (online-entrant-cap.ts): registration row, then the `division:` lock, then registration_settings.
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const [solo] = await seedSolos(divisionId, 1);
    let create!: Promise<unknown>;

    await sql.begin(async (tx) => {
      await tx`select 1 from registrations where id = ${solo!} for update`;
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      create = createTeamFromPool(auth, divisionId, { display_name: "Lockers", registration_ids: [solo!] });
      create.catch(() => {});
      await waitUntilBlockedBy(pid);
      // Waiting for the player, it must hold neither of the two locks that come after one.
      await tx`select 1 from registration_settings where division_id = ${divisionId} for update nowait`;
      const [{ free }] = await tx<{ free: boolean }[]>`
        select pg_try_advisory_xact_lock(hashtext(${"division:" + divisionId})) as free`;
      expect(free).toBe(true);
    });

    await expect(create).resolves.toMatchObject({ display_name: "Lockers" });
  });
});

describe.skipIf(!HAS_DB)("pool-candidates and create-team routes", () => {
  const get = (divisionId: string) =>
    poolCandidatesRoute(new Request(`http://localhost/api/v1/divisions/${divisionId}/registrations/pool-candidates`), {
      params: Promise.resolve({ id: divisionId }),
    });
  const post = (divisionId: string, body: unknown) =>
    createTeamRoute(
      new Request(`http://localhost/api/v1/divisions/${divisionId}/registrations/create-team`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: divisionId }) },
    );

  it("refuses a viewer and another club's owner on both, and serves this club's owner", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const [solo] = await seedSolos(divisionId, 1);
    const body = { display_name: "Route United", registration_ids: [solo!] };

    const viewer = await makeUser("viewer");
    await sql`insert into org_members (org_id, user_id, role) values (${auth.orgId}, ${viewer.id}, 'viewer')`;
    const { auth: stranger } = await seedOrg();

    // 403 for a member without write rights, 401 for a non-member (requireOrgAuth).
    let refused = 0;
    for (const [userId, status] of [
      [viewer.id, 403],
      [stranger.userId!, 401],
    ] as const) {
      authState.userId = userId;
      expect((await get(divisionId)).status).toBe(status);
      expect((await post(divisionId, body)).status).toBe(status);
      refused += 2;
    }
    expect(refused).toBe(4);
    expect(await teamCount(divisionId)).toBe(0);

    authState.userId = auth.userId!;
    const listed = await get(divisionId);
    expect(listed.status).toBe(200);
    expect((await listed.json()).data.candidates.map((c: { registration_id: string }) => c.registration_id)).toEqual([solo]);
    const made = await post(divisionId, body);
    expect(made.status).toBe(200);
    expect((await made.json()).data).toMatchObject({ display_name: "Route United", assigned_count: 1 });
  });

  it("does not let another club's usecase call reach the division", async () => {
    const { auth } = await seedOrg();
    const { divisionId } = await seedTeamDivision(auth);
    const [solo] = await seedSolos(divisionId, 1);
    const { auth: stranger } = await seedOrg();

    await expect(listPoolCandidates(stranger, divisionId)).rejects.toMatchObject({ status: 404 });
    await expect(
      createTeamFromPool(stranger, divisionId, { display_name: "Heist", registration_ids: [solo!] }),
    ).rejects.toMatchObject({ status: 404 });
    expect(await teamCount(divisionId)).toBe(0);
  });
});
