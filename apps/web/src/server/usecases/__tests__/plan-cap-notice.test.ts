// The facts behind the organiser's plan-limit notice (plan limits PR 2, task B4), read from a real Postgres and judged by the doors' own
// functions: the places a division HOLDS, the plan's limit (and whose figure it is), the format's maximum, an online chess division's
// three lines, the waiting list, and the card rate a Pro upgrade would change.
//
// Expected values are written from the rule, never read back from the notice: the near band is held x 5 >= limit x 4, the held count is
// counted HERE from the vocabularies' own declarations, and every plan figure (the limit, the card rates) is read from the catalogue
// (`planFiniteInt`) - so a re-cut moves the cases with it. The format maximum is the engine's own declaration (`formatMaxEntrants`).
//
// The SEQUENCE is driven: empty, near, at, past it, a withdrawal that frees a place, people waiting, an upgrade that promotes nobody, a
// started division. Another sport: football (teams) and chess (individuals) both, wherever a case is about the limit alone.
//
// Real Postgres required (skipped without DATABASE_URL).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { log } from "@/server/logger";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import { planFiniteInt } from "@/lib/__tests__/_plan-catalogue";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { formatMaxEntrants } from "@/lib/format-max-entrants";
import { DEPARTED_STATUS_KEYS } from "@/lib/departed-status-keys";
import { ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION as ONLINE_MAX } from "@/lib/online-chess-cap";
import { isOnlineSize } from "@/lib/online-chess-package";
import { SPOT_HOLDERS } from "@/lib/registration-status";
import type { ViewerPlan } from "@/lib/viewer-plan";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createStages } from "../stages";
import { startDivision } from "../schedule";
import { ENTRANT_CAP_KEY } from "../entrant-plan-cap";
import { planCapNoticesFor } from "../plan-cap-notice";
import { fetchDivisionRows } from "@/app/o/[orgSlug]/c/[compSlug]/registration/data";
import { pickMeterPair } from "@/components/registration-hub-row-derive";
import { assertOrganiserPromotionHasRoom } from "../registrations/waitlist";
import { publicRegistrationInfo, putRegistrationSettings } from "../registrations";
import { seedOwner } from "./_external-play-seed";
import { SETTINGS_BASE, seedRegistration } from "./_registration-fixtures";

const HAS_DB = !!process.env.DATABASE_URL;
const FEE_KEY = "registration.fee_bps";

let CAP = 0;
/** Pro's and the Event Pass's own figures (owner decision 2026-12-13: 64 and 128), read from the catalogue. */
let PRO_CAP = 0;
let PASS_CAP = 0;
let COMMUNITY_BPS = 0;
let PRO_BPS = 0;
beforeAll(async () => {
  if (!HAS_DB) return;
  CAP = await planFiniteInt(sql, "community", ENTRANT_CAP_KEY);
  PRO_CAP = await planFiniteInt(sql, "pro", ENTRANT_CAP_KEY);
  PASS_CAP = await planFiniteInt(sql, "event_pass", ENTRANT_CAP_KEY);
  COMMUNITY_BPS = await planFiniteInt(sql, "community", FEE_KEY);
  PRO_BPS = await planFiniteInt(sql, "pro", FEE_KEY);
  expect(CAP, "premise: Community's limit leaves a near band under it").toBeGreaterThan(4);
  expect(PRO_CAP, "premise: Pro holds more than Community, so an upgrade raises the limit").toBeGreaterThan(CAP);
  expect(PASS_CAP, "premise: the pass holds more than Pro").toBeGreaterThan(PRO_CAP);
  expect(COMMUNITY_BPS, "premise: Pro's card rate is below Community's, so an upgrade has a saving to tell").toBeGreaterThan(PRO_BPS);
});
afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

type Sport = "football" | "chess";
const SPORTS: readonly Sport[] = ["football", "chess"];
const KIND: Record<Sport, "team" | "individual"> = { football: "team", chess: "individual" };

interface Scene { auth: AuthCtx; competitionId: string; divisionId: string; sport: Sport; plan: ViewerPlan; online: boolean }

/** A fresh organisation on `plan`, one competition, one division. `online`: a chess division that plays online (its package opens at the smallest size).
 *  `unlimited` is a Pro organisation whose limit staff lifted (an override with no figure: null is the answer "no limit"), the one shape with no plan
 *  limit since Pro itself holds a figure; its viewer plan is Pro. */
async function scene(sport: Sport, plan: "community" | "pro" | "unlimited", opts: { online?: boolean } = {}): Promise<Scene> {
  const auth = await seedOwner(); // a Pro organisation, with the boardgame sport seeded
  if (plan === "community") await setOrgPlan(auth.orgId, "community");
  if (plan === "unlimited") {
    await sql`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason) values (${auth.orgId}, ${ENTRANT_CAP_KEY}, null, 'test - no entrant limit')`;
  }
  await invalidateOrgEntitlements(auth.orgId);
  const competition = await createCompetition(auth, { name: "Notice Cup " + randomUUID().slice(0, 6), visibility: "public", branding: {}, starts_on: "2030-11-01", ends_on: "2030-11-02" });
  const division =
    sport === "football"
      ? await createDivision(auth, competition.id, { name: "Open", slug: "open", sport_key: "football", variant_key: "11-a-side", config: {} } as never)
      : await createDivision(auth, competition.id, {
          name: "Open", slug: "open", sport_key: "boardgame", variant_key: "classical",
          config: { variant: "classical", ...(opts.online ? { onlinePlay: "lichess" } : {}), clock: { base: 600, increment: 5 } },
        } as never);
  expect(await getLimit(auth.orgId, ENTRANT_CAP_KEY, competition.id), `premise: ${plan} reads back its limit`).toBe(plan === "community" ? CAP : plan === "pro" ? PRO_CAP : null);
  return { auth, competitionId: competition.id, divisionId: division.id, sport, plan: plan === "community" ? "community" : "pro", online: opts.online === true };
}

/** `n` live entrants, inserted directly (the notice's subject is the line, not thirty round trips through the add door). */
async function fill(s: Scene, n: number, status = "confirmed"): Promise<string[]> {
  if (n <= 0) return [];
  const rows = await sql<{ id: string }[]>`
    insert into entrants (division_id, kind, display_name, status)
    select ${s.divisionId}, ${KIND[s.sport]}, 'Seed ' || g, ${status} from generate_series(1, ${n}) g returning id`;
  return rows.map((r) => r.id);
}

/** The places held, counted HERE from the vocabularies' own declarations: never by asking the module under test. */
const held = async (divisionId: string): Promise<number> =>
  (
    await sql<{ n: number }[]>`
      select (
        (select count(*)::int from entrants where division_id = ${divisionId} and status not in ${sql([...DEPARTED_STATUS_KEYS])})
        + (select count(*)::int from registrations where division_id = ${divisionId}
             and status in ${sql([...SPOT_HOLDERS])} and entrant_id is null and free_agent = false)
      ) as n`
  )[0]!.n;

async function noticeOf(s: Scene) {
  const [d] = await sql<{ status: string }[]>`select status from divisions where id = ${s.divisionId}`;
  const out = await planCapNoticesFor({
    orgId: s.auth.orgId,
    competitionId: s.competitionId,
    viewerPlan: s.plan,
    divisions: [{ id: s.divisionId, status: d!.status, online: s.online }],
  });
  return out.get(s.divisionId);
}

/** The rule, from the brief: near is held x 5 >= limit x 4 below the limit, at is the limit and past it. */
const bandOf = (n: number, limit: number): "none" | "near" | "at" => (n >= limit ? "at" : n * 5 >= limit * 4 ? "near" : "none");

describe.skipIf(!HAS_DB)("the empty cases, first", () => {
  it("no divisions asked about: nothing read, an empty map", async () => {
    const s = await scene("football", "community");
    const out = await planCapNoticesFor({ orgId: s.auth.orgId, competitionId: s.competitionId, viewerPlan: "community", divisions: [] });
    expect(out.size).toBe(0);
  });

  it("a division nobody has joined: no line, and the doors' cap is the limit", async () => {
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      expect(await held(s.divisionId), `${sport}: premise`).toBe(0);
      const facts = await noticeOf(s);
      expect(facts?.notice, sport).toEqual({ limit: { kind: "none" }, waiting: { kind: "none" } });
      expect(facts?.doorCap, `${sport}: the cap the doors judge a join against`).toBe(CAP);
    }
  });

  it("a division that is not this organisation's is not described (RLS: its row is not there)", async () => {
    const mine = await scene("football", "community");
    const theirs = await scene("football", "community");
    const out = await planCapNoticesFor({
      orgId: mine.auth.orgId, competitionId: mine.competitionId, viewerPlan: "community",
      divisions: [{ id: theirs.divisionId, status: "setup", online: false }],
    });
    expect(out.has(theirs.divisionId)).toBe(false);
  });
});

describe.skipIf(!HAS_DB)("the plan's own limit: near, at, and back", () => {
  it("every held count from empty to one past the limit, in each sport, matches the rule", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      const counts = new Set([0, 1, Math.ceil((CAP * 4) / 5) - 1, Math.ceil((CAP * 4) / 5), CAP - 1, CAP, CAP + 1]);
      let have = 0;
      for (const n of [...counts].sort((a, b) => a - b)) {
        await fill(s, n - have);
        have = n;
        expect(await held(s.divisionId), `${sport}: premise`).toBe(n);
        const facts = await noticeOf(s);
        const want = bandOf(n, CAP);
        expect(facts?.notice.limit.kind, `${sport}: ${n} of ${CAP}`).toBe(want);
        if (want === "near") expect(facts?.notice.limit).toMatchObject({ held: n, cap: CAP });
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every count read in both sports").toBe(SPORTS.length * 7);
  });

  it("a withdrawal that frees a place drops the line back a band (the count is read again, not remembered)", async () => {
    const s = await scene("football", "community");
    const ids = await fill(s, CAP);
    expect((await noticeOf(s))?.notice.limit.kind, "at the limit").toBe("at");
    await sql`update entrants set status = 'withdrawn' where id = ${ids[0]!}`;
    expect(await held(s.divisionId), "premise: a withdrawn entrant holds nothing").toBe(CAP - 1);
    expect((await noticeOf(s))?.notice.limit.kind, "one place free: near").toBe("near");
    const many = Math.ceil((CAP * 4) / 5) - 1; // below the near band
    for (const id of ids.slice(1, CAP - many)) await sql`update entrants set status = 'withdrawn' where id = ${id}`;
    expect(await held(s.divisionId)).toBeLessThan(Math.ceil((CAP * 4) / 5));
    expect((await noticeOf(s))?.notice.limit.kind, "well below: nothing").toBe("none");
  });

  it("a sign-up let in holds a place like an entrant does: the line counts both", async () => {
    const s = await scene("football", "community");
    await putRegistrationSettings(s.auth, s.divisionId, { ...SETTINGS_BASE, entrant_kind: "team", payment_method: "offline", fee_cents: 0, capacity: null, approval: "auto", allow_free_agents: false } as never);
    const direct = CAP - 3;
    await fill(s, direct);
    for (let i = 0; i < 3; i++) {
      await seedRegistration(s.competitionId, s.divisionId, { fee_cents: 0, currency: "gbp", payment_method: "offline" }, { status: "pending", displayName: `Sign-up ${i}` });
    }
    expect(await held(s.divisionId), "premise: entrants plus sign-ups").toBe(CAP);
    expect((await noticeOf(s))?.notice.limit).toMatchObject({ kind: "at", cap: CAP });
  });
});

describe.skipIf(!HAS_DB)("the places held the hub's meter shows are the ones the notice judges", () => {
  it("entrants the organiser added by hand, no registration at all: held is every one of them, and the notice says at the limit on that count", async () => {
    const s = await scene("football", "community");
    await fill(s, CAP);
    const [{ n: registrations }] = await sql<{ n: number }[]>`select count(*)::int as n from registrations where division_id = ${s.divisionId}`;
    expect(registrations, "premise: nobody registered").toBe(0);
    const facts = await noticeOf(s);
    expect(facts?.held, "the count the meter shows").toBe(await held(s.divisionId));
    expect(facts?.held).toBe(CAP);
    expect(facts?.notice.limit, "and the strip judges that same count").toMatchObject({ kind: "at", cap: CAP });
  });

  it("every band's held matches an independent count, in each sport, with sign-ups beside the entrants", async () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "community");
      await fill(s, 3);
      await seedRegistration(s.competitionId, s.divisionId, { fee_cents: 0, currency: "gbp", payment_method: "offline" }, { status: "pending", displayName: "Sign-up" });
      const facts = await noticeOf(s);
      expect(facts?.held, `${sport}`).toBe(await held(s.divisionId));
      expect(facts?.held, `${sport}: premise, entrants plus the sign-up`).toBe(4);
      checked++;
    }
    expect(checked, "anti-vacuity: every sport").toBe(SPORTS.length);
  });
});

describe.skipIf(!HAS_DB)("the waiting list: an upgrade promotes nobody", () => {
  it("at the limit with people waiting: the prompt carries how many; after an upgrade the same people are still waiting and the room line says so", async () => {
    const s = await scene("football", "community");
    await fill(s, CAP);
    for (let i = 0; i < 3; i++) {
      await seedRegistration(s.competitionId, s.divisionId, { fee_cents: 0, currency: "gbp", payment_method: "offline" }, { status: "waitlisted", displayName: `Waiting ${i}` });
    }
    const atCap = await noticeOf(s);
    expect(atCap?.notice.limit).toEqual({ kind: "at", cap: CAP, waiting: 3, offer: "upgrade" });
    expect(atCap?.notice.waiting, "no room, so no room line").toEqual({ kind: "none" });

    // The upgrade.
    await setOrgPlan(s.auth.orgId, "pro");
    await invalidateOrgEntitlements(s.auth.orgId);
    const upgraded = await noticeOf({ ...s, plan: "pro" });
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from registrations where division_id = ${s.divisionId} and status = 'waitlisted'`;
    expect(n, "an upgrade promotes nobody: the three are still on the waiting list").toBe(3);
    expect(upgraded?.notice.limit, "Pro's figure leaves room under it, and no format yet: no limit line").toEqual({ kind: "none" });
    expect(upgraded?.notice.waiting, "room again, people still waiting").toEqual({ kind: "room", waiting: 3 });
    expect(upgraded?.doorCap, "the doors now judge by Pro's own figure, not by none").toBe(PRO_CAP);
  });

  it("nobody waiting: neither line, on Pro as on Community", async () => {
    const s = await scene("football", "pro");
    await fill(s, 10);
    expect((await noticeOf(s))?.notice).toEqual({ limit: { kind: "none" }, waiting: { kind: "none" } });
  });
});

describe.skipIf(!HAS_DB)("no plan limit (a staff-lifted Pro): the format's maximum, with no upgrade", () => {
  it("a league's maximum, near / at / over, read from the stage's own declaration", async () => {
    const s = await scene("football", "unlimited");
    const stage = { kind: "league", config: { legs: 1 } };
    await createStages(s.auth, s.divisionId, { seq: 1, kind: "league", name: "League", config: { legs: 1 }, progression: null } as never);
    const MAX = formatMaxEntrants(stage as never);
    expect(MAX, "premise: a league starts a bounded field").not.toBeNull();
    const near = Math.ceil((MAX! * 4) / 5);
    let have = 0;
    const rows: [number, string][] = [[near - 1, "none"], [near, "formatNear"], [MAX!, "formatAt"], [MAX! + 1, "formatOver"]];
    for (const [n, kind] of rows) {
      await fill(s, n - have);
      have = n;
      const facts = await noticeOf(s);
      expect(facts?.notice.limit.kind, `${n} of ${MAX}`).toBe(kind);
      if (kind === "formatOver") expect(facts?.notice.limit).toEqual({ kind: "formatOver", held: n, max: MAX });
      expect(JSON.stringify(facts?.notice.limit), "no upgrade is offered for the format's maximum").not.toContain("upgrade");
    }
  });

  it("no stage yet means no format and so no maximum: no line however many are held (a ladder, which has none, reads the same in the pure model)", async () => {
    const s = await scene("football", "unlimited");
    const [stages] = await sql<{ n: number }[]>`select count(*)::int as n from stages where division_id = ${s.divisionId}`;
    expect(stages!.n, "premise: the division has no stage").toBe(0);
    await fill(s, 500);
    expect((await noticeOf(s))?.notice.limit.kind).toBe("none");
  });
});

describe.skipIf(!HAS_DB)("a Community organisation near its limit is told what Pro raises it to: Pro's own figure, held to the format's maximum (D8)", () => {
  it("no format yet: Pro's figure; a format that starts more than Pro holds: still Pro's figure; a format that starts fewer: the format's maximum", async () => {
    const near = Math.ceil((CAP * 4) / 5);
    const longLeague = formatMaxEntrants({ kind: "league", config: { legs: 1 } } as never)!;
    const shortLeague = formatMaxEntrants({ kind: "league", config: { legs: 8 } } as never)!;
    expect(longLeague, "premise: a one-leg league starts more than Pro holds").toBeGreaterThan(PRO_CAP);
    expect(shortLeague, "premise: an eight-leg league starts fewer").toBeLessThan(PRO_CAP);
    expect(shortLeague, "premise: and more than Community holds, so Pro still raises it").toBeGreaterThan(CAP);
    const cases: [string, { legs: number } | null, number][] = [
      ["no stage yet", null, PRO_CAP],
      ["a format that starts more than Pro holds", { legs: 1 }, PRO_CAP],
      ["a format that starts fewer than Pro holds", { legs: 8 }, shortLeague],
    ];
    let checked = 0;
    for (const [name, config, want] of cases) {
      const s = await scene("football", "community");
      if (config !== null) await createStages(s.auth, s.divisionId, { seq: 1, kind: "league", name: "League", config, progression: null } as never);
      await fill(s, near);
      expect((await noticeOf(s))?.notice.limit, name).toMatchObject({ kind: "near", held: near, cap: CAP, max: want });
      checked++;
    }
    expect(checked, "anti-vacuity: every shape of the raise was read").toBe(3);
  });
});

describe.skipIf(!HAS_DB)("Pro holds a figure of its own (64): the notice tells the limit and never sells Pro back to a Pro organisation (D8)", () => {
  it("none, near, at, in that order, against Pro's own figure, for both entrant kinds; no line offers an upgrade", async () => {
    // near: held x 5 >= limit x 4, so the first near count is ceil(limit x 4 / 5); at: the limit itself.
    const nearFrom = Math.ceil((PRO_CAP * 4) / 5);
    const rows: [number, string][] = [[nearFrom - 1, "none"], [nearFrom, "specialNear"], [PRO_CAP, "specialAt"]];
    let checked = 0;
    for (const sport of SPORTS) {
      const s = await scene(sport, "pro");
      let have = 0;
      for (const [n, kind] of rows) {
        await fill(s, n - have);
        have = n;
        const facts = await noticeOf(s);
        expect(facts?.notice.limit.kind, `${sport}: ${n} of ${PRO_CAP}`).toBe(kind);
        expect(facts?.doorCap, `${sport}: the doors judge by Pro's own figure`).toBe(PRO_CAP);
        expect(JSON.stringify(facts?.notice.limit), `${sport}: Pro is not offered Pro`).not.toContain("upgrade");
        checked++;
      }
      expect((await noticeOf(s))?.notice.limit, `${sport}: at the limit the figure is told`).toEqual({ kind: "specialAt", cap: PRO_CAP, waiting: 0 });
    }
    expect(checked, "anti-vacuity: every row on every sport was read").toBe(rows.length * SPORTS.length);
  });

  it("a format that starts fewer than Pro's figure binds first: the format's line, at the format's maximum (an eight-leg league)", async () => {
    const s = await scene("football", "pro");
    const config = { legs: 8 };
    const MAX = formatMaxEntrants({ kind: "league", config } as never);
    expect(MAX, "premise: this format declares a maximum").not.toBeNull();
    expect(MAX!, "premise: and it is below Pro's figure").toBeLessThan(PRO_CAP);
    await createStages(s.auth, s.divisionId, { seq: 1, kind: "league", name: "League", config, progression: null } as never);
    await fill(s, MAX!);
    expect((await noticeOf(s))?.notice.limit).toEqual({ kind: "formatAt", max: MAX, waiting: 0 });
  });

  it("a format that starts MORE than Pro's figure does not move it: the plan's figure binds, said as such", async () => {
    const s = await scene("football", "pro");
    await createStages(s.auth, s.divisionId, { seq: 1, kind: "league", name: "League", config: { legs: 1 }, progression: null } as never);
    const MAX = formatMaxEntrants({ kind: "league", config: { legs: 1 } } as never);
    expect(MAX!, "premise: a one-leg league starts more than Pro's figure").toBeGreaterThan(PRO_CAP);
    await fill(s, PRO_CAP);
    expect((await noticeOf(s))?.notice.limit).toEqual({ kind: "specialAt", cap: PRO_CAP, waiting: 0 });
  });
});

describe.skipIf(!HAS_DB)("a started division: the plan no longer applies to it", () => {
  it("running: no line however many are held, and the doors' cap is none (the stored capacity stands)", async () => {
    const s = await scene("football", "community");
    await fill(s, CAP);
    await createStages(s.auth, s.divisionId, { seq: 1, kind: "league", name: "League", config: { legs: 1 }, progression: null } as never);
    expect((await noticeOf(s))?.notice.limit.kind, "before Start, at the limit").toBe("at");
    await startDivision(s.auth, s.divisionId);
    const [d] = await sql<{ status: string }[]>`select status from divisions where id = ${s.divisionId}`;
    expect(d!.status, "premise: it started").toBe("active");
    await fill(s, 4); // a late entry past the limit
    const facts = await noticeOf(s);
    expect(facts?.notice.limit, "no plan line after Start").toEqual({ kind: "none" });
    expect(facts?.doorCap, "no cap from the plan once running").toBeNull();
  });

  it("running with people still waiting: the plan's figure no longer judges a promotion, so the room line stands past it", async () => {
    const s = await scene("football", "community");
    await fill(s, CAP);
    await createStages(s.auth, s.divisionId, { seq: 1, kind: "league", name: "League", config: { legs: 1 }, progression: null } as never);
    await startDivision(s.auth, s.divisionId);
    await fill(s, 4); // a late entry past the plan's figure: CAP + 4 held
    for (let i = 0; i < 2; i++) {
      await seedRegistration(s.competitionId, s.divisionId, { fee_cents: 0, currency: "gbp", payment_method: "offline" }, { status: "waitlisted", displayName: `Waiting ${i}` });
    }
    expect(await held(s.divisionId), "premise: past the plan's figure").toBe(CAP + 4);
    // If the plan still judged it, held >= CAP would mean no room; the format's own maximum is the line that is left.
    expect((await noticeOf(s))?.notice.waiting).toEqual({ kind: "room", waiting: 2 });
  });

  it("a running ONLINE division: the bought size still judges its doors, but the hub keeps the stored capacity (door cap none)", async () => {
    const s = await scene("chess", "community", { online: true });
    const [{ size }] = await sql<{ size: number }[]>`select size from division_online_packages where division_id = ${s.divisionId} and refunded_at is null`;
    expect(size, "premise: a package with a size").toBeGreaterThan(0);
    await fill(s, size - 1);
    expect((await noticeOf(s))?.doorCap, "premise: before Start the size is the door's cap").toBe(size);
    await sql`update divisions set status = 'active' where id = ${s.divisionId}`;
    const facts = await noticeOf(s);
    expect(facts?.doorCap, "a started division reports no door cap, online or not").toBeNull();
    expect(facts?.notice.limit).toEqual({ kind: "none" });
  });
});

describe.skipIf(!HAS_DB)("a limit staff set for this organisation is told as that, whatever its figure", () => {
  const setStaffLimit = async (s: Scene, figure: number) => {
    await sql`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason) values (${s.auth.orgId}, ${ENTRANT_CAP_KEY}, ${figure}, 'test - plan cap notice')`;
    await invalidateOrgEntitlements(s.auth.orgId);
    expect(await getLimit(s.auth.orgId, ENTRANT_CAP_KEY, s.competitionId), "premise: the staff limit is in force").toBe(figure);
  };

  it("a staff limit above Community's figure: its own kinds, nothing offered", async () => {
    const s = await scene("football", "community");
    const staff = CAP + 8;
    await setStaffLimit(s, staff);
    await fill(s, staff - 1);
    expect((await noticeOf(s))?.notice.limit).toEqual({ kind: "staffNear", held: staff - 1, cap: staff });
    await fill(s, 1);
    expect((await noticeOf(s))?.notice.limit).toEqual({ kind: "staffAt", cap: staff, waiting: 0 });
  });

  it("a staff limit that EQUALS Community's figure is not the plan's own: the same kinds, no Pro offer (the plan's figure alone offers it)", async () => {
    // The control first: with no override this organisation's limit IS the plan's figure, and the desk offers Pro at it.
    const plain = await scene("football", "community");
    await fill(plain, CAP);
    expect((await noticeOf(plain))?.notice.limit, "control: no staff limit, the plan's own line").toMatchObject({ kind: "at", cap: CAP, offer: "upgrade" });
    // The same figure, but staff set it for this organisation: a plan change would not move it, so it says so and offers nothing.
    const s = await scene("football", "community");
    await setStaffLimit(s, CAP);
    await fill(s, CAP - 1);
    expect((await noticeOf(s))?.notice.limit).toEqual({ kind: "staffNear", held: CAP - 1, cap: CAP });
    await fill(s, 1);
    expect((await noticeOf(s))?.notice.limit).toEqual({ kind: "staffAt", cap: CAP, waiting: 0 });
  });

  it("an override that has expired does not count: the plan's own line stays", async () => {
    const expired = await scene("football", "community");
    await sql`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason, expires_at) values (${expired.auth.orgId}, ${ENTRANT_CAP_KEY}, ${CAP + 8}, 'test - expired', now() - interval '1 day')`;
    await invalidateOrgEntitlements(expired.auth.orgId);
    await fill(expired, CAP);
    expect((await noticeOf(expired))?.notice.limit.kind, "an expired override: the plan's own at line").toBe("at");
  });
});

describe.skipIf(!HAS_DB)("online chess: the doors' three lines", () => {
  const setSize = async (divisionId: string, size: number) => {
    const moved = await sql`update division_online_packages set size = ${size} where division_id = ${divisionId} and refunded_at is null returning id`;
    expect(moved.length, "premise: the division has its one live package").toBe(1);
  };

  it("the bought size binds: no plan line (the size prompt already exists)", async () => {
    // Community's limit (16) is the smallest size on the ladder, so a bought size can only sit BELOW a plan's limit on a plan that holds more:
    // a Pro organisation (64) whose division opens at the smallest size.
    const s = await scene("chess", "pro", { online: true });
    const [{ size }] = await sql<{ size: number }[]>`select size from division_online_packages where division_id = ${s.divisionId} and refunded_at is null`;
    expect(size, "premise: a new online division opens below Pro's limit").toBeLessThan(PRO_CAP);
    await fill(s, size);
    const facts = await noticeOf(s);
    expect(facts?.notice.limit, "at the size: the size's own prompt speaks, not the plan").toEqual({ kind: "none" });
    expect(facts?.doorCap).toBe(size);
  });

  it("the plan binds (size above it): the plan's line, and Pro reaches the bought size - the size is a line no plan moves", async () => {
    const s = await scene("chess", "community", { online: true });
    const SIZE = 64;
    await setSize(s.divisionId, SIZE); // a ladder size above Community's limit
    expect(SIZE, "premise: a size above Community's limit and below the online maximum, so 'the size' and 'the online maximum' differ").toBeGreaterThan(CAP);
    expect(SIZE).toBeLessThan(ONLINE_MAX);
    await fill(s, CAP - 1);
    const facts = await noticeOf(s);
    expect(facts?.notice.limit).toMatchObject({ kind: "near", cap: CAP, max: SIZE });
    // And the doors agree: after an upgrade the same division is judged by the size, not by 256.
    await setOrgPlan(s.auth.orgId, "pro");
    await invalidateOrgEntitlements(s.auth.orgId);
    expect((await noticeOf({ ...s, plan: "pro" }))?.doorCap, "Pro's door cap on this division").toBe(SIZE);
  });

  it("the size ties the limit (a size equal to it): Pro would change nothing at the doors, so no near line promises it", async () => {
    const s = await scene("chess", "community", { online: true });
    expect(isOnlineSize(CAP), "premise: Community's limit is itself a size on the ladder, so a division can be bought exactly at it").toBe(true);
    await setSize(s.divisionId, CAP);
    await fill(s, CAP - 1);
    const facts = await noticeOf(s);
    expect(facts?.doorCap, "premise: the doors stop at the limit").toBe(CAP);
    expect(facts?.notice.limit, "no promise that Pro raises it").toEqual({ kind: "none" });
    // At the limit the offer stays: it is the first move, and the size prompt the second.
    await fill(s, 1);
    expect((await noticeOf(s))?.notice.limit).toMatchObject({ kind: "at", cap: CAP });
    // What Pro does at the doors: the same stop, which is why the near line may not promise otherwise.
    await setOrgPlan(s.auth.orgId, "pro");
    await invalidateOrgEntitlements(s.auth.orgId);
    expect((await noticeOf({ ...s, plan: "pro" }))?.doorCap, "Pro's door cap on this division").toBe(CAP);
  });

  it("the online maximum binds (a staff-lifted Pro, size 256): the maximum is said, nothing is offered", async () => {
    // Pro's own 64 would bind before the online maximum (256), so only a limit staff lifted reaches it.
    const s = await scene("chess", "unlimited", { online: true });
    await setSize(s.divisionId, ONLINE_MAX);
    await fill(s, Math.ceil((ONLINE_MAX * 4) / 5));
    const near = await noticeOf(s);
    expect(near?.notice.limit).toEqual({ kind: "onlineNear", held: Math.ceil((ONLINE_MAX * 4) / 5), max: ONLINE_MAX });
    await fill(s, ONLINE_MAX - Math.ceil((ONLINE_MAX * 4) / 5));
    expect((await noticeOf(s))?.notice.limit).toEqual({ kind: "onlineAt", max: ONLINE_MAX, waiting: 0 });
  });
});

describe.skipIf(!HAS_DB)("the card fee: the saving is on the places still to be paid", () => {
  const FEE = 1250;
  /** A Community football division with a card fee, `paid` card-paid sign-ups and enough entrants to be near the limit. */
  async function feeScene(paid: number) {
    const s = await scene("football", "community");
    await putRegistrationSettings(s.auth, s.divisionId, { ...SETTINGS_BASE, entrant_kind: "team", payment_method: "offline", fee_cents: 0, capacity: null, approval: "auto", allow_free_agents: false } as never);
    await sql`update registration_settings set payment_method = 'stripe', fee_cents = ${FEE}, enabled = true where division_id = ${s.divisionId}`;
    for (let i = 0; i < paid; i++) {
      const r = await seedRegistration(s.competitionId, s.divisionId, { fee_cents: FEE, currency: "gbp", payment_method: "stripe" }, { status: "paid", displayName: `Paid ${i}` });
      await sql`update registrations set charged_at = now() where id = ${r.registration.id}`;
    }
    await fill(s, Math.ceil((CAP * 4) / 5) - paid);
    return s;
  }
  const savingOf = (n: Awaited<ReturnType<typeof noticeOf>>) => (n?.notice.limit.kind === "near" ? n.notice.limit.saving : "not near");

  it("no card payment taken yet: every place up to the limit is still to be paid; the rates are the catalogue's", async () => {
    const s = await feeScene(0);
    const want = Math.round((FEE * CAP * (COMMUNITY_BPS - PRO_BPS)) / 10_000); // worked from the catalogue's two rates
    expect(savingOf(await noticeOf(s))).toEqual({ fromBps: COMMUNITY_BPS, toBps: PRO_BPS, savingMinor: want, currency: expect.any(String) });
    expect(want, "premise: a saving that is a real amount").toBeGreaterThan(0);
  });

  it("places already paid are not counted (the old held-times-fee reading would say more)", async () => {
    const paid = 4; // not 6: at 6 the unpaid places (32 - 6 = 26) equal the held count (26) and the two readings could not differ
    const s = await feeScene(paid);
    const want = Math.round((FEE * (CAP - paid) * (COMMUNITY_BPS - PRO_BPS)) / 10_000);
    const old = Math.round((FEE * (await held(s.divisionId)) * (COMMUNITY_BPS - PRO_BPS)) / 10_000);
    expect(want, "premise: the right and the old readings differ").not.toBe(old);
    expect(savingOf(await noticeOf(s))).toMatchObject({ savingMinor: want });
  });

  it("sign-ups let in but not yet charged hold a place and are not paid: they stay to be paid for", async () => {
    const charged = 2;
    const unpaid = 2;
    const s = await feeScene(charged);
    for (let i = 0; i < unpaid; i++) {
      await seedRegistration(s.competitionId, s.divisionId, { fee_cents: FEE, currency: "gbp", payment_method: "stripe" }, { status: "pending", displayName: `Unpaid ${i}` });
    }
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from registrations where division_id = ${s.divisionId} and charged_at is not null`;
    expect(n, "premise: only the two were charged").toBe(charged);
    expect(await held(s.divisionId), "premise: still under the limit, so the near line (and its saving) is the one asked").toBeLessThan(CAP);
    const want = Math.round((FEE * (CAP - charged) * (COMMUNITY_BPS - PRO_BPS)) / 10_000);
    const ifAllCounted = Math.round((FEE * (CAP - charged - unpaid) * (COMMUNITY_BPS - PRO_BPS)) / 10_000);
    expect(want, "premise: counting the unpaid as paid would say less").not.toBe(ifAllCounted);
    expect(savingOf(await noticeOf(s))).toMatchObject({ savingMinor: want });
  });

  it("a rate already locked on the competition: no figure", async () => {
    const s = await feeScene(2);
    await sql`update competitions set fee_bps = ${COMMUNITY_BPS} where id = ${s.competitionId}`;
    expect(savingOf(await noticeOf(s))).toBeNull();
  });

  it("an offline division: no figure", async () => {
    const s = await feeScene(0);
    await sql`update registration_settings set payment_method = 'offline' where division_id = ${s.divisionId}`;
    expect(savingOf(await noticeOf(s))).toBeNull();
  });

  it("a staff card rate on the organisation stays whatever the plan: Pro would not change it, so no figure", async () => {
    const s = await feeScene(0);
    await sql`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason) values (${s.auth.orgId}, ${FEE_KEY}, ${COMMUNITY_BPS - 100}, 'test - plan cap notice')`;
    await invalidateOrgEntitlements(s.auth.orgId);
    expect(savingOf(await noticeOf(s))).toBeNull();
  });

  it("an Event Pass on the competition lifts the limit: no plan line at all (and so no saving to tell)", async () => {
    const s = await feeScene(0);
    await sql`insert into competition_passes (competition_id, org_id, pass_key) values (${s.competitionId}, ${s.auth.orgId}, 'event_pass')`;
    await invalidateOrgEntitlements(s.auth.orgId);
    expect(await getLimit(s.auth.orgId, ENTRANT_CAP_KEY, s.competitionId), "premise: the pass lifts the limit to its own figure").toBe(PASS_CAP);
    expect((await noticeOf(s))?.notice.limit.kind).toBe("none");
  });
});

/** `n` confirmed registrations, each already an entrant (the way Confirm leaves them); then the first `departed` entrants leave the
 *  field at the table (withdrawn) while their registrations stay confirmed - the state `online-entrant-cap.ts` names, where the places
 *  HELD fall and the registrations HOLDING a place do not. */
async function confirmedWithEntrants(s: Scene, n: number, departed = 0): Promise<void> {
  const entrants = await fill(s, n);
  const first = await seedRegistration(s.competitionId, s.divisionId, { fee_cents: 0, currency: "gbp", payment_method: "offline" }, { status: "confirmed", displayName: "Confirmed 0" });
  await sql`update registrations set entrant_id = ${entrants[0]!} where id = ${first.registration.id}`;
  if (n > 1) {
    await sql`
      insert into registrations (group_id, division_id, display_name, status, amount_cents, entrant_id)
      select ${first.registration.group_id}, ${s.divisionId}, 'Confirmed ' || t.g, 'confirmed', 0, t.e
        from unnest(${sql.array(entrants.slice(1))}::uuid[]) with ordinality as t(e, g)`;
  }
  for (const id of entrants.slice(0, departed)) await sql`update entrants set status = 'withdrawn' where id = ${id}`;
}

const waitFor = async (s: Scene, n: number) => {
  for (let i = 0; i < n; i++) {
    await seedRegistration(s.competitionId, s.divisionId, { fee_cents: 0, currency: "gbp", payment_method: "offline" }, { status: "waitlisted", displayName: `Waiting ${i}` });
  }
};
const capacityOf = (s: Scene, capacity: number | null) =>
  putRegistrationSettings(s.auth, s.divisionId, { ...SETTINGS_BASE, entrant_kind: KIND[s.sport], payment_method: "offline", fee_cents: 0, capacity, approval: "auto", allow_free_agents: false } as never);

// ---------------------------------------------------------------------------------------------------------------------------------
// "There is room now" is Promote's own answer. The oracle here is the real door (`assertOrganiserPromotionHasRoom`, run in a tenant
// transaction), never a formula typed into the test: for every scene the notice says "room" exactly when Promote would seat the next entry
// without a refusal or a "confirm over capacity" question.
// ---------------------------------------------------------------------------------------------------------------------------------
describe.skipIf(!HAS_DB)("the room line agrees with Promote", () => {
  /** What the organiser's Promote would answer for this division now: "ok", or the refusal's code (its status when it carries none). */
  async function promoteAnswer(s: Scene): Promise<string> {
    const planLimit = await getLimit(s.auth.orgId, ENTRANT_CAP_KEY, s.competitionId);
    try {
      await withTenant(s.auth.orgId, (tx) => assertOrganiserPromotionHasRoom(tx, s.divisionId, { planLimit, confirmOverCapacity: false }));
      return "ok";
    } catch (err) {
      if (err instanceof HttpError) return err.code ?? String(err.status);
      throw err;
    }
  }

  it("every scene: the notice says room exactly when Promote would go through, and the refusals are the ones each scene is about", async () => {
    const roomOf = async (s: Scene) => (await noticeOf(s))?.notice.waiting.kind === "room";
    let withRoom = 0;
    let without = 0;
    const record = async (name: string, s: Scene, wantOk: boolean) => {
      const answer = await promoteAnswer(s);
      const room = await roomOf(s);
      expect(answer === "ok", `${name}: premise, Promote's own answer (${answer})`).toBe(wantOk);
      expect(room, `${name}: the room line agrees with Promote (${answer})`).toBe(wantOk);
      if (room) withRoom++;
      else without++;
      return answer;
    };

    // A. Room under the plan: ten entrants, two waiting.
    const a = await scene("football", "community");
    await fill(a, 10);
    await waitFor(a, 2);
    await record("room under the plan", a, true);

    // B. The registration capacity: 4 confirmed registrations, one entrant withdrawn at the table (places held 3, registrations holding a
    //    place 4), one waiting. Promote asks to confirm going over; the old reading (held under the capacity) said "room now".
    const b = await scene("football", "community");
    await capacityOf(b, 4);
    await confirmedWithEntrants(b, 4, 1);
    await waitFor(b, 1);
    expect(await held(b.divisionId), "premise: the places HELD are under the capacity").toBe(3);
    const bAnswer = await record("capacity met by registrations", b, false);
    expect(bAnswer, "refused by asking to confirm, not by a plan").not.toBe("ok");

    // C. The format's maximum: as many confirmed registrations as a league starts, one entrant withdrawn at the table, one waiting.
    // (An eight-leg league starts fewer than Pro's figure, so on Pro the format is the line that binds.)
    const c = await scene("football", "pro");
    await createStages(c.auth, c.divisionId, { seq: 1, kind: "league", name: "League", config: { legs: 8 }, progression: null } as never);
    const MAX = formatMaxEntrants({ kind: "league", config: { legs: 8 } } as never)!;
    expect(MAX, "premise: the format starts fewer than Pro's figure").toBeLessThan(PRO_CAP);
    await confirmedWithEntrants(c, MAX, 1);
    await waitFor(c, 1);
    expect(await held(c.divisionId), "premise: held is under the format's maximum").toBe(MAX - 1);
    await record("format maximum met by registrations", c, false);

    // D. The plan's limit.
    const d = await scene("football", "community");
    await fill(d, CAP);
    await waitFor(d, 1);
    await record("at the plan's limit", d, false);

    // E. The bought size of an online division.
    const e = await scene("chess", "community", { online: true });
    const [{ size }] = await sql<{ size: number }[]>`select size from division_online_packages where division_id = ${e.divisionId} and refunded_at is null`;
    await fill(e, size);
    await waitFor(e, 1);
    await record("at the bought size", e, false);

    // F. A capacity with room, on Pro.
    const f = await scene("football", "pro");
    await capacityOf(f, 40);
    await fill(f, 30);
    await waitFor(f, 2);
    await record("capacity with room", f, true);

    // G. A started division with room.
    const g = await scene("football", "community");
    await fill(g, 10);
    await createStages(g.auth, g.divisionId, { seq: 1, kind: "league", name: "League", config: { legs: 1 }, progression: null } as never);
    await startDivision(g.auth, g.divisionId);
    await waitFor(g, 1);
    await record("a started division with room", g, true);

    // H. The help page's claim: entrants the organiser added themself count towards the plan's limit but not towards a capacity (a
    //    capacity counts registrations holding a place). Four entrants against a capacity of four, nobody signed up: held is 4, the
    //    registrations holding a place are 0, so Promote seats the next entry and the notice says so.
    const hh = await scene("football", "pro");
    await capacityOf(hh, 4);
    await fill(hh, 4);
    await waitFor(hh, 1);
    expect(await held(hh.divisionId), "premise: the places held reach the capacity").toBe(4);
    const [{ n: holding }] = await sql<{ n: number }[]>`
      select count(*)::int as n from registrations where division_id = ${hh.divisionId} and status in ${sql([...SPOT_HOLDERS])} and free_agent = false`;
    expect(holding, "premise: no registration holds a place (the organiser added the entrants)").toBe(0);
    await record("entrants added by the organiser against a capacity", hh, true);

    expect(withRoom, "anti-vacuity: scenes with room were read").toBe(4);
    expect(without, "anti-vacuity: scenes without room were read").toBe(4);
  });
});

describe.skipIf(!HAS_DB)("the entrants to remove are the ones Start counts", () => {
  it("sign-ups let in take the places to the maximum without being entrants: at the maximum, not over; only entrants past it are to be removed", async () => {
    const s = await scene("football", "pro");
    await createStages(s.auth, s.divisionId, { seq: 1, kind: "league", name: "League", config: { legs: 8 }, progression: null } as never);
    const MAX = formatMaxEntrants({ kind: "league", config: { legs: 8 } } as never)!;
    expect(MAX, "premise: the format starts fewer than Pro's figure, so the format is the line that binds").toBeLessThan(PRO_CAP);
    await fill(s, MAX);
    for (let i = 0; i < 3; i++) {
      await seedRegistration(s.competitionId, s.divisionId, { fee_cents: 0, currency: "gbp", payment_method: "offline" }, { status: "pending", displayName: `Let in ${i}` });
    }
    expect(await held(s.divisionId), "premise: places held are past the maximum").toBe(MAX + 3);
    expect((await noticeOf(s))?.notice.limit, "Start would not refuse: the entrants are at the maximum").toEqual({ kind: "formatAt", max: MAX, waiting: 0 });
    // Two entrants more: now Start refuses, by exactly the entrants past the maximum (not the sign-ups let in beside them).
    await fill(s, 2);
    const entrants = (await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${s.divisionId} and status in ('registered', 'confirmed')`)[0]!.n;
    expect(entrants, "premise: Start's own count").toBe(MAX + 2);
    expect((await noticeOf(s))?.notice.limit).toEqual({ kind: "formatOver", held: MAX + 2, max: MAX });
    // A withdrawn entrant is not in the field Start counts.
    const [one] = await sql<{ id: string }[]>`select id from entrants where division_id = ${s.divisionId} limit 1`;
    await sql`update entrants set status = 'withdrawn' where id = ${one!.id}`;
    expect((await noticeOf(s))?.notice.limit, "one fewer to count: one to remove").toEqual({ kind: "formatOver", held: MAX + 1, max: MAX });
  });
});

describe.skipIf(!HAS_DB)("an online division's size is read once for every division, and a division with no package is not a fault", () => {
  it("three online divisions in one competition each get their own size; one with no package reports nothing", async () => {
    const s = await scene("chess", "community", { online: true });
    const make = async (name: string, slug: string) =>
      createDivision(s.auth, s.competitionId, {
        name, slug, sport_key: "boardgame", variant_key: "classical", config: { variant: "classical", onlinePlay: "lichess", clock: { base: 600, increment: 5 } },
      } as never);
    const second = await make("Second", "second");
    const third = await make("Third", "third");
    const bare = await make("Bare", "bare");
    const sizes: [string, number][] = [[s.divisionId, 16], [second.id, 32], [third.id, 64]];
    for (const [id, size] of sizes) await sql`update division_online_packages set size = ${size} where division_id = ${id} and refunded_at is null`;
    await sql`delete from division_online_packages where division_id = ${bare.id}`;
    const errors = vi.spyOn(log, "error");
    const warns = vi.spyOn(log, "warn");
    try {
      const out = await planCapNoticesFor({
        orgId: s.auth.orgId, competitionId: s.competitionId, viewerPlan: "community",
        divisions: [s.divisionId, second.id, third.id, bare.id].map((id) => ({ id, status: "setup", online: true })),
      });
      expect(out.size, "anti-vacuity: every division answered").toBe(4);
      for (const [id, size] of sizes) expect(out.get(id)?.doorCap, `size ${size}`).toBe(Math.min(size, CAP));
      expect(out.get(bare.id)?.doorCap, "no package: the plan and 256 are the lines left").toBe(CAP);
      expect(errors, "a division with no package is not reported").not.toHaveBeenCalled();
      expect(warns).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
      warns.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The hub meter and the public places left read the same division and must leave the same room. The oracle is the public register panel's
// own `remaining` (`publicRegistrationInfo`), never a figure typed here; the meter's room is what its pair shows (limit - count). Each scene
// is built so the two counts differ (registrations vs places held) and the wrong pairing gives a different room.
// ---------------------------------------------------------------------------------------------------------------------------------
describe.skipIf(!HAS_DB)("the hub meter leaves the room the public places left leaves", () => {
  async function both(s: Scene): Promise<{ shown: number | null; pair: string; remaining: number | null }> {
    const [rows, facts, [slugs]] = await Promise.all([
      fetchDivisionRows(s.auth, s.competitionId),
      noticeOf(s),
      sql<{ org: string; comp: string }[]>`select o.slug as org, c.slug as comp from competitions c join organizations o on o.id = c.org_id where c.id = ${s.competitionId}`,
    ]);
    const row = rows.find((r) => r.division_id === s.divisionId)!;
    const pair = pickMeterPair({ taken: row.taken, held: facts?.held ?? null, capacity: row.capacity, doorCap: facts?.doorCap ?? null });
    const info = await publicRegistrationInfo(slugs!.org, slugs!.comp);
    return {
      shown: pair.kind === "none" ? null : Math.max(0, pair.limit - pair.count),
      pair: pair.kind === "none" ? "none" : `${pair.kind} ${pair.count}/${pair.limit}`,
      remaining: info.divisions.find((d) => d.division_id === s.divisionId)!.remaining,
    };
  }

  it("every scene: the room the meter shows is the room the public sees, and the pair is the one this scene is about", async () => {
    let checked = 0;
    const check = async (name: string, s: Scene, wantPair: string, wantRoom: number) => {
      const got = await both(s);
      expect(got.pair, `${name}: the pair shown`).toBe(wantPair);
      expect(got.shown, `${name}: the room the meter shows`).toBe(wantRoom);
      expect(got.remaining, `${name}: the public places left`).toBe(wantRoom);
      checked++;
    };

    // A capacity may not exceed the plan's limit, so every capacity below is built from it: CAPACITY leaves 4 below Community's limit.
    const CAPACITY = CAP - 4;
    // A. A capacity under the limit, 8 registrations, 2 entrants added by hand (10 held): the capacity leaves 4 places, the limit 6.
    const a = await scene("football", "community");
    await capacityOf(a, CAPACITY);
    await confirmedWithEntrants(a, 8);
    await fill(a, 2);
    expect(await held(a.divisionId), "A premise: held differs from registrations").toBe(10);
    await check("A capacity binds", a, `registered 8/${CAPACITY}`, CAPACITY - 8);

    // B. Capacity at the plan's limit (a capacity may not exceed it), 6 registrations, the rest added by hand: held = the limit, so the
    //    plan leaves no room while the capacity still counts 26 free by registrations.
    const b = await scene("football", "community");
    await capacityOf(b, CAP);
    await confirmedWithEntrants(b, 6);
    await fill(b, CAP - 6);
    await check("B the plan's limit binds", b, `places ${CAP}/${CAP}`, 0);

    // C. No capacity, 10 added by hand: the plan's limit is the only one.
    const c = await scene("football", "community");
    await capacityOf(c, null); // registration open (the public panel lists only divisions with settings), no capacity
    await fill(c, 10);
    await check("C no capacity", c, `places 10/${CAP}`, CAP - 10);

    // D. A started division: the plan no longer judges it; the capacity (counted by registrations) is the only limit.
    const d = await scene("football", "community");
    await capacityOf(d, CAPACITY);
    await confirmedWithEntrants(d, 5);
    await fill(d, 5);
    await createStages(d.auth, d.divisionId, { seq: 1, kind: "league", name: "League", config: { legs: 1 }, progression: null } as never);
    await startDivision(d.auth, d.divisionId);
    await check("D started", d, `registered 5/${CAPACITY}`, CAPACITY - 5);

    // E. A tie in room: the capacity with 4 registrations leaves CAPACITY - 4; held is chosen so the plan's limit leaves the same (CAP - held = CAPACITY - taken).
    const e = await scene("football", "community");
    const taken = 4;
    const heldHere = CAP - (CAPACITY - taken);
    await capacityOf(e, CAPACITY);
    await confirmedWithEntrants(e, taken);
    await fill(e, heldHere - taken);
    expect(CAP - heldHere, "E premise: the two rooms are equal").toBe(CAPACITY - taken);
    await check("E a tie", e, `places ${heldHere}/${CAP}`, CAPACITY - taken);

    // F. On Pro (64) a capacity of 20 is the nearer line: the capacity alone, by registrations, with hand-added entrants beside them.
    const f = await scene("football", "pro");
    await capacityOf(f, 20);
    await confirmedWithEntrants(f, 10);
    await fill(f, 10);
    await check("F the capacity is nearer than Pro's figure", f, "registered 10/20", 10);

    // G. On Pro with no capacity, 40 added by hand: Pro's own figure is the only limit.
    const g = await scene("football", "pro");
    await capacityOf(g, null);
    await fill(g, 40);
    await check("G Pro's own figure", g, `places 40/${PRO_CAP}`, PRO_CAP - 40);

    expect(checked, "anti-vacuity: every scene was read").toBe(7);
  });
});
