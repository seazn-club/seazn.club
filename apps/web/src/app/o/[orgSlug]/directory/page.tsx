export const dynamic = "force-dynamic";
// The Directory's own page: a search over all of it, how much it holds, and what needs somebody. An old `?tab=` address opens the section
// it names, with the rest of its query, so an old bookmark of a search is still that search.
import { redirect } from "next/navigation";
import { BackLink } from "@/components/back-link";
import Link from "@/components/ui/console-link";
import { DirectoryLanding } from "@/components/v2/directory-landing";
import { getDictionary, t } from "@/lib/i18n";
import { listSearchOf } from "@/lib/paged-list";
import { resolveLocale } from "@/lib/resolve-locale";
import { DIRECTORY_SECTIONS, directoryHrefOf, searchOf } from "@/lib/routes";
import { requireOrgPage } from "@/server/page-auth";
import { directorySummary, searchDirectory } from "@/server/usecases/directory-summary";

export default async function DirectoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug } = await params;
  const sp = await searchParams;
  const { auth, canEdit, org } = await requireOrgPage(orgSlug, { tail: "/directory", search: searchOf(sp) });
  if (DIRECTORY_SECTIONS.some((section) => section === sp.tab)) redirect(directoryHrefOf(org.slug, sp));

  const query = listSearchOf(sp);
  const searching = query.q !== "";
  const locale = await resolveLocale();
  const [ui, found, summary] = await Promise.all([
    getDictionary(locale, "ui"),
    searching ? searchDirectory(auth, query.q) : null,
    searching ? null : directorySummary(auth),
  ]);

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <BackLink href="/dashboard" label={t(ui, "common.dashboard")} />
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="app-eyebrow mb-1">{t(ui, "directory.eyebrow")}</p>
          <p data-testid="directory-org" className="mb-1 text-sm font-medium text-slate-700">{org.name}</p>
          <h1 className="page-title">{t(ui, "directory.title")}</h1>
        </div>
        {canEdit && (
          <Link href="/import" className="btn btn-ghost min-h-11">
            {t(ui, "directory.import")}
          </Link>
        )}
      </div>
      <DirectoryLanding ui={ui} locale={locale} orgSlug={org.slug} query={query} found={found} summary={summary} canEdit={canEdit} />
    </main>
  );
}
