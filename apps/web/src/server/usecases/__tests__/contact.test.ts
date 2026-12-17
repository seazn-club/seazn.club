// The contact usecase (owner 2026-11-22): `submitContactRequest` stores the request FIRST, on its own,
// then queues two mails in one transaction: the message to the contact inbox (support@seaznsports.com, always English, Reply-To the
// sender) and the acknowledgement to the sender (the page's language). When the mails cannot be queued the row stays, the call
// answers `queued: false` without throwing, and staff are told (log.error + queueStaffAlert).
//
// Expected values come from the brief and the dictionaries on disk (the copy's authority), never from the module under test: the
// inbox address, the kinds, the Reply-To, the subject per locale, the plan the fixture SET ('pro', not the community default).
//
// The outbox's network seam (the transport) is replaced; nothing here sends. The usecase does not dispatch (the route does), so the
// rows stay `queued` with their sealed bodies, which this file opens with the outbox's own `openBody`.
//
// Sport: not applicable (a contact message names no sport).
// Real Postgres required; skipped without DATABASE_URL.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deliverMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/email-outbox/transport", () => ({ deliver: deliverMock }));
// The enqueue, wrapped: it delegates to the real writer unless the fault flag names the kind it is asked to queue, which then
// throws as a real refusal would (the second mail of the pair, so the first one's rollback is witnessed too).
const fault = vi.hoisted(() => ({ kind: null as string | null }));
vi.mock("@/server/email-outbox", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/email-outbox")>();
  return {
    ...real,
    enqueueEmail: async (...args: Parameters<typeof real.enqueueEmail>) => {
      if (fault.kind !== null && args[1].kind === fault.kind) throw new Error(`test fault: ${fault.kind} could not be queued`);
      return real.enqueueEmail(...args);
    },
  };
});
const logs = vi.hoisted(() => {
  const errors: unknown[][] = [];
  const noop = () => undefined;
  const log: Record<string, unknown> = { error: (...a: unknown[]) => void errors.push(a), warn: noop, info: noop, debug: noop, fatal: noop, trace: noop };
  log.child = () => log;
  return { errors, log };
});
vi.mock("@/server/logger", () => ({ log: logs.log }));
// The Sentry issue a request without its mails raises (recorded, never sent).
const sentry = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("@/lib/sentry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/sentry")>()),
  captureError: (...a: unknown[]) => void sentry.calls.push(a),
}));

import { sql } from "@/lib/db";
import { LOCALES, type Locale } from "@/lib/i18n-constants";
import { openBody } from "@/server/email-outbox/seal";
import { CONTACT_INBOX, submitContactRequest } from "@/server/usecases/contact";
import { seedOrg } from "./_registration-fixtures";
import { SUPERUSER_ONLY } from "../../../../../../scripts/rls-exempt.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const RUN = `ct-${randomUUID().slice(0, 8)}`;
const KEK = "ab".repeat(32);

/** The `emails` dictionary of a locale, read from disk (the copy's authority). */
const dict = (l: Locale): Record<string, string> =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../dictionaries", l, "emails.json"), "utf8")) as Record<string, string>;
const fill = (s: string, vars: Record<string, string>) => Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, v), s);

const sender = () => `${RUN}-${randomUUID().slice(0, 8)}@example.test`;
const base = (email = sender()) => ({
  topic: "billing" as const,
  name: "Maria Okafor",
  email,
  orgName: "Harbour Vale Sports Club",
  message: `We were charged twice for the October plan. ${RUN}`,
  locale: "en" as const,
});

type Row = { kind: string; recipient: string; reply_to: string | null; transactional: boolean; recipient_user_id: string | null; org_id: string | null; subject: string; status: string; body_sealed: Uint8Array | null };
/** The request's two mails (the staff alert shares their ref, and is read on its own). */
const outboxOf = (requestId: string) =>
  sql<Row[]>`select kind, recipient, reply_to, transactional, recipient_user_id, org_id, subject, status, body_sealed
               from email_outbox where ref_type = 'contact_request' and ref_id = ${requestId}
                and kind in ('contact_request', 'contact_request_ack') order by kind`;
const requestRow = async (id: string) => {
  const [r] = await sql<{ user_id: string | null; org_id: string | null; topic: string; email: string; org_name: string | null }[]>`
    select user_id, org_id, topic, email, org_name from contact_requests where id = ${id}`;
  return r;
};
const textOf = (r: Row) => openBody(r.body_sealed!).text;

beforeEach(() => {
  vi.stubEnv("EMAIL_OUTBOX_KEK", KEK);
  vi.stubEnv("STAFF_ALERT_EMAIL", "");
  fault.kind = null;
  logs.errors.length = 0;
  sentry.calls.length = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(async () => {
  if (!HAS_DB) return;
  await sql`delete from email_outbox where ref_type = 'contact_request'
              and ref_id in (select id::text from contact_requests where email like ${`${RUN}-%`})`;
  await sql`delete from email_outbox where kind = 'staff_contact_request_unqueued' and recipient like ${`${RUN}-%`}`;
  await sql`delete from contact_requests where email like ${`${RUN}-%`}`;
  await sql.end({ timeout: 2 }).catch(() => undefined);
});

describe.skipIf(!HAS_DB)("submitContactRequest (real Postgres)", () => {
  it("contact_requests is sealed (V575): RLS enabled AND forced, zero policies, no app_user privilege, and exempt by name", async () => {
    const ANY_PRIVILEGE = "select, insert, update, delete, truncate, references, trigger";
    const rows = await sql<{ enabled: boolean; forced: boolean; policies: number; granted: boolean }[]>`
      select c.relrowsecurity as enabled, c.relforcerowsecurity as forced,
             (select count(*)::int from pg_policies p where p.tablename = c.relname and p.schemaname = n.nspname) as policies,
             has_table_privilege('app_user', c.oid, ${ANY_PRIVILEGE}) as granted
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = current_schema() and c.relkind = 'r' and c.relname = 'contact_requests'`;
    expect(rows, "the table exists").toHaveLength(1);
    expect(rows[0]).toEqual({ enabled: true, forced: true, policies: 0, granted: false });
    expect(SUPERUSER_ONLY.has("contact_requests"), "the RLS guard reads it as sealed, not as missing a policy").toBe(true);
  });

  it("the inbox is support@seaznsports.com (owner 2026-11-22), never hello@", () => {
    expect(CONTACT_INBOX).toBe("support@seaznsports.com");
  });

  it("signed-in submit saves user_id and org_id from `who`", async () => {
    const { orgId, ownerId } = await seedOrg("pro");
    const out = await submitContactRequest(base(), { userId: ownerId, orgId });
    expect(out.queued).toBe(true);
    const row = await requestRow(out.id);
    expect(row).toMatchObject({ user_id: ownerId, org_id: orgId, topic: "billing", org_name: "Harbour Vale Sports Club" });
  });

  it("signed-out submit saves user_id and org_id null, and an absent organisation as null", async () => {
    // As the schema hands it over: an absent organisation is the key, undefined.
    const out = await submitContactRequest({ ...base(), orgName: undefined }, null);
    const row = await requestRow(out.id);
    expect(row).toMatchObject({ user_id: null, org_id: null, org_name: null });
  });

  it("queues exactly two rows: contact_request to support@seaznsports.com with reply_to = sender, contact_request_ack to the sender with reply_to null", async () => {
    const email = sender();
    const out = await submitContactRequest(base(email), null);
    const rows = await outboxOf(out.id);
    expect(rows.map((r) => [r.kind, r.recipient, r.reply_to, r.transactional, r.recipient_user_id, r.org_id, r.status])).toEqual([
      ["contact_request", "support@seaznsports.com", email, true, null, null, "queued"],
      ["contact_request_ack", email, null, false, null, null, "queued"],
    ]);
    expect(out.outboxIds).toHaveLength(2);
    expect(deliverMock, "the usecase queues; the route dispatches").not.toHaveBeenCalled();
  });

  it("staff mail names account, org and plan when signed in, and has no 'From account' line when signed out", async () => {
    const { orgId, ownerId } = await seedOrg("pro");
    const [{ email: accountEmail }] = await sql<{ email: string }[]>`select email from users where id = ${ownerId}`;
    const [{ name: orgName }] = await sql<{ name: string }[]>`select name from organizations where id = ${orgId}`;
    const signedIn = await submitContactRequest(base(), { userId: ownerId, orgId });
    const [staffIn] = (await outboxOf(signedIn.id)).filter((r) => r.kind === "contact_request");
    const textIn = textOf(staffIn!);
    // The plan is the one the fixture SET (`seedOrg("pro")`), not the community default every unset org resolves to.
    const line = fill(dict("en")["contactRequest.fromAccount"]!, { userId: ownerId, accountEmail, orgName, orgId, planKey: "pro" });
    expect(line).toContain(ownerId);
    expect(textIn).toContain(line);
    // The positive pair: the body is this request's (its message, the sender's typed details).
    expect(textIn).toContain(`We were charged twice for the October plan. ${RUN}`);
    expect(textIn).toContain("Maria Okafor");
    expect(textIn).toContain("Harbour Vale Sports Club");

    const signedOut = await submitContactRequest(base(), null);
    const [staffOut] = (await outboxOf(signedOut.id)).filter((r) => r.kind === "contact_request");
    const textOut = textOf(staffOut!);
    const fromAccountPrefix = dict("en")["contactRequest.fromAccount"]!.split("{")[0]!;
    expect(fromAccountPrefix.length, "premise: the line has a fixed opening").toBeGreaterThan(3);
    expect(textIn).toContain(fromAccountPrefix);
    expect(textOut).not.toContain(fromAccountPrefix);
    expect(textOut).toContain(`We were charged twice for the October plan. ${RUN}`);
  });

  it("a signed-in sender with no organisation: the account line says so, and org_id stays null", async () => {
    const { ownerId } = await seedOrg("community");
    const [{ email: accountEmail }] = await sql<{ email: string }[]>`select email from users where id = ${ownerId}`;
    const out = await submitContactRequest(base(), { userId: ownerId, orgId: null });
    expect(await requestRow(out.id)).toMatchObject({ user_id: ownerId, org_id: null });
    const [staff] = (await outboxOf(out.id)).filter((r) => r.kind === "contact_request");
    expect(textOf(staff!)).toContain(fill(dict("en")["contactRequest.fromAccountNoOrg"]!, { userId: ownerId, accountEmail }));
  });

  it("ack is in the page's locale, and the staff mail is English whatever the page's locale", async () => {
    const en = dict("en");
    let checked = 0;
    for (const locale of LOCALES) {
      const out = await submitContactRequest({ ...base(), locale }, null);
      const rows = await outboxOf(out.id);
      const ack = rows.find((r) => r.kind === "contact_request_ack")!;
      const staff = rows.find((r) => r.kind === "contact_request")!;
      expect(ack.subject, locale).toBe(dict(locale)["contactRequestAck.subject"]);
      expect(staff.subject, `${locale}: staff mail`).toBe(fill(en["contactRequest.subject"]!, { topic: en["contactTopic.billing"]!, name: "Maria Okafor" }));
      checked++;
    }
    expect(checked, "anti-vacuity: every locale was sent").toBe(4);
    // At least one locale whose ack subject differs from English, or the loop could not see a producer that dropped the locale.
    expect(dict("fr")["contactRequestAck.subject"]).not.toBe(en["contactRequestAck.subject"]);
  });

  it("the ack carries no text the visitor typed (no relay for a stranger's words), only the fixed sentences and the topic", async () => {
    const out = await submitContactRequest({ ...base(), name: `Name ${RUN}`, message: `Body ${RUN}`, orgName: `Org ${RUN}` }, null);
    const ack = (await outboxOf(out.id)).find((r) => r.kind === "contact_request_ack")!;
    const body = openBody(ack.body_sealed!);
    for (const part of [ack.subject, body.html, body.text]) {
      expect(part).not.toContain(`Name ${RUN}`);
      expect(part).not.toContain(`Body ${RUN}`);
      expect(part).not.toContain(`Org ${RUN}`);
    }
    // The positive pair: the topic's label is there.
    expect(body.text).toContain(dict("en")["contactTopic.billing"]);
  });

  it("a second submit from the same sender is a second request with its own two mails; the first one's mails are untouched", async () => {
    const email = sender();
    const first = await submitContactRequest(base(email), null);
    const second = await submitContactRequest({ ...base(email), topic: "help" }, null);
    expect(second.id).not.toBe(first.id);
    expect((await outboxOf(first.id)).map((r) => [r.kind, r.status])).toEqual([
      ["contact_request", "queued"],
      ["contact_request_ack", "queued"],
    ]);
    expect((await outboxOf(second.id)).map((r) => r.kind)).toEqual(["contact_request", "contact_request_ack"]);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from contact_requests where email = ${email}`;
    expect(n).toBe(2);
  });

  it("an outbox failure keeps the row and returns queued:false: no mail row at all (the pair is one transaction), no throw", async () => {
    fault.kind = "contact_request_ack";
    const email = sender();
    const out = await submitContactRequest(base(email), null);
    expect(out.queued).toBe(false);
    expect(out.outboxIds).toEqual([]);
    expect(await requestRow(out.id), "the row is the record").toMatchObject({ email, topic: "billing" });
    expect(await outboxOf(out.id), "the staff mail written before the failure rolled back with it").toEqual([]);
    expect(logs.errors.length, "logged").toBe(1);
    expect(JSON.stringify(logs.errors[0]![0])).toContain(out.id);
    expect(sentry.calls, "a Sentry issue, by request id").toHaveLength(1);
    expect(JSON.stringify(sentry.calls[0]![1])).toContain(out.id);
    expect(JSON.stringify(sentry.calls[0]![1]), "never the typed address").not.toContain(email);
  });

  it("and staff are told by a staff alert naming the request, when STAFF_ALERT_EMAIL is set", async () => {
    const staffInbox = `${RUN}-staff-${randomUUID().slice(0, 8)}@example.test`;
    vi.stubEnv("STAFF_ALERT_EMAIL", staffInbox);
    fault.kind = "contact_request";
    const out = await submitContactRequest(base(), null);
    expect(out.queued).toBe(false);
    const alerts = await sql<{ ref_id: string; transactional: boolean; status: string }[]>`
      select ref_id, transactional, status from email_outbox where kind = 'staff_contact_request_unqueued' and recipient = ${staffInbox}`;
    expect(alerts).toEqual([{ ref_id: out.id, transactional: true, status: "queued" }]);
    expect(await outboxOf(out.id)).toEqual([]);
  });

  it("the positive pair of the failure case: without a fault the same call queues both and alerts nobody", async () => {
    const staffInbox = `${RUN}-staff-${randomUUID().slice(0, 8)}@example.test`;
    vi.stubEnv("STAFF_ALERT_EMAIL", staffInbox);
    const out = await submitContactRequest(base(), null);
    expect(out.queued).toBe(true);
    expect(await outboxOf(out.id)).toHaveLength(2);
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from email_outbox where kind = 'staff_contact_request_unqueued' and recipient = ${staffInbox}`;
    expect(n).toBe(0);
    expect(logs.errors).toHaveLength(0);
    expect(sentry.calls).toHaveLength(0);
  });
});
