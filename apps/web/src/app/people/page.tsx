// Back-compat: /people now lives as the Directory's Players list. One hop to the org's own Directory (owner, 2026-11-18).
import { redirect } from "next/navigation";
import { routes } from "@/lib/routes";
import { requirePageAuth } from "@/server/page-auth";

export default async function PeoplePage() {
  const { org } = await requirePageAuth();
  redirect(routes.orgDirectory(org.slug, "players"));
}
