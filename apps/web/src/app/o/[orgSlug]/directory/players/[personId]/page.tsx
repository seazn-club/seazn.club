export const dynamic = "force-dynamic";
// One player's own page in the Directory: their details, what they have done, and what an editor can do with them. It sits outside the
// `(lists)` group, so it has no section tabs, only the way back to the list it was opened from.
import { notFound, redirect } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { PlayerActions } from "@/components/v2/player-page/actions";
import { PlayerActivity } from "@/components/v2/player-page/activity";
import { PlayerHeader } from "@/components/v2/player-page/header";
import { HttpError } from "@/lib/errors";
import { getDictionary, t } from "@/lib/i18n";
import { playerHref, playersHref, playersQueryOf } from "@/lib/players-list";
import { resolveLocale } from "@/lib/resolve-locale";
import { searchOf } from "@/lib/routes";
import { resolveVenueTz } from "@/lib/tz";
import { requireOrgPage } from "@/server/page-auth";
import { personPage } from "@/server/usecases/person-page";
import { getPersonForConsole } from "@/server/usecases/persons";

/** Not this organisation's, not a player, or merged away while the page was being read: there is no such page. */
const absentIsNotFound = (err: unknown): never => {
  if (err instanceof HttpError && err.status === 404) notFound();
  throw err;
};

export default async function DirectoryPlayerPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; personId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, personId } = await params;
  const sp = await searchParams;
  const { auth, canEdit, org } = await requireOrgPage(orgSlug, {
    tail: `/directory/players/${encodeURIComponent(personId)}`,
    search: searchOf(sp),
  });
  const query = playersQueryOf(sp);
  const person = await getPersonForConsole(auth, personId).catch(absentIsNotFound);
  // A merged player's address. Temporary: a merge can be undone.
  if (person.id !== personId) redirect(playerHref(orgSlug, person.id, query));
  const page = await personPage(auth, person.id).catch(absentIsNotFound);
  const locale = await resolveLocale();
  const ui = await getDictionary(locale, "ui");
  const consent = (person.consent ?? {}) as { public_name?: boolean; public_photo?: boolean };
  return (
    <main className="mx-auto max-w-4xl px-4 py-6">
      <BackLink href={playersHref(orgSlug, query)} label={t(ui, "directory.tab.players")} className="min-h-11" />
      <PlayerHeader
        person={person}
        storageBase={`${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/storage/v1/object/public/assets`}
        locale={locale}
        ui={ui}
      >
        {canEdit && (
          <PlayerActions
            orgSlug={orgSlug}
            person={{
              id: person.id,
              full_name: person.full_name,
              dob: person.dob,
              gender: person.gender,
              consent: { public_name: consent.public_name === true, public_photo: consent.public_photo === true },
              external_ref: person.external_ref,
              photo_path: person.photo_path,
              user_id: person.user_id,
            }}
            claimPending={person.claim_pending === true}
            query={query}
          />
        )}
      </PlayerHeader>
      <PlayerActivity orgSlug={orgSlug} playerName={person.full_name} page={page} tz={resolveVenueTz(org.timezone)} locale={locale} ui={ui} />
    </main>
  );
}
