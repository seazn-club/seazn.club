import { createOrgForUser, getUserOrgs, requireUser, setActiveOrgId } from "@/lib/auth";
import { HttpError, handler } from "@/lib/http";
import { createOrgSchema } from "@/lib/types";
import { log } from "@/server/logger";

/** List the organizations the current user belongs to (with their role). */
export async function GET() {
  return handler(async () => {
    const user = await requireUser();
    return getUserOrgs(user.id);
  });
}

/** Create a new organization; the creator becomes its owner. Slug is auto.
 *  Optionally attach it onto an existing billing group the actor pays for
 *  (#212); absent = its own bill, the default. */
export async function POST(req: Request) {
  return handler(async () => {
    const user = await requireUser();
    const { name, attachToGroupId, attachProrationDate } = createOrgSchema.parse(await req.json());
    // Dynamic import keeps the Stripe-touching usecase out of this module's
    // static graph — matches createOrgForUser's own pattern.
    const usecase = attachToGroupId ? await import("@/server/usecases/billing-groups") : null;
    // The priced moment is checked BEFORE anything is created: a form left open
    // past the bound is refused whole (409 `preview_expired`), so it can
    // re-price and send again, instead of creating the organisation on a bill
    // of its own and then refusing the attach.
    if (usecase) usecase.pinnedProrationDate(attachProrationDate);
    const org = await createOrgForUser(user.id, name, { source: "manual" });
    await setActiveOrgId(org.id);
    if (!usecase || !attachToGroupId) return org;
    try {
      const { attachOrgToGroup } = usecase;
      const res = await attachOrgToGroup({
        actorUserId: user.id,
        orgId: org.id,
        subscriptionId: attachToGroupId,
        prorationDate: attachProrationDate,
      });
      return { ...org, attach: { ok: true, charged: res.charged } };
    } catch (err) {
      // The org already exists on its own bill — the new default. Surface why
      // it did not join rather than failing the whole creation.
      const reason = err instanceof Error ? err.message : "Could not add it to that bill.";
      // The refusal's machine code when it has one (a declined yearly charge
      // is `card_declined`), so the form can show its own translated sentence.
      const code = err instanceof HttpError ? err.code : undefined;
      log.error({ err, attachToGroupId, orgId: org.id }, "billing: create-org attach failed");
      return { ...org, attach: { ok: false, reason, ...(code ? { code } : {}) } };
    }
  });
}
