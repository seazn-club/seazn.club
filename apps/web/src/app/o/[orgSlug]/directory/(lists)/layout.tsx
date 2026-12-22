export const dynamic = "force-dynamic";
// The heading and the section links that the Directory's four lists share. A page about ONE player, club, team, official or venue sits
// outside this group: it has a link back to its list instead.
//
// Not a gate, and no redirect: a layout holds neither the section nor the query. Each page calls `requireOrgPage` with its own. Whoever
// a page turns away gets no heading here either, so an organisation is never named to somebody who is not in it.
import { BackLink } from "@/components/back-link";
import { DictProvider } from "@/components/i18n/dict-provider";
import { DirectorySections } from "@/components/v2/directory-sections";
import { getCurrentUser, getUserOrgs } from "@/lib/auth";
import { getDictionary, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { orgBySlug } from "@/server/slug-resolve";

export default async function DirectoryListsLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const user = await getCurrentUser();
  const resolved = await orgBySlug(orgSlug);
  if (!user || !resolved || "renamedTo" in resolved) return children;
  const org = (await getUserOrgs(user.id)).find((o) => o.id === resolved.id);
  if (!org) return children;
  const locale = await resolveLocale();
  const ui = await getDictionary(locale, "ui");

  return (
    <DictProvider dict={ui} locale={locale}>
      <main className="mx-auto max-w-4xl px-4 py-8">
        <BackLink href="/dashboard" label={t(ui, "common.dashboard")} />
        <div className="mb-6">
          <p className="app-eyebrow mb-1">{t(ui, "directory.eyebrow")}</p>
          <p data-testid="directory-org" className="mb-1 text-sm font-medium text-slate-700">{org.name}</p>
          <h1 className="page-title">{t(ui, "directory.title")}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {t(ui, "directory.desc")}
          </p>
        </div>

        <DirectorySections orgSlug={orgSlug} />
        {children}
      </main>
    </DictProvider>
  );
}
