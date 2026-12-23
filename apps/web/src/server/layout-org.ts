import "server-only";
import { getCurrentUser, getUserOrgs } from "@/lib/auth";
import type { OrgMembership } from "@/lib/types";
import type { AuthCtx } from "@/server/api-v1/auth";
import { orgBySlug } from "@/server/slug-resolve";

/** The organisation a layout may name and read for whoever is looking, or null when the page under it will turn them away. A layout is
 *  not the gate and never redirects: it holds neither the rest of the path nor the query. The page calls `requireOrgPage` with both. */
export async function orgForLayout(orgSlug: string): Promise<{ org: OrgMembership; auth: AuthCtx } | null> {
  const user = await getCurrentUser();
  const resolved = await orgBySlug(orgSlug);
  if (!user || !resolved || "renamedTo" in resolved) return null;
  const org = (await getUserOrgs(user.id)).find((o) => o.id === resolved.id);
  return org ? { org, auth: { orgId: org.id, via: "session", userId: user.id, role: org.role, keyId: null } } : null;
}
