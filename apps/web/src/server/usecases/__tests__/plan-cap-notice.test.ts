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
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import { planFiniteInt } from "@/lib/__tests__/_plan-catalogue";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { formatMaxEntrants } from "@/lib/format-max-entrants";
import { DEPARTED_STATUS_KEYS } from "@/lib/departed-status-keys";
import { ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION as ONLINE_MAX } from "@/lib/online-chess-cap";
import { SPOT_HOLDERS } from "@/lib/registration-status";
import type { ViewerPlan } from "@/lib/viewer-plan";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createStages } from "../stages";
import { startDivision } from "../schedule";
import { ENTRANT_CAP_KEY } from "../entrant-plan-cap";
import { planCapNoticesFor } from "../plan-cap-notice";
import { putRegistrationSettings } from "../registrations";
import { seedOwner } from "./_external-play-seed";
import { SETTINGS_BASE, seedRegistration } from "./_registration-fixtures";

const HAS_DB = !!process.env.DATABASE_URL;
const FEE_KEY = "registration.fee_bps";

let CAP = 0;
let COMMUNITY_BPS = 0;
let PRO_BPS = 0;
beforeAll(async () => {
  if (!HAS_DB) return;
  CAP = await planFiniteInt(sql, "community", ENTRANT_CAP_KEY);
  COMMUNITY_BPS = await planFiniteInt(sql, "community", FEE_KEY);
  PRO_BPS = await planFiniteInt(sql, "pro", FEE_KEY);
  expect(CAP, "premise: Community's limit leaves a near band under it").toBeGreaterThan(4);
  expect(COMMUNITY_BPS, "premise: Pro's card rate is below Community's, so an upgrade has a saving to tell").toBeGreaterThan(PRO_BPS);
});
afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

type Sport = "football" | "chess";
const SPORTS: readonly Sport[] = ["football", "chess"];
const KIND: Record<Sport, "team" | "individual"> = { football: "team", chess: "individual" };

interface Scene { auth: AuthCtx; competitionId: string; divisionId: string; sport: Sport; plan: ViewerPlan; online: boolean }

/** A fresh organisation on `plan`, one competition, one division. `online`: a chess division that plays online (its package opens at the smallest size). */
async function scene(sport: Sport, plan: "community" | "pro", opts: { online?: boolean } = {}): Promise<Scene> {
  const auth = await seedOwner(); // a Pro organisation, with the boardgame sport seeded
  if (plan === "community") await setOrgPlan(auth.orgId, "community");
  await invalidateOrgEntitlements(auth.orgId);
  const competition = await createCompetition(auth, { name: "Notice Cup " + randomUUID().slice(0, 6), visibility: "public", branding: {}, starts_on: "2030-11-01", ends_on: "2030-11-02" });
  const division =
    sport === "football"
      ? await createDivision(auth, competition.id, { name: "Open", slug: "open", sport_key: "football", variant_key: "11-a-side", config: {} } as never)
      : await createDivision(auth, competition.id, {
          name: "Open", slug: "open", sport_key: "boardgame", variant_key: "classical",
          config: { variant: "classical", ...(opts.online ? { onlinePlay: "lichess" } : {}), clock: { base: 600, increment: 5 } },
        } as never);
  expect(await getLimit(auth.orgId, ENTRANT_CAP_KEY, competition.id), `premise: ${plan} reads back its limit`).toBe(plan === "community" ? CAP : null);
  return { auth, competitionId: competition.id, divisionId: division.id, sport, plan, online: opts.online === true };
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
    expect(upgraded?.notice.limit, "no plan limit now, and no format yet: no limit line").toEqual({ kind: "none" });
    expect(upgraded?.notice.waiting, "room again, people still waiting").toEqual({ kind: "room", waiting: 3 });
    expect(upgraded?.doorCap).toBeNull();
  });

  it("nobody waiting: neither line, on Pro as on Community", async () => {
    const s = await scene("football", "pro");
    await fill(s, 10);
    expect((await noticeOf(s))?.notice).toEqual({ limit: { kind: "none" }, waiting: { kind: "none" } });
  });
});

describe.skipIf(!HAS_DB)("no plan limit (Pro): the format's maximum, with no upgrade", () => {
  it("a league's maximum, near / at / over, read from the stage's own declaration", async () => {
    const s = await scene("football", "pro");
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

  it("no stage yet means no format and so no maximum: no line however many are held (americano and ladder, which have none, read the same in the pure model)", async () => {
    const s = await scene("football", "pro");
    const [stages] = await sql<{ n: number }[]>`select count(*)::int as n from stages where division_id = ${s.divisionId}`;
    expect(stages!.n, "premise: the division has no stage").toBe(0);
    await fill(s, 500);
    expect((await noticeOf(s))?.notice.limit.kind).toBe("none");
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

describe.skipIf(!HAS_DB)("a limit that is not the plan's figure is the division's limit", () => {
  it("a staff limit on a Community organisation: its own kinds, nothing offered", async () => {
    const s = await scene("football", "community");
    const special = CAP + 8;
    await sql`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason) values (${s.auth.orgId}, ${ENTRANT_CAP_KEY}, ${special}, 'test - plan cap notice')`;
    await invalidateOrgEntitlements(s.auth.orgId);
    expect(await getLimit(s.auth.orgId, ENTRANT_CAP_KEY, s.competitionId), "premise: the staff limit is in force").toBe(special);
    await fill(s, special - 1);
    expect((await noticeOf(s))?.notice.limit).toEqual({ kind: "specialNear", held: special - 1, cap: special });
    await fill(s, 1);
    expect((await noticeOf(s))?.notice.limit).toEqual({ kind: "specialAt", cap: special, waiting: 0 });
  });
});

describe.skipIf(!HAS_DB)("online chess: the doors' three lines", () => {
  const setSize = async (divisionId: string, size: number) => {
    const moved = await sql`update division_online_packages set size = ${size} where division_id = ${divisionId} and refunded_at is null returning id`;
    expect(moved.length, "premise: the division has its one live package").toBe(1);
  };

  it("the bought size binds: no plan line (the size prompt already exists)", async () => {
    const s = await scene("chess", "community", { online: true });
    const [{ size }] = await sql<{ size: number }[]>`select size from division_online_packages where division_id = ${s.divisionId} and refunded_at is null`;
    expect(size, "premise: a new online division opens below Community's limit").toBeLessThan(CAP);
    await fill(s, size);
    const facts = await noticeOf(s);
    expect(facts?.notice.limit, "at the size: the size's own prompt speaks, not the plan").toEqual({ kind: "none" });
    expect(facts?.doorCap).toBe(size);
  });

  it("the plan binds (size above it): the plan's line, and Pro reaches the online maximum", async () => {
    const s = await scene("chess", "community", { online: true });
    await setSize(s.divisionId, 64); // a ladder size above Community's limit
    await fill(s, CAP - 1);
    const facts = await noticeOf(s);
    expect(facts?.notice.limit).toMatchObject({ kind: "near", cap: CAP, max: ONLINE_MAX });
  });

  it("the online maximum binds (Pro, size 256): the maximum is said, nothing is offered", async () => {
    const s = await scene("chess", "pro", { online: true });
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
    const charged = 4;
    const s = await feeScene(charged);
    for (let i = 0; i < 3; i++) {
      await seedRegistration(s.competitionId, s.divisionId, { fee_cents: FEE, currency: "gbp", payment_method: "stripe" }, { status: "pending", displayName: `Unpaid ${i}` });
    }
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from registrations where division_id = ${s.divisionId} and charged_at is not null`;
    expect(n, "premise: only the four were charged").toBe(charged);
    const want = Math.round((FEE * (CAP - charged) * (COMMUNITY_BPS - PRO_BPS)) / 10_000);
    const ifAllCounted = Math.round((FEE * (CAP - charged - 3) * (COMMUNITY_BPS - PRO_BPS)) / 10_000);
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
    expect(await getLimit(s.auth.orgId, ENTRANT_CAP_KEY, s.competitionId), "premise: the pass lifts the limit").toBeNull();
    expect((await noticeOf(s))?.notice.limit.kind).toBe("none");
  });
});
