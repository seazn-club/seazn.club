import { NextResponse } from "next/server";
import { getCurrentUser, getOrgRole } from "@/lib/auth";
import { isPaidPlan, orgPlanKey } from "@/lib/entitlements";
import { AuthError } from "@/lib/errors";
import { handler, HttpError } from "@/lib/http";
import { saleTermsForOrg } from "@/lib/sale-percents";
import { orgBySlug } from "@/server/slug-resolve";

/**
 * GET /api/billing/sale-percents?org=<orgSlug> — the sale terms this viewer is quoted for one organisation, read per request
 * (billing redesign PR 6, Task 5).
 *
 * The competition layout renders them once, and a layout is kept while a visitor moves between the pages below it, so the percent it
 * carried can be older than the visit: a sale switched off since, or a billing group that has since subscribed, would keep quoting a price
 * the checkout no longer charges. The competition paywalls' provider asks this on mount and on every navigation and shows the answer over
 * what the layout rendered. The route reads nothing from the client but the slug.
 *
 * THE ORGANISATION COMES FROM THE SLUG, WITH THE VIEWER'S MEMBERSHIP CHECKED, never from the active-organisation cookie (`getActiveOrgId`):
 * `/o/[orgSlug]` never sets that cookie, so a member of two organisations would be quoted the OTHER one's terms. A viewer who is not a
 * member gets no Pro terms (null, not an error): the Go Pro button is drawn for a member only. The pass percent is public, as the layout
 * treats it. 400 without `org`, 401 signed out, 404 for an unknown or renamed slug.
 *
 * `pro_percent` and `pro_months` are both null or both set (one value, `saleTermsForOrg`'s `pro`). Never stored by a shared cache: the terms
 * depend on the viewer and on a group's billing history.
 */
export async function GET(req: Request) {
  return handler(async () => {
    const slug = new URL(req.url).searchParams.get("org");
    if (!slug) throw new HttpError(400, "org is required");
    const user = await getCurrentUser();
    if (!user) throw new AuthError("Not authenticated");
    const org = await orgBySlug(slug);
    if (!org || "renamedTo" in org) throw new HttpError(404, "Organisation not found");
    const member = (await getOrgRole(org.id, user.id)) !== null;
    // The plan matters only to a member (a non-member is quoted no Pro sale), so it is asked only of one, as the layout asks it.
    const paid = member && isPaidPlan(await orgPlanKey(org.id));
    const { pro, pass } = await saleTermsForOrg(org.id, { member, paid });
    return NextResponse.json(
      { ok: true, data: { pro_percent: pro?.percent ?? null, pro_months: pro?.months ?? null, pass_percent: pass } },
      { headers: { "cache-control": "private, no-store" } },
    );
  });
}
