export const dynamic = "force-dynamic";
// The old, org-less Directory address (owner, 2026-11-18): the page now lives under the org's own path, `/o/{slug}/directory`.
// A bookmark or an old link lands on the org the cookie names (else the first membership), on the section its `?tab=` named or on the landing page.
import { redirect } from "next/navigation";
import { directoryHrefOf } from "@/lib/routes";
import { requirePageAuth } from "@/server/page-auth";

export default async function LegacyDirectoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const { org } = await requirePageAuth();
  redirect(directoryHrefOf(org.slug, query));
}
