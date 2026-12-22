export const dynamic = "force-dynamic";
// What stands above every page and every search of the Players list: what the list is, and the way to the duplicates page. In a layout
// because looking for duplicates reads everybody: a search or a page turned draws the page alone, and this stays as it was.
import { Suspense } from "react";
import Link from "@/components/ui/console-link";
import { getDictionary, plural, t } from "@/lib/i18n";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { resolveLocale } from "@/lib/resolve-locale";
import { routes } from "@/lib/routes";
import type { AuthCtx } from "@/server/api-v1/auth";
import { orgForLayout } from "@/server/layout-org";
import { log } from "@/server/logger";
import { countDuplicateCandidates } from "@/server/usecases/person-duplicates";

const QUIET = "flex min-h-11 w-fit items-center text-sm font-medium text-purple-700 underline underline-offset-2 hover:text-purple-900";

/** The way to the duplicates page: a notice while pairs wait there, a quiet link when none do or the count could not be read. The page also
 *  holds the pairs told apart and the past merges with their Undo, so it is never without a link. */
async function DuplicatesLink({ auth, href, ui, locale }: { auth: AuthCtx; href: string; ui: Dict; locale: Locale }) {
  const count = await countDuplicateCandidates(auth).catch((err: unknown) => {
    log.error({ err, orgId: auth.orgId }, "counting the possible duplicates failed; the Players list links to them without a number");
    return 0;
  });
  if (count === 0) return <Link href={href} data-testid="players-duplicates" className={QUIET}>{t(ui, "persons.dupes.open")}</Link>;
  return (
    <Link
      href={href}
      data-testid="players-duplicates"
      className="group flex min-h-11 items-center justify-between gap-3 rounded-lg border border-purple-200 bg-purple-50 px-4 text-sm text-purple-900 transition hover:border-purple-300 hover:bg-purple-100"
    >
      <span className="py-2 font-medium">{plural(ui, "persons.dupes.notice", count, locale, { count: count.toLocaleString(locale) })}</span>
      <span className="font-medium underline underline-offset-2">{t(ui, "persons.dupes.review")}</span>
    </Link>
  );
}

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
  const ui = await getDictionary(locale, "ui");
  const href = routes.directoryDuplicates(orgSlug);
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-slate-500">{t(ui, "directory.players.desc")}</p>
      {/* The list does not wait for the count. */}
      <Suspense fallback={<Link href={href} className={QUIET}>{t(ui, "persons.dupes.open")}</Link>}>
        <DuplicatesLink auth={viewer.auth} href={href} ui={ui} locale={locale} />
      </Suspense>
      {children}
    </div>
  );
}
