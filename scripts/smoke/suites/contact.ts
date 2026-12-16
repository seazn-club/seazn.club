// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { BASE, call, check, newSession, smokeDb, tag, type Session } from "../harness.ts";

/**
 * The contact page (owner 2026-11-22), against the built server.
 *
 * The page: `/contact?topic=billing` (unprefixed; the proxy rewrites it to the visitor's locale) answers 200 with the billing
 * card pressed and the form open in the server's markup, before any script; the bare page has no card pressed and no form.
 *
 * The POST, signed out and signed in: each stores ONE `contact_requests` row and queues TWO outbox rows about it, the message
 * to the inbox (support@ on the server's mail domain, the page's own mailto; reply-to = the sender) and the acknowledgement to the sender (no reply-to). Signed out the
 * row names no account; signed in it names the session's account and an organisation that account belongs to (the route
 * reads both from the session, never the body).
 *
 * The rows name no organisation the org teardown reaches (`org_id` is set null on delete), so `finally` deletes this run's
 * requests and the outbox rows about them. SMOKE_ONLY=contact runs it alone (SELECTABLE_SUITES).
 */
export async function contactSuite(admin: Session): Promise<void> {
  const db = smokeDb();
  const ids: string[] = [];
  // The inbox is whatever `support@` this server's origin gives (CI sets none): read it off the page's one mailto below.
  let inbox = "";
  const outEmail = `delivered+contact_out_${tag}@resend.dev`;
  const inEmail = `delivered+contact_in_${tag}@resend.dev`;
  const pressedCards = (html: string) =>
    [...html.matchAll(/<button\b[^>]*>/g)]
      .map((m) => m[0])
      .filter((t) => t.includes('aria-pressed="true"'))
      .map((t) => /\bdata-testid="contact-topic-([a-z-]+)"/.exec(t)?.[1]);
  const cardCount = (html: string) => (html.match(/\bdata-testid="contact-topic-[a-z-]+"/g) ?? []).length;
  const hasForm = (html: string) => html.includes('data-testid="contact-form"');

  type RequestRow = { id: string; topic: string; user_id: string | null; org_id: string | null };
  type OutboxRow = { kind: string; recipient: string; reply_to: string | null };
  const requestFor = async (email: string) =>
    db<RequestRow[]>`select id, topic, user_id, org_id from contact_requests where email = ${email} order by created_at`;
  const outboxFor = async (id: string) =>
    db<OutboxRow[]>`
      select kind, recipient, reply_to from email_outbox
       where ref_type = 'contact_request' and ref_id = ${id} and kind in ('contact_request', 'contact_request_ack')
       order by kind`;
  const mailPair = (rows: OutboxRow[], sender: string) =>
    rows.length === 2 &&
    rows[0].kind === "contact_request" &&
    inbox !== "" &&
    rows[0].recipient === inbox &&
    rows[0].reply_to === sender &&
    rows[1].kind === "contact_request_ack" &&
    rows[1].recipient === sender &&
    rows[1].reply_to === null;

  try {
    const chosen = await fetch(`${BASE}/contact?topic=billing`);
    const chosenHtml = await chosen.text();
    inbox = /href="mailto:(support@[^"?]+)"/.exec(chosenHtml)?.[1] ?? "";
    check("contact: /contact?topic=billing 200", chosen.status === 200);
    check(
      "contact: the four cards render, the billing card arrives pressed and the form is open (server markup)",
      cardCount(chosenHtml) === 4 && JSON.stringify(pressedCards(chosenHtml)) === '["billing"]' && hasForm(chosenHtml),
    );
    const bare = await fetch(`${BASE}/en/contact`);
    const bareHtml = await bare.text();
    check(
      "contact: /en/contact 200 with four cards, none pressed and no form",
      bare.status === 200 && cardCount(bareHtml) === 4 && pressedCards(bareHtml).length === 0 && !hasForm(bareHtml),
    );

    await call(newSession(), "/api/contact", "POST", {
      topic: "billing",
      name: `Smoke Contact ${tag}`,
      email: outEmail,
      message: `Smoke ${tag}: a signed-out message.`,
      locale: "en",
    });
    const out = await requestFor(outEmail);
    ids.push(...out.map((r) => r.id));
    check(
      "contact: a signed-out POST stores one row, topic billing, naming no account or organisation",
      out.length === 1 && out[0].topic === "billing" && out[0].user_id === null && out[0].org_id === null,
    );
    if (out[0]) {
      check(
        "contact: signed out, two outbox rows: the message to support@ (reply-to the sender) and the ack to the sender",
        mailPair(await outboxFor(out[0].id), outEmail),
      );
    }

    await call(admin, "/api/contact", "POST", {
      topic: "more-orgs",
      name: `Smoke Contact Admin ${tag}`,
      email: inEmail,
      orgName: `Smoke Org ${tag}`,
      message: `Smoke ${tag}: we run seven organisations.`,
      locale: "fr",
    });
    const inside = await requestFor(inEmail);
    ids.push(...inside.map((r) => r.id));
    const row = inside[0];
    const [member] = row?.user_id && row.org_id
      ? await db<{ n: number }[]>`select count(*)::int as n from org_members where user_id = ${row.user_id} and org_id = ${row.org_id}`
      : [{ n: 0 }];
    check(
      "contact: a signed-in POST stores one row naming the session's account and an organisation it belongs to",
      inside.length === 1 && row?.topic === "more-orgs" && !!row.user_id && !!row.org_id && member?.n === 1,
    );
    if (row) {
      check(
        "contact: signed in, the same two outbox rows (reply-to the typed address)",
        mailPair(await outboxFor(row.id), inEmail),
      );
    }
  } finally {
    for (const id of ids) {
      await db`delete from email_outbox where ref_type = 'contact_request' and ref_id = ${id}`;
      await db`delete from contact_requests where id = ${id}`;
    }
    await db.end();
  }
}
