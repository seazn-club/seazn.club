// The four lifecycle events (user_signed_up, organization_created, onboarding_completed, quick_match_scored), each driven
// through its REAL producer on real Postgres. The only stand-ins are the PostHog SDK (so `captureServer` and its quick
// match allowlist run for real, and the assertions read what PostHog would receive) and the request's cookie jar.
//
// Real Postgres required; skipped without DATABASE_URL.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  // posthog-server reads its key at module load, so it is set before the imports below.
  vi.stubEnv("POSTHOG_KEY", "phc_test");
  return { capture: vi.fn(), jar: new Map<string, string>() };
});
vi.mock("posthog-node", () => ({
  PostHog: class {
    capture = h.capture;
    flush = async () => {};
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (h.jar.has(name) ? { name, value: h.jar.get(name)! } : undefined),
    set: (name: string, value: string) => void h.jar.set(name, value),
    delete: (name: string) => void h.jar.delete(name),
  }),
}));
vi.stubEnv("DEVICE_LINK_KEK", randomBytes(32).toString("hex")); // every quick match create seals a home token

import { sql } from "@/lib/db";
import { markOnboardingDone } from "@/lib/activation";
import { createOrgForUser, createSession, ensureActiveOrg } from "@/lib/auth";
import { consumeFunnelDraft, createFromDraft, createFunnelDraft } from "@/lib/funnel";
import { POST as createOrgRoute } from "@/app/api/orgs/route";
import { QUICK_MATCH_SYSTEM_ORG_ID, QUICK_MATCH_SYSTEM_USER_ID } from "@/lib/quick-match-constants";
import { makeUser } from "@/server/usecases/__tests__/_seed";
import { playWin } from "@/server/usecases/__tests__/_quick-match-results";
import { createQuickMatch } from "@/server/usecases/quick-match-create";
import { hardDeleteQuickMatchCompetition } from "@/server/usecases/quick-match-delete";
import { listQuickMatchSports } from "@/server/usecases/quick-match-sports";
import { hashVisitorKey, mintVisitorKey } from "@/server/usecases/quick-match-tokens";

const HAS_DB = !!process.env.DATABASE_URL;
const competitions: string[] = [];

type Sent = { event: string; distinctId: string; groups?: Record<string, string>; properties?: Record<string, unknown> };
/** What PostHog received under `event`, typed here so a rename in analytics-events.ts reds these cases. */
const sent = (event: string): Sent[] => h.capture.mock.calls.map((c) => c[0] as Sent).filter((a) => a.event === event);

beforeEach(() => {
  h.capture.mockClear();
  h.jar.clear();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  for (const id of competitions.splice(0)) await hardDeleteQuickMatchCompetition(id);
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("user_signed_up: once per account, at its first real sign-in", () => {
  it("fires at the first sign-in the user makes, not at a staff impersonation before it", async () => {
    const user = await makeUser("signed-up");
    const staff = await makeUser("signed-up-staff");
    await createSession(user.id, { impersonatedBy: staff.id });
    expect(sent("user_signed_up")).toEqual([]);

    await createSession(user.id);
    expect(sent("user_signed_up")).toEqual([{ event: "user_signed_up", distinctId: user.id }]);
    const [row] = await sql<{ signed_up_at: Date | null }[]>`select signed_up_at from users where id = ${user.id}`;
    expect(row!.signed_up_at).toBeInstanceOf(Date);
  });

  it("a second sign-in sends no second user_signed_up", async () => {
    const user = await makeUser("signed-up-twice");
    await createSession(user.id);
    await createSession(user.id);
    expect(sent("user_signed_up")).toHaveLength(1);
  });
});

describe.skipIf(!HAS_DB)("organization_created", () => {
  it("says manual from POST /api/orgs and auto when provisioned or claimed, with no name; not under impersonation", async () => {
    const staff = await makeUser("org-created-staff");
    const target = await makeUser("org-created-target");
    await createSession(target.id, { impersonatedBy: staff.id });
    await createOrgForUser(target.id, `Impersonated ${randomUUID().slice(0, 8)}`, { source: "manual" });
    expect(sent("organization_created")).toEqual([]);

    /** One person's event: their new org's group, and how it came to be. */
    const expected = async (userId: string, source: "auto" | "manual") => {
      const [org] = await sql<{ id: string }[]>`select id from organizations where created_by = ${userId}`;
      return { event: "organization_created", distinctId: userId, groups: { organization: org!.id }, properties: { source } };
    };

    // They name it themselves, on the real route.
    const named = await makeUser("org-named");
    h.jar.clear();
    await createSession(named.id);
    const res = await createOrgRoute(
      new Request("http://localhost/api/orgs", {
        method: "POST",
        body: JSON.stringify({ name: `Riverside ${randomUUID().slice(0, 8)}` }),
      }),
    );
    expect(res.status).toBeLessThan(300);

    // Provisioned at sign-in.
    const provisioned = await makeUser("org-provisioned");
    h.jar.clear();
    await ensureActiveOrg(provisioned.id);

    // Claimed from the public funnel, named from its template.
    const claimant = await makeUser("org-claimed");
    const payload = { name: `Claimed ${randomUUID().slice(0, 8)}`, sport: "Badminton", entrants: 4 };
    const { token } = await createFunnelDraft(claimant.email, payload, sql, null);
    h.jar.clear();
    await createFromDraft(claimant.id, (await consumeFunnelDraft(token))!);

    expect(sent("organization_created")).toEqual([
      await expected(named.id, "manual"),
      await expected(provisioned.id, "auto"),
      await expected(claimant.id, "auto"),
    ]);
  });
});

describe.skipIf(!HAS_DB)("onboarding_completed", () => {
  it("fires when the wizard is first marked done, and not on a later call; not under impersonation", async () => {
    const staff = await makeUser("onboarded-staff");
    const target = await makeUser("onboarded-target");
    await createSession(target.id, { impersonatedBy: staff.id });
    await markOnboardingDone(target.id);
    expect(sent("onboarding_completed")).toEqual([]);
    h.jar.clear();

    const user = await makeUser("onboarded");
    await markOnboardingDone(user.id);
    await markOnboardingDone(user.id); // every later dashboard render calls it again
    expect(sent("onboarding_completed")).toEqual([{ event: "onboarding_completed", distinctId: user.id }]);
  });
});

// Chess (sport key `boardgame`), so the winner is the test's to choose (a resignation decides it). The capture sits after the append and reads
// only the sport key, so one sport covers it.
describe.skipIf(!HAS_DB)("quick_match_scored", () => {
  it("is what a decided quick match sends, in place of the result_entered its system org drops", async () => {
    const chess = (await listQuickMatchSports()).find((s) => s.sport_key === "boardgame");
    if (!chess) throw new Error("premise: chess is offered for quick matches (run `npm run sync:sports`)");
    const match = await createQuickMatch(
      {
        name: `QM scored ${randomUUID().slice(0, 8)}`,
        sport_key: "boardgame",
        variant_key: chess.variants[0]!.variant_key,
        kind: chess.kinds[0]!,
        format: "league",
        sides: ["Ravi", "Priya"],
        plays: 1,
        email: null,
        locale: "en",
      },
      { visitorHash: hashVisitorKey(mintVisitorKey()), mailAllowed: async () => true },
    );
    competitions.push(match.competitionId);
    const fixtures = await sql<{ id: string; home_entrant_id: string }[]>`
      select f.id, f.home_entrant_id from fixtures f join divisions d on d.id = f.division_id
      where d.competition_id = ${match.competitionId}`;
    expect(fixtures, "a league of two, played once").toHaveLength(1);

    await playWin(fixtures[0]!.id, fixtures[0]!.home_entrant_id);

    // The join key: what the create sent is what the score sends.
    const quickMatchId = sent("quick_match_created")[0]?.properties?.quick_match_id;
    expect(quickMatchId).toEqual(expect.any(String));
    expect(sent("quick_match_scored")).toEqual([
      {
        event: "quick_match_scored",
        distinctId: QUICK_MATCH_SYSTEM_USER_ID,
        groups: { organization: QUICK_MATCH_SYSTEM_ORG_ID },
        properties: {
          quick_match_id: quickMatchId,
          sport_key: "boardgame",
          status: "decided",
          fixture_id: fixtures[0]!.id,
          source: "organiser",
        },
      },
    ]);
    expect(sent("result_entered")).toEqual([]);
  });
});
