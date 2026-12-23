export const dynamic = "force-dynamic";
// The Directory's own page: a search over all of it, how much it holds, and what needs somebody. An old `?tab=` address opens the section
// it names, with the rest of its query, so an old bookmark of a search is still that search.
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { BackLink } from "@/components/back-link";
import Link from "@/components/ui/console-link";
import { DirectoryLanding, DirectoryWaiting } from "@/components/v2/directory-landing";
import { getDictionary, t } from "@/lib/i18n";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { listSearchOf } from "@/lib/paged-list";
import { resolveLocale } from "@/lib/resolve-locale";
import { DIRECTORY_SECTIONS, directoryHrefOf, searchOf } from "@/lib/routes";
import type { AuthCtx } from "@/server/api-v1/auth";
import { log } from "@/server/logger";
import { requireOrgPage } from "@/server/page-auth";
import { directoryAttention, directoryCounts, searchDirectory } from "@/server/usecases/directory-summary";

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
  const [ui, found, counts] = await Promise.all([
    getDictionary(locale, "ui"),
    searching ? searchDirectory(auth, query.q) : null,
    searching ? null : directoryCounts(auth),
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
      <DirectoryLanding ui={ui} locale={locale} orgSlug={org.slug} query={query} found={found} counts={counts}>
        {!searching && (
          <Suspense fallback={null}>
            <WhatWaits auth={auth} canEdit={canEdit} ui={ui} locale={locale} orgSlug={org.slug} />
          </Suspense>
        )}
      </DirectoryLanding>
    </main>
  );
}

/** Read apart from the counts, because it goes through everybody: the way to the four sections neither waits for it nor fails with it. */
async function WhatWaits({ auth, ...shown }: { auth: AuthCtx; canEdit: boolean; ui: Dict; locale: Locale; orgSlug: string }) {
  const waiting = await directoryAttention(auth).catch((err: unknown) => {
    log.error({ err, orgId: auth.orgId }, "reading what needs attention in the Directory failed; the page is shown without it");
    return null;
  });
  return waiting && <DirectoryWaiting waiting={waiting} {...shown} />;
}
