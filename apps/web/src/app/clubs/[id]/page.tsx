export const dynamic = "force-dynamic";
// The club page's old address, kept for bookmarks and sent links. It holds no organisation, so it leads to the club in the club's own one,
// on the tab that was asked for. Nothing in the app links here: a client navigation to a page that only redirects blanks the screen.
import { redirect } from "next/navigation";
import { clubTabOf, clubTabParam } from "@/lib/club-tabs";
import { routes } from "@/lib/routes";
import { requireResourcePageAuth } from "@/server/page-auth";

export default async function OldClubPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { org } = await requireResourcePageAuth("club", id);
  redirect(routes.directoryClub(org.slug, id, clubTabParam(clubTabOf(await searchParams))));
}
