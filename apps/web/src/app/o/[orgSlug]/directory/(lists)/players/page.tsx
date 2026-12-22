export const dynamic = "force-dynamic";
// The Directory's Players list: everybody the org has on record, a page at a time. Who may be on it twice comes from `layout.tsx` beside this.
import { PersonsPanel } from "@/components/v2/persons-panel";
import { playersQueryOf } from "@/lib/players-list";
import { searchOf } from "@/lib/routes";
import { requireOrgPage } from "@/server/page-auth";
import { listClubs } from "@/server/usecases/clubs";
import { listPersonsForConsole } from "@/server/usecases/persons";

export default async function DirectoryPlayersPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug } = await params;
  const sp = await searchParams;
  const { auth, canEdit } = await requireOrgPage(orgSlug, { tail: "/directory/players", search: searchOf(sp) });
  const asked = playersQueryOf(sp);
  const clubsRead = listClubs(auth);
  const findPlayers = async () => {
    // An address can name a club this org does not have (deleted since, or mistyped). That filters nothing, and the filter then says so.
    // Only an address with a club waits for the clubs.
    const club = asked.club !== "" && (await clubsRead).some((c) => c.id === asked.club) ? asked.club : "";
    const found = await listPersonsForConsole(auth, {
      q: asked.q,
      clubId: club || null,
      addedRecently: asked.added,
      page: asked.page,
      per: asked.per,
    });
    return { club, found };
  };
  const [clubs, { club, found }] = await Promise.all([clubsRead, findPlayers()]);
  return (
    <PersonsPanel
      persons={found.items.map((p) => ({
        id: p.id,
        full_name: p.full_name,
        dob: p.dob,
        gender: p.gender,
        external_ref: p.external_ref,
        photo_path: p.photo_path,
        user_id: p.user_id,
        claim_pending: p.claim_pending,
        clubs: p.clubs,
        teams: p.teams,
      }))}
      storageBase={`${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/storage/v1/object/public/assets`}
      canEdit={canEdit}
      list={{
        orgSlug,
        query: { ...asked, club, page: found.page },
        total: found.total,
        pages: found.pages,
        clubs: clubs.map((c) => ({ id: c.id, name: c.name })),
      }}
    />
  );
}
