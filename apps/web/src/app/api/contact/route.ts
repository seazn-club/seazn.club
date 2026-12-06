import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { pickActiveOrg } from "@/lib/active-org";
import { getActiveOrgId, getCurrentUser, getUserOrgs } from "@/lib/auth";
import { clientIp } from "@/lib/client-ip";
import { contactRequestSchema } from "@/lib/contact";
import { handler } from "@/lib/http";
import { CONTACT_SENDER_LIMIT, EMAIL_LIMIT, rateLimit } from "@/lib/rate-limit";
import { dispatchNow } from "@/server/email-outbox";
import { requireTurnstile } from "@/server/turnstile";
import { submitContactRequest, type ContactWho } from "@/server/usecases/contact";

/** Who is writing, from the SESSION only (the body is `.strict()` and cannot name an account or an organisation): the signed-in
 *  account and its active organisation, the cookie's pick checked against the account's own memberships (the pricing page's
 *  pattern), so a cookie naming someone else's organisation is never trusted. `null` signed out. */
async function sessionWho(): Promise<ContactWho> {
  const user = await getCurrentUser();
  if (!user) return null;
  const active = pickActiveOrg(await getUserOrgs(user.id), { cookieOrgId: await getActiveOrgId() });
  return { userId: user.id, orgId: active?.id ?? null };
}

/** POST /api/contact — the contact page's form (owner 2026-11-22). Saves the message and queues its
 *  two mails (the inbox, Reply-To the sender; the sender's acknowledgement), then makes their first attempt. Answers `{ ok: true }`
 *  whenever the message was SAVED, even when its mails could not be queued (the usecase logs and alerts staff instead; controller
 *  ruling 2026-11-22). Refusals: 429 (per IP, then per sender), 403 TURNSTILE_FAILED, 400 (the schema). */
export async function POST(req: Request) {
  return handler(async () => {
    const ip = clientIp(await headers());
    await rateLimit(`contact:${ip}`, EMAIL_LIMIT);
    // Bot check (Cloudflare Turnstile): before the body is read or anything is written. 403 TURNSTILE_FAILED.
    await requireTurnstile(req, "contact");
    const input = contactRequestSchema.parse(await req.json());
    // Per SENDER, before anything is written: every message also mails the typed address, so one address takes
    // CONTACT_SENDER_LIMIT an hour whatever IPs send them. The bucket is the lower-cased address's hash, never the address.
    await rateLimit(`contact-sender:${createHash("sha256").update(input.email.toLowerCase()).digest("hex")}`, CONTACT_SENDER_LIMIT);
    const result = await submitContactRequest(input, await sessionWho());
    // After commit, in the request: the first attempt. A failed one is the retry worker's to finish.
    if (result.outboxIds.length > 0) await dispatchNow(result.outboxIds);
    return null;
  });
}
