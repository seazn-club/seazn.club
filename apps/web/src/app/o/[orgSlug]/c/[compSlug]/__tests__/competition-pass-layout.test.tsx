// The competition layout's one job (v3/07 §3, task 16): answer "does this org
// hold an Event Pass for the competition in the URL?" from the slugs alone, and
// hand the answer to the client subtree.
//
// The load-bearing case is the STAFF GRANT. `competition_passes` (V271) is five
// columns and `stripe_payment_intent` is NULLABLE, so a pass granted by support
// carries no intent and is still fully active. Presence is about the ROW
// EXISTING; a layout that filtered on the intent would re-sell a pass the org
// already owns, which is the exact failure this state exists to prevent.
//
// Real Postgres required; skipped without DATABASE_URL. Seeds are run-unique.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";

// The layout resolves the org's CURRENCY as well (v17 #294), and
// `preferredCurrency` reads `cookies()` / `headers()`. In production this runs
// inside a request; called directly from a test it throws "`cookies` was called
// outside a request scope". A minimal empty request scope is all it needs — and
// EMPTY is the case that matters here, because it makes the org's subscription
// currency the only thing that can decide the answer, which is exactly the
// precedence the assertions below rely on.
const requestHeaders = vi.hoisted(() => ({ acceptLanguage: null as string | null, locale: null as string | null }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => ({
    get: (k: string) => (k === "accept-language" ? requestHeaders.acceptLanguage : k === "x-seazn-locale" ? requestHeaders.locale : null),
  }),
}));

// Who is looking. The layout sends the pass's DATES only to a member of the organisation (the layout itself is not membership-gated), so the
// viewer is a switch: a member by default, which is what every case below that reads the line means, and `viewer.member = false` for the one
// that proves a stranger gets none. Only the two membership reads are replaced; everything else in `@/lib/auth` is the real module.
const viewer = vi.hoisted(() => ({ member: true as boolean, signedIn: true as boolean }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getCurrentUser: async () => (viewer.signedIn ? { id: "00000000-0000-4000-8000-000000000001" } : null),
  getOrgRole: async () => (viewer.member ? "owner" : null),
}));

// The plan table the layout reads for a held pass (`loadPricingMatrix`, to judge whether the pass is bigger than Pro): a switch to make that
// read fail, and nothing else in the module replaced. Off by default, so every other case reads the real table.
const matrixFault = vi.hoisted(() => ({ fail: false as boolean }));
vi.mock("@/lib/pricing-matrix-server", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/pricing-matrix-server")>();
  return {
    ...real,
    loadPricingMatrix: (...args: Parameters<typeof real.loadPricingMatrix>) =>
      matrixFault.fail ? Promise.reject(new Error("the plan table could not be read")) : real.loadPricingMatrix(...args),
  };
});

import { sql } from "@/lib/db";
import { PASS_ENDING_SOON_DAYS, PASS_SAFETY_STOP_DAYS, PASS_WINDOW_DAYS } from "@/lib/event-pass-window";
import { passLineText } from "@/lib/event-pass-dates";
import { PASS_KEYS, RETIRED_PASS_KEYS } from "@/lib/currency";
import { passBeatsPlan, type EntitlementRow } from "@/lib/pass-vs-plan";

/** The rungs the probe reported as sellable, as a LIST. The probe joins them
 *  with "+", so every substring assertion over that field is ambiguous in both
 *  directions — see the comment at the one call site that matters. */
const sellableOf = (html: string): string[] => {
  const m = /sellable:([a-z_+]+)/.exec(html);
  if (!m) throw new Error("the probe rendered no sellable field");
  return m[1] === "none" ? [] : m[1]!.split("+");
};
import { invalidateSlugCache } from "@/server/slug-resolve";
import {
  usePassActive,
  usePassCurrency,
  usePassGateState,
  usePassLine,
  usePassLockReason,
  usePassRung,
  usePassSellableRungs,
  useLimitStep,
} from "@/components/competition-pass-provider";
import CompetitionLayout from "../layout";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

function Probe() {
  return (
    <span id="p">
      {`pass:${usePassActive()} state:${usePassGateState()} rung:${usePassRung()} currency:${usePassCurrency()} reason:${usePassLockReason()} sellable:${usePassSellableRungs().join("+") || "none"} step:${useLimitStep()}`}
    </span>
  );
}

/** Render the layout exactly as Next would: `params` arrives as a PROMISE. */
async function renderLayout(orgSlug: string, compSlug: string): Promise<string> {
  const element = await CompetitionLayout({
    children: <Probe />,
    params: Promise.resolve({ orgSlug, compSlug }),
  });
  return renderToStaticMarkup(element);
}

interface Rig {
  orgId: string;
  orgSlug: string;
  compId: string;
  compSlug: string;
}

async function seed(): Promise<Rig> {
  const s = uniq();
  const orgSlug = "pass-layout-org-" + s;
  const compSlug = "pass-layout-cup-" + s;
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Pass Layout Org " + s}, ${orgSlug})
    returning id`;
  await sql`with _owner as (
      insert into users (email, display_name, email_verified)
      values ('seedowner-' || gen_random_uuid() || '@test.local', 'Seed Owner', true)
      returning id
    ),
    _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status)
      select coalesce(o.created_by, (select id from _owner)), 'community', 'active' from organizations o where o.id = ${orgId}
      returning id
    )
    update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
  const [{ id: compId }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug, visibility)
    values (${orgId}, ${"Pass Layout Cup " + s}, ${compSlug}, 'unlisted') returning id`;
  // The slug resolvers cache-through Redis; a fresh row under a run-unique slug
  // can only collide with itself, but clear it so a re-run never reads a miss
  // cached by an earlier failure.
  await invalidateSlugCache("org", null, orgSlug);
  await invalidateSlugCache("competition", orgId, compSlug);
  return { orgId, orgSlug, compId, compSlug };
}

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("competition layout provides Event Pass state", () => {
  it("is false for a competition with no pass", async () => {
    const rig = await seed();
    expect(await renderLayout(rig.orgSlug, rig.compSlug)).toContain("pass:false");
  });

  it("is true once a purchased pass exists", async () => {
    const rig = await seed();
    // RED without the layout: no provider mounts, usePassActive() falls back to
    // its `false` default, and Task 17's gate re-sells a pass already bought.
    await sql`insert into competition_passes (competition_id, org_id, stripe_payment_intent)
              values (${rig.compId}, ${rig.orgId}, ${"pi_" + uniq()})`;
    expect(await renderLayout(rig.orgSlug, rig.compSlug)).toContain("pass:true");
  });

  it("is true for a STAFF-GRANTED pass, whose stripe_payment_intent is null", async () => {
    const rig = await seed();
    await sql`insert into competition_passes (competition_id, org_id)
              values (${rig.compId}, ${rig.orgId})`;
    const [row] = await sql<{ stripe_payment_intent: string | null }[]>`
      select stripe_payment_intent from competition_passes
      where competition_id = ${rig.compId}`;
    // Guards the premise: if this column ever stops being nullable the case
    // below is no longer testing what its name claims.
    expect(row.stripe_payment_intent).toBeNull();
    expect(await renderLayout(rig.orgSlug, rig.compSlug)).toContain("pass:true");
  });

  it("is false when the pass belongs to a SIBLING competition in the same org", async () => {
    // A pass unlocks ONE competition. Resolving org-wide is the bug this whole
    // branch keeps re-fixing, so the layout has to be competition-scoped.
    const rig = await seed();
    const s = uniq();
    const otherSlug = "pass-layout-other-" + s;
    const [{ id: otherId }] = await sql<{ id: string }[]>`
      insert into competitions (org_id, name, slug, visibility)
      values (${rig.orgId}, ${"Other Cup " + s}, ${otherSlug}, 'unlisted') returning id`;
    await invalidateSlugCache("competition", rig.orgId, otherSlug);
    await sql`insert into competition_passes (competition_id, org_id)
              values (${rig.compId}, ${rig.orgId})`;

    expect(await renderLayout(rig.orgSlug, rig.compSlug)).toContain("pass:true");
    expect(await renderLayout(rig.orgSlug, otherSlug)).toContain("pass:false");
    expect(otherId).not.toBe(rig.compId);
  });

  // What a paid org is offered is a fact of the MATRIX, not of this file. The Event Pass (V577) lifts Pro's division cap and lowers its card
  // fee, so the pass beats Pro and an org on Pro may buy it for one competition (design section 4: the pass can be bought on top of Pro).
  // So the expected rungs are DERIVED here, from `plan_entitlements` and the same `passBeatsPlan` rule the checkout gate uses, never typed:
  // the rungs ON SALE that beat the org's resolved plan. `state:paid_plan` reads exactly when that list is empty, and `state:none` otherwise.
  //
  // The discriminator that keeps the cases worth having: an org the resolver read as COMMUNITY is offered the whole ladder on sale and reads
  // `state:none`, so a paid plan's differing list proves the resolver saw the plan and not an empty ladder. Enterprise is the control whose
  // list is empty.
  const rowsOf = (plan: string) =>
    sql<EntitlementRow[]>`select feature_key, bool_value, int_value from plan_entitlements where plan_key = ${plan}`;
  const rungsBeating = async (plan: string): Promise<string[]> => {
    const planRows = await rowsOf(plan);
    const out: string[] = [];
    for (const key of PASS_KEYS) if (passBeatsPlan(await rowsOf(key), planRows)) out.push(key);
    return out;
  };
  /** The layout's answer for an org on `plan`, held to the matrix: the rungs offered ARE the rungs that beat the plan, and the gate reads
   *  `paid_plan` only when there are none. Returns the expected list so a caller can pin a premise on it. */
  const expectOfferedRungsOf = async (html: string, plan: string): Promise<string[]> => {
    const expected = await rungsBeating(plan);
    expect(sellableOf(html), `the rungs offered to an org on ${plan}`).toEqual(expected);
    expect(html.includes("state:paid_plan"), `state:paid_plan reads only when nothing beats ${plan} (rungs: ${expected.join("+") || "none"})`).toBe(expected.length === 0);
    expect(html.includes("state:none"), `a plan the pass still improves reads state:none`).toBe(expected.length > 0);
    return expected;
  };
  it("offers a Pro org exactly the rungs on sale that beat Pro, and the matrix says there is at least one (the pass lifts Pro)", async () => {
    const premise = await rungsBeating("pro");
    // Pre-registered, not read back from the layout: if the matrix ever stops letting the pass beat Pro, this premise reds and the
    // cases below are asserting an empty ladder against an empty ladder.
    expect(premise.length, "premise: at least one rung on sale beats Pro").toBeGreaterThan(0);
    const rig = await seed();
    await sql`update subscriptions set plan_key = 'pro', status = 'active'
              where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    expect(html).toContain("pass:false");
    expect(await expectOfferedRungsOf(html, "pro")).toEqual(premise);
  });

  it("offers NOTHING to Enterprise, which really is a superset: the matrix has no rung that beats it", async () => {
    // The differential control: the Pro case above offers a rung, this one offers none, on the same code path. Enterprise caps nothing a rung
    // lifts, so no pass is for sale and the gate goes quiet exactly as it did before #327.
    expect(await rungsBeating("enterprise"), "premise: no rung on sale beats Enterprise").toEqual([]);
    const rig = await seed();
    await sql`update subscriptions set plan_key = 'enterprise', status = 'active'
              where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    expect(html).toContain("sellable:none");
    expect(html).toContain("state:paid_plan");
    await expectOfferedRungsOf(html, "enterprise");
  });

  it("reads a trialing org on the Pro matrix: the same rungs as a Pro org", async () => {
    // 'trialing' is in LIVE_SUBSCRIPTION_STATUSES and carries the Pro matrix, so it is offered what beats Pro and not the whole ladder.
    const rig = await seed();
    await sql`update subscriptions set plan_key = 'pro', status = 'trialing'
              where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    await expectOfferedRungsOf(html, "pro");
  });

  it("reads a STAFF-COMPED org whose comp has not lapsed on the Pro matrix, with no Stripe subscription at all", async () => {
    // A comp conveys the plan with no Stripe subscription, so anything testing stripe_subscription_id (hasLiveSubscription) would call this
    // org unpaid and offer it the whole ladder: the rungs offered must be those that beat Pro, as for any Pro org.
    const rig = await seed();
    await sql`update subscriptions
              set plan_key = 'pro', status = 'active', stripe_subscription_id = null,
                  comped_until = now() + interval '30 days'
              where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    await expectOfferedRungsOf(html, "pro");
  });

  it("reads past_due INSIDE the 14-day grace on the Pro matrix", async () => {
    const rig = await seed();
    await sql`update subscriptions
              set plan_key = 'pro', status = 'past_due', status_changed_at = now()
              where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    await expectOfferedRungsOf(html, "pro");
  });

  it("reports 'none' for a LAPSED comp — the pass genuinely lifts them again", async () => {
    // The other direction, and why this reads the resolver's plan rather than
    // subscriptions.plan_key raw: a lapsed comp resolves as community, so the
    // pass arm in lib/entitlements.ts fires for it and $29 buys real headroom.
    const rig = await seed();
    await sql`update subscriptions
              set plan_key = 'pro', status = 'active', stripe_subscription_id = null,
                  comped_until = now() - interval '1 day'
              where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    expect(await renderLayout(rig.orgSlug, rig.compSlug)).toContain("state:none");
  });

  it("reports 'none' for past_due BEYOND the grace window", async () => {
    const rig = await seed();
    await sql`update subscriptions
              set plan_key = 'pro', status = 'past_due',
                  status_changed_at = now() - interval '20 days'
              where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    expect(await renderLayout(rig.orgSlug, rig.compSlug)).toContain("state:none");
  });

  it("reports 'none' for an org with no subscriptions row at all", async () => {
    const rig = await seed();
    // V314: unlink the org from its group so the resolver's LEFT JOIN finds
    // nothing — the same "no subscription" state, now that org points at sub.
    await sql`update organizations set subscription_id = null where id = ${rig.orgId}`;
    expect(await renderLayout(rig.orgSlug, rig.compSlug)).toContain("state:none");
  });

  // Plan limits PR 4, D8 fix 1 (review I1): the step a plain-text refusal at a limit the pass lifts points at, through the REAL layout.
  // Pro holds 64 and the pass 128, so Pro's next step is the pass, never "raise your plan"; a pass held, or a plan nothing beats, is a
  // conversation. The expected steps are the owner's rule, written here, not read back from the hook.
  it("tells Community to raise the plan, Pro to buy the pass, and a held pass or Enterprise to talk to us", async () => {
    const setPlan = (rig: Rig, plan: string) =>
      sql`update subscriptions set plan_key = ${plan}, status = 'active' where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    const cases: [string, string, boolean, string][] = [
      ["community", "community", false, "upgrade"],
      ["pro", "pro", false, "pass"],
      ["enterprise", "enterprise", false, "contact"],
      ["community holding the pass", "community", true, "contact"],
      ["pro holding the pass", "pro", true, "contact"],
    ];
    expect((await rungsBeating("pro")).length, "premise: a rung beats Pro, so Pro is sellable a pass").toBeGreaterThan(0);
    // Premise, from the plan table itself: the pass holds more than Pro on both limits, which is what makes a held pass the end of the road.
    const cells = await sql<{ plan_key: string; feature_key: string; int_value: number | null }[]>`
      select plan_key, feature_key, int_value from plan_entitlements
      where plan_key in ('pro', 'event_pass') and feature_key in ('divisions.per_competition.max', 'entrants.per_division.max')`;
    expect(cells.length, "premise: both plans state both limits").toBe(4);
    for (const feature of ["divisions.per_competition.max", "entrants.per_division.max"]) {
      const at = (plan: string) => cells.find((c) => c.plan_key === plan && c.feature_key === feature)!.int_value!;
      expect(at("event_pass"), `premise: the pass holds more than Pro on ${feature}`).toBeGreaterThan(at("pro"));
    }
    const seen: string[] = [];
    for (const [name, plan, holdsPass, want] of cases) {
      const rig = await seed();
      await setPlan(rig, plan);
      if (holdsPass) await sql`insert into competition_passes (competition_id, org_id) values (${rig.compId}, ${rig.orgId})`;
      const html = await renderLayout(rig.orgSlug, rig.compSlug);
      expect(html, name).toContain(`step:${want}`);
      seen.push(want);
    }
    expect(new Set(seen), "anti-vacuity: all three steps were reached").toEqual(new Set(["upgrade", "pass", "contact"]));
  });

  // Plan limits PR 4, D8b (the D8 re-review's M-c). Whether a held pass is bigger than Pro is read from the plan table, only for a competition
  // that holds one. A table that cannot be read must fail CLOSED: the reader is sent to us, never to "Go Pro" - a held pass may well hold
  // more than Pro, and saying Pro is the step up from it is the one thing the answer may not do on a guess.
  it("fails CLOSED to 'contact' when the plan table cannot be read for a held pass, and only then", async () => {
    const stepOf = async (plan: string, holdsPass: boolean, fault: boolean): Promise<string> => {
      const rig = await seed();
      await sql`update subscriptions set plan_key = ${plan}, status = 'active' where id = (select subscription_id from organizations where id = ${rig.orgId})`;
      if (holdsPass) await sql`insert into competition_passes (competition_id, org_id) values (${rig.compId}, ${rig.orgId})`;
      matrixFault.fail = fault;
      try {
        const html = await renderLayout(rig.orgSlug, rig.compSlug);
        return /step:([a-z]+)/.exec(html)![1]!;
      } finally {
        matrixFault.fail = false;
      }
    };
    // The decision: a Community organisation holding a pass whose size cannot be read is told to talk to us, not to raise its plan.
    expect(await stepOf("community", true, true), "community, pass held, table unreadable").toBe("contact");
    // The controls, in both directions, so the answer is the fault's and not a layout that now says contact to everyone: the same org with a
    // readable table (the pass IS bigger than Pro, so contact as well - the real read), and the organisations that never read the table.
    expect(await stepOf("community", true, false), "community, pass held, table readable").toBe("contact");
    expect(await stepOf("community", false, true), "community, no pass: the table is not read, so the plan stays the step").toBe("upgrade");
    expect(await stepOf("pro", false, true), "pro, no pass: the table is not read, so the pass stays the step").toBe("pass");
    expect(await stepOf("pro", true, true), "pro, pass held, table unreadable").toBe("contact");
  });

  // The Pro organisation with NO pass to sell, through the real layout: a finished competition never sells one, so Pro's own step (the pass)
  // is gone with nothing beating it, and the answer is a conversation. The layout reads such an organisation as `paid_plan`; the gate and the
  // plain-text refusal agree on it only because it does (see upgrade-gate-limit-step-agreement.test.tsx).
  it("tells a Pro organisation with no pass to sell to talk to us, and never leaves a paid plan reading 'none' with an empty ladder", async () => {
    const premise = await rungsBeating("pro");
    expect(premise.length, "premise: a pass IS on sale to Pro on a live competition, so the closed row below differs from it").toBeGreaterThan(0);
    const grid: { plan: string; status: string; holdsPass: boolean }[] = [];
    for (const plan of ["community", "pro", "enterprise"]) for (const status of ["live", "completed"]) for (const holdsPass of [false, true]) grid.push({ plan, status, holdsPass });
    let paidChecked = 0;
    for (const { plan, status, holdsPass } of grid) {
      const rig = await seed();
      await sql`update subscriptions set plan_key = ${plan}, status = 'active' where id = (select subscription_id from organizations where id = ${rig.orgId})`;
      await sql`update competitions set status = ${status} where id = ${rig.compId}`;
      if (holdsPass) await sql`insert into competition_passes (competition_id, org_id) values (${rig.compId}, ${rig.orgId})`;
      const html = await renderLayout(rig.orgSlug, rig.compSlug);
      const label = `${plan}, ${status}${holdsPass ? ", pass held" : ""}`;
      if (plan === "pro" && !holdsPass && status === "completed") {
        expect(html, label).toContain("state:paid_plan");
        expect(html, label).toContain("sellable:none");
        expect(html, label).toContain("step:contact");
      }
      if (plan === "pro" && !holdsPass && status === "live") expect(html, label).toContain("step:pass");
      if (plan !== "community") {
        // A paid organisation never reads `none` beside an empty ladder: either something is on offer to it, or the plan covers it.
        const none = html.includes("state:none");
        expect(!none || sellableOf(html).length > 0, `${label}: state:none needs a rung on offer`).toBe(true);
        paidChecked++;
      }
    }
    expect(paidChecked, "anti-vacuity: the paid half of the grid").toBe(grid.filter((g) => g.plan !== "community").length);
  });

  it("prefers the plan over a pass the org bought before upgrading", async () => {
    const rig = await seed();
    await sql`insert into competition_passes (competition_id, org_id)
              values (${rig.compId}, ${rig.orgId})`;
    await sql`update subscriptions set plan_key = 'enterprise', status = 'active'
              where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    // The row is still reported honestly; the gate state is not.
    expect(html).toContain("pass:true");
    expect(html).toContain("state:paid_plan");
  });

  // v17 gap #301. The layout's pass read was `select pass_key ... limit 1` —
  // row existence and nothing else — so a pass the resolver had ALREADY
  // stopped honouring reached every island underneath looking exactly like a
  // live one. The ends are the design's (2026-12-06 §4).
  const passed = async (rig: Rig, bought: string, started: string | null) =>
    void (await sql`
      insert into competition_passes (competition_id, org_id, purchased_at, clock_started_at)
      values (${rig.compId}, ${rig.orgId}, now() - ${bought}::interval, now() - ${started}::interval)`);

  it.each([
    ["31 days after its first match", "40 days", "31 days"],
    ["91 days after it was bought, never played", "91 days", null],
  ])("is 'ended' %s, and says it expired", async (_label, bought, started) => {
    const rig = await seed();
    await passed(rig, bought, started);
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    // The ROW is still reported honestly — the org did buy a pass, and it is
    // never re-sold. Only the gate state changes.
    expect(html).toContain("pass:true");
    expect(html).toContain("state:ended");
    expect(html).toContain("reason:expired");
  });

  it.each([
    ["live, long past its end date", "live", "2020-01-01"],
    ["live, with no end date at all", "live", null],
    ["completed", "completed", "2020-01-01"],
    ["archived", "archived", null],
  ])("stays 'held' while the pass applies on a competition that is %s", async (_label, status, endsOn) => {
    const rig = await seed();
    await passed(rig, "40 days", "29 days");
    await sql`update competitions set status = ${status}, ends_on = ${endsOn} where id = ${rig.compId}`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    expect(html).toContain("state:held");
    expect(html).toContain("reason:null");
  });

  it("prefers 'paid_plan' over an ended pass", async () => {
    const rig = await seed();
    await passed(rig, "91 days", null);
    await sql`update subscriptions set plan_key = 'pro', status = 'active'
              where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    expect(await renderLayout(rig.orgSlug, rig.compSlug)).toContain("state:paid_plan");
  });

  // #376. The whole defect in one case: the read INNER-joined `competitions`
  // through `competition_passes`, so a competition that had never been sold a
  // pass produced NO ROW — `status` was never fetched and
  // `passLockReason` could not be called even in principle. The reason came
  // back null for every unsold competition on the product, whatever its status,
  // and the gate then offered a $29 checkout the route answers with 410 Gone.
  it("reports a lock for a competition that never held a pass (#376 regression)", async () => {
    const rig = await seed();
    await sql`update competitions set status = 'archived' where id = ${rig.compId}`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    // The assertion that was impossible before the LEFT JOIN: a lock reason
    // standing beside a null pass key.
    expect(html).toContain("reason:terminal");
    expect(html).toContain("pass:false");
    expect(html).toContain("rung:null");
    expect(html).toContain("state:closed");
    // Nothing is for sale past the line, so the rung column may not advertise
    // one. Before #376 this read the whole ladder.
    expect(html).toContain("sellable:none");
  });

  it("reports the same lock for a COMPLETED competition with no pass", async () => {
    // The terminal arm an organiser actually reaches — finishing a competition
    // writes 'completed', and nobody has to archive anything for the offer to
    // become a refusal.
    const rig = await seed();
    await sql`update competitions set status = 'completed' where id = ${rig.compId}`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    expect(html).toContain("reason:terminal");
    expect(html).toContain("state:closed");
    expect(html).toContain("sellable:none");
  });

  it("keeps the sale open on an unsold competition long past its end date", async () => {
    // A stale date on an event still being played: the checkout takes the sale, so the offer stands.
    const rig = await seed();
    await sql`update competitions set status = 'live', ends_on = '2020-01-01' where id = ${rig.compId}`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    expect(html).toContain("pass:false");
    expect(html).toContain("reason:null");
    expect(html).toContain("state:none");
    expect(sellableOf(html)).toEqual([...PASS_KEYS]);
  });

  it("still reports no lock for a live competition with no pass", async () => {
    // The control arm for the closed cases above. Without it they would still pass if
    // the layout simply declared every unsold competition closed, which would
    // silence the $29 offer across the entire product.
    const rig = await seed();
    await sql`update competitions set status = 'live', ends_on = null
              where id = ${rig.compId}`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    expect(html).toContain("reason:null");
    expect(html).toContain("state:none");
    // The rungs ON SALE, enumerated from the authority — the whole ladder used
    // to be here (`event_pass+event_pass_l`), and reading the authority instead
    // of a literal is what moves this line the day a rung goes back on sale.
    //
    // EXTRACTED and compared whole, never `toContain`: the probe prints the
    // rungs joined with "+", so `toContain("sellable:event_pass")` is satisfied
    // by "sellable:event_pass+event_pass_l" — the exact string this assertion
    // exists to reject — and `not.toContain("sellable:event_pass_l")` is
    // satisfied by it too, because the retired rung is not at the start of the
    // list. Both halves would have passed on the unfixed page.
    expect(sellableOf(html)).toEqual([...PASS_KEYS]);
    for (const retired of RETIRED_PASS_KEYS) expect(sellableOf(html)).not.toContain(retired);
    expect(RETIRED_PASS_KEYS.length, "anti-vacuity: there is a retired rung to keep out").toBeGreaterThan(0);
  });

  it("prefers 'paid_plan' over a closed competition with no pass", async () => {
    // The plan still wins over everything: an Enterprise org's gate was closed by
    // its PLAN's ceiling, and `closed` would name the wrong limit.
    const rig = await seed();
    await sql`update competitions set status = 'completed' where id = ${rig.compId}`;
    await sql`update subscriptions set plan_key = 'enterprise', status = 'active'
              where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    expect(html).toContain("pass:false");
    expect(html).toContain("state:paid_plan");
  });

  it("is false — and still renders children — for an unresolvable slug", async () => {
    // The child page owns the 404 / rename redirect. The layout must not
    // pre-empt it, and must not throw on the way past.
    const rig = await seed();
    const html = await renderLayout(rig.orgSlug, "no-such-competition-" + uniq());
    expect(html).toContain("pass:false");
    expect(html).toContain("<span");
  });
});

// v17 #294. The layout is the ONLY place that can answer either of these:
// `pass_key` is a column, and `preferredCurrency` reads the org's subscription,
// a cookie and a header. Every client island under it was guessing — the
// paywall in hardcoded usd, the held signals in the product FAMILY's name.
describe.skipIf(!HAS_DB)("competition layout provides the rung and the currency", () => {
  it("carries null for a competition with no pass", async () => {
    const rig = await seed();
    expect(await renderLayout(rig.orgSlug, rig.compSlug)).toContain("rung:null");
  });

  it("carries the rung the competition actually holds, and null where it holds none", async () => {
    // Both arms and two separate competitions: a layout that answered the rung to everything would pass the held arm alone.
    let checked = 0;
    for (const rung of PASS_KEYS) {
      const held = await seed();
      await sql`insert into competition_passes (competition_id, org_id, pass_key)
                values (${held.compId}, ${held.orgId}, ${rung})`;
      expect(await renderLayout(held.orgSlug, held.compSlug), rung).toContain(`rung:${rung}`);
      const bare = await seed();
      expect(await renderLayout(bare.orgSlug, bare.compSlug), `${rung}: a competition with no pass`).toContain("rung:null");
      checked++;
    }
    expect(checked, "anti-vacuity: a rung was checked").toBeGreaterThan(0);
  });

  it("reports the one pass for a row that still names the retired larger rung", async () => {
    // A row the old app wrote between the migration and the deploy can name the retired rung (the migration repoints rows that
    // exist when it runs). The layout answers with the rung that is sold, so no island below it sees a key it cannot name.
    const rig = await seed();
    await sql`insert into competition_passes (competition_id, org_id, pass_key)
              values (${rig.compId}, ${rig.orgId}, ${RETIRED_PASS_KEYS[0]})`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    expect(html).toContain("pass:true");
    expect(html).toContain("rung:event_pass");
    expect(html).not.toContain("rung:event_pass_l");
  });

  it("keeps reporting the rung under a paid plan", async () => {
    // usePassRung answers the ROW's question, like usePassActive. The
    // "should we advertise it" precedence stays in usePassGateState.
    const rig = await seed();
    await sql`insert into competition_passes (competition_id, org_id, pass_key)
              values (${rig.compId}, ${rig.orgId}, 'event_pass')`;
    await sql`update subscriptions set plan_key = 'pro', status = 'active'
              where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    const html = await renderLayout(rig.orgSlug, rig.compSlug);
    expect(html).toContain("state:paid_plan");
    expect(html).toContain("rung:event_pass");
  });

  it("resolves the currency from the org's own subscription", async () => {
    // The precedence `preferredCurrency` defines: a live subscription currency
    // beats the switcher cookie and the header guess, because a renewal never
    // switches currency. With the jar and the header empty, this is the only
    // input — so a layout that shipped a constant would fail here.
    const rig = await seed();
    await sql`update subscriptions set currency = 'gbp'
              where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    expect(await renderLayout(rig.orgSlug, rig.compSlug)).toContain("currency:gbp");
  });

  it("falls back to usd when the org has nothing to resolve from", async () => {
    // Today's behaviour for every org without a currency on file — and what
    // the paywall hardcoded for ALL of them before this change.
    const rig = await seed();
    expect(await renderLayout(rig.orgSlug, rig.compSlug)).toContain("currency:usd");
  });
});

// Plan C2b. The layout finishes the pass's dates on the server, in the viewer's language and the ORGANISATION's zone, and the provider hands
// the line down as plain data. The instants are forged far ahead (2031) or far back (2021), so the database's own clock fixes each state by
// the row alone; the app's clock is the one these cases move, to land on the boundary of the last days.
describe.skipIf(!HAS_DB)("competition layout provides the pass's dates", () => {
  const DAY = 24 * 3_600_000;
  function LineProbe() {
    const line = usePassLine();
    return <span id="l">{line === null ? "line:null" : `line:${line.phase}|soon:${line.soon}|${passLineText(line)}|strong:${line.segments.filter((s) => s.strong).map((s) => s.text).join("/")}`}</span>;
  }
  async function lineOf(rig: Rig, locale: string | null = null): Promise<string> {
    requestHeaders.locale = locale;
    try {
      const element = await CompetitionLayout({ children: <LineProbe />, params: Promise.resolve({ orgSlug: rig.orgSlug, compSlug: rig.compSlug }) });
      return /line:[^<]*/.exec(renderToStaticMarkup(element))![0].replace(/&amp;/g, "&");
    } finally {
      requestHeaders.locale = null;
    }
  }
  const forge = (rig: Rig, purchased: string, clock: string | null, stop: string | null = null) =>
    sql`insert into competition_passes (competition_id, org_id, purchased_at, clock_started_at, safety_stop_at)
        values (${rig.compId}, ${rig.orgId}, ${purchased}::timestamptz, ${clock}::timestamptz, ${stop}::timestamptz)`;

  afterAll(() => {
    vi.useRealTimers();
  });

  it("has no line for a competition that holds no pass", async () => {
    const rig = await seed();
    expect(await lineOf(rig)).toBe("line:null");
  });

  it("waiting: the latest end is the stop, which is the purchase plus the safety stop", async () => {
    const rig = await seed();
    const bought = new Date("2031-03-01T09:30:00.000Z");
    await forge(rig, bought.toISOString(), null, new Date(bought.getTime() + PASS_SAFETY_STOP_DAYS * DAY).toISOString());
    // 1 Mar 2031 + 90 days = 30 May 2031. The expected day is worked out from the figure, never read back from the layout.
    expect(await lineOf(rig)).toBe(
      `line:waiting|soon:false|Your ${PASS_WINDOW_DAYS} days start at the first match. The pass ends 30 May 2031 at the latest.|strong:Your ${PASS_WINDOW_DAYS} days start at the first match.`,
    );
  });

  it("running: the first match plus the window, with the time, in the organisation's zone", async () => {
    const rig = await seed();
    await sql`update organizations set timezone = 'Pacific/Auckland' where id = ${rig.orgId}`;
    const first = new Date("2031-03-05T10:05:00.000Z");
    await forge(rig, "2031-03-01T09:30:00.000Z", first.toISOString(), new Date(Date.parse("2031-03-01T09:30:00.000Z") + PASS_SAFETY_STOP_DAYS * DAY).toISOString());
    // 5 Mar 10:05 UTC + 30 days = 4 Apr 10:05 UTC, which is 23:05 in Auckland (NZDT, +13, until the first Sunday of April).
    expect(await lineOf(rig)).toBe("line:running|soon:false|Ends 4 Apr 2031, 23:05|strong:4 Apr 2031, 23:05");
    await sql`update organizations set timezone = 'UTC' where id = ${rig.orgId}`;
    expect(await lineOf(rig)).toBe("line:running|soon:false|Ends 4 Apr 2031, 10:05|strong:4 Apr 2031, 10:05");
  });

  it("the stop can come before the window: a first match late in the 90 days ends at the stop", async () => {
    const rig = await seed();
    const bought = Date.parse("2031-03-01T09:30:00.000Z");
    const stop = bought + PASS_SAFETY_STOP_DAYS * DAY;
    const late = new Date(stop - 10 * DAY);
    await forge(rig, new Date(bought).toISOString(), late.toISOString(), new Date(stop).toISOString());
    expect(await lineOf(rig)).toBe("line:running|soon:false|Ends 30 May 2031, 09:30|strong:30 May 2031, 09:30");
  });

  it("the last days begin exactly PASS_ENDING_SOON_DAYS before the end, by the app's clock", async () => {
    const rig = await seed();
    const first = new Date("2031-03-05T10:05:00.000Z");
    await forge(rig, "2031-03-01T09:30:00.000Z", first.toISOString(), new Date(Date.parse("2031-03-01T09:30:00.000Z") + PASS_SAFETY_STOP_DAYS * DAY).toISOString());
    const ends = first.getTime() + PASS_WINDOW_DAYS * DAY;
    const seen: Record<string, string> = {};
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      for (const [name, before] of [["a millisecond too early", PASS_ENDING_SOON_DAYS * DAY + 1], ["on the boundary", PASS_ENDING_SOON_DAYS * DAY], ["a day before", DAY]] as const) {
        vi.setSystemTime(new Date(ends - before));
        seen[name] = (await lineOf(rig)).split("|")[1]!;
      }
    } finally {
      vi.useRealTimers();
    }
    expect(seen).toEqual({ "a millisecond too early": "soon:false", "on the boundary": "soon:true", "a day before": "soon:true" });
  });

  it("ended: says when it ended, in the viewer's language", async () => {
    const rig = await seed();
    await forge(rig, "2021-03-01T09:30:00.000Z", "2021-03-05T10:05:00.000Z", "2021-05-30T09:30:00.000Z");
    // The 30 days end on 4 Apr 2021, ahead of the stop.
    expect(await lineOf(rig)).toBe("line:ended|soon:false|Nothing is deleted. The pass ended on 4 Apr 2021, so your plan’s limits apply again.|strong:");
    const es = await lineOf(rig, "es");
    expect(es).toContain("4 abr 2021");
    expect(es).not.toContain("Nothing is deleted");
  });

  it("a pass held under a paid plan still gets its line: the line is the pass's own fact", async () => {
    const rig = await seed();
    await forge(rig, "2031-03-01T09:30:00.000Z", null, "2031-05-30T09:30:00.000Z");
    await sql`update subscriptions set plan_key = 'pro', status = 'active'
              where id = (select subscription_id from organizations where id = ${rig.orgId})`;
    expect(await lineOf(rig)).toContain("line:waiting");
  });

  it("another organisation's competition under this organisation's slug is nobody's line: the lookup is by organisation first", async () => {
    const mine = await seed();
    const theirs = await seed();
    await forge(theirs, "2031-03-01T09:30:00.000Z", null, "2031-05-30T09:30:00.000Z");
    // theirs.compSlug exists only under theirs.orgSlug: asked through mine, the competition does not resolve and nothing is read.
    const element = await CompetitionLayout({ children: <LineProbe />, params: Promise.resolve({ orgSlug: mine.orgSlug, compSlug: theirs.compSlug }) });
    expect(renderToStaticMarkup(element)).toContain("line:null");
  });
});

// Review I3. The layout is not membership-gated (it lets an accepted official's deep link through), so whatever it provides rides the page
// payload to somebody the page below will 404. The pass's DATES are finished text about a competition's money, and go to members only. The
// pass's own presence, its rung and the paywall's facts are what the layout always carried, and are untouched.
describe.skipIf(!HAS_DB)("competition layout sends the pass's dates to members only", () => {
  const DAY = 24 * 3_600_000;
  function Both() {
    const line = usePassLine();
    return <span id="b">{`pass:${usePassActive()} state:${usePassGateState()} line:${line === null ? "null" : line.phase}`}</span>;
  }
  async function viewAs(rig: Rig, who: { member: boolean; signedIn?: boolean }): Promise<string> {
    viewer.member = who.member;
    viewer.signedIn = who.signedIn ?? true;
    try {
      const element = await CompetitionLayout({ children: <Both />, params: Promise.resolve({ orgSlug: rig.orgSlug, compSlug: rig.compSlug }) });
      return /pass:[^<]*/.exec(renderToStaticMarkup(element))![0];
    } finally {
      viewer.member = true;
      viewer.signedIn = true;
    }
  }
  const held = (rig: Rig) =>
    sql`insert into competition_passes (competition_id, org_id, purchased_at, clock_started_at, safety_stop_at)
        values (${rig.compId}, ${rig.orgId}, now() - interval '3 days', null, now() + ${PASS_SAFETY_STOP_DAYS - 3} * interval '1 day')`;

  it("a member of the organisation gets the line", async () => {
    const rig = await seed();
    await held(rig);
    expect(await viewAs(rig, { member: true })).toBe("pass:true state:held line:waiting");
  });

  it("someone who is not a member gets NO line, though the pass facts the layout always carried are all there", async () => {
    const rig = await seed();
    await held(rig);
    expect(await viewAs(rig, { member: false })).toBe("pass:true state:held line:null");
  });

  it("nobody signed in gets no line either", async () => {
    const rig = await seed();
    await held(rig);
    expect(await viewAs(rig, { member: true, signedIn: false })).toBe("pass:true state:held line:null");
  });

  it("anti-vacuity: the three viewers are told apart by the one thing that differs between them", async () => {
    const rig = await seed();
    await held(rig);
    const seen = new Set([
      await viewAs(rig, { member: true }),
      await viewAs(rig, { member: false }),
      await viewAs(rig, { member: true, signedIn: false }),
    ]);
    expect([...seen].sort()).toEqual(["pass:true state:held line:null", "pass:true state:held line:waiting"]);
    expect(DAY).toBeGreaterThan(0);
  });
});
