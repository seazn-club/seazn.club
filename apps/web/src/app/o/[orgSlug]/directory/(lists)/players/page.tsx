export const dynamic = "force-dynamic";
// The Directory's Players list: everybody the org has on record (DOB, consent, doc 07), a page at a time, with the duplicate check above it.
import { DuplicatesPanel, type DupPerson } from "@/components/v2/duplicates-panel";
import { PersonsPanel } from "@/components/v2/persons-panel";
import { Tip } from "@/components/ui/tip";
import { getDictionary, t } from "@/lib/i18n";
import { playersQueryOf } from "@/lib/players-list";
import { resolveLocale } from "@/lib/resolve-locale";
import { searchOf } from "@/lib/routes";
import { requireOrgPage } from "@/server/page-auth";
import { listClubs } from "@/server/usecases/clubs";
import { listDuplicateCandidates } from "@/server/usecases/person-duplicates";
import { listPersonsForConsole } from "@/server/usecases/persons";

// #404 §7 — the duplicate queue is computed live on every read, so it is
// fetched beside the roster rather than materialised. Both reads are org-scoped
// and independent, so they go in parallel.
const toDupPerson = (p: {
  id: string;
  full_name: string;
  dob: string | null;
  gender: string | null;
  consent: unknown;
  external_ref: string | null;
  photo_path: string | null;
  user_id: string | null;
}): DupPerson => ({
  id: p.id,
  full_name: p.full_name,
  dob: p.dob,
  gender: p.gender,
  consent: (p.consent ?? {}) as Record<string, unknown>,
  external_ref: p.external_ref,
  photo_path: p.photo_path,
  user_id: p.user_id,
});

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
  const ui = await getDictionary(await resolveLocale(), "ui");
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
  const [clubs, { club, found }, { items: duplicates }] = await Promise.all([clubsRead, findPlayers(), listDuplicateCandidates(auth, {})]);
  const storageBase = `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/storage/v1/object/public/assets`;
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">
        {t(ui, "directory.players.desc")} <strong>{t(ui, "directory.players.merge")}</strong>
        <Tip id="persons.merge" className="ml-0.5 align-middle" />
      </p>

      <DuplicatesPanel
        canEdit={canEdit}
        candidates={duplicates.map((c) => ({
          a: toDupPerson(c.a),
          b: toDupPerson(c.b),
          score: c.score,
          evidence: c.evidence,
        }))}
      />

      <hr className="border-purple-100" />
      <PersonsPanel
        persons={found.items.map((p) => ({
          id: p.id,
          full_name: p.full_name,
          dob: p.dob,
          gender: p.gender,
          consent: p.consent as { public_name?: boolean; public_photo?: boolean },
          external_ref: p.external_ref,
          photo_path: p.photo_path,
          user_id: p.user_id,
          claim_pending: p.claim_pending,
        }))}
        storageBase={storageBase}
        canEdit={canEdit}
        list={{
          orgSlug,
          query: { ...asked, club, page: found.page },
          total: found.total,
          pages: found.pages,
          clubs: clubs.map((c) => ({ id: c.id, name: c.name })),
        }}
      />
    </div>
  );
}
