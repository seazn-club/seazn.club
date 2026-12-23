export const dynamic = "force-dynamic";
// Two records of one person, and the one place they are merged: a player's, an official's, a coach's. The queue suggests pairs; `?keep=<id>`
// holds one person instead and searches for the other half (`q`), and `&with=<id>` opens the two side by side. It sits outside the `(lists)`
// group, as every page about particular people does.
import { BackLink } from "@/components/back-link";
import { HelpNote } from "@/components/ui/help-note";
import { DuplicatesPanel, type DupPerson } from "@/components/v2/duplicates-panel";
import type { MergePick } from "@/components/v2/merge-picker";
import { fmtPublicDate } from "@/lib/format";
import { getDictionary, t } from "@/lib/i18n";
import { listBehindHref, listBehindOf, type ListBehind } from "@/lib/merge-address";
import { officialHref } from "@/lib/officials-list";
import { playerHref, playersQueryOf } from "@/lib/players-list";
import { resolveLocale } from "@/lib/resolve-locale";
import { searchOf } from "@/lib/routes";
import { resolveVenueTz } from "@/lib/tz";
import { absentIsNotFound } from "@/server/absent-is-not-found";
import type { AuthCtx } from "@/server/api-v1/auth";
import { requireOrgPage } from "@/server/page-auth";
import { listDistinctPairs, toldApartAt } from "@/server/usecases/person-distinct";
import { countDuplicateCandidates, listDuplicateCandidates } from "@/server/usecases/person-duplicates";
import { listMerges } from "@/server/usecases/person-merge";
import { getPersonForConsole, listPersonsForConsole, officialsBehind, type PersonRow } from "@/server/usecases/persons";

type SearchParams = Record<string, string | string[] | undefined>;

/** The other half is one of a few people, found by typing more of the name. */
const PICKS = 20;
const MERGES_SHOWN = 200;

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

type Officials = Awaited<ReturnType<typeof officialsBehind>>;

/** Only what the panel shows goes to the browser. */
const shownAmong = (officials: Officials) => (p: PersonRow): DupPerson => ({
  id: p.id,
  full_name: p.full_name,
  dob: p.dob,
  gender: p.gender,
  consent: (p.consent ?? {}) as Record<string, unknown>,
  photo_path: p.photo_path,
  user_id: p.user_id,
  official_id: officials.get(p.id)?.id ?? null,
});

/** One person held, and everybody they could be merged with. `back`: their own page, as it was opened from the list `behind`. */
async function pickFor(
  auth: AuthCtx,
  orgSlug: string,
  sp: SearchParams,
  behind: ListBehind,
  keep: string,
  day: (iso: string) => string,
): Promise<{ pick: MergePick; back: { href: string; label: string } }> {
  const kept = await getPersonForConsole(auth, keep).catch(absentIsNotFound);
  const picked = first(sp.with);
  const found = picked ? await getPersonForConsole(auth, picked).catch(absentIsNotFound) : null;
  // A merged record's address leads to whoever was kept, so both halves can be the same person: then there is nobody to compare.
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
  const officials = await officialsBehind(auth, [kept, ...matches.items, ...(other ? [other] : [])].map((p) => p.id));
  const shown = shownAmong(officials);
  // A player who also officiates has a page of each kind, and goes back to the one they came from.
  const official = behind.list === "officials" || kept.lane === "official" ? officials.get(kept.id) : undefined;
  const back = official
    ? { href: officialHref(orgSlug, official.id, behind.list === "officials" ? behind.state : {}), label: official.display_name }
    : { href: playerHref(orgSlug, kept.id, behind.list === "players" ? behind.state : {}), label: kept.full_name };
  return {
    pick: {
      title: kept.lane === "official" ? "persons.page.mergeOfficial" : "persons.page.merge",
      kept: shown(kept),
      keptHref: back.href,
      q,
      found: matches.items.map(shown),
      total: matches.total,
      other: other && shown(other),
      toldApart: apart && day(apart),
    },
    back,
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
  const behind = listBehindOf(sp);
  const picking = canEdit && keep ? await pickFor(auth, orgSlug, sp, behind, keep, day) : null;
  // The queue and the two lists under it wait while somebody is being looked for.
  const [suggested, total, apart, merges] = picking
    ? [[], 0, [], []]
    : await Promise.all([
        listDuplicateCandidates(auth, {}).then((r) => r.items),
        countDuplicateCandidates(auth),
        listDistinctPairs(auth),
        listMerges(auth, { limit: MERGES_SHOWN }).then((r) => r.items),
      ]);
  const shown = shownAmong(await officialsBehind(auth, [...suggested, ...apart].flatMap((pair) => [pair.a.id, pair.b.id])));
  const ui = await getDictionary(locale, "ui");
  const back = picking?.back ?? { href: listBehindHref(orgSlug, behind), label: t(ui, `directory.tab.${behind.list}`) };
  return (
    <main className="mx-auto max-w-4xl px-4 py-6">
      <BackLink {...back} className="min-h-11 max-w-full [overflow-wrap:anywhere]" />
      <h1 className="page-title mt-2">{t(ui, picking?.pick.title ?? "persons.dupes.title")}</h1>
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
        picking={picking?.pick ?? null}
        behind={behind}
      />
    </main>
  );
}
