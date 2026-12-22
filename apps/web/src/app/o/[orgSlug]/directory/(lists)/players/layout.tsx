export const dynamic = "force-dynamic";
// What stands above every page and every search of the Players list: what the list is, and the way to the possible duplicates. In a layout
// because looking for duplicates reads everybody: a search or a page turned draws the page alone, and this stays as it was.
import Link from "@/components/ui/console-link";
import { getDictionary, plural, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { routes } from "@/lib/routes";
import { orgForLayout } from "@/server/layout-org";
import { countDuplicateCandidates } from "@/server/usecases/person-duplicates";

export default async function DirectoryPlayersLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const viewer = await orgForLayout(orgSlug);
  if (!viewer) return children;
  const locale = await resolveLocale();
  const [ui, count] = await Promise.all([getDictionary(locale, "ui"), countDuplicateCandidates(viewer.auth)]);
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-slate-500">{t(ui, "directory.players.desc")}</p>
      {count > 0 && (
        <Link
          href={routes.directoryDuplicates(orgSlug)}
          data-testid="players-duplicates"
          className="group flex min-h-11 items-center justify-between gap-3 rounded-lg border border-purple-200 bg-purple-50 px-4 text-sm text-purple-900 transition hover:border-purple-300 hover:bg-purple-100"
        >
          <span className="py-2 font-medium">{plural(ui, "persons.dupes.notice", count, locale, { count: count.toLocaleString(locale) })}</span>
          <span className="font-medium underline underline-offset-2">{t(ui, "persons.dupes.review")}</span>
        </Link>
      )}
      {children}
    </div>
  );
}
