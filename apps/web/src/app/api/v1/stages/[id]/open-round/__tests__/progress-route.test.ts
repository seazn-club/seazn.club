// GET /stages/{id}/open-round over HTTP: who may read how far a round's invites have got (the open's own readers: this club's organisers), and
// that what crosses the wire is the declared shape. The counts themselves are external-play-invite-progress.test.ts's.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { DeliverMessage } from "@/server/email-outbox/transport";
import { stubOutboxEnv } from "@/server/usecases/__tests__/_invite-mail";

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
const mail = vi.hoisted(() => ({ sent: [] as string[], fail: new Set<string>() }));
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email")>();
  const h = await import("@/server/usecases/__tests__/_invite-mail");
  return { ...actual, externalPlayInviteEmail: h.renderInviteForTest };
});
vi.mock("@/server/email-outbox/transport", async () => {
  const h = await import("@/server/usecases/__tests__/_invite-mail");
  return { deliver: (msg: DeliverMessage) => h.deliverToAddresses(mail, msg) };
});

import { sql } from "@/lib/db";
import { GET } from "@/app/api/v1/stages/[id]/open-round/route";
import { InviteProgressOut } from "@/server/api-v1/schemas";
import { openRound } from "@/server/usecases/external-play";
import { seedOnlineChessRound, seedOwner } from "@/server/usecases/__tests__/_external-play-seed";

const HAS_DB = !!process.env.DATABASE_URL;

type Envelope = { ok: boolean; data?: unknown; error?: { message: string } };
async function get(stageId: string, query: string) {
  const res = await GET(new Request(`https://test.local/api/v1/stages/${stageId}/open-round${query}`), { params: Promise.resolve({ id: stageId }) });
  return { status: res.status, body: (await res.json()) as Envelope };
}
async function member(orgId: string, role: "admin" | "viewer"): Promise<string> {
  const [u] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified, locale)
    values (${`${role}-${randomUUID().slice(0, 8)}@t.local`}, ${role}, true, 'en') returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${u!.id}, ${role})`;
  return u!.id;
}

beforeEach(() => {
  stubOutboxEnv();
  mail.sent.length = 0;
  authState.userId = "";
});
afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

describe.skipIf(!HAS_DB)("GET /stages/{id}/open-round", () => {
  it("an organiser reads the press's counts, every field declared; a player, another club's organiser and a viewer are refused as the open refuses them", async () => {
    const r = await seedOnlineChessRound({ fixtures: 1 });
    await openRound({ stageId: r.stageId, roundNo: r.roundNo, actorUserId: r.ownerUserId });
    for (const userId of [r.ownerUserId, await member(r.orgId, "admin")]) {
      authState.userId = userId;
      const res = await get(r.stageId, `?roundNo=${r.roundNo}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ total: 2, sent: 2, left: 0, opening: true });
      expect(InviteProgressOut.parse(res.body.data), "the schema declares every field the route sends").toEqual(res.body.data);
    }

    const refused: [string, string, number][] = [
      ["a player of the round", r.boards[0]!.home.userId, 401],
      ["another club's organiser", (await seedOwner()).userId!, 401],
      ["a viewer", await member(r.orgId, "viewer"), 403],
    ];
    for (const [who, userId, status] of refused) {
      authState.userId = userId;
      const res = await get(r.stageId, `?roundNo=${r.roundNo}`);
      expect([res.status, res.body.data], who).toEqual([status, undefined]);
    }
    expect(refused.length).toBe(3);
  });

  it("a query without a positive whole round number is a 400", async () => {
    const r = await seedOnlineChessRound({ fixtures: 1 });
    authState.userId = r.ownerUserId;
    const bad = ["", "?roundNo=0", "?roundNo=1.5", "?roundNo=x"];
    for (const q of bad) expect((await get(r.stageId, q)).status, q || "no query").toBe(400);
    expect(bad.length).toBe(4);
  });
});
