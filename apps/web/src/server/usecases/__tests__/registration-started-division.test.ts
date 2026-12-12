// P0 (2026-12-12): sign-ups open on a division that has already started. Driven through the real producers and consumers on a
// real database: the organiser's settings save, the public panel read, the public submit, the card webhook's confirmation and
// the status page's own read model and view-model. Nothing here is typed in from the code under test: each expected answer is
// the rulebook's late-entry row (X-CU-8 a table arrival waits for "Add to the table"; X-LE-10 a knockout arrival waits for
// the organiser; X-SW-13 a Swiss arrival joins by itself, or after the last round) or the row the database ends up holding.
//
// One sport (generic): which late-entry answer applies depends on the stage kind, never on the sport (lib/open-entry-stages.ts);
// the sport sweep of the table arrival itself is table-late-arrival.test.ts's.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import type { AuthCtx } from "@/server/api-v1/auth";
import { cartHeadline, parkedNotice, whatHappensNext } from "@/app/(public)/live/[orgSlug]/[competitionSlug]/register/status/view-model";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import {
  getRegistrationSettings,
  groupById,
  handleRegistrationCheckoutCompleted,
  publicRegistrationInfo,
  putRegistrationSettings,
  withdrawRegistrationPublic,
} from "../registrations";
import { submitRegistrationGroup } from "../registration-submit";
import { placeWaitingLateEntrant } from "../roundrobin-late-entry";
import { startDivision } from "../schedule";
import { createStages, generateStageFixtures } from "../stages";
import { fakeSession } from "./_registration-fixtures";
import { seedOrg } from "./_seed";

// No network on these paths: a Stripe call is a failure (the webhook is fed its session), and mail never leaves.
const getStripeMock = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("this suite makes no Stripe call");
  }),
);
vi.mock("@/lib/stripe", async (io) => ({ ...(await io<typeof import("@/lib/stripe")>()), getStripe: getStripeMock }));
vi.mock("@/server/email-outbox/transport", () => ({ deliver: vi.fn(async () => ({ providerId: `test-${randomUUID()}` })) }));

const HAS_DB = !!process.env.DATABASE_URL;
const FEE = 500;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

type Kind = "league" | "group" | "knockout" | "swiss";

interface Rig {
  auth: AuthCtx;
  orgSlug: string;
  compSlug: string;
  competitionId: string;
  divisionId: string;
  stageId: string;
}

/** A public competition, one generic team division with four seeded teams and one root stage of `kind`; `start` presses the
 *  division's Start. Registration is not configured: each test saves its own settings. */
async function rig(kind: Kind, opts: { start: boolean; rounds?: number; fed?: boolean; paired?: boolean }): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const [org] = await sql<{ slug: string }[]>`select slug from organizations where id = ${auth.orgId}`;
  await sql`update organizations set stripe_charges_enabled = true, stripe_account_id = ${"acct_" + randomUUID().slice(0, 8)}
             where id = ${auth.orgId}`;
  const comp = await createCompetition(auth, {
    name: "Late " + randomUUID().slice(0, 6),
    visibility: "public",
    branding: {},
    starts_on: "2030-12-20",
    ends_on: "2030-12-22",
  });
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + randomUUID().slice(0, 6),
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  await createEntrants(
    auth,
    division.id,
    Array.from({ length: 4 }, (_, i) => ({ kind: "team" as const, display_name: `Seeded ${i + 1}`, seed: i + 1, members: [] })),
  );
  const [stage] = await createStages(auth, division.id, {
    seq: 1,
    kind,
    name: "Stage one",
    config: kind === "swiss" ? { rounds: opts.rounds ?? 3 } : kind === "group" ? { legs: 1, pools: { count: 2 } } : kind === "league" ? { legs: 1 } : {},
    progression: null,
  });
  if (opts.fed) {
    await createStages(auth, division.id, {
      seq: 2,
      kind: "knockout",
      name: "Finals",
      config: {},
      progression: { sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 2 }] }], placement: "rank_order", timing: "on_complete" },
    });
  }
  if (opts.start) await startDivision(auth, division.id);
  // Start leaves a Swiss's round 1 unseated: the organiser's Pair seats it, and only then has a round gone by.
  if (opts.paired) await generateStageFixtures(auth, stage!.id);
  return { auth, orgSlug: org!.slug, compSlug: comp.slug, competitionId: comp.id, divisionId: division.id, stageId: stage!.id };
}

const settingsBody = (over: Record<string, unknown> = {}) => ({
  enabled: true,
  entrant_kind: "team" as const,
  fee_cents: FEE,
  payment_method: "stripe" as const,
  form_fields: [],
  ...over,
});

async function submit(r: Rig, team: string) {
  return submitRegistrationGroup(
    { orgSlug: r.orgSlug, compSlug: r.compSlug },
    {
      contact: { name: "A Parent", email: `parent-${randomUUID().slice(0, 8)}@test.local` },
      privacy_consent: true,
      entries: [{ division_id: r.divisionId, entrant_kind: "team", team_name: team, players: [{ full_name: `${team} Player` }], answers: {} }],
    },
  );
}

/** A real sign-up, then the card webhook's own confirmation (which materialises the entrant). */
async function signUpAndPay(r: Rig, team: string) {
  const submitted = await submit(r, team);
  const regId = submitted.entries[0]!.registration_id;
  await handleRegistrationCheckoutCompleted(fakeSession(regId, FEE));
  return { ...submitted, regId };
}

const divisionPanel = async (r: Rig) => (await publicRegistrationInfo(r.orgSlug, r.compSlug)).divisions[0]!;

async function refusal(p: Promise<unknown>): Promise<HttpError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "expected a refusal").toBeInstanceOf(HttpError);
  return err as HttpError;
}

describe.skipIf(!HAS_DB)("sign-ups on a division that has already started (P0)", () => {
  it("the organiser's save is told how late sign-ups join, per format, and is never blocked while the format can take them", async () => {
    const cases: [Kind, "table" | "knockout" | "swiss"][] = [
      ["league", "table"],
      ["group", "table"],
      ["knockout", "knockout"],
      ["swiss", "swiss"],
    ];
    let checked = 0;
    for (const [kind, mode] of cases) {
      const before = await rig(kind, { start: false });
      expect((await getRegistrationSettings(before.auth, before.divisionId)).late_entry, `${kind} before Start`).toBeNull();
      expect((await putRegistrationSettings(before.auth, before.divisionId, settingsBody())).late_entry, `${kind} save before Start`).toBeNull();

      const started = await rig(kind, { start: true });
      expect((await getRegistrationSettings(started.auth, started.divisionId)).late_entry, `${kind} read after Start`).toBe(mode);
      const saved = await putRegistrationSettings(started.auth, started.divisionId, settingsBody());
      expect(saved.late_entry, `${kind} save after Start`).toBe(mode);
      expect(saved.enabled, `${kind} save lands`).toBe(true);
      // The second save answers the same.
      expect((await putRegistrationSettings(started.auth, started.divisionId, settingsBody({ fee_cents: 700 }))).late_entry).toBe(mode);
      checked++;
    }
    expect(checked).toBe(cases.length);
  }, 120_000);

  it("a division that can take nobody refuses to open sign-ups, and still lets the organiser close them", async () => {
    // The league is over and the knockout behind it is filled from it: no door for a newcomer.
    const fed = await rig("league", { start: true, fed: true });
    await sql`update stages set status = 'complete' where id = ${fed.stageId}`;
    const finished = await rig("league", { start: true });
    await sql`update divisions set status = 'completed' where id = ${finished.divisionId}`;

    let checked = 0;
    for (const [label, r] of [["fed, table over", fed], ["completed", finished]] as const) {
      expect((await getRegistrationSettings(r.auth, r.divisionId)).late_entry, label).toBe("closed");
      const err = await refusal(putRegistrationSettings(r.auth, r.divisionId, settingsBody()));
      expect([err.status, err.code], label).toEqual([422, "LATE_ENTRY_CLOSED"]);
      // Nothing was written by the refused save.
      const [row] = await sql<{ n: number }[]>`select count(*)::int as n from registration_settings where division_id = ${r.divisionId}`;
      expect(row!.n, label).toBe(0);
      // Turning sign-ups off, and saving with a closing date already past, both land.
      expect((await putRegistrationSettings(r.auth, r.divisionId, settingsBody({ enabled: false }))).enabled, label).toBe(false);
      const past = await putRegistrationSettings(r.auth, r.divisionId, settingsBody({ closes_at: "2020-01-01T00:00:00Z" }));
      expect([past.enabled, past.late_entry], label).toEqual([true, "closed"]);
      checked++;
    }
    expect(checked).toBe(2);
  }, 120_000);

  it("the public panel says the event has started, and closes a division that can take nobody", async () => {
    const open = await rig("league", { start: true });
    await putRegistrationSettings(open.auth, open.divisionId, settingsBody());
    const running = await divisionPanel(open);
    expect([running.late_entry, running.open, running.closed_reason]).toEqual(["table", true, null]);

    const notStarted = await rig("league", { start: false });
    await putRegistrationSettings(notStarted.auth, notStarted.divisionId, settingsBody());
    const ahead = await divisionPanel(notStarted);
    expect([ahead.late_entry, ahead.open, ahead.closed_reason]).toEqual([null, true, null]);

    // Settings saved while it ran; the division finishes afterwards. The panel closes by itself.
    await sql`update divisions set status = 'completed' where id = ${open.divisionId}`;
    const over = await divisionPanel(open);
    expect([over.late_entry, over.open, over.closed_reason]).toEqual(["closed", false, "started"]);

    const err = await refusal(submit(open, "Too Late FC"));
    expect([err.status, err.code]).toEqual([422, "LATE_ENTRY_CLOSED"]);
    const [n] = await sql<{ n: number }[]>`select count(*)::int as n from registrations where division_id = ${open.divisionId}`;
    expect(n!.n, "the refused sign-up wrote nothing").toBe(0);
  }, 120_000);

  it("a paid sign-up on a running league is parked: the page does not say 'You're in' until the organiser adds the team", async () => {
    const r = await rig("league", { start: true });
    await putRegistrationSettings(r.auth, r.divisionId, settingsBody());
    const paid = await signUpAndPay(r, "Late Lions");

    let view = await groupById(paid.group_id, paid.access_token);
    expect(view.entries.map((e) => [e.status, e.parked, e.division_started])).toEqual([["confirmed", "table", true]]);
    expect(cartHeadline(view.entries, view)).toBe("parked");
    expect(parkedNotice(view.entries)).toEqual({ paid: true, kind: "table", team: true });
    const next = whatHappensNext(view, "parked", new Date("2030-01-01T00:00:00Z"));
    expect(next.map((n) => n.key)).toContain("register.status.next.started");
    expect(next.map((n) => n.key).filter((k) => /next\.(starts|runs)$/.test(k))).toEqual([]);

    const [e] = await sql<{ entrant_id: string }[]>`select entrant_id from registrations where id = ${paid.regId}`;
    await placeWaitingLateEntrant(r.auth, r.stageId, e!.entrant_id);
    view = await groupById(paid.group_id, paid.access_token);
    expect(view.entries.map((x) => x.parked)).toEqual([null]);
    expect(cartHeadline(view.entries, view)).toBe("in");
    // Still truthful: the event has started, so no "starts on".
    const after = whatHappensNext(view, "in", new Date("2030-01-01T00:00:00Z"));
    expect(after.map((n) => n.key)).toContain("register.status.next.started");
    expect(after.map((n) => n.key).filter((k) => /next\.(starts|runs)$/.test(k))).toEqual([]);
  }, 120_000);

  it("a division that has not started keeps the ordinary page: 'You're in' and the competition's dates", async () => {
    const r = await rig("league", { start: false });
    await putRegistrationSettings(r.auth, r.divisionId, settingsBody());
    const paid = await signUpAndPay(r, "Early Eagles");
    const view = await groupById(paid.group_id, paid.access_token);
    expect(view.entries.map((e) => [e.status, e.parked, e.division_started])).toEqual([["confirmed", null, false]]);
    expect(cartHeadline(view.entries, view)).toBe("in");
    const keys = whatHappensNext(view, "in", new Date("2030-01-01T00:00:00Z")).map((n) => n.key);
    expect(keys).toContain("register.status.next.runs");
    expect(keys).not.toContain("register.status.next.started");
  }, 120_000);

  it("a knockout arrival waits for a free place; a Swiss arrival after the last round waits for another round", async () => {
    const ko = await rig("knockout", { start: true });
    await putRegistrationSettings(ko.auth, ko.divisionId, settingsBody({ payment_method: "offline", fee_cents: 0 }));
    const inKo = await submit(ko, "Knockout Kites");
    const koView = await groupById(inKo.group_id, inKo.access_token);
    expect(koView.entries.map((e) => e.parked)).toEqual(["draw"]);
    expect(parkedNotice(koView.entries)).toEqual({ paid: false, kind: "draw", team: true });

    const last = await rig("swiss", { start: true, rounds: 1, paired: true });
    await putRegistrationSettings(last.auth, last.divisionId, settingsBody({ payment_method: "offline", fee_cents: 0 }));
    const inSwiss = await submit(last, "Swiss Swifts");
    const swissView = await groupById(inSwiss.group_id, inSwiss.access_token);
    expect(swissView.entries.map((e) => e.parked)).toEqual(["round"]);
    expect(cartHeadline(swissView.entries, swissView)).toBe("parked");

    // Its positive pair: a Swiss with rounds left takes the arrival into the next round by itself, so the page says "in".
    const running = await rig("swiss", { start: true, rounds: 3, paired: true });
    await putRegistrationSettings(running.auth, running.divisionId, settingsBody({ payment_method: "offline", fee_cents: 0 }));
    const joined = await submit(running, "Swiss Sparrows");
    const joinedView = await groupById(joined.group_id, joined.access_token);
    expect(joinedView.entries.map((e) => e.parked)).toEqual([null]);
    expect(cartHeadline(joinedView.entries, joinedView)).toBe("in");

    // The boundary: joining exactly the LAST round is still joining, so it is not parked either.
    const final = await rig("swiss", { start: true, rounds: 2, paired: true });
    await putRegistrationSettings(final.auth, final.divisionId, settingsBody({ payment_method: "offline", fee_cents: 0 }));
    const lastRound = await submit(final, "Swiss Starlings");
    const [stamp] = await sql<{ swiss_first_round: number }[]>`
      select en.swiss_first_round from registrations r join entrants en on en.id = r.entrant_id
      where r.id = ${lastRound.entries[0]!.registration_id}`;
    expect(stamp!.swiss_first_round, "premise: it joins the last of the two rounds").toBe(2);
    expect((await groupById(lastRound.group_id, lastRound.access_token)).entries.map((e) => e.parked)).toEqual([null]);

    // The stage finishes with the knockout arrival still waiting: the page stops promising an add.
    await sql`update stages set status = 'complete' where id = ${ko.stageId}`;
    const over = await groupById(inKo.group_id, inKo.access_token);
    expect(over.entries.map((e) => e.parked)).toEqual(["finished"]);
  }, 120_000);

  it("after a withdrawal the parked entry reads as ended, not as waiting", async () => {
    const r = await rig("league", { start: true });
    await putRegistrationSettings(r.auth, r.divisionId, settingsBody({ payment_method: "offline", fee_cents: 0 }));
    const joined = await submit(r, "Gone Geese");
    const regId = joined.entries[0]!.registration_id;
    await withdrawRegistrationPublic(regId, joined.access_token);
    const view = await groupById(joined.group_id, joined.access_token);
    expect(view.entries.map((e) => [e.status, e.parked])).toEqual([["withdrawn", null]]);
    expect(cartHeadline(view.entries, view)).toBe("closed");
  }, 120_000);
});
