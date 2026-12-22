export const dynamic = "force-dynamic";
// The Directory's bare address. It has no page of its own yet: it opens Players, and an old `?tab=` address opens that section. The rest
// of the query goes along, so an old bookmark of a search is still that search.
import { redirect } from "next/navigation";
import { requireOrgPage } from "@/server/page-auth";
import { DIRECTORY_SECTIONS, routes, searchOf } from "@/lib/routes";

export default async function DirectoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug } = await params;
  const sp = await searchParams;
  const { org } = await requireOrgPage(orgSlug, { tail: "/directory", search: searchOf(sp) });
  const { tab, ...rest } = sp;
  redirect(routes.orgDirectory(org.slug, DIRECTORY_SECTIONS.find((section) => section === tab) ?? "players") + searchOf(rest));
}
