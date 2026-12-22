// Shared fixtures for the Task 6 suites (settle, refund, size, delete doors): an org with its owner, competitions and online chess
// divisions made through the REAL doors (`createCompetition`, `createDivision` — the package row is the door's own), bought packs
// with a payment intent (the claw-back's match key), this month's included credits spent to 0 so a payment draws bought credits,
// and the readers every suite asserts with. Expected numbers never come from here: each suite types its own from the spec.
import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { ONLINE_SIZES_STORED, packagePrice, type OnlineSaleSize, type OnlineSize } from "@/lib/online-chess-package";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { seedOwner } from "@/server/usecases/__tests__/_external-play-seed";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import {
  creditBreakdown, grantMonthlyStreamCredits, recordPurchase, recordStreamPackRefund, streamMonthlyGrantKey, streamMonthlyPeriod,
  streamMonthlyRate, type StreamCreditBreakdown,
} from "@/server/usecases/stream-credits";
import {
  applyPackageDelete, debitForPackage, onlinePackageQuote, payOnlinePackage, planPackageDelete, writeOnlineSize, type PayResult,
} from "@/server/usecases/online-package";

/** The catalogue's credits per 16 players (owner ruling 2026-12-13; V577 seeds it for community and pro): the rate a package bought or changed today is
 *  priced at. A premise, checked against `plan_entitlements` by `expectCatalogueRate`, never read from the catalogue to compute an expectation. */
export const CATALOGUE_RATE = 2;
import { OLD_RATE, pinCatalogueRate } from "@/server/usecases/__tests__/_catalogue-rate";
export { OLD_RATE, pinCatalogueRate };

/** Credits per size, [without cameras, with the Fair-play camera], at each rate a package can hold. Typed from the ruling, one table per
 *  rate (16 players = 1 unit): at 2 it is "16→2/4, 32→4/8, 64→8/16, 128→16/32", at the old rate 1 it is half of that. 256 is still priced: a package
 *  bought while it was on sale keeps its value. */
const GC_PRICE: Record<number, Record<OnlineSize, readonly [number, number]>> = {
  [CATALOGUE_RATE]: { 16: [2, 4], 32: [4, 8], 64: [8, 16], 128: [16, 32], 256: [32, 64] },
  [OLD_RATE]: { 16: [1, 2], 32: [2, 4], 64: [4, 8], 128: [8, 16], 256: [16, 32] },
};
export const gcPrice = (size: OnlineSize, cameras = false, rate: number = CATALOGUE_RATE): number => {
  const table = GC_PRICE[rate];
  if (table === undefined) throw new Error(`the rig types prices at rates ${Object.keys(GC_PRICE).join(" and ")}, not ${rate}`);
  return table[size][cameras ? 1 : 0];
};

/** `gcPrice` at the old rate: what the mechanics suites (`ocOrgAtOldRate`) type their figures at (16 -> 1/2, 32 -> 2/4 ...). */
export const gcPriceOld = (size: OnlineSize, cameras = false): number => gcPrice(size, cameras, OLD_RATE);

/** Premise: the leaf charges the typed table at the catalogue rate, every cell of the five sizes a row can hold. Answers the cells checked (10). */
export function expectLeafPrices(): number {
  let cells = 0;
  for (const s of ONLINE_SIZES_STORED) {
    for (const cams of [false, true]) {
      expect(packagePrice(s, cams, CATALOGUE_RATE), `premise: the leaf's price for ${s}${cams ? " with cameras" : ""} at the catalogue rate`).toBe(gcPrice(s, cams));
      cells += 1;
    }
  }
  expect(cells).toBe(10);
  return cells;
}

/** Premise: the catalogue says the rate the rig assumes (V577 seeds community and pro with 2). Drift here means the ruling moved and this
 *  file's typed tables have not; the suites that charge through the doors call it once. */
export async function expectCatalogueRate(): Promise<void> {
  for (const plan of ["community", "pro"]) {
    expect(await catalogue(plan, "online_chess.credits_per_16"), `premise: the ${plan} plan's credits per 16 players is the rig's`).toBe(CATALOGUE_RATE);
  }
}

/** 10+5, a curated Board API control: online play refuses one outside the catalogue. */
export const CLOCK = { base: 600, increment: 5 };

export const suffix = (): string => randomUUID().replaceAll("-", "").slice(0, 12);

export interface Org {
  orgId: string;
  auth: AuthCtx;
}

/** A pro org with its owner (a signed-in session: the payment names who paid); `plan` moves it to another plan. */
export async function ocOrg(plan?: "community" | "pro"): Promise<Org> {
  const auth = await seedOwner();
  if (plan !== undefined && plan !== "pro") {
    await setOrgPlan(auth.orgId, plan);
    await invalidateOrgEntitlements(auth.orgId);
  } else if (plan === undefined) {
    await liftEntrantLimit(auth.orgId);
  }
  return { orgId: auth.orgId, auth };
}

/** The plan row the catalogue's rate lives in (read here only to pin or assert it; the code under test reads it through `readOnlineRate`). */
/** `ocOrg` on an org pinned to the old rate (`pinCatalogueRate`): for the mechanics suites typed at the old table. */
export async function ocOrgAtOldRate(plan?: "community" | "pro"): Promise<Org> {
  const o = await ocOrg(plan);
  await pinCatalogueRate(o.orgId, OLD_RATE);
  return o;
}

/** The default rig org (no plan named) is a Pro organisation whose places-per-division limit staff lifted (an override with no figure). Pro's own figure
 *  (64, owner decision 2026-12-13) sits below the two largest sizes, and these suites buy every size on the ladder: the plan's limit is
 *  not what they are about (the refusals that ARE about it use a Community org, or set the figure on purpose). Answers once the limit
 *  resolves to none, so a rig that stopped lifting is a failure here, not a refusal three tests later. */
export async function liftEntrantLimit(orgId: string): Promise<void> {
  await sql`
    insert into org_entitlement_overrides (org_id, feature_key, int_value, reason)
    values (${orgId}, 'entrants.per_division.max', null, 'test - no places-per-division limit')`;
  await invalidateOrgEntitlements(orgId);
  expect(await getLimit(orgId, "entrants.per_division.max"), "premise: the rig org has no places-per-division limit").toBeNull();
}

/** A plan's catalogue value (premises only: the expected numbers are the spec's, the catalogue says which plan reaches them). */
export async function catalogue(plan: string, feature: string): Promise<number | null> {
  const [r] = await sql<{ v: number | null }[]>`
    select int_value as v from plan_entitlements where plan_key = ${plan} and feature_key = ${feature}`;
  expect(r, `premise: the catalogue has ${plan}/${feature}`).toBeDefined();
  return r!.v;
}

export async function ocCompetition(o: Org): Promise<string> {
  const c = await createCompetition(o.auth, {
    name: `OC Cup ${suffix()}`, visibility: "private", branding: {}, starts_on: "2030-10-01", ends_on: "2030-10-02",
  });
  return c.id;
}

/** A chess division through the REAL create door: online (Lichess, a curated clock) unless `online: false`. */
export async function ocDivision(
  o: Org, competitionId: string, opts: { online?: boolean; size?: OnlineSaleSize; name?: string } = {},
): Promise<{ id: string; name: string }> {
  const name = opts.name ?? `Open ${suffix()}`;
  const online = opts.online !== false;
  const d = await createDivision(o.auth, competitionId, {
    name,
    sport_key: "boardgame",
    variant_key: "classical",
    config: online ? { variant: "classical", onlinePlay: "lichess", clock: CLOCK } : { variant: "classical", clock: CLOCK },
    ...(opts.size !== undefined ? { online_size: opts.size } : {}),
  });
  return { id: d.id, name: d.name };
}

/** Buy a pack of `n` bought credits through the real purchase writer, with a payment intent (the claw-back's match). */
export async function buy(orgId: string, n: number): Promise<string> {
  const cs = `cs_oct6_${suffix()}`;
  const intent = `pi_${cs}`;
  await recordPurchase({
    orgId, delta: n, stripeEventId: cs,
    link: { checkoutSessionId: cs, paymentIntentId: intent, pack: `seazn_stream_pack_${n}`, amountMinor: 600, currency: "gbp" },
  });
  return intent;
}

/** This month's included credits granted by the real rollover and then spent down to `left` (one raw monthly consume: a
 *  stream's shape with no session — the precondition, not a seam under test). `left` 0 (the default): a payment draws BOUGHT
 *  credits only. Answers the rate. */
export async function spendTheMonth(orgId: string, left = 0): Promise<number> {
  const rate = await streamMonthlyRate(orgId);
  expect(rate, `premise: the plan includes at least ${Math.max(1, left)} credits a month`).toBeGreaterThanOrEqual(Math.max(1, left));
  await grantMonthlyStreamCredits(orgId, rate);
  const { monthly, total } = await creditBreakdown(sql, orgId);
  expect(monthly, "premise: the month was granted").toBe(rate);
  if (monthly > left) {
    await sql`
      insert into org_stream_credits (org_id, delta, reason, bucket, balance_after)
      values (${orgId}, ${left - monthly}, 'consume', 'monthly', ${total - (monthly - left)})`;
  }
  expect((await creditBreakdown(sql, orgId)).monthly, `premise: ${left} included credits left`).toBe(left);
  return rate;
}

/** Move every ledger row the org has so far back one UTC calendar month (the quote and pay suites' helper): "the month
 *  turned". The month's grant key moves with its row, so the rollover of this month is still owed. */
export async function backdateOrgLedger(orgId: string): Promise<void> {
  const [{ now }] = await sql<{ now: Date }[]>`select now() as now`;
  const thisPeriod = streamMonthlyPeriod(now!);
  const lastPeriod = streamMonthlyPeriod(new Date(Date.UTC(now!.getUTCFullYear(), now!.getUTCMonth() - 1, 15, 12)));
  expect(lastPeriod, "premise: two different months").not.toBe(thisPeriod);
  const thisKey = streamMonthlyGrantKey(orgId, thisPeriod);
  const lastKey = streamMonthlyGrantKey(orgId, lastPeriod);
  await sql`
    update org_stream_credits
       set created_at = (created_at at time zone 'UTC' - interval '1 month') at time zone 'UTC',
           idempotency_key = case when starts_with(idempotency_key, ${thisKey}::text)
                                  then ${lastKey}::text || substr(idempotency_key, ${thisKey.length + 1}::int)
                                  else idempotency_key end
     where org_id = ${orgId}`;
  const [left] = await sql<{ n: number }[]>`
    select count(*)::int as n from org_stream_credits
     where org_id = ${orgId} and to_char(created_at at time zone 'UTC', 'YYYY-MM') = ${thisPeriod}`;
  expect(left!.n, "premise: nothing of the org's ledger is left in this month").toBe(0);
}

/** `n` confirmed individual entrants in the division: places held. */
export async function seedEntrants(orgId: string, divisionId: string, n: number): Promise<void> {
  for (let i = 0; i < n; i += 1) {
    await sql`
      insert into entrants (division_id, org_id, kind, display_name, status)
      values (${divisionId}, ${orgId}, 'individual', ${"P " + suffix()}, 'confirmed')`;
  }
}

/** A Swiss stage declaring `rounds` rounds (the stage door's own shape; P15 counts `config.rounds`). */
export async function seedSwiss(orgId: string, divisionId: string, rounds: number): Promise<void> {
  const [{ seq }] = await sql<{ seq: number }[]>`select coalesce(max(seq), 0)::int + 1 as seq from stages where division_id = ${divisionId}`;
  await sql`
    insert into stages (division_id, org_id, seq, kind, name, config)
    values (${divisionId}, ${orgId}, ${seq!}, 'swiss', ${`Swiss ${seq}`}, ${sql.json({ rounds } as never)})`;
}

/** A stage of any `kind` (the nine the schema's stages_kind_check allows), written by SQL as a division that predates a gate holds
 *  it (the Task 8 suites: a legacy online division with a league, an off division about to turn online with a group). Answers its id. */
export async function seedStageKind(orgId: string, divisionId: string, kind: string, config: Record<string, unknown> = {}): Promise<string> {
  const [{ seq }] = await sql<{ seq: number }[]>`select coalesce(max(seq), 0)::int + 1 as seq from stages where division_id = ${divisionId}`;
  const [row] = await sql<{ id: string }[]>`
    insert into stages (division_id, org_id, seq, kind, name, config)
    values (${divisionId}, ${orgId}, ${seq!}, ${kind}, ${`${kind} ${seq}`}, ${sql.json(config as never)})
    returning id`;
  return row!.id;
}

/** The division's stage kinds in seq order (what is stored, never what a door answered). */
export async function stageKindsOf(divisionId: string): Promise<string[]> {
  return (await sql<{ kind: string }[]>`select kind from stages where division_id = ${divisionId} order by seq`).map((r) => r.kind);
}

/** `n` bought credits spent on streams (raw pack consumes with no session: the claw-back suite's own precondition). */
export async function streamSpend(orgId: string, n: number): Promise<void> {
  for (let i = 0; i < n; i += 1) {
    const { total } = await creditBreakdown(sql, orgId);
    await sql`insert into org_stream_credits (org_id, delta, reason, bucket, balance_after) values (${orgId}, -1, 'consume', 'pack', ${total - 1})`;
  }
}

/** The organiser opens the receipt for `size` and confirms the total it shows, and on a move down the credits it said would
 *  not come back (the route's usecase, no deps). */
export async function pay(o: Org, divisionId: string, size: OnlineSize, cameras?: boolean): Promise<PayResult> {
  const shown = await onlinePackageQuote(o.auth, divisionId, size, cameras);
  const forfeited = shown.back?.forfeited ?? 0;
  return payOnlinePackage(o.auth, divisionId, {
    size, expectedOwed: shown.owed, ...(cameras !== undefined ? { cameras } : {}), ...(forfeited > 0 ? { expectedForfeited: forfeited } : {}),
  });
}

/** A card refund of the pack bought with `intent`, as the webhook's refund arm calls the writer. */
export const cardRefund = (intent: string) => recordStreamPackRefund({ paymentIntentId: intent, via: "refund", reference: `ch_${suffix()}` });

export async function balance(orgId: string): Promise<StreamCreditBreakdown> {
  return creditBreakdown(sql, orgId);
}

export interface PackageState {
  id: string; division_id: string | null; division_name: string; size: number; cameras_paid: boolean | null; credits_paid: number;
  credits_refunded: number; credits_forfeited: number; credits_per_16: number; paid_at: Date | null; frozen_at: Date | null;
  refunded_at: Date | null; created_at: Date;
}
/** A function, never a module-scope fragment: building a fragment takes the pooled client, which throws at IMPORT when DATABASE_URL is
 *  unset, so every suite importing this rig failed to collect instead of skipping behind its own `describe.skipIf(!HAS_DB)`. */
const packageCols = () => sql`id, division_id, division_name, size, cameras_paid, credits_paid, credits_refunded, credits_forfeited,
  credits_per_16, paid_at, frozen_at, refunded_at, created_at`;

export async function packageById(id: string): Promise<PackageState | null> {
  const [p] = await sql<PackageState[]>`select ${packageCols()} from division_online_packages where id = ${id}`;
  return p ?? null;
}

/** The package's own ledger rows (reason, bucket, delta), sorted as a multiset: rows of one transaction share `created_at`. */
export async function packageLedger(packageId: string): Promise<{ reason: string; bucket: string; delta: number }[]> {
  const rows = await sql<{ reason: string; bucket: string; delta: number }[]>`
    select reason, bucket, delta from org_stream_credits where online_package_id = ${packageId}`;
  return [...rows].sort((a, b) => `${a.reason}${a.bucket}${a.delta}`.localeCompare(`${b.reason}${b.bucket}${b.delta}`));
}

export async function orgLedgerCount(orgId: string): Promise<number> {
  return (await sql<{ n: number }[]>`select count(*)::int as n from org_stream_credits where org_id = ${orgId}`)[0]!.n;
}

/** Every package row a division ever had (live or refunded), oldest first. */
export async function packagesOf(divisionId: string): Promise<PackageState[]> {
  return sql<PackageState[]>`select ${packageCols()} from division_online_packages where division_id = ${divisionId} order by created_at, id`;
}

/** A package as the app version before the deploy left it: the real ledger writer debits `credits` at the OLD rate's table, then the row
 *  says paid at `size` with `cameras`, rate 1 (what V587 gives every row that existed). Answers the package id. */
export async function oldRatePackage(
  o: Pick<Org, "orgId"> & { auth: Pick<AuthCtx, "userId"> }, divisionId: string, size: OnlineSize, cameras: boolean,
): Promise<string> {
  const live = await liveOf(divisionId);
  const credits = gcPrice(size, cameras, OLD_RATE);
  const rate = await streamMonthlyRate(o.orgId);
  await sql.begin((tx) => debitForPackage(tx, { orgId: o.orgId, packageId: live.id, credits, rate, size }));
  await sql`
    update division_online_packages
       set size = ${size}, cameras_paid = ${cameras}, credits_paid = ${credits}, credits_per_16 = ${OLD_RATE},
           paid_at = now(), paid_by = ${o.auth.userId}::uuid
     where id = ${live.id}`;
  const after = await liveOf(divisionId);
  expect(after, "premise: the seeded package is what the old app left").toMatchObject({
    size, cameras_paid: cameras, credits_paid: credits, credits_refunded: 0, credits_forfeited: 0, credits_per_16: OLD_RATE,
  });
  return live.id;
}

/** What a division that was switched to over the board and back before the type was locked (owner ruling 2026-12-21) holds: its paid package
 *  refunded, kept as history, beside a fresh unpaid row of `size`. No door leaves this state any more, but the divisions that have it are read,
 *  paid and opened like any other. The refund and the row are the real writers'. Answers the fresh row's id. */
export async function refundThenReopen(orgId: string, divisionId: string, size: OnlineSize): Promise<string> {
  const paid = await liveOf(divisionId);
  await sql.begin(async (tx) => {
    await applyPackageDelete(tx, orgId, await planPackageDelete(tx, { orgId, divisionIds: [divisionId] }));
    await writeOnlineSize(tx, { orgId, divisionId, divisionName: paid.division_name, size });
  });
  const before = (await packagesOf(divisionId)).find((p) => p.id === paid.id);
  expect(before?.refunded_at, "premise: the paid package is a refunded history row").toBeTruthy();
  expect(before!.credits_refunded + before!.credits_forfeited, "premise: the refund returned what was paid").toBe(paid.credits_paid);
  return (await liveOf(divisionId)).id;
}

/** The division's one live row (refunded_at null), asserted present. */
export async function liveOf(divisionId: string): Promise<PackageState> {
  const live = (await packagesOf(divisionId)).filter((p) => p.refunded_at === null);
  expect(live, `premise: division ${divisionId} has exactly one live package`).toHaveLength(1);
  return live[0]!;
}

/** The org's revoke rows (claw-back and settle), oldest first: delta, key and intent. */
export async function revokes(orgId: string): Promise<{ delta: number; idempotency_key: string | null; stripe_payment_intent_id: string | null }[]> {
  return sql`
    select delta, idempotency_key, stripe_payment_intent_id from org_stream_credits
     where org_id = ${orgId} and reason = 'revoke' order by created_at, id`;
}

export async function reversalsOf(orgId: string): Promise<{ intent: string; purchased: number }[]> {
  return sql`select stripe_payment_intent_id as intent, purchased from stream_pack_reversals where org_id = ${orgId} order by created_at`;
}

/** Both invariants of §7.1 on one package after a step: paid − refunded is its net ledger debit; on a live paid row the value is
 *  the typed table's price AT THE ROW'S OWN RATE (a package keeps the rate it was priced at). Answers how many it checked. */
export async function expectBooks(packageId: string, label: string): Promise<number> {
  const p = (await packageById(packageId))!;
  const [l] = await sql<{ net: number }[]>`
    select coalesce(-sum(delta), 0)::int as net from org_stream_credits where online_package_id = ${packageId}`;
  expect(p.credits_paid - p.credits_refunded, `${label}: paid − refunded is the package's net ledger debit`).toBe(l!.net);
  if (p.paid_at === null || p.refunded_at !== null) return 1;
  expect(p.credits_paid - p.credits_refunded - p.credits_forfeited, `${label}: the value is the table's price at the row's rate ${p.credits_per_16}`)
    .toBe(gcPrice(p.size as OnlineSize, p.cameras_paid === true, p.credits_per_16));
  return 2;
}

/** A round opened: the package freezes (Task 9 owns the real stamp; this is the state it leaves, as the schema suite writes it). */
export async function freeze(packageId: string): Promise<void> {
  await sql`update division_online_packages set frozen_at = now() where id = ${packageId}`;
}

export async function refusal(p: Promise<unknown>): Promise<HttpError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return e;
    throw e;
  }
  throw new Error("expected a refusal, got an answer");
}

export async function divisionExists(id: string): Promise<boolean> {
  const [d] = await sql`select 1 from divisions where id = ${id}`;
  return d !== undefined;
}

/** The grandfathered row of the V560 backfill: FROZEN and UNPAID (frozen_at = created_at, the one unpaid shape the schema allows
 *  frozen). A division that was already running when Online Chess shipped reads like this: nothing asks it for credits. */
export async function freezeGrandfathered(packageId: string): Promise<void> {
  await sql`update division_online_packages set frozen_at = created_at where id = ${packageId}`;
}
