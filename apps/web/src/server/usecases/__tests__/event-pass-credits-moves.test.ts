// An organisation leaves a billing group that other organisations go on using, and it holds an Event Pass: the AI credits that came with ITS pass
// go with it, everything else in the shared wallet stays (the rule that a leaver takes no share of the group's credits is billing-group-move.test.ts's).
// Through the two real doors, detach and attach elsewhere. Seazn credits belong to the organisation itself, so no move of it touches them.
//
// Real Postgres required; skipped without DATABASE_URL.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

const stripeMock = vi.hoisted(() => ({
  subscriptions: {
    retrieve: vi.fn(async (id: string) => ({
      id, status: "active",
      items: { data: [{ id: "si_moves", quantity: 2, price: { id: "price_moves", billing_scheme: "tiered", recurring: { interval: "month", interval_count: 1 } } }] },
    })),
    update: vi.fn(async () => ({})),
  },
}));
vi.mock("@/lib/stripe", () => ({ getStripe: () => stripeMock }));

import { sql } from "@/lib/db";
import { balance, reserve } from "@/lib/credits";
import { attachOrgToGroup, detachOrgFromGroup } from "../billing-groups";
import { aiGrant, aiPack, beforeMonthEnd, buyPass, closeDb, held, hoursAgo, passRowFigure, passStopsAt, secondCompetition } from "./_event-pass-credits-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

async function user(): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified) values (${`moves-${uniq()}@test.local`}, 'Moves', true) returning id`;
  return row!.id;
}
async function group(ownerId: string, over: { status?: string; stripeSubId?: string } = {}): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into subscriptions (owner_user_id, plan_key, status, quantity_paid, stripe_subscription_id, current_period_end, status_changed_at)
    values (${ownerId}, 'pro', ${over.status ?? "active"}, 2, ${over.stripeSubId ?? null}, now() + interval '30 days', now()) returning id`;
  return row!.id;
}
async function org(subId: string, ownerId: string): Promise<string> {
  const s = uniq();
  const [row] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by, subscription_id) values (${"Moves " + s}, ${"moves-" + s}, ${ownerId}, ${subId}) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${row!.id}, ${ownerId}, 'owner')`;
  return row!.id;
}

/** A shared wallet with credits of every kind: the plan's, bought ones, a pass of the organisation that leaves and one of the one that stays. */
async function sharedWallet(status: "active" | "canceled") {
  const payer = await user();
  const club = await user();
  const wallet = await group(payer, { status });
  const stays = await org(wallet, payer);
  const leaves = await org(wallet, club);
  const staysComp = await secondCompetition(stays);
  const leavesComp = await secondCompetition(leaves);
  await aiGrant(wallet, 2);
  await aiPack(wallet, 5);
  await buyPass(stays, staysComp);
  await buyPass(leaves, leavesComp);
  // The leaver's pass ends first, so that a spend takes from it.
  await passStopsAt(leavesComp, await beforeMonthEnd());
  return { payer, club, wallet, stays, leaves, staysComp, leavesComp };
}
type Shared = Awaited<ReturnType<typeof sharedWallet>>;

const DOORS = [
  {
    name: "detach", status: "active" as const,
    leave: async (r: Shared) => (await detachOrgFromGroup({ actorUserId: r.club, orgId: r.leaves, mode: "release" })).subscription_id,
  },
  {
    // An organisation may join another group only from one that no longer bills.
    name: "attach to another group", status: "canceled" as const,
    leave: async (r: Shared) => {
      const payer = await user();
      await sql`insert into org_members (org_id, user_id, role) values (${r.leaves}, ${payer}, 'owner')`;
      const target = await group(payer, { stripeSubId: "sub_moves_" + uniq() });
      await org(target, payer);
      await attachOrgToGroup({ actorUserId: payer, orgId: r.leaves, subscriptionId: target });
      return target;
    },
  },
];

/** Every bucket's credits over both wallets. */
async function both(a: string, b: string): Promise<Record<string, number>> {
  const sum: Record<string, number> = {};
  for (const h of [await held("ai", a), await held("ai", b)]) for (const [k, n] of Object.entries(h)) sum[k] = (sum[k] ?? 0) + n;
  return sum;
}

afterAll(async () => {
  if (HAS_DB) await closeDb();
});

describe.skipIf(!HAS_DB)("the credits of an organisation's own passes when it leaves a shared wallet", () => {
  for (const door of DOORS) {
    const cases = [
      { name: "a live pass: all of its credits go along", spent: 0, ended: false },
      { name: "a pass whose credits are partly spent: what is left goes along", spent: 3, ended: false },
      { name: "a pass that has ended: nothing goes along, it expires where it was", spent: 0, ended: true },
    ];
    for (const c of cases) {
      it(`${door.name}, ${c.name}`, async () => {
        const figure = await passRowFigure("ai.credits.monthly");
        const r = await sharedWallet(door.status);
        if (c.spent > 0) expect(await reserve(r.wallet, r.leaves, c.spent), "premise: the run is paid").toBeTruthy();
        const mine = `pass:${r.leavesComp}`;
        const theirs = `pass:${r.staysComp}`;
        const before = await held("ai", r.wallet);
        expect(before, "premise: the spend came out of the leaver's pass").toEqual({ grant: 2, pack: 5, [mine]: figure - c.spent, [theirs]: figure });
        if (c.ended) await passStopsAt(r.leavesComp, hoursAgo(1));

        const to = await door.leave(r);
        expect(to, "premise: it has another wallet now").not.toBe(r.wallet);

        const left = c.ended ? 0 : figure - c.spent;
        expect(await held("ai", to)).toEqual(left > 0 ? { [mine]: left } : {});
        expect(await balance(to)).toBe(left);
        expect(await held("ai", r.wallet), "the plan's, the bought ones and the other organisation's pass stay").toEqual({ grant: 2, pack: 5, [theirs]: figure });
        const { [mine]: own, ...rest } = before;
        expect(await both(r.wallet, to), "no bucket gained or lost a credit, the expired one apart").toEqual(c.ended ? rest : { ...rest, [mine]: own });
      });
    }
  }
});
