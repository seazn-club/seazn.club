// P2 #230: a team's squad places come from the DIVISION's own lineup, not the sport's 11-a-side catalog. A five-a-side football
// division showed "0/23" (eleven starters + twelve on the bench) and let a team fill 23 places, because the cap read the sports
// row's static catalog (`sports.position_catalog`) and never the division's config. It now reads the engine's catalog for the
// division's config (`resolvePositions`, the lineup editor's own resolution), so the cap the registrants list shows, the one the
// assign picker marks full by and the one placing a solo sign-up is refused at are the same, right number.
//
// EXPECTED VALUES come from the engine's declarations (the 5-a-side preset's `teamSize` and the football catalog's bench), never
// from the reader under test. 17 is not 23, so the old reading cannot pass.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { football } from "@seazn/engine/sports/football";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { listRegistrations, putRegistrationSettings } from "../registrations";
import { assignSoloSignUp, listAssignTargets } from "../registration-assign";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

const FIVE_A_SIDE = (football.variants as Record<string, { teamSize?: number }>)["5-a-side"]!;
const BENCH = (football.positions as unknown as { lineup: { benchMax: number } }).lineup.benchMax;
const ELEVEN_A_SIDE_CAP = (football.positions as unknown as { lineup: { size: number } }).lineup.size + BENCH;

async function fiveASideTeamDivision(auth: AuthCtx): Promise<string> {
  const competition = await createCompetition(auth, {
    name: "Five Cup " + randomUUID().slice(0, 6),
    visibility: "public",
    branding: {},
    starts_on: "2031-06-01",
    ends_on: "2031-06-02",
  });
  const division = await createDivision(auth, competition.id, { name: "Fives", sport_key: "football", variant_key: "5-a-side", config: {} });
  await putRegistrationSettings(auth, division.id, {
    enabled: true,
    entrant_kind: "team",
    fee_cents: 0,
    form_fields: [],
    opens_at: null,
    closes_at: null,
    capacity: null,
    refund_lock_at: null,
    allow_free_agents: true,
  });
  return division.id;
}

/** A registration and its roster rows, as a submit writes them (registration-assign.test.ts's direct-SQL fixture). */
async function seedEntry(divisionId: string, displayName: string, players: number, freeAgent = false): Promise<string> {
  const [{ competition_id }] = await sql<{ competition_id: string }[]>`select competition_id from divisions where id = ${divisionId}`;
  const [group] = await sql<{ id: string }[]>`
    insert into registration_groups (competition_id, contact_name, contact_email, access_token_hash, currency)
    values (${competition_id}, 'Contact', ${`c-${randomUUID().slice(0, 8)}@test.local`}, ${`tok-${randomUUID()}`}, 'gbp')
    returning id`;
  const [reg] = await sql<{ id: string }[]>`
    insert into registrations (group_id, division_id, display_name, free_agent, status)
    values (${group.id}, ${divisionId}, ${displayName}, ${freeAgent}, 'confirmed') returning id`;
  for (let i = 0; i < players; i++) {
    await sql`
      insert into registration_players (registration_id, full_name, source, consent_status, consent_at)
      values (${reg.id}, ${`${displayName} ${i + 1}`}, 'captain_entered', 'granted', now())`;
  }
  return reg.id;
}

describe.skipIf(!HAS_DB)("a five-a-side division's squad places are its own (P2 #230)", () => {
  it("the list, the assign picker and the placement all read 5 + the bench, not eleven-a-side's", async () => {
    expect(FIVE_A_SIDE.teamSize, "premise: the engine declares a five-a-side preset").toBe(5);
    const cap = FIVE_A_SIDE.teamSize! + BENCH;
    expect(cap, "premise: the right cap differs from the eleven-a-side one").not.toBe(ELEVEN_A_SIDE_CAP);

    const { auth } = await seedOrg();
    const divisionId = await fiveASideTeamDivision(auth);
    const team = await seedEntry(divisionId, "Team A", cap - 1);
    const first = await seedEntry(divisionId, "Solo One", 1, true);
    const second = await seedEntry(divisionId, "Solo Two", 1, true);

    // The registrants list (the "0 of N squad places" cell reads this).
    const listed = (await listRegistrations(auth, divisionId, null)).find((r) => r.id === team)!;
    expect(listed.roster_cap).toBe(cap);

    // The assign picker: one place left, so not full yet.
    const before = (await listAssignTargets(auth, first)).targets.find((t) => t.registration_id === team)!;
    expect([before.roster_cap, before.is_full]).toEqual([cap, false]);

    // The placement fills the last place; the next one is refused as full.
    await assignSoloSignUp(auth, { registration_id: first, target_registration_id: team });
    const after = (await listAssignTargets(auth, second)).targets.find((t) => t.registration_id === team)!;
    expect([after.roster_count, after.is_full]).toEqual([cap, true]);
    await expect(assignSoloSignUp(auth, { registration_id: second, target_registration_id: team })).rejects.toThrow(/full/i);
  });
});
