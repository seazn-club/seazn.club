export const dynamic = "force-dynamic";
// Two records of one player, and the one place they are merged. The queue suggests pairs; `?keep=<id>` holds one player instead and
// searches for the other half (`q`), and `&with=<id>` opens the two side by side. It sits outside the `(lists)` group, as every page
// about particular people does.
import { BackLink } from "@/components/back-link";
import { HelpNote } from "@/components/ui/help-note";
import { DuplicatesPanel, type DupPerson } from "@/components/v2/duplicates-panel";
import type { MergePick } from "@/components/v2/merge-picker";
import { fmtPublicDate } from "@/lib/format";
import { getDictionary, t } from "@/lib/i18n";
import { playersHref, playersQueryOf } from "@/lib/players-list";
import { resolveLocale } from "@/lib/resolve-locale";
import { searchOf } from "@/lib/routes";
import { resolveVenueTz } from "@/lib/tz";
import { absentIsNotFound } from "@/server/absent-is-not-found";
import type { AuthCtx } from "@/server/api-v1/auth";
import { requireOrgPage } from "@/server/page-auth";
import { listDistinctPairs, toldApartAt } from "@/server/usecases/person-distinct";
import { countDuplicateCandidates, listDuplicateCandidates } from "@/server/usecases/person-duplicates";
import { listMerges } from "@/server/usecases/person-merge";
import { getPersonForConsole, listPersonsForConsole, type PersonRow } from "@/server/usecases/persons";

type SearchParams = Record<string, string | string[] | undefined>;

/** The other half is one of a few people, found by typing more of the name. */
const PICKS = 20;
const MERGES_SHOWN = 200;

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

/** Only what the panel shows goes to the browser. */
const shown = (p: PersonRow): DupPerson => ({
  id: p.id,
  full_name: p.full_name,
  dob: p.dob,
  gender: p.gender,
  consent: (p.consent ?? {}) as Record<string, unknown>,
  external_ref: p.external_ref,
  photo_path: p.photo_path,
  user_id: p.user_id,
});

/** One player held, and everybody they could be merged with. */
async function pickFor(auth: AuthCtx, sp: SearchParams, keep: string, day: (iso: string) => string): Promise<MergePick> {
  const kept = await getPersonForConsole(auth, keep).catch(absentIsNotFound);
  const picked = first(sp.with);
  const found = picked ? await getPersonForConsole(auth, picked).catch(absentIsNotFound) : null;
  // A merged record's address leads to whoever was kept, so both halves can be the same player: then there is nobody to compare.
  const other = found && found.id !== kept.id ? found : null;
  // No search in the address yet: the first word of the name, because a duplicate is usually the same first name with the rest spelled
  // another way.
  const q = first(sp.q) === undefined ? (kept.full_name.trim().split(/\s+/)[0] ?? "") : playersQueryOf(sp).q;
  const [matches, apart] = await Promise.all([
    listPersonsForConsole(auth, {
      q,
      clubId: null,
      addedRecently: false,
      mergesWith: { id: kept.id, lane: kept.lane },
      page: 1,
      per: PICKS,
    }),
    other ? toldApartAt(auth, kept.id, other.id) : null,
  ]);
  return {
    kept: shown(kept),
    q,
    found: matches.items.map(shown),
    total: matches.total,
    other: other && shown(other),
    toldApart: apart && day(apart),
  };
}

export default async function DirectoryDuplicatesPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { orgSlug } = await params;
  const sp = await searchParams;
  const { auth, canEdit, org } = await requireOrgPage(orgSlug, { tail: "/directory/players/duplicates", search: searchOf(sp) });
  const locale = await resolveLocale();
  const tz = resolveVenueTz(org.timezone);
  const day = (iso: string) => fmtPublicDate(locale, tz, iso, { day: "numeric", month: "short", year: "numeric" });
  const keep = first(sp.keep);
  const picking = canEdit && keep ? await pickFor(auth, sp, keep, day) : null;
  // The queue and the two lists under it wait while a player is being looked for.
  const [suggested, total, apart, merges] = picking
    ? [[], 0, [], []]
    : await Promise.all([
        listDuplicateCandidates(auth, {}).then((r) => r.items),
        countDuplicateCandidates(auth),
        listDistinctPairs(auth),
        listMerges(auth, { limit: MERGES_SHOWN }).then((r) => r.items),
      ]);
  const ui = await getDictionary(locale, "ui");
  return (
    <main className="mx-auto max-w-4xl px-4 py-6">
      <BackLink href={playersHref(orgSlug, {})} label={t(ui, "directory.tab.players")} className="min-h-11" />
      <h1 className="page-title mt-2">{t(ui, picking ? "persons.page.merge" : "persons.dupes.title")}</h1>
      <p className="mt-1 max-w-2xl text-sm text-slate-500">{t(ui, picking ? "persons.page.mergePick" : "persons.dupes.desc")}</p>
      <HelpNote id="persons.merge" className="mb-4 mt-1" />
      <DuplicatesPanel
        orgId={org.id}
        orgSlug={orgSlug}
        canEdit={canEdit}
        candidates={suggested.map((c) => ({ a: shown(c.a), b: shown(c.b), score: c.score, evidence: c.evidence }))}
        total={total}
        dismissed={apart.map((pair) => ({ a: shown(pair.a), b: shown(pair.b), when: day(pair.created_at) }))}
        merges={merges.map((m) => ({
          merge_id: m.merge_id,
          survivor_name: m.survivor_name,
          absorbed_name: m.absorbed_name,
          reversed: m.reversed_at !== null,
          when: day(m.created_at),
        }))}
        picking={picking}
      />
    </main>
  );
}
